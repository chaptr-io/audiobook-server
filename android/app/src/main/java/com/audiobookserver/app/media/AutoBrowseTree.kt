package com.audiobookserver.app.media

import android.content.Context
import android.os.Bundle
import androidx.annotation.OptIn
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.MediaConstants
import com.audiobookserver.app.R
import com.audiobookserver.app.data.ApiClient
import com.audiobookserver.app.data.AuthExpiredException
import com.audiobookserver.app.data.BookSummaryDto
import com.audiobookserver.app.data.CoverContentProvider
import com.audiobookserver.app.data.DownloadStore
import com.audiobookserver.app.data.suspendRunCatching
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@OptIn(UnstableApi::class)
class AutoBrowseTree(
    private val apiClient: ApiClient,
    private val downloadStore: DownloadStore? = null,
    private val context: Context? = null,
) {
    private fun str(resId: Int, fallback: String): String = context?.getString(resId) ?: fallback

    private fun bookCountSubtitle(count: Int): String = context?.resources?.getQuantityString(R.plurals.auto_book_count, count, count)
        ?: if (count == 1) "1 book" else "$count books"
    fun buildRootExtras(existing: Bundle? = null): Bundle {
        val bundle = if (existing != null) Bundle(existing) else Bundle()
        bundle.putInt(
            MediaConstants.EXTRAS_KEY_CONTENT_STYLE_BROWSABLE,
            MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM,
        )
        bundle.putInt(
            MediaConstants.EXTRAS_KEY_CONTENT_STYLE_PLAYABLE,
            MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM,
        )
        return bundle
    }

    fun getRootItem(): MediaItem {
        val extras = buildRootExtras()
        return MediaItem.Builder()
            .setMediaId(ROOT_ID)
            .setMediaMetadata(
                MediaMetadata.Builder()
                    .setTitle(str(R.string.auto_root_title, "Advanced Audiobooks"))
                    .setIsBrowsable(true)
                    .setIsPlayable(false)
                    .setMediaType(MediaMetadata.MEDIA_TYPE_FOLDER_MIXED)
                    .setExtras(extras)
                    .build()
            )
            .build()
    }

    suspend fun getItem(mediaId: String): MediaItem? {
        return when {
            mediaId == ROOT_ID -> getRootItem()

            mediaId == TAB_CONTINUE -> browsableItem(TAB_CONTINUE, str(R.string.auto_tab_continue, "Continue Listening"), null, MediaMetadata.MEDIA_TYPE_FOLDER_MIXED)

            mediaId == TAB_DOWNLOADS -> browsableItem(TAB_DOWNLOADS, str(R.string.auto_tab_downloads, "Downloads"), null, MediaMetadata.MEDIA_TYPE_FOLDER_MIXED)

            mediaId == TAB_LIBRARIES -> browsableItem(TAB_LIBRARIES, str(R.string.auto_tab_libraries, "Libraries"), null, MediaMetadata.MEDIA_TYPE_FOLDER_MIXED)

            mediaId == TAB_BROWSE -> browsableItem(TAB_BROWSE, str(R.string.auto_tab_browse, "Browse"), null, MediaMetadata.MEDIA_TYPE_FOLDER_MIXED)

            mediaId == TAB_SERIES -> browsableItem(TAB_SERIES, str(R.string.auto_tab_series, "Series"), null, MediaMetadata.MEDIA_TYPE_FOLDER_MIXED)

            mediaId == TAB_AUTHORS -> browsableItem(TAB_AUTHORS, str(R.string.auto_tab_authors, "Authors"), null, MediaMetadata.MEDIA_TYPE_FOLDER_ARTISTS)

            mediaId.startsWith(PREFIX_LIBRARY) -> {
                val libId = mediaId.removePrefix(PREFIX_LIBRARY)
                if (!isValidStrictEntityId(libId)) return null
                val lib = suspendRunCatching { apiClient.listLibraries().firstOrNull { it.id == libId } }.getOrNull()
                browsableItem(mediaId, lib?.name ?: str(R.string.auto_fallback_library, "Library"), lib?.let { bookCountSubtitle(it.bookCount) }, MediaMetadata.MEDIA_TYPE_FOLDER_MIXED)
            }

            mediaId.startsWith(PREFIX_SERIES) -> {
                val seriesId = mediaId.removePrefix(PREFIX_SERIES)
                if (!isSafeOfflineFilterId(seriesId) || !isValidStrictEntityId(seriesId)) return null
                val series = suspendRunCatching { apiClient.getSeries(seriesId) }.getOrNull()
                browsableItem(mediaId, series?.name ?: str(R.string.auto_fallback_series, "Series"), series?.let { bookCountSubtitle(it.books.size) }, MediaMetadata.MEDIA_TYPE_FOLDER_MIXED)
            }

            mediaId.startsWith(PREFIX_AUTHOR) -> {
                val authorId = mediaId.removePrefix(PREFIX_AUTHOR)
                if (!isSafeOfflineFilterId(authorId) || !isValidStrictEntityId(authorId)) return null
                val author = suspendRunCatching { apiClient.getAuthor(authorId) }.getOrNull()
                browsableItem(mediaId, author?.name ?: str(R.string.auto_fallback_author, "Author"), author?.let { bookCountSubtitle(it.books.size) }, MediaMetadata.MEDIA_TYPE_FOLDER_ARTISTS)
            }

            mediaId.startsWith(PREFIX_BOOK) -> {
                val bookId = extractBookId(mediaId)
                if (!isValidStrictEntityId(bookId)) return null
                val local = withContext(Dispatchers.IO) { downloadStore?.getDownloadedBook(bookId) }
                if (local != null) {
                    if (!hasPlayableAudio(local)) return null
                    bookToPlayableItem(downloadedBookToSummary(local))
                } else {
                    val detail = suspendRunCatching { apiClient.getBook(bookId) }.getOrNull() ?: return null
                    if (!detail.hasAudio) return null
                    bookToPlayableItem(
                        BookSummaryDto(
                            id = detail.id,
                            libraryId = detail.libraryId,
                            title = detail.title,
                            subtitle = detail.subtitle,
                            author = detail.author,
                            authors = detail.authors,
                            series = detail.series,
                            seriesIndex = detail.seriesIndex,
                            durationSec = detail.durationSec,
                            hasAudio = detail.hasAudio,
                            coverUrl = detail.coverUrl,
                            progress = detail.progress,
                        )
                    )
                }
            }

            else -> null
        }
    }

    suspend fun getChildren(
        parentId: String,
        page: Int = 0,
        pageSize: Int = DEFAULT_PAGE_SIZE,
    ): List<MediaItem> {
        val safePage = page.coerceAtLeast(0)
        val safePageSize = pageSize.coerceIn(1, MAX_PAGE_SIZE)
        return when {
            parentId == ROOT_ID -> slicePage(rootTabs(), safePage, safePageSize)

            parentId == TAB_BROWSE -> slicePage(browseTabs(), safePage, safePageSize)

            parentId == TAB_CONTINUE -> {
                val books = suspendRunCatching {
                    apiClient.listBooks(
                        inProgress = true,
                        limit = safePageSize,
                        offset = safePage * safePageSize,
                        compact = true,
                        includeOrgStatus = false,
                        format = "audio",
                    ).items
                }.getOrElse { err ->
                    if (err is AuthExpiredException) throw err
                    val local = withContext(Dispatchers.IO) {
                        downloadStore?.listDownloadedBooks()
                            ?.filter { hasPlayableAudio(it) }
                            ?.map { downloadedBookToSummary(it) }
                            .orEmpty()
                    }
                    slicePage(
                        local.filter { b ->
                            val p = b.progress
                            p != null && !p.isFinished && (p.positionSec > 0.0 || p.trackId != null)
                        }.sortedByDescending { it.progress?.serverUpdatedAt ?: "" },
                        safePage,
                        safePageSize,
                    )
                }
                books.filter { it.hasAudio }.map { bookToPlayableItem(it) }
            }

            parentId == TAB_DOWNLOADS -> {
                val all = withContext(Dispatchers.IO) {
                    downloadStore?.listDownloadedBooks()
                        ?.filter { hasPlayableAudio(it) }
                        ?.map { bookToPlayableItem(downloadedBookToSummary(it)) }
                        .orEmpty()
                }
                slicePage(all, safePage, safePageSize)
            }

            parentId == TAB_LIBRARIES -> {
                val all = suspendRunCatching {
                    apiClient.listLibraries().map { lib ->
                        browsableItem(
                            id = "$PREFIX_LIBRARY${lib.id}",
                            title = lib.name,
                            subtitle = bookCountSubtitle(lib.bookCount),
                            mediaType = MediaMetadata.MEDIA_TYPE_FOLDER_MIXED,
                        )
                    }
                }.getOrElse { err ->
                    if (err is AuthExpiredException) throw err
                    offlineLibraryFolders()
                }
                slicePage(all, safePage, safePageSize)
            }

            parentId == TAB_SERIES -> {
                val all = suspendRunCatching {
                    apiClient.listSeries().map { series ->
                        browsableItem(
                            id = "$PREFIX_SERIES${series.id}",
                            title = series.name,
                            subtitle = bookCountSubtitle(series.bookCount),
                            mediaType = MediaMetadata.MEDIA_TYPE_FOLDER_MIXED,
                        )
                    }
                }.getOrElse { err ->
                    if (err is AuthExpiredException) throw err
                    offlineSeriesFolders()
                }
                slicePage(all, safePage, safePageSize)
            }

            parentId == TAB_AUTHORS -> {
                val all = suspendRunCatching {
                    apiClient.listAuthors().map { author ->
                        browsableItem(
                            id = "$PREFIX_AUTHOR${author.id}",
                            title = author.name,
                            subtitle = bookCountSubtitle(author.bookCount),
                            mediaType = MediaMetadata.MEDIA_TYPE_FOLDER_ARTISTS,
                        )
                    }
                }.getOrElse { err ->
                    if (err is AuthExpiredException) throw err
                    offlineAuthorFolders()
                }
                slicePage(all, safePage, safePageSize)
            }

            parentId.startsWith(PREFIX_LIBRARY) -> {
                val libId = parentId.removePrefix(PREFIX_LIBRARY)
                if (!isValidStrictEntityId(libId)) return emptyList()
                val books = suspendRunCatching {
                    apiClient.listBooks(
                        libraryId = libId,
                        sort = "title",
                        limit = safePageSize,
                        offset = safePage * safePageSize,
                        compact = true,
                        includeOrgStatus = false,
                        format = "audio",
                    ).items
                }.getOrElse { err ->
                    if (err is AuthExpiredException) throw err
                    val local = withContext(Dispatchers.IO) {
                        downloadStore?.listDownloadedBooks()
                            ?.filter { hasPlayableAudio(it) && it.book.libraryId == libId }
                            ?.map { downloadedBookToSummary(it) }
                            ?.sortedBy { it.title.lowercase() }
                            .orEmpty()
                    }
                    slicePage(local, safePage, safePageSize)
                }
                books.filter { it.hasAudio }.map { bookToPlayableItem(it) }
            }

            parentId.startsWith(PREFIX_SERIES) -> {
                val seriesId = parentId.removePrefix(PREFIX_SERIES)
                if (!isSafeOfflineFilterId(seriesId)) return emptyList()
                val all = if (isValidStrictEntityId(seriesId)) {
                    suspendRunCatching {
                        apiClient.getSeries(seriesId).books
                            .filter { it.hasAudio }
                            .map { bookToPlayableItem(it) }
                    }.getOrElse { err ->
                        if (err is AuthExpiredException) throw err
                        offlineSeriesChildren(seriesId)
                    }
                } else {
                    offlineSeriesChildren(seriesId)
                }
                slicePage(all, safePage, safePageSize)
            }

            parentId.startsWith(PREFIX_AUTHOR) -> {
                val authorId = parentId.removePrefix(PREFIX_AUTHOR)
                if (!isSafeOfflineFilterId(authorId)) return emptyList()
                val all = if (isValidStrictEntityId(authorId)) {
                    suspendRunCatching {
                        apiClient.getAuthor(authorId).books
                            .filter { it.hasAudio }
                            .map { bookToPlayableItem(it) }
                    }.getOrElse { err ->
                        if (err is AuthExpiredException) throw err
                        offlineAuthorChildren(authorId)
                    }
                } else {
                    offlineAuthorChildren(authorId)
                }
                slicePage(all, safePage, safePageSize)
            }

            else -> emptyList()
        }
    }

    suspend fun search(query: String): List<MediaItem> {
        val clean = query.trim()
        if (clean.isEmpty()) return emptyList()
        val books = suspendRunCatching {
            apiClient.listBooks(
                search = clean,
                limit = 25,
                compact = true,
                includeOrgStatus = false,
                format = "audio",
            ).items
        }
            .getOrElse { err ->
                if (err is AuthExpiredException) throw err
                val normQuery = normalizeOfflineSearchText(clean)
                val tokens = normQuery.split(Regex("\\s+")).filter { it.isNotEmpty() }
                if (tokens.isEmpty()) return emptyList()
                withContext(Dispatchers.IO) {
                    downloadStore?.listDownloadedBooks()
                        ?.filter { hasPlayableAudio(it) }
                        ?.mapNotNull { rec ->
                            val summary = downloadedBookToSummary(rec)
                            val titleNorm = normalizeOfflineSearchText(summary.title)
                            val subtitleNorm = normalizeOfflineSearchText(summary.subtitle)
                            val authorsNorm = normalizeOfflineSearchText(
                                (listOfNotNull(summary.author) + summary.authors.map { it.name }).joinToString(" ")
                            )
                            val seriesNorm = normalizeOfflineSearchText(
                                (listOfNotNull(summary.series) + rec.book.seriesList.map { it.name }).joinToString(" ")
                            )
                            val haystack = "$titleNorm $subtitleNorm $authorsNorm $seriesNorm"
                            if (!tokens.all { haystack.contains(it) }) return@mapNotNull null
                            val rank = when {
                                titleNorm == normQuery -> 0
                                titleNorm.startsWith(normQuery) -> 1
                                titleNorm.contains(normQuery) -> 2
                                seriesNorm.contains(normQuery) -> 3
                                authorsNorm.contains(normQuery) -> 4
                                else -> 5
                            }
                            rank to summary
                        }
                        ?.sortedWith(compareBy({ it.first }, { it.second.title.lowercase() }))
                        ?.take(25)
                        ?.map { it.second }
                        .orEmpty()
                }
            }
        return books.filter { it.hasAudio }.map { bookToPlayableItem(it) }
    }

    private fun normalizeOfflineSearchText(value: String?): String {
        if (value.isNullOrBlank()) return ""
        val decomposed = java.text.Normalizer.normalize(value, java.text.Normalizer.Form.NFKD)
        return decomposed
            .replace(Regex("\\p{M}+"), "")
            .replace(Regex("[\u2018\u2019\u201A\u201B\u2032\u02BC`]"), "'")
            .trim()
            .lowercase()
    }

    private fun downloadedBookToSummary(rec: com.audiobookserver.app.data.DownloadedBookRecord): BookSummaryDto = BookSummaryDto(
        id = rec.book.id,
        libraryId = rec.book.libraryId,
        title = rec.book.title,
        subtitle = rec.book.subtitle,
        author = rec.book.author,
        authors = rec.book.authors,
        series = rec.book.series,
        seriesIndex = rec.book.seriesIndex,
        durationSec = rec.book.durationSec,
        trackCount = rec.book.tracks.size,
        hasAudio = hasPlayableAudio(rec),
        hasEbook = rec.book.ebooks.isNotEmpty() || rec.ebookFiles.isNotEmpty(),
        ebookCount = maxOf(rec.book.ebooks.size, rec.ebookFiles.size),
        ebookFormats = rec.book.ebooks.map { it.format }.distinct(),
        readingProgressSummary = rec.book.readingProgressSummary,
        coverUrl = rec.book.coverUrl,
        progress = rec.book.progress,
    )

    private fun hasPlayableAudio(rec: com.audiobookserver.app.data.DownloadedBookRecord): Boolean = rec.book.hasAudio && (rec.book.tracks.isNotEmpty() || (rec.book.ebooks.isEmpty() && rec.ebookFiles.isEmpty()))

    private suspend fun offlineSeriesChildren(seriesId: String): List<MediaItem> = withContext(Dispatchers.IO) {
        downloadStore?.listDownloadedBooks()
            ?.filter { rec ->
                hasPlayableAudio(rec) &&
                    (
                        rec.book.series?.equals(seriesId, ignoreCase = true) == true ||
                            rec.book.seriesList.any { it.id == seriesId || it.name.equals(seriesId, ignoreCase = true) }
                        )
            }
            ?.map { bookToPlayableItem(downloadedBookToSummary(it)) }
            .orEmpty()
    }

    private suspend fun offlineAuthorChildren(authorId: String): List<MediaItem> = withContext(Dispatchers.IO) {
        downloadStore?.listDownloadedBooks()
            ?.filter { rec ->
                hasPlayableAudio(rec) &&
                    (
                        rec.book.author?.equals(authorId, ignoreCase = true) == true ||
                            rec.book.authors.any { it.id == authorId || it.name.equals(authorId, ignoreCase = true) }
                        )
            }
            ?.map { bookToPlayableItem(downloadedBookToSummary(it)) }
            .orEmpty()
    }

    private suspend fun offlineLibraryFolders(): List<MediaItem> = withContext(Dispatchers.IO) {
        val playable = downloadStore?.listDownloadedBooks()?.filter { hasPlayableAudio(it) }.orEmpty()
        playable.groupBy { it.book.libraryId }.entries
            .filter { !it.key.isNullOrBlank() }
            .map { (libId, recs) ->
                val resolvedName = recs.firstNotNullOfOrNull { it.libraryName?.takeIf(String::isNotBlank) }
                browsableItem(
                    id = "$PREFIX_LIBRARY$libId",
                    title = resolvedName ?: str(R.string.auto_fallback_library, "Library"),
                    subtitle = bookCountSubtitle(recs.size),
                    mediaType = MediaMetadata.MEDIA_TYPE_FOLDER_MIXED,
                )
            }
    }

    private suspend fun offlineSeriesFolders(): List<MediaItem> = withContext(Dispatchers.IO) {
        val playable = downloadStore?.listDownloadedBooks()?.filter { hasPlayableAudio(it) }.orEmpty()
        val bySeries = linkedMapOf<String, Pair<String, Int>>()
        for (rec in playable) {
            val entries = if (rec.book.seriesList.isNotEmpty()) {
                rec.book.seriesList.map { it.id to it.name }
            } else {
                val name = rec.book.series?.trim().orEmpty()
                if (name.isNotEmpty()) listOf(name to name) else emptyList()
            }
            for ((sId, sName) in entries) {
                val prev = bySeries[sId]
                bySeries[sId] = sName to ((prev?.second ?: 0) + 1)
            }
        }
        bySeries.entries.sortedBy { it.value.first.lowercase() }.map { (id, pair) ->
            browsableItem(
                id = "$PREFIX_SERIES$id",
                title = pair.first,
                subtitle = bookCountSubtitle(pair.second),
                mediaType = MediaMetadata.MEDIA_TYPE_FOLDER_MIXED,
            )
        }
    }

    private suspend fun offlineAuthorFolders(): List<MediaItem> = withContext(Dispatchers.IO) {
        val playable = downloadStore?.listDownloadedBooks()?.filter { hasPlayableAudio(it) }.orEmpty()
        val byAuthor = linkedMapOf<String, Pair<String, Int>>()
        for (rec in playable) {
            val entries = if (rec.book.authors.isNotEmpty()) {
                rec.book.authors.map { it.id to it.name }
            } else {
                val name = rec.book.author?.trim().orEmpty()
                if (name.isNotEmpty()) listOf(name to name) else emptyList()
            }
            for ((aId, aName) in entries) {
                val prev = byAuthor[aId]
                byAuthor[aId] = aName to ((prev?.second ?: 0) + 1)
            }
        }
        byAuthor.entries.sortedBy { it.value.first.lowercase() }.map { (id, pair) ->
            browsableItem(
                id = "$PREFIX_AUTHOR$id",
                title = pair.first,
                subtitle = bookCountSubtitle(pair.second),
                mediaType = MediaMetadata.MEDIA_TYPE_FOLDER_ARTISTS,
            )
        }
    }

    private fun rootTabs(): List<MediaItem> = listOf(
        browsableItem(TAB_CONTINUE, str(R.string.auto_tab_continue, "Continue Listening"), null, MediaMetadata.MEDIA_TYPE_FOLDER_MIXED),
        browsableItem(TAB_DOWNLOADS, str(R.string.auto_tab_downloads, "Downloads"), null, MediaMetadata.MEDIA_TYPE_FOLDER_MIXED),
        browsableItem(TAB_LIBRARIES, str(R.string.auto_tab_libraries, "Libraries"), null, MediaMetadata.MEDIA_TYPE_FOLDER_MIXED),
        browsableItem(TAB_BROWSE, str(R.string.auto_tab_browse, "Browse"), str(R.string.auto_tab_browse_subtitle, "Series & Authors"), MediaMetadata.MEDIA_TYPE_FOLDER_MIXED),
    )

    private fun browseTabs(): List<MediaItem> = listOf(
        browsableItem(TAB_SERIES, str(R.string.auto_tab_series, "Series"), null, MediaMetadata.MEDIA_TYPE_FOLDER_MIXED),
        browsableItem(TAB_AUTHORS, str(R.string.auto_tab_authors, "Authors"), null, MediaMetadata.MEDIA_TYPE_FOLDER_ARTISTS),
    )

    private fun browsableItem(
        id: String,
        title: String,
        subtitle: String?,
        mediaType: Int,
    ): MediaItem = MediaItem.Builder()
        .setMediaId(id)
        .setMediaMetadata(
            MediaMetadata.Builder()
                .setTitle(title)
                .setSubtitle(subtitle)
                .setIsBrowsable(true)
                .setIsPlayable(false)
                .setMediaType(mediaType)
                .build()
        )
        .build()

    fun bookToPlayableItem(book: BookSummaryDto): MediaItem {
        val authorText = book.author?.takeIf { it.isNotBlank() }
            ?: book.authors.joinToString(", ") { it.name }.ifBlank { str(R.string.auto_unknown_author, "Unknown Author") }
        val seriesText = book.series?.let { s ->
            if (!book.seriesIndex.isNullOrBlank()) "$s #${book.seriesIndex}" else s
        }
        val coverUri = if (book.coverUrl != null) {
            CoverContentProvider.uriForBook(
                book.id,
                version = CoverContentProvider.extractCoverVersionToken(book.coverUrl),
            )
        } else {
            null
        }

        return MediaItem.Builder()
            .setMediaId("$PREFIX_BOOK${book.id}")
            .setMediaMetadata(
                MediaMetadata.Builder()
                    .setTitle(book.title)
                    .setArtist(authorText)
                    .setSubtitle(seriesText ?: authorText)
                    .setArtworkUri(coverUri)
                    .setIsBrowsable(false)
                    .setIsPlayable(true)
                    .setMediaType(MediaMetadata.MEDIA_TYPE_AUDIO_BOOK_CHAPTER)
                    .build()
            )
            .build()
    }

    companion object {
        const val ROOT_ID = "ROOT"
        const val TAB_CONTINUE = "TAB_CONTINUE"
        const val TAB_DOWNLOADS = "TAB_DOWNLOADS"
        const val TAB_LIBRARIES = "TAB_LIBRARIES"
        const val TAB_BROWSE = "TAB_BROWSE"
        const val TAB_SERIES = "TAB_SERIES"
        const val TAB_AUTHORS = "TAB_AUTHORS"

        const val PREFIX_LIBRARY = "LIB:"
        const val PREFIX_SERIES = "SERIES:"
        const val PREFIX_AUTHOR = "AUTHOR:"
        const val PREFIX_BOOK = "BOOK:"

        const val DEFAULT_PAGE_SIZE = 100
        const val MAX_PAGE_SIZE = 150

        fun <T> slicePage(items: List<T>, page: Int, pageSize: Int): List<T> {
            val safePage = page.coerceAtLeast(0)
            val safeSize = pageSize.coerceIn(1, MAX_PAGE_SIZE)
            val from = safePage * safeSize
            if (from >= items.size) return emptyList()
            val to = (from + safeSize).coerceAtMost(items.size)
            return items.subList(from, to)
        }

        fun extractBookId(mediaId: String): String {
            val stripped = if (mediaId.startsWith(PREFIX_BOOK)) mediaId.removePrefix(PREFIX_BOOK) else mediaId
            return stripped.substringBefore(':')
        }

        internal val STRICT_MEDIA_ENTITY_ID_REGEX = Regex("^[A-Za-z0-9_-]{1,64}$")
        private val UNSAFE_OFFLINE_FILTER_TOKENS = listOf("/", "\\", "..", "?", "#", "%")

        internal fun isValidStrictEntityId(id: String): Boolean = STRICT_MEDIA_ENTITY_ID_REGEX.matches(id)

        internal fun isSafeOfflineFilterId(id: String): Boolean {
            if (id.isBlank() || id.length > 128) return false
            if (UNSAFE_OFFLINE_FILTER_TOKENS.any { id.contains(it) }) return false
            return id.none { it < ' ' || it == '\u007F' }
        }
    }
}

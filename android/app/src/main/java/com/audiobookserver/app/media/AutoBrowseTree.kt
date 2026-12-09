package com.audiobookserver.app.media

import com.audiobookserver.app.data.suspendRunCatching

import android.os.Bundle
import androidx.annotation.OptIn
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.MediaConstants
import com.audiobookserver.app.data.ApiClient
import com.audiobookserver.app.data.BookSummaryDto
import com.audiobookserver.app.data.CoverContentProvider
import com.audiobookserver.app.data.DownloadStore

@OptIn(UnstableApi::class)
class AutoBrowseTree(
    private val apiClient: ApiClient,
    private val downloadStore: DownloadStore? = null,
) {
    fun getRootItem(): MediaItem {
        val extras = Bundle().apply {
            putInt(
                MediaConstants.EXTRAS_KEY_CONTENT_STYLE_BROWSABLE,
                MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM,
            )
            putInt(
                MediaConstants.EXTRAS_KEY_CONTENT_STYLE_PLAYABLE,
                MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM,
            )
        }
        return MediaItem.Builder()
            .setMediaId(ROOT_ID)
            .setMediaMetadata(
                MediaMetadata.Builder()
                    .setTitle("Audiobook Server")
                    .setIsBrowsable(true)
                    .setIsPlayable(false)
                    .setMediaType(MediaMetadata.MEDIA_TYPE_FOLDER_MIXED)
                    .setExtras(extras)
                    .build()
            )
            .build()
    }

    suspend fun getChildren(parentId: String): List<MediaItem> {
        return when {
            parentId == ROOT_ID -> rootTabs()
            parentId == TAB_CONTINUE -> {
                val books = suspendRunCatching { apiClient.listBooks(sort = "recent", limit = 100).items }
                    .getOrElse {
                        downloadStore?.listDownloadedBooks()?.map { rec ->
                            BookSummaryDto(
                                id = rec.book.id,
                                libraryId = rec.book.libraryId,
                                title = rec.book.title,
                                subtitle = rec.book.subtitle,
                                author = rec.book.author,
                                authors = rec.book.authors,
                                series = rec.book.series,
                                seriesIndex = rec.book.seriesIndex,
                                durationSec = rec.book.durationSec,
                                coverUrl = rec.book.coverUrl,
                                progress = rec.book.progress,
                            )
                        }.orEmpty()
                    }
                books.filter { b ->
                    val p = b.progress
                    p != null && !p.isFinished && (p.positionSec > 0.0 || p.trackId != null)
                }
                    .sortedByDescending { it.progress?.serverUpdatedAt ?: "" }
                    .map { bookToPlayableItem(it) }
            }
            parentId == TAB_DOWNLOADS -> {
                downloadStore?.listDownloadedBooks()?.map { rec ->
                    bookToPlayableItem(
                        BookSummaryDto(
                            id = rec.book.id,
                            libraryId = rec.book.libraryId,
                            title = rec.book.title,
                            subtitle = rec.book.subtitle,
                            author = rec.book.author,
                            authors = rec.book.authors,
                            series = rec.book.series,
                            seriesIndex = rec.book.seriesIndex,
                            durationSec = rec.book.durationSec,
                            coverUrl = rec.book.coverUrl,
                            progress = rec.book.progress,
                        )
                    )
                }.orEmpty()
            }
            parentId == TAB_LIBRARIES -> {
                apiClient.listLibraries().map { lib ->
                    browsableItem(
                        id = "$PREFIX_LIBRARY${lib.id}",
                        title = lib.name,
                        subtitle = "${lib.bookCount} books",
                        mediaType = MediaMetadata.MEDIA_TYPE_FOLDER_MIXED,
                    )
                }
            }
            parentId == TAB_SERIES -> {
                apiClient.listSeries().map { series ->
                    browsableItem(
                        id = "$PREFIX_SERIES${series.id}",
                        title = series.name,
                        subtitle = "${series.bookCount} books",
                        mediaType = MediaMetadata.MEDIA_TYPE_FOLDER_MIXED,
                    )
                }
            }
            parentId == TAB_AUTHORS -> {
                apiClient.listAuthors().map { author ->
                    browsableItem(
                        id = "$PREFIX_AUTHOR${author.id}",
                        title = author.name,
                        subtitle = "${author.bookCount} books",
                        mediaType = MediaMetadata.MEDIA_TYPE_FOLDER_ARTISTS,
                    )
                }
            }
            parentId.startsWith(PREFIX_LIBRARY) -> {
                val libId = parentId.removePrefix(PREFIX_LIBRARY)
                apiClient.listBooks(libraryId = libId, sort = "title", limit = 150).items
                    .map { bookToPlayableItem(it) }
            }
            parentId.startsWith(PREFIX_SERIES) -> {
                val seriesId = parentId.removePrefix(PREFIX_SERIES)
                apiClient.getSeries(seriesId).books.map { bookToPlayableItem(it) }
            }
            parentId.startsWith(PREFIX_AUTHOR) -> {
                val authorId = parentId.removePrefix(PREFIX_AUTHOR)
                apiClient.getAuthor(authorId).books.map { bookToPlayableItem(it) }
            }
            else -> emptyList()
        }
    }

    suspend fun search(query: String): List<MediaItem> {
        val clean = query.trim()
        if (clean.isEmpty()) return emptyList()
        return apiClient.listBooks(search = clean, limit = 25).items.map { bookToPlayableItem(it) }
    }

    private fun rootTabs(): List<MediaItem> = listOf(
        browsableItem(TAB_CONTINUE, "Continue Listening", null, MediaMetadata.MEDIA_TYPE_FOLDER_MIXED),
        browsableItem(TAB_DOWNLOADS, "Downloads", null, MediaMetadata.MEDIA_TYPE_FOLDER_MIXED),
        browsableItem(TAB_LIBRARIES, "Libraries", null, MediaMetadata.MEDIA_TYPE_FOLDER_MIXED),
        browsableItem(TAB_SERIES, "Series", null, MediaMetadata.MEDIA_TYPE_FOLDER_MIXED),
        browsableItem(TAB_AUTHORS, "Authors", null, MediaMetadata.MEDIA_TYPE_FOLDER_ARTISTS),
    )

    private fun browsableItem(
        id: String,
        title: String,
        subtitle: String?,
        mediaType: Int,
    ): MediaItem {
        return MediaItem.Builder()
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
    }

    fun bookToPlayableItem(book: BookSummaryDto): MediaItem {
        val authorText = book.author?.takeIf { it.isNotBlank() }
            ?: book.authors.joinToString(", ") { it.name }.ifBlank { "Unknown Author" }
        val seriesText = book.series?.let { s ->
            if (!book.seriesIndex.isNullOrBlank()) "$s #${book.seriesIndex}" else s
        }
        val coverUri = if (book.coverUrl != null) {
            CoverContentProvider.uriForBook(
                book.id,
                version = CoverContentProvider.extractCoverVersionToken(book.coverUrl),
            )
        } else null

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
        const val TAB_SERIES = "TAB_SERIES"
        const val TAB_AUTHORS = "TAB_AUTHORS"

        const val PREFIX_LIBRARY = "LIB:"
        const val PREFIX_SERIES = "SERIES:"
        const val PREFIX_AUTHOR = "AUTHOR:"
        const val PREFIX_BOOK = "BOOK:"

        fun extractBookId(mediaId: String): String =
            if (mediaId.startsWith(PREFIX_BOOK)) mediaId.removePrefix(PREFIX_BOOK) else mediaId
    }
}

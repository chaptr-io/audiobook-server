package com.audiobookserver.app.data

import android.os.StatFs
import com.audiobookserver.app.media.ChapterTimelineHelper
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File
import kotlin.math.abs

object DownloadSyncHelper {
    fun tracksMatch(localTracks: List<TrackDto>, serverTracks: List<TrackDto>): Boolean {
        if (localTracks.size != serverTracks.size) return false
        for (idx in localTracks.indices) {
            val local = localTracks[idx]
            val server = serverTracks[idx]
            if (local.id != server.id) return false
            if (local.fingerprint.isNotBlank() && server.fingerprint.isNotBlank()) {
                if (local.fingerprint != server.fingerprint) return false
            } else {
                if (local.sizeBytes > 0L && server.sizeBytes > 0L && local.sizeBytes != server.sizeBytes) {
                    return false
                }
                if (abs(local.durationSec - server.durationSec) > 0.5) {
                    return false
                }
            }
        }
        return true
    }

    fun selectLocalBookForVersionPlayback(
        localBook: BookDetailDto?,
        versionId: String?,
    ): BookDetailDto? {
        if (localBook == null || localBook.tracks.isEmpty()) return null
        if (!versionId.isNullOrBlank() && localBook.activeVersionId != versionId) return null
        return localBook
    }

    fun resolvePlaybackBook(
        serverBook: BookDetailDto?,
        localBook: BookDetailDto?,
    ): Pair<BookDetailDto?, Boolean> {
        if (serverBook == null || serverBook.tracks.isEmpty()) {
            if (localBook == null || localBook.tracks.isEmpty()) {
                return (serverBook ?: localBook) to false
            }
            val mergedProgress = serverBook?.progress ?: localBook.progress
            val merged = localBook.copy(
                progress = ChapterTimelineHelper.remapProgressToTracks(
                    localBook.tracks,
                    mergedProgress,
                    localBook.durationSec,
                ),
            )
            return merged to true
        }
        if (localBook != null && localBook.tracks.isNotEmpty() && !tracksMatch(localBook.tracks, serverBook.tracks)) {
            val protectedBook = serverBook.copy(
                tracks = localBook.tracks,
                chapters = localBook.chapters,
                durationSec = localBook.durationSec,
                progress = ChapterTimelineHelper.remapProgressToTracks(
                    localBook.tracks,
                    serverBook.progress,
                    localBook.durationSec,
                ),
            )
            return protectedBook to true
        }
        return serverBook to false
    }

    /**
     * Merges freshly fetched server metadata into an actively loaded [current] book
     * without replacing live playback `progress`, and without clobbering `tracks`,
     * `chapters`, or `durationSec` when the server's active version differs from the
     * tracks currently loaded in ExoPlayer (e.g., an older multi-track MP3 download
     * after the server converted the book to a single-file M4B).
     */
    fun mergeActiveBookMetadata(
        current: BookDetailDto,
        fresh: BookDetailDto,
    ): BookDetailDto {
        val preservedProgress = current.progress ?: fresh.progress
        if (current.tracks.isNotEmpty() && !tracksMatch(current.tracks, fresh.tracks)) {
            return fresh.copy(
                activeVersionId = current.activeVersionId,
                loudness = current.loudness,
                tracks = current.tracks,
                chapters = current.chapters,
                durationSec = current.durationSec,
                progress = preservedProgress,
            )
        }
        return fresh.copy(
            progress = preservedProgress,
        )
    }
}

class DownloadStore(
    private val rootDir: File,
    private val activeServerIdProvider: (() -> String)? = null,
) {
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }
    private data class CachedRecordEntry(
        val lastModified: Long,
        val length: Long,
        val record: DownloadedBookRecord,
    )

    private val lock = Any()
    private val recordCache = HashMap<String, CachedRecordEntry>()

    private fun readRecordLocked(file: File): DownloadedBookRecord? {
        if (!file.exists()) {
            recordCache.remove(file.absolutePath)
            return null
        }
        val mtime = file.lastModified()
        val len = file.length()
        val cached = recordCache[file.absolutePath]
        if (cached != null && cached.lastModified == mtime && cached.length == len) {
            return cached.record
        }
        val decoded = runCatching {
            json.decodeFromString<DownloadedBookRecord>(file.readText())
        }.getOrNull() ?: return null
        recordCache[file.absolutePath] = CachedRecordEntry(mtime, len, decoded)
        return decoded
    }

    private fun invalidateCachePrefixLocked(dir: File) {
        val prefix = dir.absolutePath + File.separator
        val iter = recordCache.keys.iterator()
        while (iter.hasNext()) {
            val key = iter.next()
            if (key == dir.absolutePath || key.startsWith(prefix)) {
                iter.remove()
            }
        }
    }

    private fun serverDir(serverId: String? = activeServerIdProvider?.invoke()): File {
        if (serverId == null) return rootDir
        val safeServerId = sanitizeId(serverId.ifBlank { ServerConfigStore.DEFAULT_SERVER_ID })
        return File(File(rootDir, SERVERS_DIR_NAME), safeServerId)
    }

    fun bookDir(bookId: String): File = synchronized(lock) {
        File(serverDir(), sanitizeId(bookId))
    }

    fun bookDirForServer(serverId: String, bookId: String): File = synchronized(lock) {
        File(serverDir(serverId), sanitizeId(bookId))
    }

    fun metadataFile(bookId: String): File = File(bookDir(bookId), "metadata.json")

    fun coverFileFor(bookId: String): File = File(bookDir(bookId), "cover.img")

    fun trackFileFor(bookId: String, trackIndex: Int, trackId: String, filename: String): File {
        val ext = filename.substringAfterLast('.', "").lowercase()
            .takeIf { it.isNotBlank() && it.length <= 8 && it.all { c -> c.isLetterOrDigit() } }
            ?: "bin"
        val padded = trackIndex.toString().padStart(4, '0')
        return File(bookDir(bookId), "track_${padded}_${sanitizeId(trackId)}.$ext")
    }

    fun saveDownloadedBook(record: DownloadedBookRecord) {
        synchronized(lock) {
            val dir = bookDir(record.book.id)
            val file = File(dir, "metadata.json")
            writeMetadataFileLocked(dir, file, record)
        }
    }

    fun getDownloadedBook(bookId: String): DownloadedBookRecord? {
        synchronized(lock) {
            return readRecordLocked(metadataFile(bookId))
        }
    }

    fun listDownloadedBooks(): List<DownloadedBookRecord> {
        synchronized(lock) {
            return listDownloadedBooksInDir(serverDir())
        }
    }

    fun listDownloadedBookCountForServer(serverId: String): Int {
        synchronized(lock) {
            val dirs = serverDir(serverId).listFiles { f -> f.isDirectory } ?: return 0
            return dirs.count { dir -> File(dir, "metadata.json").isFile }
        }
    }

    fun deleteAllForServer(serverId: String) {
        synchronized(lock) {
            val dir = serverDir(serverId)
            dir.deleteRecursively()
            invalidateCachePrefixLocked(dir)
        }
    }

    private fun listDownloadedBooksInDir(dirRoot: File): List<DownloadedBookRecord> {
        val dirs = dirRoot.listFiles { f -> f.isDirectory } ?: return emptyList()
        return dirs.mapNotNull { dir ->
            readRecordLocked(File(dir, "metadata.json"))
        }.sortedByDescending { it.downloadedAt }
    }

    fun isBookDownloaded(bookId: String): Boolean {
        val record = getDownloadedBook(bookId) ?: return false
        val dir = bookDir(bookId)
        if (record.book.tracks.isEmpty()) {
            val ebookRel = record.ebookFile ?: return false
            val ef = File(dir, ebookRel)
            return ef.exists() && ef.length() > 0L
        }
        return record.book.tracks.all { track ->
            val relName = record.trackFiles[track.id] ?: return@all false
            val f = File(dir, relName)
            f.exists() && f.length() > 0L
        }
    }

    fun ebookFileFor(bookId: String, filename: String? = null): File {
        val ext = extractSafeEbookExtension(filename)
        return File(bookDir(bookId), "book$ext")
    }

    private fun extractSafeEbookExtension(filename: String?): String {
        val lower = filename?.trim()?.lowercase().orEmpty()
        if (lower.endsWith(".fb2.zip")) return ".fb2.zip"
        val dot = lower.lastIndexOf('.')
        if (dot > 0) {
            val ext = lower.substring(dot)
            if (ext in setOf(".epub", ".pdf", ".azw3", ".mobi", ".azw", ".fb2", ".fbz", ".cbz")) {
                return ext
            }
        }
        return ".epub"
    }

    fun alignmentFileFor(bookId: String): File = File(bookDir(bookId), "alignment.json")

    fun getLocalEbookFile(bookId: String): File? {
        val record = getDownloadedBook(bookId) ?: return null
        val relName = record.ebookFile ?: return null
        val f = File(bookDir(bookId), relName)
        return if (f.exists() && f.length() > 0L) f else null
    }

    fun getLocalAlignmentFile(bookId: String): File? {
        val record = getDownloadedBook(bookId) ?: return null
        val relName = record.alignmentFile ?: return null
        val f = File(bookDir(bookId), relName)
        return if (f.exists() && f.length() > 0L) f else null
    }

    fun updateLocalReadingProgress(
        bookId: String,
        readingProgress: ReadingProgressDto,
        serverId: String? = activeServerIdProvider?.invoke(),
    ) {
        synchronized(lock) {
            val dir = if (serverId != null) bookDirForServer(serverId, bookId) else bookDir(bookId)
            val file = File(dir, "metadata.json")
            val existing = readRecordLocked(file) ?: return
            val updated = existing.copy(book = existing.book.copy(readingProgress = readingProgress))
            writeMetadataFileLocked(dir, file, updated)
        }
    }

    fun getLocalTrackFile(bookId: String, trackId: String): File? {
        val record = getDownloadedBook(bookId) ?: return null
        val relName = record.trackFiles[trackId] ?: return null
        val f = File(bookDir(bookId), relName)
        return if (f.exists() && f.length() > 0L) f else null
    }

    fun getLocalTrackFiles(bookId: String): Map<String, File> {
        val record = getDownloadedBook(bookId) ?: return emptyMap()
        if (record.trackFiles.isEmpty()) return emptyMap()
        val dir = bookDir(bookId)
        val result = HashMap<String, File>(record.trackFiles.size)
        for ((trackId, relName) in record.trackFiles) {
            val f = File(dir, relName)
            if (f.exists() && f.length() > 0L) {
                result[trackId] = f
            }
        }
        return result
    }

    fun getLocalCoverFile(bookId: String): File? {
        val f = coverFileFor(bookId)
        return if (f.exists() && f.length() > 0L) f else null
    }

    fun updateLocalBookProgress(
        bookId: String,
        progress: ProgressDto,
        serverId: String? = activeServerIdProvider?.invoke(),
    ) {
        updateLocalBookProgressForServer(serverId, bookId, progress)
    }

    fun updateLocalBookProgressForServer(serverId: String?, bookId: String, progress: ProgressDto) {
        synchronized(lock) {
            val dir = if (serverId != null) bookDirForServer(serverId, bookId) else bookDir(bookId)
            val file = File(dir, "metadata.json")
            val existing = readRecordLocked(file) ?: return
            val updated = existing.copy(book = existing.book.copy(progress = progress))
            writeMetadataFileLocked(dir, file, updated)
        }
    }

    fun updateLocalBookBookmarks(bookId: String, bookmarks: List<BookmarkDto>) {
        updateLocalBookBookmarksForServer(activeServerIdProvider?.invoke(), bookId, bookmarks)
    }

    fun updateLocalBookBookmarksForServer(
        serverId: String?,
        bookId: String,
        bookmarks: List<BookmarkDto>,
    ) {
        synchronized(lock) {
            val dir = if (serverId != null) bookDirForServer(serverId, bookId) else bookDir(bookId)
            val file = File(dir, "metadata.json")
            val existing = readRecordLocked(file) ?: return
            val updated = existing.copy(book = existing.book.copy(bookmarks = bookmarks))
            writeMetadataFileLocked(dir, file, updated)
        }
    }

    private fun writeMetadataFileLocked(dir: File, file: File, record: DownloadedBookRecord) {
        dir.mkdirs()
        FileAtomics.writeTextAtomically(file, json.encodeToString(record))
        recordCache[file.absolutePath] = CachedRecordEntry(
            lastModified = file.lastModified(),
            length = file.length(),
            record = record,
        )
    }

    fun updateLocalBookMetadata(
        bookId: String,
        freshBook: BookDetailDto,
        preserveExistingBookmarks: Boolean = false,
    ): Boolean {
        synchronized(lock) {
            val existing = getDownloadedBook(bookId) ?: return false
            if (!DownloadSyncHelper.tracksMatch(existing.book.tracks, freshBook.tracks)) {
                return false
            }
            val existingRp = existing.book.readingProgress
            val freshRp = freshBook.readingProgress
            val mergedRp = when {
                existingRp == null -> freshRp
                freshRp == null -> existingRp
                else -> {
                    val existingTs = existingRp.clientUpdatedAt.ifBlank { existingRp.serverUpdatedAt }
                    val freshTs = freshRp.clientUpdatedAt.ifBlank { freshRp.serverUpdatedAt }
                    if (existingTs >= freshTs) existingRp else freshRp
                }
            }
            val mergedEbook =
                if (existing.ebookFile != null && existing.book.ebook != null &&
                    freshBook.ebook?.sha256 != existing.book.ebook.sha256
                ) {
                    existing.book.ebook
                } else {
                    freshBook.ebook
                }
            val merged = freshBook.copy(
                progress = selectNewerProgress(existing.book.progress, freshBook.progress),
                readingProgress = mergedRp,
                ebook = mergedEbook,
                bookmarks = if (preserveExistingBookmarks) existing.book.bookmarks else freshBook.bookmarks,
            )
            saveDownloadedBook(existing.copy(book = merged))
            return true
        }
    }

    fun cleanupObsoleteTrackFiles(bookId: String, keepFilenames: Set<String>) {
        synchronized(lock) {
            val dir = bookDir(bookId)
            val files = dir.listFiles { f ->
                f.isFile && f.name.startsWith("track_") && !keepFilenames.contains(f.name)
            } ?: return
            for (file in files) {
                file.delete()
            }
        }
    }

    fun cleanupStagedUpdateFiles(bookId: String) {
        synchronized(lock) {
            val dir = bookDir(bookId)
            val files = dir.listFiles { f ->
                f.isFile && f.name.startsWith("update_")
            } ?: return
            for (file in files) {
                file.delete()
            }
        }
    }

    fun cleanupOrphanedDownloads(
        activeBookIds: Set<String> = emptySet(),
        maxAgeMs: Long = 24L * 60L * 60L * 1000L,
    ) {
        synchronized(lock) {
            val dirRoot = serverDir()
            val dirs = dirRoot.listFiles { f -> f.isDirectory } ?: return
            val cutoff = System.currentTimeMillis() - maxAgeMs
            val safeActiveIds = activeBookIds.mapTo(HashSet()) { sanitizeId(it) }
            for (dir in dirs) {
                if (safeActiveIds.contains(dir.name)) continue
                val meta = File(dir, "metadata.json")
                if (meta.exists()) {
                    val stagedFiles = dir.listFiles { f -> f.isFile && f.name.startsWith("update_") }
                    if (stagedFiles != null) {
                        for (staged in stagedFiles) {
                            if (staged.lastModified() < cutoff) {
                                staged.delete()
                            }
                        }
                    }
                    continue
                }
                val latestMod = dir.listFiles()?.maxOfOrNull { it.lastModified() } ?: dir.lastModified()
                if (latestMod < cutoff) {
                    dir.deleteRecursively()
                }
            }
        }
    }

    fun deleteBook(bookId: String) {
        synchronized(lock) {
            val dir = bookDir(bookId)
            dir.deleteRecursively()
            invalidateCachePrefixLocked(dir)
        }
    }

    fun totalDownloadedBytes(): Long {
        return listDownloadedBooks().sumOf { it.totalBytes.coerceAtLeast(0L) }
    }

    fun availableStorageBytes(): Long? {
        return runCatching {
            val stat = StatFs(rootDir.absolutePath)
            if (stat.blockCountLong > 0L) {
                stat.availableBytes
            } else {
                rootDir.usableSpace.takeIf { it > 0L }
            }
        }.getOrNull()
    }

    private fun sanitizeId(id: String): String {
        val cleaned = id.replace(INVALID_ID_CHARS_REGEX, "_")
        return cleaned.ifEmpty { "_" }
    }

    companion object {
        private const val SERVERS_DIR_NAME = "servers"
        private val INVALID_ID_CHARS_REGEX = Regex("[^a-zA-Z0-9_-]")

        internal fun selectNewerProgress(
            existing: ProgressDto?,
            incoming: ProgressDto?,
        ): ProgressDto? {
            if (existing == null) return incoming
            if (incoming == null) return existing
            val existingTs = existing.clientUpdatedAt.ifBlank { existing.serverUpdatedAt }
            val incomingTs = incoming.clientUpdatedAt.ifBlank { incoming.serverUpdatedAt }
            if (existingTs.isBlank()) return incoming
            if (incomingTs.isBlank()) return existing
            return if (OfflineSyncStore.isTimestampNewerOrEqual(incomingTs, existingTs)) {
                incoming
            } else {
                existing
            }
        }
    }
}

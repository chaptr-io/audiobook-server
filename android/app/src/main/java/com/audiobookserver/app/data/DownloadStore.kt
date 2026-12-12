package com.audiobookserver.app.data

import android.os.StatFs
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

    fun resolvePlaybackBook(
        serverBook: BookDetailDto?,
        localBook: BookDetailDto?,
    ): Pair<BookDetailDto?, Boolean> {
        if (serverBook == null || serverBook.tracks.isEmpty()) {
            if (localBook == null || localBook.tracks.isEmpty()) {
                return (serverBook ?: localBook) to false
            }
            val merged = localBook.copy(
                progress = serverBook?.progress ?: localBook.progress,
            )
            return merged to true
        }
        if (localBook != null && localBook.tracks.isNotEmpty() && !tracksMatch(localBook.tracks, serverBook.tracks)) {
            val protectedBook = serverBook.copy(
                tracks = localBook.tracks,
                chapters = localBook.chapters,
                durationSec = localBook.durationSec,
            )
            return protectedBook to true
        }
        return serverBook to false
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
    private val lock = Any()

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
            dir.mkdirs()
            val file = metadataFile(record.book.id)
            val tmp = File(dir, "metadata.json.tmp")
            tmp.writeText(json.encodeToString(record))
            if (!tmp.renameTo(file)) {
                tmp.copyTo(file, overwrite = true)
                tmp.delete()
            }
        }
    }

    fun getDownloadedBook(bookId: String): DownloadedBookRecord? {
        synchronized(lock) {
            val file = metadataFile(bookId)
            if (!file.exists()) return null
            return runCatching { json.decodeFromString<DownloadedBookRecord>(file.readText()) }.getOrNull()
        }
    }

    fun listDownloadedBooks(): List<DownloadedBookRecord> {
        synchronized(lock) {
            return listDownloadedBooksInDir(serverDir())
        }
    }

    fun listDownloadedBookCountForServer(serverId: String): Int {
        synchronized(lock) {
            return listDownloadedBooksInDir(serverDir(serverId)).size
        }
    }

    fun deleteAllForServer(serverId: String) {
        synchronized(lock) {
            serverDir(serverId).deleteRecursively()
        }
    }

    private fun listDownloadedBooksInDir(dirRoot: File): List<DownloadedBookRecord> {
        val dirs = dirRoot.listFiles { f -> f.isDirectory } ?: return emptyList()
        return dirs.mapNotNull { dir ->
            val meta = File(dir, "metadata.json")
            if (!meta.exists()) return@mapNotNull null
            runCatching { json.decodeFromString<DownloadedBookRecord>(meta.readText()) }.getOrNull()
        }.sortedByDescending { it.downloadedAt }
    }

    fun isBookDownloaded(bookId: String): Boolean {
        val record = getDownloadedBook(bookId) ?: return false
        if (record.book.tracks.isEmpty()) return false
        return record.book.tracks.all { track ->
            val relName = record.trackFiles[track.id] ?: return@all false
            val f = File(bookDir(bookId), relName)
            f.exists() && f.length() > 0L
        }
    }

    fun getLocalTrackFile(bookId: String, trackId: String): File? {
        val record = getDownloadedBook(bookId) ?: return null
        val relName = record.trackFiles[trackId] ?: return null
        val f = File(bookDir(bookId), relName)
        return if (f.exists() && f.length() > 0L) f else null
    }

    fun getLocalCoverFile(bookId: String): File? {
        val f = coverFileFor(bookId)
        return if (f.exists() && f.length() > 0L) f else null
    }

    fun updateLocalBookProgress(bookId: String, progress: ProgressDto) {
        updateLocalBookProgressForServer(activeServerIdProvider?.invoke(), bookId, progress)
    }

    fun updateLocalBookProgressForServer(serverId: String?, bookId: String, progress: ProgressDto) {
        synchronized(lock) {
            val dir = if (serverId != null) bookDirForServer(serverId, bookId) else bookDir(bookId)
            val file = File(dir, "metadata.json")
            if (!file.exists()) return
            val existing = runCatching {
                json.decodeFromString<DownloadedBookRecord>(file.readText())
            }.getOrNull() ?: return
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
            if (!file.exists()) return
            val existing = runCatching {
                json.decodeFromString<DownloadedBookRecord>(file.readText())
            }.getOrNull() ?: return
            val updated = existing.copy(book = existing.book.copy(bookmarks = bookmarks))
            writeMetadataFileLocked(dir, file, updated)
        }
    }

    private fun writeMetadataFileLocked(dir: File, file: File, record: DownloadedBookRecord) {
        dir.mkdirs()
        val tmp = File(dir, "metadata.json.tmp")
        tmp.writeText(json.encodeToString(record))
        if (!tmp.renameTo(file)) {
            tmp.copyTo(file, overwrite = true)
            tmp.delete()
        }
    }

    fun updateLocalBookMetadata(bookId: String, freshBook: BookDetailDto): Boolean {
        synchronized(lock) {
            val existing = getDownloadedBook(bookId) ?: return false
            if (!DownloadSyncHelper.tracksMatch(existing.book.tracks, freshBook.tracks)) {
                return false
            }
            val merged = freshBook.copy(
                progress = freshBook.progress ?: existing.book.progress,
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
            for (dir in dirs) {
                if (activeBookIds.contains(dir.name)) continue
                val meta = File(dir, "metadata.json")
                if (meta.exists()) continue
                val latestMod = dir.listFiles()?.maxOfOrNull { it.lastModified() } ?: dir.lastModified()
                if (latestMod < cutoff) {
                    dir.deleteRecursively()
                }
            }
        }
    }

    fun deleteBook(bookId: String) {
        synchronized(lock) {
            bookDir(bookId).deleteRecursively()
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
        val cleaned = id.replace(Regex("[^a-zA-Z0-9_-]"), "_")
        return cleaned.ifEmpty { "_" }
    }

    companion object {
        private const val SERVERS_DIR_NAME = "servers"
    }
}

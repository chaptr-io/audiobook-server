package com.audiobookserver.app.data

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import com.audiobookserver.app.AudiobookApplication
import com.audiobookserver.app.BuildConfig
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import java.io.File
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

class CoverContentProvider : ContentProvider() {
    override fun onCreate(): Boolean = true

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor? {
        if (mode != "r") {
            throw SecurityException("CoverContentProvider only supports read-only mode")
        }
        val ctx = context ?: return null
        val app = ctx.applicationContext as? AudiobookApplication ?: return null
        val rawBookId = uri.lastPathSegment?.takeIf { it.isNotBlank() } ?: return null
        if (!VALID_BOOK_ID_REGEX.matches(rawBookId)) return null
        val bookId = rawBookId
        val width = uri.getQueryParameter("w")?.toIntOrNull()?.coerceIn(64, 1024) ?: 512
        val version = sanitizeVersionToken(uri.getQueryParameter("v"))

        val activeServerId = app.serverConfigStore.activeServerId
            ?: ServerConfigStore.DEFAULT_SERVER_ID
        val localCover = app.downloadStore.getLocalCoverFile(bookId)
        if (localCover != null) {
            return ParcelFileDescriptor.open(localCover, ParcelFileDescriptor.MODE_READ_ONLY)
        }

        val cacheFile = resolveOrFetchCachedCoverFile(
            cacheDir = ctx.cacheDir,
            bookId = bookId,
            width = width,
            version = version,
            serverId = activeServerId,
        ) {
            runBlocking {
                withTimeoutOrNull(COVER_FETCH_TIMEOUT_MS) {
                    app.apiClient.fetchCoverBytes(bookId, width)
                }
            }
        } ?: return null
        return runCatching {
            ParcelFileDescriptor.open(cacheFile, ParcelFileDescriptor.MODE_READ_ONLY)
        }.getOrNull()
    }

    override fun getType(uri: Uri): String {
        val ctx = context ?: return "image/jpeg"
        val app = ctx.applicationContext as? AudiobookApplication ?: return "image/jpeg"
        val bookId = uri.lastPathSegment?.takeIf { VALID_BOOK_ID_REGEX.matches(it) } ?: return "image/jpeg"
        val width = uri.getQueryParameter("w")?.toIntOrNull()?.coerceIn(64, 1024) ?: 512
        val version = sanitizeVersionToken(uri.getQueryParameter("v"))
        val activeServerId = app.serverConfigStore.activeServerId ?: ServerConfigStore.DEFAULT_SERVER_ID
        val file = app.downloadStore.getLocalCoverFile(bookId)
            ?: cacheFileFor(ctx.cacheDir, bookId, width, version, serverId = activeServerId)
        if (!file.exists() || file.length() < 12L) return "image/jpeg"
        val header = runCatching {
            file.inputStream().use { stream ->
                val buf = ByteArray(12)
                val read = stream.read(buf)
                if (read >= 12) buf else null
            }
        }.getOrNull() ?: return "image/jpeg"
        return com.audiobookserver.app.ui.WebCoverCache.detectImageMimeType(header)
    }
    override fun query(
        uri: Uri,
        projection: Array<out String>?,
        selection: String?,
        selectionArgs: Array<out String>?,
        sortOrder: String?,
    ): Cursor? = null
    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = 0
    override fun update(
        uri: Uri,
        values: ContentValues?,
        selection: String?,
        selectionArgs: Array<out String>?,
    ): Int = 0

    companion object {
        val AUTHORITY: String get() = "${BuildConfig.APPLICATION_ID}.covers"
        internal const val COVER_FETCH_TIMEOUT_MS = 10_000L
        internal const val MAX_CACHE_FILES = 200
        internal const val MAX_CACHE_BYTES = 50L * 1024L * 1024L

        private val cacheLock = Any()
        private val inFlightFetches = ConcurrentHashMap<String, CompletableFuture<ByteArray?>>()
        private val VALID_BOOK_ID_REGEX = Regex("^[A-Za-z0-9_-]{1,64}$")

        internal fun resolveOrFetchCachedCoverFile(
            cacheDir: File,
            bookId: String,
            width: Int,
            version: String?,
            serverId: String,
            fetchBytes: () -> ByteArray?,
        ): File? {
            val cacheFile = cacheFileFor(cacheDir, bookId, width, version, serverId = serverId)

            // 1. Check disk cache under a brief lock; never hold cacheLock across network I/O.
            synchronized(cacheLock) {
                if (cacheFile.exists() && cacheFile.length() > 0L) {
                    cacheFile.setLastModified(System.currentTimeMillis())
                    return cacheFile
                }
            }

            // 2. Fetch outside cacheLock, coalescing duplicate concurrent requests for the same key.
            val fetchKey = cacheFile.absolutePath
            val myFuture = CompletableFuture<ByteArray?>()
            val existingFuture = inFlightFetches.putIfAbsent(fetchKey, myFuture)
            val bytes = if (existingFuture != null) {
                runCatching {
                    existingFuture.get(COVER_FETCH_TIMEOUT_MS + 1_000L, TimeUnit.MILLISECONDS)
                }.getOrNull()
            } else {
                try {
                    val fetched = fetchBytes()?.takeIf { it.isNotEmpty() }
                    myFuture.complete(fetched)
                    fetched
                } catch (_: Throwable) {
                    myFuture.complete(null)
                    null
                } finally {
                    inFlightFetches.remove(fetchKey, myFuture)
                }
            }

            // 3. Re-acquire cacheLock briefly only for atomic write, version pruning, and LRU limits.
            synchronized(cacheLock) {
                if (cacheFile.exists() && cacheFile.length() > 0L) {
                    cacheFile.setLastModified(System.currentTimeMillis())
                    return cacheFile
                }
                val validBytes = bytes?.takeIf { it.isNotEmpty() } ?: return null
                FileAtomics.writeBytesAtomically(cacheFile, validBytes)
                pruneOtherVersions(
                    cacheDir = cacheDir,
                    bookId = bookId,
                    width = width,
                    keepFileName = cacheFile.name,
                    serverId = serverId,
                )
                enforceCacheLimits(
                    cacheDir = cacheDir,
                    serverId = serverId,
                    keepFileName = cacheFile.name,
                )
                return cacheFile
            }
        }
        private val bookIdSanitizeRegex = Regex("[^a-zA-Z0-9_-]")
        private val versionTokenSanitizeRegex = Regex("[^a-zA-Z0-9._-]")

        private fun sanitizeBookId(bookId: String): String {
            val cleaned = bookId.replace(bookIdSanitizeRegex, "_")
            return cleaned.ifEmpty { "_" }
        }

        fun sanitizeVersionToken(raw: String?): String? {
            val trimmed = raw?.trim().orEmpty()
            if (trimmed.isEmpty()) return null
            val safe = trimmed.replace(versionTokenSanitizeRegex, "").take(64)
            return safe.takeIf { it.isNotEmpty() }
        }

        fun extractCoverVersionToken(coverUrl: String?): String? {
            val raw = coverUrl?.trim().orEmpty()
            val queryIdx = raw.indexOf('?')
            if (queryIdx < 0 || queryIdx >= raw.length - 1) return null
            val query = raw.substring(queryIdx + 1)
            for (part in query.split('&')) {
                val eqIdx = part.indexOf('=')
                if (eqIdx <= 0) continue
                val key = part.substring(0, eqIdx)
                if (key == "v") {
                    return sanitizeVersionToken(part.substring(eqIdx + 1))
                }
            }
            return null
        }

        fun uriForBook(bookId: String, width: Int = 512, version: String? = null): Uri {
            val safeBookId = sanitizeBookId(bookId)
            val safeVersion = sanitizeVersionToken(version)
            val base = "content://$AUTHORITY/$safeBookId?w=$width"
            return Uri.parse(if (safeVersion != null) "$base&v=$safeVersion" else base)
        }

        private fun coversDirFor(cacheDir: File, serverId: String? = null): File {
            val base = File(cacheDir, "covers")
            val trimmed = serverId?.trim().orEmpty()
            return if (trimmed.isEmpty()) base else File(base, sanitizeBookId(trimmed))
        }

        fun cacheFileFor(
            cacheDir: File,
            bookId: String,
            width: Int = 512,
            version: String? = null,
            serverId: String? = null,
        ): File {
            val safeId = sanitizeBookId(bookId)
            val safeVersion = sanitizeVersionToken(version)
            val fileName = if (safeVersion != null) {
                "${safeId}_${width}_${safeVersion}.img"
            } else {
                "${safeId}_${width}.img"
            }
            return File(coversDirFor(cacheDir, serverId), fileName)
        }

        fun invalidateCacheForBook(cacheDir: File, bookId: String, serverId: String? = null) {
            val coversDir = coversDirFor(cacheDir, serverId)
            if (!coversDir.exists()) return
            val prefix = "${sanitizeBookId(bookId)}_"
            coversDir.listFiles()?.forEach { file ->
                if (file.isFile && file.name.startsWith(prefix)) {
                    file.delete()
                }
            }
        }

        fun clearCacheForServer(cacheDir: File, serverId: String) {
            val dir = coversDirFor(cacheDir, serverId)
            if (dir.exists()) {
                dir.deleteRecursively()
            }
        }

        internal fun pruneOtherVersions(
            cacheDir: File,
            bookId: String,
            width: Int,
            keepFileName: String,
            serverId: String? = null,
        ) {
            val coversDir = coversDirFor(cacheDir, serverId)
            if (!coversDir.exists()) return
            val safeId = sanitizeBookId(bookId)
            val exactUnversioned = "${safeId}_${width}.img"
            val versionedPrefix = "${safeId}_${width}_"
            coversDir.listFiles()?.forEach { file ->
                if (
                    file.isFile &&
                    file.name != keepFileName &&
                    (file.name == exactUnversioned || file.name.startsWith(versionedPrefix))
                ) {
                    file.delete()
                }
            }
        }
        internal fun enforceCacheLimits(
            cacheDir: File,
            serverId: String? = null,
            keepFileName: String? = null,
            maxFiles: Int = MAX_CACHE_FILES,
            maxBytes: Long = MAX_CACHE_BYTES,
        ) {
            val coversDir = coversDirFor(cacheDir, serverId)
            if (!coversDir.exists()) return
            val files = coversDir.listFiles()?.filter { it.isFile && it.name.endsWith(".img") }.orEmpty()
            var totalFiles = files.size
            var totalBytes = files.sumOf { it.length() }
            if (totalFiles <= maxFiles && totalBytes <= maxBytes) return

            val evictable = files
                .filter { it.name != keepFileName }
                .sortedBy { it.lastModified() }
            for (file in evictable) {
                if (totalFiles <= maxFiles && totalBytes <= maxBytes) break
                val size = file.length()
                if (file.delete()) {
                    totalFiles--
                    totalBytes -= size
                }
            }
        }
    }
}

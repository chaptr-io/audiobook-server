package com.audiobookserver.app.ui

import java.io.File
import java.net.URI
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

class WebCoverCache(
    cacheRootDir: File,
) {
    private val dir = File(cacheRootDir, "web_cover_cache")
    private val pruneLock = Any()
    private val originDirCache = ConcurrentHashMap<String, File>()
    private val estimatedCounts = ConcurrentHashMap<String, AtomicInteger>()

    fun readCachedCover(serverUrl: String, requestUrl: String): ByteArray? {
        val key = cacheKey(requestUrl, serverUrl) ?: return null
        val file = File(originDirFor(serverUrl), key)
        if (!file.exists() || file.length() <= 0L) return null
        val bytes = runCatching { file.readBytes() }.getOrNull()?.takeIf { it.isNotEmpty() } ?: return null
        runCatching { file.setLastModified(System.currentTimeMillis()) }
        return bytes
    }

    fun writeCachedCover(
        serverUrl: String,
        requestUrl: String,
        bytes: ByteArray,
        maxFiles: Int = DEFAULT_MAX_FILES_PER_ORIGIN,
    ) {
        if (bytes.isEmpty() || bytes.size > MAX_COVER_BYTES) return
        val key = cacheKey(requestUrl, serverUrl) ?: return
        val originDir = originDirFor(serverUrl)
        originDir.mkdirs()
        val file = File(originDir, key)
        val existedBefore = file.exists()
        if (existedBefore && file.length() == bytes.size.toLong()) {
            runCatching { file.setLastModified(System.currentTimeMillis()) }
            return
        }
        val tmp = File(originDir, "$key.${Thread.currentThread().id}.${System.nanoTime()}.tmp")
        try {
            tmp.writeBytes(bytes)
            if (!tmp.renameTo(file)) {
                tmp.copyTo(file, overwrite = true)
                tmp.delete()
            }
        } catch (t: Throwable) {
            tmp.delete()
            throw t
        }
        val counter = estimatedCounts.computeIfAbsent(originDir.name) {
            AtomicInteger(originDir.listFiles { f -> f.isFile && !f.name.endsWith(".tmp") }?.size ?: 0)
        }
        val est = if (existedBefore) counter.get() else counter.incrementAndGet()
        if (maxFiles >= 0 && est > maxFiles) {
            synchronized(pruneLock) {
                pruneLocked(originDir, maxFiles, counter)
            }
        }
    }

    fun clear(serverUrl: String? = null) {
        synchronized(pruneLock) {
            if (serverUrl == null) {
                dir.deleteRecursively()
                originDirCache.clear()
                estimatedCounts.clear()
            } else {
                val originDir = originDirFor(serverUrl)
                originDir.deleteRecursively()
                estimatedCounts.remove(originDir.name)
            }
        }
    }

    private fun pruneLocked(originDir: File, maxFiles: Int, counter: AtomicInteger) {
        if (maxFiles < 0) return
        val files = originDir.listFiles { f -> f.isFile && !f.name.endsWith(".tmp") } ?: return
        if (files.size <= maxFiles) {
            counter.set(files.size)
            return
        }
        val toDelete = files.size - maxFiles
        var deleted = 0
        for (candidate in files.sortedBy { it.lastModified() }) {
            if (deleted >= toDelete) break
            if (candidate.delete()) {
                deleted++
            }
        }
        counter.set((files.size - deleted).coerceAtLeast(0))
    }

    private fun originDirFor(serverUrl: String): File {
        return originDirCache.computeIfAbsent(serverUrl) { url ->
            val originKey = normalizeOriginKey(url)
            File(dir, sha256Hex(originKey.toByteArray(Charsets.UTF_8)))
        }
    }

    companion object {
        const val DEFAULT_MAX_FILES_PER_ORIGIN = 120
        const val MAX_COVER_BYTES = 2 * 1024 * 1024
        private val COVER_PATH_REGEX = Regex("^/api/books/([A-Za-z0-9._-]+)/cover$")

        private fun effectivePort(uri: URI): Int {
            if (uri.port != -1) return uri.port
            return when (uri.scheme?.lowercase()) {
                "https" -> 443
                "http" -> 80
                else -> -1
            }
        }

        private fun normalizeOriginKey(serverUrl: String): String {
            val parsed = runCatching { URI(serverUrl.trim()) }.getOrNull()
            val scheme = parsed?.scheme?.lowercase()
            val host = parsed?.host?.lowercase()
            if (!scheme.isNullOrBlank() && !host.isNullOrBlank()) {
                return "$scheme://$host:${effectivePort(parsed)}"
            }
            return serverUrl.trim().trimEnd('/').lowercase()
        }

        private fun hasVersionQueryParam(rawQuery: String?): Boolean {
            if (rawQuery.isNullOrBlank()) return false
            for (part in rawQuery.split('&')) {
                val eqIdx = part.indexOf('=')
                if (eqIdx <= 0) continue
                if (part.substring(0, eqIdx) == "v" && part.substring(eqIdx + 1).isNotBlank()) {
                    return true
                }
            }
            return false
        }

        fun extractSameOriginCoverBookId(requestUrl: String?, serverUrl: String?): String? {
            if (requestUrl.isNullOrBlank() || serverUrl.isNullOrBlank()) return null
            val req = runCatching { URI(requestUrl) }.getOrNull() ?: return null
            val base = runCatching { URI(serverUrl) }.getOrNull() ?: return null
            val reqScheme = req.scheme?.lowercase() ?: return null
            val baseScheme = base.scheme?.lowercase() ?: return null
            if (reqScheme != baseScheme) return null
            val reqHost = req.host?.lowercase() ?: return null
            val baseHost = base.host?.lowercase() ?: return null
            if (reqHost != baseHost) return null
            if (effectivePort(req) != effectivePort(base)) return null

            val path = req.rawPath ?: return null
            if (path.contains("..")) return null
            val match = COVER_PATH_REGEX.matchEntire(path) ?: return null
            return match.groupValues[1].takeIf { it.isNotBlank() }
        }

        private fun cacheKey(requestUrl: String?, serverUrl: String?): String? {
            if (extractSameOriginCoverBookId(requestUrl, serverUrl) == null) return null
            val req = runCatching { URI(requestUrl!!) }.getOrNull() ?: return null
            val path = req.rawPath ?: return null
            val query = req.rawQuery
            if (!hasVersionQueryParam(query)) return null
            val pathAndQuery = "$path?$query"
            return "${sha256Hex(pathAndQuery.toByteArray(Charsets.UTF_8))}.img"
        }

        fun isCacheableCoverUrl(requestUrl: String?, serverUrl: String?): Boolean {
            return cacheKey(requestUrl, serverUrl) != null
        }

        fun detectImageMimeType(bytes: ByteArray): String {
            if (bytes.size >= 12 &&
                bytes[0] == 'R'.code.toByte() &&
                bytes[1] == 'I'.code.toByte() &&
                bytes[2] == 'F'.code.toByte() &&
                bytes[3] == 'F'.code.toByte() &&
                bytes[8] == 'W'.code.toByte() &&
                bytes[9] == 'E'.code.toByte() &&
                bytes[10] == 'B'.code.toByte() &&
                bytes[11] == 'P'.code.toByte()
            ) {
                return "image/webp"
            }
            if (bytes.size >= 4 &&
                bytes[0] == 0x89.toByte() &&
                bytes[1] == 0x50.toByte() &&
                bytes[2] == 0x4E.toByte() &&
                bytes[3] == 0x47.toByte()
            ) {
                return "image/png"
            }
            if (bytes.size >= 4 &&
                bytes[0] == 'G'.code.toByte() &&
                bytes[1] == 'I'.code.toByte() &&
                bytes[2] == 'F'.code.toByte() &&
                bytes[3] == '8'.code.toByte()
            ) {
                return "image/gif"
            }
            if (bytes.size >= 12 &&
                bytes[4] == 'f'.code.toByte() &&
                bytes[5] == 't'.code.toByte() &&
                bytes[6] == 'y'.code.toByte() &&
                bytes[7] == 'p'.code.toByte() &&
                bytes[8] == 'a'.code.toByte() &&
                bytes[9] == 'v'.code.toByte() &&
                bytes[10] == 'i'.code.toByte() &&
                bytes[11] == 'f'.code.toByte()
            ) {
                return "image/avif"
            }
            return "image/jpeg"
        }

        private fun sha256Hex(bytes: ByteArray): String {
            val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
            return digest.joinToString("") { "%02x".format(it) }
        }
    }
}

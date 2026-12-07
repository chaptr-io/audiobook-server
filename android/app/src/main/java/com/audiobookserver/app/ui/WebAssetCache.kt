package com.audiobookserver.app.ui

import java.io.File
import java.net.URI
import java.security.MessageDigest

class WebAssetCache(
    cacheRootDir: File,
) {
    private val dir = File(cacheRootDir, "web_asset_cache")
    private val lock = Any()

    fun hasCachedAsset(serverUrl: String, requestUrl: String): Boolean {
        val filename = assetFilename(requestUrl, serverUrl) ?: return false
        synchronized(lock) {
            val file = File(originDirFor(serverUrl), filename)
            return file.exists() && file.length() > 0L
        }
    }

    fun hasAllShellAssets(serverUrl: String, htmlBytes: ByteArray): Boolean {
        val assetPaths = extractShellAssetPaths(htmlBytes)
        if (assetPaths.isEmpty()) return false
        return assetPaths.all { assetPath ->
            val assetUrl = resolveAssetUrl(serverUrl, assetPath) ?: return false
            hasCachedAsset(serverUrl, assetUrl)
        }
    }

    fun readCachedAsset(serverUrl: String, requestUrl: String): ByteArray? {
        val filename = assetFilename(requestUrl, serverUrl) ?: return null
        synchronized(lock) {
            val file = File(originDirFor(serverUrl), filename)
            if (!file.exists() || file.length() <= 0L) return null
            return runCatching { file.readBytes() }.getOrNull()?.takeIf { it.isNotEmpty() }
        }
    }

    fun writeCachedAsset(serverUrl: String, requestUrl: String, bytes: ByteArray) {
        if (bytes.isEmpty()) return
        val filename = assetFilename(requestUrl, serverUrl) ?: return
        synchronized(lock) {
            val originDir = originDirFor(serverUrl)
            originDir.mkdirs()
            val file = File(originDir, filename)
            if (file.exists() && file.length() == bytes.size.toLong()) {
                return
            }
            val tmp = File(originDir, "$filename.tmp")
            tmp.writeBytes(bytes)
            if (!tmp.renameTo(file)) {
                tmp.copyTo(file, overwrite = true)
                tmp.delete()
            }
        }
    }

    fun pruneToMaxFiles(
        serverUrl: String,
        keepFilenames: Set<String> = emptySet(),
        maxFiles: Int = DEFAULT_MAX_FILES_PER_ORIGIN,
    ) {
        if (maxFiles < 0) return
        synchronized(lock) {
            val originDir = originDirFor(serverUrl)
            val files = originDir.listFiles { f -> f.isFile && !f.name.endsWith(".tmp") } ?: return
            if (files.size <= maxFiles) return

            val toDeleteCount = files.size - maxFiles
            var deleted = 0
            val evictable = files
                .filter { it.name !in keepFilenames }
                .sortedBy { it.lastModified() }
            for (candidate in evictable) {
                if (deleted >= toDeleteCount) break
                if (candidate.delete()) {
                    deleted++
                }
            }
        }
    }

    fun clear(serverUrl: String? = null) {
        synchronized(lock) {
            if (serverUrl == null) {
                dir.deleteRecursively()
            } else {
                originDirFor(serverUrl).deleteRecursively()
            }
        }
    }

    private fun originDirFor(serverUrl: String): File {
        val originKey = normalizeOriginKey(serverUrl)
        return File(dir, sha256Hex(originKey.toByteArray(Charsets.UTF_8)))
    }

    companion object {
        const val DEFAULT_MAX_FILES_PER_ORIGIN = 80
        private val ASSET_PATH_REGEX = Regex("^/assets/[A-Za-z0-9._-]+\\.(?:js|mjs|css|woff2)$")
        private val HTML_ASSET_REGEX = Regex("/assets/[A-Za-z0-9._-]+\\.(?:js|mjs|css)")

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

        fun resolveAssetUrl(serverUrl: String, assetPath: String): String? {
            if (!ASSET_PATH_REGEX.matches(assetPath)) return null
            val parsed = runCatching { URI(serverUrl.trim()) }.getOrNull() ?: return null
            val scheme = parsed.scheme?.lowercase() ?: return null
            val host = parsed.host ?: return null
            val portPart = if (parsed.port != -1) ":${parsed.port}" else ""
            return "$scheme://$host$portPart$assetPath"
        }

        fun isCacheableAssetUrl(requestUrl: String?, serverUrl: String?): Boolean {
            return assetFilename(requestUrl, serverUrl) != null
        }

        private fun assetFilename(requestUrl: String?, serverUrl: String?): String? {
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
            if (path.contains("..") || !ASSET_PATH_REGEX.matches(path)) return null
            return path.substringAfterLast('/')
        }

        fun mimeTypeFor(requestUrl: String): String {
            val clean = requestUrl.substringBefore('?').substringBefore('#').lowercase()
            return when {
                clean.endsWith(".woff2") -> "font/woff2"
                clean.endsWith(".css") -> "text/css"
                else -> "application/javascript"
            }
        }

        fun extractShellAssetPaths(htmlBytes: ByteArray): List<String> {
            if (htmlBytes.isEmpty()) return emptyList()
            val html = String(htmlBytes, Charsets.UTF_8)
            return HTML_ASSET_REGEX.findAll(html)
                .map { it.value }
                .distinct()
                .toList()
        }

        private fun sha256Hex(bytes: ByteArray): String {
            val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
            return digest.joinToString("") { "%02x".format(it) }
        }
    }
}

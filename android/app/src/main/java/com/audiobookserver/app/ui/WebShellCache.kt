package com.audiobookserver.app.ui

import java.io.File
import java.net.URI
import java.security.MessageDigest

data class WebShellWriteResult(
    val updated: Boolean,
    val replacedPrevious: Boolean,
)

class WebShellCache(
    cacheRootDir: File,
) {
    private val dir = File(cacheRootDir, "web_shell_cache")
    private val lock = Any()

    fun readCachedHtml(serverUrl: String): ByteArray? {
        synchronized(lock) {
            val file = cacheFileFor(serverUrl)
            if (!file.exists() || file.length() <= 0L) return null
            return runCatching { file.readBytes() }.getOrNull()?.takeIf { it.isNotEmpty() }
        }
    }

    fun writeCachedHtml(serverUrl: String, htmlBytes: ByteArray): WebShellWriteResult {
        if (htmlBytes.isEmpty()) {
            return WebShellWriteResult(updated = false, replacedPrevious = false)
        }
        synchronized(lock) {
            dir.mkdirs()
            val file = cacheFileFor(serverUrl)
            val existing = if (file.exists() && file.length() > 0L) {
                runCatching { file.readBytes() }.getOrNull()?.takeIf { it.isNotEmpty() }
            } else {
                null
            }
            if (existing != null && sha256Hex(existing) == sha256Hex(htmlBytes)) {
                return WebShellWriteResult(updated = false, replacedPrevious = false)
            }
            val tmp = File(dir, "${file.name}.tmp")
            tmp.writeBytes(htmlBytes)
            if (!tmp.renameTo(file)) {
                tmp.copyTo(file, overwrite = true)
                tmp.delete()
            }
            return WebShellWriteResult(
                updated = true,
                replacedPrevious = existing != null,
            )
        }
    }

    fun clear(serverUrl: String? = null) {
        synchronized(lock) {
            if (serverUrl == null) {
                dir.deleteRecursively()
            } else {
                cacheFileFor(serverUrl).delete()
            }
        }
    }

    private fun cacheFileFor(serverUrl: String): File {
        val originKey = normalizeOriginKey(serverUrl)
        return File(dir, "${sha256Hex(originKey.toByteArray(Charsets.UTF_8))}.html")
    }

    companion object {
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

        fun isSpaNavigationUrl(requestUrl: String?, serverUrl: String?): Boolean {
            if (requestUrl.isNullOrBlank() || serverUrl.isNullOrBlank()) return false
            val req = runCatching { URI(requestUrl) }.getOrNull() ?: return false
            val base = runCatching { URI(serverUrl) }.getOrNull() ?: return false
            val reqScheme = req.scheme?.lowercase() ?: return false
            val baseScheme = base.scheme?.lowercase() ?: return false
            if (reqScheme != baseScheme) return false
            val reqHost = req.host?.lowercase() ?: return false
            val baseHost = base.host?.lowercase() ?: return false
            if (reqHost != baseHost) return false
            if (effectivePort(req) != effectivePort(base)) return false

            val path = req.rawPath?.takeIf { it.isNotEmpty() } ?: "/"
            if (
                path == "/api" ||
                path.startsWith("/api/") ||
                path == "/health" ||
                path.startsWith("/assets/")
            ) {
                return false
            }
            val lastSegment = path.trimEnd('/').substringAfterLast('/', "")
            if (lastSegment.contains('.')) {
                return false
            }
            return true
        }

        fun isReloadRequest(requestHeaders: Map<String, String>?): Boolean {
            if (requestHeaders.isNullOrEmpty()) return false
            val cacheControl = requestHeaders.entries
                .firstOrNull { it.key.equals("Cache-Control", ignoreCase = true) }
                ?.value
                ?.lowercase()
                ?: return false
            return cacheControl.contains("max-age=0") || cacheControl.contains("no-cache")
        }

        fun sha256Hex(bytes: ByteArray): String {
            val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
            return digest.joinToString("") { "%02x".format(it) }
        }
    }
}

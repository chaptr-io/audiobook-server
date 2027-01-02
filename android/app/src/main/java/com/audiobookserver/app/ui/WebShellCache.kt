package com.audiobookserver.app.ui

import com.audiobookserver.app.data.FileAtomics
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

    fun readCachedCsp(serverUrl: String): String {
        synchronized(lock) {
            val file = cspFileFor(serverUrl)
            if (!file.exists() || file.length() <= 0L) return DEFAULT_WEB_SHELL_CSP
            return runCatching { file.readText(Charsets.UTF_8).trim() }
                .getOrNull()
                ?.takeIf { it.isNotEmpty() }
                ?: DEFAULT_WEB_SHELL_CSP
        }
    }

    fun writeCachedHtml(
        serverUrl: String,
        htmlBytes: ByteArray,
        cspHeader: String? = null,
    ): WebShellWriteResult {
        if (htmlBytes.isEmpty()) {
            return WebShellWriteResult(updated = false, replacedPrevious = false)
        }
        synchronized(lock) {
            dir.mkdirs()
            val normalizedCsp = cspHeader?.trim()?.takeIf { it.isNotEmpty() }
            if (normalizedCsp != null) {
                val cspFile = cspFileFor(serverUrl)
                val existingCsp = if (cspFile.exists()) {
                    runCatching { cspFile.readText(Charsets.UTF_8).trim() }.getOrNull()
                } else {
                    null
                }
                if (existingCsp != normalizedCsp) {
                    FileAtomics.writeBytesAtomically(cspFile, normalizedCsp.toByteArray(Charsets.UTF_8))
                }
            }
            val file = cacheFileFor(serverUrl)
            val existing = if (file.exists() && file.length() > 0L) {
                runCatching { file.readBytes() }.getOrNull()?.takeIf { it.isNotEmpty() }
            } else {
                null
            }
            if (existing != null && sha256Hex(existing) == sha256Hex(htmlBytes)) {
                return WebShellWriteResult(updated = false, replacedPrevious = false)
            }
            FileAtomics.writeBytesAtomically(file, htmlBytes)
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
                cspFileFor(serverUrl).delete()
            }
        }
    }

    private fun cacheFileFor(serverUrl: String): File {
        val originKey = normalizeOriginKey(serverUrl)
        return File(dir, "${sha256Hex(originKey.toByteArray(Charsets.UTF_8))}.html")
    }

    private fun cspFileFor(serverUrl: String): File {
        val originKey = normalizeOriginKey(serverUrl)
        return File(dir, "${sha256Hex(originKey.toByteArray(Charsets.UTF_8))}.csp")
    }

    companion object {
        const val DEFAULT_WEB_SHELL_CSP: String =
            "default-src 'self'; " +
                "script-src 'self'; " +
                "style-src 'self' 'unsafe-inline' blob:; " +
                "img-src 'self' data: blob: https:; " +
                "media-src 'self' blob: data:; " +
                "font-src 'self' data: blob:; " +
                "frame-src 'self' blob:; " +
                "connect-src 'self' blob:; " +
                "worker-src 'self' blob:; " +
                "object-src 'none'; " +
                "base-uri 'self'; " +
                "form-action 'self'; " +
                "frame-ancestors 'none'"

        fun buildResponseHeaders(csp: String = DEFAULT_WEB_SHELL_CSP): Map<String, String> = mapOf(
            "Cache-Control" to "no-cache",
            "Content-Security-Policy" to csp.trim().ifEmpty { DEFAULT_WEB_SHELL_CSP },
            "X-Content-Type-Options" to "nosniff",
            "Referrer-Policy" to "strict-origin-when-cross-origin",
            "Permissions-Policy" to "camera=(), microphone=(), geolocation=()",
        )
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
            if (!isTrustedServerOrigin(requestUrl, serverUrl)) return false
            val req = runCatching { URI(requestUrl) }.getOrNull() ?: return false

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

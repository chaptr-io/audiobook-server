package com.audiobookserver.app.ui

import java.net.URI
import java.net.URLDecoder

internal const val APK_MIME_TYPE = "application/vnd.android.package-archive"

/**
 * Returns true when [url] is a same-origin HTTP(S) download target for [serverUrl]
 * so session cookies can be safely attached to a DownloadManager request.
 */
internal fun isSameOriginHttpDownload(url: String?, serverUrl: String?): Boolean {
    val target = parseHttpEndpoint(url) ?: return false
    val server = parseHttpEndpoint(serverUrl) ?: return false
    return target == server
}

/**
 * Resolves a safe local filename for a WebView download from Content-Disposition,
 * falling back to the URL path and enforcing `.apk` when [mimeType] is an Android package.
 */
internal fun resolveDownloadFilename(
    url: String?,
    contentDisposition: String?,
    mimeType: String?,
): String {
    val isApk = mimeType?.trim()?.equals(APK_MIME_TYPE, ignoreCase = true) == true
    val rawCandidate = extractDispositionFilename(contentDisposition)
        ?: extractUrlFilename(url)

    val cleaned = sanitizeFilename(rawCandidate)
    val base = if (cleaned.isNotEmpty()) {
        cleaned
    } else if (isApk) {
        "audiobook-server.apk"
    } else {
        "download"
    }

    return if (isApk && !base.endsWith(".apk", ignoreCase = true)) {
        "$base.apk"
    } else {
        base
    }
}

/**
 * Returns true when a WebView download represents an Android APK package based on
 * either its MIME type or resolved filename extension.
 */
internal fun isApkDownload(
    url: String?,
    contentDisposition: String?,
    mimeType: String?,
): Boolean {
    if (mimeType?.trim()?.equals(APK_MIME_TYPE, ignoreCase = true) == true) {
        return true
    }
    return resolveDownloadFilename(url, contentDisposition, mimeType)
        .endsWith(".apk", ignoreCase = true)
}

private fun extractDispositionFilename(contentDisposition: String?): String? {
    if (contentDisposition.isNullOrBlank()) return null

    // Prefer RFC 5987 filename*=UTF-8''...
    val extMatch = Regex("""filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;\r\n]+)""")
        .find(contentDisposition)
    if (extMatch != null) {
        val encoded = extMatch.groupValues[1].trim().trim('"')
        val decoded = runCatching {
            URLDecoder.decode(encoded.replace("+", "%2B"), "UTF-8")
        }.getOrNull()
        if (!decoded.isNullOrBlank()) return decoded
    }

    // Quoted filename="..."
    val quotedMatch = Regex("""filename\s*=\s*"([^"]*)"""", RegexOption.IGNORE_CASE)
        .find(contentDisposition)
    if (quotedMatch != null) {
        val value = quotedMatch.groupValues[1].trim()
        if (value.isNotEmpty()) return value
    }

    // Unquoted filename=...
    val unquotedMatch = Regex("""filename\s*=\s*([^;\r\n\s]+)""", RegexOption.IGNORE_CASE)
        .find(contentDisposition)
    if (unquotedMatch != null) {
        val value = unquotedMatch.groupValues[1].trim()
        if (value.isNotEmpty()) return value
    }

    return null
}

private fun extractUrlFilename(url: String?): String? {
    if (url.isNullOrBlank()) return null
    val path = runCatching { URI(url.trim()).path }.getOrNull() ?: return null
    val segment = path.trimEnd('/').substringAfterLast('/', missingDelimiterValue = "")
    if (segment.isBlank()) return null
    return runCatching {
        URLDecoder.decode(segment.replace("+", "%2B"), "UTF-8")
    }.getOrNull() ?: segment
}

private fun sanitizeFilename(raw: String?): String {
    if (raw.isNullOrBlank()) return ""
    val leaf = raw
        .replace('\\', '/')
        .substringAfterLast('/')
    val stripped = buildString(leaf.length) {
        for (ch in leaf) {
            if (ch.code >= 0x20 && ch.code != 0x7f && ch != '"' && ch != '*' &&
                ch != '<' && ch != '>' && ch != '?' && ch != '|' && ch != ':'
            ) {
                append(ch)
            }
        }
    }.trim().trimStart('.')
    if (stripped.isEmpty() || stripped == "." || stripped == "..") return ""
    return stripped
}

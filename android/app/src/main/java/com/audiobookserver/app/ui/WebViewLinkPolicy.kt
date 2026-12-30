package com.audiobookserver.app.ui

import java.net.URI

internal data class HttpEndpoint(
    val scheme: String,
    val host: String,
    val port: Int,
)

internal fun parseHttpEndpoint(rawUrl: String?): HttpEndpoint? {
    val trimmed = rawUrl?.trim()?.takeIf { it.isNotEmpty() } ?: return null
    val uri = runCatching { URI(trimmed) }.getOrNull() ?: return null
    val scheme = uri.scheme?.lowercase() ?: return null
    if (scheme != "http" && scheme != "https") return null
    val host = uri.host?.lowercase()?.takeIf { it.isNotBlank() } ?: return null
    val effectivePort = when {
        uri.port > 0 -> uri.port
        scheme == "https" -> 443
        else -> 80
    }
    return HttpEndpoint(scheme = scheme, host = host, port = effectivePort)
}

internal fun isTrustedServerOrigin(
    pageUrl: String?,
    serverUrl: String?,
): Boolean {
    val page = parseHttpEndpoint(pageUrl) ?: return false
    val server = parseHttpEndpoint(serverUrl) ?: return false
    if (page == server) return true
    if (server.scheme == "http" && server.port == 80 &&
        page.scheme == "https" && page.port == 443 &&
        page.host == server.host
    ) {
        return true
    }
    return false
}

/**
 * Returns true when a WebView navigation should be opened in the device's default browser
 * instead of navigating inside the in-app WebView.
 */
internal fun shouldOpenInExternalBrowser(
    targetUrl: String?,
    serverUrl: String?,
    isForMainFrame: Boolean,
): Boolean {
    if (!isForMainFrame) return false
    val target = parseHttpEndpoint(targetUrl) ?: return false
    val server = parseHttpEndpoint(serverUrl) ?: return false

    if (target == server) return false
    if (server.scheme == "http" && server.port == 80 &&
        target.scheme == "https" && target.port == 443 &&
        target.host == server.host
    ) {
        return false
    }
    return true
}

/**
 * Returns true when a subframe navigation targets a same-origin `blob:` URL created by
 * the trusted server origin (e.g., `foliate-js` EPUB chapter iframes).
 */
internal fun isTrustedBlobSubframeUrl(
    targetUrl: String?,
    serverUrl: String?,
    isForMainFrame: Boolean,
): Boolean {
    if (isForMainFrame) return false
    val trimmed = targetUrl?.trim() ?: return false
    if (!trimmed.startsWith("blob:", ignoreCase = true)) return false
    val innerUrl = trimmed.substring(5)
    return isTrustedServerOrigin(innerUrl, serverUrl)
}

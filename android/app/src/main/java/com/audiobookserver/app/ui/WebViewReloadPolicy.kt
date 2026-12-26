package com.audiobookserver.app.ui

internal data class WebViewLoadTracker(
    var loadedServerUrl: String? = null,
    var loadedReloadKey: Int = -1,
)

/**
 * Decides whether Compose AndroidView.update should trigger a WebView loadUrl(serverUrl).
 * Only reloads when the target serverUrl changes or reloadKey is explicitly bumped while no
 * error screen is shown, avoiding false reloads on recomposition or URL redirects.
 */
internal fun shouldReloadWebView(
    tracker: WebViewLoadTracker,
    serverUrl: String,
    reloadKey: Int,
    errorMessage: String?,
): Boolean {
    if (errorMessage != null) return false
    return tracker.loadedServerUrl != serverUrl || tracker.loadedReloadKey != reloadKey
}

/**
 * Decides whether MainActivity should launch directly into the native OfflineLibraryScreen
 * instead of attempting to load the remote WebView (e.g. when in Airplane Mode).
 */
internal fun shouldStartInOfflineLibrary(
    showServerSetup: Boolean,
    savedServerUrl: String?,
    hasActiveNetwork: Boolean,
): Boolean {
    if (showServerSetup || savedServerUrl.isNullOrBlank()) return false
    return !hasActiveNetwork
}

/**
 * Chromium WebView invokes onPageFinished even after onReceivedError / onReceivedSslError /
 * onReceivedHttpError. Only clear offline/error overlays when the main-frame navigation succeeded.
 */
internal fun shouldClearOfflineStateOnPageFinished(mainFrameLoadFailed: Boolean): Boolean =
    !mainFrameLoadFailed

/**
 * Decides whether a WebView HTTP error response should surface the native connection error
 * overlay (or offline library) so users can retry or tap Change Server when a server or tunnel
 * has been taken down (e.g. HTTP 502/503/521/522/530 or 404 on the app root).
 */
internal fun shouldShowConnectionErrorForHttpStatus(
    isForMainFrame: Boolean,
    statusCode: Int,
): Boolean {
    if (!isForMainFrame) return false
    return statusCode >= 500 || statusCode == 404
}

/**
 * Decides whether a timed-out initial WebView load should open the native OfflineLibraryScreen
 * directly (when the device has no active network or has downloaded books ready to play)
 * rather than showing only the generic ConnectionErrorOverlay.
 */
internal fun shouldFallbackToOfflineOnLoadTimeout(
    hasActiveNetwork: Boolean,
    hasDownloadedBooks: Boolean,
): Boolean = !hasActiveNetwork || hasDownloadedBooks

/**
 * Decides whether MainActivity.onStart() must invoke syncUiState() to recover a WebView whose
 * renderer process was killed while the Activity was stopped (onRenderProcessGone sets
 * forceRecreateWebView = true and webView = null and returns early while stopped).
 */
internal fun shouldSyncWebViewOnStart(
    forceRecreateWebView: Boolean,
    needsComposeOverlay: Boolean,
    savedServerUrl: String?,
    hasWebView: Boolean,
): Boolean {
    if (needsComposeOverlay || savedServerUrl.isNullOrBlank()) return false
    return forceRecreateWebView || !hasWebView
}

/**
 * Builds a same-origin WebView search URL for Android's MEDIA_PLAY_FROM_SEARCH voice intent.
 */
internal fun buildSearchUrlForMediaIntent(
    serverUrl: String?,
    rawQuery: String?,
): String? {
    val base = serverUrl?.trim()?.trimEnd('/')?.takeIf { it.isNotEmpty() } ?: return null
    val query = rawQuery?.trim()?.takeIf { it.isNotEmpty() } ?: return "$base/"
    val encoded = java.net.URLEncoder.encode(query, "UTF-8").replace("+", "%20")
    return "$base/search?q=$encoded"
}

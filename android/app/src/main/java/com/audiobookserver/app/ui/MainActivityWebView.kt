package com.audiobookserver.app.ui

import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import android.net.http.SslError
import android.os.Environment
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.unit.dp
import com.audiobookserver.app.BuildConfig
import com.audiobookserver.app.media.AudiobookMediaService
import java.io.ByteArrayInputStream
import kotlinx.coroutines.launch

private fun buildCachedAssetResponse(requestUrl: String, bytes: ByteArray): WebResourceResponse {
    val mime = WebAssetCache.mimeTypeFor(requestUrl)
    val encoding = if (mime.startsWith("text/") || mime.contains("javascript") || mime.contains("json")) {
        "utf-8"
    } else {
        null
    }
    return WebResourceResponse(
        mime,
        encoding,
        200,
        "OK",
        mapOf("Cache-Control" to "public, max-age=31536000, immutable"),
        ByteArrayInputStream(bytes),
    )
}

internal fun MainActivity.createConfiguredWebView(
    ctx: Context,
    serverUrl: String,
    reloadKey: Int,
): WebView {
    val activity = this

    // Read live savedServerUrl so HTTP->HTTPS auto-upgrades never leave WebViewClient/DownloadListener
    // bound to a stale http:// closure.
    fun activeServerUrl(): String = activity.savedServerUrl?.takeIf { it.isNotBlank() } ?: serverUrl
    return WebView(ctx).apply {
        setBackgroundColor(activity.currentThemeBackgroundColor())
        setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_BOUND, false)
        isVerticalScrollBarEnabled = false
        isHorizontalScrollBarEnabled = false
        layoutParams = ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT,
        )
        val wvInstance = this
        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setAcceptThirdPartyCookies(wvInstance, false)
        }
        settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            useWideViewPort = true
            loadWithOverviewMode = true
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            offscreenPreRaster = true
            userAgentString = "$userAgentString AudiobookServerAndroid/${BuildConfig.VERSION_NAME}"
        }
        addJavascriptInterface(jsBridge, "AudiobookNative")
        setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            if (url.isNullOrBlank()) return@setDownloadListener
            val uri = runCatching { Uri.parse(url) }.getOrNull() ?: return@setDownloadListener
            if (isSameOriginHttpDownload(url, activeServerUrl())) {
                val handled = runCatching {
                    val filename = resolveDownloadFilename(
                        url = url,
                        contentDisposition = contentDisposition,
                        mimeType = mimeType,
                    )
                    val apkDownload = isApkDownload(url, contentDisposition, mimeType)
                    if (apkDownload) {
                        apkUpdateController.downloadAndInstallApk(app.apiClient, filename)
                        return@runCatching true
                    }
                    val request = DownloadManager.Request(uri).apply {
                        val cookie = CookieManager.getInstance().getCookie(url)
                        if (!cookie.isNullOrBlank()) {
                            addRequestHeader("Cookie", cookie)
                        }
                        if (!userAgent.isNullOrBlank()) {
                            addRequestHeader("User-Agent", userAgent)
                        }
                        if (!mimeType.isNullOrBlank()) {
                            setMimeType(mimeType)
                        }
                        setTitle(filename)
                        setNotificationVisibility(
                            DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED,
                        )
                        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.Q) {
                            setDestinationInExternalPublicDir(
                                Environment.DIRECTORY_DOWNLOADS,
                                filename,
                            )
                        } else {
                            // API 26–28 require WRITE_EXTERNAL_STORAGE for public Downloads; use
                            // app-specific external Downloads so authenticated downloads succeed
                            // without falling back to an unauthenticated external browser.
                            setDestinationInExternalFilesDir(
                                activity,
                                Environment.DIRECTORY_DOWNLOADS,
                                filename,
                            )
                        }
                    }
                    val dm = activity.getSystemService(DownloadManager::class.java)
                        ?: return@runCatching false
                    dm.enqueue(request)
                    Toast.makeText(
                        activity,
                        "Downloading $filename...",
                        Toast.LENGTH_SHORT,
                    ).show()
                    true
                }.getOrDefault(false)
                if (!handled) {
                    openExternalUrl(uri)
                }
            } else {
                openExternalUrl(uri)
            }
        }
        webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?,
            ): Boolean {
                if (filePathCallback == null) return false
                cancelPendingFileChooser()
                pendingFilePathCallback = filePathCallback
                return try {
                    val chooserIntent = createFileChooserIntent(fileChooserParams)
                    fileChooserLauncher.launch(chooserIntent)
                    true
                } catch (_: ActivityNotFoundException) {
                    cancelPendingFileChooser()
                    true
                } catch (_: Exception) {
                    cancelPendingFileChooser()
                    true
                }
            }
        }
        webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?,
            ): WebResourceResponse? {
                if (request != null && request.method.equals("GET", ignoreCase = true)) {
                    val reqUrl = request.url?.toString()
                    val currentServerUrl = activeServerUrl()
                    if (request.isForMainFrame && WebShellCache.isSpaNavigationUrl(reqUrl, currentServerUrl)) {
                        val isReload = WebShellCache.isReloadRequest(request.requestHeaders)
                        val reqPathForMain = request.url?.path
                        val isOfflineReaderRoute = !hasActiveNetwork() &&
                            reqPathForMain != null &&
                            Regex("^/books/[^/]+/read(?:/[^/]+)?/?$").matches(reqPathForMain)
                        if (bypassShellCacheOnce || isReload || (!hasActiveNetwork() && !isOfflineReaderRoute)) {
                            bypassShellCacheOnce = false
                            servedFromShellCacheThisLoad = false
                            return null
                        }
                        val cached = webShellCache.readCachedHtml(currentServerUrl)
                        if (reqUrl != null && cached != null && webAssetCache.hasAllShellAssets(currentServerUrl, cached)) {
                            servedFromShellCacheThisLoad = true
                            if (hasActiveNetwork()) {
                                revalidateShellCacheInBackground(
                                    serverUrl = currentServerUrl,
                                    targetUrl = reqUrl,
                                    reloadIfChanged = true,
                                )
                            }
                            return WebResourceResponse(
                                "text/html",
                                "utf-8",
                                200,
                                "OK",
                                WebShellCache.buildResponseHeaders(webShellCache.readCachedCsp(currentServerUrl)),
                                ByteArrayInputStream(cached),
                            )
                        }
                        servedFromShellCacheThisLoad = false
                    } else if (!request.isForMainFrame && reqUrl != null && WebAssetCache.isCacheableAssetUrl(reqUrl, currentServerUrl)) {
                        val cachedAsset = webAssetCache.readCachedAsset(currentServerUrl, reqUrl)
                        if (cachedAsset != null) {
                            return buildCachedAssetResponse(reqUrl, cachedAsset)
                        }
                        if (hasActiveNetwork()) {
                            val cookie = runCatching { CookieManager.getInstance().getCookie(reqUrl) }.getOrNull()
                            val fetchedAsset = app.apiClient.fetchAssetBytesBlocking(reqUrl, cookie)
                            if (fetchedAsset != null) {
                                runCatching {
                                    webAssetCache.writeCachedAsset(currentServerUrl, reqUrl, fetchedAsset)
                                }
                                return buildCachedAssetResponse(reqUrl, fetchedAsset)
                            }
                        }
                    } else if (!request.isForMainFrame) {
                        // Serve natively downloaded ebooks and alignments directly from local DownloadStore
                        val reqPath = request.url?.path
                        if (reqUrl != null && reqPath != null && isTrustedServerOrigin(reqUrl, currentServerUrl)) {
                            val ebookMatch = Regex("^/api/books/([^/]+)/ebooks/([^/]+)/file$").matchEntire(reqPath)
                            if (ebookMatch != null) {
                                val ebookBookId = android.net.Uri.decode(ebookMatch.groupValues[1])
                                val ebookId = android.net.Uri.decode(ebookMatch.groupValues[2])
                                val requestedV = request.url?.getQueryParameter("v")
                                val localRecord = runCatching {
                                    app.downloadStore.getDownloadedBook(ebookBookId)
                                }.getOrNull()
                                val matchedEbook = localRecord?.book?.ebooks?.firstOrNull { it.id == ebookId }
                                val localSha = matchedEbook?.sha256
                                val versionMatches = !hasActiveNetwork() ||
                                    requestedV.isNullOrBlank() ||
                                    (localSha != null && localSha.startsWith(requestedV))
                                val localEbook = if (versionMatches) {
                                    runCatching { app.downloadStore.getLocalEbookFile(ebookBookId, ebookId) }.getOrNull()
                                } else {
                                    null
                                }
                                if (localEbook != null && localEbook.exists() && localEbook.length() > 0L) {
                                    val resolvedMime = matchedEbook?.mimeType
                                        ?.substringBefore(';')
                                        ?.trim()
                                        ?.takeIf { it.isNotEmpty() }
                                        ?: when {
                                            localEbook.name.lowercase().endsWith(".pdf") -> "application/pdf"

                                            localEbook.name.lowercase().endsWith(".azw3") -> "application/vnd.amazon.ebook"

                                            localEbook.name.lowercase().endsWith(".mobi") ||
                                                localEbook.name.lowercase().endsWith(".azw") -> "application/x-mobipocket-ebook"

                                            localEbook.name.lowercase().endsWith(".fb2.zip") ||
                                                localEbook.name.lowercase().endsWith(".fbz") -> "application/x-zip-compressed-fb2"

                                            localEbook.name.lowercase().endsWith(".fb2") -> "application/x-fictionbook+xml"

                                            localEbook.name.lowercase().endsWith(".cbz") -> "application/vnd.comicbook+zip"

                                            else -> "application/epub+zip"
                                        }
                                    return WebResourceResponse(
                                        resolvedMime,
                                        null,
                                        200,
                                        "OK",
                                        mapOf(
                                            "Cache-Control" to "private, no-cache",
                                            "Content-Length" to localEbook.length().toString(),
                                        ),
                                        localEbook.inputStream(),
                                    )
                                }
                            }
                            val alignMatch = Regex("^/api/books/([^/]+)/ebooks/([^/]+)/alignment$").matchEntire(reqPath)
                            if (alignMatch != null && !hasActiveNetwork()) {
                                val alignBookId = android.net.Uri.decode(alignMatch.groupValues[1])
                                val alignEbookId = android.net.Uri.decode(alignMatch.groupValues[2])
                                val localAlign = runCatching {
                                    app.downloadStore.getLocalAlignmentFile(alignBookId, alignEbookId)
                                }.getOrNull()
                                if (localAlign != null && localAlign.exists() && localAlign.length() > 0L) {
                                    return WebResourceResponse(
                                        "application/json",
                                        "utf-8",
                                        200,
                                        "OK",
                                        mapOf("Cache-Control" to "private, no-cache"),
                                        localAlign.inputStream(),
                                    )
                                }
                            }
                        }

                        val coverBookId = WebCoverCache.extractSameOriginCoverBookId(reqUrl, currentServerUrl)
                        if (coverBookId != null && reqUrl != null) {
                            val activeServerId = app.serverConfigStore.activeServerId
                            val cacheable = WebCoverCache.isCacheableCoverUrl(reqUrl, currentServerUrl)
                            if (cacheable) {
                                val cachedCover = webCoverCache.readCachedCover(currentServerUrl, reqUrl, serverId = activeServerId)
                                if (cachedCover != null) {
                                    return WebResourceResponse(
                                        WebCoverCache.detectImageMimeType(cachedCover),
                                        null,
                                        200,
                                        "OK",
                                        mapOf("Cache-Control" to "public, max-age=31536000, immutable"),
                                        ByteArrayInputStream(cachedCover),
                                    )
                                }
                            }
                            if (hasActiveNetwork()) {
                                val cookie = runCatching { CookieManager.getInstance().getCookie(reqUrl) }.getOrNull()
                                val fetchedCover = app.apiClient.fetchImageBytesBlocking(reqUrl, cookie)
                                if (fetchedCover != null) {
                                    if (cacheable) {
                                        runCatching {
                                            webCoverCache.writeCachedCover(currentServerUrl, reqUrl, fetchedCover, serverId = activeServerId)
                                        }
                                    }
                                    val cacheControl = if (cacheable) {
                                        "public, max-age=31536000, immutable"
                                    } else {
                                        "private, no-cache"
                                    }
                                    return WebResourceResponse(
                                        WebCoverCache.detectImageMimeType(fetchedCover),
                                        null,
                                        200,
                                        "OK",
                                        mapOf("Cache-Control" to cacheControl),
                                        ByteArrayInputStream(fetchedCover),
                                    )
                                }
                            }
                            val localCoverBytes = runCatching {
                                app.downloadStore.getLocalCoverFile(coverBookId)?.readBytes()
                            }.getOrNull()?.takeIf { it.isNotEmpty() }
                            if (localCoverBytes != null) {
                                return WebResourceResponse(
                                    WebCoverCache.detectImageMimeType(localCoverBytes),
                                    null,
                                    200,
                                    "OK",
                                    mapOf("Cache-Control" to "public, max-age=3600"),
                                    ByteArrayInputStream(localCoverBytes),
                                )
                            }
                        }
                    }
                }
                return super.shouldInterceptRequest(view, request)
            }

            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?,
            ): Boolean {
                val uri = request?.url ?: return false
                val currentServerUrl = activeServerUrl()
                if (isTrustedBlobSubframeUrl(uri.toString(), currentServerUrl, request.isForMainFrame)) {
                    return false
                }
                val scheme = uri.scheme?.lowercase()
                if (scheme != "http" && scheme != "https") {
                    return true
                }
                if (!request.isForMainFrame && !isTrustedServerOrigin(uri.toString(), currentServerUrl)) {
                    return true
                }
                if (shouldOpenInExternalBrowser(uri.toString(), currentServerUrl, request.isForMainFrame)) {
                    openExternalUrl(uri)
                    return true
                }
                return false
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                super.onPageStarted(view, url, favicon)
                mainFrameLoadFailed = false
                if (!url.isNullOrBlank()) {
                    lastWebUrl = url
                }
                synchronized(expandLock) {
                    webPageLoaded = false
                }
            }

            override fun doUpdateVisitedHistory(view: WebView?, url: String?, isReload: Boolean) {
                super.doUpdateVisitedHistory(view, url, isReload)
                if (!url.isNullOrBlank()) {
                    lastWebUrl = url
                }
            }

            override fun onPageCommitVisible(view: WebView?, url: String?) {
                super.onPageCommitVisible(view, url)
                if (mainFrameLoadFailed) return
                webContentReady = true
                syncUiState()
                injectInsetsIntoWebView()
                startMediaControllerAndSync()
                if (shownResumeBitmap != null) {
                    view?.postOnAnimation {
                        view.postOnAnimation {
                            clearResumeSnapshot()
                        }
                    } ?: clearResumeSnapshot()
                }
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                if (!shouldClearOfflineStateOnPageFinished(mainFrameLoadFailed)) {
                    servedFromShellCacheThisLoad = false
                    return
                }
                if (!url.isNullOrBlank()) {
                    lastWebUrl = url
                }
                webErrorMessage = null
                webContentReady = true
                showOfflineLibrary = false
                syncUiState()
                injectInsetsIntoWebView()
                val currentSnapshot = AudiobookMediaService.sharedStateFlow.value
                lastWebViewPushedSnapshot = currentSnapshot
                lastWebViewStatePushElapsedMs = android.os.SystemClock.elapsedRealtime()
                jsBridge.pushState(currentSnapshot)
                jsBridge.pushDownloads(app.downloadManager.getSnapshot())
                consumePendingReloadDiagnostic()?.let { diagnostic ->
                    jsBridge.pushReloadDiagnostic(diagnostic)
                }
                val (hasPending, pendingBookId) = synchronized(expandLock) {
                    webPageLoaded = true
                    pendingExpandPlayer to if (pendingExpandPlayer) pendingExpandBookId else null
                }
                if (hasPending) {
                    jsBridge.pushOpenExpandedPlayer(pendingBookId)
                }
                val currentServerUrl = activeServerUrl()
                if (!servedFromShellCacheThisLoad && url != null && WebShellCache.isSpaNavigationUrl(url, currentServerUrl)) {
                    revalidateShellCacheInBackground(
                        serverUrl = currentServerUrl,
                        targetUrl = url,
                        reloadIfChanged = false,
                    )
                }
                servedFromShellCacheThisLoad = false
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?,
            ) {
                if (request?.isForMainFrame == true) {
                    val currentServerUrl = activeServerUrl()
                    handleMainFrameLoadFailure(
                        error?.description?.toString() ?: "Unable to reach $currentServerUrl",
                    )
                }
            }

            override fun onReceivedHttpError(
                view: WebView?,
                request: WebResourceRequest?,
                errorResponse: WebResourceResponse?,
            ) {
                val statusCode = errorResponse?.statusCode ?: return
                if (shouldShowConnectionErrorForHttpStatus(request?.isForMainFrame == true, statusCode)) {
                    handleMainFrameLoadFailure("Server returned HTTP $statusCode for ${activeServerUrl()}")
                }
            }

            override fun onReceivedSslError(
                view: WebView?,
                handler: SslErrorHandler?,
                error: SslError?,
            ) {
                handler?.cancel()
                val failedUrl = error?.url
                val currentServerUrl = activeServerUrl()
                val isPrimaryFailure = !webContentReady ||
                    failedUrl.isNullOrBlank() ||
                    WebShellCache.isSpaNavigationUrl(failedUrl, currentServerUrl)
                if (isPrimaryFailure) {
                    handleMainFrameLoadFailure("SSL certificate error for $currentServerUrl")
                }
            }

            private fun handleMainFrameLoadFailure(message: String) {
                mainFrameLoadFailed = true
                clearResumeSnapshot()
                webContentReady = true
                startMediaControllerAndSync()
                if (app.downloadManager.getSnapshot().items.any { it.status == "downloaded" }) {
                    showOfflineLibrary = true
                }
                webErrorMessage = message
                syncUiState()
            }

            override fun onRenderProcessGone(
                view: WebView?,
                detail: RenderProcessGoneDetail?,
            ): Boolean {
                if (webView !== view) {
                    (view?.parent as? ViewGroup)?.removeView(view)
                    view?.destroy()
                    return true
                }
                val didCrash = detail?.didCrash() == true
                recordPendingReloadDiagnostic(
                    cause = "WebView renderer killed by OS",
                    detail = if (didCrash) {
                        "Renderer process crashed (didCrash=true)"
                    } else {
                        "Killed by Android memory manager (OOM/LMK)"
                    },
                )
                pendingRestoreUrl = lastWebUrl ?: view?.url ?: savedServerUrl
                webView = null
                pendingWebBackCheck = false
                pendingWebForwardCheck = false
                cancelPendingFileChooser()
                (view?.parent as? ViewGroup)?.removeView(view)
                view?.destroy()
                webContentReady = false
                hasAppliedInsets = false
                bypassShellCacheOnce = true
                webViewLoadTracker = WebViewLoadTracker()
                if (isActivityStopped) {
                    forceRecreateWebView = true
                    return true
                }
                if (shouldStartInOfflineLibrary(showServerSetup, savedServerUrl, hasActiveNetwork())) {
                    clearResumeSnapshot()
                    showOfflineLibrary = true
                    webContentReady = true
                    startMediaControllerAndSync()
                } else {
                    val url = savedServerUrl
                    if (!needsComposeOverlay() && !url.isNullOrBlank()) {
                        ensureWebViewAttached(url, forceRecreate = true)
                    }
                }
                syncUiState()
                return true
            }
        }
        webView = this
        hasAppliedInsets = false
        webViewLoadTracker = WebViewLoadTracker(
            loadedServerUrl = serverUrl,
            loadedReloadKey = reloadKey,
        )
        val stateBundle = pendingWebViewState
        pendingWebViewState = null
        val restored = stateBundle?.let { restoreState(it) }
        if (restored == null || restored.size == 0) {
            val restoreUrl = pendingRestoreUrl?.takeIf { it.isNotBlank() }
            pendingRestoreUrl = null
            val targetUrl = restoreUrl ?: serverUrl
            lastWebUrl = targetUrl
            loadUrl(targetUrl)
        } else {
            pendingRestoreUrl = null
            url?.takeIf { it.isNotBlank() }?.let { lastWebUrl = it }
        }
    }
}

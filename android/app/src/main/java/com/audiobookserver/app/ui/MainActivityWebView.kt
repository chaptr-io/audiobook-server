package com.audiobookserver.app.ui

import com.audiobookserver.app.media.parseEqBands

import android.Manifest
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Rect
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.PixelCopy
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.Toast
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
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewCompositionStrategy
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.media3.session.MediaController
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionToken
import com.audiobookserver.app.AudiobookApplication
import com.audiobookserver.app.BuildConfig
import com.audiobookserver.app.data.CoverContentProvider
import com.audiobookserver.app.data.BookDetailDto
import com.audiobookserver.app.data.BookmarkDto
import com.audiobookserver.app.data.DownloadsSnapshotDto
import com.audiobookserver.app.data.NativeNavStateDto
import com.audiobookserver.app.data.NativePlayerStateSnapshot
import com.audiobookserver.app.data.PlaybackHistoryStore
import com.audiobookserver.app.data.PlaybackPositionHistoryEntryDto
import com.audiobookserver.app.data.PlayerPreferencesDto
import com.audiobookserver.app.data.SavedServer
import com.audiobookserver.app.data.WebViewCookieSyncer
import com.audiobookserver.app.media.AudiobookMediaService
import com.audiobookserver.app.widget.WidgetUpdater
import com.google.common.util.concurrent.ListenableFuture
import com.google.common.util.concurrent.MoreExecutors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.guava.await
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import java.io.ByteArrayInputStream
import java.io.File
import kotlin.math.ceil

internal fun MainActivity.createConfiguredWebView(
    ctx: Context,
    serverUrl: String,
    reloadKey: Int,
): WebView {
    val activity = this
    return WebView(ctx).apply {
        setBackgroundColor(activity.currentThemeBackgroundColor())
        setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_BOUND, false)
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
            if (isSameOriginHttpDownload(url, serverUrl)) {
                val handled = runCatching {
                    val filename = resolveDownloadFilename(
                        url = url,
                        contentDisposition = contentDisposition,
                        mimeType = mimeType,
                    )
                    val apkDownload = isApkDownload(url, contentDisposition, mimeType)
                    var targetApkFile: File? = null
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
                        } else if (apkDownload) {
                            setMimeType(APK_MIME_TYPE)
                        }
                        setTitle(filename)
                        setNotificationVisibility(
                            DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED,
                        )
                        val apkDir = if (apkDownload) {
                            activity.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
                        } else {
                            null
                        }
                        if (apkDownload && apkDir != null) {
                            pruneStaleApkFiles(apkDir)
                            setDestinationInExternalFilesDir(
                                activity,
                                Environment.DIRECTORY_DOWNLOADS,
                                filename,
                            )
                            targetApkFile = File(apkDir, filename)
                        } else {
                            setDestinationInExternalPublicDir(
                                Environment.DIRECTORY_DOWNLOADS,
                                filename,
                            )
                        }
                    }
                    val dm = activity.getSystemService(DownloadManager::class.java)
                        ?: return@runCatching false
                    val downloadId = dm.enqueue(request)
                    if (apkDownload) {
                        apkDownloadTracker.track(downloadId, filename, targetApkFile)
                    }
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
                    if (request.isForMainFrame && WebShellCache.isSpaNavigationUrl(reqUrl, serverUrl)) {
                        val isReload = WebShellCache.isReloadRequest(request.requestHeaders)
                        if (bypassShellCacheOnce || isReload || !hasActiveNetwork()) {
                            bypassShellCacheOnce = false
                            servedFromShellCacheThisLoad = false
                            return null
                        }
                        val cached = webShellCache.readCachedHtml(serverUrl)
                        if (reqUrl != null && cached != null && webAssetCache.hasAllShellAssets(serverUrl, cached)) {
                            servedFromShellCacheThisLoad = true
                            revalidateShellCacheInBackground(
                                serverUrl = serverUrl,
                                targetUrl = reqUrl,
                                reloadIfChanged = true,
                            )
                            return WebResourceResponse(
                                "text/html",
                                "utf-8",
                                200,
                                "OK",
                                mapOf("Cache-Control" to "no-cache"),
                                ByteArrayInputStream(cached),
                            )
                        }
                        servedFromShellCacheThisLoad = false
                    } else if (!request.isForMainFrame && reqUrl != null && WebAssetCache.isCacheableAssetUrl(reqUrl, serverUrl)) {
                        val cachedAsset = webAssetCache.readCachedAsset(serverUrl, reqUrl)
                        if (cachedAsset != null) {
                            return WebResourceResponse(
                                WebAssetCache.mimeTypeFor(reqUrl),
                                "utf-8",
                                200,
                                "OK",
                                mapOf("Cache-Control" to "public, max-age=31536000, immutable"),
                                ByteArrayInputStream(cachedAsset),
                            )
                        }
                    } else if (!request.isForMainFrame) {
                        val coverBookId = WebCoverCache.extractSameOriginCoverBookId(reqUrl, serverUrl)
                        if (coverBookId != null && reqUrl != null) {
                            val cacheable = WebCoverCache.isCacheableCoverUrl(reqUrl, serverUrl)
                            if (cacheable) {
                                val cachedCover = webCoverCache.readCachedCover(serverUrl, reqUrl)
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
                            if (hasActiveNetwork()) {
                                val cookie = runCatching { CookieManager.getInstance().getCookie(reqUrl) }.getOrNull()
                                val fetchedCover = app.apiClient.fetchImageBytesBlocking(reqUrl, cookie)
                                if (fetchedCover != null) {
                                    if (cacheable) {
                                        webCoverCache.writeCachedCover(serverUrl, reqUrl, fetchedCover)
                                    }
                                    return WebResourceResponse(
                                        WebCoverCache.detectImageMimeType(fetchedCover),
                                        null,
                                        200,
                                        "OK",
                                        mapOf("Cache-Control" to "public, max-age=31536000, immutable"),
                                        ByteArrayInputStream(fetchedCover),
                                    )
                                }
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
                val scheme = uri.scheme?.lowercase()
                if (scheme != "http" && scheme != "https") {
                    return true
                }
                if (!request.isForMainFrame && !isTrustedServerOrigin(uri.toString(), serverUrl)) {
                    return true
                }
                if (shouldOpenInExternalBrowser(uri.toString(), serverUrl, request.isForMainFrame)) {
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
                if (!servedFromShellCacheThisLoad && url != null && WebShellCache.isSpaNavigationUrl(url, serverUrl)) {
                    revalidateShellCacheInBackground(
                        serverUrl = serverUrl,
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
                    mainFrameLoadFailed = true
                    clearResumeSnapshot()
                    webContentReady = true
                    startMediaControllerAndSync()
                    if (app.downloadManager.getSnapshot().items.any { it.status == "downloaded" }) {
                        showOfflineLibrary = true
                    }
                    webErrorMessage = error?.description?.toString()
                        ?: "Unable to reach $serverUrl"
                    syncUiState()
                }
            }

            override fun onReceivedHttpError(
                view: WebView?,
                request: WebResourceRequest?,
                errorResponse: WebResourceResponse?,
            ) {
                val statusCode = errorResponse?.statusCode ?: return
                if (shouldShowConnectionErrorForHttpStatus(request?.isForMainFrame == true, statusCode)) {
                    mainFrameLoadFailed = true
                    clearResumeSnapshot()
                    webContentReady = true
                    startMediaControllerAndSync()
                    if (app.downloadManager.getSnapshot().items.any { it.status == "downloaded" }) {
                        showOfflineLibrary = true
                    }
                    webErrorMessage = "Server returned HTTP $statusCode for $serverUrl"
                    syncUiState()
                }
            }

            override fun onReceivedSslError(
                view: WebView?,
                handler: SslErrorHandler?,
                error: SslError?,
            ) {
                handler?.cancel()
                val failedUrl = error?.url
                val isPrimaryFailure = !webContentReady ||
                    failedUrl.isNullOrBlank() ||
                    WebShellCache.isSpaNavigationUrl(failedUrl, serverUrl)
                if (isPrimaryFailure) {
                    mainFrameLoadFailed = true
                    clearResumeSnapshot()
                    webContentReady = true
                    startMediaControllerAndSync()
                    if (app.downloadManager.getSnapshot().items.any { it.status == "downloaded" }) {
                        showOfflineLibrary = true
                    }
                    webErrorMessage = "SSL certificate error for $serverUrl"
                    syncUiState()
                }
            }

            override fun onRenderProcessGone(
                view: WebView?,
                detail: RenderProcessGoneDetail?,
            ): Boolean {
                val didCrash = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    detail?.didCrash() == true
                } else {
                    false
                }
                recordPendingReloadDiagnostic(
                    cause = "WebView renderer killed by OS",
                    detail = if (didCrash) {
                        "Renderer process crashed (didCrash=true)"
                    } else {
                        "Killed by Android memory manager (OOM/LMK)"
                    },
                )
                pendingRestoreUrl = lastWebUrl ?: view?.url ?: savedServerUrl
                if (webView === view) {
                    webView = null
                }
                (view?.parent as? ViewGroup)?.removeView(view)
                view?.destroy()
                webContentReady = false
                hasAppliedInsets = false
                bypassShellCacheOnce = true
                webViewLoadTracker = WebViewLoadTracker()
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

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

internal fun MainActivity.showResumeSnapshotOverlay(bitmap: Bitmap) {
    if (bitmap.isRecycled) {
        clearResumeSnapshot()
        return
    }
    val overlay = snapshotOverlayView ?: return
    val targetWidth = if (overlay.width > 0) overlay.width else (webView?.width ?: 0)
    val targetHeight = if (overlay.height > 0) overlay.height else (webView?.height ?: 0)
    if (
        !shouldShowResumeSnapshot(
            bitmapWidth = bitmap.width,
            bitmapHeight = bitmap.height,
            containerWidth = targetWidth,
            containerHeight = targetHeight,
        )
    ) {
        clearResumeSnapshot()
        return
    }
    shownResumeBitmap = bitmap
    overlay.setImageBitmap(bitmap)
    overlay.visibility = View.VISIBLE
}

internal fun MainActivity.clearResumeSnapshot() {
    dismissSnapshotRunnable?.let { mainHandler.removeCallbacks(it) }
    dismissSnapshotRunnable = null
    snapshotCaptureInFlight = false
    val oldCaptured = capturedResumeBitmap
    val oldShown = shownResumeBitmap
    capturedResumeBitmap = null
    shownResumeBitmap = null
    snapshotOverlayView?.apply {
        visibility = View.GONE
        setImageDrawable(null)
    }
    // INVARIANT: Do not synchronously recycle `oldShown` on the same UI frame after
    // `setImageDrawable(null)` because RenderThread may still draw the just-detached
    // bitmap on that frame and throw `Canvas: trying to use a recycled bitmap`.
    // On minSdk 26+, detached bitmap pixels are reclaimed by NativeAllocationRegistry.
    if (oldCaptured != null && oldCaptured !== oldShown && !oldCaptured.isRecycled) {
        oldCaptured.recycle()
    }
}

internal fun MainActivity.cancelResumeSnapshotDismissal() {
    dismissSnapshotRunnable?.let { mainHandler.removeCallbacks(it) }
    dismissSnapshotRunnable = null
}

internal fun MainActivity.scheduleResumeSnapshotDismissal(
    timeoutMs: Long,
    onTimeout: (() -> Unit)? = null,
) {
    cancelResumeSnapshotDismissal()
    val runnable = Runnable {
        clearResumeSnapshot()
        onTimeout?.invoke()
    }
    dismissSnapshotRunnable = runnable
    mainHandler.postDelayed(runnable, timeoutMs)
}

internal fun MainActivity.recordPendingReloadDiagnostic(cause: String, detail: String? = null) {
    synchronized(reloadDiagnosticLock) {
        pendingReloadDiagnostic = ReloadDiagnosticDto(
            cause = cause,
            detail = detail,
            source = "android",
            timestampMs = System.currentTimeMillis(),
        )
    }
}

internal fun MainActivity.consumePendingReloadDiagnostic(): ReloadDiagnosticDto? {
    synchronized(reloadDiagnosticLock) {
        val current = pendingReloadDiagnostic
        pendingReloadDiagnostic = null
        return current
    }
}

internal fun MainActivity.pushLiveReloadDiagnostic(cause: String, detail: String? = null) {
    if (!isJsBridgeInitialized()) return
    jsBridge.pushReloadDiagnostic(
        ReloadDiagnosticDto(
            cause = cause,
            detail = detail,
            source = "android",
            timestampMs = System.currentTimeMillis(),
        )
    )
}

internal fun MainActivity.captureResumeSnapshot(
    showImmediately: Boolean = false,
    onComplete: (() -> Unit)? = null,
) {
    var completed = false
    var fallbackRunnable: Runnable? = null
    fun finish() {
        if (completed) return
        completed = true
        fallbackRunnable?.let { mainHandler.removeCallbacks(it) }
        fallbackRunnable = null
        onComplete?.invoke()
    }

    if (
        !shouldCaptureResumeSnapshot(
            showServerSetup = showServerSetup,
            showOfflineLibrary = showOfflineLibrary,
            hasWebError = webErrorMessage != null,
            webContentReady = webContentReady,
            playerExpanded = nativeChromeState.playerExpanded,
            moreSheetOpen = nativeChromeState.moreSheetOpen,
            hasCapturedSnapshot = capturedResumeBitmap != null,
            captureInFlight = snapshotCaptureInFlight,
            imeVisible = imeVisible,
        )
    ) {
        val existing = capturedResumeBitmap
        if (
            showImmediately &&
            existing != null &&
            shownResumeBitmap == null &&
            !showServerSetup &&
            !showOfflineLibrary &&
            webErrorMessage == null &&
            !nativeChromeState.playerExpanded &&
            !nativeChromeState.moreSheetOpen
        ) {
            showResumeSnapshotOverlay(existing)
        }
        finish()
        return
    }
    val wv = webView
    if (wv == null || !wv.isAttachedToWindow || wv.width <= 0 || wv.height <= 0) {
        finish()
        return
    }
    val loc = IntArray(2)
    wv.getLocationInWindow(loc)
    val decor = window.decorView
    val left = loc[0].coerceIn(0, decor.width)
    val top = loc[1].coerceIn(0, decor.height)
    val right = (loc[0] + wv.width).coerceIn(left, decor.width)
    val bottom = (loc[1] + wv.height).coerceIn(top, decor.height)
    val width = right - left
    val height = bottom - top
    if (width <= 0 || height <= 0) {
        finish()
        return
    }
    val bitmap = runCatching {
        Bitmap.createBitmap(width, height, Bitmap.Config.RGB_565)
    }.getOrNull()
    if (bitmap == null) {
        finish()
        return
    }
    val token = ++pendingSnapshotToken
    snapshotCaptureInFlight = true
    if (onComplete != null) {
        val runnable = Runnable { finish() }
        fallbackRunnable = runnable
        mainHandler.postDelayed(runnable, 100L)
    }
    runCatching {
        PixelCopy.request(
            window,
            Rect(left, top, right, bottom),
            bitmap,
            { copyResult ->
                if (token == pendingSnapshotToken) {
                    snapshotCaptureInFlight = false
                    if (copyResult == PixelCopy.SUCCESS) {
                        val previous = capturedResumeBitmap
                        capturedResumeBitmap = bitmap
                        if (previous != null && previous !== bitmap && previous !== shownResumeBitmap && !previous.isRecycled) {
                            previous.recycle()
                        }
                        if (showImmediately || isActivityStopped) {
                            showResumeSnapshotOverlay(bitmap)
                        }
                    } else if (!bitmap.isRecycled) {
                        bitmap.recycle()
                    }
                } else if (!bitmap.isRecycled) {
                    bitmap.recycle()
                }
                finish()
            },
            mainHandler,
        )
    }.onFailure {
        if (token == pendingSnapshotToken) {
            snapshotCaptureInFlight = false
        }
        if (!bitmap.isRecycled) {
            bitmap.recycle()
        }
        finish()
    }
}


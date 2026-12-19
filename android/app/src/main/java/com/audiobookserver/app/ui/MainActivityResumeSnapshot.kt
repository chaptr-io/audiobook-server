package com.audiobookserver.app.ui


import android.graphics.Bitmap
import android.graphics.Rect
import android.view.PixelCopy
import android.view.View
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.unit.dp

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
    // Do not synchronously recycle `oldShown` on the same UI frame after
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


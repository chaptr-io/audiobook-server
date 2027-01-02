package com.audiobookserver.app.ui

import android.os.Looper
import android.view.View
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import kotlin.math.ceil

internal fun MainActivity.readSystemBarInsets(insets: WindowInsetsCompat): Pair<Int, Int> {
    val bars = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
    )
    val density = resources.displayMetrics.density.coerceAtLeast(1f)
    val topPx = ceil(bars.top / density).toInt()
    val bottomPx = ceil(bars.bottom / density).toInt()
    return topPx to bottomPx
}

internal fun MainActivity.updateBottomChromeHeightInset(view: View) {
    val next = computeNativeBottomChromeCssPx(
        heightPx = view.height,
        density = resources.displayMetrics.density,
        visible = view.visibility == View.VISIBLE,
        imeVisible = imeVisible,
    )
    if (next != bottomChromeHeightCssPx) {
        bottomChromeHeightCssPx = next
        injectInsetsIntoWebView()
    }
}

internal fun MainActivity.scrollFocusedWebInputIntoView() {
    val wv = webView ?: return
    wv.post {
        wv.evaluateJavascript(buildScrollFocusedWebInputJs(), null)
    }
}

internal fun MainActivity.cancelDeferredInsetSync() {
    deferredInsetSyncRunnable?.let { mainHandler.removeCallbacks(it) }
    deferredInsetSyncRunnable = null
}

internal fun MainActivity.injectInsetsIntoWebView() {
    val wv = webView ?: return
    if (insetTopPx == 0 && insetBottomPx == 0) {
        ViewCompat.getRootWindowInsets(window.decorView)?.let { rootInsets ->
            val (topPx, bottomPx) = readSystemBarInsets(rootInsets)
            insetTopPx = topPx
            insetBottomPx = bottomPx
        }
    }
    hasAppliedInsets = true
    val suppressBottomChromeDuringImeTransition =
        !imeVisible &&
            wasImeVisibleOnPause &&
            (isActivityPaused || isActivityStopped || deferredInsetSyncRunnable != null)
    val effectiveBottomPx = if (imeVisible) 0 else insetBottomPx
    val effectiveBottomChromeCssPx =
        if (imeVisible || suppressBottomChromeDuringImeTransition) 0 else bottomChromeHeightCssPx
    val js =
        "document.documentElement.style.setProperty('--native-inset-top', '${insetTopPx}px');" +
            "document.documentElement.style.setProperty('--native-inset-bottom', '${effectiveBottomPx}px');" +
            "document.documentElement.style.setProperty('--native-bottom-chrome-height', '${effectiveBottomChromeCssPx}px');"
    if (Looper.myLooper() == Looper.getMainLooper()) {
        wv.evaluateJavascript(js, null)
    } else {
        wv.post {
            wv.evaluateJavascript(js, null)
        }
    }
}

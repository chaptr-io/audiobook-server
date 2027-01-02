package com.audiobookserver.app.ui

import android.webkit.ValueCallback
import android.webkit.WebView
import com.audiobookserver.app.data.AppJson
import com.audiobookserver.app.data.DownloadProgressUpdateDto
import com.audiobookserver.app.data.DownloadsSnapshotDto
import com.audiobookserver.app.data.NativePlayerStateSnapshot
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

internal class BridgeEventPusher(
    private val webViewProvider: () -> WebView?,
    private val isCurrentOriginTrusted: () -> Boolean,
) {
    private val json get() = AppJson.instance

    internal fun evaluateJsOnTrustedOrigin(
        script: String,
        callback: ValueCallback<String>? = null,
    ) {
        if (!isCurrentOriginTrusted()) return
        val wv = webViewProvider() ?: return
        wv.post {
            if (!isCurrentOriginTrusted()) return@post
            wv.evaluateJavascript(script, callback)
        }
    }

    internal fun pushState(snapshot: NativePlayerStateSnapshot) {
        val payload = json.encodeToString(snapshot)
        evaluateJsOnTrustedOrigin(
            "window.__onAudiobookNativeState && window.__onAudiobookNativeState($payload);",
        )
    }

    internal fun pushDownloads(snapshot: DownloadsSnapshotDto) {
        val payload = json.encodeToString(snapshot)
        evaluateJsOnTrustedOrigin(
            "window.__onAudiobookNativeDownloads && window.__onAudiobookNativeDownloads($payload);",
        )
    }

    internal fun pushDownloadProgress(
        update: DownloadProgressUpdateDto,
        onUnsupportedFallback: (() -> Unit)? = null,
    ) {
        val payload = json.encodeToString(update)
        evaluateJsOnTrustedOrigin(
            script = "(typeof window.__onAudiobookNativeDownloadProgress==='function'&&(window.__onAudiobookNativeDownloadProgress($payload),true))",
            callback = ValueCallback { result ->
                if (result != "true") {
                    onUnsupportedFallback?.invoke()
                }
            },
        )
    }

    internal fun pushOpenExpandedPlayer(bookId: String?) {
        val payload = json.encodeToString(PendingExpandPlayerRequest(bookId = bookId))
        evaluateJsOnTrustedOrigin(
            "window.__onAudiobookNativeExpandPlayer && window.__onAudiobookNativeExpandPlayer($payload);",
        )
    }

    internal fun pushNavigate(path: String) {
        val safePath = Json.encodeToString(path)
        evaluateJsOnTrustedOrigin(
            "window.__onAudiobookNativeNavigate && window.__onAudiobookNativeNavigate($safePath);",
        )
    }

    internal fun pushReloadDiagnostic(diagnostic: ReloadDiagnosticDto) {
        val payload = json.encodeToString(diagnostic)
        evaluateJsOnTrustedOrigin(
            "window.__onAudiobookNativeReloadDiagnostic && window.__onAudiobookNativeReloadDiagnostic($payload);",
        )
    }
}

package com.audiobookserver.app.ui

import android.util.Log
import android.webkit.WebView
import com.audiobookserver.app.data.AppJson
import com.audiobookserver.app.data.TokenRefreshResult
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

internal class BridgeAuthDelegate(
    private val scope: CoroutineScope,
    private val webViewProvider: () -> WebView?,
    private val authDeps: BridgeAuthDeps,
    private val serverDeps: BridgeServerDeps,
    private val playbackDeps: BridgePlaybackDeps,
) {
    private val json get() = AppJson.instance

    internal fun isCurrentOriginTrusted(): Boolean {
        val expectedUrl = authDeps.expectedServerUrlProvider?.invoke()?.takeIf { it.isNotBlank() } ?: return false
        val pageUrl = authDeps.currentPageUrlProvider?.invoke()?.takeIf { it.isNotBlank() } ?: return false
        return isTrustedServerOrigin(pageUrl, expectedUrl)
    }

    internal fun requireTrustedOrigin(methodName: String): Boolean {
        if (isCurrentOriginTrusted()) return true
        Log.w("AudiobookJsBridge", "Blocked bridge call $methodName from untrusted WebView origin")
        return false
    }

    internal fun setAuthTokens(payloadJson: String) {
        runCatching {
            val payload = json.decodeFromString<AuthPayload>(payloadJson)
            val targetServerId = serverDeps.activeServerIdProvider()
            val authTokenStore = authDeps.authTokenStoreProvider()
            val priorAuthUsername = authTokenStore.usernameForServer(targetServerId)
            val store = serverDeps.serverConfigStoreProvider?.invoke()
            val userChanged = store?.reconcileSignedInUsername(
                serverId = targetServerId,
                nextUsername = payload.username,
                fallbackPreviousUsername = priorAuthUsername,
            ) == true
            if (userChanged) {
                // Wipe queued offline mutations, downloads, caches, & per-book audio overrides
                // synchronously BEFORE saving the new user's tokens so neither background sync
                // nor immediate post-login snapshots can leak or wipe the new user's data.
                playbackDeps.offlineSyncStoreProvider().deleteForServer(targetServerId)
                store.clearBookAudioOverridesForServer(targetServerId)
                store.clearPlaybackStateForServer(targetServerId)
                authDeps.onBeforeCrossUserTokenSave(targetServerId)
            }
            authTokenStore.saveTokens(
                accessToken = payload.accessToken,
                refreshToken = payload.refreshToken,
                sessionId = payload.sessionId,
                username = payload.username,
                role = payload.role,
                serverId = targetServerId,
            )
            scope.launch(Dispatchers.Main) {
                if (userChanged) {
                    authDeps.onCrossUserSignIn(targetServerId)
                }
                authDeps.onAuthTokensSaved()
            }
        }.onFailure { err ->
            Log.w("AudiobookJsBridge", "Failed to parse/save auth tokens from WebView", err)
        }
    }

    internal fun clearAuth() {
        val targetServerId = serverDeps.activeServerIdProvider()
        val authTokenStore = authDeps.authTokenStoreProvider()
        val currentUsername = authTokenStore.usernameForServer(targetServerId)
        serverDeps.serverConfigStoreProvider?.invoke()?.let { store ->
            if (!currentUsername.isNullOrBlank() && store.getLastSignedInUsername(targetServerId) == null) {
                store.setLastSignedInUsername(targetServerId, currentUsername)
            }
        }
        playbackDeps.downloadManagerProvider().cancelAllActiveDownloads()
        authTokenStore.clear()
        scope.launch(Dispatchers.Main) {
            authDeps.onAuthCleared()
        }
    }

    internal fun clearAuthAndOfflineData() {
        val targetServerId = serverDeps.activeServerIdProvider()
        playbackDeps.downloadManagerProvider().cancelAllActiveDownloads()
        serverDeps.serverConfigStoreProvider?.invoke()?.setLastSignedInUsername(targetServerId, null)
        authDeps.onExplicitLogoutWipe(targetServerId)
        authDeps.authTokenStoreProvider().clear()
        scope.launch(Dispatchers.Main) {
            authDeps.onAuthCleared()
        }
    }

    internal fun refreshAuth(requestId: String) {
        val originServerId = serverDeps.activeServerIdProvider()
        val originWebView = webViewProvider()
        scope.launch {
            val result = authDeps.apiClientProvider().refreshTokensDetailed(force = false)
            val ok = result == TokenRefreshResult.OK
            val statusStr = when (result) {
                TokenRefreshResult.OK -> "ok"
                TokenRefreshResult.UNAUTHORIZED -> "unauthorized"
                TokenRefreshResult.TRANSIENT_ERROR -> "transient_error"
            }
            scope.launch(Dispatchers.Main) {
                val currentWebView = webViewProvider()
                if (
                    serverDeps.activeServerIdProvider() != originServerId ||
                    (originWebView != null && currentWebView !== originWebView) ||
                    !isCurrentOriginTrusted()
                ) {
                    return@launch
                }
                val safeId = Json.encodeToString(requestId)
                val safeStatus = Json.encodeToString(statusStr)
                currentWebView?.evaluateJavascript(
                    "window.__onAudiobookNativeRefreshResult && window.__onAudiobookNativeRefreshResult($safeId, $ok, $safeStatus);",
                    null,
                )
                if (result == TokenRefreshResult.UNAUTHORIZED) {
                    currentWebView?.evaluateJavascript(
                        "window.__onAudiobookNativeAuthExpired && window.__onAudiobookNativeAuthExpired();",
                        null,
                    )
                }
            }
        }
    }
}

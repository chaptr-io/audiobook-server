package com.audiobookserver.app.ui

import android.app.SearchManager
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.util.Log
import androidx.browser.customtabs.CustomTabsIntent
import androidx.lifecycle.lifecycleScope
import com.audiobookserver.app.data.NativePlayerStateSnapshot
import com.audiobookserver.app.data.ServerConfigStore
import com.audiobookserver.app.data.SsoPkceHelper
import com.audiobookserver.app.widget.WidgetUpdater
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

internal fun MainActivity.launchSsoCustomTab(slug: String) {
    val base = savedServerUrl?.trimEnd('/') ?: app.serverConfigStore.serverUrl?.trimEnd('/') ?: return
    val deviceName = "${Build.MANUFACTURER} ${Build.MODEL}".trim()
    val verifier = SsoPkceHelper.generateVerifier()
    val challenge = SsoPkceHelper.computeS256Challenge(verifier)
    val startedAtMs = System.currentTimeMillis()
    pendingSsoCodeVerifier = verifier
    pendingSsoStartedAtMs = startedAtMs
    app.authTokenStore.savePendingSsoPkce(verifier, startedAtMs)
    val url =
        "$base/api/auth/sso/${Uri.encode(slug)}/start?client=android&deviceName=${Uri.encode(deviceName)}" +
            "&code_challenge=${Uri.encode(challenge)}&code_challenge_method=S256"
    val uri = Uri.parse(url)
    try {
        val customTabsIntent = CustomTabsIntent.Builder()
            .setShowTitle(true)
            .build()
        customTabsIntent.launchUrl(this, uri)
    } catch (_: Throwable) {
        runCatching {
            startActivity(Intent(Intent.ACTION_VIEW, uri))
        }
    }
}

internal fun MainActivity.handleSsoCallbackUri(data: Uri) {
    val persisted = app.authTokenStore.consumePendingSsoPkce()
    val verifier = pendingSsoCodeVerifier ?: persisted?.first
    val startedAtMs = if (pendingSsoStartedAtMs > 0L) pendingSsoStartedAtMs else (persisted?.second ?: 0L)
    // Reject unsolicited deep-link callbacks when no SSO flow was initiated by this app
    if (!SsoPkceHelper.isPendingSsoValid(verifier, startedAtMs)) {
        pendingSsoCodeVerifier = null
        pendingSsoStartedAtMs = 0L
        Log.w("MainActivity", "Ignored unsolicited or expired SSO callback intent")
        return
    }
    pendingSsoCodeVerifier = null
    pendingSsoStartedAtMs = 0L

    val base = savedServerUrl?.trimEnd('/') ?: app.serverConfigStore.serverUrl?.trimEnd('/') ?: return
    fun navigateWebView(targetUrl: String) {
        val wv = webView
        if (wv != null) {
            lastWebUrl = targetUrl
            wv.loadUrl(targetUrl)
        } else {
            pendingRestoreUrl = targetUrl
            syncUiState()
        }
    }
    val errorCode = data.getQueryParameter("error")?.takeIf { it.isNotBlank() }
    if (errorCode != null) {
        navigateWebView("$base/?sso_error=${Uri.encode(errorCode)}")
        return
    }
    val ticket = data.getQueryParameter("ticket")?.takeIf { it.isNotBlank() } ?: return
    val deviceName = "${Build.MANUFACTURER} ${Build.MODEL}".trim()
    val expectedServerId = app.serverConfigStore.activeServerId ?: ServerConfigStore.DEFAULT_SERVER_ID
    val previousOwner = app.serverConfigStore.getLastSignedInUsername(expectedServerId)
        ?: app.authTokenStore.usernameForServer(expectedServerId)
    lifecycleScope.launch {
        val result = app.apiClient.exchangeSsoTicket(ticket, deviceName, verifier)
        val currentServerId = app.serverConfigStore.activeServerId ?: ServerConfigStore.DEFAULT_SERVER_ID
        if (currentServerId != expectedServerId) return@launch
        if (result.isSuccess) {
            val nextUsername = result.getOrNull()?.user?.username
            if (ServerConfigStore.isDifferentSignedInUser(previousOwner, nextUsername)) {
                withContext(Dispatchers.IO) {
                    webCoverCache.clear(base, serverId = expectedServerId)
                }
                OfflineCoverCache.evictAll()
                CoverPaletteExtractor.clearCache()
                resetLiveUiForUserSwitch(expectedServerId)
            }
            returnToServerIdOnBack = null
            navigateWebView("$base/")
        } else {
            navigateWebView("$base/?sso_error=token_exchange_failed")
        }
    }
}

internal fun MainActivity.handleLaunchIntent(launchIntent: Intent?) {
    if (launchIntent == null) return
    val intentData = launchIntent.data
    if (
        launchIntent.action == Intent.ACTION_VIEW &&
        intentData != null &&
        intentData.scheme == "audiobookserver" &&
        intentData.host == "auth" &&
        intentData.path == "/sso-callback"
    ) {
        launchIntent.data = null
        handleSsoCallbackUri(intentData)
        return
    }
    if (launchIntent.action == MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH) {
        val query = launchIntent.getStringExtra(SearchManager.QUERY)?.trim()
        launchIntent.action = null
        launchIntent.removeExtra(SearchManager.QUERY)
        if (showServerSetup || savedServerUrl.isNullOrBlank()) return
        if (showOfflineLibrary || !hasActiveNetwork()) {
            clearResumeSnapshot()
            if (!query.isNullOrBlank()) {
                offlineSearchQuery = query
            }
            showOfflineLibrary = true
            webContentReady = true
            syncUiState()
            return
        }
        val searchUrl = buildSearchUrlForMediaIntent(savedServerUrl, query) ?: return
        val activeWebView = webView
        if (activeWebView != null && !needsComposeOverlay()) {
            activeWebView.loadUrl(searchUrl)
        } else {
            pendingRestoreUrl = searchUrl
            reloadTrigger++
            syncUiState()
        }
        return
    }
    val shouldExpand = launchIntent.action == MainActivity.ACTION_OPEN_EXPANDED_PLAYER ||
        launchIntent.getBooleanExtra(MainActivity.EXTRA_EXPAND_PLAYER, false)
    if (!shouldExpand) return

    launchIntent.removeExtra(MainActivity.EXTRA_EXPAND_PLAYER)
    launchIntent.removeExtra(MainActivity.EXTRA_BOOK_ID)
    if (launchIntent.action == MainActivity.ACTION_OPEN_EXPANDED_PLAYER) {
        launchIntent.action = null
    }

    if (showServerSetup || savedServerUrl.isNullOrBlank()) return

    if (showOfflineLibrary) {
        offlinePlayerExpanded = true
        syncUiState()
        return
    }

    if (playerSnapshot.bookId != null || nativeChromeState.playerSnapshot.bookId != null) {
        pendingNativeExpandPlayer = false
        expandOnlinePlayer()
    } else {
        pendingNativeExpandPlayer = true
    }
}

internal fun MainActivity.handleExplicitLogout() {
    app.downloadManager.cancelAllActiveDownloads()
    app.downloadManager.onActiveServerChanged()
    pendingNativeExpandPlayer = false
    offlinePlayerExpanded = false
    app.serverConfigStore.lastPlayed = null
    app.serverConfigStore.miniPlayerOpen = false
    jsBridge.closePlayerNative(skipSync = true)
    val empty = NativePlayerStateSnapshot()
    playerSnapshot = empty
    overlayComposeState?.playerSnapshot = empty
    nativeChromeState.playerSnapshot = empty
    nativeChromeState.activeBook = null
    nativeChromeState.bookmarks = emptyList()
    nativeChromeState.bookmarksBookId = null
    nativeChromeState.bookmarksError = null
    nativeChromeState.playbackHistory = emptyList()
    nativeChromeState.playerExpanded = false
    nativeChromeState.playerSheetMotion.requestSnapTo(false)
    OfflineCoverCache.evictAll()
    CoverPaletteExtractor.clearCache()
    loadActiveCoverBitmap(null)
    syncOnlineOverlayVisibility()
    WidgetUpdater.requestUpdate(this)
}

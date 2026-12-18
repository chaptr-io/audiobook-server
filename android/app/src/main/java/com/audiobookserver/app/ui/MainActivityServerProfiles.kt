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

internal fun MainActivity.syncOrClearCookiesForActiveServer(serverUrl: String) {
    val activity = this
    val accessToken = app.authTokenStore.accessToken?.takeIf { it.isNotBlank() }
    val refreshToken = app.authTokenStore.refreshToken?.takeIf { it.isNotBlank() }
    val syncer = WebViewCookieSyncer()
    if (accessToken != null && refreshToken != null) {
        syncer.syncCookies(serverUrl, accessToken, refreshToken)
    } else {
        syncer.clearCookies(serverUrl)
    }
}

internal fun MainActivity.activateServerAndReload(
    targetUrl: String,
    profileChanged: Boolean,
    keepServerSetupOpen: Boolean = false,
) {
    clearResumeSnapshot()
    syncOrClearCookiesForActiveServer(targetUrl)
    if (profileChanged) {
        forceRecreateWebView = true
        webViewLoadTracker = WebViewLoadTracker()
    }
    savedServerUrl = targetUrl
    webErrorMessage = null
    offlineReconnectError = null
    showOfflineLibrary = false
    webContentReady = false
    pendingRestoreUrl = null
    lastWebUrl = null
    showServerSetup = keepServerSetupOpen
    bypassShellCacheOnce = true
    reloadTrigger++
    syncUiState()
}

internal fun MainActivity.isEmptyProfile(serverId: String): Boolean =
    !app.authTokenStore.hasTokensForServer(serverId) &&
        app.downloadStore.listDownloadedBookCountForServer(serverId) == 0

internal fun MainActivity.pruneAbandonedEmptyProfiles(keepServerId: String? = app.serverConfigStore.activeServerId) {
    val activity = this
    val toRemove = com.audiobookserver.app.data.ServerRegistryHelper.findAbandonedEmptyProfileIds(
        servers = app.serverConfigStore.savedServers,
        keepServerId = keepServerId,
        isEmptyProfile = { isEmptyProfile(it.id) },
    )
    for (id in toRemove) {
        app.authTokenStore.clearForServer(id)
        app.offlineSyncStore.deleteForServer(id)
        CoverContentProvider.clearCacheForServer(cacheDir, id)
        app.serverConfigStore.removeServer(id)
    }
}

internal fun MainActivity.openServerSetupScreen() {
    val activity = this
    clearResumeSnapshot()
    pruneAbandonedEmptyProfiles()
    showServerSetup = true
    syncUiState()
}

internal fun MainActivity.switchToServer(target: SavedServer) {
    val activity = this
    returnToServerIdOnBack = null
    lifecycleScope.launch {
        val previousId = app.serverConfigStore.activeServerId
        val previousUrl = savedServerUrl
        val profileChanged = previousId != target.id || previousUrl != target.url
        if (target.id != previousId) {
            prepareForServerSwitch()
            app.serverConfigStore.setActiveServer(target.id)
            pruneAbandonedEmptyProfiles(keepServerId = target.id)
            app.downloadManager.onActiveServerChanged()
            WidgetUpdater.requestUpdate(activity)
            if (app.serverConfigStore.miniPlayerOpen && AudiobookMediaService.sharedStateFlow.value.bookId == null) {
                mediaController?.sendCustomCommand(
                    SessionCommand(AudiobookMediaService.CMD_RESTORE_MINI_PLAYER, Bundle.EMPTY),
                    Bundle.EMPTY,
                )
            }
        }
        activateServerAndReload(
            targetUrl = target.url,
            profileChanged = profileChanged,
            keepServerSetupOpen = false,
        )
    }
}

internal fun MainActivity.addAndConnectServer(normalizedUrl: String, label: String) {
    val activity = this
    returnToServerIdOnBack = null
    lifecycleScope.launch {
        val previousId = app.serverConfigStore.activeServerId
        if (previousId != null) {
            prepareForServerSwitch()
        }
        val saved = app.serverConfigStore.addOrUpdateServer(
            rawUrl = normalizedUrl,
            label = label,
            activate = true,
            allowDuplicateUrl = true,
        )
        if (saved.id != previousId) {
            app.downloadManager.onActiveServerChanged()
            WidgetUpdater.requestUpdate(activity)
            if (app.serverConfigStore.miniPlayerOpen && AudiobookMediaService.sharedStateFlow.value.bookId == null) {
                mediaController?.sendCustomCommand(
                    SessionCommand(AudiobookMediaService.CMD_RESTORE_MINI_PLAYER, Bundle.EMPTY),
                    Bundle.EMPTY,
                )
            }
        }
        activateServerAndReload(
            targetUrl = saved.url,
            profileChanged = true,
            keepServerSetupOpen = false,
        )
    }
}

internal fun MainActivity.addAccountOnServer(server: SavedServer) {
    val activity = this
    lifecycleScope.launch {
        val previousId = app.serverConfigStore.activeServerId
        val targetKey = com.audiobookserver.app.data.ServerRegistryHelper.canonicalUrlKey(server.url)
        val existingEmpty = app.serverConfigStore.savedServers.firstOrNull {
            com.audiobookserver.app.data.ServerRegistryHelper.canonicalUrlKey(it.url) == targetKey &&
                isEmptyProfile(it.id)
        }
        if (existingEmpty != null && existingEmpty.id == previousId) {
            activateServerAndReload(
                targetUrl = existingEmpty.url,
                profileChanged = false,
                keepServerSetupOpen = false,
            )
            return@launch
        }
        if (previousId != null) {
            prepareForServerSwitch()
        }
        val target = if (existingEmpty != null) {
            app.serverConfigStore.setActiveServer(existingEmpty.id) ?: existingEmpty
        } else {
            app.serverConfigStore.addOrUpdateServer(
                rawUrl = server.url,
                label = server.label,
                activate = true,
                allowDuplicateUrl = true,
            )
        }
        pruneAbandonedEmptyProfiles(keepServerId = target.id)
        returnToServerIdOnBack = previousId?.takeIf {
            it != target.id && app.authTokenStore.hasTokensForServer(it)
        }
        app.downloadManager.onActiveServerChanged()
        WidgetUpdater.requestUpdate(activity)
        activateServerAndReload(
            targetUrl = target.url,
            profileChanged = true,
            keepServerSetupOpen = false,
        )
    }
}

internal fun MainActivity.buildCurrentServerAccounts(): List<NativeServerAccountDto> {
    val activity = this
    val active = app.serverConfigStore.activeServer ?: return emptyList()
    val activeKey = com.audiobookserver.app.data.ServerRegistryHelper.canonicalUrlKey(active.url)
    return app.serverConfigStore.savedServers
        .asSequence()
        .filter {
            com.audiobookserver.app.data.ServerRegistryHelper.canonicalUrlKey(it.url) == activeKey
        }
        .sortedBy { it.addedAt }
        .mapNotNull { server ->
            val username = app.authTokenStore.usernameForServer(server.id)
                ?.trim()
                ?.takeIf { it.isNotEmpty() }
                ?: return@mapNotNull null
            if (!app.authTokenStore.hasTokensForServer(server.id)) {
                return@mapNotNull null
            }
            NativeServerAccountDto(
                id = server.id,
                username = username,
                role = app.authTokenStore.roleForServer(server.id),
                isActive = server.id == active.id,
            )
        }
        .toList()
}

internal fun MainActivity.renameSavedServer(serverId: String, newLabel: String) {
    val activity = this
    app.serverConfigStore.renameServer(serverId, newLabel)
    syncUiState()
}

internal fun MainActivity.removeSavedServer(serverId: String) {
    val activity = this
    if (returnToServerIdOnBack == serverId) {
        returnToServerIdOnBack = null
    }
    lifecycleScope.launch {
        val target = app.serverConfigStore.savedServers.firstOrNull { it.id == serverId } ?: return@launch
        val wasActive = app.serverConfigStore.activeServerId == serverId
        if (wasActive) {
            prepareForServerSwitch()
        }
        app.authTokenStore.clearForServer(serverId)
        val nextActive = app.serverConfigStore.removeServer(serverId)
        val targetKey = com.audiobookserver.app.data.ServerRegistryHelper.canonicalUrlKey(target.url)
        val otherProfileSharesOrigin = app.serverConfigStore.savedServers.any {
            com.audiobookserver.app.data.ServerRegistryHelper.canonicalUrlKey(it.url) == targetKey
        }
        withContext(Dispatchers.IO) {
            app.downloadStore.deleteAllForServer(serverId)
            app.offlineSyncStore.deleteForServer(serverId)
            CoverContentProvider.clearCacheForServer(cacheDir, serverId)
            if (!otherProfileSharesOrigin) {
                webShellCache.clear(target.url)
                webAssetCache.clear(target.url)
                webCoverCache.clear(target.url)
            }
        }

        app.downloadManager.onActiveServerChanged()
        WidgetUpdater.requestUpdate(activity)

        if (wasActive) {
            if (nextActive != null) {
                activateServerAndReload(
                    targetUrl = nextActive.url,
                    profileChanged = true,
                    keepServerSetupOpen = true,
                )
            } else {
                savedServerUrl = null
                webErrorMessage = null
                offlineReconnectError = null
                showOfflineLibrary = false
                webContentReady = false
                pendingRestoreUrl = null
                lastWebUrl = null
                webViewLoadTracker = WebViewLoadTracker()
                webViewHost.removeAllViews()
                webView?.destroy()
                webView = null
                showServerSetup = true
                syncUiState()
            }
        } else {
            syncUiState()
        }
    }
}


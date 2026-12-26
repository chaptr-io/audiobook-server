package com.audiobookserver.app.ui


import android.os.Bundle
import android.webkit.WebStorage
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.unit.dp
import androidx.lifecycle.lifecycleScope
import androidx.media3.session.SessionCommand
import com.audiobookserver.app.data.CoverContentProvider
import com.audiobookserver.app.data.SavedServer
import com.audiobookserver.app.data.WebViewCookieSyncer
import com.audiobookserver.app.media.AudiobookMediaService
import com.audiobookserver.app.widget.WidgetUpdater
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.launch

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
    connectionController.cancelReconnectProbe()
    cancelShellRevalidateJob()
    clearResumeSnapshot()
    syncOrClearCookiesForActiveServer(targetUrl)
    if (profileChanged) {
        OfflineCoverCache.evictAll()
        CoverPaletteExtractor.clearCache()
        forceRecreateWebView = true
        webViewLoadTracker = WebViewLoadTracker()
        val prevUrl = savedServerUrl
        if (!prevUrl.isNullOrBlank() && isTrustedServerOrigin(targetUrl, prevUrl)) {
            runCatching { WebStorage.getInstance().deleteOrigin(prevUrl) }
            runCatching { WebStorage.getInstance().deleteOrigin(targetUrl) }
        }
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

internal fun clearWebCachesForRemovedServer(
    serverUrl: String,
    serverId: String,
    otherProfileSharesOrigin: Boolean,
    webShellCache: WebShellCache,
    webAssetCache: WebAssetCache,
    webCoverCache: WebCoverCache,
) {
    // Always clear the profile-scoped WebCoverCache directory for this serverId.
    webCoverCache.clear(serverUrl, serverId = serverId)
    if (!otherProfileSharesOrigin) {
        webShellCache.clear(serverUrl)
        webAssetCache.clear(serverUrl)
        // COMPAT(android < 1.16.11): Sweep legacy unscoped WebCoverCache dir when the last profile for this origin is removed.
        webCoverCache.clear(serverUrl)
    }
}

internal fun MainActivity.wipeOfflineStorageForUserSwitchSync(
    serverId: String,
    serverUrl: String? = null,
) {
    val resolvedUrl = serverUrl?.takeIf { it.isNotBlank() }
        ?: app.serverConfigStore.savedServers.firstOrNull { it.id == serverId }?.url
        ?: savedServerUrl
    app.offlineSyncStore.deleteForServer(serverId)
    app.serverConfigStore.clearBookAudioOverridesForServer(serverId)
    app.serverConfigStore.clearPlaybackStateForServer(serverId)
    app.downloadStore.deleteAllForServer(serverId)
    app.playbackHistoryStore.clearForServer(serverId)
    CoverContentProvider.clearCacheForServer(cacheDir, serverId)
    OfflineCoverCache.evictAll()
    CoverPaletteExtractor.clearCache()
    if (!resolvedUrl.isNullOrBlank()) {
        webCoverCache.clear(resolvedUrl, serverId = serverId)
    }
}

internal fun MainActivity.resetLiveUiForUserSwitch(serverId: String) {
    val activity = this
    val activeId = app.serverConfigStore.activeServerId
        ?: com.audiobookserver.app.data.ServerConfigStore.DEFAULT_SERVER_ID
    if (activeId == serverId) {
        app.downloadManager.cancelAllActiveDownloads()
        pendingNativeExpandPlayer = false
        offlinePlayerExpanded = false
        jsBridge.closePlayerNative(skipSync = true)
    }
    app.downloadManager.onActiveServerChanged()
    WidgetUpdater.requestUpdate(activity)
}

internal fun MainActivity.wipeOfflineDataForUserSwitch(
    serverId: String,
    serverUrl: String? = null,
) {
    val activity = this
    val resolvedUrl = serverUrl?.takeIf { it.isNotBlank() }
        ?: app.serverConfigStore.savedServers.firstOrNull { it.id == serverId }?.url
        ?: savedServerUrl
    val activeId = app.serverConfigStore.activeServerId
        ?: com.audiobookserver.app.data.ServerConfigStore.DEFAULT_SERVER_ID
    if (activeId == serverId) {
        app.downloadManager.cancelAllActiveDownloads()
        pendingNativeExpandPlayer = false
        offlinePlayerExpanded = false
        jsBridge.closePlayerNative(skipSync = true)
    }
    app.serverConfigStore.clearBookAudioOverridesForServer(serverId)
    app.serverConfigStore.clearPlaybackStateForServer(serverId)
    lifecycleScope.launch {
        withContext(Dispatchers.IO) {
            wipeOfflineStorageForUserSwitchSync(serverId, resolvedUrl)
        }
        app.downloadManager.onActiveServerChanged()
        WidgetUpdater.requestUpdate(activity)
    }
}

internal fun MainActivity.pruneAbandonedEmptyProfiles(keepServerId: String? = app.serverConfigStore.activeServerId) {
    val servers = app.serverConfigStore.savedServers
    val serversById = servers.associateBy { it.id }
    val toRemove = com.audiobookserver.app.data.ServerRegistryHelper.findAbandonedEmptyProfileIds(
        servers = servers,
        keepServerId = keepServerId,
        isEmptyProfile = { isEmptyProfile(it.id) },
    )
    for (id in toRemove) {
        app.authTokenStore.clearForServer(id)
        app.offlineSyncStore.deleteForServer(id)
        app.playbackHistoryStore.clearForServer(id)
        CoverContentProvider.clearCacheForServer(cacheDir, id)
        serversById[id]?.url?.let { url ->
            webCoverCache.clear(url, serverId = id)
        }
        app.serverConfigStore.removeServer(id)
    }
}

internal fun MainActivity.openServerSetupScreen() {
    val activity = this
    connectionController.cancelReconnectProbe()
    cancelShellRevalidateJob()
    clearResumeSnapshot()
    pruneAbandonedEmptyProfiles()
    showServerSetup = true
    syncUiState()
}

internal fun MainActivity.switchToServer(target: SavedServer) {
    val activity = this
    returnToServerIdOnBack = null
    lifecycleScope.launch {
        serverProfileMutex.withLock {
            val currentTarget = app.serverConfigStore.savedServers.firstOrNull { it.id == target.id }
                ?: run {
                    syncUiState()
                    return@withLock
                }
            val previousId = app.serverConfigStore.activeServerId
            val previousUrl = savedServerUrl
            val profileChanged = previousId != currentTarget.id || previousUrl != currentTarget.url
            if (currentTarget.id != previousId) {
                prepareForServerSwitch()
                val activated = app.serverConfigStore.setActiveServer(currentTarget.id)
                if (activated == null) {
                    syncUiState()
                    return@withLock
                }
                pruneAbandonedEmptyProfiles(keepServerId = activated.id)
                app.downloadManager.onActiveServerChanged()
                WidgetUpdater.requestUpdate(activity)
                if (app.serverConfigStore.miniPlayerOpen && AudiobookMediaService.sharedStateFlow.value.bookId == null) {
                    mediaController?.sendCustomCommand(
                        SessionCommand(AudiobookMediaService.CMD_RESTORE_MINI_PLAYER, Bundle.EMPTY),
                        Bundle.EMPTY,
                    )
                }
                activateServerAndReload(
                    targetUrl = activated.url,
                    profileChanged = profileChanged,
                    keepServerSetupOpen = false,
                )
            } else {
                activateServerAndReload(
                    targetUrl = currentTarget.url,
                    profileChanged = profileChanged,
                    keepServerSetupOpen = false,
                )
            }
        }
    }
}

internal fun MainActivity.addAndConnectServer(normalizedUrl: String, label: String) {
    val activity = this
    returnToServerIdOnBack = null
    lifecycleScope.launch {
        serverProfileMutex.withLock {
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
}

internal fun MainActivity.addAccountOnServer(server: SavedServer) {
    val activity = this
    lifecycleScope.launch {
        serverProfileMutex.withLock {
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
                return@withLock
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
        serverProfileMutex.withLock {
            val target = app.serverConfigStore.savedServers.firstOrNull { it.id == serverId } ?: return@withLock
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
                app.playbackHistoryStore.clearForServer(serverId)
                CoverContentProvider.clearCacheForServer(cacheDir, serverId)
    OfflineCoverCache.evictAll()
    CoverPaletteExtractor.clearCache()
                clearWebCachesForRemovedServer(
                    serverUrl = target.url,
                    serverId = serverId,
                    otherProfileSharesOrigin = otherProfileSharesOrigin,
                    webShellCache = webShellCache,
                    webAssetCache = webAssetCache,
                    webCoverCache = webCoverCache,
                )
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
                    pendingWebBackCheck = false
                    pendingWebForwardCheck = false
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
}


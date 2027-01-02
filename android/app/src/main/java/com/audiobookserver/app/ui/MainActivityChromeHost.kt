package com.audiobookserver.app.ui

import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewCompositionStrategy
import androidx.compose.ui.unit.dp
import androidx.lifecycle.lifecycleScope
import androidx.media3.session.SessionCommand
import com.audiobookserver.app.data.BookDetailDto
import com.audiobookserver.app.data.suspendRunCatching
import com.audiobookserver.app.media.AudiobookMediaService
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
internal fun MainActivity.AppThemeHost(content: @Composable () -> Unit) {
    val themeId by app.serverConfigStore.visualThemeIdFlow.collectAsState()
    val customThemeJson by app.serverConfigStore.customVisualThemeJsonFlow.collectAsState()
    val themeStyleJson by app.serverConfigStore.visualThemeStyleJsonFlow.collectAsState()
    val baseTheme = remember(themeId, customThemeJson, themeStyleJson) {
        VisualThemes.resolve(themeId, customThemeJson, themeStyleJson)
    }
    val activeBookId = nativeChromeState.playerSnapshot.bookId?.takeIf { it.isNotBlank() }
    val activeCoverUrl = nativeChromeState.activeBook?.coverUrl.orEmpty()
    val activeServerId = app.serverConfigStore.activeServerId.orEmpty()
    val activePaletteKey = activeBookId?.let { "$activeServerId|$it|$activeCoverUrl" }
    val activeCoverBitmap = nativeChromeState.activeCoverBitmap
    val activeCoverPalette by produceState<CoverAmbientPalette?>(
        initialValue = activePaletteKey?.takeIf { baseTheme.style.chameleonMode != "off" }
            ?.let { CoverPaletteExtractor.getCached(it) },
        key1 = activePaletteKey,
        key2 = activeCoverBitmap,
        key3 = baseTheme.style.chameleonMode,
    ) {
        if (activePaletteKey == null || baseTheme.style.chameleonMode == "off") {
            value = null
        } else {
            val cached = CoverPaletteExtractor.getCached(activePaletteKey)
            if (cached != null) {
                value = cached
            } else if (activeCoverBitmap != null) {
                value = withContext(Dispatchers.Default) {
                    CoverPaletteExtractor.extractAndCache(activePaletteKey, activeCoverBitmap)
                }
            } else {
                value = null
            }
        }
    }
    val theme = remember(baseTheme, activeCoverPalette) {
        VisualThemes.applyChameleonTint(baseTheme, activeCoverPalette)
    }
    LaunchedEffect(theme) {
        applySystemBarTheme(theme)
    }
    val colorScheme = remember(theme) {
        theme.toMaterialColorScheme()
    }
    CompositionLocalProvider(LocalVisualTheme provides theme) {
        MaterialTheme(
            colorScheme = colorScheme,
            content = content,
        )
    }
}

internal fun MainActivity.isWebViewVisible(): Boolean = !nativeChromeState.playerExpanded && !showOfflineLibrary

internal fun MainActivity.flushPendingWebViewStateIfVisible() {
    val pending = pendingWebViewStatePush ?: return
    if (isWebViewVisible()) {
        pendingWebViewStatePush = null
        lastWebViewPushedSnapshot = pending
        lastWebViewStatePushElapsedMs = SystemClock.elapsedRealtime()
        jsBridge.pushState(pending)
    }
}

internal fun MainActivity.expandOnlinePlayer() {
    nativeChromeState.moreSheetOpen = false
    nativeChromeState.playerExpanded = true
    nativeChromeState.playerPreferences = readCurrentPlayerPreferences()
    nativeChromeState.isOnline = hasActiveNetwork()
    nativeChromeState.playerSheetMotion.requestAnimateTo(expanded = true)
    syncOnlineOverlayVisibility()
}

internal fun MainActivity.collapseOnlinePlayer() {
    nativeChromeState.playerExpanded = false
    nativeChromeState.playerSheetMotion.requestAnimateTo(expanded = false)
}

internal fun MainActivity.syncOnlineOverlayVisibility() {
    val visible = shouldShowOnlineOverlay(
        needsComposeOverlay = needsComposeOverlay(),
        playerExpanded = nativeChromeState.playerExpanded,
        hasActiveBook = nativeChromeState.playerSnapshot.bookId != null,
        moreSheetOpen = nativeChromeState.moreSheetOpen,
        playerSheetVisible = nativeChromeState.playerSheetMotion.isOverlayVisible,
    )
    onlineOverlayComposeView.visibility = if (visible) View.VISIBLE else View.GONE
    flushPendingWebViewStateIfVisible()
}

internal fun MainActivity.loadActiveCoverBitmap(book: BookDetailDto?) {
    val bookId = book?.id
    if (bookId == null) {
        activeCoverLoadJob?.cancel()
        activeCoverLoadedBookId = null
        nativeChromeState.activeCoverBitmap = null
        return
    }
    val serverIdForCover = app.serverConfigStore.activeServerId.orEmpty()
    val coverKey = "$serverIdForCover|$bookId|${book.coverUrl.orEmpty()}"
    if (coverKey == activeCoverLoadedBookId && nativeChromeState.activeCoverBitmap != null) return
    activeCoverLoadJob?.cancel()
    activeCoverLoadJob = lifecycleScope.launch(Dispatchers.IO) {
        val localFile = app.downloadStore.getLocalCoverFile(bookId)
        val localBitmap = localFile?.let { f ->
            runCatching { CoverBitmapDecoder.decodeDownsampledFile(f.absolutePath, 768) }.getOrNull()
        }
        val bitmap = localBitmap ?: suspendRunCatching {
            val bytes = app.apiClient.fetchCoverBytes(bookId, 512) ?: return@suspendRunCatching null
            CoverBitmapDecoder.decodeDownsampledBytes(bytes, 768)
        }.getOrNull()
        if (bitmap != null) {
            CoverPaletteExtractor.extractAndCache(coverKey, bitmap)
        }
        withContext(Dispatchers.Main) {
            activeCoverLoadedBookId = coverKey
            nativeChromeState.activeCoverBitmap = bitmap
        }
    }
}

internal fun MainActivity.needsComposeOverlay(): Boolean =
    showServerSetup || savedServerUrl.isNullOrBlank() || showOfflineLibrary || webErrorMessage != null

internal fun MainActivity.syncOverlayComposeState(state: MainActivity.OverlayComposeState) {
    state.savedServerUrl = savedServerUrl
    state.savedServers = app.serverConfigStore.savedServers
    state.activeServerId = app.serverConfigStore.activeServerId
    state.showServerSetup = showServerSetup
    state.webErrorMessage = webErrorMessage
    state.showOfflineLibrary = showOfflineLibrary
    state.offlinePlayerExpanded = offlinePlayerExpanded
    state.offlineSearchQuery = offlineSearchQuery
    state.isReconnectingToServer = isReconnectingToServer
    state.offlineReconnectError = offlineReconnectError
    state.downloadsSnapshot = downloadsSnapshot
    state.playerSnapshot = playerSnapshot
    state.playerPreferences = readCurrentPlayerPreferences()
}

internal fun MainActivity.buildBasePlayerControlsCallbacks(): PlayerControlsCallbacks = PlayerControlsCallbacks(
    onTogglePlay = { jsBridge.togglePlayNative() },
    onSkip = { delta -> jsBridge.skipNative(delta) },
    onSeekOverall = { sec -> jsBridge.seekOverallNative(sec) },
    onPrevChapter = { jsBridge.prevChapterNative() },
    onNextChapter = { jsBridge.nextChapterNative() },
    onPrevTrack = { jsBridge.prevTrackNative() },
    onNextTrack = { jsBridge.nextTrackNative() },
    onSelectChapter = { chId -> jsBridge.selectChapterNative(chId, true) },
    onSelectTrack = { idx -> jsBridge.selectTrackNative(idx, 0.0, true) },
    onSetPlaybackRate = { rate -> jsBridge.setPlaybackRateNative(rate) },
    onSetVolumeBoostDb = { db -> jsBridge.setVolumeBoostNative(db) },
    onSetAudioLeveling = { autoNorm ->
        jsBridge.setAudioLevelingNative(
            autoNormalizeEnabled = autoNorm,
            bookLoudnessLufs = playerSnapshot.bookLoudnessLufs ?: Double.NaN,
            bookTruePeakDb = Double.NaN,
        )
    },
    onSetDrcEnabled = { enabled -> jsBridge.setDrcEnabledNative(enabled) },
    onSetAudioEq = { preset, bandsJson -> jsBridge.setAudioEqNative(preset, bandsJson) },
    onResetBookAudioOverride = { field -> jsBridge.resetBookAudioOverrideNative(field) },
    onSetSleepMinutes = { mins -> jsBridge.setSleepMinutesNative(mins) },
    onSetSleepSeconds = { secs -> jsBridge.setSleepSecondsNative(secs) },
    onSetSleepEndOfChapter = { jsBridge.setSleepEndOfChapterNative() },
    onUpdatePreferences = { prefs -> updateOfflinePlayerPreferences(prefs) },
    onPlayTonePreview = { event, preset, loudness, duckPercent ->
        jsBridge.playTonePreviewWithDuckingNative(event, preset, loudness, duckPercent)
    },
    onReturnFromBookmark = { jsBridge.returnFromBookmarkNative() },
    onStayAtBookmarkPosition = { jsBridge.stayAtBookmarkPositionNative() },
    onJumpToHistoryEntry = { entry -> jumpToNativeHistoryEntry(entry) },
    onDismissPlaybackError = { AudiobookMediaService.dismissPlaybackError() },
)

internal fun MainActivity.createBottomChromeComposeView(): ComposeView =
    ComposeView(this).apply {
        layoutParams = FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM,
        )
        setViewCompositionStrategy(ViewCompositionStrategy.DisposeOnViewTreeLifecycleDestroyed)
        addOnLayoutChangeListener { view, _, _, _, _, _, _, _, _ ->
            updateBottomChromeHeightInset(view)
        }
        setContent {
            AppThemeHost {
                val sheetMotion = nativeChromeState.playerSheetMotion
                val miniDragScope = rememberCoroutineScope()
                BindPlayerSheetMotion(
                    motionState = sheetMotion,
                    onSettled = { syncOnlineOverlayVisibility() },
                )
                val nav = nativeChromeState.navState
                if (nav.visible) {
                    Column(modifier = Modifier.fillMaxWidth()) {
                        val activeBookId = nativeChromeState.playerSnapshot.bookId
                        if (activeBookId != null) {
                            NativeMiniPlayer(
                                bookDetail = nativeChromeState.activeBook,
                                fallbackTitle = downloadsSnapshot.items.firstOrNull { it.bookId == activeBookId }?.title,
                                playerState = nativeChromeState.playerSnapshot,
                                coverBitmap = nativeChromeState.activeCoverBitmap,
                                includeNavBarsPadding = false,
                                motionState = sheetMotion,
                                onDragStart = {
                                    nativeChromeState.moreSheetOpen = false
                                    nativeChromeState.playerPreferences = readCurrentPlayerPreferences()
                                    nativeChromeState.isOnline = hasActiveNetwork()
                                    sheetMotion.beginDrag()
                                    syncOnlineOverlayVisibility()
                                },
                                onDragDelta = { deltaY ->
                                    sheetMotion.dragBy(deltaY, miniDragScope)
                                },
                                onDragEnd = { velocityY ->
                                    sheetMotion.endDrag(
                                        velocityPxPerSec = velocityY,
                                        startedExpanded = false,
                                        onTargetDecided = { expanded ->
                                            nativeChromeState.playerExpanded = expanded
                                        },
                                    )
                                },
                                onExpand = { expandOnlinePlayer() },
                                onTogglePlay = { jsBridge.togglePlayNative() },
                                onSkip = { delta -> jsBridge.skipNative(delta) },
                                onClose = {
                                    nativeChromeState.playerExpanded = false
                                    sheetMotion.requestSnapTo(false)
                                    jsBridge.closePlayerNative()
                                    syncOnlineOverlayVisibility()
                                },
                            )
                        }
                        NativeBottomNavBar(
                            navState = nav,
                            moreOpen = nativeChromeState.moreSheetOpen,
                            stackedBelowMiniPlayer = activeBookId != null,
                            motionState = sheetMotion,
                            onSelectItem = { item ->
                                nativeChromeState.moreSheetOpen = false
                                syncOnlineOverlayVisibility()
                                jsBridge.pushNavigate(item.to)
                            },
                            onToggleMore = {
                                nativeChromeState.moreSheetOpen = !nativeChromeState.moreSheetOpen
                                syncOnlineOverlayVisibility()
                            },
                        )
                    }
                }
            }
        }
    }

internal fun MainActivity.createOnlineOverlayComposeView(): ComposeView =
    ComposeView(this).apply {
        layoutParams = FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT,
        )
        visibility = View.GONE
        setViewCompositionStrategy(ViewCompositionStrategy.DisposeOnViewTreeLifecycleDestroyed)
        setContent {
            AppThemeHost {
                val activeBookId = nativeChromeState.playerSnapshot.bookId
                if (nativeChromeState.moreSheetOpen) {
                    NativeMoreSheet(
                        items = nativeChromeState.navState.overflow,
                        onSelectItem = { item ->
                            nativeChromeState.moreSheetOpen = false
                            syncOnlineOverlayVisibility()
                            jsBridge.pushNavigate(item.to)
                        },
                        onDismiss = {
                            nativeChromeState.moreSheetOpen = false
                            syncOnlineOverlayVisibility()
                        },
                    )
                } else if (
                    activeBookId != null &&
                    (nativeChromeState.playerExpanded || nativeChromeState.playerSheetMotion.isOverlayVisible)
                ) {
                    val downloadedDetail by produceState<BookDetailDto?>(
                        initialValue = null,
                        key1 = activeBookId,
                        key2 = nativeChromeState.activeBook == null,
                    ) {
                        value = if (nativeChromeState.activeBook == null) {
                            withContext(Dispatchers.IO) {
                                app.downloadStore.getDownloadedBook(activeBookId)?.book
                            }
                        } else {
                            null
                        }
                    }
                    val detail = nativeChromeState.activeBook ?: downloadedDetail
                    val activeDownloadState by remember(activeBookId) {
                        combine(
                            app.downloadManager.stateFlow.map { snap ->
                                snap.items.firstOrNull { it.bookId == activeBookId }
                            }.distinctUntilChanged(),
                            flow {
                                emit(null)
                                app.downloadManager.progressFlow.collect { upd ->
                                    if (upd.bookId == activeBookId) emit(upd)
                                }
                            },
                        ) { item, progressUpd ->
                            if (item != null && progressUpd != null && item.status == "downloading") {
                                item.copy(
                                    bytesDownloaded = progressUpd.bytesDownloaded,
                                    totalBytes = progressUpd.totalBytes,
                                )
                            } else {
                                item
                            }
                        }.distinctUntilChanged()
                    }.collectAsState(initial = null)
                    val controls = remember(activeBookId, detail) {
                        buildBasePlayerControlsCallbacks().copy(
                            onUpdatePreferences = { prefs ->
                                updateOfflinePlayerPreferences(prefs)
                                nativeChromeState.playerPreferences = prefs
                            },
                            onCreateBookmark = { note -> createNativeBookmark(activeBookId, note) },
                            onUpdateBookmark = { id, newTitle -> updateNativeBookmark(activeBookId, id, newTitle) },
                            onDeleteBookmark = { id -> deleteNativeBookmark(activeBookId, id) },
                            onRefreshBookmarks = { refreshNativeBookmarks(activeBookId) },
                            onJumpToBookmark = { bm -> jumpToNativeBookmark(detail, bm) },
                            onRefreshPlaybackHistory = { refreshNativePlaybackHistory(activeBookId) },
                            onClearPlaybackHistory = { clearNativePlaybackHistory(activeBookId) },
                        )
                    }
                    OfflineNowPlayingSheet(
                        title = detail?.title ?: "Playing",
                        author = detail?.author,
                        coverBitmap = nativeChromeState.activeCoverBitmap,
                        bookDetail = detail,
                        playerState = nativeChromeState.playerSnapshot,
                        preferences = nativeChromeState.playerPreferences,
                        serverId = app.serverConfigStore.activeServerId.orEmpty(),
                        bookmarks = nativeChromeState.bookmarks,
                        bookmarksError = nativeChromeState.bookmarksError,
                        bookmarksBusy = nativeChromeState.bookmarksBusy,
                        playbackHistory = nativeChromeState.playbackHistory,
                        isOnline = nativeChromeState.isOnline,
                        downloadState = activeDownloadState,
                        onCollapse = { collapseOnlinePlayer() },
                        onClosePlayer = {
                            nativeChromeState.playerExpanded = false
                            nativeChromeState.playerSheetMotion.requestSnapTo(false)
                            jsBridge.closePlayerNative()
                            syncOnlineOverlayVisibility()
                        },
                        controls = controls,
                        onOpenBookDetail = if (nativeChromeState.isOnline) {
                            {
                                collapseOnlinePlayer()
                                jsBridge.pushNavigate("/books/$activeBookId")
                            }
                        } else null,
                        onStartDownload = { app.downloadManager.enqueueDownload(activeBookId) },
                        onCancelDownload = { app.downloadManager.cancelDownload(activeBookId) },
                        onRemoveDownload = { app.downloadManager.deleteDownload(activeBookId) },
                        motionState = nativeChromeState.playerSheetMotion,
                        onDragDismissTarget = { nativeChromeState.playerExpanded = false },
                    )
                }
            }
        }
    }

internal fun MainActivity.ensureOverlayComposeView(): ComposeView {
    overlayComposeView?.let { existing ->
        overlayComposeState?.let { syncOverlayComposeState(it) }
        return existing
    }
    val state = MainActivity.OverlayComposeState().also { syncOverlayComposeState(it) }
    overlayComposeState = state
    val composeView = ComposeView(this).apply {
        layoutParams = FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT,
        )
        setViewCompositionStrategy(ViewCompositionStrategy.DisposeOnViewTreeLifecycleDestroyed)
        setContent {
            AppThemeHost {
                val serverUrl = state.savedServerUrl
                val errorMsg = state.webErrorMessage
                if (state.showServerSetup || serverUrl.isNullOrBlank()) {
                    ServerSetupScreen(
                        savedServers = state.savedServers,
                        activeServerId = state.activeServerId,
                        serverUsernameProvider = { serverId ->
                            app.authTokenStore.usernameForServer(serverId)
                        },
                        serverDownloadCountProvider = { serverId ->
                            app.downloadStore.listDownloadedBookCountForServer(serverId)
                        },
                        canCancel = !serverUrl.isNullOrBlank(),
                        onValidateUrl = { raw -> app.apiClient.checkHealth(raw) },
                        onAddServer = { normalized, label ->
                            addAndConnectServer(normalized, label)
                        },
                        onSelectServer = { target ->
                            switchToServer(target)
                        },
                        onAddAccount = { target ->
                            addAccountOnServer(target)
                        },
                        onRenameServer = { serverId, newLabel ->
                            renameSavedServer(serverId, newLabel)
                        },
                        onRemoveServer = { serverId ->
                            removeSavedServer(serverId)
                        },
                        onCancel = {
                            showServerSetup = false
                            syncUiState()
                        },
                    )
                } else if (state.showOfflineLibrary) {
                    OfflineLibraryScreen(
                        snapshot = state.downloadsSnapshot,
                        playerStateProvider = { state.playerSnapshot },
                        preferences = state.playerPreferences,
                        serverId = app.serverConfigStore.activeServerId.orEmpty(),
                        coverFileProvider = { bookId -> app.downloadStore.getLocalCoverFile(bookId) },
                        bookDetailProvider = { bookId -> app.downloadStore.getDownloadedBook(bookId)?.book },
                        isPlayerExpanded = state.offlinePlayerExpanded,
                        onPlayerExpandedChange = { expanded ->
                            offlinePlayerExpanded = expanded
                            syncUiState()
                        },
                        initialSearchQuery = state.offlineSearchQuery,
                        onSearchQueryConsumed = {
                            if (offlineSearchQuery.isNotEmpty()) {
                                offlineSearchQuery = ""
                                syncUiState()
                            }
                        },
                        onPlayBook = { bookId ->
                            mediaController?.sendCustomCommand(
                                SessionCommand(AudiobookMediaService.CMD_PLAY_BOOK, Bundle.EMPTY),
                                AudiobookMediaService.playBookBundle(bookId, "", 0.0, true),
                            )
                        },
                        onReadBook = { bookId, ebookId ->
                            val baseUrl = (savedServerUrl ?: app.serverConfigStore.serverUrl).orEmpty().trimEnd('/')
                            if (baseUrl.isNotBlank()) {
                                val targetUrl = if (!ebookId.isNullOrBlank()) {
                                    "$baseUrl/books/${Uri.encode(bookId)}/read/${Uri.encode(ebookId)}"
                                } else {
                                    "$baseUrl/books/${Uri.encode(bookId)}/read"
                                }
                                webErrorMessage = null
                                bypassShellCacheOnce = false
                                pendingRestoreUrl = targetUrl
                                lastWebUrl = targetUrl
                                showOfflineLibrary = false
                                syncUiState()
                                val wv = webView
                                if (wv != null && wv.url != targetUrl) {
                                    wv.loadUrl(targetUrl)
                                }
                            }
                        },
                        playerControls = remember {
                            buildBasePlayerControlsCallbacks().copy(
                                onCreateBookmark = { note ->
                                    val activeId = playerSnapshot.bookId ?: nativeChromeState.activeBook?.id
                                    if (!activeId.isNullOrBlank()) {
                                        createNativeBookmark(activeId, note)
                                    }
                                },
                                onUpdateBookmark = { id, newTitle ->
                                    val activeId = playerSnapshot.bookId ?: nativeChromeState.activeBook?.id
                                    if (!activeId.isNullOrBlank()) {
                                        updateNativeBookmark(activeId, id, newTitle)
                                    }
                                },
                                onDeleteBookmark = { id ->
                                    val activeId = playerSnapshot.bookId ?: nativeChromeState.activeBook?.id
                                    if (!activeId.isNullOrBlank()) {
                                        deleteNativeBookmark(activeId, id)
                                    }
                                },
                                onRefreshBookmarks = {
                                    val activeId = playerSnapshot.bookId ?: nativeChromeState.activeBook?.id
                                    if (!activeId.isNullOrBlank()) {
                                        refreshNativeBookmarks(activeId)
                                    }
                                },
                                onRefreshPlaybackHistory = {
                                    val activeId = playerSnapshot.bookId ?: nativeChromeState.activeBook?.id
                                    if (!activeId.isNullOrBlank()) {
                                        refreshNativePlaybackHistory(activeId)
                                    }
                                },
                                onClearPlaybackHistory = {
                                    val activeId = playerSnapshot.bookId ?: nativeChromeState.activeBook?.id
                                    if (!activeId.isNullOrBlank()) {
                                        clearNativePlaybackHistory(activeId)
                                    }
                                },
                            )
                        },
                        onJumpToBookmark = { detail, bm -> jumpToNativeBookmark(detail, bm) },
                        bookmarks = nativeChromeState.bookmarks.takeIf {
                            val activeId = playerSnapshot.bookId ?: nativeChromeState.activeBook?.id
                            activeId != null && nativeChromeState.bookmarksBookId == activeId
                        },
                        playbackHistory = nativeChromeState.playbackHistory,
                        onClosePlayer = {
                            offlinePlayerExpanded = false
                            jsBridge.closePlayerNative()
                            syncUiState()
                        },
                        onDeleteDownload = { bookId -> app.downloadManager.deleteDownload(bookId) },
                        onRetryConnection = {
                            connectionController.attemptReconnectToServer(userInitiated = true)
                        },
                        onChangeServer = {
                            openServerSetupScreen()
                        },
                        isReconnecting = state.isReconnectingToServer,
                        reconnectError = state.offlineReconnectError,
                    )
                } else if (errorMsg != null) {
                    ConnectionErrorOverlay(
                        errorMessage = errorMsg,
                        hasDownloads = state.downloadsSnapshot.items.any { it.status == "downloaded" },
                        isReconnecting = state.isReconnectingToServer,
                        onOpenOfflineDownloads = {
                            clearResumeSnapshot()
                            showOfflineLibrary = true
                            syncUiState()
                        },
                        onRetry = {
                            connectionController.attemptReconnectToServer(userInitiated = true)
                        },
                        onChangeServer = {
                            openServerSetupScreen()
                        },
                    )
                }
            }
        }
    }
    overlayComposeView = composeView
    rootLayout.addView(composeView)
    return composeView
}

@Composable
internal fun MainActivity.ConnectionErrorOverlay(
    errorMessage: String,
    hasDownloads: Boolean,
    isReconnecting: Boolean = false,
    onOpenOfflineDownloads: () -> Unit,
    onRetry: () -> Unit,
    onChangeServer: () -> Unit,
) {
    val theme = LocalVisualTheme.current
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(theme.bg)
            .padding(24.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text("Connection Error", color = theme.text, style = MaterialTheme.typography.titleLarge)
        Spacer(modifier = Modifier.height(8.dp))
        Text(errorMessage, color = theme.muted, style = MaterialTheme.typography.bodyMedium)
        Spacer(modifier = Modifier.height(20.dp))
        Row {
            Button(
                onClick = onRetry,
                enabled = !isReconnecting,
                colors = ButtonDefaults.buttonColors(
                    containerColor = theme.accent,
                    contentColor = theme.onAccent,
                ),
            ) {
                Text(if (isReconnecting) "Retrying..." else "Retry")
            }
            Spacer(modifier = Modifier.width(12.dp))
            OutlinedButton(onClick = onChangeServer) {
                Text("Change Server", color = theme.text)
            }
        }
        if (hasDownloads) {
            Spacer(modifier = Modifier.height(12.dp))
            OutlinedButton(onClick = onOpenOfflineDownloads) {
                Text("Open Offline Downloads", color = theme.accent)
            }
        }
    }
}

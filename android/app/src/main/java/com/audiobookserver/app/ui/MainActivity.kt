package com.audiobookserver.app.ui

import android.Manifest
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.BroadcastReceiver
import android.content.ComponentCallbacks2
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.webkit.ValueCallback
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.ComposeView
import androidx.core.content.ContextCompat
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
import com.audiobookserver.app.data.BookDetailDto
import com.audiobookserver.app.data.BookmarkDto
import com.audiobookserver.app.data.DownloadsSnapshotDto
import com.audiobookserver.app.data.NativeNavStateDto
import com.audiobookserver.app.data.NativePlayerStateSnapshot
import com.audiobookserver.app.data.PlaybackPositionHistoryEntryDto
import com.audiobookserver.app.data.PlayerPreferencesDto
import com.audiobookserver.app.data.SavedServer
import com.audiobookserver.app.data.ServerConfigStore
import com.audiobookserver.app.data.suspendRunCatching
import com.audiobookserver.app.media.AudiobookMediaService
import com.audiobookserver.app.widget.WidgetUpdater
import com.google.common.util.concurrent.ListenableFuture
import com.google.common.util.concurrent.MoreExecutors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.guava.await
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import java.util.concurrent.atomic.AtomicReference

class MainActivity : ComponentActivity() {

    internal lateinit var app: AudiobookApplication
    internal var controllerFuture: ListenableFuture<MediaController>? = null
    internal var mediaController: MediaController? = null
    internal var webView: WebView? = null
    internal lateinit var jsBridge: AudiobookJsBridge
    internal fun isJsBridgeInitialized(): Boolean = ::jsBridge.isInitialized

    @Volatile
    internal var savedServerUrl: String? = null
    internal var showServerSetup = false
    internal var webErrorMessage: String? = null
    internal var webContentReady = false
    internal var showOfflineLibrary = false
    internal var offlinePlayerExpanded = false
    internal var offlineSearchQuery = ""
    internal var isReconnectingToServer = false
    internal var offlineReconnectError: String? = null
    internal var reloadTrigger = 0
    internal var downloadsSnapshot = DownloadsSnapshotDto()
    internal var playerSnapshot = NativePlayerStateSnapshot()
    internal var pendingWebViewStatePush: NativePlayerStateSnapshot? = null
    internal var lastWebViewPushedSnapshot: NativePlayerStateSnapshot? = null
    internal var lastWebViewStatePushElapsedMs: Long = 0L
    internal val connectionController by lazy { MainActivityConnectionController(this) }

    internal val mainHandler = Handler(Looper.getMainLooper())
    internal lateinit var rootLayout: FrameLayout
    internal lateinit var webViewHost: FrameLayout
    internal lateinit var bottomChromeComposeView: ComposeView
    internal lateinit var onlineOverlayComposeView: ComposeView
    internal lateinit var loadingScrimView: View
    internal var overlayComposeView: ComposeView? = null
    internal var overlayComposeState: OverlayComposeState? = null
    internal val nativeChromeState = NativeChromeState()
    internal val navJson = Json { ignoreUnknownKeys = true }
    internal var activeCoverLoadJob: Job? = null
    internal var activeCoverLoadedBookId: String? = null
    internal var snapshotOverlayView: ImageView? = null
    internal var capturedResumeBitmap: Bitmap? = null
    internal var shownResumeBitmap: Bitmap? = null
    internal var isActivityStopped = false
    internal var isActivityPaused = false
    internal var wasImeVisibleOnPause = false
    internal var wasStoppedBeforeResume = false
    internal var deferredInsetSyncRunnable: Runnable? = null
    internal val reloadDiagnosticLock = Any()
    internal val serverProfileMutex = Mutex()
    internal var pendingReloadDiagnostic: ReloadDiagnosticDto? = null
    internal var snapshotCaptureInFlight = false
    internal var pendingSnapshotToken = 0L
    internal var visualStateRequestId = 0L
    internal var dismissSnapshotRunnable: Runnable? = null
    internal var deferredStartupRunnable: Runnable? = null
    internal var hasStartedSessionWork = false
    internal var hasStartedDownloadCollection = false
    internal var pendingNativeExpandPlayer = false
    internal var forceRecreateWebView = false
    internal var returnToServerIdOnBack: String? = null
    internal var pendingSsoCodeVerifier: String? = null
    internal var pendingSsoStartedAtMs: Long = 0L
    internal val webShellCache by lazy { WebShellCache(cacheDir) }
    internal val webAssetCache by lazy { WebAssetCache(cacheDir) }
    internal val webCoverCache by lazy { WebCoverCache(cacheDir) }
    @Volatile
    internal var bypassShellCacheOnce = false
    @Volatile
    internal var servedFromShellCacheThisLoad = false
    internal var mainFrameLoadFailed = false
    internal val shellRevalidateJobRef = AtomicReference<Job?>(null)
    internal var preferencesFlushJob: Job? = null

    internal class NativeChromeState {
        var navState by mutableStateOf(NativeNavStateDto())
        var playerSnapshot by mutableStateOf(NativePlayerStateSnapshot())
        var activeBook by mutableStateOf<BookDetailDto?>(null)
        var activeCoverBitmap by mutableStateOf<Bitmap?>(null)
        var bookmarks by mutableStateOf<List<BookmarkDto>>(emptyList())
        var bookmarksBookId by mutableStateOf<String?>(null)
        var bookmarksError by mutableStateOf<String?>(null)
        var bookmarksBusy by mutableStateOf(false)
        var playbackHistory by mutableStateOf<List<PlaybackPositionHistoryEntryDto>>(emptyList())
        var playerPreferences by mutableStateOf(PlayerPreferencesDto())
        var playerExpanded by mutableStateOf(false)
        val playerSheetMotion = PlayerSheetMotionState(initialExpanded = false)
        var moreSheetOpen by mutableStateOf(false)
        var isOnline by mutableStateOf(true)
    }

    internal class OverlayComposeState {
        var savedServerUrl by mutableStateOf<String?>(null)
        var savedServers by mutableStateOf<List<SavedServer>>(emptyList())
        var activeServerId by mutableStateOf<String?>(null)
        var showServerSetup by mutableStateOf(false)
        var webErrorMessage by mutableStateOf<String?>(null)
        var showOfflineLibrary by mutableStateOf(false)
        var offlinePlayerExpanded by mutableStateOf(false)
        var offlineSearchQuery by mutableStateOf("")
        var isReconnectingToServer by mutableStateOf(false)
        var offlineReconnectError by mutableStateOf<String?>(null)
        var downloadsSnapshot by mutableStateOf(DownloadsSnapshotDto())
        var playerSnapshot by mutableStateOf(NativePlayerStateSnapshot())
        var playerPreferences by mutableStateOf(PlayerPreferencesDto())
    }

    internal var pendingWebViewState: Bundle? = null
    internal var pendingRestoreUrl: String? = null
    @Volatile
    internal var lastWebUrl: String? = null
    internal var webViewLoadTracker = WebViewLoadTracker()

    @Volatile
    internal var insetTopPx = 0
    @Volatile
    internal var insetBottomPx = 0
    @Volatile
    internal var bottomChromeHeightCssPx = 0
    @Volatile
    internal var imeVisible = false
    internal var imeBottomPx = 0
    internal var hasAppliedInsets = false

    internal val expandLock = Any()
    internal var webPageLoaded = false
    internal var pendingExpandPlayer = false
    internal var pendingExpandBookId: String? = null
    internal var pendingWebBackCheck = false
    internal var pendingWebForwardCheck = false
    internal var backPressedCallback: OnBackPressedCallback? = null

    internal val notificationPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { _ -> }

    internal var pendingFilePathCallback: ValueCallback<Array<Uri>>? = null

    internal val fileChooserLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val callback = pendingFilePathCallback
            pendingFilePathCallback = null
            callback?.onReceiveValue(extractFileChooserUris(result.resultCode, result.data))
        }

    internal fun cancelPendingFileChooser() {
        pendingFilePathCallback?.onReceiveValue(null)
        pendingFilePathCallback = null
    }

    internal val apkDownloadTracker = ApkDownloadTracker()
    internal var downloadCompleteReceiverRegistered = false

    internal val unknownSourcesPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
            apkUpdateController.onUnknownSourcesPermissionResult()
        }

    internal val downloadCompleteReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action != DownloadManager.ACTION_DOWNLOAD_COMPLETE) return
            val downloadId = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L)
            if (downloadId < 0L) return
            val tracked = apkDownloadTracker.peek(downloadId) ?: return
            if (handleApkDownloadComplete(downloadId, tracked)) {
                apkDownloadTracker.consume(downloadId)
            }
        }
    }

    internal fun currentThemeBackgroundColor(): Int {
        return VisualThemes.resolve(
            app.serverConfigStore.visualThemeId,
            app.serverConfigStore.customVisualThemeJson,
            app.serverConfigStore.visualThemeStyleJson,
        ).bg.toArgb()
    }

    internal fun applySystemBarTheme(theme: AppVisualTheme) {
        val bgColor = theme.bg.toArgb()
        runOnUiThread {
            val controller = WindowCompat.getInsetsController(window, window.decorView)
            controller.isAppearanceLightStatusBars = theme.isLight
            controller.isAppearanceLightNavigationBars = theme.isLight
            window.decorView.setBackgroundColor(bgColor)
            if (::rootLayout.isInitialized) {
                rootLayout.setBackgroundColor(bgColor)
            }
            if (::loadingScrimView.isInitialized) {
                loadingScrimView.setBackgroundColor(bgColor)
            }
            webView?.setBackgroundColor(bgColor)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
        )
        super.onCreate(savedInstanceState)

        pendingSsoCodeVerifier = savedInstanceState?.getString(STATE_PENDING_SSO_VERIFIER)
        pendingSsoStartedAtMs = savedInstanceState?.getLong(STATE_PENDING_SSO_STARTED_AT_MS, 0L) ?: 0L

        app = application as AudiobookApplication
        applySystemBarTheme(
            VisualThemes.resolve(
                app.serverConfigStore.visualThemeId,
                app.serverConfigStore.customVisualThemeJson,
                app.serverConfigStore.visualThemeStyleJson,
            )
        )
        savedServerUrl = app.serverConfigStore.serverUrl
        showServerSetup = savedServerUrl.isNullOrBlank()
        if (shouldStartInOfflineLibrary(showServerSetup, savedServerUrl, hasActiveNetwork())) {
            showOfflineLibrary = true
            webContentReady = true
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED
            ) {
                notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }

        jsBridge = AudiobookJsBridge(
            scope = lifecycleScope,
            webViewProvider = { webView },
            authDeps = BridgeAuthDeps(
                authTokenStoreProvider = { app.authTokenStore },
                apiClientProvider = { app.apiClient },
                onStartSsoLogin = { slug ->
                    launchSsoCustomTab(slug)
                },
                onAuthTokensSaved = {
                    returnToServerIdOnBack = null
                },
                onBeforeCrossUserTokenSave = { serverId ->
                    wipeOfflineStorageForUserSwitchSync(serverId, savedServerUrl)
                },
                onCrossUserSignIn = { serverId ->
                    resetLiveUiForUserSwitch(serverId)
                },
                onAuthCleared = {
                    handleExplicitLogout()
                },
                currentPageUrlProvider = { lastWebUrl },
                expectedServerUrlProvider = { savedServerUrl ?: app.serverConfigStore.serverUrl },
            ),
            playbackDeps = BridgePlaybackDeps(
                controllerProvider = { mediaController },
                downloadManagerProvider = { app.downloadManager },
                downloadStoreProvider = { app.downloadStore },
                offlineSyncStoreProvider = { app.offlineSyncStore },
                onRequestStateSync = {
                    jsBridge.pushState(AudiobookMediaService.sharedStateFlow.value)
                    jsBridge.pushDownloads(app.downloadManager.getSnapshot())
                },
                onPreferencesUpdated = {
                    mainHandler.post {
                        val fresh = readCurrentPlayerPreferences()
                        nativeChromeState.playerPreferences = fresh
                        overlayComposeState?.playerPreferences = fresh
                    }
                },
            ),
            serverDeps = BridgeServerDeps(
                activeServerIdProvider = {
                    app.serverConfigStore.activeServerId ?: ServerConfigStore.DEFAULT_SERVER_ID
                },
                currentServerAccountsProvider = { buildCurrentServerAccounts() },
                serverConfigStoreProvider = { app.serverConfigStore },
                onOpenServerSettings = {
                    openServerSetupScreen()
                },
                onSwitchServerProfile = { profileId ->
                    app.serverConfigStore.savedServers.firstOrNull { it.id == profileId }?.let { target ->
                        switchToServer(target)
                    }
                },
                onAddAccountForCurrentServer = {
                    app.serverConfigStore.activeServer?.let { current ->
                        addAccountOnServer(current)
                    }
                },
                onRemoveServerProfile = { profileId ->
                    removeSavedServer(profileId)
                },
                onDownloadAndInstallApk = {
                    apkUpdateController.downloadAndInstallApk(app.apiClient)
                },
            ),
            chromeDeps = BridgeChromeDeps(
                onSyncNavState = { rawJson ->
                    val parsed = runCatching { navJson.decodeFromString<NativeNavStateDto>(rawJson) }.getOrNull()
                    if (parsed != null) {
                        nativeChromeState.navState = parsed
                        nativeChromeState.isOnline = hasActiveNetwork()
                        if (!parsed.visible) {
                            nativeChromeState.moreSheetOpen = false
                            nativeChromeState.playerExpanded = false
                            nativeChromeState.playerSheetMotion.requestSnapTo(false)
                        }
                        syncOnlineOverlayVisibility()
                    }
                },
                onSetVisualTheme = { themeId ->
                    val normalized = themeId.trim().lowercase()
                    val resolved = VisualThemes.resolve(
                        normalized,
                        app.serverConfigStore.customVisualThemeJson,
                        app.serverConfigStore.visualThemeStyleJson,
                    )
                    app.serverConfigStore.visualThemeId = if (normalized == "custom") "custom" else resolved.id
                    applySystemBarTheme(resolved)
                },
                onSetCustomVisualTheme = { customThemeJson ->
                    app.serverConfigStore.customVisualThemeJson = customThemeJson
                    if (app.serverConfigStore.visualThemeId == "custom") {
                        applySystemBarTheme(
                            VisualThemes.resolve(
                                "custom",
                                customThemeJson,
                                app.serverConfigStore.visualThemeStyleJson,
                            )
                        )
                    }
                },
                onSetVisualThemeStyle = { themeStyleJson ->
                    app.serverConfigStore.visualThemeStyleJson = themeStyleJson
                    applySystemBarTheme(
                        VisualThemes.resolve(
                            app.serverConfigStore.visualThemeId,
                            app.serverConfigStore.customVisualThemeJson,
                            themeStyleJson,
                        )
                    )
                },
                onOpenNativePlayer = {
                    if (playerSnapshot.bookId != null) {
                        expandOnlinePlayer()
                    }
                },
                onOpenImageExternally = { url, title ->
                    openImageExternally(url, title)
                },
                onConsumePendingExpandPlayer = {
                    synchronized(expandLock) {
                        if (!pendingExpandPlayer) {
                            null
                        } else {
                            pendingExpandPlayer = false
                            val bookId = pendingExpandBookId
                            pendingExpandBookId = null
                            PendingExpandPlayerRequest(bookId = bookId)
                        }
                    }
                },
                onConsumePendingReloadDiagnostic = {
                    consumePendingReloadDiagnostic()
                },
                insetsJsonProvider = {
                    val isIme = imeVisible
                    formatNativeInsetsJson(
                        topPx = insetTopPx,
                        bottomPx = if (isIme) 0 else insetBottomPx,
                        bottomChromeCssPx = if (isIme) 0 else bottomChromeHeightCssPx,
                    )
                },
            ),
        )
        nativeChromeState.playerPreferences = readCurrentPlayerPreferences()

        if (!downloadCompleteReceiverRegistered) {
            ContextCompat.registerReceiver(
                this,
                downloadCompleteReceiver,
                IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE),
                ContextCompat.RECEIVER_EXPORTED,
            )
            downloadCompleteReceiverRegistered = true
        }

        val shouldHandleLaunchIntent = savedInstanceState == null
        if (savedInstanceState != null) {
            recordPendingReloadDiagnostic(
                cause = "Activity recreated by OS",
                detail = "Process death or configuration change",
            )
            pendingWebViewState = savedInstanceState.getBundle(STATE_WEBVIEW_BUNDLE)
            pendingRestoreUrl = savedInstanceState.getString(STATE_LAST_WEB_URL)
            offlinePlayerExpanded = savedInstanceState.getBoolean(STATE_OFFLINE_PLAYER_EXPANDED, false)
            nativeChromeState.playerExpanded = savedInstanceState.getBoolean(STATE_PLAYER_EXPANDED, false)
            if (nativeChromeState.playerExpanded) {
                nativeChromeState.playerSheetMotion.requestSnapTo(true)
            }
            apkUpdateController.restorePendingInstall(
                path = savedInstanceState.getString(STATE_PENDING_INSTALL_APK_PATH),
                uri = savedInstanceState.getString(STATE_PENDING_INSTALL_APK_URI),
            )
        }

        webViewHost = FrameLayout(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
        }
        bottomChromeComposeView = createBottomChromeComposeView()
        loadingScrimView = View(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
            setBackgroundColor(currentThemeBackgroundColor())
        }
        val overlayImage = ImageView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
            scaleType = ImageView.ScaleType.MATRIX
            isClickable = false
            isFocusable = false
            visibility = View.GONE
        }
        snapshotOverlayView = overlayImage

        val webAreaContainer = FrameLayout(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
            addView(webViewHost)
            addView(loadingScrimView)
        }
        val mainColumn = object : FrameLayout(this) {
            override fun dispatchTouchEvent(ev: MotionEvent?): Boolean {
                if (ev?.actionMasked == MotionEvent.ACTION_DOWN && shownResumeBitmap != null) {
                    ++visualStateRequestId
                    clearResumeSnapshot()
                }
                return super.dispatchTouchEvent(ev)
            }
        }.apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
            addView(webAreaContainer)
            addView(bottomChromeComposeView)
            addView(overlayImage)
        }
        onlineOverlayComposeView = createOnlineOverlayComposeView()
        rootLayout = FrameLayout(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
            setBackgroundColor(currentThemeBackgroundColor())
            addView(mainColumn)
            addView(onlineOverlayComposeView)
        }
        setContentView(rootLayout)
        startDownloadStateCollectionIfNeeded()
        syncUiState()
        val isSsoCallbackLaunch = intent?.data?.let { d ->
            d.scheme == "audiobookserver" && d.host == "auth" && d.path?.startsWith("/sso-callback") == true
        } == true
        if (shouldHandleLaunchIntent || isSsoCallbackLaunch) {
            handleLaunchIntent(intent)
        }

        ViewCompat.setOnApplyWindowInsetsListener(window.decorView) { _, insets ->
            val (topPx, bottomPx) = readSystemBarInsets(insets)
            val nextImeVisible = insets.isVisible(WindowInsetsCompat.Type.ime())
            val nextImeBottomPx = if (nextImeVisible) {
                insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
            } else {
                0
            }
            val imeChanged = nextImeVisible != imeVisible || nextImeBottomPx != imeBottomPx
            val imeExpanded = nextImeVisible && (!imeVisible || nextImeBottomPx > imeBottomPx)
            if (imeChanged) {
                imeVisible = nextImeVisible
                imeBottomPx = nextImeBottomPx
                if (shownResumeBitmap != null || capturedResumeBitmap != null || snapshotCaptureInFlight) {
                    ++pendingSnapshotToken
                    clearResumeSnapshot()
                }
                if (imeVisible) {
                    wasImeVisibleOnPause = false
                    cancelDeferredInsetSync()
                }
                mainColumn.setPadding(0, 0, 0, imeBottomPx)
                bottomChromeComposeView.visibility = if (imeVisible) View.GONE else View.VISIBLE
                bottomChromeHeightCssPx = computeNativeBottomChromeCssPx(
                    heightPx = bottomChromeComposeView.height,
                    density = resources.displayMetrics.density,
                    visible = bottomChromeComposeView.visibility == View.VISIBLE,
                    imeVisible = imeVisible,
                )
                if (imeExpanded) {
                    scrollFocusedWebInputIntoView()
                }
            }
            if (topPx != insetTopPx || bottomPx != insetBottomPx || imeChanged || !hasAppliedInsets) {
                insetTopPx = topPx
                insetBottomPx = bottomPx
                injectInsetsIntoWebView()
            }
            insets
        }

        val onBackCallback = object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (nativeChromeState.moreSheetOpen) {
                    nativeChromeState.moreSheetOpen = false
                    syncOnlineOverlayVisibility()
                    return
                }
                if (nativeChromeState.playerExpanded) {
                    collapseOnlinePlayer()
                    return
                }
                if (showOfflineLibrary && offlinePlayerExpanded) {
                    offlinePlayerExpanded = false
                    syncUiState()
                    return
                }
                when (
                    resolveInitialBackAction(
                        showServerSetup = showServerSetup,
                        hasSavedServerUrl = !savedServerUrl.isNullOrBlank(),
                        showOfflineLibrary = showOfflineLibrary,
                        hasWebView = webView != null,
                    )
                ) {
                    NativeBackAction.DISMISS_SERVER_SETUP -> {
                        showServerSetup = false
                        syncUiState()
                    }

                    NativeBackAction.EXIT_APP -> {
                        performDefaultBackPress(this)
                    }

                    NativeBackAction.DELEGATE_TO_WEB_HISTORY -> {
                        if (pendingWebBackCheck) return
                        val wv = webView ?: return
                        pendingWebBackCheck = true
                        val callback = this
                        wv.evaluateJavascript(WEB_HISTORY_BACK_SCRIPT) { result ->
                            pendingWebBackCheck = false
                            if (isFinishing || isDestroyed) return@evaluateJavascript
                            if (parseJsBackHandledResult(result)) return@evaluateJavascript
                            if (!showServerSetup && !showOfflineLibrary && wv.canGoBack()) {
                                wv.goBack()
                            } else {
                                val returnId = returnToServerIdOnBack
                                val activeId = app.serverConfigStore.activeServerId
                                val activeHasTokens = activeId != null &&
                                    app.authTokenStore.hasTokensForServer(activeId)
                                val target = if (
                                    shouldReturnToPreviousAccountOnBack(
                                        returnToServerId = returnId,
                                        activeServerId = activeId,
                                        activeHasTokens = activeHasTokens,
                                    )
                                ) {
                                    app.serverConfigStore.savedServers.firstOrNull { it.id == returnId }
                                } else {
                                    null
                                }
                                if (target != null) {
                                    returnToServerIdOnBack = null
                                    switchToServer(target)
                                } else {
                                    performDefaultBackPress(callback)
                                }
                            }
                        }
                    }
                }
            }
        }
        backPressedCallback = onBackCallback
        onBackPressedDispatcher.addCallback(this, onBackCallback)

        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                AudiobookMediaService.sharedStateFlow.collectLatest { snapshot ->
                    val preserveTransient = shouldPreserveTransientPlayerState(
                        incomingBookId = snapshot.bookId,
                        miniPlayerOpen = app.serverConfigStore.miniPlayerOpen,
                        currentBookId = nativeChromeState.playerSnapshot.bookId,
                    )
                    if (!preserveTransient) {
                        playerSnapshot = snapshot
                        overlayComposeState?.playerSnapshot = snapshot
                        nativeChromeState.playerSnapshot = snapshot
                    }
                    if (
                        shouldCollapseExpandedPlayer(
                            bookId = snapshot.bookId,
                            miniPlayerOpen = app.serverConfigStore.miniPlayerOpen,
                            playerExpanded = nativeChromeState.playerExpanded,
                        )
                    ) {
                        nativeChromeState.playerExpanded = false
                        nativeChromeState.playerSheetMotion.requestSnapTo(false)
                    }
                    val effectiveSnapshot = if (preserveTransient) nativeChromeState.playerSnapshot else snapshot
                    if (
                        pendingNativeExpandPlayer &&
                        effectiveSnapshot.bookId != null &&
                        !showOfflineLibrary &&
                        !showServerSetup
                    ) {
                        pendingNativeExpandPlayer = false
                        expandOnlinePlayer()
                    }
                    syncOnlineOverlayVisibility()
                    if (isWebViewVisible()) {
                        pendingWebViewStatePush = null
                        val nowElapsedMs = SystemClock.elapsedRealtime()
                        if (
                            shouldPushPlayerStateToWebView(
                                prev = lastWebViewPushedSnapshot,
                                next = effectiveSnapshot,
                                elapsedMs = nowElapsedMs - lastWebViewStatePushElapsedMs,
                            )
                        ) {
                            lastWebViewPushedSnapshot = effectiveSnapshot
                            lastWebViewStatePushElapsedMs = nowElapsedMs
                            jsBridge.pushState(effectiveSnapshot)
                        } else {
                            pendingWebViewStatePush = effectiveSnapshot
                        }
                    } else {
                        pendingWebViewStatePush = effectiveSnapshot
                    }
                }
            }
        }
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                AudiobookMediaService.sharedActiveBookFlow.collectLatest { book ->
                    val preserveTransient = shouldPreserveTransientPlayerState(
                        incomingBookId = book?.id,
                        miniPlayerOpen = app.serverConfigStore.miniPlayerOpen,
                        currentBookId = nativeChromeState.activeBook?.id ?: activeCoverLoadedBookId,
                    )
                    if (!preserveTransient) {
                        nativeChromeState.activeBook = book
                        nativeChromeState.bookmarks = book?.bookmarks.orEmpty()
                        nativeChromeState.bookmarksBookId = book?.id
                        nativeChromeState.bookmarksError = null
                        nativeChromeState.playbackHistory = if (book != null) {
                            app.playbackHistoryStore.read(book.id)
                        } else {
                            emptyList()
                        }
                        loadActiveCoverBitmap(book)
                        if (book != null && nativeChromeState.isOnline) {
                            refreshNativeBookmarks(book.id)
                            refreshNativePlaybackHistory(book.id)
                        }
                    }
                }
            }
        }
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                AudiobookMediaService.playerClearedEvents.collect {
                    if (AudiobookMediaService.sharedStateFlow.value.bookId == null && !app.serverConfigStore.miniPlayerOpen) {
                        val empty = NativePlayerStateSnapshot()
                        playerSnapshot = empty
                        overlayComposeState?.playerSnapshot = empty
                        nativeChromeState.playerSnapshot = empty
                        nativeChromeState.activeBook = null
                        nativeChromeState.bookmarks = emptyList()
                        nativeChromeState.bookmarksBookId = null
                        nativeChromeState.bookmarksError = null
                        nativeChromeState.playbackHistory = emptyList()
                        loadActiveCoverBitmap(null)
                        nativeChromeState.playerExpanded = false
                        nativeChromeState.playerSheetMotion.requestSnapTo(false)
                        syncOnlineOverlayVisibility()
                        jsBridge.pushState(empty)
                    }
                }
            }
        }
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                AudiobookMediaService.remotePositionSyncedEvents.collect { message ->
                    Toast.makeText(this@MainActivity, message, Toast.LENGTH_SHORT).show()
                }
            }
        }
    }

    internal fun startDownloadStateCollectionIfNeeded() {
        if (hasStartedDownloadCollection) return
        hasStartedDownloadCollection = true
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                app.downloadManager.stateFlow.collectLatest { snapshot ->
                    downloadsSnapshot = snapshot
                    overlayComposeState?.downloadsSnapshot = snapshot
                    jsBridge.pushDownloads(snapshot)
                }
            }
        }
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                app.downloadManager.progressFlow.collect { update ->
                    jsBridge.pushDownloadProgress(update) {
                        jsBridge.pushDownloads(app.downloadManager.getSnapshot())
                    }
                }
            }
        }
    }

    internal fun readCurrentPlayerPreferences(): PlayerPreferencesDto =
        app.serverConfigStore.readPlayerPreferencesDto()

    internal fun updateOfflinePlayerPreferences(prefs: PlayerPreferencesDto) {
        // Persist SharedPreferences synchronously so settings survive immediate app close,
        // then record the offline sync queue file off the main thread.
        app.serverConfigStore.writeSyncedPlayerPreferences(prefs)
        val persisted = readCurrentPlayerPreferences()
        mediaController?.sendCustomCommand(
            SessionCommand(AudiobookMediaService.CMD_UPDATE_PREFS, Bundle.EMPTY),
            Bundle.EMPTY,
        )
        nativeChromeState.playerPreferences = persisted
        overlayComposeState?.playerPreferences = persisted
        schedulePreferencesFlush(pendingPrefs = persisted)
    }

    internal fun schedulePreferencesFlush(
        immediate: Boolean = false,
        pendingPrefs: PlayerPreferencesDto? = null,
    ) {
        preferencesFlushJob?.cancel()
        if (pendingPrefs == null && !hasActiveNetwork()) {
            preferencesFlushJob = null
            return
        }
        preferencesFlushJob = lifecycleScope.launch(Dispatchers.IO) {
            if (pendingPrefs != null) {
                suspendRunCatching { app.offlineSyncStore.recordPreferences(pendingPrefs) }
            }
            if (!hasActiveNetwork()) return@launch
            if (!immediate) {
                delay(350L)
            }
            suspendRunCatching { app.offlineSyncStore.flushAll(app.apiClient, app.downloadStore) }
        }
    }

    internal fun ensureWebViewAttached(serverUrl: String, forceRecreate: Boolean = false) {
        val current = webView
        val shouldRecreate = forceRecreate || forceRecreateWebView || current == null
        if (shouldRecreate) {
            forceRecreateWebView = false
            pendingWebBackCheck = false
            pendingWebForwardCheck = false
            webViewHost.removeAllViews()
            if (current != null) {
                current.destroy()
            }
            val created = createConfiguredWebView(this, serverUrl, reloadTrigger)
            webViewHost.addView(created)
            return
        }
        if (current.parent !== webViewHost) {
            (current.parent as? ViewGroup)?.removeView(current)
            webViewHost.addView(current)
        }
        if (shouldReloadWebView(webViewLoadTracker, serverUrl, reloadTrigger, webErrorMessage)) {
            webViewLoadTracker.loadedServerUrl = serverUrl
            webViewLoadTracker.loadedReloadKey = reloadTrigger
            val targetUrl = pendingRestoreUrl?.takeIf { it.isNotBlank() } ?: serverUrl
            pendingRestoreUrl = null
            current.loadUrl(targetUrl)
        }
    }

    internal suspend fun prepareForServerSwitch() {
        connectionController.cancelReconnectProbe()
        cancelShellRevalidateJob()
        val controller = mediaController
        if (controller != null) {
            runCatching {
                withTimeoutOrNull(1500L) {
                    controller.sendCustomCommand(
                        SessionCommand(AudiobookMediaService.CMD_CLOSE_PLAYER, Bundle.EMPTY),
                        Bundle().apply { putBoolean(AudiobookMediaService.ARG_PRESERVE_MINI_PLAYER_STATE, true) },
                    ).await()
                }
            }
        }
        app.downloadManager.cancelAllActiveDownloads()
    }

    internal fun syncUiState() {
        val showOverlay = needsComposeOverlay()
        val showLoadingScrim = !showOverlay && !webContentReady
        loadingScrimView.visibility = if (showLoadingScrim) View.VISIBLE else View.GONE
        if (showLoadingScrim) {
            connectionController.scheduleWebLoadTimeoutIfNeeded()
        } else {
            connectionController.cancelWebLoadTimeout()
        }
        if (showOverlay) {
            val composeView = ensureOverlayComposeView()
            overlayComposeState?.let { syncOverlayComposeState(it) }
            composeView.visibility = View.VISIBLE
        } else {
            overlayComposeView?.visibility = View.GONE
            val url = savedServerUrl
            if (!url.isNullOrBlank()) {
                ensureWebViewAttached(url)
            }
        }
        flushPendingWebViewStateIfVisible()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleLaunchIntent(intent)
    }

    internal fun hasActiveNetwork(): Boolean = connectionController.hasActiveNetwork()

    internal fun clearDeferredStartup() {
        deferredStartupRunnable?.let { mainHandler.removeCallbacks(it) }
        deferredStartupRunnable = null
    }

    internal fun startMediaControllerAndSync() {
        if (hasStartedSessionWork || isActivityStopped || isFinishing || isDestroyed) return
        hasStartedSessionWork = true
        clearDeferredStartup()
        if (controllerFuture == null) {
            val token = SessionToken(this, ComponentName(this, AudiobookMediaService::class.java))
            val future = MediaController.Builder(this, token).buildAsync()
            controllerFuture = future
            future.addListener(
                {
                    runCatching { mediaController = future.get() }
                    jsBridge.pushState(AudiobookMediaService.sharedStateFlow.value)
                    if (AudiobookMediaService.sharedStateFlow.value.bookId == null && app.serverConfigStore.miniPlayerOpen) {
                        mediaController?.sendCustomCommand(
                            SessionCommand(AudiobookMediaService.CMD_RESTORE_MINI_PLAYER, Bundle.EMPTY),
                            Bundle.EMPTY,
                        )
                    }
                    mediaController?.sendCustomCommand(
                        SessionCommand(AudiobookMediaService.CMD_SYNC_REMOTE_PROGRESS, Bundle.EMPTY),
                        Bundle.EMPTY,
                    )
                },
                MoreExecutors.directExecutor(),
            )
        }
        lifecycleScope.launch(Dispatchers.IO) {
            app.downloadManager.refreshSnapshot()
            val hadPendingSync = app.offlineSyncStore.refreshPendingCount() > 0
            if (hadPendingSync) {
                app.offlineSyncStore.flushAll(
                    apiClient = app.apiClient,
                    downloadStore = app.downloadStore,
                    onBookmarksSynced = { syncedBookId, freshBookmarks ->
                        mainHandler.post {
                            if (nativeChromeState.activeBook?.id == syncedBookId || playerSnapshot.bookId == syncedBookId) {
                                nativeChromeState.bookmarks = freshBookmarks
                            }
                        }
                    },
                )
                app.downloadManager.refreshSnapshot()
            }
        }
    }

    internal fun isViewingLocalOfflineReader(): Boolean {
        val url = lastWebUrl ?: return false
        val path = runCatching { Uri.parse(url).path }.getOrNull() ?: return false
        val m = Regex("^/books/([^/]+)/read(?:/([^/]+))?/?$").matchEntire(path) ?: return false
        val bookId = Uri.decode(m.groupValues[1])
        val ebookId = m.groupValues[2].takeIf { it.isNotBlank() }?.let { Uri.decode(it) }
        return runCatching {
            app.downloadStore.getLocalEbookFile(bookId, ebookId)?.exists() == true
        }.getOrDefault(false)
    }

    override fun onStart() {
        super.onStart()
        isActivityStopped = false
        hasStartedSessionWork = false
        clearDeferredStartup()
        connectionController.registerNetworkCallback()
        if (
            !showOfflineLibrary &&
            !isViewingLocalOfflineReader() &&
            shouldStartInOfflineLibrary(showServerSetup, savedServerUrl, hasActiveNetwork())
        ) {
            clearResumeSnapshot()
            showOfflineLibrary = true
            webContentReady = true
            syncUiState()
        } else if (
            shouldSyncWebViewOnStart(
                forceRecreateWebView = forceRecreateWebView,
                needsComposeOverlay = needsComposeOverlay(),
                savedServerUrl = savedServerUrl,
                hasWebView = webView != null,
            )
        ) {
            syncUiState()
        }
        val startImmediately = webContentReady ||
            showOfflineLibrary ||
            showServerSetup ||
            synchronized(expandLock) { pendingExpandPlayer }
        if (startImmediately) {
            startMediaControllerAndSync()
        } else {
            val runnable = Runnable { startMediaControllerAndSync() }
            deferredStartupRunnable = runnable
            mainHandler.postDelayed(runnable, 1500L)
        }
    }

    override fun onResume() {
        super.onResume()
        isActivityPaused = false
        cancelDeferredInsetSync()
        if (wasImeVisibleOnPause && !imeVisible) {
            val runnable = Runnable {
                deferredInsetSyncRunnable = null
                wasImeVisibleOnPause = false
                injectInsetsIntoWebView()
            }
            deferredInsetSyncRunnable = runnable
            mainHandler.postDelayed(runnable, 150L)
        } else {
            wasImeVisibleOnPause = false
        }
        WidgetUpdater.requestUpdate(this)
        pendingWebBackCheck = false
        pendingWebForwardCheck = false
        backPressedCallback?.isEnabled = true
        apkUpdateController.onResume()
        ++pendingSnapshotToken
        snapshotCaptureInFlight = false
        val returningFromStop = wasStoppedBeforeResume
        wasStoppedBeforeResume = false
        val snapshot = shownResumeBitmap
        if (snapshot == null) {
            capturedResumeBitmap = null
            if (returningFromStop && webContentReady && !showOfflineLibrary && !showServerSetup && webErrorMessage == null) {
                pushLiveReloadDiagnostic(
                    cause = "No resume snapshot captured",
                    detail = "Returned from background without snapshot — possible surface blink, no reload",
                )
            }
            return
        }
        val wv = webView
        if (wv == null || !wv.isAttachedToWindow || wv.width != snapshot.width || wv.height != snapshot.height) {
            clearResumeSnapshot()
            return
        }
        if (webContentReady) {
            val reqId = ++visualStateRequestId
            scheduleResumeSnapshotDismissal(1000L) {
                pushLiveReloadDiagnostic(
                    cause = "Resume snapshot timed out (1000ms)",
                    detail = "WebView surface redraw took >1000ms — no page reload",
                )
            }
            wv.invalidate()
            wv.postVisualStateCallback(
                reqId,
                object : WebView.VisualStateCallback() {
                    override fun onComplete(requestId: Long) {
                        if (requestId != visualStateRequestId) return
                        cancelResumeSnapshotDismissal()
                        wv.postOnAnimation {
                            if (requestId != visualStateRequestId) return@postOnAnimation
                            wv.postOnAnimation {
                                if (requestId == visualStateRequestId) {
                                    clearResumeSnapshot()
                                }
                            }
                        }
                    }
                },
            )
        } else {
            scheduleResumeSnapshotDismissal(1500L)
        }
    }

    override fun onPause() {
        isActivityPaused = true
        wasImeVisibleOnPause = imeVisible
        cancelDeferredInsetSync()
        if (app.offlineSyncStore.hasPendingPreferencesCached()) {
            schedulePreferencesFlush(immediate = true)
        }
        captureResumeSnapshot()
        super.onPause()
    }

    override fun onStop() {
        isActivityStopped = true
        wasStoppedBeforeResume = true
        clearDeferredStartup()
        hasStartedSessionWork = false
        connectionController.onStop()
        val captured = capturedResumeBitmap
        if (captured != null && shownResumeBitmap == null) {
            showResumeSnapshotOverlay(captured)
        }
        controllerFuture?.let { MediaController.releaseFuture(it) }
        controllerFuture = null
        mediaController = null
        super.onStop()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView?.let { wv ->
            val webBundle = Bundle()
            wv.saveState(webBundle)
            outState.putBundle(STATE_WEBVIEW_BUNDLE, webBundle)
        }
        (webView?.url ?: lastWebUrl)?.let { currentUrl ->
            outState.putString(STATE_LAST_WEB_URL, currentUrl)
        }
        apkUpdateController.pendingInstallApkPath?.let { outState.putString(STATE_PENDING_INSTALL_APK_PATH, it) }
        apkUpdateController.pendingInstallApkUri?.let { outState.putString(STATE_PENDING_INSTALL_APK_URI, it) }
        outState.putBoolean(STATE_OFFLINE_PLAYER_EXPANDED, offlinePlayerExpanded)
        outState.putBoolean(STATE_PLAYER_EXPANDED, nativeChromeState.playerExpanded)
        pendingSsoCodeVerifier?.let { outState.putString(STATE_PENDING_SSO_VERIFIER, it) }
        if (pendingSsoStartedAtMs > 0L) {
            outState.putLong(STATE_PENDING_SSO_STARTED_AT_MS, pendingSsoStartedAtMs)
        }
    }

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (
            level == ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL ||
            level >= ComponentCallbacks2.TRIM_MEMORY_MODERATE
        ) {
            clearResumeSnapshot()
        }
        OfflineCoverCache.trimMemory(level)
    }

    override fun onDestroy() {
        pendingWebBackCheck = false
        pendingWebForwardCheck = false
        clearDeferredStartup()
        cancelDeferredInsetSync()
        hasStartedSessionWork = false
        cancelShellRevalidateJob()
        if (downloadCompleteReceiverRegistered) {
            runCatching { unregisterReceiver(downloadCompleteReceiver) }
            downloadCompleteReceiverRegistered = false
        }
        apkDownloadTracker.clear()
        clearResumeSnapshot()
        snapshotOverlayView = null
        overlayComposeView = null
        overlayComposeState = null
        cancelPendingFileChooser()
        webViewHost.removeAllViews()
        webView?.destroy()
        webView = null
        super.onDestroy()
    }

    internal fun handleWebForwardNavigation(): Boolean {
        if (
            !canDelegateWebForward(
                showServerSetup = showServerSetup,
                showOfflineLibrary = showOfflineLibrary,
                hasWebView = webView != null,
            )
        ) {
            return false
        }
        if (pendingWebForwardCheck) return true
        val wv = webView ?: return false
        pendingWebForwardCheck = true
        wv.evaluateJavascript(WEB_HISTORY_FORWARD_SCRIPT) { result ->
            pendingWebForwardCheck = false
            if (isFinishing || isDestroyed) return@evaluateJavascript
            if (parseJsBackHandledResult(result)) return@evaluateJavascript
            if (!showServerSetup && !showOfflineLibrary && wv.canGoForward()) {
                wv.goForward()
            }
        }
        return true
    }

    internal fun performDefaultBackPress(callback: OnBackPressedCallback) {
        callback.isEnabled = false
        try {
            onBackPressedDispatcher.onBackPressed()
        } finally {
            callback.isEnabled = true
        }
    }

    @SuppressLint("RestrictedApi")
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (isBackNavigationKeyEvent(event.keyCode, event.isAltPressed)) {
            if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
                onBackPressedDispatcher.onBackPressed()
            }
            return true
        }
        if (
            isForwardNavigationKeyEvent(event.keyCode, event.isAltPressed) &&
            canDelegateWebForward(
                showServerSetup = showServerSetup,
                showOfflineLibrary = showOfflineLibrary,
                hasWebView = webView != null,
            )
        ) {
            if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
                handleWebForwardNavigation()
            }
            return true
        }
        if (AudiobookMediaService.isHandledMediaKeyCode(event.keyCode)) {
            val controller = mediaController
            if (controller != null) {
                controller.sendCustomCommand(
                    SessionCommand(AudiobookMediaService.CMD_MEDIA_KEY, Bundle.EMPTY),
                    Bundle().apply { putParcelable(AudiobookMediaService.ARG_KEY_EVENT, event) },
                )
                return true
            }
        }
        return super.dispatchKeyEvent(event)
    }

    override fun dispatchGenericMotionEvent(ev: MotionEvent): Boolean {
        if (ev.actionMasked == MotionEvent.ACTION_BUTTON_PRESS) {
            if (ev.actionButton == MotionEvent.BUTTON_BACK) {
                onBackPressedDispatcher.onBackPressed()
                return true
            }
            if (
                ev.actionButton == MotionEvent.BUTTON_FORWARD &&
                handleWebForwardNavigation()
            ) {
                return true
            }
        }
        return super.dispatchGenericMotionEvent(ev)
    }

    internal val apkUpdateController: ApkUpdateController by lazy {
        ApkUpdateController(this, unknownSourcesPermissionLauncher)
    }

    internal fun handleApkDownloadComplete(downloadId: Long, tracked: TrackedApkDownload): Boolean =
        apkUpdateController.handleApkDownloadComplete(downloadId, tracked.localFile, tracked.filename)

    internal fun openExternalUrl(uri: Uri): Boolean =
        ExternalContentHelper.openExternalUrl(
            activity = this,
            webView = webView,
            uri = uri,
            captureResumeSnapshot = { show, onDone -> captureResumeSnapshot(show, onDone) },
            clearResumeSnapshot = ::clearResumeSnapshot,
        )

    internal fun openImageExternally(rawUrl: String, title: String?) =
        ExternalContentHelper.openImageExternally(
            activity = this,
            app = app,
            webView = webView,
            webCoverCache = webCoverCache,
            rawUrl = rawUrl,
            title = title,
            hasActiveNetwork = ::hasActiveNetwork,
            captureResumeSnapshot = { show, onDone -> captureResumeSnapshot(show, onDone) },
            clearResumeSnapshot = ::clearResumeSnapshot,
        )

    companion object {
        internal const val APP_BACKGROUND_COLOR = 0xFF0C0A09.toInt()
        internal const val INITIAL_WEB_LOAD_TIMEOUT_MS = 6_000L
        internal const val STATE_WEBVIEW_BUNDLE = "webview_state_bundle"
        internal const val STATE_LAST_WEB_URL = "last_web_url"
        internal const val STATE_PENDING_INSTALL_APK_PATH = "pending_install_apk_path"
        internal const val STATE_PENDING_INSTALL_APK_URI = "pending_install_apk_uri"
        internal const val STATE_OFFLINE_PLAYER_EXPANDED = "offline_player_expanded"
        internal const val STATE_PLAYER_EXPANDED = "player_expanded"
        internal const val STATE_PENDING_SSO_VERIFIER = "pending_sso_verifier"
        internal const val STATE_PENDING_SSO_STARTED_AT_MS = "pending_sso_started_at_ms"
        const val ACTION_OPEN_EXPANDED_PLAYER = "com.audiobookserver.app.action.OPEN_EXPANDED_PLAYER"
        const val EXTRA_EXPAND_PLAYER = "com.audiobookserver.app.extra.EXPAND_PLAYER"
        const val EXTRA_BOOK_ID = "com.audiobookserver.app.extra.BOOK_ID"

        fun createOpenExpandedPlayerIntent(context: Context, bookId: String?): Intent {
            return Intent(context, MainActivity::class.java).apply {
                action = ACTION_OPEN_EXPANDED_PLAYER
                putExtra(EXTRA_EXPAND_PLAYER, true)
                if (!bookId.isNullOrBlank()) {
                    putExtra(EXTRA_BOOK_ID, bookId)
                }
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_CLEAR_TOP or
                    Intent.FLAG_ACTIVITY_SINGLE_TOP
            }
        }
    }
}

internal fun shouldCollapseExpandedPlayer(
    bookId: String?,
    miniPlayerOpen: Boolean,
    playerExpanded: Boolean,
): Boolean = playerExpanded && bookId == null && !miniPlayerOpen

internal fun shouldShowOnlineOverlay(
    needsComposeOverlay: Boolean,
    playerExpanded: Boolean,
    hasActiveBook: Boolean,
    moreSheetOpen: Boolean,
    playerSheetVisible: Boolean = playerExpanded,
): Boolean = !needsComposeOverlay && (((playerExpanded || playerSheetVisible) && hasActiveBook) || moreSheetOpen)

internal fun shouldPreserveTransientPlayerState(
    incomingBookId: String?,
    miniPlayerOpen: Boolean,
    currentBookId: String?,
): Boolean = incomingBookId == null && miniPlayerOpen && currentBookId != null

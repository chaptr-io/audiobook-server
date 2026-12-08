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

class MainActivity : ComponentActivity() {

    private lateinit var app: AudiobookApplication
    private var controllerFuture: ListenableFuture<MediaController>? = null
    private var mediaController: MediaController? = null
    private var webView: WebView? = null
    private lateinit var jsBridge: AudiobookJsBridge

    private var savedServerUrl: String? = null
    private var showServerSetup = false
    private var webErrorMessage: String? = null
    private var webContentReady = false
    private var showOfflineLibrary = false
    private var offlinePlayerExpanded = false
    private var isReconnectingToServer = false
    private var backgroundReconnectInFlight = false
    private var offlineReconnectError: String? = null
    private var reloadTrigger = 0
    private var downloadsSnapshot = DownloadsSnapshotDto()
    private var playerSnapshot = NativePlayerStateSnapshot()
    private var activityNetworkCallback: ConnectivityManager.NetworkCallback? = null
    private var reconnectProbeJob: Job? = null

    private val mainHandler = Handler(Looper.getMainLooper())
    private lateinit var rootLayout: FrameLayout
    private lateinit var webViewHost: FrameLayout
    private lateinit var bottomChromeComposeView: ComposeView
    private lateinit var onlineOverlayComposeView: ComposeView
    private lateinit var loadingScrimView: View
    private var overlayComposeView: ComposeView? = null
    private var overlayComposeState: OverlayComposeState? = null
    private val nativeChromeState = NativeChromeState()
    private val navJson = kotlinx.serialization.json.Json { ignoreUnknownKeys = true }
    private var activeCoverLoadJob: Job? = null
    private var activeCoverLoadedBookId: String? = null
    private var snapshotOverlayView: ImageView? = null
    private var capturedResumeBitmap: Bitmap? = null
    private var shownResumeBitmap: Bitmap? = null
    private var isActivityStopped = false
    private var wasStoppedBeforeResume = false
    private val reloadDiagnosticLock = Any()
    private var pendingReloadDiagnostic: ReloadDiagnosticDto? = null
    private var snapshotCaptureInFlight = false
    private var pendingSnapshotToken = 0L
    private var visualStateRequestId = 0L
    private var dismissSnapshotRunnable: Runnable? = null
    private var deferredStartupRunnable: Runnable? = null
    private var pendingOfflineSwitchRunnable: Runnable? = null
    private var webLoadTimeoutRunnable: Runnable? = null
    private var hasStartedSessionWork = false
    private var hasStartedDownloadCollection = false
    private var forceRecreateWebView = false
    private var returnToServerIdOnBack: String? = null
    private val webShellCache by lazy { WebShellCache(cacheDir) }
    private val webAssetCache by lazy { WebAssetCache(cacheDir) }
    private val webCoverCache by lazy { WebCoverCache(cacheDir) }
    @Volatile
    private var bypassShellCacheOnce = false
    @Volatile
    private var servedFromShellCacheThisLoad = false
    private var mainFrameLoadFailed = false
    private var shellRevalidateJob: Job? = null
    private var preferencesFlushJob: Job? = null

    private class NativeChromeState {
        var navState by mutableStateOf(NativeNavStateDto())
        var playerSnapshot by mutableStateOf(NativePlayerStateSnapshot())
        var activeBook by mutableStateOf<BookDetailDto?>(null)
        var activeCoverBitmap by mutableStateOf<Bitmap?>(null)
        var bookmarks by mutableStateOf<List<BookmarkDto>>(emptyList())
        var bookmarksError by mutableStateOf<String?>(null)
        var bookmarksBusy by mutableStateOf(false)
        var playbackHistory by mutableStateOf<List<PlaybackPositionHistoryEntryDto>>(emptyList())
        var playerPreferences by mutableStateOf(PlayerPreferencesDto())
        var playerExpanded by mutableStateOf(false)
        var moreSheetOpen by mutableStateOf(false)
        var isOnline by mutableStateOf(true)
    }

    private class OverlayComposeState {
        var savedServerUrl by mutableStateOf<String?>(null)
        var savedServers by mutableStateOf<List<SavedServer>>(emptyList())
        var activeServerId by mutableStateOf<String?>(null)
        var showServerSetup by mutableStateOf(false)
        var webErrorMessage by mutableStateOf<String?>(null)
        var showOfflineLibrary by mutableStateOf(false)
        var offlinePlayerExpanded by mutableStateOf(false)
        var isReconnectingToServer by mutableStateOf(false)
        var offlineReconnectError by mutableStateOf<String?>(null)
        var downloadsSnapshot by mutableStateOf(DownloadsSnapshotDto())
        var playerSnapshot by mutableStateOf(NativePlayerStateSnapshot())
        var playerPreferences by mutableStateOf(PlayerPreferencesDto())
    }

    private var pendingWebViewState: Bundle? = null
    private var pendingRestoreUrl: String? = null
    private var lastWebUrl: String? = null
    private var webViewLoadTracker = WebViewLoadTracker()

    @Volatile
    private var insetTopPx = 0
    @Volatile
    private var insetBottomPx = 0
    @Volatile
    private var bottomChromeHeightCssPx = 0
    @Volatile
    private var imeVisible = false
    private var imeBottomPx = 0
    private var hasAppliedInsets = false

    private val expandLock = Any()
    private var webPageLoaded = false
    private var pendingExpandPlayer = false
    private var pendingExpandBookId: String? = null
    private var pendingWebBackCheck = false
    private var pendingWebForwardCheck = false
    private var backPressedCallback: OnBackPressedCallback? = null

    private val notificationPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { _ -> }

    private var pendingFilePathCallback: ValueCallback<Array<Uri>>? = null

    private val fileChooserLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val callback = pendingFilePathCallback
            pendingFilePathCallback = null
            callback?.onReceiveValue(extractFileChooserUris(result.resultCode, result.data))
        }

    private fun cancelPendingFileChooser() {
        pendingFilePathCallback?.onReceiveValue(null)
        pendingFilePathCallback = null
    }

    private val apkDownloadTracker = ApkDownloadTracker()
    private var pendingInstallApkPath: String? = null
    private var pendingInstallApkUri: String? = null
    private var awaitingUnknownSourcesResult = false
    private var restoredPendingInstallAfterRestart = false
    private var downloadCompleteReceiverRegistered = false

    private val unknownSourcesPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
            awaitingUnknownSourcesResult = false
            restoredPendingInstallAfterRestart = false
            val (apkFile, fallbackUri) = consumePendingApkTarget()
            if (packageManager.canRequestPackageInstalls()) {
                launchApkInstaller(apkFile, fallbackUri)
            } else {
                Toast.makeText(
                    this,
                    "Install permission not granted",
                    Toast.LENGTH_SHORT,
                ).show()
            }
        }

    private val downloadCompleteReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action != DownloadManager.ACTION_DOWNLOAD_COMPLETE) return
            val downloadId = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L)
            if (downloadId < 0L) return
            val tracked = apkDownloadTracker.consume(downloadId) ?: return
            handleApkDownloadComplete(downloadId, tracked)
        }
    }

    private fun applySystemBarTheme(theme: AppVisualTheme) {
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        controller.isAppearanceLightStatusBars = theme.isLight
        controller.isAppearanceLightNavigationBars = theme.isLight
    }

    @Composable
    private fun AppThemeHost(content: @Composable () -> Unit) {
        val themeId by app.serverConfigStore.visualThemeIdFlow.collectAsState()
        val customThemeJson by app.serverConfigStore.customVisualThemeJsonFlow.collectAsState()
        val themeStyleJson by app.serverConfigStore.visualThemeStyleJsonFlow.collectAsState()
        val theme = VisualThemes.resolve(themeId, customThemeJson, themeStyleJson)
        CompositionLocalProvider(LocalVisualTheme provides theme) {
            MaterialTheme(
                colorScheme = theme.toMaterialColorScheme(),
                content = content,
            )
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT),
        )
        super.onCreate(savedInstanceState)

        app = application as AudiobookApplication
        applySystemBarTheme(
            VisualThemes.resolve(
                app.serverConfigStore.visualThemeId,
                app.serverConfigStore.customVisualThemeJson,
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
            controllerProvider = { mediaController },
            authTokenStoreProvider = { app.authTokenStore },
            apiClientProvider = { app.apiClient },
            downloadManagerProvider = { app.downloadManager },
            downloadStoreProvider = { app.downloadStore },
            offlineSyncStoreProvider = { app.offlineSyncStore },
            serverConfigStoreProvider = { app.serverConfigStore },
            onOpenServerSettings = {
                openServerSetupScreen()
            },
            onRequestStateSync = {
                jsBridge.pushState(AudiobookMediaService.sharedStateFlow.value)
                jsBridge.pushDownloads(app.downloadManager.getSnapshot())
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
            activeServerIdProvider = {
                app.serverConfigStore.activeServerId
                    ?: com.audiobookserver.app.data.ServerConfigStore.DEFAULT_SERVER_ID
            },
            currentServerAccountsProvider = { buildCurrentServerAccounts() },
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
            onStartSsoLogin = { slug ->
                launchSsoCustomTab(slug)
            },
            onAuthTokensSaved = {
                returnToServerIdOnBack = null
            },
            onSyncNavState = { rawJson ->
                val parsed = runCatching { navJson.decodeFromString<NativeNavStateDto>(rawJson) }.getOrNull()
                if (parsed != null) {
                    nativeChromeState.navState = parsed
                    nativeChromeState.isOnline = hasActiveNetwork()
                    if (!parsed.visible) {
                        nativeChromeState.moreSheetOpen = false
                        nativeChromeState.playerExpanded = false
                    }
                    syncOnlineOverlayVisibility()
                }
            },
            onSetVisualTheme = { themeId ->
                val normalized = themeId.trim().lowercase()
                val resolved = VisualThemes.resolve(normalized, app.serverConfigStore.customVisualThemeJson)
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
            },
            onOpenNativePlayer = {
                if (playerSnapshot.bookId != null) {
                    nativeChromeState.moreSheetOpen = false
                    nativeChromeState.playerExpanded = true
                    nativeChromeState.playerPreferences = readCurrentPlayerPreferences()
                    nativeChromeState.isOnline = hasActiveNetwork()
                    syncOnlineOverlayVisibility()
                }
            },
            onOpenImageExternally = { url, title ->
                openImageExternally(url, title)
            },
            onPreferencesUpdated = {
                mainHandler.post {
                    val fresh = readCurrentPlayerPreferences()
                    nativeChromeState.playerPreferences = fresh
                    overlayComposeState?.playerPreferences = fresh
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

        if (savedInstanceState == null) {
            handleLaunchIntent(intent)
        } else {
            recordPendingReloadDiagnostic(
                cause = "Activity recreated by OS",
                detail = "Process death or configuration change",
            )
            pendingWebViewState = savedInstanceState.getBundle(STATE_WEBVIEW_BUNDLE)
            pendingRestoreUrl = savedInstanceState.getString(STATE_LAST_WEB_URL)
            offlinePlayerExpanded = savedInstanceState.getBoolean(STATE_OFFLINE_PLAYER_EXPANDED, false)
            nativeChromeState.playerExpanded = savedInstanceState.getBoolean(STATE_PLAYER_EXPANDED, false)
            pendingInstallApkPath = savedInstanceState.getString(STATE_PENDING_INSTALL_APK_PATH)
            pendingInstallApkUri = savedInstanceState.getString(STATE_PENDING_INSTALL_APK_URI)
            if (pendingInstallApkPath != null || pendingInstallApkUri != null) {
                restoredPendingInstallAfterRestart = true
            }
        }

        webViewHost = FrameLayout(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
        }
        bottomChromeComposeView = ComposeView(this).apply {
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
                                    onExpand = {
                                        nativeChromeState.moreSheetOpen = false
                                        nativeChromeState.playerExpanded = true
                                        nativeChromeState.playerPreferences = readCurrentPlayerPreferences()
                                        nativeChromeState.isOnline = hasActiveNetwork()
                                        syncOnlineOverlayVisibility()
                                    },
                                    onTogglePlay = { jsBridge.togglePlay() },
                                    onSkip = { delta -> jsBridge.skip(delta) },
                                    onClose = {
                                        nativeChromeState.playerExpanded = false
                                        jsBridge.closePlayer()
                                        syncOnlineOverlayVisibility()
                                    },
                                )
                            }
                            NativeBottomNavBar(
                                navState = nav,
                                moreOpen = nativeChromeState.moreSheetOpen,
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
        loadingScrimView = View(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
            setBackgroundColor(APP_BACKGROUND_COLOR)
        }
        val overlayImage = ImageView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
            scaleType = ImageView.ScaleType.FIT_XY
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
        onlineOverlayComposeView = ComposeView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
            visibility = View.GONE
            setViewCompositionStrategy(ViewCompositionStrategy.DisposeOnViewTreeLifecycleDestroyed)
            setContent {
                AppThemeHost {
                    if (nativeChromeState.playerExpanded && nativeChromeState.playerSnapshot.bookId != null) {
                        val activeBookId = nativeChromeState.playerSnapshot.bookId!!
                        val detail = nativeChromeState.activeBook
                            ?: app.downloadStore.getDownloadedBook(activeBookId)?.book
                        val downloadsSnapshot by app.downloadManager.stateFlow.collectAsState()
                        val activeDownloadState = downloadsSnapshot.items.firstOrNull { it.bookId == activeBookId }
                        OfflineNowPlayingSheet(
                            title = detail?.title ?: "Playing",
                            author = detail?.author,
                            coverBitmap = nativeChromeState.activeCoverBitmap,
                            bookDetail = detail,
                            playerState = nativeChromeState.playerSnapshot,
                            preferences = nativeChromeState.playerPreferences,
                            bookmarks = nativeChromeState.bookmarks,
                            bookmarksError = nativeChromeState.bookmarksError,
                            bookmarksBusy = nativeChromeState.bookmarksBusy,
                            playbackHistory = nativeChromeState.playbackHistory,
                            isOnline = nativeChromeState.isOnline,
                            downloadState = activeDownloadState,
                            onCollapse = {
                                nativeChromeState.playerExpanded = false
                                syncOnlineOverlayVisibility()
                            },
                            onClosePlayer = {
                                nativeChromeState.playerExpanded = false
                                jsBridge.closePlayer()
                                syncOnlineOverlayVisibility()
                            },
                            controls = buildBasePlayerControlsCallbacks().copy(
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
                            ),
                            onOpenBookDetail = if (nativeChromeState.isOnline) {
                                {
                                    nativeChromeState.playerExpanded = false
                                    syncOnlineOverlayVisibility()
                                    jsBridge.pushNavigate("/books/$activeBookId")
                                }
                            } else null,
                            onOpenWebSettings = if (nativeChromeState.isOnline) {
                                {
                                    nativeChromeState.playerExpanded = false
                                    syncOnlineOverlayVisibility()
                                    jsBridge.pushNavigate("/settings")
                                }
                            } else null,
                            onStartDownload = { app.downloadManager.enqueueDownload(activeBookId) },
                            onCancelDownload = { app.downloadManager.cancelDownload(activeBookId) },
                            onRemoveDownload = { app.downloadManager.deleteDownload(activeBookId) },
                        )
                    } else if (nativeChromeState.moreSheetOpen) {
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
                    }
                }
            }
        }
        rootLayout = FrameLayout(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
            setBackgroundColor(APP_BACKGROUND_COLOR)
            addView(mainColumn)
            addView(onlineOverlayComposeView)
        }
        setContentView(rootLayout)
        syncUiState()

        ViewCompat.setOnApplyWindowInsetsListener(window.decorView) { _, insets ->
            val (topPx, bottomPx) = readSystemBarInsets(insets)
            val nextImeVisible = insets.isVisible(WindowInsetsCompat.Type.ime())
            val nextImeBottomPx = if (nextImeVisible) {
                insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
            } else {
                0
            }
            val imeChanged = nextImeVisible != imeVisible || nextImeBottomPx != imeBottomPx
            if (imeChanged) {
                imeVisible = nextImeVisible
                imeBottomPx = nextImeBottomPx
                mainColumn.setPadding(0, 0, 0, imeBottomPx)
                bottomChromeComposeView.visibility = if (imeVisible) View.GONE else View.VISIBLE
                bottomChromeHeightCssPx = computeNativeBottomChromeCssPx(
                    heightPx = bottomChromeComposeView.height,
                    density = resources.displayMetrics.density,
                    visible = bottomChromeComposeView.visibility == View.VISIBLE,
                    imeVisible = imeVisible,
                )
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
                    nativeChromeState.playerExpanded = false
                    syncOnlineOverlayVisibility()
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
                    }
                    syncOnlineOverlayVisibility()
                    jsBridge.pushState(if (preserveTransient) nativeChromeState.playerSnapshot else snapshot)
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
                        nativeChromeState.bookmarksError = null
                        nativeChromeState.playbackHistory = emptyList()
                        loadActiveCoverBitmap(null)
                        nativeChromeState.playerExpanded = false
                        syncOnlineOverlayVisibility()
                        jsBridge.pushState(empty)
                    }
                }
            }
        }
    }

    private fun syncOnlineOverlayVisibility() {
        val visible = shouldShowOnlineOverlay(
            needsComposeOverlay = needsComposeOverlay(),
            playerExpanded = nativeChromeState.playerExpanded,
            hasActiveBook = nativeChromeState.playerSnapshot.bookId != null,
            moreSheetOpen = nativeChromeState.moreSheetOpen,
        )
        onlineOverlayComposeView.visibility = if (visible) View.VISIBLE else View.GONE
    }

    private fun loadActiveCoverBitmap(book: BookDetailDto?) {
        val bookId = book?.id
        if (bookId == null) {
            activeCoverLoadJob?.cancel()
            activeCoverLoadedBookId = null
            nativeChromeState.activeCoverBitmap = null
            return
        }
        if (bookId == activeCoverLoadedBookId && nativeChromeState.activeCoverBitmap != null) return
        activeCoverLoadJob?.cancel()
        activeCoverLoadJob = lifecycleScope.launch(Dispatchers.IO) {
            val localFile = app.downloadStore.getLocalCoverFile(bookId)
            val localBitmap = localFile?.let { f ->
                runCatching { android.graphics.BitmapFactory.decodeFile(f.absolutePath) }.getOrNull()
            }
            val bitmap = localBitmap ?: runCatching {
                val bytes = app.apiClient.fetchCoverBytes(bookId, 512) ?: return@runCatching null
                android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
            }.getOrNull()
            if (bitmap != null) {
                CoverPaletteExtractor.extractAndCache(bookId, bitmap)
            }
            withContext(Dispatchers.Main) {
                activeCoverLoadedBookId = bookId
                nativeChromeState.activeCoverBitmap = bitmap
            }
        }
    }

    private fun refreshNativeBookmarks(bookId: String) {
        if (!nativeChromeState.isOnline) return
        lifecycleScope.launch(Dispatchers.IO) {
            runCatching {
                app.apiClient.getBookmarks(bookId)
            }.onSuccess { updated ->
                withContext(Dispatchers.Main) {
                    if (nativeChromeState.activeBook?.id == bookId) {
                        nativeChromeState.bookmarks = updated
                        nativeChromeState.bookmarksError = null
                    }
                }
            }.onFailure { err ->
                android.util.Log.w("MainActivity", "Failed to refresh bookmarks for $bookId: ${err.message}")
            }
        }
    }

    private fun refreshNativePlaybackHistory(bookId: String) {
        val local = app.playbackHistoryStore.read(bookId)
        nativeChromeState.playbackHistory = local
        if (!nativeChromeState.isOnline) return
        lifecycleScope.launch(Dispatchers.IO) {
            runCatching {
                app.apiClient.getPlaybackHistory(bookId)
            }.onSuccess { serverItems ->
                val merged = PlaybackHistoryStore.mergeEntries(
                    serverItems = serverItems,
                    localItems = app.playbackHistoryStore.read(bookId),
                )
                app.playbackHistoryStore.write(bookId, merged)
                withContext(Dispatchers.Main) {
                    if (nativeChromeState.activeBook?.id == bookId || playerSnapshot.bookId == bookId) {
                        nativeChromeState.playbackHistory = merged
                    }
                }
            }.onFailure { err ->
                android.util.Log.w("MainActivity", "Failed to refresh playback history for $bookId: ${err.message}")
            }
        }
    }

    private fun jumpToNativeHistoryEntry(entry: PlaybackPositionHistoryEntryDto) {
        jsBridge.jumpToHistoryEntry(entry.trackId, entry.positionSec)
    }

    private fun clearNativePlaybackHistory(bookId: String) {
        app.playbackHistoryStore.clear(bookId)
        nativeChromeState.playbackHistory = emptyList()
        if (!nativeChromeState.isOnline) return
        lifecycleScope.launch(Dispatchers.IO) {
            runCatching {
                app.apiClient.clearPlaybackHistory(bookId)
            }.onFailure { err ->
                android.util.Log.w("MainActivity", "Failed to clear playback history for $bookId: ${err.message}")
            }
        }
    }

    private fun createNativeBookmark(bookId: String, title: String?) {
        val snap = nativeChromeState.playerSnapshot
        val tracks = nativeChromeState.activeBook?.tracks.orEmpty()
        val overallTimeSec = if (tracks.isNotEmpty()) {
            com.audiobookserver.app.media.ChapterTimelineHelper.computeOverallPosition(
                tracks = tracks,
                trackIndex = snap.trackIndex,
                positionSec = snap.currentTime,
            )
        } else {
            snap.currentTime
        }
        val resolvedTrackId = snap.trackId?.takeIf { it.isNotBlank() }
            ?: tracks.getOrNull(snap.trackIndex)?.id
        nativeChromeState.bookmarksBusy = true
        nativeChromeState.bookmarksError = null
        lifecycleScope.launch(Dispatchers.IO) {
            runCatching {
                app.apiClient.createBookmark(
                    bookId = bookId,
                    trackId = resolvedTrackId,
                    positionSec = snap.currentTime,
                    title = title,
                    timeSec = overallTimeSec,
                )
                app.apiClient.getBookmarks(bookId)
            }.onSuccess { updated ->
                withContext(Dispatchers.Main) {
                    nativeChromeState.bookmarks = updated
                    nativeChromeState.bookmarksBusy = false
                    nativeChromeState.bookmarksError = null
                }
            }.onFailure { err ->
                android.util.Log.w("MainActivity", "Failed to create bookmark for $bookId", err)
                withContext(Dispatchers.Main) {
                    nativeChromeState.bookmarksBusy = false
                    nativeChromeState.bookmarksError = err.message ?: "Failed to create bookmark"
                }
            }
        }
    }

    private fun updateNativeBookmark(bookId: String, bookmarkId: String, title: String) {
        val trimmed = title.trim()
        if (trimmed.isEmpty()) return
        nativeChromeState.bookmarksBusy = true
        nativeChromeState.bookmarksError = null
        lifecycleScope.launch(Dispatchers.IO) {
            runCatching {
                app.apiClient.updateBookmark(bookId, bookmarkId, trimmed)
                app.apiClient.getBookmarks(bookId)
            }.onSuccess { updated ->
                withContext(Dispatchers.Main) {
                    nativeChromeState.bookmarks = updated
                    nativeChromeState.bookmarksBusy = false
                    nativeChromeState.bookmarksError = null
                }
            }.onFailure { err ->
                android.util.Log.w("MainActivity", "Failed to update bookmark $bookmarkId for $bookId", err)
                withContext(Dispatchers.Main) {
                    nativeChromeState.bookmarksBusy = false
                    nativeChromeState.bookmarksError = err.message ?: "Failed to update bookmark"
                }
            }
        }
    }

    private fun deleteNativeBookmark(bookId: String, bookmarkId: String) {
        nativeChromeState.bookmarksBusy = true
        nativeChromeState.bookmarksError = null
        lifecycleScope.launch(Dispatchers.IO) {
            runCatching {
                app.apiClient.deleteBookmark(bookId, bookmarkId)
                app.apiClient.getBookmarks(bookId)
            }.onSuccess { updated ->
                withContext(Dispatchers.Main) {
                    nativeChromeState.bookmarks = updated
                    nativeChromeState.bookmarksBusy = false
                    nativeChromeState.bookmarksError = null
                }
            }.onFailure { err ->
                android.util.Log.w("MainActivity", "Failed to delete bookmark $bookmarkId for $bookId", err)
                withContext(Dispatchers.Main) {
                    nativeChromeState.bookmarksBusy = false
                    nativeChromeState.bookmarksError = err.message ?: "Failed to delete bookmark"
                }
            }
        }
    }

    private fun jumpToNativeBookmark(detail: BookDetailDto?, bm: BookmarkDto) {
        val title = bm.title.orEmpty()
        if (detail != null && !bm.trackId.isNullOrBlank()) {
            val trackIdx = detail.tracks.indexOfFirst { it.id == bm.trackId }
            if (trackIdx >= 0) {
                jsBridge.jumpToBookmark(trackIdx, bm.positionSec, title, true)
                return
            }
        }
        val overallFallback = bm.timeSec.takeIf { it > 0.0 } ?: bm.positionSec
        if (detail != null && detail.tracks.isNotEmpty()) {
            var remaining = overallFallback.coerceAtLeast(0.0)
            var resolvedIdx = 0
            var resolvedPos = remaining
            for ((idx, track) in detail.tracks.withIndex()) {
                val dur = track.durationSec.coerceAtLeast(0.0)
                if (remaining < dur || idx == detail.tracks.lastIndex) {
                    resolvedIdx = idx
                    resolvedPos = remaining.coerceIn(0.0, dur.takeIf { it > 0 } ?: remaining)
                    break
                }
                remaining -= dur
            }
            jsBridge.jumpToBookmark(resolvedIdx, resolvedPos, title, true)
            return
        }
        jsBridge.seek(overallFallback)
    }

    private fun startDownloadStateCollectionIfNeeded() {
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
    }

    private fun needsComposeOverlay(): Boolean =
        showServerSetup || savedServerUrl.isNullOrBlank() || showOfflineLibrary || webErrorMessage != null

    private fun syncOverlayComposeState(state: OverlayComposeState) {
        state.savedServerUrl = savedServerUrl
        state.savedServers = app.serverConfigStore.savedServers
        state.activeServerId = app.serverConfigStore.activeServerId
        state.showServerSetup = showServerSetup
        state.webErrorMessage = webErrorMessage
        state.showOfflineLibrary = showOfflineLibrary
        state.offlinePlayerExpanded = offlinePlayerExpanded
        state.isReconnectingToServer = isReconnectingToServer
        state.offlineReconnectError = offlineReconnectError
        state.downloadsSnapshot = downloadsSnapshot
        state.playerSnapshot = playerSnapshot
        state.playerPreferences = readCurrentPlayerPreferences()
    }

    private fun readCurrentPlayerPreferences(): PlayerPreferencesDto =
        app.serverConfigStore.readPlayerPreferencesDto()

    private fun syncAudioPreferencesToServer(transform: (PlayerPreferencesDto) -> PlayerPreferencesDto) {
        val next = transform(readCurrentPlayerPreferences())
        nativeChromeState.playerPreferences = next
        overlayComposeState?.playerPreferences = next
        app.offlineSyncStore.recordPreferences(next)
        if (hasActiveNetwork()) {
            lifecycleScope.launch(Dispatchers.IO) {
                runCatching { app.offlineSyncStore.flushAll(app.apiClient, app.downloadStore) }
            }
        }
    }

    private fun buildBasePlayerControlsCallbacks(): PlayerControlsCallbacks = PlayerControlsCallbacks(
        onTogglePlay = { jsBridge.togglePlay() },
        onSkip = { delta -> jsBridge.skip(delta) },
        onSeekOverall = { sec -> jsBridge.seekOverall(sec) },
        onPrevChapter = { jsBridge.prevChapter() },
        onNextChapter = { jsBridge.nextChapter() },
        onPrevTrack = { jsBridge.prevTrack() },
        onNextTrack = { jsBridge.nextTrack() },
        onSelectChapter = { chId -> jsBridge.selectChapter(chId, true) },
        onSelectTrack = { idx -> jsBridge.selectTrack(idx, 0.0, true) },
        onSetPlaybackRate = { rate -> jsBridge.setPlaybackRate(rate) },
        onSetDefaultPlaybackRate = { rate ->
            app.serverConfigStore.defaultPlaybackRate = rate.coerceIn(0.5f, 3.0f)
            AudiobookMediaService.syncDefaultAudioSnapshot(
                defaultPlaybackRate = app.serverConfigStore.defaultPlaybackRate,
            )
        },
        onSetVolumeBoostDb = { db -> jsBridge.setVolumeBoost(db) },
        onSetDefaultVolumeBoostDb = { db ->
            app.serverConfigStore.defaultVolumeBoostDb = db.coerceIn(0, 18)
            AudiobookMediaService.syncDefaultAudioSnapshot(
                defaultVolumeBoostDb = app.serverConfigStore.defaultVolumeBoostDb,
            )
        },
        onSetAudioLeveling = { autoNorm ->
            jsBridge.setAudioLeveling(
                autoNormalizeEnabled = autoNorm,
                bookLoudnessLufs = playerSnapshot.bookLoudnessLufs ?: Double.NaN,
                bookTruePeakDb = Double.NaN,
            )
        },
        onSetDefaultAutoNormalize = { enabled ->
            app.serverConfigStore.defaultAutoNormalizeEnabled = enabled
            AudiobookMediaService.syncDefaultAudioSnapshot(
                defaultAutoNormalizeEnabled = enabled,
            )
        },
        onSetDrcEnabled = { enabled -> jsBridge.setDrcEnabled(enabled) },
        onSetDefaultDrcEnabled = { enabled ->
            app.serverConfigStore.defaultDrcEnabled = enabled
            AudiobookMediaService.syncDefaultAudioSnapshot(
                defaultDrcEnabled = enabled,
            )
        },
        onSetAudioEq = { preset, bandsJson -> jsBridge.setAudioEq(preset, bandsJson) },
        onSetDefaultAudioEq = { preset, bandsJson ->
            app.serverConfigStore.defaultEqPreset = preset
            app.serverConfigStore.defaultEqBandsJson = bandsJson
            AudiobookMediaService.syncDefaultAudioSnapshot(
                defaultEqPreset = preset,
                defaultEqBands = com.audiobookserver.app.media.parseEqBands(bandsJson),
            )
        },
        onSetSleepMinutes = { mins -> jsBridge.setSleepMinutes(mins) },
        onSetSleepSeconds = { secs -> jsBridge.setSleepSeconds(secs) },
        onSetSleepEndOfChapter = { jsBridge.setSleepEndOfChapter() },
        onUpdatePreferences = { prefs -> updateOfflinePlayerPreferences(prefs) },
        onPlayTonePreview = { event, preset, loudness, duckPercent ->
            jsBridge.playTonePreviewWithDucking(event, preset, loudness, duckPercent)
        },
        onReturnFromBookmark = { jsBridge.returnFromBookmark() },
        onStayAtBookmarkPosition = { jsBridge.stayAtBookmarkPosition() },
        onJumpToHistoryEntry = { entry -> jumpToNativeHistoryEntry(entry) },
        onDismissPlaybackError = { AudiobookMediaService.dismissPlaybackError() },
    )

    private fun updateOfflinePlayerPreferences(prefs: PlayerPreferencesDto) {
        // Persist synchronously so settings survive immediate app close or disconnected MediaController.
        app.serverConfigStore.writeSyncedPlayerPreferences(prefs)
        val persisted = readCurrentPlayerPreferences()
        mediaController?.sendCustomCommand(
            SessionCommand(AudiobookMediaService.CMD_UPDATE_PREFS, Bundle.EMPTY),
            Bundle.EMPTY,
        )
        app.offlineSyncStore.recordPreferences(persisted)
        nativeChromeState.playerPreferences = persisted
        overlayComposeState?.playerPreferences = persisted
        schedulePreferencesFlush()
    }

    private fun schedulePreferencesFlush(immediate: Boolean = false) {
        preferencesFlushJob?.cancel()
        if (!hasActiveNetwork()) {
            preferencesFlushJob = null
            return
        }
        preferencesFlushJob = lifecycleScope.launch(Dispatchers.IO) {
            if (!immediate) {
                delay(350L)
            }
            runCatching { app.offlineSyncStore.flushAll(app.apiClient, app.downloadStore) }
        }
    }

    private fun ensureOverlayComposeView(): ComposeView {
        startDownloadStateCollectionIfNeeded()
        overlayComposeView?.let { existing ->
            overlayComposeState?.let { syncOverlayComposeState(it) }
            return existing
        }
        val state = OverlayComposeState().also { syncOverlayComposeState(it) }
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
                            playerState = state.playerSnapshot,
                            preferences = state.playerPreferences,
                            coverFileProvider = { bookId -> app.downloadStore.getLocalCoverFile(bookId) },
                            bookDetailProvider = { bookId -> app.downloadStore.getDownloadedBook(bookId)?.book },
                            isPlayerExpanded = state.offlinePlayerExpanded,
                            onPlayerExpandedChange = { expanded ->
                                offlinePlayerExpanded = expanded
                                syncUiState()
                            },
                            onPlayBook = { bookId ->
                                mediaController?.sendCustomCommand(
                                    SessionCommand(AudiobookMediaService.CMD_PLAY_BOOK, Bundle.EMPTY),
                                    AudiobookMediaService.playBookBundle(bookId, "", 0.0, true),
                                )
                            },
                            playerControls = buildBasePlayerControlsCallbacks().copy(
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
                            ),
                            onJumpToBookmark = { detail, bm -> jumpToNativeBookmark(detail, bm) },
                            playbackHistory = nativeChromeState.playbackHistory,
                            onClosePlayer = {
                                offlinePlayerExpanded = false
                                jsBridge.closePlayer()
                                syncUiState()
                            },
                            onDeleteDownload = { bookId -> app.downloadManager.deleteDownload(bookId) },
                            onRetryConnection = {
                                attemptReconnectToServer(userInitiated = true)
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
                            onOpenOfflineDownloads = {
                                clearResumeSnapshot()
                                showOfflineLibrary = true
                                syncUiState()
                            },
                            onRetry = {
                                webErrorMessage = null
                                syncUiState()
                                attemptReconnectToServer(userInitiated = true)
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

    private fun ensureWebViewAttached(serverUrl: String, forceRecreate: Boolean = false) {
        val current = webView
        val shouldRecreate = forceRecreate || forceRecreateWebView || current == null
        if (shouldRecreate) {
            forceRecreateWebView = false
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

    private suspend fun prepareForServerSwitch() {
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

    private fun syncOrClearCookiesForActiveServer(serverUrl: String) {
        val accessToken = app.authTokenStore.accessToken?.takeIf { it.isNotBlank() }
        val refreshToken = app.authTokenStore.refreshToken?.takeIf { it.isNotBlank() }
        val syncer = WebViewCookieSyncer()
        if (accessToken != null && refreshToken != null) {
            syncer.syncCookies(serverUrl, accessToken, refreshToken)
        } else {
            syncer.clearCookies(serverUrl)
        }
    }

    private fun activateServerAndReload(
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

    private fun isEmptyProfile(serverId: String): Boolean =
        !app.authTokenStore.hasTokensForServer(serverId) &&
            app.downloadStore.listDownloadedBookCountForServer(serverId) == 0

    private fun pruneAbandonedEmptyProfiles(keepServerId: String? = app.serverConfigStore.activeServerId) {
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

    private fun openServerSetupScreen() {
        clearResumeSnapshot()
        pruneAbandonedEmptyProfiles()
        showServerSetup = true
        syncUiState()
    }

    private fun switchToServer(target: SavedServer) {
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
                WidgetUpdater.requestUpdate(this@MainActivity)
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

    private fun addAndConnectServer(normalizedUrl: String, label: String) {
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
                WidgetUpdater.requestUpdate(this@MainActivity)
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

    private fun addAccountOnServer(server: SavedServer) {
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
            WidgetUpdater.requestUpdate(this@MainActivity)
            activateServerAndReload(
                targetUrl = target.url,
                profileChanged = true,
                keepServerSetupOpen = false,
            )
        }
    }

    private fun buildCurrentServerAccounts(): List<NativeServerAccountDto> {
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

    private fun renameSavedServer(serverId: String, newLabel: String) {
        app.serverConfigStore.renameServer(serverId, newLabel)
        syncUiState()
    }

    private fun removeSavedServer(serverId: String) {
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
            app.downloadStore.deleteAllForServer(serverId)
            app.offlineSyncStore.deleteForServer(serverId)
            CoverContentProvider.clearCacheForServer(cacheDir, serverId)

            val nextActive = app.serverConfigStore.removeServer(serverId)
            val targetKey = com.audiobookserver.app.data.ServerRegistryHelper.canonicalUrlKey(target.url)
            val otherProfileSharesOrigin = app.serverConfigStore.savedServers.any {
                com.audiobookserver.app.data.ServerRegistryHelper.canonicalUrlKey(it.url) == targetKey
            }
            if (!otherProfileSharesOrigin) {
                webShellCache.clear(target.url)
                webAssetCache.clear(target.url)
                webCoverCache.clear(target.url)
            }

            app.downloadManager.onActiveServerChanged()
            WidgetUpdater.requestUpdate(this@MainActivity)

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

    private fun cancelWebLoadTimeout() {
        webLoadTimeoutRunnable?.let { mainHandler.removeCallbacks(it) }
        webLoadTimeoutRunnable = null
    }

    private fun scheduleWebLoadTimeoutIfNeeded() {
        if (webLoadTimeoutRunnable != null) return
        val runnable = Runnable {
            webLoadTimeoutRunnable = null
            if (isFinishing || isDestroyed || webContentReady || needsComposeOverlay()) return@Runnable
            val serverUrl = savedServerUrl ?: return@Runnable
            webView?.stopLoading()
            mainFrameLoadFailed = true
            clearResumeSnapshot()
            webContentReady = true
            startMediaControllerAndSync()
            val hasDownloads = app.downloadManager.getSnapshot().items.any { it.status == "downloaded" }
            if (shouldFallbackToOfflineOnLoadTimeout(hasActiveNetwork(), hasDownloads)) {
                showOfflineLibrary = true
            } else {
                webErrorMessage = "Unable to reach $serverUrl. Check your connection and try again."
            }
            syncUiState()
        }
        webLoadTimeoutRunnable = runnable
        mainHandler.postDelayed(runnable, INITIAL_WEB_LOAD_TIMEOUT_MS)
    }

    private fun syncUiState() {
        val showOverlay = needsComposeOverlay()
        val showLoadingScrim = !showOverlay && !webContentReady
        loadingScrimView.visibility = if (showLoadingScrim) View.VISIBLE else View.GONE
        if (showLoadingScrim) {
            scheduleWebLoadTimeoutIfNeeded()
        } else {
            cancelWebLoadTimeout()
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
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleLaunchIntent(intent)
    }

    private fun launchSsoCustomTab(slug: String) {
        val base = savedServerUrl?.trimEnd('/') ?: app.serverConfigStore.serverUrl?.trimEnd('/') ?: return
        val deviceName = "${Build.MANUFACTURER} ${Build.MODEL}".trim()
        val url = "$base/api/auth/sso/${Uri.encode(slug)}/start?client=android&deviceName=${Uri.encode(deviceName)}"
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

    private fun handleSsoCallbackUri(data: Uri) {
        val base = savedServerUrl?.trimEnd('/') ?: app.serverConfigStore.serverUrl?.trimEnd('/') ?: return
        val errorCode = data.getQueryParameter("error")?.takeIf { it.isNotBlank() }
        if (errorCode != null) {
            webView?.loadUrl("$base/?sso_error=${Uri.encode(errorCode)}")
            return
        }
        val ticket = data.getQueryParameter("ticket")?.takeIf { it.isNotBlank() } ?: return
        val deviceName = "${Build.MANUFACTURER} ${Build.MODEL}".trim()
        lifecycleScope.launch {
            val result = app.apiClient.exchangeSsoTicket(ticket, deviceName)
            if (result.isSuccess) {
                returnToServerIdOnBack = null
                webView?.loadUrl("$base/")
            } else {
                webView?.loadUrl("$base/?sso_error=token_exchange_failed")
            }
        }
    }

    private fun handleLaunchIntent(launchIntent: Intent?) {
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
        val shouldExpand = launchIntent.action == ACTION_OPEN_EXPANDED_PLAYER ||
            launchIntent.getBooleanExtra(EXTRA_EXPAND_PLAYER, false)
        if (!shouldExpand) return

        val resolvedBookId = launchIntent.getStringExtra(EXTRA_BOOK_ID)?.takeIf { it.isNotBlank() }
            ?: AudiobookMediaService.sharedStateFlow.value.bookId
            ?: app.serverConfigStore.lastPlayed?.bookId

        launchIntent.removeExtra(EXTRA_EXPAND_PLAYER)
        launchIntent.removeExtra(EXTRA_BOOK_ID)
        if (launchIntent.action == ACTION_OPEN_EXPANDED_PLAYER) {
            launchIntent.action = null
        }

        if (showServerSetup || savedServerUrl.isNullOrBlank()) return

        if (showOfflineLibrary) {
            offlinePlayerExpanded = true
            syncUiState()
            return
        }

        val readyToPush = synchronized(expandLock) {
            pendingExpandPlayer = true
            pendingExpandBookId = resolvedBookId
            webPageLoaded && !showOfflineLibrary
        }
        if (readyToPush) {
            jsBridge.pushOpenExpandedPlayer(resolvedBookId)
        }
    }

    private fun attemptReconnectToServer(userInitiated: Boolean) {
        val url = savedServerUrl?.takeIf { it.isNotBlank() } ?: return
        if (!userInitiated && (isReconnectingToServer || backgroundReconnectInFlight)) return
        reconnectProbeJob?.cancel()
        reconnectProbeJob = lifecycleScope.launch {
            if (userInitiated) {
                isReconnectingToServer = true
                offlineReconnectError = null
                syncUiState()
            } else {
                backgroundReconnectInFlight = true
                delay(500L)
            }
            val result = try {
                app.apiClient.checkHealth(url)
            } finally {
                if (userInitiated) {
                    isReconnectingToServer = false
                } else {
                    backgroundReconnectInFlight = false
                }
            }
            if (result.isSuccess) {
                offlineReconnectError = null
                webErrorMessage = null
                showOfflineLibrary = false
                pendingRestoreUrl = lastWebUrl?.takeIf { it.startsWith(url) } ?: url
                recordPendingReloadDiagnostic(
                    cause = "Reconnect WebView reload",
                    detail = if (userInitiated) "Manual retry succeeded" else "Server became reachable again",
                )
                bypassShellCacheOnce = true
                reloadTrigger++
                syncUiState()
            } else if (userInitiated) {
                val msg = "Server is still unreachable. Check your connection or VPN."
                offlineReconnectError = msg
                if (!showOfflineLibrary && webErrorMessage != null) {
                    webErrorMessage = msg
                }
                syncUiState()
            }
        }
    }

    private fun hasActiveNetwork(): Boolean {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return true
        val activeNetwork = cm.activeNetwork ?: return false
        val capabilities = cm.getNetworkCapabilities(activeNetwork) ?: return false
        return capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) ||
            capabilities.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
    }

    private fun registerActivityNetworkCallback() {
        if (activityNetworkCallback != null) return
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        val cb = object : ConnectivityManager.NetworkCallback() {
            private var lastValidatedNetwork: Network? = null

            override fun onAvailable(network: Network) {
                mainHandler.post {
                    pendingOfflineSwitchRunnable?.let { mainHandler.removeCallbacks(it) }
                    pendingOfflineSwitchRunnable = null
                    if (showOfflineLibrary || webErrorMessage != null) {
                        attemptReconnectToServer(userInitiated = false)
                    }
                }
            }

            override fun onLost(network: Network) {
                mainHandler.post {
                    if (lastValidatedNetwork == network) {
                        lastValidatedNetwork = null
                    }
                    pendingOfflineSwitchRunnable?.let { mainHandler.removeCallbacks(it) }
                    val runnable = Runnable {
                        pendingOfflineSwitchRunnable = null
                        if (
                            !isFinishing &&
                            !isDestroyed &&
                            !hasActiveNetwork() &&
                            !showServerSetup &&
                            !savedServerUrl.isNullOrBlank() &&
                            !showOfflineLibrary
                        ) {
                            clearResumeSnapshot()
                            showOfflineLibrary = true
                            webContentReady = true
                            startMediaControllerAndSync()
                            syncUiState()
                        }
                    }
                    pendingOfflineSwitchRunnable = runnable
                    mainHandler.postDelayed(runnable, 700L)
                }
            }

            override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
                if (networkCapabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) {
                    mainHandler.post {
                        if (lastValidatedNetwork != network) {
                            lastValidatedNetwork = network
                            if (showOfflineLibrary || webErrorMessage != null) {
                                attemptReconnectToServer(userInitiated = false)
                            }
                        }
                    }
                }
            }
        }
        runCatching {
            cm.registerDefaultNetworkCallback(cb)
            activityNetworkCallback = cb
        }
    }

    private fun unregisterActivityNetworkCallback() {
        val cb = activityNetworkCallback ?: return
        activityNetworkCallback = null
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        runCatching { cm.unregisterNetworkCallback(cb) }
    }

    private fun clearDeferredStartup() {
        deferredStartupRunnable?.let { mainHandler.removeCallbacks(it) }
        deferredStartupRunnable = null
    }

    private fun startMediaControllerAndSync() {
        if (hasStartedSessionWork || isActivityStopped || isFinishing || isDestroyed) return
        hasStartedSessionWork = true
        clearDeferredStartup()
        startDownloadStateCollectionIfNeeded()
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
            app.offlineSyncStore.flushAll(app.apiClient, app.downloadStore)
        }
    }

    override fun onStart() {
        super.onStart()
        isActivityStopped = false
        hasStartedSessionWork = false
        clearDeferredStartup()
        registerActivityNetworkCallback()
        if (!showOfflineLibrary && shouldStartInOfflineLibrary(showServerSetup, savedServerUrl, hasActiveNetwork())) {
            clearResumeSnapshot()
            showOfflineLibrary = true
            webContentReady = true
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
        WidgetUpdater.requestUpdate(this)
        pendingWebBackCheck = false
        pendingWebForwardCheck = false
        backPressedCallback?.isEnabled = true
        if (!awaitingUnknownSourcesResult && (pendingInstallApkPath != null || pendingInstallApkUri != null)) {
            if (restoredPendingInstallAfterRestart) {
                restoredPendingInstallAfterRestart = false
                val (apkFile, fallbackUri) = consumePendingApkTarget()
                if (packageManager.canRequestPackageInstalls()) {
                    launchApkInstaller(apkFile, fallbackUri)
                }
            } else {
                val (apkFile, fallbackUri) = consumePendingApkTarget()
                requestApkInstall(apkFile, fallbackUri)
            }
        }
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
        if (app.offlineSyncStore.getPendingPreferences() != null) {
            schedulePreferencesFlush(immediate = true)
        }
        captureResumeSnapshot()
        super.onPause()
    }

    override fun onStop() {
        isActivityStopped = true
        wasStoppedBeforeResume = true
        clearDeferredStartup()
        cancelWebLoadTimeout()
        pendingOfflineSwitchRunnable?.let { mainHandler.removeCallbacks(it) }
        pendingOfflineSwitchRunnable = null
        hasStartedSessionWork = false
        unregisterActivityNetworkCallback()
        reconnectProbeJob?.cancel()
        reconnectProbeJob = null
        isReconnectingToServer = false
        backgroundReconnectInFlight = false
        overlayComposeState?.isReconnectingToServer = false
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
        pendingInstallApkPath?.let { outState.putString(STATE_PENDING_INSTALL_APK_PATH, it) }
        pendingInstallApkUri?.let { outState.putString(STATE_PENDING_INSTALL_APK_URI, it) }
        outState.putBoolean(STATE_OFFLINE_PLAYER_EXPANDED, offlinePlayerExpanded)
        outState.putBoolean(STATE_PLAYER_EXPANDED, nativeChromeState.playerExpanded)
    }

    override fun onDestroy() {
        pendingWebBackCheck = false
        pendingWebForwardCheck = false
        clearDeferredStartup()
        hasStartedSessionWork = false
        shellRevalidateJob?.cancel()
        shellRevalidateJob = null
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

    private fun handleWebForwardNavigation(): Boolean {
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

    private fun performDefaultBackPress(callback: OnBackPressedCallback) {
        callback.isEnabled = false
        try {
            onBackPressedDispatcher.onBackPressed()
        } finally {
            callback.isEnabled = true
        }
    }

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

    private fun revalidateShellCacheInBackground(
        serverUrl: String,
        targetUrl: String,
        reloadIfChanged: Boolean,
    ) {
        shellRevalidateJob?.cancel()
        shellRevalidateJob = lifecycleScope.launch(Dispatchers.IO) {
            val cookie = runCatching { CookieManager.getInstance().getCookie(targetUrl) }.getOrNull()
            val freshHtml = app.apiClient.fetchHtmlDocument(targetUrl, cookie)
            if (freshHtml == null) {
                if (reloadIfChanged) {
                    val hasDownloads = app.downloadStore.listDownloadedBooks().isNotEmpty()
                    mainHandler.post {
                        if (!isFinishing && !isDestroyed && savedServerUrl == serverUrl && !showOfflineLibrary && webErrorMessage == null) {
                            if (hasDownloads) {
                                showOfflineLibrary = true
                                clearResumeSnapshot()
                                startMediaControllerAndSync()
                            } else {
                                webErrorMessage = "Unable to reach the server. Check your connection and try again."
                            }
                            syncUiState()
                        }
                    }
                }
                return@launch
            }
            val assetPaths = WebAssetCache.extractShellAssetPaths(freshHtml)
            if (assetPaths.isEmpty()) return@launch
            for (assetPath in assetPaths) {
                val assetUrl = WebAssetCache.resolveAssetUrl(serverUrl, assetPath) ?: continue
                if (!webAssetCache.hasCachedAsset(serverUrl, assetUrl)) {
                    val assetBytes = app.apiClient.fetchAssetBytes(assetUrl, cookie)
                    if (assetBytes != null) {
                        webAssetCache.writeCachedAsset(serverUrl, assetUrl, assetBytes)
                    }
                }
            }
            val result = webShellCache.writeCachedHtml(serverUrl, freshHtml)
            webAssetCache.pruneToMaxFiles(
                serverUrl = serverUrl,
                keepFilenames = assetPaths.map { it.substringAfterLast('/') }.toSet(),
            )
            if (reloadIfChanged && result.replacedPrevious) {
                mainHandler.post {
                    if (!isFinishing && !isDestroyed && savedServerUrl == serverUrl) {
                        recordPendingReloadDiagnostic(
                            cause = "Shell cache updated",
                            detail = "Fresh index.html detected in background",
                        )
                        bypassShellCacheOnce = true
                        webView?.reload()
                    }
                }
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createConfiguredWebView(
        ctx: Context,
        serverUrl: String,
        reloadKey: Int,
    ): WebView {
        return WebView(ctx).apply {
            setBackgroundColor(APP_BACKGROUND_COLOR)
            setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_BOUND, false)
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
            val wvInstance = this
            CookieManager.getInstance().apply {
                setAcceptCookie(true)
                setAcceptThirdPartyCookies(wvInstance, true)
            }
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                allowFileAccess = false
                allowContentAccess = true
                useWideViewPort = true
                loadWithOverviewMode = true
                mediaPlaybackRequiresUserGesture = false
                mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                offscreenPreRaster = true
                userAgentString = "$userAgentString AudiobookServerAndroid/${BuildConfig.VERSION_NAME}"
            }
            addJavascriptInterface(jsBridge, "AudiobookNative")
            setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
                if (url.isNullOrBlank()) return@setDownloadListener
                val uri = runCatching { Uri.parse(url) }.getOrNull() ?: return@setDownloadListener
                if (isSameOriginHttpDownload(url, serverUrl)) {
                    val handled = runCatching {
                        val filename = resolveDownloadFilename(
                            url = url,
                            contentDisposition = contentDisposition,
                            mimeType = mimeType,
                        )
                        val apkDownload = isApkDownload(url, contentDisposition, mimeType)
                        var targetApkFile: File? = null
                        val request = DownloadManager.Request(uri).apply {
                            val cookie = CookieManager.getInstance().getCookie(url)
                            if (!cookie.isNullOrBlank()) {
                                addRequestHeader("Cookie", cookie)
                            }
                            if (!userAgent.isNullOrBlank()) {
                                addRequestHeader("User-Agent", userAgent)
                            }
                            if (!mimeType.isNullOrBlank()) {
                                setMimeType(mimeType)
                            } else if (apkDownload) {
                                setMimeType(APK_MIME_TYPE)
                            }
                            setTitle(filename)
                            setNotificationVisibility(
                                DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED,
                            )
                            val apkDir = if (apkDownload) {
                                this@MainActivity.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
                            } else {
                                null
                            }
                            if (apkDownload && apkDir != null) {
                                pruneStaleApkFiles(apkDir)
                                setDestinationInExternalFilesDir(
                                    this@MainActivity,
                                    Environment.DIRECTORY_DOWNLOADS,
                                    filename,
                                )
                                targetApkFile = File(apkDir, filename)
                            } else {
                                setDestinationInExternalPublicDir(
                                    Environment.DIRECTORY_DOWNLOADS,
                                    filename,
                                )
                            }
                        }
                        val dm = this@MainActivity.getSystemService(DownloadManager::class.java)
                            ?: return@runCatching false
                        val downloadId = dm.enqueue(request)
                        if (apkDownload) {
                            apkDownloadTracker.track(downloadId, filename, targetApkFile)
                        }
                        Toast.makeText(
                            this@MainActivity,
                            "Downloading $filename...",
                            Toast.LENGTH_SHORT,
                        ).show()
                        true
                    }.getOrDefault(false)
                    if (!handled) {
                        openExternalUrl(uri)
                    }
                } else {
                    openExternalUrl(uri)
                }
            }
            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(
                    webView: WebView?,
                    filePathCallback: ValueCallback<Array<Uri>>?,
                    fileChooserParams: FileChooserParams?,
                ): Boolean {
                    if (filePathCallback == null) return false
                    cancelPendingFileChooser()
                    pendingFilePathCallback = filePathCallback
                    return try {
                        val chooserIntent = createFileChooserIntent(fileChooserParams)
                        fileChooserLauncher.launch(chooserIntent)
                        true
                    } catch (_: ActivityNotFoundException) {
                        cancelPendingFileChooser()
                        true
                    } catch (_: Exception) {
                        cancelPendingFileChooser()
                        true
                    }
                }
            }
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView?,
                    request: WebResourceRequest?,
                ): WebResourceResponse? {
                    if (request != null && request.method.equals("GET", ignoreCase = true)) {
                        val reqUrl = request.url?.toString()
                        if (request.isForMainFrame && WebShellCache.isSpaNavigationUrl(reqUrl, serverUrl)) {
                            val isReload = WebShellCache.isReloadRequest(request.requestHeaders)
                            if (bypassShellCacheOnce || isReload || !hasActiveNetwork()) {
                                bypassShellCacheOnce = false
                                servedFromShellCacheThisLoad = false
                                return null
                            }
                            val cached = webShellCache.readCachedHtml(serverUrl)
                            if (cached != null && webAssetCache.hasAllShellAssets(serverUrl, cached)) {
                                servedFromShellCacheThisLoad = true
                                revalidateShellCacheInBackground(
                                    serverUrl = serverUrl,
                                    targetUrl = reqUrl!!,
                                    reloadIfChanged = true,
                                )
                                return WebResourceResponse(
                                    "text/html",
                                    "utf-8",
                                    200,
                                    "OK",
                                    mapOf("Cache-Control" to "no-cache"),
                                    ByteArrayInputStream(cached),
                                )
                            }
                            servedFromShellCacheThisLoad = false
                        } else if (!request.isForMainFrame && WebAssetCache.isCacheableAssetUrl(reqUrl, serverUrl)) {
                            val cachedAsset = webAssetCache.readCachedAsset(serverUrl, reqUrl!!)
                            if (cachedAsset != null) {
                                return WebResourceResponse(
                                    WebAssetCache.mimeTypeFor(reqUrl),
                                    "utf-8",
                                    200,
                                    "OK",
                                    mapOf("Cache-Control" to "public, max-age=31536000, immutable"),
                                    ByteArrayInputStream(cachedAsset),
                                )
                            }
                        } else if (!request.isForMainFrame) {
                            val coverBookId = WebCoverCache.extractSameOriginCoverBookId(reqUrl, serverUrl)
                            if (coverBookId != null && reqUrl != null) {
                                val cacheable = WebCoverCache.isCacheableCoverUrl(reqUrl, serverUrl)
                                if (cacheable) {
                                    val cachedCover = webCoverCache.readCachedCover(serverUrl, reqUrl)
                                    if (cachedCover != null) {
                                        return WebResourceResponse(
                                            WebCoverCache.detectImageMimeType(cachedCover),
                                            null,
                                            200,
                                            "OK",
                                            mapOf("Cache-Control" to "public, max-age=31536000, immutable"),
                                            ByteArrayInputStream(cachedCover),
                                        )
                                    }
                                }
                                val localCoverBytes = runCatching {
                                    app.downloadStore.getLocalCoverFile(coverBookId)?.readBytes()
                                }.getOrNull()?.takeIf { it.isNotEmpty() }
                                if (localCoverBytes != null) {
                                    return WebResourceResponse(
                                        WebCoverCache.detectImageMimeType(localCoverBytes),
                                        null,
                                        200,
                                        "OK",
                                        mapOf("Cache-Control" to "public, max-age=3600"),
                                        ByteArrayInputStream(localCoverBytes),
                                    )
                                }
                                if (hasActiveNetwork()) {
                                    val cookie = runCatching { CookieManager.getInstance().getCookie(reqUrl) }.getOrNull()
                                    val fetchedCover = app.apiClient.fetchImageBytesBlocking(reqUrl, cookie)
                                    if (fetchedCover != null) {
                                        if (cacheable) {
                                            webCoverCache.writeCachedCover(serverUrl, reqUrl, fetchedCover)
                                        }
                                        return WebResourceResponse(
                                            WebCoverCache.detectImageMimeType(fetchedCover),
                                            null,
                                            200,
                                            "OK",
                                            mapOf("Cache-Control" to "public, max-age=31536000, immutable"),
                                            ByteArrayInputStream(fetchedCover),
                                        )
                                    }
                                }
                            }
                        }
                    }
                    return super.shouldInterceptRequest(view, request)
                }

                override fun shouldOverrideUrlLoading(
                    view: WebView?,
                    request: WebResourceRequest?,
                ): Boolean {
                    val uri = request?.url ?: return false
                    val scheme = uri.scheme?.lowercase()
                    if (scheme != "http" && scheme != "https") {
                        return true
                    }
                    if (!request.isForMainFrame && !isTrustedServerOrigin(uri.toString(), serverUrl)) {
                        return true
                    }
                    if (shouldOpenInExternalBrowser(uri.toString(), serverUrl, request.isForMainFrame)) {
                        return openExternalUrl(uri)
                    }
                    return false
                }

                override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                    super.onPageStarted(view, url, favicon)
                    mainFrameLoadFailed = false
                    if (!url.isNullOrBlank()) {
                        lastWebUrl = url
                    }
                    synchronized(expandLock) {
                        webPageLoaded = false
                    }
                }

                override fun doUpdateVisitedHistory(view: WebView?, url: String?, isReload: Boolean) {
                    super.doUpdateVisitedHistory(view, url, isReload)
                    if (!url.isNullOrBlank()) {
                        lastWebUrl = url
                    }
                }

                override fun onPageCommitVisible(view: WebView?, url: String?) {
                    super.onPageCommitVisible(view, url)
                    if (mainFrameLoadFailed) return
                    webContentReady = true
                    syncUiState()
                    injectInsetsIntoWebView()
                    startMediaControllerAndSync()
                    if (shownResumeBitmap != null) {
                        view?.postOnAnimation {
                            view.postOnAnimation {
                                clearResumeSnapshot()
                            }
                        } ?: clearResumeSnapshot()
                    }
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    if (!shouldClearOfflineStateOnPageFinished(mainFrameLoadFailed)) {
                        servedFromShellCacheThisLoad = false
                        return
                    }
                    if (!url.isNullOrBlank()) {
                        lastWebUrl = url
                    }
                    webErrorMessage = null
                    webContentReady = true
                    showOfflineLibrary = false
                    syncUiState()
                    injectInsetsIntoWebView()
                    jsBridge.pushState(AudiobookMediaService.sharedStateFlow.value)
                    jsBridge.pushDownloads(app.downloadManager.getSnapshot())
                    consumePendingReloadDiagnostic()?.let { diagnostic ->
                        jsBridge.pushReloadDiagnostic(diagnostic)
                    }
                    val (hasPending, pendingBookId) = synchronized(expandLock) {
                        webPageLoaded = true
                        pendingExpandPlayer to if (pendingExpandPlayer) pendingExpandBookId else null
                    }
                    if (hasPending) {
                        jsBridge.pushOpenExpandedPlayer(pendingBookId)
                    }
                    if (!servedFromShellCacheThisLoad && WebShellCache.isSpaNavigationUrl(url, serverUrl)) {
                        revalidateShellCacheInBackground(
                            serverUrl = serverUrl,
                            targetUrl = url!!,
                            reloadIfChanged = false,
                        )
                    }
                    servedFromShellCacheThisLoad = false
                }

                override fun onReceivedError(
                    view: WebView?,
                    request: WebResourceRequest?,
                    error: WebResourceError?,
                ) {
                    if (request?.isForMainFrame == true) {
                        mainFrameLoadFailed = true
                        clearResumeSnapshot()
                        webContentReady = true
                        startMediaControllerAndSync()
                        if (app.downloadManager.getSnapshot().items.any { it.status == "downloaded" }) {
                            showOfflineLibrary = true
                        }
                        webErrorMessage = error?.description?.toString()
                            ?: "Unable to reach $serverUrl"
                        syncUiState()
                    }
                }

                override fun onReceivedHttpError(
                    view: WebView?,
                    request: WebResourceRequest?,
                    errorResponse: WebResourceResponse?,
                ) {
                    val statusCode = errorResponse?.statusCode ?: return
                    if (shouldShowConnectionErrorForHttpStatus(request?.isForMainFrame == true, statusCode)) {
                        mainFrameLoadFailed = true
                        clearResumeSnapshot()
                        webContentReady = true
                        startMediaControllerAndSync()
                        if (app.downloadManager.getSnapshot().items.any { it.status == "downloaded" }) {
                            showOfflineLibrary = true
                        }
                        webErrorMessage = "Server returned HTTP $statusCode for $serverUrl"
                        syncUiState()
                    }
                }

                override fun onReceivedSslError(
                    view: WebView?,
                    handler: SslErrorHandler?,
                    error: SslError?,
                ) {
                    handler?.cancel()
                    val failedUrl = error?.url
                    val isPrimaryFailure = !webContentReady ||
                        failedUrl.isNullOrBlank() ||
                        WebShellCache.isSpaNavigationUrl(failedUrl, serverUrl)
                    if (isPrimaryFailure) {
                        mainFrameLoadFailed = true
                        clearResumeSnapshot()
                        webContentReady = true
                        startMediaControllerAndSync()
                        if (app.downloadManager.getSnapshot().items.any { it.status == "downloaded" }) {
                            showOfflineLibrary = true
                        }
                        webErrorMessage = "SSL certificate error for $serverUrl"
                        syncUiState()
                    }
                }

                override fun onRenderProcessGone(
                    view: WebView?,
                    detail: RenderProcessGoneDetail?,
                ): Boolean {
                    val didCrash = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        detail?.didCrash() == true
                    } else {
                        false
                    }
                    recordPendingReloadDiagnostic(
                        cause = "WebView renderer killed by OS",
                        detail = if (didCrash) {
                            "Renderer process crashed (didCrash=true)"
                        } else {
                            "Killed by Android memory manager (OOM/LMK)"
                        },
                    )
                    pendingRestoreUrl = lastWebUrl ?: view?.url ?: savedServerUrl
                    if (webView === view) {
                        webView = null
                    }
                    (view?.parent as? ViewGroup)?.removeView(view)
                    view?.destroy()
                    webContentReady = false
                    hasAppliedInsets = false
                    bypassShellCacheOnce = true
                    webViewLoadTracker = WebViewLoadTracker()
                    if (shouldStartInOfflineLibrary(showServerSetup, savedServerUrl, hasActiveNetwork())) {
                        clearResumeSnapshot()
                        showOfflineLibrary = true
                        webContentReady = true
                        startMediaControllerAndSync()
                    } else {
                        val url = savedServerUrl
                        if (!needsComposeOverlay() && !url.isNullOrBlank()) {
                            ensureWebViewAttached(url, forceRecreate = true)
                        }
                    }
                    syncUiState()
                    return true
                }
            }
            webView = this
            hasAppliedInsets = false
            webViewLoadTracker = WebViewLoadTracker(
                loadedServerUrl = serverUrl,
                loadedReloadKey = reloadKey,
            )
            val stateBundle = pendingWebViewState
            pendingWebViewState = null
            val restored = stateBundle?.let { restoreState(it) }
            if (restored == null || restored.size == 0) {
                val restoreUrl = pendingRestoreUrl?.takeIf { it.isNotBlank() }
                pendingRestoreUrl = null
                loadUrl(restoreUrl ?: serverUrl)
            } else {
                pendingRestoreUrl = null
            }
        }
    }

    @androidx.compose.runtime.Composable
    private fun ConnectionErrorOverlay(
        errorMessage: String,
        hasDownloads: Boolean,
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
                    colors = ButtonDefaults.buttonColors(
                        containerColor = theme.accent,
                        contentColor = theme.onAccent,
                    ),
                ) {
                    Text("Retry")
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

    private fun showResumeSnapshotOverlay(bitmap: Bitmap) {
        val overlay = snapshotOverlayView ?: return
        shownResumeBitmap = bitmap
        overlay.setImageBitmap(bitmap)
        overlay.visibility = View.VISIBLE
    }

    private fun clearResumeSnapshot() {
        dismissSnapshotRunnable?.let { mainHandler.removeCallbacks(it) }
        dismissSnapshotRunnable = null
        snapshotCaptureInFlight = false
        capturedResumeBitmap = null
        shownResumeBitmap = null
        snapshotOverlayView?.apply {
            visibility = View.GONE
            setImageDrawable(null)
        }
    }

    private fun cancelResumeSnapshotDismissal() {
        dismissSnapshotRunnable?.let { mainHandler.removeCallbacks(it) }
        dismissSnapshotRunnable = null
    }

    private fun scheduleResumeSnapshotDismissal(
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

    private fun recordPendingReloadDiagnostic(cause: String, detail: String? = null) {
        synchronized(reloadDiagnosticLock) {
            pendingReloadDiagnostic = ReloadDiagnosticDto(
                cause = cause,
                detail = detail,
                source = "android",
                timestampMs = System.currentTimeMillis(),
            )
        }
    }

    private fun consumePendingReloadDiagnostic(): ReloadDiagnosticDto? {
        synchronized(reloadDiagnosticLock) {
            val current = pendingReloadDiagnostic
            pendingReloadDiagnostic = null
            return current
        }
    }

    private fun pushLiveReloadDiagnostic(cause: String, detail: String? = null) {
        if (!::jsBridge.isInitialized) return
        jsBridge.pushReloadDiagnostic(
            ReloadDiagnosticDto(
                cause = cause,
                detail = detail,
                source = "android",
                timestampMs = System.currentTimeMillis(),
            )
        )
    }

    private fun captureResumeSnapshot(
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
            Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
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
                            capturedResumeBitmap = bitmap
                            if (showImmediately || isActivityStopped) {
                                showResumeSnapshotOverlay(bitmap)
                            }
                        }
                    }
                    finish()
                },
                mainHandler,
            )
        }.onFailure {
            if (token == pendingSnapshotToken) {
                snapshotCaptureInFlight = false
            }
            finish()
        }
    }

    private fun readSystemBarInsets(insets: WindowInsetsCompat): Pair<Int, Int> {
        val bars = insets.getInsets(
            WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
        )
        val density = resources.displayMetrics.density.coerceAtLeast(1f)
        val topPx = ceil(bars.top / density).toInt()
        val bottomPx = ceil(bars.bottom / density).toInt()
        return topPx to bottomPx
    }

    private fun handleApkDownloadComplete(downloadId: Long, tracked: TrackedApkDownload) {
        val dm = getSystemService(DownloadManager::class.java) ?: return
        val status = runCatching {
            val query = DownloadManager.Query().setFilterById(downloadId)
            dm.query(query)?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val idx = cursor.getColumnIndex(DownloadManager.COLUMN_STATUS)
                    if (idx >= 0) cursor.getInt(idx) else null
                } else {
                    null
                }
            }
        }.getOrNull()

        when (status) {
            DownloadManager.STATUS_SUCCESSFUL -> {
                val localFile = tracked.localFile?.takeIf { it.exists() && it.length() > 0L }
                val fallbackUri = if (localFile == null) {
                    runCatching { dm.getUriForDownloadedFile(downloadId) }.getOrNull()
                } else {
                    null
                }
                if (localFile != null || fallbackUri != null) {
                    requestApkInstall(localFile, fallbackUri)
                } else {
                    Toast.makeText(
                        this,
                        "Downloaded ${tracked.filename}, but could not locate APK file",
                        Toast.LENGTH_SHORT,
                    ).show()
                }
            }

            DownloadManager.STATUS_FAILED -> {
                Toast.makeText(
                    this,
                    "Failed to download ${tracked.filename}",
                    Toast.LENGTH_SHORT,
                ).show()
            }
        }
    }

    private fun consumePendingApkTarget(): Pair<File?, Uri?> {
        val file = pendingInstallApkPath?.let { File(it) }
        val uri = pendingInstallApkUri?.let { runCatching { Uri.parse(it) }.getOrNull() }
        clearPendingApkInstall()
        return file to uri
    }

    private fun clearPendingApkInstall() {
        pendingInstallApkPath = null
        pendingInstallApkUri = null
    }

    private fun requestApkInstall(apkFile: File?, fallbackUri: Uri?) {
        val action = decideApkInstallAction(
            canRequestPackageInstalls = packageManager.canRequestPackageInstalls(),
            isActivityForeground = lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED),
        )
        when (action) {
            ApkInstallAction.LAUNCH_INSTALLER -> {
                launchApkInstaller(apkFile, fallbackUri)
            }

            ApkInstallAction.DEFER_UNTIL_RESUME -> {
                pendingInstallApkPath = apkFile?.absolutePath
                pendingInstallApkUri = fallbackUri?.toString()
            }

            ApkInstallAction.REQUEST_UNKNOWN_SOURCES_PERMISSION -> {
                pendingInstallApkPath = apkFile?.absolutePath
                pendingInstallApkUri = fallbackUri?.toString()
                awaitingUnknownSourcesResult = true
                Toast.makeText(
                    this,
                    "Allow installing unknown apps to update",
                    Toast.LENGTH_LONG,
                ).show()
                runCatching {
                    unknownSourcesPermissionLauncher.launch(
                        createUnknownAppSourcesSettingsIntent(packageName),
                    )
                }.onFailure {
                    awaitingUnknownSourcesResult = false
                    clearPendingApkInstall()
                    Toast.makeText(
                        this,
                        "Unable to open install permission settings",
                        Toast.LENGTH_SHORT,
                    ).show()
                }
            }
        }
    }

    private fun launchApkInstaller(apkFile: File?, fallbackUri: Uri?) {
        val apkUri = if (apkFile != null && apkFile.exists() && apkFile.length() > 0L) {
            runCatching {
                FileProvider.getUriForFile(
                    this,
                    "${BuildConfig.APPLICATION_ID}.fileprovider",
                    apkFile,
                )
            }.getOrNull()
        } else {
            fallbackUri
        }
        if (apkUri == null) {
            Toast.makeText(this, "Unable to open downloaded APK", Toast.LENGTH_SHORT).show()
            return
        }
        runCatching {
            startActivity(createApkInstallIntent(apkUri))
        }.onFailure {
            Toast.makeText(this, "Unable to launch package installer", Toast.LENGTH_SHORT).show()
        }
    }

    private fun launchExternalIntent(uri: Uri): Boolean {
        return try {
            val intent = Intent(Intent.ACTION_VIEW, uri).apply {
                addCategory(Intent.CATEGORY_BROWSABLE)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(intent)
            true
        } catch (_: ActivityNotFoundException) {
            clearResumeSnapshot()
            false
        }
    }

    private fun openExternalUrl(uri: Uri): Boolean {
        val wv = webView ?: return launchExternalIntent(uri)
        if (!wv.isAttachedToWindow) {
            return launchExternalIntent(uri)
        }
        wv.postOnAnimation {
            wv.postOnAnimation {
                captureResumeSnapshot(showImmediately = true) {
                    launchExternalIntent(uri)
                }
            }
        }
        return true
    }

    private fun openImageExternally(rawUrl: String, title: String?) {
        val activeServerUrl = app.serverConfigStore.serverUrl
        val targetUrl = resolveCoverUrl(rawUrl, activeServerUrl)
        if (targetUrl == null) {
            Toast.makeText(this, "Unable to open cover image", Toast.LENGTH_SHORT).show()
            return
        }

        if (!isTrustedServerOrigin(targetUrl, activeServerUrl)) {
            val parsedUri = runCatching { Uri.parse(targetUrl) }.getOrNull()
            if (parsedUri == null || !openExternalUrl(parsedUri)) {
                Toast.makeText(this, "Unable to open cover image", Toast.LENGTH_SHORT).show()
            }
            return
        }

        val serverUrl = activeServerUrl ?: return
        lifecycleScope.launch(Dispatchers.IO) {
            var bytes = webCoverCache.readCachedCover(serverUrl, targetUrl)
            if (bytes == null && hasActiveNetwork()) {
                val cookie = runCatching { CookieManager.getInstance().getCookie(targetUrl) }.getOrNull()
                val fetched = app.apiClient.fetchImageBytesBlocking(targetUrl, cookie)
                if (fetched != null) {
                    if (WebCoverCache.isCacheableCoverUrl(targetUrl, serverUrl)) {
                        webCoverCache.writeCachedCover(serverUrl, targetUrl, fetched)
                    }
                    bytes = fetched
                }
            }
            if (bytes == null) {
                val bookId = WebCoverCache.extractSameOriginCoverBookId(targetUrl, serverUrl)
                if (bookId != null) {
                    bytes = runCatching {
                        app.downloadStore.getLocalCoverFile(bookId)?.readBytes()
                    }.getOrNull()?.takeIf { it.isNotEmpty() }
                }
            }

            if (bytes == null) {
                withContext(Dispatchers.Main) {
                    Toast.makeText(this@MainActivity, "Unable to load cover image", Toast.LENGTH_SHORT).show()
                }
                return@launch
            }

            val written = runCatching { writeSharedCoverFile(cacheDir, bytes, title) }.getOrNull()
            withContext(Dispatchers.Main) {
                if (written == null || isFinishing || isDestroyed) {
                    if (!isFinishing && !isDestroyed) {
                        Toast.makeText(this@MainActivity, "Unable to open cover image", Toast.LENGTH_SHORT).show()
                    }
                    return@withContext
                }
                val (sharedFile, mimeType) = written
                val contentUri = runCatching {
                    FileProvider.getUriForFile(
                        this@MainActivity,
                        "${BuildConfig.APPLICATION_ID}.fileprovider",
                        sharedFile,
                    )
                }.getOrNull()
                if (contentUri == null) {
                    Toast.makeText(this@MainActivity, "Unable to open cover image", Toast.LENGTH_SHORT).show()
                    return@withContext
                }

                val viewIntent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(contentUri, mimeType)
                    clipData = ClipData.newRawUri("cover", contentUri)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                val launchViewer = {
                    try {
                        startActivity(viewIntent)
                    } catch (_: ActivityNotFoundException) {
                        clearResumeSnapshot()
                        Toast.makeText(
                            this@MainActivity,
                            "No app found to view this image",
                            Toast.LENGTH_SHORT,
                        ).show()
                    }
                }
                val wv = webView
                if (wv == null || !wv.isAttachedToWindow) {
                    launchViewer()
                } else {
                    wv.postOnAnimation {
                        wv.postOnAnimation {
                            captureResumeSnapshot(showImmediately = true) {
                                launchViewer()
                            }
                        }
                    }
                }
            }
        }
    }

    private fun updateBottomChromeHeightInset(view: View) {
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

    private fun injectInsetsIntoWebView() {
        val wv = webView ?: return
        if (insetTopPx == 0 && insetBottomPx == 0) {
            ViewCompat.getRootWindowInsets(window.decorView)?.let { rootInsets ->
                val (topPx, bottomPx) = readSystemBarInsets(rootInsets)
                insetTopPx = topPx
                insetBottomPx = bottomPx
            }
        }
        hasAppliedInsets = true
        val effectiveBottomPx = if (imeVisible) 0 else insetBottomPx
        val effectiveBottomChromeCssPx = if (imeVisible) 0 else bottomChromeHeightCssPx
        wv.post {
            wv.evaluateJavascript(
                "document.documentElement.style.setProperty('--native-inset-top', '${insetTopPx}px');" +
                    "document.documentElement.style.setProperty('--native-inset-bottom', '${effectiveBottomPx}px');" +
                    "document.documentElement.style.setProperty('--native-bottom-chrome-height', '${effectiveBottomChromeCssPx}px');",
                null,
            )
        }
    }

    companion object {
        private const val APP_BACKGROUND_COLOR = 0xFF0C0A09.toInt()
        private const val INITIAL_WEB_LOAD_TIMEOUT_MS = 6_000L
        private const val STATE_WEBVIEW_BUNDLE = "webview_state_bundle"
        private const val STATE_LAST_WEB_URL = "last_web_url"
        private const val STATE_PENDING_INSTALL_APK_PATH = "pending_install_apk_path"
        private const val STATE_PENDING_INSTALL_APK_URI = "pending_install_apk_uri"
        private const val STATE_OFFLINE_PLAYER_EXPANDED = "offline_player_expanded"
        private const val STATE_PLAYER_EXPANDED = "player_expanded"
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
): Boolean = !needsComposeOverlay && ((playerExpanded && hasActiveBook) || moreSheetOpen)

internal fun shouldPreserveTransientPlayerState(
    incomingBookId: String?,
    miniPlayerOpen: Boolean,
    currentBookId: String?,
): Boolean = incomingBookId == null && miniPlayerOpen && currentBookId != null

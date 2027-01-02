package com.audiobookserver.app.ui

import android.webkit.ValueCallback
import android.webkit.WebView
import androidx.media3.session.MediaController
import androidx.media3.session.SessionCommand
import com.audiobookserver.app.data.ApiClient
import com.audiobookserver.app.data.AuthTokenStore
import com.audiobookserver.app.data.BookDownloadManager
import com.audiobookserver.app.data.DownloadProgressUpdateDto
import com.audiobookserver.app.data.DownloadStore
import com.audiobookserver.app.data.DownloadsSnapshotDto
import com.audiobookserver.app.data.NativePlayerStateSnapshot
import com.audiobookserver.app.data.OfflineSyncStore
import com.audiobookserver.app.data.ServerConfigStore
import com.audiobookserver.app.data.TokenRefreshResult
import com.audiobookserver.app.media.AudiobookMediaService
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import io.mockk.slot
import io.mockk.verify
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class AudiobookJsBridgeTest {

    private val testDispatcher = UnconfinedTestDispatcher()

    @Before
    fun setUp() {
        Dispatchers.setMain(testDispatcher)
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    private fun createBridge(
        webViewProvider: () -> WebView? = { null },
        activeServerIdProvider: () -> String = { "server-1" },
        authTokenStore: AuthTokenStore = mockk(relaxed = true),
        apiClient: ApiClient = mockk(relaxed = true),
        downloadManager: BookDownloadManager = mockk(relaxed = true),
        downloadStore: DownloadStore = mockk(relaxed = true),
        offlineSyncStore: OfflineSyncStore = mockk(relaxed = true),
        controller: MediaController? = null,
        serverConfigStore: ServerConfigStore? = null,
        onPreferencesUpdated: () -> Unit = {},
        onOpenServerSettings: () -> Unit = {},
        onStartSsoLogin: (String) -> Unit = {},
        onCrossUserSignIn: (String) -> Unit = {},
        onAuthCleared: () -> Unit = {},
        currentPageUrlProvider: (() -> String?)? = { "https://books.example.com/" },
        expectedServerUrlProvider: (() -> String?)? = { "https://books.example.com" },
    ): AudiobookJsBridge = AudiobookJsBridge(
        scope = CoroutineScope(SupervisorJob() + testDispatcher),
        webViewProvider = webViewProvider,
        authDeps = BridgeAuthDeps(
            authTokenStoreProvider = { authTokenStore },
            apiClientProvider = { apiClient },
            onStartSsoLogin = onStartSsoLogin,
            onCrossUserSignIn = onCrossUserSignIn,
            onAuthCleared = onAuthCleared,
            currentPageUrlProvider = currentPageUrlProvider,
            expectedServerUrlProvider = expectedServerUrlProvider,
        ),
        playbackDeps = BridgePlaybackDeps(
            controllerProvider = { controller },
            downloadManagerProvider = { downloadManager },
            downloadStoreProvider = { downloadStore },
            offlineSyncStoreProvider = { offlineSyncStore },
            onPreferencesUpdated = onPreferencesUpdated,
        ),
        serverDeps = BridgeServerDeps(
            activeServerIdProvider = activeServerIdProvider,
            serverConfigStoreProvider = serverConfigStore?.let { { it } },
            onOpenServerSettings = onOpenServerSettings,
        ),
        chromeDeps = BridgeChromeDeps(),
    )

    private fun createMockWebView(capturedJs: MutableList<String>, callbackResult: String? = "true"): WebView {
        val wv = mockk<WebView>(relaxed = true)
        every { wv.post(any()) } answers {
            firstArg<Runnable>().run()
            true
        }
        every { wv.evaluateJavascript(any(), any()) } answers {
            capturedJs.add(firstArg<String>())
            secondArg<ValueCallback<String>?>()?.onReceiveValue(callbackResult)
        }
        return wv
    }

    @Test
    fun `isAndroid returns true and activeServerId delegates to provider`() {
        val bridge = createBridge()
        assertTrue(bridge.isAndroid())
        assertEquals("server-1", bridge.getActiveServerId())
    }

    @Test
    fun `setAuthTokens persists valid payload and ignores malformed JSON`() {
        val authStore = mockk<AuthTokenStore>(relaxed = true)
        val bridge = createBridge(authTokenStore = authStore)

        bridge.setAuthTokens(
            """{"accessToken":"acc-1","refreshToken":"ref-1","sessionId":"sess-1","username":"alice","role":"admin"}"""
        )

        verify(exactly = 1) {
            authStore.saveTokens(
                accessToken = "acc-1",
                refreshToken = "ref-1",
                sessionId = "sess-1",
                username = "alice",
                role = "admin",
                serverId = "server-1",
            )
        }

        // Malformed JSON should not throw or invoke saveTokens again
        bridge.setAuthTokens("{not-valid-json")
        verify(exactly = 1) {
            authStore.saveTokens(any(), any(), any(), any(), any(), any())
        }
    }

    @Test
    fun `clearAuth clears authTokenStore, cancels active downloads, and preserves last signed-in owner`() {
        val authStore = mockk<AuthTokenStore>(relaxed = true)
        every { authStore.usernameForServer("server-1") } returns "alice"
        val downloadManager = mockk<BookDownloadManager>(relaxed = true)
        val serverConfigStore = mockk<ServerConfigStore>(relaxed = true)
        every { serverConfigStore.getLastSignedInUsername("server-1") } returns null
        var clearedCalls = 0
        val bridge = createBridge(
            authTokenStore = authStore,
            downloadManager = downloadManager,
            serverConfigStore = serverConfigStore,
            onAuthCleared = { clearedCalls++ },
        )

        bridge.clearAuth()

        verify(exactly = 1) { serverConfigStore.setLastSignedInUsername("server-1", "alice") }
        verify(exactly = 1) { downloadManager.cancelAllActiveDownloads() }
        verify(exactly = 1) { authStore.clear() }
        assertEquals(1, clearedCalls)
    }

    @Test
    fun `setAuthTokens wipes offlineSyncStore and triggers onCrossUserSignIn when user changes on same serverId`() {
        val authStore = mockk<AuthTokenStore>(relaxed = true)
        every { authStore.usernameForServer("server-1") } returns null
        val offlineSyncStore = mockk<OfflineSyncStore>(relaxed = true)
        val serverConfigStore = mockk<ServerConfigStore>(relaxed = true)
        every {
            serverConfigStore.reconcileSignedInUsername("server-1", "bob", null)
        } returns true

        val events = mutableListOf<String>()
        every { offlineSyncStore.deleteForServer("server-1") } answers {
            events.add("wipeQueue")
        }
        every {
            authStore.saveTokens(any(), any(), any(), any(), any(), any())
        } answers {
            events.add("saveTokens")
        }
        var crossUserServerId: String? = null

        val bridge = createBridge(
            authTokenStore = authStore,
            offlineSyncStore = offlineSyncStore,
            serverConfigStore = serverConfigStore,
            onCrossUserSignIn = {
                crossUserServerId = it
                events.add("onCrossUserSignIn:$it")
            },
        )

        bridge.setAuthTokens(
            """{"accessToken":"bob-acc","refreshToken":"bob-ref","sessionId":"s2","username":"bob","role":"user"}"""
        )

        assertEquals(listOf("wipeQueue", "saveTokens", "onCrossUserSignIn:server-1"), events)
        assertEquals("server-1", crossUserServerId)
        verify(exactly = 1) { serverConfigStore.clearBookAudioOverridesForServer("server-1") }
        verify(exactly = 1) { serverConfigStore.clearPlaybackStateForServer("server-1") }
    }

    @Test
    fun `H19 isCurrentOriginTrusted fails closed when expectedServerUrlProvider is missing`() {
        val bridge = createBridge(
            currentPageUrlProvider = { "https://evil.example.com/" },
            expectedServerUrlProvider = null,
        )
        assertTrue(!bridge.isCurrentOriginTrusted())
        assertEquals("", bridge.getDownloadsJson())
        assertEquals("", bridge.getDownloadedBookJson("book-1"))
    }

    @Test
    fun `updatePreferences skips stale WebView payload when pending native preferences exist`() {
        val offlineSyncStore = mockk<OfflineSyncStore>(relaxed = true)
        every { offlineSyncStore.getPendingPreferences() } returns mockk(relaxed = true)
        val serverConfigStore = mockk<ServerConfigStore>(relaxed = true)
        var updatedCount = 0
        val bridge = createBridge(
            offlineSyncStore = offlineSyncStore,
            serverConfigStore = serverConfigStore,
            onPreferencesUpdated = { updatedCount++ },
        )

        bridge.updatePreferences("""{"defaultPlaybackRate":1.0}""")

        assertEquals(0, updatedCount)
        verify(exactly = 0) { serverConfigStore.defaultPlaybackRate = any() }
    }

    @Test
    fun `updatePreferences ignores malformed JSON without throwing`() {
        val offlineSyncStore = mockk<OfflineSyncStore>(relaxed = true)
        every { offlineSyncStore.getPendingPreferences() } returns null
        var updatedCount = 0
        val bridge = createBridge(
            offlineSyncStore = offlineSyncStore,
            onPreferencesUpdated = { updatedCount++ },
        )

        bridge.updatePreferences("{bad-json")
        assertEquals(0, updatedCount)
    }

    @Test
    fun `sanitizeBookLoudnessLufs rejects WebView null-to-zero coercion and out-of-range LUFS`() {
        val sanitize = com.audiobookserver.app.media.SpeechAudioProcessor.Companion::sanitizeBookLoudnessLufs
        assertTrue(sanitize(0.0).isNaN())
        assertTrue(sanitize(1.5).isNaN())
        assertTrue(sanitize(-70.0).isNaN())
        assertTrue(sanitize(Double.NaN).isNaN())
        assertTrue(sanitize(Double.NEGATIVE_INFINITY).isNaN())
        assertEquals(-18.5, sanitize(-18.5), 0.0001)
        assertEquals(-0.5, sanitize(-0.5), 0.0001)
    }

    @Test
    fun `sensitive bridge methods reject calls from untrusted WebView origins (M16)`() {
        val authStore = mockk<AuthTokenStore>(relaxed = true)
        every { authStore.username } returns "alice"
        var currentUrl: String? = "https://evil.attacker.example/phish"
        val bridge = createBridge(
            authTokenStore = authStore,
            currentPageUrlProvider = { currentUrl },
            expectedServerUrlProvider = { "https://books.example.com" },
        )

        // Untrusted origin is blocked
        assertEquals(null, bridge.getActiveUsername())
        bridge.setAuthTokens(
            """{"accessToken":"acc-1","refreshToken":"ref-1","sessionId":"s1","username":"alice","role":"admin"}"""
        )
        bridge.clearAuth()
        verify(exactly = 0) { authStore.saveTokens(any(), any(), any(), any(), any(), any()) }
        verify(exactly = 0) { authStore.clear() }

        // Trusted same-origin URL succeeds
        currentUrl = "https://books.example.com/books/123"
        assertEquals("alice", bridge.getActiveUsername())
        bridge.setAuthTokens(
            """{"accessToken":"acc-1","refreshToken":"ref-1","sessionId":"s1","username":"alice","role":"admin"}"""
        )
        verify(exactly = 1) { authStore.saveTokens("acc-1", "ref-1", "s1", "alice", "admin", "server-1") }
    }

    @Test
    fun `updatePreferences applies valid fields, explicit null tone resets, and notifies service`() {
        val offlineSyncStore = mockk<OfflineSyncStore>(relaxed = true)
        every { offlineSyncStore.getPendingPreferences() } returns null
        val serverConfigStore = mockk<ServerConfigStore>(relaxed = true)
        val controller = mockk<MediaController>(relaxed = true)
        var updatedCount = 0
        val bridge = createBridge(
            offlineSyncStore = offlineSyncStore,
            controller = controller,
            serverConfigStore = serverConfigStore,
            onPreferencesUpdated = { updatedCount++ },
        )

        bridge.updatePreferences(
            """{
                "defaultPlaybackRate": 1.25,
                "rewindSec": 15,
                "forwardSec": 45,
                "defaultVolumeBoostDb": 6,
                "autoNormalizeEnabled": false,
                "drcEnabled": true,
                "eqPreset": "custom",
                "eqBands": [1.0, 2.0, 0.0, -1.0, 0.5],
                "sleepTimerResetToneLoudness": null
            }"""
        )

        verify(exactly = 1) { serverConfigStore.defaultPlaybackRate = 1.25f }
        verify(exactly = 1) { serverConfigStore.rewindSec = 15 }
        verify(exactly = 1) { serverConfigStore.forwardSec = 45 }
        verify(exactly = 1) { serverConfigStore.defaultVolumeBoostDb = 6 }
        verify(exactly = 1) { serverConfigStore.defaultAutoNormalizeEnabled = false }
        verify(exactly = 1) { serverConfigStore.defaultDrcEnabled = true }
        verify(exactly = 1) { serverConfigStore.defaultEqPreset = "custom" }
        verify(exactly = 1) {
            serverConfigStore.defaultEqBandsJson = "[1.0, 2.0, 0.0, -1.0, 0.5]"
        }
        verify(exactly = 1) { serverConfigStore.sleepTimerResetToneLoudness = null }
        assertEquals(1, updatedCount)

        val cmdSlot = slot<SessionCommand>()
        verify(exactly = 1) { controller.sendCustomCommand(capture(cmdSlot), any()) }
        assertEquals(AudiobookMediaService.CMD_UPDATE_PREFS, cmdSlot.captured.customAction)
    }

    @Test
    fun `DSP controls clamp volume boost and dispatch MediaController custom commands`() {
        val serverConfigStore = mockk<ServerConfigStore>(relaxed = true)
        val controller = mockk<MediaController>(relaxed = true)
        val bridge = createBridge(
            controller = controller,
            serverConfigStore = serverConfigStore,
        )

        bridge.setVolumeBoost(25)
        verify(exactly = 1) { serverConfigStore.volumeBoostDb = 12 }

        bridge.setAudioLeveling(true, -18.0, -1.0)
        verify(exactly = 1) { serverConfigStore.autoNormalizeEnabled = true }

        bridge.setDrcEnabled(true)
        verify(exactly = 1) { serverConfigStore.drcEnabled = true }

        bridge.setAudioEq("vocal_clarity", "[0,1,2,1,0]")
        verify(exactly = 1) { serverConfigStore.eqPreset = "vocal_clarity" }

        val actions = mutableListOf<SessionCommand>()
        verify(exactly = 4) { controller.sendCustomCommand(capture(actions), any()) }
        assertEquals(
            listOf(
                AudiobookMediaService.CMD_SET_VOLUME_BOOST,
                AudiobookMediaService.CMD_SET_AUDIO_LEVELING,
                AudiobookMediaService.CMD_SET_DRC_ENABLED,
                AudiobookMediaService.CMD_SET_AUDIO_EQ,
            ),
            actions.map { it.customAction }
        )
    }

    @Test
    fun `transport and bookmark commands forward to MediaController`() {
        val controller = mockk<MediaController>(relaxed = true)
        val bridge = createBridge(controller = controller)

        bridge.nextTrack()
        bridge.prevTrack()
        bridge.jumpToBookmark(1, 120.0, "Chapter 3", true)
        bridge.returnFromBookmark()
        bridge.stayAtBookmarkPosition()

        val actions = mutableListOf<SessionCommand>()
        verify(exactly = 5) { controller.sendCustomCommand(capture(actions), any()) }
        assertEquals(
            listOf(
                AudiobookMediaService.CMD_NEXT_TRACK,
                AudiobookMediaService.CMD_PREV_TRACK,
                AudiobookMediaService.CMD_JUMP_TO_BOOKMARK,
                AudiobookMediaService.CMD_RETURN_FROM_BOOKMARK,
                AudiobookMediaService.CMD_STAY_AT_BOOKMARK,
            ),
            actions.map { it.customAction }
        )
    }

    @Test
    fun `origin-guarded download, settings, SSO, and refreshAuth methods enforce origin check`() {
        val apiClient = mockk<ApiClient>(relaxed = true)
        coEvery { apiClient.refreshTokensDetailed(force = false) } returns TokenRefreshResult.OK
        val downloadManager = mockk<BookDownloadManager>(relaxed = true)
        val capturedJs = mutableListOf<String>()
        val wv = createMockWebView(capturedJs)
        var settingsOpened = 0
        var ssoSlug: String? = null
        var currentUrl: String? = "https://untrusted.example/page"

        val bridge = createBridge(
            webViewProvider = { wv },
            apiClient = apiClient,
            downloadManager = downloadManager,
            onOpenServerSettings = { settingsOpened++ },
            onStartSsoLogin = { ssoSlug = it },
            currentPageUrlProvider = { currentUrl },
            expectedServerUrlProvider = { "https://books.example.com" },
        )

        // Blocked on untrusted origin
        bridge.deleteDownload("book-1")
        bridge.openServerSettings()
        bridge.startSsoLogin("authentik")
        bridge.refreshAuth("req-1")
        verify(exactly = 0) { downloadManager.deleteDownload(any()) }
        coVerify(exactly = 0) { apiClient.refreshTokensDetailed(any(), any()) }
        assertTrue(capturedJs.isEmpty())
        assertEquals(0, settingsOpened)
        assertEquals(null, ssoSlug)

        // Allowed on trusted origin
        currentUrl = "https://books.example.com/settings"
        bridge.deleteDownload("book-1")
        bridge.openServerSettings()
        bridge.startSsoLogin("authentik")
        bridge.refreshAuth("req-2")
        verify(exactly = 1) { downloadManager.deleteDownload("book-1") }
        coVerify(exactly = 1) { apiClient.refreshTokensDetailed(force = false) }
        assertEquals(1, capturedJs.size)
        assertTrue(capturedJs[0].contains("__onAudiobookNativeRefreshResult(\"req-2\", true, \"ok\")"))
        assertEquals(1, settingsOpened)
        assertEquals("authentik", ssoSlug)
    }

    @Test
    fun `refreshAuth delivers unauthorized and transient_error callbacks and drops stale server-switch results`() {
        val capturedJs = mutableListOf<String>()
        val wv = createMockWebView(capturedJs)
        val apiClient = mockk<ApiClient>(relaxed = true)
        var activeServer = "server-1"
        val bridge = createBridge(
            webViewProvider = { wv },
            activeServerIdProvider = { activeServer },
            apiClient = apiClient,
        )

        coEvery { apiClient.refreshTokensDetailed(force = false) } returns TokenRefreshResult.UNAUTHORIZED
        bridge.refreshAuth("req-unauth")
        assertTrue(capturedJs.any { it.contains("__onAudiobookNativeRefreshResult(\"req-unauth\", false, \"unauthorized\")") })
        assertTrue(capturedJs.any { it.contains("__onAudiobookNativeAuthExpired") })

        capturedJs.clear()
        coEvery { apiClient.refreshTokensDetailed(force = false) } returns TokenRefreshResult.TRANSIENT_ERROR
        bridge.refreshAuth("req-transient")
        assertEquals(1, capturedJs.size)
        assertTrue(capturedJs[0].contains("__onAudiobookNativeRefreshResult(\"req-transient\", false, \"transient_error\")"))

        // Server switches while refresh is in flight -> callback must be suppressed
        capturedJs.clear()
        coEvery { apiClient.refreshTokensDetailed(force = false) } answers {
            activeServer = "server-2"
            TokenRefreshResult.UNAUTHORIZED
        }
        bridge.refreshAuth("req-stale")
        assertTrue("Stale server-switch refresh callback must be dropped", capturedJs.isEmpty())
    }

    @Test
    fun `pushState, pushDownloads, pushDownloadProgress fallback, pushOpenExpandedPlayer, pushNavigate, and pushReloadDiagnostic evaluate expected JS`() {
        val capturedJs = mutableListOf<String>()
        val wv = createMockWebView(capturedJs, callbackResult = "false")
        var fallbackCalls = 0
        val bridge = createBridge(webViewProvider = { wv })

        bridge.pushState(NativePlayerStateSnapshot(bookId = "book-1", isPlaying = true))
        bridge.pushDownloads(DownloadsSnapshotDto(items = emptyList(), totalBytes = 0, availableBytes = 1024, pendingSyncCount = 0))
        bridge.pushDownloadProgress(
            DownloadProgressUpdateDto(
                bookId = "book-1",
                bytesDownloaded = 50,
                totalBytes = 100,
            ),
            onUnsupportedFallback = { fallbackCalls++ },
        )
        bridge.pushOpenExpandedPlayer("book-1")
        bridge.pushNavigate("/library")
        bridge.pushReloadDiagnostic(ReloadDiagnosticDto(cause = "test", detail = "d", source = "android", timestampMs = 1L))

        assertEquals(1, fallbackCalls)
        assertTrue(capturedJs.any { it.contains("__onAudiobookNativeState(") })
        assertTrue(capturedJs.any { it.contains("__onAudiobookNativeDownloads(") })
        assertTrue(capturedJs.any { it.contains("__onAudiobookNativeDownloadProgress(") })
        assertTrue(capturedJs.any { it.contains("__onAudiobookNativeExpandPlayer(") })
        assertTrue(capturedJs.any { it.contains("__onAudiobookNativeNavigate(\"/library\")") })
        assertTrue(capturedJs.any { it.contains("__onAudiobookNativeReloadDiagnostic(") })
    }

    @Test
    fun `playback, preference, and UI command methods block untrusted origins like about_blank and data URLs`() {
        val controller = mockk<MediaController>(relaxed = true)
        val serverConfigStore = mockk<ServerConfigStore>(relaxed = true)
        var currentUrl: String? = "about:blank"
        var prefsUpdated = 0

        val bridge = createBridge(
            controller = controller,
            serverConfigStore = serverConfigStore,
            onPreferencesUpdated = { prefsUpdated++ },
            currentPageUrlProvider = { currentUrl },
            expectedServerUrlProvider = { "https://books.example.com" },
        )

        bridge.playBook("book-1", "track-1", 10.0, true)
        bridge.togglePlay()
        bridge.closePlayer()
        bridge.dismissBooksWithoutSync("""["book-1"]""")
        bridge.updatePreferences("""{"rewindSec":10}""")
        bridge.setVolumeBoost(6)
        bridge.nextTrack()

        currentUrl = "data:text/html,<script>evil()</script>"
        bridge.playBook("book-2", "track-2", 0.0, true)
        bridge.togglePlay()

        verify(exactly = 0) { controller.sendCustomCommand(any(), any()) }
        verify(exactly = 0) { controller.seekToNextMediaItem() }
        verify(exactly = 0) { serverConfigStore.volumeBoostDb = any() }
        assertEquals(0, prefsUpdated)

        // Same-origin call succeeds
        currentUrl = "https://books.example.com/library"
        bridge.togglePlay()
        verify(exactly = 1) { controller.sendCustomCommand(any(), any()) }
    }

    @Test
    fun `native offline player controls succeed when WebView page URL is null while JS calls stay blocked`() {
        val controller = mockk<MediaController>(relaxed = true)
        val bridge = createBridge(
            controller = controller,
            currentPageUrlProvider = { null },
            expectedServerUrlProvider = { "https://books.example.com" },
        )

        // JS interface calls remain fail-closed when lastWebUrl is null
        bridge.togglePlay()
        bridge.skip(15.0)
        bridge.closePlayer()
        verify(exactly = 0) { controller.sendCustomCommand(any(), any()) }

        // Internal native Compose callbacks succeed on offline cold start
        bridge.togglePlayNative()
        bridge.skipNative(15.0)
        bridge.closePlayerNative()
        val actions = mutableListOf<SessionCommand>()
        verify(exactly = 3) { controller.sendCustomCommand(capture(actions), any()) }
        assertEquals(
            listOf(
                AudiobookMediaService.CMD_TOGGLE_PLAY,
                AudiobookMediaService.CMD_SKIP,
                AudiobookMediaService.CMD_CLOSE_PLAYER,
            ),
            actions.map { it.customAction }
        )
    }

    @Test
    fun `closePlayerNative with skipSync true dispatches CMD_CLOSE_PLAYER`() {
        val controller = mockk<MediaController>(relaxed = true)
        val bridge = createBridge(controller = controller)

        bridge.closePlayerNative(skipSync = true)

        val cmdSlot = slot<SessionCommand>()
        verify(exactly = 1) { controller.sendCustomCommand(capture(cmdSlot), any()) }
        assertEquals(AudiobookMediaService.CMD_CLOSE_PLAYER, cmdSlot.captured.customAction)
    }

    @Test
    fun `clearAuthAndOfflineData enforces origin, wipes offline data before clearing tokens, and clears owner (F-23)`() {
        val authStore = mockk<AuthTokenStore>(relaxed = true)
        val downloadManager = mockk<BookDownloadManager>(relaxed = true)
        val offlineSyncStore = mockk<OfflineSyncStore>(relaxed = true)
        val serverConfigStore = mockk<ServerConfigStore>(relaxed = true)
        val events = mutableListOf<String>()
        var currentUrl: String? = "https://evil.example.com/"
        var clearedCalls = 0
        val bridge = AudiobookJsBridge(
            scope = CoroutineScope(SupervisorJob() + testDispatcher),
            webViewProvider = { null },
            authDeps = BridgeAuthDeps(
                authTokenStoreProvider = { authStore },
                apiClientProvider = { mockk(relaxed = true) },
                onExplicitLogoutWipe = { serverId -> events.add("wipe:$serverId") },
                onAuthCleared = {
                    clearedCalls++
                    events.add("onAuthCleared")
                },
                currentPageUrlProvider = { currentUrl },
                expectedServerUrlProvider = { "https://books.example.com" },
            ),
            playbackDeps = BridgePlaybackDeps(
                controllerProvider = { null },
                downloadManagerProvider = { downloadManager },
                downloadStoreProvider = { mockk(relaxed = true) },
                offlineSyncStoreProvider = { offlineSyncStore },
            ),
            serverDeps = BridgeServerDeps(
                activeServerIdProvider = { "server-1" },
                serverConfigStoreProvider = { serverConfigStore },
            ),
            chromeDeps = BridgeChromeDeps(),
        )
        every { authStore.clear() } answers { events.add("clearTokens") }

        // Blocked on untrusted origin
        bridge.clearAuthAndOfflineData()
        assertTrue(events.isEmpty())
        verify(exactly = 0) { offlineSyncStore.deleteForServer(any()) }

        // Allowed on trusted origin
        currentUrl = "https://books.example.com/"
        bridge.clearAuthAndOfflineData()

        assertEquals(listOf("wipe:server-1", "clearTokens", "onAuthCleared"), events)
        verify(exactly = 1) { downloadManager.cancelAllActiveDownloads() }
        verify(exactly = 1) { serverConfigStore.setLastSignedInUsername("server-1", null) }
        verify(exactly = 1) { authStore.clear() }
        assertEquals(1, clearedCalls)
    }
}

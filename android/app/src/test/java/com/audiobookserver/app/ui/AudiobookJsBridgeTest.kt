package com.audiobookserver.app.ui

import com.audiobookserver.app.data.ApiClient
import com.audiobookserver.app.data.AuthTokenStore
import com.audiobookserver.app.data.BookDownloadManager
import com.audiobookserver.app.data.DownloadStore
import com.audiobookserver.app.data.OfflineSyncStore
import com.audiobookserver.app.data.ServerConfigStore
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class AudiobookJsBridgeTest {

    private fun createBridge(
        authTokenStore: AuthTokenStore = mockk(relaxed = true),
        offlineSyncStore: OfflineSyncStore = mockk(relaxed = true),
        serverConfigStore: ServerConfigStore? = null,
        onPreferencesUpdated: () -> Unit = {},
        currentPageUrlProvider: (() -> String?)? = null,
        expectedServerUrlProvider: (() -> String?)? = null,
    ): AudiobookJsBridge {
        val apiClient = mockk<ApiClient>(relaxed = true)
        val downloadManager = mockk<BookDownloadManager>(relaxed = true)
        val downloadStore = mockk<DownloadStore>(relaxed = true)
        return AudiobookJsBridge(
            scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined),
            webViewProvider = { null },
            controllerProvider = { null },
            authTokenStoreProvider = { authTokenStore },
            apiClientProvider = { apiClient },
            downloadManagerProvider = { downloadManager },
            downloadStoreProvider = { downloadStore },
            offlineSyncStoreProvider = { offlineSyncStore },
            onOpenServerSettings = {},
            onRequestStateSync = {},
            onConsumePendingExpandPlayer = { null },
            activeServerIdProvider = { "server-1" },
            onPreferencesUpdated = onPreferencesUpdated,
            serverConfigStoreProvider = serverConfigStore?.let { { it } },
            currentPageUrlProvider = currentPageUrlProvider,
            expectedServerUrlProvider = expectedServerUrlProvider,
        )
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
            )
        }

        // Malformed JSON should not throw or invoke saveTokens again
        bridge.setAuthTokens("{not-valid-json")
        verify(exactly = 1) {
            authStore.saveTokens(any(), any(), any(), any(), any())
        }
    }

    @Test
    fun `clearAuth clears authTokenStore`() {
        val authStore = mockk<AuthTokenStore>(relaxed = true)
        val bridge = createBridge(authTokenStore = authStore)

        bridge.clearAuth()

        verify(exactly = 1) { authStore.clear() }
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
        verify(exactly = 0) { authStore.saveTokens(any(), any(), any(), any(), any()) }
        verify(exactly = 0) { authStore.clear() }

        // Trusted same-origin URL succeeds
        currentUrl = "https://books.example.com/books/123"
        assertEquals("alice", bridge.getActiveUsername())
        bridge.setAuthTokens(
            """{"accessToken":"acc-1","refreshToken":"ref-1","sessionId":"s1","username":"alice","role":"admin"}"""
        )
        verify(exactly = 1) { authStore.saveTokens("acc-1", "ref-1", "s1", "alice", "admin") }
    }
}

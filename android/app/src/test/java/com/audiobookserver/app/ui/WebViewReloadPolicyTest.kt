package com.audiobookserver.app.ui

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WebViewReloadPolicyTest {

    @Test
    fun `does not reload on recomposition when serverUrl and reloadKey match`() {
        val tracker = WebViewLoadTracker(
            loadedServerUrl = "https://books.example.com",
            loadedReloadKey = 0,
        )

        assertFalse(
            shouldReloadWebView(
                tracker = tracker,
                serverUrl = "https://books.example.com",
                reloadKey = 0,
                errorMessage = null,
            ),
        )
    }

    @Test
    fun `reloads when serverUrl changes`() {
        val tracker = WebViewLoadTracker(
            loadedServerUrl = "https://books.example.com",
            loadedReloadKey = 1,
        )

        assertTrue(
            shouldReloadWebView(
                tracker = tracker,
                serverUrl = "https://other.example.com",
                reloadKey = 1,
                errorMessage = null,
            ),
        )
    }

    @Test
    fun `reloads when reloadKey increments`() {
        val tracker = WebViewLoadTracker(
            loadedServerUrl = "https://books.example.com",
            loadedReloadKey = 0,
        )

        assertTrue(
            shouldReloadWebView(
                tracker = tracker,
                serverUrl = "https://books.example.com",
                reloadKey = 1,
                errorMessage = null,
            ),
        )
    }

    @Test
    fun `does not reload while errorMessage is active`() {
        val tracker = WebViewLoadTracker(
            loadedServerUrl = "https://books.example.com",
            loadedReloadKey = 0,
        )

        assertFalse(
            shouldReloadWebView(
                tracker = tracker,
                serverUrl = "https://other.example.com",
                reloadKey = 1,
                errorMessage = "Network offline",
            ),
        )
    }

    @Test
    fun `starts in offline library when server is configured and device has no active network`() {
        assertTrue(
            shouldStartInOfflineLibrary(
                showServerSetup = false,
                savedServerUrl = "https://books.example.com",
                hasActiveNetwork = false,
            ),
        )
    }

    @Test
    fun `does not start in offline library when server setup is required`() {
        assertFalse(
            shouldStartInOfflineLibrary(
                showServerSetup = true,
                savedServerUrl = null,
                hasActiveNetwork = false,
            ),
        )
        assertFalse(
            shouldStartInOfflineLibrary(
                showServerSetup = false,
                savedServerUrl = "   ",
                hasActiveNetwork = false,
            ),
        )
    }

    @Test
    fun `does not start in offline library when device has an active network`() {
        assertFalse(
            shouldStartInOfflineLibrary(
                showServerSetup = false,
                savedServerUrl = "https://books.example.com",
                hasActiveNetwork = true,
            ),
        )
    }

    @Test
    fun `preserves offline and error state when onPageFinished follows a main-frame error`() {
        assertFalse(shouldClearOfflineStateOnPageFinished(mainFrameLoadFailed = true))
        assertTrue(shouldClearOfflineStateOnPageFinished(mainFrameLoadFailed = false))
    }

    @Test
    fun `shows connection error for main-frame 5xx and 404 HTTP errors only`() {
        assertTrue(shouldShowConnectionErrorForHttpStatus(isForMainFrame = true, statusCode = 502))
        assertTrue(shouldShowConnectionErrorForHttpStatus(isForMainFrame = true, statusCode = 503))
        assertTrue(shouldShowConnectionErrorForHttpStatus(isForMainFrame = true, statusCode = 530))
        assertTrue(shouldShowConnectionErrorForHttpStatus(isForMainFrame = true, statusCode = 404))

        assertFalse(shouldShowConnectionErrorForHttpStatus(isForMainFrame = true, statusCode = 200))
        assertFalse(shouldShowConnectionErrorForHttpStatus(isForMainFrame = true, statusCode = 302))
        assertFalse(shouldShowConnectionErrorForHttpStatus(isForMainFrame = true, statusCode = 401))
        assertFalse(shouldShowConnectionErrorForHttpStatus(isForMainFrame = true, statusCode = 403))

        assertFalse(shouldShowConnectionErrorForHttpStatus(isForMainFrame = false, statusCode = 502))
        assertFalse(shouldShowConnectionErrorForHttpStatus(isForMainFrame = false, statusCode = 404))
    }

    @Test
    fun `falls back to offline library on load timeout when offline or downloads exist`() {
        assertTrue(shouldFallbackToOfflineOnLoadTimeout(hasActiveNetwork = false, hasDownloadedBooks = false))
        assertTrue(shouldFallbackToOfflineOnLoadTimeout(hasActiveNetwork = false, hasDownloadedBooks = true))
        assertTrue(shouldFallbackToOfflineOnLoadTimeout(hasActiveNetwork = true, hasDownloadedBooks = true))
        assertFalse(shouldFallbackToOfflineOnLoadTimeout(hasActiveNetwork = true, hasDownloadedBooks = false))
    }

    @Test
    fun `syncs WebView onStart when renderer died in background or webView is missing`() {
        assertTrue(
            shouldSyncWebViewOnStart(
                forceRecreateWebView = true,
                needsComposeOverlay = false,
                savedServerUrl = "https://books.example.com",
                hasWebView = false,
            ),
        )
        assertTrue(
            shouldSyncWebViewOnStart(
                forceRecreateWebView = false,
                needsComposeOverlay = false,
                savedServerUrl = "https://books.example.com",
                hasWebView = false,
            ),
        )
        assertFalse(
            shouldSyncWebViewOnStart(
                forceRecreateWebView = false,
                needsComposeOverlay = false,
                savedServerUrl = "https://books.example.com",
                hasWebView = true,
            ),
        )
        assertFalse(
            shouldSyncWebViewOnStart(
                forceRecreateWebView = true,
                needsComposeOverlay = true,
                savedServerUrl = "https://books.example.com",
                hasWebView = false,
            ),
        )
        assertFalse(
            shouldSyncWebViewOnStart(
                forceRecreateWebView = true,
                needsComposeOverlay = false,
                savedServerUrl = null,
                hasWebView = false,
            ),
        )
    }

    @Test
    fun `builds search URL for MEDIA_PLAY_FROM_SEARCH intent`() {
        org.junit.Assert.assertEquals(
            "https://books.example.com/search?q=Project%20Hail%20Mary",
            buildSearchUrlForMediaIntent("https://books.example.com/", "Project Hail Mary"),
        )
        org.junit.Assert.assertEquals(
            "https://books.example.com/",
            buildSearchUrlForMediaIntent("https://books.example.com/", "   "),
        )
        org.junit.Assert.assertNull(
            buildSearchUrlForMediaIntent(null, "Dune"),
        )
    }
}

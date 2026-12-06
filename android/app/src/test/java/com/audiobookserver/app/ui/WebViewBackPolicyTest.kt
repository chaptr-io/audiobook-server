package com.audiobookserver.app.ui

import android.view.KeyEvent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WebViewBackPolicyTest {

    @Test
    fun `resolveInitialBackAction dismisses server setup when saved url exists`() {
        assertEquals(
            NativeBackAction.DISMISS_SERVER_SETUP,
            resolveInitialBackAction(
                showServerSetup = true,
                hasSavedServerUrl = true,
                showOfflineLibrary = false,
                hasWebView = true,
            ),
        )
    }

    @Test
    fun `resolveInitialBackAction exits app from server setup when no saved url exists`() {
        assertEquals(
            NativeBackAction.EXIT_APP,
            resolveInitialBackAction(
                showServerSetup = true,
                hasSavedServerUrl = false,
                showOfflineLibrary = false,
                hasWebView = true,
            ),
        )
    }

    @Test
    fun `resolveInitialBackAction exits app when offline library is shown`() {
        assertEquals(
            NativeBackAction.EXIT_APP,
            resolveInitialBackAction(
                showServerSetup = false,
                hasSavedServerUrl = true,
                showOfflineLibrary = true,
                hasWebView = true,
            ),
        )
    }

    @Test
    fun `resolveInitialBackAction exits app when webView is null`() {
        assertEquals(
            NativeBackAction.EXIT_APP,
            resolveInitialBackAction(
                showServerSetup = false,
                hasSavedServerUrl = true,
                showOfflineLibrary = false,
                hasWebView = false,
            ),
        )
    }

    @Test
    fun `resolveInitialBackAction delegates to web history when webView is active`() {
        assertEquals(
            NativeBackAction.DELEGATE_TO_WEB_HISTORY,
            resolveInitialBackAction(
                showServerSetup = false,
                hasSavedServerUrl = true,
                showOfflineLibrary = false,
                hasWebView = true,
            ),
        )
    }

    @Test
    fun `parseJsBackHandledResult only returns true for true string`() {
        assertTrue(parseJsBackHandledResult("true"))
        assertTrue(parseJsBackHandledResult(" true "))
        assertFalse(parseJsBackHandledResult("false"))
        assertFalse(parseJsBackHandledResult("null"))
        assertFalse(parseJsBackHandledResult(""))
        assertFalse(parseJsBackHandledResult(null))
    }

    @Test
    fun `WEB_HISTORY_BACK_SCRIPT checks router idx, modal id, canGoBack, and invokes history back`() {
        assertTrue(WEB_HISTORY_BACK_SCRIPT.contains("__audiobookModalId"))
        assertTrue(WEB_HISTORY_BACK_SCRIPT.contains("s.idx"))
        assertTrue(WEB_HISTORY_BACK_SCRIPT.contains("canGoBack"))
        assertTrue(WEB_HISTORY_BACK_SCRIPT.contains("window.history.back()"))
    }

    @Test
    fun `canDelegateWebForward only returns true when webView is active`() {
        assertTrue(
            canDelegateWebForward(
                showServerSetup = false,
                showOfflineLibrary = false,
                hasWebView = true,
            ),
        )
        assertFalse(
            canDelegateWebForward(
                showServerSetup = true,
                showOfflineLibrary = false,
                hasWebView = true,
            ),
        )
        assertFalse(
            canDelegateWebForward(
                showServerSetup = false,
                showOfflineLibrary = true,
                hasWebView = true,
            ),
        )
        assertFalse(
            canDelegateWebForward(
                showServerSetup = false,
                showOfflineLibrary = false,
                hasWebView = false,
            ),
        )
    }

    @Test
    fun `isBackNavigationKeyEvent matches Alt plus DPAD_LEFT`() {
        assertTrue(isBackNavigationKeyEvent(KeyEvent.KEYCODE_DPAD_LEFT, isAltPressed = true))
        assertFalse(isBackNavigationKeyEvent(KeyEvent.KEYCODE_DPAD_LEFT, isAltPressed = false))
        assertFalse(isBackNavigationKeyEvent(KeyEvent.KEYCODE_DPAD_RIGHT, isAltPressed = true))
        assertFalse(isBackNavigationKeyEvent(KeyEvent.KEYCODE_BACK, isAltPressed = false))
    }

    @Test
    fun `isForwardNavigationKeyEvent matches KEYCODE_FORWARD and Alt plus DPAD_RIGHT`() {
        assertTrue(isForwardNavigationKeyEvent(KeyEvent.KEYCODE_FORWARD, isAltPressed = false))
        assertTrue(isForwardNavigationKeyEvent(KeyEvent.KEYCODE_FORWARD, isAltPressed = true))
        assertTrue(isForwardNavigationKeyEvent(KeyEvent.KEYCODE_DPAD_RIGHT, isAltPressed = true))
        assertFalse(isForwardNavigationKeyEvent(KeyEvent.KEYCODE_DPAD_RIGHT, isAltPressed = false))
        assertFalse(isForwardNavigationKeyEvent(KeyEvent.KEYCODE_BACK, isAltPressed = false))
    }

    @Test
    fun `WEB_HISTORY_FORWARD_SCRIPT checks canGoForward and invokes history forward`() {
        assertTrue(WEB_HISTORY_FORWARD_SCRIPT.contains("canGoForward"))
        assertTrue(WEB_HISTORY_FORWARD_SCRIPT.contains("window.history.forward()"))
    }

    @Test
    fun `shouldReturnToPreviousAccountOnBack returns true only when active profile is unsigned-in and differs from return target`() {
        assertTrue(
            shouldReturnToPreviousAccountOnBack(
                returnToServerId = "default",
                activeServerId = "srv-new",
                activeHasTokens = false,
            ),
        )
        assertFalse(
            shouldReturnToPreviousAccountOnBack(
                returnToServerId = "default",
                activeServerId = "srv-new",
                activeHasTokens = true,
            ),
        )
        assertFalse(
            shouldReturnToPreviousAccountOnBack(
                returnToServerId = null,
                activeServerId = "srv-new",
                activeHasTokens = false,
            ),
        )
        assertFalse(
            shouldReturnToPreviousAccountOnBack(
                returnToServerId = "default",
                activeServerId = "default",
                activeHasTokens = false,
            ),
        )
    }
}

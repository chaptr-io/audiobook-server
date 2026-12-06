package com.audiobookserver.app.ui

import android.view.KeyEvent

internal enum class NativeBackAction {
    DISMISS_SERVER_SETUP,
    DELEGATE_TO_WEB_HISTORY,
    EXIT_APP,
}

internal fun resolveInitialBackAction(
    showServerSetup: Boolean,
    hasSavedServerUrl: Boolean,
    showOfflineLibrary: Boolean,
    hasWebView: Boolean,
): NativeBackAction {
    return when {
        showServerSetup && hasSavedServerUrl -> NativeBackAction.DISMISS_SERVER_SETUP
        !showServerSetup && !showOfflineLibrary && hasWebView -> NativeBackAction.DELEGATE_TO_WEB_HISTORY
        else -> NativeBackAction.EXIT_APP
    }
}

internal const val WEB_HISTORY_BACK_SCRIPT = """
    (function() {
      try {
        var s = window.history.state;
        var hasModal = !!(s && typeof s === 'object' && typeof s.__audiobookModalId === 'number');
        var hasRouterBack = !!(s && typeof s === 'object' && typeof s.idx === 'number' && s.idx > 0);
        var hasNavBack = !!(window.navigation && window.navigation.canGoBack === true);
        if (hasModal || hasRouterBack || hasNavBack) {
          window.history.back();
          return true;
        }
      } catch (e) {}
      return false;
    })();
"""

internal fun parseJsBackHandledResult(rawResult: String?): Boolean {
    return rawResult?.trim() == "true"
}

internal fun shouldReturnToPreviousAccountOnBack(
    returnToServerId: String?,
    activeServerId: String?,
    activeHasTokens: Boolean,
): Boolean {
    return !returnToServerId.isNullOrBlank() &&
        !activeServerId.isNullOrBlank() &&
        returnToServerId != activeServerId &&
        !activeHasTokens
}

internal fun canDelegateWebForward(
    showServerSetup: Boolean,
    showOfflineLibrary: Boolean,
    hasWebView: Boolean,
): Boolean {
    return !showServerSetup && !showOfflineLibrary && hasWebView
}

internal fun isBackNavigationKeyEvent(
    keyCode: Int,
    isAltPressed: Boolean,
): Boolean {
    return isAltPressed && keyCode == KeyEvent.KEYCODE_DPAD_LEFT
}

internal fun isForwardNavigationKeyEvent(
    keyCode: Int,
    isAltPressed: Boolean,
): Boolean {
    return keyCode == KeyEvent.KEYCODE_FORWARD ||
        (isAltPressed && keyCode == KeyEvent.KEYCODE_DPAD_RIGHT)
}

internal const val WEB_HISTORY_FORWARD_SCRIPT = """
    (function() {
      try {
        if (window.navigation && typeof window.navigation.canGoForward === 'boolean') {
          if (window.navigation.canGoForward) {
            window.history.forward();
            return true;
          }
          return false;
        }
        window.history.forward();
        return true;
      } catch (e) {}
      return false;
    })();
"""

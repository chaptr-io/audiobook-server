package com.audiobookserver.app.ui

import androidx.media3.session.MediaController
import com.audiobookserver.app.data.ApiClient
import com.audiobookserver.app.data.AuthTokenStore
import com.audiobookserver.app.data.BookDownloadManager
import com.audiobookserver.app.data.DownloadStore
import com.audiobookserver.app.data.OfflineSyncStore
import com.audiobookserver.app.data.ServerConfigStore

data class BridgeAuthDeps(
    val authTokenStoreProvider: () -> AuthTokenStore,
    val apiClientProvider: () -> ApiClient,
    val onStartSsoLogin: (String) -> Unit = {},
    val onAuthTokensSaved: () -> Unit = {},
    val onBeforeCrossUserTokenSave: (String) -> Unit = {},
    val onCrossUserSignIn: (String) -> Unit = {},
    val onExplicitLogoutWipe: (String) -> Unit = {},
    val onAuthCleared: () -> Unit = {},
    val currentPageUrlProvider: (() -> String?)? = null,
    val expectedServerUrlProvider: (() -> String?)? = null,
)

data class BridgeServerDeps(
    val activeServerIdProvider: () -> String = { ServerConfigStore.DEFAULT_SERVER_ID },
    val currentServerAccountsProvider: () -> List<NativeServerAccountDto> = { emptyList() },
    val serverConfigStoreProvider: (() -> ServerConfigStore)? = null,
    val onOpenServerSettings: () -> Unit = {},
    val onSwitchServerProfile: (String) -> Unit = {},
    val onAddAccountForCurrentServer: () -> Unit = {},
    val onRemoveServerProfile: (String) -> Unit = {},
    val onDownloadAndInstallApk: () -> Unit = {},
)

data class BridgeChromeDeps(
    val onSyncNavState: (String) -> Unit = {},
    val onSetVisualTheme: (String) -> Unit = {},
    val onSetCustomVisualTheme: (String) -> Unit = {},
    val onSetVisualThemeStyle: (String) -> Unit = {},
    val onOpenNativePlayer: () -> Unit = {},
    val onOpenImageExternally: (String, String?) -> Unit = { _, _ -> },
    val onConsumePendingExpandPlayer: () -> PendingExpandPlayerRequest? = { null },
    val onConsumePendingReloadDiagnostic: () -> ReloadDiagnosticDto? = { null },
    val insetsJsonProvider: () -> String = { formatNativeInsetsJson(0, 0, 0) },
)

data class BridgePlaybackDeps(
    val controllerProvider: () -> MediaController?,
    val downloadManagerProvider: () -> BookDownloadManager,
    val downloadStoreProvider: () -> DownloadStore,
    val offlineSyncStoreProvider: () -> OfflineSyncStore,
    val onRequestStateSync: () -> Unit = {},
    val onPreferencesUpdated: () -> Unit = {},
)

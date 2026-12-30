package com.audiobookserver.app.ui

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Returns true only if the active server profile and URL still match the values captured
 * when an asynchronous probe or shell revalidation started. Prevents stale responses from
 * overwriting another server's URL or hijacking navigation after a server switch.
 */
internal fun shouldApplyServerScopedResult(
    expectedServerId: String?,
    currentServerId: String?,
    expectedUrl: String?,
    currentUrl: String?,
): Boolean {
    if (expectedUrl.isNullOrBlank() || currentUrl != expectedUrl) return false
    if (expectedServerId != null && currentServerId != expectedServerId) return false
    return true
}

/**
 * Coordinates connectivity monitoring, server reconnect probing, offline-library transitions,
 * and initial WebView load timeouts for [MainActivity].
 */
internal class MainActivityConnectionController(
    private val activity: MainActivity,
) {
    private var activityNetworkCallback: ConnectivityManager.NetworkCallback? = null
    private var reconnectProbeJob: Job? = null
    private var backgroundReconnectInFlight = false
    private var pendingOfflineSwitchRunnable: Runnable? = null
    private var webLoadTimeoutRunnable: Runnable? = null

    fun hasActiveNetwork(): Boolean {
        val cm = activity.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return true
        val activeNetwork = cm.activeNetwork ?: return false
        val capabilities = cm.getNetworkCapabilities(activeNetwork) ?: return false
        return capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) ||
            capabilities.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
    }

    fun cancelWebLoadTimeout() {
        webLoadTimeoutRunnable?.let { activity.mainHandler.removeCallbacks(it) }
        webLoadTimeoutRunnable = null
    }

    fun scheduleWebLoadTimeoutIfNeeded() {
        if (webLoadTimeoutRunnable != null) return
        val runnable = Runnable {
            webLoadTimeoutRunnable = null
            if (activity.isFinishing || activity.isDestroyed || activity.webContentReady || activity.needsComposeOverlay()) {
                return@Runnable
            }
            val serverUrl = activity.savedServerUrl ?: return@Runnable
            activity.webView?.stopLoading()
            activity.mainFrameLoadFailed = true
            activity.clearResumeSnapshot()
            activity.webContentReady = true
            activity.startMediaControllerAndSync()
            val hasDownloads = activity.app.downloadManager.getSnapshot().items.any { it.status == "downloaded" }
            if (shouldFallbackToOfflineOnLoadTimeout(hasActiveNetwork(), hasDownloads)) {
                activity.showOfflineLibrary = true
            } else {
                activity.webErrorMessage = "Unable to reach $serverUrl. Check your connection and try again."
            }
            activity.syncUiState()
        }
        webLoadTimeoutRunnable = runnable
        activity.mainHandler.postDelayed(runnable, MainActivity.INITIAL_WEB_LOAD_TIMEOUT_MS)
    }

    fun cancelReconnectProbe() {
        reconnectProbeJob?.cancel()
        reconnectProbeJob = null
        backgroundReconnectInFlight = false
        activity.isReconnectingToServer = false
    }

    fun attemptReconnectToServer(userInitiated: Boolean) {
        val url = activity.savedServerUrl?.takeIf { it.isNotBlank() } ?: return
        val expectedServerId = activity.app.serverConfigStore.activeServerId
        if (!userInitiated && (activity.isReconnectingToServer || backgroundReconnectInFlight)) return
        reconnectProbeJob?.cancel()
        reconnectProbeJob = activity.lifecycleScope.launch {
            if (userInitiated) {
                activity.isReconnectingToServer = true
                activity.offlineReconnectError = null
                activity.syncUiState()
            } else {
                backgroundReconnectInFlight = true
                delay(500L)
            }
            val result = try {
                activity.app.apiClient.checkHealth(url)
            } finally {
                if (userInitiated) {
                    activity.isReconnectingToServer = false
                } else {
                    backgroundReconnectInFlight = false
                }
            }
            if (
                !shouldApplyServerScopedResult(
                    expectedServerId = expectedServerId,
                    currentServerId = activity.app.serverConfigStore.activeServerId,
                    expectedUrl = url,
                    currentUrl = activity.savedServerUrl,
                )
            ) {
                return@launch
            }
            if (result.isSuccess) {
                val effectiveUrl = result.getOrNull()?.takeIf { it.isNotBlank() } ?: url
                if (effectiveUrl != url) {
                    val activeId = activity.app.serverConfigStore.activeServerId
                    if (activeId != null && activeId == expectedServerId) {
                        activity.app.serverConfigStore.updateServerUrl(activeId, effectiveUrl)
                    }
                    activity.savedServerUrl = effectiveUrl
                }
                activity.offlineReconnectError = null
                activity.webErrorMessage = null
                activity.showOfflineLibrary = false
                val previousWebUrl = activity.lastWebUrl
                activity.pendingRestoreUrl = when {
                    previousWebUrl != null && previousWebUrl.startsWith(effectiveUrl) -> previousWebUrl
                    previousWebUrl != null && previousWebUrl.startsWith(url) ->
                        effectiveUrl + previousWebUrl.removePrefix(url)
                    else -> effectiveUrl
                }
                activity.recordPendingReloadDiagnostic(
                    cause = "Reconnect WebView reload",
                    detail = if (userInitiated) "Manual retry succeeded" else "Server became reachable again",
                )
                activity.bypassShellCacheOnce = true
                activity.reloadTrigger++
                activity.syncUiState()
            } else if (userInitiated) {
                val msg = "Server is still unreachable. Check your connection or VPN."
                activity.offlineReconnectError = msg
                if (!activity.showOfflineLibrary) {
                    activity.webErrorMessage = msg
                }
                activity.syncUiState()
            }
        }
    }

    fun registerNetworkCallback() {
        if (activityNetworkCallback != null) return
        val cm = activity.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        val cb = object : ConnectivityManager.NetworkCallback() {
            private var lastValidatedNetwork: Network? = null

            override fun onAvailable(network: Network) {
                activity.mainHandler.post {
                    pendingOfflineSwitchRunnable?.let { activity.mainHandler.removeCallbacks(it) }
                    pendingOfflineSwitchRunnable = null
                    if (activity.showOfflineLibrary || activity.webErrorMessage != null) {
                        attemptReconnectToServer(userInitiated = false)
                    }
                }
            }

            override fun onLost(network: Network) {
                activity.mainHandler.post {
                    if (lastValidatedNetwork == network) {
                        lastValidatedNetwork = null
                    }
                    pendingOfflineSwitchRunnable?.let { activity.mainHandler.removeCallbacks(it) }
                    val runnable = Runnable {
                        pendingOfflineSwitchRunnable = null
                        if (
                            !activity.isFinishing &&
                            !activity.isDestroyed &&
                            !hasActiveNetwork() &&
                            !activity.showServerSetup &&
                            !activity.savedServerUrl.isNullOrBlank() &&
                            !activity.showOfflineLibrary &&
                            !activity.isViewingLocalOfflineReader()
                        ) {
                            activity.clearResumeSnapshot()
                            activity.showOfflineLibrary = true
                            activity.webContentReady = true
                            activity.startMediaControllerAndSync()
                            activity.syncUiState()
                        }
                    }
                    pendingOfflineSwitchRunnable = runnable
                    activity.mainHandler.postDelayed(runnable, 700L)
                }
            }

            override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
                if (networkCapabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) {
                    activity.mainHandler.post {
                        if (lastValidatedNetwork != network) {
                            lastValidatedNetwork = network
                            if (activity.showOfflineLibrary || activity.webErrorMessage != null) {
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

    fun unregisterNetworkCallback() {
        val cb = activityNetworkCallback ?: return
        activityNetworkCallback = null
        val cm = activity.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        runCatching { cm.unregisterNetworkCallback(cb) }
    }

    fun onStop() {
        cancelWebLoadTimeout()
        pendingOfflineSwitchRunnable?.let { activity.mainHandler.removeCallbacks(it) }
        pendingOfflineSwitchRunnable = null
        unregisterNetworkCallback()
        reconnectProbeJob?.cancel()
        reconnectProbeJob = null
        activity.isReconnectingToServer = false
        backgroundReconnectInFlight = false
        activity.overlayComposeState?.isReconnectingToServer = false
    }
}

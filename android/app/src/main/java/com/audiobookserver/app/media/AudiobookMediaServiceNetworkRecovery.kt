package com.audiobookserver.app.media

import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.util.Log
import androidx.media3.common.Player
import com.audiobookserver.app.data.NetworkMonitor
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.math.max

internal fun AudiobookMediaService.scheduleNetworkRecovery(fromValidated: Boolean) {
    networkRecoveryJob?.cancel()
    networkRecoveryJob = serviceScope.launch {
        lastServerUnreachableMs = 0L
        delay(if (fromValidated) 400L else 900L)

        val remaining = withContext(Dispatchers.IO) {
            val rem = app.offlineSyncStore.flushAll(app.apiClient, app.downloadStore) { syncedBookId, response ->
                serviceScope.launch(Dispatchers.Main.immediate) {
                    onServerProgressSynced(syncedBookId, response)
                }
            }
            app.downloadManager.refreshSnapshot()
            app.downloadManager.retryFailedDownloads()
            rem
        }

        if (remaining > 0) {
            delay(3_000L)
            withContext(Dispatchers.IO) {
                app.offlineSyncStore.flushAll(app.apiClient, app.downloadStore) { syncedBookId, response ->
                    serviceScope.launch(Dispatchers.Main.immediate) {
                        onServerProgressSynced(syncedBookId, response)
                    }
                }
                app.downloadManager.refreshSnapshot()
            }
        }

        if (activeBook != null && (player.playbackState == Player.STATE_IDLE || (player.playbackState == Player.STATE_BUFFERING && recoveryJob?.isActive != true))) {
            val target = recoveryManager.consumeNetworkRecovery()
            if (target != null) {
                recoveryJob?.cancel()
                recoveryJob = null
                Log.i(AudiobookMediaService.TAG, "Network available; attempting playback recovery")
                executeRecovery(target)
            }
        } else if (activeBook != null && !player.isPlaying && !isResuming) {
            syncActiveBookFromServer()
        }
    }
}

internal fun AudiobookMediaService.registerNetworkRecoveryCallback() {
    val cm = connectivityManager ?: return
    lastNetworkValidated = hasActiveNetwork()
    val callback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            serviceScope.launch(Dispatchers.Main.immediate) {
                if (!lastNetworkValidated) {
                    scheduleNetworkRecovery(fromValidated = false)
                }
            }
        }

        override fun onLost(network: Network) {
            lastNetworkValidated = false
        }

        override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
            val validated = networkCapabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
            val wasValidated = lastNetworkValidated
            lastNetworkValidated = validated
            if (validated && !wasValidated) {
                serviceScope.launch(Dispatchers.Main.immediate) {
                    scheduleNetworkRecovery(fromValidated = true)
                }
            }
        }
    }
    runCatching {
        cm.registerDefaultNetworkCallback(callback)
        networkCallback = callback
    }.onFailure { err ->
        Log.w(AudiobookMediaService.TAG, "Failed to register network recovery callback: ${err.message}")
    }
}

internal fun AudiobookMediaService.executeRecovery(target: RecoveryTarget) {
    if (activeBook == null || player.mediaItemCount == 0) return
    val clampedIdx = target.trackIndex.coerceIn(0, max(0, player.mediaItemCount - 1))
    Log.i(AudiobookMediaService.TAG, "Recovering playback at track=$clampedIdx posMs=${target.positionMs} shouldPlay=${target.shouldPlay}")
    player.seekTo(clampedIdx, target.positionMs)
    player.prepare()
    if (target.shouldPlay) {
        suppressPlayPauseHistory = true
        try {
            player.play()
        } finally {
            suppressPlayPauseHistory = false
        }
    }
}

internal fun AudiobookMediaService.hasActiveNetwork(): Boolean =
    NetworkMonitor.hasActiveNetwork(connectivityManager)

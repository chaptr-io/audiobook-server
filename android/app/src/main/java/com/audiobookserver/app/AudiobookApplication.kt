package com.audiobookserver.app

import android.app.Application
import androidx.annotation.OptIn
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewOutcomeReceiver
import androidx.webkit.WebViewStartUpConfig
import androidx.webkit.WebViewStartUpResult
import androidx.webkit.WebViewStartupException
import androidx.work.Configuration
import com.audiobookserver.app.data.ApiClient
import com.audiobookserver.app.data.AuthTokenStore
import com.audiobookserver.app.data.BookDownloadManager
import com.audiobookserver.app.data.CoverContentProvider
import com.audiobookserver.app.data.DownloadStore
import com.audiobookserver.app.data.OfflineSyncStore
import com.audiobookserver.app.data.OfflineSyncWorker
import com.audiobookserver.app.data.PlaybackHistoryStore
import com.audiobookserver.app.data.ServerConfigStore
import com.audiobookserver.app.data.WebViewCookieSyncer
import com.audiobookserver.app.ui.clearSharedCovers
import java.io.File
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

class AudiobookApplication :
    Application(),
    Configuration.Provider {
    override val workManagerConfiguration: Configuration
        get() = Configuration.Builder().build()
    val applicationScope = CoroutineScope(
        SupervisorJob() + Dispatchers.IO + CoroutineExceptionHandler { _, throwable ->
            android.util.Log.e("AudiobookApp", "Uncaught coroutine exception", throwable)
        },
    )

    lateinit var serverConfigStore: ServerConfigStore
        private set

    private val activeServerIdProvider: () -> String = {
        serverConfigStore.activeServerId ?: ServerConfigStore.DEFAULT_SERVER_ID
    }

    val authTokenStore: AuthTokenStore by lazy {
        AuthTokenStore(this, activeServerIdProvider)
    }
    val apiClient: ApiClient by lazy {
        ApiClient(
            serverConfigStore = serverConfigStore,
            authTokenStore = authTokenStore,
            cookieSyncer = WebViewCookieSyncer(),
            onBeforeCrossUserTokenSave = { serverId ->
                offlineSyncStore.deleteForServer(serverId)
                serverConfigStore.clearBookAudioOverridesForServer(serverId)
                serverConfigStore.clearPlaybackStateForServer(serverId)
                downloadStore.deleteAllForServer(serverId)
                playbackHistoryStore.clearForServer(serverId)
                CoverContentProvider.clearCacheForServer(cacheDir, serverId)
                clearSharedCovers(cacheDir)
            },
        )
    }
    val downloadStore: DownloadStore by lazy {
        val downloadsRoot = getExternalFilesDir("downloads") ?: File(filesDir, "downloads")
        DownloadStore(downloadsRoot, activeServerIdProvider)
    }
    val offlineSyncStore: OfflineSyncStore by lazy {
        OfflineSyncStore(
            storagePath = File(filesDir, "offline_sync"),
            activeServerIdProvider = activeServerIdProvider,
            onQueueChanged = { OfflineSyncWorker.enqueue(this) },
        )
    }
    val downloadManager: BookDownloadManager by lazy {
        BookDownloadManager(
            context = this,
            apiClient = apiClient,
            downloadStore = downloadStore,
            offlineSyncStore = offlineSyncStore,
            activeServerIdProvider = activeServerIdProvider,
        )
    }
    val playbackHistoryStore: PlaybackHistoryStore by lazy {
        PlaybackHistoryStore(this, activeServerIdProvider)
    }

    @OptIn(WebViewCompat.ExperimentalAsyncStartUp::class)
    override fun onCreate() {
        super.onCreate()
        serverConfigStore = ServerConfigStore(this)
        val backingExecutor = Executors.newSingleThreadExecutor()
        runCatching {
            val safeExecutor = Executor { task ->
                runCatching {
                    backingExecutor.execute {
                        runCatching { task.run() }
                    }
                }
            }
            val config = WebViewStartUpConfig.Builder(safeExecutor).build()
            WebViewCompat.startUpWebView(
                this,
                config,
                object : WebViewOutcomeReceiver<WebViewStartUpResult, WebViewStartupException> {
                    override fun onResult(result: WebViewStartUpResult) {
                        backingExecutor.shutdown()
                    }

                    override fun onError(error: WebViewStartupException) {
                        backingExecutor.shutdown()
                    }
                },
            )
        }.onFailure {
            backingExecutor.shutdownNow()
        }
        applicationScope.launch {
            authTokenStore.warmUp()
            runCatching { downloadStore.cleanupOrphanedDownloads() }
        }
    }
}

package com.audiobookserver.app.data

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequest
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import com.audiobookserver.app.AudiobookApplication
import kotlinx.coroutines.runBlocking
import java.io.File
import java.util.concurrent.TimeUnit

class OfflineSyncWorker(
    appContext: Context,
    params: WorkerParameters,
) : Worker(appContext, params) {

    private object NoOpCookieSyncer : CookieSyncer {
        override fun syncCookies(serverUrl: String, accessToken: String, refreshToken: String) = Unit
    }

    override fun doWork(): Result {
        val app = applicationContext as? AudiobookApplication ?: return Result.success()
        val pendingServerIds = app.offlineSyncStore.listServerIdsWithPendingItems()
        if (pendingServerIds.isEmpty()) {
            return Result.success()
        }
        val activeServerId = app.serverConfigStore.activeServerId ?: ServerConfigStore.DEFAULT_SERVER_ID
        val savedServersBySafeId = app.serverConfigStore.savedServers.associateBy {
            ServerRegistryHelper.sanitizeServerId(it.id)
        }
        val syncRoot = File(app.filesDir, "offline_sync")
        val downloadsRoot = app.getExternalFilesDir("downloads") ?: File(app.filesDir, "downloads")

        return runCatching {
            runBlocking {
                if (app.offlineSyncStore.refreshPendingCount() > 0) {
                    app.offlineSyncStore.flushAll(app.apiClient, app.downloadStore)
                }
                val activeSafeId = ServerRegistryHelper.sanitizeServerId(activeServerId)
                for (safeServerId in pendingServerIds) {
                    if (safeServerId == activeSafeId) continue
                    val server = savedServersBySafeId[safeServerId] ?: continue
                    val fixedProvider: () -> String = { server.id }
                    val scopedTokens = AuthTokenStore(app, fixedProvider)
                    scopedTokens.warmUp()
                    val scopedApi = ApiClient(
                        serverConfigStore = app.serverConfigStore,
                        authTokenStore = scopedTokens,
                        cookieSyncer = NoOpCookieSyncer,
                        httpClient = app.apiClient.sharedHttpClient,
                        overrideBaseUrl = server.url,
                    )
                    val scopedSync = OfflineSyncStore(
                        storagePath = syncRoot,
                        activeServerIdProvider = fixedProvider,
                    )
                    val scopedDownloads = DownloadStore(downloadsRoot, fixedProvider)
                    runCatching { scopedSync.flushAll(scopedApi, scopedDownloads) }
                }
            }
            if (app.offlineSyncStore.hasAnyServerPendingItems()) {
                Result.retry()
            } else {
                Result.success()
            }
        }.getOrElse {
            Result.retry()
        }
    }

    companion object {
        private const val UNIQUE_WORK_NAME = "offline_sync_flush"

        fun enqueue(context: Context) {
            runCatching {
                val constraints = Constraints.Builder()
                    .setRequiredNetworkType(NetworkType.CONNECTED)
                    .build()
                val request = OneTimeWorkRequest.Builder(OfflineSyncWorker::class.java)
                    .setConstraints(constraints)
                    .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                    .build()
                WorkManager.getInstance(context.applicationContext).enqueueUniqueWork(
                    UNIQUE_WORK_NAME,
                    ExistingWorkPolicy.REPLACE,
                    request,
                )
            }
        }
    }
}

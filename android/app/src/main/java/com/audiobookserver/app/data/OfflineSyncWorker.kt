package com.audiobookserver.app.data

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequest
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.audiobookserver.app.AudiobookApplication
import java.util.concurrent.TimeUnit

class OfflineSyncWorker(
    appContext: Context,
    params: WorkerParameters,
) : CoroutineWorker(appContext, params) {

    private object NoOpCookieSyncer : CookieSyncer {
        override fun syncCookies(serverUrl: String, accessToken: String, refreshToken: String) = Unit
    }

    override suspend fun doWork(): Result {
        val app = applicationContext as? AudiobookApplication ?: return Result.success()
        val activeServerId = app.serverConfigStore.activeServerId ?: ServerConfigStore.DEFAULT_SERVER_ID
        return executeOfflineSync(
            offlineSyncStore = app.offlineSyncStore,
            downloadStore = app.downloadStore,
            activeServerId = activeServerId,
            savedServers = app.serverConfigStore.savedServers,
            activeApiClient = app.apiClient,
            scopedApiClientFactory = { server ->
                val fixedProvider: () -> String = { server.id }
                val scopedTokens = AuthTokenStore(app, fixedProvider)
                scopedTokens.warmUp()
                ApiClient(
                    serverConfigStore = app.serverConfigStore,
                    authTokenStore = scopedTokens,
                    cookieSyncer = NoOpCookieSyncer,
                    httpClient = app.apiClient.sharedHttpClient,
                    overrideBaseUrl = server.url,
                    fixedServerId = server.id,
                )
            },
        )
    }

    companion object {
        private const val UNIQUE_WORK_NAME = "offline_sync_flush"

        internal suspend fun executeOfflineSync(
            offlineSyncStore: OfflineSyncStore,
            downloadStore: DownloadStore?,
            activeServerId: String,
            savedServers: List<SavedServer>,
            activeApiClient: ApiClient,
            scopedApiClientFactory: suspend (SavedServer) -> ApiClient,
        ): Result {
            val pendingServerIds = offlineSyncStore.listServerIdsWithPendingItems()
            if (pendingServerIds.isEmpty()) {
                return Result.success()
            }
            val activeSafeId = ServerRegistryHelper.sanitizeServerId(activeServerId)
            val savedServersBySafeId = savedServers.associateBy {
                ServerRegistryHelper.sanitizeServerId(it.id)
            }
            val authExpiredSafeIds = mutableSetOf<String>()

            return suspendRunCatching {
                if (activeSafeId in pendingServerIds || offlineSyncStore.refreshPendingCount() > 0) {
                    val outcome = offlineSyncStore.flushAllDetailed(activeApiClient, downloadStore)
                    if (outcome.authExpired) {
                        authExpiredSafeIds.add(activeSafeId)
                    }
                }
                for (safeServerId in pendingServerIds) {
                    if (safeServerId == activeSafeId) continue
                    val server = savedServersBySafeId[safeServerId] ?: continue
                    val scopedApi = scopedApiClientFactory(server)
                    val outcome = suspendRunCatching {
                        offlineSyncStore.flushForServerDetailed(server.id, scopedApi, downloadStore)
                    }.getOrNull()
                    if (outcome?.authExpired == true) {
                        authExpiredSafeIds.add(safeServerId)
                    }
                }
                val retryablePendingServers = offlineSyncStore.listServerIdsWithPendingItems()
                    .filter { safeId ->
                        (safeId == activeSafeId || savedServersBySafeId.containsKey(safeId)) &&
                            safeId !in authExpiredSafeIds
                    }
                if (retryablePendingServers.isNotEmpty()) {
                    Result.retry()
                } else {
                    Result.success()
                }
            }.getOrElse {
                Result.retry()
            }
        }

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
                    ExistingWorkPolicy.APPEND_OR_REPLACE,
                    request,
                )
            }
        }
    }
}

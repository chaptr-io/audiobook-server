package com.audiobookserver.app.ui

import android.webkit.CookieManager
import androidx.lifecycle.lifecycleScope
import com.audiobookserver.app.data.HtmlFetchResult
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore

internal fun MainActivity.cancelShellRevalidateJob() {
    shellRevalidateJobRef.getAndSet(null)?.cancel()
}

internal fun MainActivity.revalidateShellCacheInBackground(
    serverUrl: String,
    targetUrl: String,
    reloadIfChanged: Boolean,
) {
    val expectedServerId = app.serverConfigStore.activeServerId
    val nextJob = lifecycleScope.launch(Dispatchers.IO) {
        val cookie = runCatching { CookieManager.getInstance().getCookie(targetUrl) }.getOrNull()
        val fetchPair = when (val fetchRes = app.apiClient.fetchHtmlDocumentDetailed(targetUrl, cookie)) {
            is HtmlFetchResult.Ok -> fetchRes.bytes to fetchRes.cspHeader

            is HtmlFetchResult.Redirect -> {
                val upgraded = fetchRes.upgradedServerUrl
                if (
                    upgraded != null &&
                    upgraded != serverUrl &&
                    shouldApplyServerScopedResult(
                        expectedServerId = expectedServerId,
                        currentServerId = app.serverConfigStore.activeServerId,
                        expectedUrl = serverUrl,
                        currentUrl = savedServerUrl,
                    )
                ) {
                    val activeId = app.serverConfigStore.activeServerId
                    if (activeId != null && activeId == expectedServerId) {
                        app.serverConfigStore.updateServerUrl(activeId, upgraded)
                    }
                    mainHandler.post {
                        if (
                            !isFinishing &&
                            !isDestroyed &&
                            shouldApplyServerScopedResult(
                                expectedServerId = expectedServerId,
                                currentServerId = app.serverConfigStore.activeServerId,
                                expectedUrl = serverUrl,
                                currentUrl = savedServerUrl,
                            )
                        ) {
                            savedServerUrl = upgraded
                            pendingRestoreUrl = upgraded
                            bypassShellCacheOnce = true
                            reloadTrigger++
                            syncUiState()
                        }
                    }
                }
                // Do not treat an HTTP redirect as server-unreachable / offline
                return@launch
            }

            HtmlFetchResult.Unreachable -> null
        }
        val freshHtml = fetchPair?.first
        val freshCsp = fetchPair?.second
        if (freshHtml == null) {
            if (reloadIfChanged) {
                val hasDownloads = app.downloadStore.listDownloadedBooks().isNotEmpty()
                mainHandler.post {
                    if (
                        !isFinishing &&
                        !isDestroyed &&
                        shouldApplyServerScopedResult(
                            expectedServerId = expectedServerId,
                            currentServerId = app.serverConfigStore.activeServerId,
                            expectedUrl = serverUrl,
                            currentUrl = savedServerUrl,
                        ) &&
                        !showOfflineLibrary &&
                        webErrorMessage == null
                    ) {
                        if (hasDownloads) {
                            showOfflineLibrary = true
                            clearResumeSnapshot()
                            startMediaControllerAndSync()
                        } else {
                            webErrorMessage = "Unable to reach the server. Check your connection and try again."
                        }
                        syncUiState()
                    }
                }
            }
            return@launch
        }
        val assetPaths = WebAssetCache.extractShellAssetPaths(freshHtml)
        if (assetPaths.isEmpty()) return@launch
        val missingUrls = assetPaths.mapNotNull { assetPath ->
            val assetUrl = WebAssetCache.resolveAssetUrl(serverUrl, assetPath) ?: return@mapNotNull null
            if (!webAssetCache.hasCachedAsset(serverUrl, assetUrl)) assetUrl else null
        }
        if (missingUrls.isNotEmpty()) {
            val semaphore = Semaphore(4)
            coroutineScope {
                for (assetUrl in missingUrls) {
                    launch(Dispatchers.IO) {
                        semaphore.acquire()
                        try {
                            val assetBytes = app.apiClient.fetchAssetBytes(assetUrl, cookie)
                            if (assetBytes != null) {
                                webAssetCache.writeCachedAsset(serverUrl, assetUrl, assetBytes)
                            }
                        } finally {
                            semaphore.release()
                        }
                    }
                }
            }
        }
        val result = webShellCache.writeCachedHtml(serverUrl, freshHtml, freshCsp)
        webAssetCache.pruneToMaxFiles(
            serverUrl = serverUrl,
            keepFilenames = assetPaths.map { it.substringAfterLast('/') }.toSet(),
        )
        if (reloadIfChanged && result.replacedPrevious) {
            mainHandler.post {
                if (
                    !isFinishing &&
                    !isDestroyed &&
                    shouldApplyServerScopedResult(
                        expectedServerId = expectedServerId,
                        currentServerId = app.serverConfigStore.activeServerId,
                        expectedUrl = serverUrl,
                        currentUrl = savedServerUrl,
                    ) &&
                    !showOfflineLibrary &&
                    !showServerSetup &&
                    webErrorMessage == null
                ) {
                    recordPendingReloadDiagnostic(
                        cause = "Shell cache updated",
                        detail = "Fresh index.html detected in background",
                    )
                    bypassShellCacheOnce = true
                    webView?.reload()
                }
            }
        }
    }
    shellRevalidateJobRef.getAndSet(nextJob)?.cancel()
}

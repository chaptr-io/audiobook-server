package com.audiobookserver.app.ui

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Intent
import android.net.Uri
import android.webkit.CookieManager
import android.webkit.WebView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.core.content.FileProvider
import androidx.lifecycle.lifecycleScope
import com.audiobookserver.app.AudiobookApplication
import com.audiobookserver.app.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Handles opening external URLs and cover images in external Android apps
 * while coordinating resume-snapshot capture around Activity transitions.
 */
internal object ExternalContentHelper {

    fun launchExternalIntent(
        activity: ComponentActivity,
        uri: Uri,
        clearResumeSnapshot: () -> Unit,
    ): Boolean {
        return try {
            val intent = Intent(Intent.ACTION_VIEW, uri).apply {
                addCategory(Intent.CATEGORY_BROWSABLE)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(intent)
            true
        } catch (_: ActivityNotFoundException) {
            clearResumeSnapshot()
            false
        }
    }

    fun openExternalUrl(
        activity: ComponentActivity,
        webView: WebView?,
        uri: Uri,
        captureResumeSnapshot: (showImmediately: Boolean, onDone: () -> Unit) -> Unit,
        clearResumeSnapshot: () -> Unit,
    ): Boolean {
        if (webView == null || !webView.isAttachedToWindow) {
            return launchExternalIntent(activity, uri, clearResumeSnapshot)
        }
        webView.postOnAnimation {
            webView.postOnAnimation {
                captureResumeSnapshot(true) {
                    launchExternalIntent(activity, uri, clearResumeSnapshot)
                }
            }
        }
        return true
    }

    fun openImageExternally(
        activity: ComponentActivity,
        app: AudiobookApplication,
        webView: WebView?,
        webCoverCache: WebCoverCache,
        rawUrl: String,
        title: String?,
        hasActiveNetwork: () -> Boolean,
        captureResumeSnapshot: (showImmediately: Boolean, onDone: () -> Unit) -> Unit,
        clearResumeSnapshot: () -> Unit,
    ) {
        val activeServerUrl = app.serverConfigStore.serverUrl
        val targetUrl = resolveCoverUrl(rawUrl, activeServerUrl)
        if (targetUrl == null) {
            Toast.makeText(activity, "Unable to open cover image", Toast.LENGTH_SHORT).show()
            return
        }

        if (!isTrustedServerOrigin(targetUrl, activeServerUrl)) {
            val parsedUri = runCatching { Uri.parse(targetUrl) }.getOrNull()
            if (
                parsedUri == null ||
                !openExternalUrl(activity, webView, parsedUri, captureResumeSnapshot, clearResumeSnapshot)
            ) {
                Toast.makeText(activity, "Unable to open cover image", Toast.LENGTH_SHORT).show()
            }
            return
        }

        val serverUrl = activeServerUrl ?: return
        val activeServerId = app.serverConfigStore.activeServerId
        activity.lifecycleScope.launch(Dispatchers.IO) {
            var bytes = webCoverCache.readCachedCover(serverUrl, targetUrl, serverId = activeServerId)
            if (bytes == null && hasActiveNetwork()) {
                val cookie = runCatching { CookieManager.getInstance().getCookie(targetUrl) }.getOrNull()
                val fetched = app.apiClient.fetchImageBytesBlocking(targetUrl, cookie)
                if (fetched != null) {
                    if (WebCoverCache.isCacheableCoverUrl(targetUrl, serverUrl)) {
                        runCatching {
                            webCoverCache.writeCachedCover(serverUrl, targetUrl, fetched, serverId = activeServerId)
                        }
                    }
                    bytes = fetched
                }
            }
            if (bytes == null) {
                val bookId = WebCoverCache.extractSameOriginCoverBookId(targetUrl, serverUrl)
                if (bookId != null) {
                    bytes = runCatching {
                        app.downloadStore.getLocalCoverFile(bookId)?.readBytes()
                    }.getOrNull()?.takeIf { it.isNotEmpty() }
                }
            }

            if (bytes == null) {
                withContext(Dispatchers.Main) {
                    Toast.makeText(activity, "Unable to load cover image", Toast.LENGTH_SHORT).show()
                }
                return@launch
            }

            val written = runCatching { writeSharedCoverFile(activity.cacheDir, bytes, title) }.getOrNull()
            withContext(Dispatchers.Main) {
                if (written == null || activity.isFinishing || activity.isDestroyed) {
                    if (!activity.isFinishing && !activity.isDestroyed) {
                        Toast.makeText(activity, "Unable to open cover image", Toast.LENGTH_SHORT).show()
                    }
                    return@withContext
                }
                val (sharedFile, mimeType) = written
                val contentUri = runCatching {
                    FileProvider.getUriForFile(
                        activity,
                        "${BuildConfig.APPLICATION_ID}.fileprovider",
                        sharedFile,
                    )
                }.getOrNull()
                if (contentUri == null) {
                    Toast.makeText(activity, "Unable to open cover image", Toast.LENGTH_SHORT).show()
                    return@withContext
                }

                val viewIntent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(contentUri, mimeType)
                    clipData = ClipData.newRawUri("cover", contentUri)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                val launchViewer = {
                    try {
                        activity.startActivity(viewIntent)
                    } catch (_: ActivityNotFoundException) {
                        clearResumeSnapshot()
                        Toast.makeText(
                            activity,
                            "No app found to view this image",
                            Toast.LENGTH_SHORT,
                        ).show()
                    }
                }
                if (webView == null || !webView.isAttachedToWindow) {
                    launchViewer()
                } else {
                    webView.postOnAnimation {
                        webView.postOnAnimation {
                            captureResumeSnapshot(true) {
                                launchViewer()
                            }
                        }
                    }
                }
            }
        }
    }
}

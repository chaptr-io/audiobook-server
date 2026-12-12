package com.audiobookserver.app.ui

import com.audiobookserver.app.media.parseEqBands

import android.Manifest
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Rect
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.PixelCopy
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.Toast
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewCompositionStrategy
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.media3.session.MediaController
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionToken
import com.audiobookserver.app.AudiobookApplication
import com.audiobookserver.app.BuildConfig
import com.audiobookserver.app.data.CoverContentProvider
import com.audiobookserver.app.data.BookDetailDto
import com.audiobookserver.app.data.BookmarkDto
import com.audiobookserver.app.data.DownloadsSnapshotDto
import com.audiobookserver.app.data.NativeNavStateDto
import com.audiobookserver.app.data.NativePlayerStateSnapshot
import com.audiobookserver.app.data.PlaybackHistoryStore
import com.audiobookserver.app.data.PlaybackPositionHistoryEntryDto
import com.audiobookserver.app.data.PlayerPreferencesDto
import com.audiobookserver.app.data.SavedServer
import com.audiobookserver.app.data.WebViewCookieSyncer
import com.audiobookserver.app.media.AudiobookMediaService
import com.audiobookserver.app.widget.WidgetUpdater
import com.google.common.util.concurrent.ListenableFuture
import com.google.common.util.concurrent.MoreExecutors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.guava.await
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import java.io.ByteArrayInputStream
import java.io.File
import kotlin.math.ceil

internal fun MainActivity.refreshNativeBookmarks(bookId: String) {
    lifecycleScope.launch(Dispatchers.IO) {
        val localBookmarks = app.downloadStore.getDownloadedBook(bookId)?.book?.bookmarks
        if (localBookmarks != null) {
            withContext(Dispatchers.Main) {
                if (nativeChromeState.activeBook?.id == bookId || playerSnapshot.bookId == bookId) {
                    if (!nativeChromeState.isOnline || nativeChromeState.bookmarks.isEmpty()) {
                        nativeChromeState.bookmarks = localBookmarks
                    }
                }
            }
        }
        if (!nativeChromeState.isOnline) return@launch
        runCatching {
            app.apiClient.getBookmarks(bookId)
        }.onSuccess { updated ->
            app.downloadStore.updateLocalBookBookmarks(bookId, updated)
            withContext(Dispatchers.Main) {
                if (nativeChromeState.activeBook?.id == bookId || playerSnapshot.bookId == bookId) {
                    nativeChromeState.bookmarks = updated
                    nativeChromeState.bookmarksError = null
                }
            }
        }.onFailure { err ->
            android.util.Log.w("MainActivity", "Failed to refresh bookmarks for $bookId: ${err.message}")
        }
    }
}

internal fun MainActivity.refreshNativePlaybackHistory(bookId: String) {
    val local = app.playbackHistoryStore.read(bookId)
    nativeChromeState.playbackHistory = local
    if (!nativeChromeState.isOnline) return
    lifecycleScope.launch(Dispatchers.IO) {
        runCatching {
            app.apiClient.getPlaybackHistory(bookId)
        }.onSuccess { serverItems ->
            val merged = PlaybackHistoryStore.mergeEntries(
                serverItems = serverItems,
                localItems = app.playbackHistoryStore.read(bookId),
            )
            app.playbackHistoryStore.write(bookId, merged)
            withContext(Dispatchers.Main) {
                if (nativeChromeState.activeBook?.id == bookId || playerSnapshot.bookId == bookId) {
                    nativeChromeState.playbackHistory = merged
                }
            }
        }.onFailure { err ->
            android.util.Log.w("MainActivity", "Failed to refresh playback history for $bookId: ${err.message}")
        }
    }
}

internal fun MainActivity.jumpToNativeHistoryEntry(entry: PlaybackPositionHistoryEntryDto) {
    jsBridge.jumpToHistoryEntry(entry.trackId, entry.positionSec)
}

internal fun MainActivity.clearNativePlaybackHistory(bookId: String) {
    app.playbackHistoryStore.clear(bookId)
    nativeChromeState.playbackHistory = emptyList()
    if (!nativeChromeState.isOnline) return
    lifecycleScope.launch(Dispatchers.IO) {
        runCatching {
            app.apiClient.clearPlaybackHistory(bookId)
        }.onFailure { err ->
            android.util.Log.w("MainActivity", "Failed to clear playback history for $bookId: ${err.message}")
        }
    }
}

internal fun MainActivity.createNativeBookmark(bookId: String, title: String?) {
    val snap = if (playerSnapshot.bookId == bookId) playerSnapshot else nativeChromeState.playerSnapshot
    val activeDetail = nativeChromeState.activeBook?.takeIf { it.id == bookId }
    val tracks = activeDetail?.tracks
        ?: app.downloadStore.getDownloadedBook(bookId)?.book?.tracks.orEmpty()
    val overallTimeSec = if (tracks.isNotEmpty()) {
        com.audiobookserver.app.media.ChapterTimelineHelper.computeOverallPosition(
            tracks = tracks,
            trackIndex = snap.trackIndex,
            positionSec = snap.currentTime,
        )
    } else {
        snap.currentTime
    }
    val resolvedTrackId = snap.trackId?.takeIf { it.isNotBlank() }
        ?: tracks.getOrNull(snap.trackIndex)?.id
    nativeChromeState.bookmarksBusy = true
    nativeChromeState.bookmarksError = null
    lifecycleScope.launch(Dispatchers.IO) {
        val onlineNow = hasActiveNetwork()
        val apiResult = if (onlineNow) {
            runCatching {
                app.apiClient.createBookmark(
                    bookId = bookId,
                    trackId = resolvedTrackId,
                    positionSec = snap.currentTime,
                    title = title,
                    timeSec = overallTimeSec,
                )
                app.apiClient.getBookmarks(bookId)
            }
        } else {
            Result.failure(java.io.IOException("offline"))
        }

        apiResult.onSuccess { updated ->
            app.downloadStore.updateLocalBookBookmarks(bookId, updated)
            withContext(Dispatchers.Main) {
                nativeChromeState.bookmarks = updated
                nativeChromeState.bookmarksBusy = false
                nativeChromeState.bookmarksError = null
            }
        }.onFailure { err ->
            val nowIso = java.time.Instant.now().toString()
            val localId = "local-bm-${System.currentTimeMillis()}-${java.util.UUID.randomUUID().toString().take(6)}"
            val localBookmark = BookmarkDto(
                id = localId,
                bookId = bookId,
                trackId = resolvedTrackId,
                positionSec = snap.currentTime,
                timeSec = overallTimeSec,
                title = title?.trim()?.takeIf { it.isNotBlank() } ?: "Bookmark",
                createdAt = nowIso,
                updatedAt = nowIso,
            )
            val baseList = app.downloadStore.getDownloadedBook(bookId)?.book?.bookmarks
                ?: nativeChromeState.bookmarks
            val nextList = (baseList + localBookmark).sortedBy { it.timeSec.takeIf { t -> t > 0.0 } ?: it.positionSec }
            app.downloadStore.updateLocalBookBookmarks(bookId, nextList)
            app.offlineSyncStore.recordBookmarkOp(
                com.audiobookserver.app.data.PendingBookmarkOp(
                    id = "op-${java.util.UUID.randomUUID()}",
                    bookId = bookId,
                    op = "create",
                    bookmarkId = localId,
                    trackId = resolvedTrackId,
                    positionSec = snap.currentTime,
                    timeSec = overallTimeSec,
                    title = localBookmark.title,
                    createdAt = nowIso,
                )
            )
            app.downloadManager.refreshSnapshot()
            android.util.Log.d("MainActivity", "Queued offline bookmark create for $bookId (${err.message})")
            withContext(Dispatchers.Main) {
                nativeChromeState.bookmarks = nextList
                nativeChromeState.bookmarksBusy = false
                nativeChromeState.bookmarksError = null
            }
        }
    }
}

internal fun MainActivity.updateNativeBookmark(bookId: String, bookmarkId: String, title: String) {
    val trimmed = title.trim()
    if (trimmed.isEmpty()) return
    nativeChromeState.bookmarksBusy = true
    nativeChromeState.bookmarksError = null
    lifecycleScope.launch(Dispatchers.IO) {
        val onlineNow = hasActiveNetwork() && !bookmarkId.startsWith("local-bm-")
        val apiResult = if (onlineNow) {
            runCatching {
                app.apiClient.updateBookmark(bookId, bookmarkId, trimmed)
                app.apiClient.getBookmarks(bookId)
            }
        } else {
            Result.failure(java.io.IOException("offline"))
        }

        apiResult.onSuccess { updated ->
            app.downloadStore.updateLocalBookBookmarks(bookId, updated)
            withContext(Dispatchers.Main) {
                nativeChromeState.bookmarks = updated
                nativeChromeState.bookmarksBusy = false
                nativeChromeState.bookmarksError = null
            }
        }.onFailure { err ->
            val nowIso = java.time.Instant.now().toString()
            val baseList = app.downloadStore.getDownloadedBook(bookId)?.book?.bookmarks
                ?: nativeChromeState.bookmarks
            val nextList = baseList.map { bm ->
                if (bm.id == bookmarkId) bm.copy(title = trimmed, updatedAt = nowIso) else bm
            }
            app.downloadStore.updateLocalBookBookmarks(bookId, nextList)
            app.offlineSyncStore.recordBookmarkOp(
                com.audiobookserver.app.data.PendingBookmarkOp(
                    id = "op-${java.util.UUID.randomUUID()}",
                    bookId = bookId,
                    op = "update",
                    bookmarkId = bookmarkId,
                    title = trimmed,
                    createdAt = nowIso,
                )
            )
            app.downloadManager.refreshSnapshot()
            android.util.Log.d("MainActivity", "Queued offline bookmark update $bookmarkId (${err.message})")
            withContext(Dispatchers.Main) {
                nativeChromeState.bookmarks = nextList
                nativeChromeState.bookmarksBusy = false
                nativeChromeState.bookmarksError = null
            }
        }
    }
}

internal fun MainActivity.deleteNativeBookmark(bookId: String, bookmarkId: String) {
    nativeChromeState.bookmarksBusy = true
    nativeChromeState.bookmarksError = null
    lifecycleScope.launch(Dispatchers.IO) {
        val onlineNow = hasActiveNetwork() && !bookmarkId.startsWith("local-bm-")
        val apiResult = if (onlineNow) {
            runCatching {
                app.apiClient.deleteBookmark(bookId, bookmarkId)
                app.apiClient.getBookmarks(bookId)
            }
        } else {
            Result.failure(java.io.IOException("offline"))
        }

        apiResult.onSuccess { updated ->
            app.downloadStore.updateLocalBookBookmarks(bookId, updated)
            withContext(Dispatchers.Main) {
                nativeChromeState.bookmarks = updated
                nativeChromeState.bookmarksBusy = false
                nativeChromeState.bookmarksError = null
            }
        }.onFailure { err ->
            val nowIso = java.time.Instant.now().toString()
            val baseList = app.downloadStore.getDownloadedBook(bookId)?.book?.bookmarks
                ?: nativeChromeState.bookmarks
            val nextList = baseList.filterNot { it.id == bookmarkId }
            app.downloadStore.updateLocalBookBookmarks(bookId, nextList)
            app.offlineSyncStore.recordBookmarkOp(
                com.audiobookserver.app.data.PendingBookmarkOp(
                    id = "op-${java.util.UUID.randomUUID()}",
                    bookId = bookId,
                    op = "delete",
                    bookmarkId = bookmarkId,
                    createdAt = nowIso,
                )
            )
            app.downloadManager.refreshSnapshot()
            android.util.Log.d("MainActivity", "Queued offline bookmark delete $bookmarkId (${err.message})")
            withContext(Dispatchers.Main) {
                nativeChromeState.bookmarks = nextList
                nativeChromeState.bookmarksBusy = false
                nativeChromeState.bookmarksError = null
            }
        }
    }
}

internal fun MainActivity.jumpToNativeBookmark(detail: BookDetailDto?, bm: BookmarkDto) {
    val title = bm.title.orEmpty()
    if (detail != null && !bm.trackId.isNullOrBlank()) {
        val trackIdx = detail.tracks.indexOfFirst { it.id == bm.trackId }
        if (trackIdx >= 0) {
            jsBridge.jumpToBookmark(trackIdx, bm.positionSec, title, true)
            return
        }
    }
    val overallFallback = bm.timeSec.takeIf { it > 0.0 } ?: bm.positionSec
    if (detail != null && detail.tracks.isNotEmpty()) {
        var remaining = overallFallback.coerceAtLeast(0.0)
        var resolvedIdx = 0
        var resolvedPos = remaining
        for ((idx, track) in detail.tracks.withIndex()) {
            val dur = track.durationSec.coerceAtLeast(0.0)
            if (remaining < dur || idx == detail.tracks.lastIndex) {
                resolvedIdx = idx
                resolvedPos = remaining.coerceIn(0.0, dur.takeIf { it > 0 } ?: remaining)
                break
            }
            remaining -= dur
        }
        jsBridge.jumpToBookmark(resolvedIdx, resolvedPos, title, true)
        return
    }
    jsBridge.seek(overallFallback)
}


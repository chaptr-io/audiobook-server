package com.audiobookserver.app.ui


import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.unit.dp
import androidx.lifecycle.lifecycleScope
import com.audiobookserver.app.data.BookDetailDto
import com.audiobookserver.app.data.BookmarkDto
import com.audiobookserver.app.data.PlaybackHistoryStore
import com.audiobookserver.app.data.PlaybackPositionHistoryEntryDto
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.launch
import com.audiobookserver.app.data.suspendRunCatching

internal fun MainActivity.refreshNativeBookmarks(bookId: String) {
    lifecycleScope.launch(Dispatchers.IO) {
        val localBookmarks = app.downloadStore.getDownloadedBook(bookId)?.book?.bookmarks
        if (localBookmarks != null) {
            withContext(Dispatchers.Main) {
                if (nativeChromeState.activeBook?.id == bookId || playerSnapshot.bookId == bookId) {
                    if (!nativeChromeState.isOnline || nativeChromeState.bookmarksBookId != bookId) {
                        nativeChromeState.bookmarks = localBookmarks
                        nativeChromeState.bookmarksBookId = bookId
                    }
                }
            }
        }
        if (!nativeChromeState.isOnline) return@launch
        if (app.offlineSyncStore.getPendingBookmarkOps(bookId).isNotEmpty()) {
            return@launch
        }
        suspendRunCatching {
            app.apiClient.getBookmarks(bookId)
        }.onSuccess { updated ->
            if (app.offlineSyncStore.getPendingBookmarkOps(bookId).isNotEmpty()) {
                return@onSuccess
            }
            app.downloadStore.updateLocalBookBookmarks(bookId, updated)
            withContext(Dispatchers.Main) {
                if (nativeChromeState.activeBook?.id == bookId || playerSnapshot.bookId == bookId) {
                    nativeChromeState.bookmarks = updated
                    nativeChromeState.bookmarksBookId = bookId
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
        suspendRunCatching {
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
        suspendRunCatching {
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
    val currentBookmarksSnapshot = nativeChromeState.bookmarks
    nativeChromeState.bookmarksBusy = true
    nativeChromeState.bookmarksError = null
    lifecycleScope.launch(Dispatchers.IO) {
        val onlineNow = hasActiveNetwork()
        val createResult = if (onlineNow) {
            suspendRunCatching {
                app.apiClient.createBookmark(
                    bookId = bookId,
                    trackId = resolvedTrackId,
                    positionSec = snap.currentTime,
                    title = title,
                    timeSec = overallTimeSec,
                )
            }
        } else {
            Result.failure(java.io.IOException("offline"))
        }

        createResult.onSuccess { created ->
            // Refresh from server best-effort; never queue a duplicate offline create if only the
            // follow-up list fetch fails transiently.
            val updated = suspendRunCatching { app.apiClient.getBookmarks(bookId) }.getOrNull()
                ?: run {
                    val baseList = app.downloadStore.getDownloadedBook(bookId)?.book?.bookmarks
                        ?: currentBookmarksSnapshot
                    (baseList.filterNot { it.id == created.id } + created)
                        .sortedBy { it.timeSec.takeIf { t -> t > 0.0 } ?: it.positionSec }
                }
            app.downloadStore.updateLocalBookBookmarks(bookId, updated)
            withContext(Dispatchers.Main) {
                nativeChromeState.bookmarks = updated
                nativeChromeState.bookmarksBookId = bookId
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
                ?: currentBookmarksSnapshot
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
                nativeChromeState.bookmarksBookId = bookId
                nativeChromeState.bookmarksBusy = false
                nativeChromeState.bookmarksError = null
            }
        }
    }
}

internal fun MainActivity.updateNativeBookmark(bookId: String, bookmarkId: String, title: String) {
    val trimmed = title.trim()
    if (trimmed.isEmpty()) return
    val currentBookmarksSnapshot = nativeChromeState.bookmarks
    nativeChromeState.bookmarksBusy = true
    nativeChromeState.bookmarksError = null
    lifecycleScope.launch(Dispatchers.IO) {
        val onlineNow = hasActiveNetwork() && !bookmarkId.startsWith("local-bm-")
        val apiResult = if (onlineNow) {
            suspendRunCatching {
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
                nativeChromeState.bookmarksBookId = bookId
                nativeChromeState.bookmarksBusy = false
                nativeChromeState.bookmarksError = null
            }
        }.onFailure { err ->
            val nowIso = java.time.Instant.now().toString()
            val baseList = app.downloadStore.getDownloadedBook(bookId)?.book?.bookmarks
                ?: currentBookmarksSnapshot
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
                nativeChromeState.bookmarksBookId = bookId
                nativeChromeState.bookmarksBusy = false
                nativeChromeState.bookmarksError = null
            }
        }
    }
}

internal fun MainActivity.deleteNativeBookmark(bookId: String, bookmarkId: String) {
    val currentBookmarksSnapshot = nativeChromeState.bookmarks
    nativeChromeState.bookmarksBusy = true
    nativeChromeState.bookmarksError = null
    lifecycleScope.launch(Dispatchers.IO) {
        val onlineNow = hasActiveNetwork() && !bookmarkId.startsWith("local-bm-")
        val apiResult = if (onlineNow) {
            suspendRunCatching {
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
                nativeChromeState.bookmarksBookId = bookId
                nativeChromeState.bookmarksBusy = false
                nativeChromeState.bookmarksError = null
            }
        }.onFailure { err ->
            val nowIso = java.time.Instant.now().toString()
            val baseList = app.downloadStore.getDownloadedBook(bookId)?.book?.bookmarks
                ?: currentBookmarksSnapshot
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
                nativeChromeState.bookmarksBookId = bookId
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
            jsBridge.jumpToBookmarkNative(trackIdx, bm.positionSec, title, true)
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
        jsBridge.jumpToBookmarkNative(resolvedIdx, resolvedPos, title, true)
        return
    }
    jsBridge.seekNative(overallFallback)
}


package com.audiobookserver.app.media

import android.os.SystemClock
import android.util.Log
import androidx.media3.common.Player
import com.audiobookserver.app.data.ApiHttpException
import com.audiobookserver.app.data.BookDetailDto
import com.audiobookserver.app.data.OfflineSyncStore
import com.audiobookserver.app.data.ProgressDto
import com.audiobookserver.app.data.UpsertProgressResponse
import com.audiobookserver.app.widget.WidgetUpdater
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.IOException
import kotlin.math.max
import kotlin.math.min

internal fun AudiobookMediaService.currentLocalPositionForBook(book: BookDetailDto): SafeSyncPosition? {
    return resolveSafeSyncPosition(
        mediaItemCount = player.mediaItemCount,
        isPlayerIdle = player.playbackState == Player.STATE_IDLE,
        reportedTrackIndex = player.currentMediaItemIndex,
        reportedPositionSec = player.currentPosition / 1000.0,
        lastValidTrackIndex = lastValidTrackIndex,
        lastValidPositionSec = lastValidPositionSec,
        trackCount = book.tracks.size,
    )
}

internal suspend fun AudiobookMediaService.fetchAndReconcileServerProgress(book: BookDetailDto): BookDetailDto? {
    if (!hasActiveNetwork()) return null
    return withContext(Dispatchers.IO) {
        try {
            app.offlineSyncStore.flushAll(app.apiClient, app.downloadStore)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Throwable) {
            Log.w(AudiobookMediaService.TAG, "Offline sync flush failed during resume", e)
        }
        val fresh = try {
            app.apiClient.getBook(book.id, versionId = book.activeVersionId).also {
                lastServerUnreachableMs = 0L
            }
        } catch (e: ApiHttpException) {
            if (e.statusCode >= 500) {
                lastServerUnreachableMs = SystemClock.elapsedRealtime()
            }
            return@withContext null
        } catch (_: IOException) {
            lastServerUnreachableMs = SystemClock.elapsedRealtime()
            return@withContext null
        } catch (e: CancellationException) {
            throw e
        } catch (_: Throwable) {
            return@withContext null
        }
        val pendingProg = app.offlineSyncStore.getPendingProgress(book.id)
        val reconciled = OfflineSyncStore.reconcileProgress(fresh.progress, pendingProg)
        if (reconciled != fresh.progress) {
            fresh.copy(progress = reconciled)
        } else {
            fresh
        }
    }
}

internal fun AudiobookMediaService.applyRemoteSeek(
    book: BookDetailDto,
    targetTrackId: String?,
    targetPositionSec: Double,
    remoteProgress: ProgressDto?,
    freshBook: BookDetailDto? = null,
) {
    if (book.tracks.isEmpty() || player.mediaItemCount == 0) return
    val maxIdx = min(book.tracks.lastIndex, player.mediaItemCount - 1)
    val currentIdx = player.currentMediaItemIndex.coerceIn(0, maxIdx)
    val targetIdx: Int
    val resolvedPositionSec: Double
    when {
        !targetTrackId.isNullOrBlank() -> {
            val found = book.tracks.indexOfFirst { it.id == targetTrackId }
            if (found in 0..maxIdx) {
                targetIdx = found
                resolvedPositionSec = targetPositionSec
            } else {
                val resolved = ChapterTimelineHelper.resolveProgressForTracks(
                    tracks = book.tracks.take(maxIdx + 1),
                    trackId = targetTrackId,
                    positionSec = targetPositionSec,
                    overallPositionSec = remoteProgress?.overallPositionSec,
                    fallbackDurationSec = book.durationSec,
                )
                targetIdx = resolved.trackIndex.coerceIn(0, maxIdx)
                resolvedPositionSec = resolved.positionSec
            }
        }
        targetPositionSec <= 0.0 -> {
            targetIdx = 0
            resolvedPositionSec = 0.0
        }
        else -> {
            val resolved = ChapterTimelineHelper.resolveProgressForTracks(
                tracks = book.tracks.take(maxIdx + 1),
                trackId = null,
                positionSec = targetPositionSec,
                overallPositionSec = remoteProgress?.overallPositionSec ?: targetPositionSec,
                fallbackDurationSec = book.durationSec,
            )
            targetIdx = resolved.trackIndex.coerceIn(0, maxIdx)
            resolvedPositionSec = resolved.positionSec
        }
    }
    val track = book.tracks[targetIdx]
    val effectiveDur = when {
        track.durationSec > 0.0 -> track.durationSec
        targetIdx == player.currentMediaItemIndex && player.duration > 0L -> player.duration / 1000.0
        else -> 0.0
    }
    val safePos = if (resolvedPositionSec.isFinite()) max(0.0, resolvedPositionSec) else 0.0
    val clampedSec = if (effectiveDur > 0.0) safePos.coerceIn(0.0, effectiveDur) else safePos
    val clampedPosMs = (clampedSec * 1000.0).toLong()

    val updatedBook = when {
        freshBook != null && freshBook.id == book.id &&
            freshBook.tracks.map { it.id } == book.tracks.map { it.id } -> {
            timeline = ChapterTimelineHelper.buildBookTimeline(freshBook)
            freshBook
        }
        remoteProgress != null -> book.copy(progress = remoteProgress)
        else -> book
    }
    activeBook = updatedBook

    cancelRecovery()
    isApplyingRemoteProgress = true
    try {
        if (targetIdx != player.currentMediaItemIndex) {
            player.seekTo(targetIdx, clampedPosMs)
        } else {
            player.seekTo(clampedPosMs)
        }
    } finally {
        isApplyingRemoteProgress = false
    }

    val isActivelyPlaying = player.isPlaying || player.playWhenReady
    recordValidPlaybackPosition(targetIdx, clampedSec)
    val remoteMs = remoteProgress?.let {
        parseIsoEpochMs(it.clientUpdatedAt.ifBlank { it.serverUpdatedAt })
    }
    if (isActivelyPlaying) {
        localProgressUpdatedAtMs = System.currentTimeMillis()
        hasUnsyncedLocalChange = true
    } else {
        if (remoteMs != null) {
            localProgressUpdatedAtMs = remoteMs
        }
        hasUnsyncedLocalChange = false
    }
    if (remoteProgress != null) {
        val bookIdToUpdate = updatedBook.id
        val expectedServerId = app.serverConfigStore.activeServerId
        app.applicationScope.launch(Dispatchers.IO) {
            if (app.serverConfigStore.activeServerId != expectedServerId) return@launch
            app.downloadStore.updateLocalBookProgress(bookIdToUpdate, remoteProgress)
        }
    }
    persistLastPlayedSnapshot(overrideTrackIndex = targetIdx, overridePositionSec = clampedSec)
    emitSnapshot(overrideProgress = remoteProgress)
    WidgetUpdater.requestUpdate(this)
}

internal fun AudiobookMediaService.clearPausedPlayerWithoutSync(remoteProgress: ProgressDto) {
    val book = activeBook ?: return
    cancelPendingSyncAndResume()
    cancelRecovery()
    if (bookmarkReturnState?.bookId == book.id) {
        bookmarkReturnState = null
    }
    if (app.serverConfigStore.lastPlayed?.bookId == book.id) {
        app.serverConfigStore.lastPlayed = null
    }
    val bookIdToClean = book.id
    val expectedServerId = app.serverConfigStore.activeServerId
    app.applicationScope.launch(Dispatchers.IO) {
        if (app.serverConfigStore.activeServerId != expectedServerId) return@launch
        app.offlineSyncStore.removePendingProgress(setOf(bookIdToClean))
        app.downloadStore.updateLocalBookProgress(bookIdToClean, remoteProgress)
    }
    progressSync.onPaused()
    app.serverConfigStore.miniPlayerOpen = false
    activeBook = null
    timeline = BookTimeline(emptyList(), emptyList(), 0.0, emptyList())
    lastValidTrackIndex = null
    lastValidPositionSec = null
    localProgressUpdatedAtMs = null
    hasUnsyncedLocalChange = false
    player.stop()
    player.clearMediaItems()
    sleepTimer.onPlayStateChanged(false)
    updateShakeDetectorState()
    emitSnapshot()
    WidgetUpdater.requestUpdate(this)
}

internal fun AudiobookMediaService.dismissBooksWithoutSync(bookIds: Set<String>) {
    if (bookIds.isEmpty()) return
    val clearedLastPlayed = app.serverConfigStore.lastPlayed?.bookId in bookIds
    if (clearedLastPlayed) {
        app.serverConfigStore.lastPlayed = null
    }
    if (bookmarkReturnState?.bookId in bookIds) {
        bookmarkReturnState = null
    }
    val expectedServerId = app.serverConfigStore.activeServerId
    val book = activeBook
    if (book == null || book.id !in bookIds) {
        app.applicationScope.launch(Dispatchers.IO) {
            if (app.serverConfigStore.activeServerId != expectedServerId) return@launch
            app.offlineSyncStore.removePendingProgress(bookIds)
        }
        if (clearedLastPlayed) {
            WidgetUpdater.requestUpdate(this)
        }
        return
    }

    val safePos = currentLocalPositionForBook(book)
    val sessionPayload = if (safePos != null) {
        val overallPos = ChapterTimelineHelper.computeOverallPosition(
            book.tracks,
            safePos.trackIndex,
            safePos.positionSec,
        )
        progressSync.buildFlushPayload(
            endPositionSec = overallPos,
            force = true,
            clearAfter = true,
            playbackRate = player.playbackParameters.speed,
        )
    } else {
        progressSync.onPaused()
        null
    }

    cancelPendingSyncAndResume()
    cancelRecovery()
    searchCache.clear()
    app.serverConfigStore.miniPlayerOpen = false
    activeBook = null
    timeline = BookTimeline(emptyList(), emptyList(), 0.0, emptyList())
    lastValidTrackIndex = null
    lastValidPositionSec = null
    localProgressUpdatedAtMs = null
    hasUnsyncedLocalChange = false
    player.stop()
    player.clearMediaItems()
    sleepTimer.onPlayStateChanged(false)
    updateShakeDetectorState()
    emitSnapshot()
    WidgetUpdater.requestUpdate(this)

    app.applicationScope.launch(Dispatchers.IO) {
        if (app.serverConfigStore.activeServerId != expectedServerId) return@launch
        app.offlineSyncStore.removePendingProgress(bookIds)
        if (sessionPayload != null) {
            app.offlineSyncStore.recordSession(sessionPayload)
            app.offlineSyncStore.flushAll(app.apiClient, app.downloadStore)
        }
    }
}

internal fun AudiobookMediaService.applyRemoteProgressToPausedPlayer(
    remote: ProgressDto,
    freshBook: BookDetailDto? = null,
) {
    val book = activeBook ?: return
    if (book.id != remote.bookId) return
    if (player.isPlaying || player.playWhenReady || isResuming) return

    val safePos = currentLocalPositionForBook(book)
    val localTrackId = safePos?.let { book.tracks.getOrNull(it.trackIndex)?.id }
        ?: book.tracks.getOrNull(player.currentMediaItemIndex.coerceIn(0, max(0, book.tracks.lastIndex)))?.id
    val localPosSec = safePos?.positionSec ?: max(0.0, player.currentPosition / 1000.0)
    val hasPending = app.offlineSyncStore.getPendingProgress(book.id) != null
    val mappedRemote = ChapterTimelineHelper.remapProgressToTracks(
        book.tracks,
        remote,
        book.durationSec,
    ) ?: remote

    when (
        val decision = resolveRemoteProgressDecision(
            mode = RemoteProgressMode.PASSIVE_SYNC,
            localTrackId = localTrackId,
            localPositionSec = localPosSec,
            localWasFinished = book.progress?.isFinished == true,
            hasUnsyncedLocalChange = hasUnsyncedLocalChange || hasPending,
            localUpdatedAtMs = localProgressUpdatedAtMs,
            remoteProgress = mappedRemote,
        )
    ) {
        is RemoteProgressDecision.SeekTo -> {
            applyRemoteSeek(
                book = book,
                targetTrackId = decision.trackId,
                targetPositionSec = decision.positionSec,
                remoteProgress = mappedRemote,
                freshBook = freshBook,
            )
        }
        is RemoteProgressDecision.ClearPausedPlayer -> {
            clearPausedPlayerWithoutSync(mappedRemote)
        }
        is RemoteProgressDecision.KeepLocal -> {
            val remoteMs = parseIsoEpochMs(mappedRemote.clientUpdatedAt.ifBlank { mappedRemote.serverUpdatedAt })
            val localMs = localProgressUpdatedAtMs
            if (remoteMs != null && (localMs == null || remoteMs >= localMs)) {
                val updatedBook = if (
                    freshBook != null && freshBook.id == book.id &&
                        freshBook.tracks.map { it.id } == book.tracks.map { it.id }
                ) {
                    timeline = ChapterTimelineHelper.buildBookTimeline(freshBook)
                    freshBook
                } else {
                    book.copy(progress = mappedRemote)
                }
                activeBook = updatedBook
                localProgressUpdatedAtMs = remoteMs
                val bookIdToUpdate = updatedBook.id
                val expectedServerId = app.serverConfigStore.activeServerId
                app.applicationScope.launch(Dispatchers.IO) {
                    if (app.serverConfigStore.activeServerId != expectedServerId) return@launch
                    app.downloadStore.updateLocalBookProgress(bookIdToUpdate, mappedRemote)
                }
            }
        }
    }
}

internal fun AudiobookMediaService.syncActiveBookFromServer() {
    val book = activeBook ?: return
    if (player.isPlaying || player.playWhenReady || isResuming) return
    if (remoteSyncJob?.isActive == true) return
    val elapsed = SystemClock.elapsedRealtime() - lastRemoteSyncCompletedMs
    if (elapsed in 0 until AudiobookMediaService.PASSIVE_SYNC_DEBOUNCE_MS) return
    if (!hasActiveNetwork()) return

    val gen = playbackGeneration
    val targetBookId = book.id
    remoteSyncJob = serviceScope.launch {
        try {
            val fresh = fetchAndReconcileServerProgress(book) ?: return@launch
            if (gen != playbackGeneration || activeBook?.id != targetBookId) return@launch
            if (player.isPlaying || player.playWhenReady || isResuming) return@launch
            lastRemoteSyncCompletedMs = SystemClock.elapsedRealtime()
            val remote = fresh.progress
            if (remote != null) {
                applyRemoteProgressToPausedPlayer(remote, freshBook = fresh)
            }
        } finally {
            if (gen == playbackGeneration) {
                remoteSyncJob = null
            }
        }
    }
}

internal fun AudiobookMediaService.onServerProgressSynced(bookId: String, response: UpsertProgressResponse) {
    if (activeBook?.id != bookId) return
    val serverMs = parseIsoEpochMs(
        response.progress.clientUpdatedAt.ifBlank { response.progress.serverUpdatedAt }
    )
    if (response.applied) {
        if (serverMs != null) {
            localProgressUpdatedAtMs = maxOf(localProgressUpdatedAtMs ?: serverMs, serverMs)
        }
        if (!player.isPlaying && app.offlineSyncStore.getPendingProgress(bookId) == null) {
            hasUnsyncedLocalChange = false
        }
    } else if (!player.isPlaying && !player.playWhenReady && !isResuming) {
        applyRemoteProgressToPausedPlayer(response.progress)
    }
}


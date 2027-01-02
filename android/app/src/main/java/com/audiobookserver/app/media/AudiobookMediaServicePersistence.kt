package com.audiobookserver.app.media

import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import com.audiobookserver.app.data.CoverContentProvider
import com.audiobookserver.app.data.DownloadSyncHelper
import com.audiobookserver.app.data.FileAtomics
import com.audiobookserver.app.data.LastPlayedSnapshot
import com.audiobookserver.app.data.NativePlayerStateSnapshot
import com.audiobookserver.app.data.ProgressDto
import com.audiobookserver.app.data.ServerConfigStore
import com.audiobookserver.app.data.UpsertProgressRequest
import com.audiobookserver.app.data.suspendRunCatching
import com.audiobookserver.app.widget.WidgetUpdater
import java.time.Instant
import kotlin.math.max
import kotlin.math.min
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

internal fun AudiobookMediaService.flushProgressAndSession(
    forceSession: Boolean,
    clearSession: Boolean,
    isFinished: Boolean = false,
    creditDuration: Boolean? = null,
    overrideTrackIndex: Int? = null,
    overridePositionSec: Double? = null,
    requireActiveOrDirty: Boolean = false,
) {
    val book = activeBook ?: return
    if (bookmarkReturnState?.bookId == book.id) return
    val safePos = resolveSafeSyncPosition(
        mediaItemCount = player.mediaItemCount,
        isPlayerIdle = player.playbackState == Player.STATE_IDLE,
        reportedTrackIndex = player.currentMediaItemIndex,
        reportedPositionSec = player.currentPosition / 1000.0,
        lastValidTrackIndex = lastValidTrackIndex,
        lastValidPositionSec = lastValidPositionSec,
        trackCount = book.tracks.size,
        overrideTrackIndex = overrideTrackIndex,
        overridePositionSec = overridePositionSec,
    ) ?: return
    val trackIdx = safePos.trackIndex
    val track = book.tracks.getOrNull(trackIdx) ?: return
    val posSec = safePos.positionSec
    val overallPos = ChapterTimelineHelper.computeOverallPosition(book.tracks, trackIdx, posSec)

    val sessionPayload = progressSync.buildFlushPayload(
        endPositionSec = overallPos,
        force = forceSession,
        clearAfter = clearSession,
        playbackRate = player.playbackParameters.speed,
    )

    val shouldSyncProgress =
        !requireActiveOrDirty ||
            player.isPlaying ||
            hasUnsyncedLocalChange ||
            overridePositionSec != null ||
            isFinished

    val bookIdToRecord = book.id
    var progressReq: UpsertProgressRequest? = null
    var localProgressDto: ProgressDto? = null
    if (shouldSyncProgress) {
        val nowMs = System.currentTimeMillis()
        val nowIso = Instant.ofEpochMilli(nowMs).toString()
        localProgressUpdatedAtMs = nowMs
        if (!player.isPlaying) {
            hasUnsyncedLocalChange = false
        }

        persistLastPlayedSnapshot(overrideTrackIndex = trackIdx, overridePositionSec = posSec)

        progressReq = UpsertProgressRequest(
            trackId = track.id,
            positionSec = posSec,
            overallPositionSec = overallPos,
            isFinished = isFinished,
            creditDuration = creditDuration,
            updatedAt = nowIso,
        )
        localProgressDto = ProgressDto(
            bookId = book.id,
            trackId = track.id,
            positionSec = posSec,
            overallPositionSec = overallPos,
            isFinished = isFinished,
            finishedAt = if (isFinished) nowIso else null,
            clientUpdatedAt = nowIso,
            serverUpdatedAt = nowIso,
        )
    }

    if (progressReq != null || sessionPayload != null) {
        val capturedServerId = app.serverConfigStore.activeServerId ?: ServerConfigStore.DEFAULT_SERVER_ID
        val reqToRecord = progressReq
        val localDtoToRecord = localProgressDto
        val payloadToRecord = sessionPayload
        app.applicationScope.launch(Dispatchers.IO) {
            // Do not re-queue progress or listening sessions after explicit logout cleared tokens.
            if (!app.authTokenStore.hasTokensForServer(capturedServerId)) {
                return@launch
            }
            if (reqToRecord != null && localDtoToRecord != null) {
                app.offlineSyncStore.recordProgress(
                    bookId = bookIdToRecord,
                    request = reqToRecord,
                    notifyQueueChanged = false,
                    serverId = capturedServerId,
                )
                app.downloadStore.updateLocalBookProgress(
                    bookId = bookIdToRecord,
                    progress = localDtoToRecord,
                    serverId = capturedServerId,
                )
            }
            if (payloadToRecord != null) {
                app.offlineSyncStore.recordSession(
                    request = payloadToRecord,
                    notifyQueueChanged = false,
                    serverId = capturedServerId,
                )
            }
            val currentActiveServerId = app.serverConfigStore.activeServerId ?: ServerConfigStore.DEFAULT_SERVER_ID
            val remaining = if (currentActiveServerId == capturedServerId) {
                app.offlineSyncStore.flushAll(app.apiClient, app.downloadStore) { syncedBookId, response ->
                    serviceScope.launch(Dispatchers.Main.immediate) {
                        onServerProgressSynced(syncedBookId, response)
                    }
                }
            } else {
                // Active server switched before this flush ran; keep queued for capturedServerId
                // and let OfflineSyncWorker flush it with a server-scoped ApiClient.
                app.offlineSyncStore.pendingCountForServer(capturedServerId)
            }
            if (remaining > 0) {
                app.offlineSyncStore.notifyIfPending(capturedServerId)
            }
            if (
                localDtoToRecord != null &&
                (app.serverConfigStore.activeServerId ?: ServerConfigStore.DEFAULT_SERVER_ID) == capturedServerId
            ) {
                app.downloadManager.refreshBookProgress(bookIdToRecord, localDtoToRecord)
            }
        }
    }
}

internal fun AudiobookMediaService.persistLastPlayedSnapshot(
    overrideTrackIndex: Int? = null,
    overridePositionSec: Double? = null,
) {
    val book = activeBook ?: return
    if (bookmarkReturnState?.bookId == book.id) return
    val safePos = resolveSafeSyncPosition(
        mediaItemCount = player.mediaItemCount,
        isPlayerIdle = player.playbackState == Player.STATE_IDLE,
        reportedTrackIndex = player.currentMediaItemIndex,
        reportedPositionSec = player.currentPosition / 1000.0,
        lastValidTrackIndex = lastValidTrackIndex,
        lastValidPositionSec = lastValidPositionSec,
        trackCount = book.tracks.size,
        overrideTrackIndex = overrideTrackIndex,
        overridePositionSec = overridePositionSec,
    ) ?: return
    val trackIdx = safePos.trackIndex
    val track = book.tracks.getOrNull(trackIdx) ?: return
    val posSec = safePos.positionSec
    val durSec = if (player.duration > 0) player.duration / 1000.0 else track.durationSec
    val activeIdx = ChapterTimelineHelper.findActiveChapterIndex(timeline, track.id, posSec)
    val chapterTitle = timeline.chapters.getOrNull(activeIdx)?.title
    val overallPos = ChapterTimelineHelper.computeOverallPosition(book.tracks, trackIdx, posSec)
    val overallDur = timeline.totalDurationSec.takeIf { it > 0 } ?: book.durationSec
    val authorText = book.author?.takeIf { it.isNotBlank() }
        ?: book.authors.joinToString(", ") { it.name }

    app.serverConfigStore.lastPlayed = LastPlayedSnapshot(
        bookId = book.id,
        title = book.title,
        author = authorText,
        trackId = track.id,
        trackIndex = trackIdx,
        positionSec = posSec,
        durationSec = durSec,
        chapterTitle = chapterTitle,
        overallPositionSec = overallPos,
        overallDurationSec = overallDur,
        isPlaying = computeEffectiveIsPlaying(
            hasActiveBook = true,
            isPlaying = player.isPlaying,
            playWhenReady = player.playWhenReady || isResuming,
            playbackState = if (isResuming) Player.STATE_BUFFERING else player.playbackState,
        ),
        coverVersion = CoverContentProvider.extractCoverVersionToken(book.coverUrl),
        activeVersionId = book.activeVersionId,
    )
}

internal fun AudiobookMediaService.refreshBookMetadata(bookId: String, coverChanged: Boolean) {
    val service = this
    serviceScope.launch {
        if (coverChanged) {
            withContext(Dispatchers.IO) {
                val activeServerId = app.serverConfigStore.activeServerId
                    ?: ServerConfigStore.DEFAULT_SERVER_ID
                CoverContentProvider.invalidateCacheForBook(cacheDir, bookId, serverId = activeServerId)
                if (app.downloadStore.getLocalCoverFile(bookId) != null) {
                    val bytes = suspendRunCatching { app.apiClient.fetchCoverBytes(bookId, 512) }.getOrNull()
                    if (bytes != null && bytes.isNotEmpty()) {
                        runCatching {
                            val coverFile = app.downloadStore.coverFileFor(bookId)
                            FileAtomics.writeBytesAtomically(coverFile, bytes)
                        }
                    }
                }
            }
        }

        val targetVersionId = activeBook?.takeIf { it.id == bookId }?.activeVersionId
        val fresh = suspendRunCatching {
            app.apiClient.getBook(bookId, versionId = targetVersionId)
        }.getOrNull() ?: return@launch

        val updatedLocal = withContext(Dispatchers.IO) {
            val preserveBookmarks = app.offlineSyncStore.hasPendingBookmarksForBook(bookId)
            app.downloadStore.updateLocalBookMetadata(
                bookId = bookId,
                freshBook = fresh,
                preserveExistingBookmarks = preserveBookmarks,
            )
        }
        if (updatedLocal) {
            app.downloadManager.refreshSnapshot()
        }

        val current = activeBook
        if (current?.id == bookId) {
            val merged = DownloadSyncHelper.mergeActiveBookMetadata(current, fresh)
            activeBook = merged
            activeBookLoudnessLufs = merged.loudness?.integratedLufs?.takeIf { it.isFinite() }
            applyVolumeBoost(app.serverConfigStore.volumeBoostDb)
            timeline = ChapterTimelineHelper.buildBookTimeline(merged)
            val authorText = merged.author?.takeIf { it.isNotBlank() }
                ?: merged.authors.joinToString(", ") { it.name }.ifBlank { "Unknown Author" }
            val coverVersion = CoverContentProvider.extractCoverVersionToken(merged.coverUrl)
            val coverUri = if (merged.coverUrl != null || app.downloadStore.getLocalCoverFile(merged.id) != null) {
                CoverContentProvider.uriForBook(merged.id, version = coverVersion)
            } else {
                null
            }

            val itemCount = min(player.mediaItemCount, merged.tracks.size)
            for (idx in 0 until itemCount) {
                val existing = player.getMediaItemAt(idx)
                val track = merged.tracks[idx]
                val title = merged.title.takeIf { it.isNotBlank() } ?: track.title
                val updatedItem = existing.buildUpon()
                    .setMediaMetadata(
                        MediaMetadata.Builder()
                            .setTitle(title)
                            .setAlbumTitle(merged.title)
                            .setArtist(authorText)
                            .setArtworkUri(coverUri)
                            .setTrackNumber(idx + 1)
                            .setIsPlayable(true)
                            .setIsBrowsable(false)
                            .build()
                    )
                    .build()
                player.replaceMediaItem(idx, updatedItem)
            }

            persistLastPlayedSnapshot()
            emitSnapshot()
            WidgetUpdater.requestUpdate(service)
        } else {
            val last = app.serverConfigStore.lastPlayed
            if (last?.bookId == bookId) {
                val authorText = fresh.author?.takeIf { it.isNotBlank() }
                    ?: fresh.authors.joinToString(", ") { it.name }
                app.serverConfigStore.lastPlayed = last.copy(
                    title = fresh.title,
                    author = authorText,
                    coverVersion = CoverContentProvider.extractCoverVersionToken(fresh.coverUrl),
                )
                WidgetUpdater.requestUpdate(service)
            }
        }
    }
}

internal fun AudiobookMediaService.emitSnapshot(includeProgress: Boolean = false, overrideProgress: ProgressDto? = null) {
    val service = this
    val book = activeBook
    val trackIdx = if (book != null && book.tracks.isNotEmpty()) {
        player.currentMediaItemIndex.coerceIn(0, book.tracks.lastIndex)
    } else {
        0
    }
    val track = book?.tracks?.getOrNull(trackIdx)
    val posSec = if (book != null) max(0.0, player.currentPosition / 1000.0) else 0.0
    val durSec = if (book != null) {
        if (player.duration > 0) player.duration / 1000.0 else (track?.durationSec ?: 0.0)
    } else {
        0.0
    }

    val progressDto = overrideProgress ?: if (includeProgress && book != null && track != null) {
        val nowIso = Instant.now().toString()
        ProgressDto(
            bookId = book.id,
            trackId = track.id,
            positionSec = posSec,
            isFinished = false,
            clientUpdatedAt = nowIso,
            serverUpdatedAt = nowIso,
        )
    } else {
        null
    }

    val effectiveIsPlaying = computeEffectiveIsPlaying(
        hasActiveBook = book != null,
        isPlaying = player.isPlaying,
        playWhenReady = player.playWhenReady || isResuming,
        playbackState = if (isResuming) Player.STATE_BUFFERING else player.playbackState,
    )

    val cachedPrefs = getCachedServicePrefs()
    val bookOverride = book?.id?.let { app.serverConfigStore.getBookAudioOverride(it) }
    val snap = NativePlayerStateSnapshot(
        bookId = book?.id,
        activeVersionId = book?.activeVersionId,
        trackIndex = trackIdx,
        trackId = track?.id,
        currentTime = posSec,
        duration = durSec,
        isPlaying = effectiveIsPlaying,
        isBuffering = computeEffectiveIsBuffering(
            hasActiveBook = book != null,
            isResuming = isResuming,
            playWhenReady = player.playWhenReady,
            playbackState = player.playbackState,
        ),
        playbackRate = player.playbackParameters.speed,
        defaultPlaybackRate = cachedPrefs.defaultPlaybackRate,
        volumeBoostDb = cachedPrefs.volumeBoostDb,
        defaultVolumeBoostDb = cachedPrefs.defaultVolumeBoostDb,
        autoNormalizeEnabled = cachedPrefs.autoNormalizeEnabled,
        defaultAutoNormalizeEnabled = cachedPrefs.defaultAutoNormalizeEnabled,
        drcEnabled = cachedPrefs.drcEnabled,
        defaultDrcEnabled = cachedPrefs.defaultDrcEnabled,
        bookLoudnessLufs = activeBookLoudnessLufs,
        eqPreset = cachedPrefs.eqPreset,
        eqBands = cachedPrefs.eqBands,
        defaultEqPreset = cachedPrefs.defaultEqPreset,
        defaultEqBands = cachedPrefs.defaultEqBands,
        hasBookRateOverride = bookOverride?.playbackRate != null,
        hasBookBoostOverride = bookOverride?.volumeBoostDb != null,
        hasBookLevelingOverride =
            bookOverride?.autoNormalizeEnabled != null || bookOverride?.drcEnabled != null,
        hasBookEqOverride =
            bookOverride?.eqPreset != null || bookOverride?.eqBandsJson != null,
        sleepTimerKind = sleepTimer.kindName(),
        sleepRemainingSec = sleepTimer.remainingSeconds(),
        sleepDurationSec = sleepTimer.configuredDurationSeconds(),
        rewindSec = cachedPrefs.rewindSec,
        forwardSec = cachedPrefs.forwardSec,
        longRewindSec = cachedPrefs.longRewindSec,
        longForwardSec = cachedPrefs.longForwardSec,
        useChapterTrack = cachedPrefs.useChapterTrack,
        progress = progressDto,
        isPlayingLocal = player.currentMediaItem?.localConfiguration?.uri?.scheme == "file",
        bookmarkReturnOverallSec = bookmarkReturnState?.takeIf { it.bookId == book?.id }?.overallTimeSec,
        bookmarkReturnTitle = bookmarkReturnState?.takeIf { it.bookId == book?.id }?.bookmarkTitle,
        playbackError = playbackError,
    )
    AudiobookMediaService._sharedStateFlow.value = snap

    val nextWidgetState = WidgetPlaybackState(
        bookId = book?.id,
        isPlaying = effectiveIsPlaying,
    )
    if (AudiobookMediaService._widgetPlaybackStateFlow.value != nextWidgetState) {
        AudiobookMediaService._widgetPlaybackStateFlow.value = nextWidgetState
        WidgetUpdater.requestUpdate(this)
    }
}

package com.audiobookserver.app.media

import android.os.SystemClock
import android.util.Log
import androidx.media3.common.MediaItem
import com.audiobookserver.app.data.BookDetailDto
import com.audiobookserver.app.data.CoverContentProvider
import com.audiobookserver.app.data.DownloadSyncHelper
import com.audiobookserver.app.data.FileAtomics
import com.audiobookserver.app.data.OfflineSyncStore
import com.audiobookserver.app.data.PendingProgressEntry
import com.audiobookserver.app.data.ServerConfigStore
import com.audiobookserver.app.data.suspendRunCatching
import com.audiobookserver.app.widget.WidgetUpdater
import kotlin.math.max
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

private data class ResolvedBookMedia(
    val book: BookDetailDto,
    val mediaItems: List<MediaItem>,
    val matchingLocalBook: BookDetailDto?,
    val fetchedBook: BookDetailDto?,
    val pendingProgress: PendingProgressEntry?,
)

private suspend fun AudiobookMediaService.resolveBookAndMediaItems(
    bookId: String,
    versionId: String?,
    expectedGeneration: Long? = null,
): ResolvedBookMedia? {
    fun isStale(): Boolean = expectedGeneration != null && loadBookGeneration.get() != expectedGeneration

    val base = app.apiClient.baseUrl()
    val localRecord = withContext(Dispatchers.IO) { app.downloadStore.getDownloadedBook(bookId) }
    if (isStale()) return null
    val matchingLocalBook = DownloadSyncHelper.selectLocalBookForVersionPlayback(
        localBook = localRecord?.book,
        versionId = versionId,
    )
    val fetchedBook = if (matchingLocalBook != null) {
        null
    } else {
        suspendRunCatching { app.apiClient.getBook(bookId, versionId = versionId) }.getOrNull()
    }
    if (isStale()) return null
    val (rawBook, _) = DownloadSyncHelper.resolvePlaybackBook(fetchedBook, matchingLocalBook)
    if (rawBook == null || rawBook.tracks.isEmpty()) return null

    val (pendingProg, book, mediaItems) = withContext(Dispatchers.IO) {
        val pending = app.offlineSyncStore.getPendingProgress(bookId)
        val reconciledProgress = OfflineSyncStore.reconcileProgress(rawBook.progress, pending)
        val reconciledBook = if (reconciledProgress != rawBook.progress) {
            rawBook.copy(progress = reconciledProgress)
        } else {
            rawBook
        }
        Triple(pending, reconciledBook, buildMediaItemsForBook(reconciledBook, base))
    }
    if (isStale()) return null
    if (mediaItems.isEmpty()) return null

    return ResolvedBookMedia(
        book = book,
        mediaItems = mediaItems,
        matchingLocalBook = matchingLocalBook,
        fetchedBook = fetchedBook,
        pendingProgress = pendingProg,
    )
}

internal suspend fun AudiobookMediaService.buildResumptionPreviewPlan(
    bookId: String,
    fallbackTrackId: String? = null,
    fallbackPositionSec: Double? = null,
    versionId: String? = null,
): LoadedBookPlaybackPlan? {
    val resolvedMedia = resolveBookAndMediaItems(bookId = bookId, versionId = versionId) ?: return null
    val book = resolvedMedia.book
    val mediaItems = resolvedMedia.mediaItems

    var targetIdx = 0
    var startSec = 0.0
    if (book.progress != null && !book.progress.isFinished) {
        val resolved = ChapterTimelineHelper.resolveProgressForTracks(
            tracks = book.tracks,
            progress = book.progress,
            fallbackDurationSec = book.durationSec,
        )
        targetIdx = resolved.trackIndex
        startSec = resolved.positionSec
    } else if (!fallbackTrackId.isNullOrBlank()) {
        val resolved = ChapterTimelineHelper.resolveProgressForTracks(
            tracks = book.tracks,
            trackId = fallbackTrackId,
            positionSec = fallbackPositionSec ?: 0.0,
            fallbackDurationSec = book.durationSec,
        )
        targetIdx = resolved.trackIndex
        startSec = resolved.positionSec
    }
    return LoadedBookPlaybackPlan(
        mediaItems = mediaItems,
        startIndex = targetIdx,
        startPositionMs = (max(0.0, startSec) * 1000.0).toLong(),
    )
}

internal suspend fun AudiobookMediaService.prepareAndLoadBook(
    bookId: String,
    trackId: String? = null,
    positionSec: Double? = null,
    autoplay: Boolean = true,
    fallbackTrackId: String? = null,
    fallbackPositionSec: Double? = null,
    onlyIfIdle: Boolean = false,
    applyToPlayer: Boolean = true,
    versionId: String? = null,
): LoadedBookPlaybackPlan? {
    val service = this
    val generation = loadBookGeneration.incrementAndGet()
    val expectedServerId = app.serverConfigStore.activeServerId ?: ServerConfigStore.DEFAULT_SERVER_ID
    val currentBook = activeBook
    if (currentBook != null && currentBook.id != bookId) {
        flushProgressAndSession(forceSession = true, clearSession = true, requireActiveOrDirty = true)
    }

    val resolvedMedia = resolveBookAndMediaItems(
        bookId = bookId,
        versionId = versionId,
        expectedGeneration = generation,
    ) ?: return null
    val book = resolvedMedia.book
    val mediaItems = resolvedMedia.mediaItems
    val matchingLocalBook = resolvedMedia.matchingLocalBook
    val fetchedBook = resolvedMedia.fetchedBook
    val pendingProg = resolvedMedia.pendingProgress

    return withContext(Dispatchers.Main.immediate) {
        if (loadBookGeneration.get() != generation) {
            return@withContext null
        }
        if (onlyIfIdle && (activeBook != null || !app.serverConfigStore.miniPlayerOpen)) {
            return@withContext null
        }
        if (onlyIfIdle && shouldSkipMiniPlayerRestore(book.progress, fetchedBook != null)) {
            app.serverConfigStore.miniPlayerOpen = false
            AudiobookMediaServiceStateBus._playerClearedEvents.tryEmit(Unit)
            return@withContext null
        }
        cancelPendingSyncAndResume()
        cancelRecovery()
        val previousBookId = activeBook?.id
        val switchingFromOtherBook = previousBookId != null && previousBookId != book.id
        val wasPlayingBeforeLoad = player.playWhenReady
        if (switchingFromOtherBook && wasPlayingBeforeLoad) {
            recordPositionHistory("pause")
        }
        if (previousBookId != book.id) {
            lastPausedAtMs = null
            manualSeekSincePause = false
        }
        bookmarkReturnState = null
        activeBook = book
        playbackError = null
        activeBookLoudnessLufs = book.loudness?.integratedLufs?.takeIf { it.isFinite() }
        applyResolvedBookAudioSettings(book.id)
        timeline = ChapterTimelineHelper.buildBookTimeline(book)
        lastRemoteSyncCompletedMs = if (fetchedBook != null) SystemClock.elapsedRealtime() else 0L
        val hasExplicitPosition = !trackId.isNullOrBlank() || (positionSec != null && positionSec.isFinite())
        if (hasExplicitPosition) {
            hasUnsyncedLocalChange = true
            localProgressUpdatedAtMs = System.currentTimeMillis()
        } else if (book.progress != null) {
            hasUnsyncedLocalChange = pendingProg != null
            localProgressUpdatedAtMs = parseIsoEpochMs(
                book.progress.clientUpdatedAt.ifBlank { book.progress.serverUpdatedAt }
            )
        } else {
            hasUnsyncedLocalChange = false
            localProgressUpdatedAtMs = null
        }

        var targetIdx = 0
        var startSec = 0.0
        if (!trackId.isNullOrBlank()) {
            val resolved = ChapterTimelineHelper.resolveProgressForTracks(
                tracks = book.tracks,
                trackId = trackId,
                positionSec = positionSec ?: 0.0,
                fallbackDurationSec = book.durationSec,
            )
            targetIdx = resolved.trackIndex
            startSec = resolved.positionSec
        } else if (positionSec != null && positionSec.isFinite()) {
            val resolved = ChapterTimelineHelper.resolveBookPosition(
                tracks = book.tracks,
                overallSec = max(0.0, positionSec),
                fallbackDurationSec = book.durationSec,
            )
            targetIdx = resolved?.trackIndex ?: 0
            startSec = resolved?.trackPositionSec ?: max(0.0, positionSec)
        } else if (book.progress != null && !book.progress.isFinished) {
            val resolved = ChapterTimelineHelper.resolveProgressForTracks(
                tracks = book.tracks,
                progress = book.progress,
                fallbackDurationSec = book.durationSec,
            )
            targetIdx = resolved.trackIndex
            startSec = resolved.positionSec
        } else if (book.progress == null && !fallbackTrackId.isNullOrBlank()) {
            val resolved = ChapterTimelineHelper.resolveProgressForTracks(
                tracks = book.tracks,
                trackId = fallbackTrackId,
                positionSec = fallbackPositionSec ?: 0.0,
                fallbackDurationSec = book.durationSec,
            )
            targetIdx = resolved.trackIndex
            startSec = resolved.positionSec
        }

        val safeStartSec = max(0.0, startSec)
        val startPosMs = (safeStartSec * 1000.0).toLong()
        val prePlayTrackId = book.tracks.getOrNull(targetIdx)?.id
        val prePlayPosSec = safeStartSec
        val prePlayWasFinished = book.progress?.isFinished == true
        val prePlayHasUnsyncedLocalChange = hasUnsyncedLocalChange
        val prePlayLocalUpdatedAtMs = localProgressUpdatedAtMs
        val prePlayManualSeekSeq = localManualSeekSeq
        val gen = playbackGeneration

        recordValidPlaybackPosition(targetIdx, safeStartSec)
        val initialChapIdx = ChapterTimelineHelper.findActiveChapterIndex(
            timeline,
            book.tracks.getOrNull(targetIdx)?.id,
            safeStartSec,
        )
        sleepTimer.syncActiveChapter(timeline.chapters.getOrNull(initialChapIdx)?.id)
        if (sleepFadeMultiplier != 1.0f) {
            sleepFadeMultiplier = 1.0f
            applyEffectivePlayerVolume()
        }
        syncPlayerWakeMode(mediaItems)
        if (applyToPlayer) {
            player.setMediaItems(mediaItems, targetIdx, startPosMs)
            player.prepare()
            if (autoplay) {
                lastServerSyncMs = System.currentTimeMillis()
                player.play()
                if (wasPlayingBeforeLoad) {
                    recordPositionHistory("resume")
                }
            } else {
                suppressPlayPauseHistory = true
                try {
                    player.pause()
                } finally {
                    suppressPlayPauseHistory = false
                }
            }
        } else if (autoplay) {
            lastServerSyncMs = System.currentTimeMillis()
        }
        persistLastPlayedSnapshot(overrideTrackIndex = targetIdx, overridePositionSec = safeStartSec)
        app.serverConfigStore.miniPlayerOpen = true
        emitSnapshot()
        WidgetUpdater.requestUpdate(service)

        if (!applyToPlayer && autoplay) {
            recentPreparedMediaItemsBookId = bookId
            recentPreparedMediaItemsElapsedMs = SystemClock.elapsedRealtime()
        }
        if (matchingLocalBook != null && hasActiveNetwork()) {
            val downloadedBook = matchingLocalBook
            val downloadedVersionId = downloadedBook.activeVersionId?.takeIf { it.isNotBlank() }
            val bgJob = serviceScope.launch {
                try {
                    val fresh = withTimeoutOrNull(AudiobookMediaServiceStateBus.BACKGROUND_RESUME_SYNC_TIMEOUT_MS) {
                        withContext(Dispatchers.IO) {
                            suspendRunCatching {
                                app.apiClient.getBook(bookId, versionId = downloadedVersionId)
                            }.getOrNull()
                        }
                    }
                    if (fresh == null) {
                        if (hasActiveNetwork()) {
                            lastServerUnreachableMs = SystemClock.elapsedRealtime()
                        }
                        return@launch
                    }
                    val (_, freshOfflineTimeline) = DownloadSyncHelper.resolvePlaybackBook(fresh, downloadedBook)
                    val currentServerId = app.serverConfigStore.activeServerId ?: ServerConfigStore.DEFAULT_SERVER_ID
                    if (!freshOfflineTimeline && currentServerId == expectedServerId) {
                        withContext(Dispatchers.IO) {
                            if (fresh.coverUrl != downloadedBook.coverUrl && fresh.coverUrl != null) {
                                CoverContentProvider.invalidateCacheForBook(cacheDir, bookId, serverId = expectedServerId)
                                suspendRunCatching {
                                    val bytes = app.apiClient.fetchCoverBytes(bookId, 512)
                                    if (bytes != null && bytes.isNotEmpty()) {
                                        val coverFile = app.downloadStore.coverFileFor(bookId)
                                        FileAtomics.writeBytesAtomically(coverFile, bytes)
                                    }
                                }
                            }
                            val preserveBookmarks = app.offlineSyncStore.hasPendingBookmarksForBook(bookId)
                            if (app.downloadStore.updateLocalBookMetadata(bookId, fresh, preserveExistingBookmarks = preserveBookmarks)) {
                                app.downloadManager.refreshSnapshot()
                            }
                        }
                    }

                    if (gen != playbackGeneration || activeBook?.id != bookId) return@launch
                    if (localManualSeekSeq != prePlayManualSeekSeq) return@launch
                    lastRemoteSyncCompletedMs = SystemClock.elapsedRealtime()
                    val remoteProgress = fresh.progress
                    if (hasExplicitPosition || remoteProgress == null) return@launch

                    val reconciled = withContext(Dispatchers.IO) {
                        val pendingLocal = app.offlineSyncStore.getPendingProgress(bookId)
                        OfflineSyncStore.reconcileProgress(remoteProgress, pendingLocal)
                    }
                    if (gen != playbackGeneration || activeBook?.id != bookId) return@launch
                    if (reconciled != remoteProgress) return@launch

                    val curBook = activeBook ?: return@launch
                    val mappedRemoteProgress = ChapterTimelineHelper.remapProgressToTracks(
                        curBook.tracks,
                        remoteProgress,
                        curBook.durationSec,
                    ) ?: remoteProgress

                    if (autoplay && (!applyToPlayer || player.isPlaying || player.playWhenReady)) {
                        val decision = resolveRemoteProgressDecision(
                            mode = RemoteProgressMode.RESUME_PLAYBACK,
                            localTrackId = prePlayTrackId,
                            localPositionSec = prePlayPosSec,
                            localWasFinished = prePlayWasFinished,
                            hasUnsyncedLocalChange = prePlayHasUnsyncedLocalChange,
                            localUpdatedAtMs = prePlayLocalUpdatedAtMs,
                            remoteProgress = mappedRemoteProgress,
                        )
                        if (decision is RemoteProgressDecision.SeekTo) {
                            recordPositionHistory("remote_sync")
                            applyRemoteSeek(
                                book = curBook,
                                targetTrackId = decision.trackId,
                                targetPositionSec = decision.positionSec,
                                remoteProgress = mappedRemoteProgress,
                                freshBook = fresh,
                            )
                            val syncedBook = activeBook ?: curBook
                            val syncedTrackIdx = player.currentMediaItemIndex.coerceIn(0, max(0, syncedBook.tracks.lastIndex))
                            val syncedTrackId = syncedBook.tracks.getOrNull(syncedTrackIdx)?.id
                            val syncedPosSec = decision.positionSec
                            val activeChapterIdx = ChapterTimelineHelper.findActiveChapterIndex(
                                timeline,
                                syncedTrackId,
                                syncedPosSec,
                            )
                            val activeChapter = timeline.chapters.getOrNull(activeChapterIdx)
                            val displayPosSec = if (activeChapter != null && activeChapter.trackId == syncedTrackId) {
                                max(0.0, syncedPosSec - activeChapter.trackStartSec)
                            } else {
                                syncedPosSec
                            }
                            AudiobookMediaServiceStateBus._remotePositionSyncedEvents.tryEmit(
                                formatRemoteSyncToastMessage(displayPosSec, activeChapter?.title),
                            )
                        }
                    } else {
                        applyRemoteProgressToPausedPlayer(mappedRemoteProgress, fresh)
                    }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Throwable) {
                    Log.w(AudiobookMediaService.TAG, "Background remote sync after local loadAndPlayBook failed", e)
                } finally {
                    val selfJob = currentCoroutineContext()[Job]
                    if (resumeJob === selfJob) {
                        resumeJob = null
                    }
                    if (remoteSyncJob === selfJob) {
                        remoteSyncJob = null
                    }
                }
            }
            if (bgJob.isActive) {
                if (autoplay && trackId.isNullOrBlank()) {
                    resumeJob = bgJob
                } else {
                    remoteSyncJob = bgJob
                }
            }
        }

        LoadedBookPlaybackPlan(
            mediaItems = mediaItems,
            startIndex = targetIdx,
            startPositionMs = startPosMs,
        )
    }
}

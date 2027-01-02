@file:androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)

package com.audiobookserver.app.media

import android.net.Uri
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import com.audiobookserver.app.data.BookDetailDto
import com.audiobookserver.app.data.CoverContentProvider
import com.audiobookserver.app.data.DownloadSyncHelper
import com.audiobookserver.app.data.ServerConfigStore
import com.audiobookserver.app.data.suspendRunCatching
import java.time.Instant
import kotlin.math.max
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

internal fun AudiobookMediaService.buildMediaItemsForBook(book: BookDetailDto, baseUrl: String?): List<MediaItem> {
    val authorText = book.author?.takeIf { it.isNotBlank() }
        ?: book.authors.joinToString(", ") { it.name }.ifBlank { "Unknown Author" }
    val coverVersion = CoverContentProvider.extractCoverVersionToken(book.coverUrl)
    val coverUri = if (book.coverUrl != null || app.downloadStore.getLocalCoverFile(book.id) != null) {
        CoverContentProvider.uriForBook(book.id, version = coverVersion)
    } else {
        null
    }

    val localTrackFiles = app.downloadStore.getLocalTrackFiles(book.id)

    return book.tracks.mapIndexedNotNull { idx, track ->
        val localFile = localTrackFiles[track.id]
        val uri = when {
            localFile != null -> Uri.fromFile(localFile)
            baseUrl != null -> Uri.parse("$baseUrl/api/tracks/${track.id}/stream")
            else -> return@mapIndexedNotNull null
        }
        val title = book.title.takeIf { it.isNotBlank() } ?: track.title
        MediaItem.Builder()
            .setMediaId("${book.id}:${track.id}")
            .setUri(uri)
            .setMediaMetadata(
                MediaMetadata.Builder()
                    .setTitle(title)
                    .setAlbumTitle(book.title)
                    .setArtist(authorText)
                    .setArtworkUri(coverUri)
                    .setTrackNumber(idx + 1)
                    .setIsPlayable(true)
                    .setIsBrowsable(false)
                    .build()
            )
            .build()
    }
}

internal fun AudiobookMediaService.switchActiveBookToStreaming(bookId: String) {
    val book = activeBook ?: return
    if (book.id != bookId) return
    val base = app.apiClient.baseUrl() ?: return
    val expectedServerId = app.serverConfigStore.activeServerId
    val safePos = currentLocalPositionForBook(book)
    val currentIdx = safePos?.trackIndex ?: player.currentMediaItemIndex.coerceIn(0, max(0, book.tracks.lastIndex))
    val currentPosMs = safePos?.let { (it.positionSec * 1000.0).toLong().coerceAtLeast(0L) }
        ?: player.currentPosition.coerceAtLeast(0L)
    val wasPlaying = player.isPlaying || player.playWhenReady

    serviceScope.launch {
        val streamingItems = withContext(Dispatchers.IO) { buildMediaItemsForBook(book, base) }
        if (streamingItems.isEmpty()) return@launch
        if (activeBook?.id != bookId || app.serverConfigStore.activeServerId != expectedServerId) return@launch

        cancelRecovery()
        suppressPlayPauseHistory = true
        try {
            syncPlayerWakeMode(streamingItems)
            player.setMediaItems(streamingItems, currentIdx, currentPosMs)
            player.prepare()
            if (wasPlaying) {
                player.play()
            } else {
                player.pause()
            }
        } finally {
            suppressPlayPauseHistory = false
        }
        emitSnapshot()
    }
}

internal fun AudiobookMediaService.switchActiveBookToLocal(bookId: String) {
    val book = activeBook ?: return
    if (book.id != bookId) return
    val expectedServerId = app.serverConfigStore.activeServerId
    val safePos = currentLocalPositionForBook(book)
    val currentIdx = safePos?.trackIndex ?: player.currentMediaItemIndex.coerceIn(0, max(0, book.tracks.lastIndex))
    val currentPosMs = safePos?.let { (it.positionSec * 1000.0).toLong().coerceAtLeast(0L) }
        ?: player.currentPosition.coerceAtLeast(0L)
    val wasPlaying = player.isPlaying || player.playWhenReady

    serviceScope.launch {
        val rawLocal = withContext(Dispatchers.IO) { app.downloadStore.getDownloadedBook(bookId)?.book }
        if (activeBook?.id != bookId || app.serverConfigStore.activeServerId != expectedServerId) return@launch
        val freshLocal = DownloadSyncHelper.selectLocalBookForVersionPlayback(
            localBook = rawLocal,
            versionId = book.activeVersionId,
        ) ?: return@launch
        val targetBook: BookDetailDto
        val targetIdx: Int
        val targetPosMs: Long
        if (
            freshLocal.tracks.isNotEmpty() &&
            !DownloadSyncHelper.tracksMatch(book.tracks, freshLocal.tracks)
        ) {
            val overallSec = ChapterTimelineHelper.computeOverallPosition(
                book.tracks,
                currentIdx,
                currentPosMs / 1000.0,
            )
            val mapped = ChapterTimelineHelper.resolveBookPosition(
                freshLocal.tracks,
                overallSec,
                freshLocal.durationSec,
            )
            targetBook = freshLocal.copy(
                progress = ChapterTimelineHelper.remapProgressToTracks(
                    freshLocal.tracks,
                    book.progress ?: freshLocal.progress,
                    freshLocal.durationSec,
                ),
            )
            targetIdx = mapped?.trackIndex ?: 0
            targetPosMs = ((mapped?.trackPositionSec ?: 0.0) * 1000.0).toLong().coerceAtLeast(0L)
        } else {
            targetBook = book
            targetIdx = currentIdx
            targetPosMs = currentPosMs
        }

        val localItems = withContext(Dispatchers.IO) { buildMediaItemsForBook(targetBook, app.apiClient.baseUrl()) }
        if (localItems.isEmpty()) return@launch
        if (activeBook?.id != bookId || app.serverConfigStore.activeServerId != expectedServerId) return@launch

        cancelRecovery()
        if (targetBook !== book) {
            activeBook = targetBook
            timeline = ChapterTimelineHelper.buildBookTimeline(targetBook)
        }
        recordValidPlaybackPosition(targetIdx, targetPosMs / 1000.0)
        suppressPlayPauseHistory = true
        try {
            syncPlayerWakeMode(localItems)
            player.setMediaItems(localItems, targetIdx, targetPosMs)
            player.prepare()
            if (wasPlaying) {
                player.play()
            } else {
                player.pause()
            }
        } finally {
            suppressPlayPauseHistory = false
        }
        persistLastPlayedSnapshot(overrideTrackIndex = targetIdx, overridePositionSec = targetPosMs / 1000.0)
        emitSnapshot()
    }
}

internal fun AudiobookMediaService.recordPositionHistory(reason: String) {
    val book = activeBook ?: return
    val trackIdx = player.currentMediaItemIndex.coerceIn(0, max(0, book.tracks.lastIndex))
    val track = book.tracks.getOrNull(trackIdx)
    val posSec = (player.currentPosition / 1000.0).coerceAtLeast(0.0)
    val activeChapterIdx = ChapterTimelineHelper.findActiveChapterIndex(timeline, track?.id, posSec)
    val chapterTitle = timeline.chapters.getOrNull(activeChapterIdx)?.title
    val bookId = book.id
    val trackId = track?.id
    val capturedServerId = app.serverConfigStore.activeServerId ?: ServerConfigStore.DEFAULT_SERVER_ID
    val createdAt = Instant.now().toString()
    serviceScope.launch(Dispatchers.IO) {
        val result = app.playbackHistoryStore.append(
            bookId = bookId,
            trackId = trackId,
            positionSec = posSec,
            chapterTitle = chapterTitle,
            reason = reason,
            createdAt = createdAt,
            serverId = capturedServerId,
        )
        if (!result.deduplicated) {
            val currentServerId = app.serverConfigStore.activeServerId ?: ServerConfigStore.DEFAULT_SERVER_ID
            if (currentServerId != capturedServerId) return@launch
            suspendRunCatching {
                app.apiClient.recordPlaybackHistory(
                    bookId = bookId,
                    trackId = result.entry.trackId,
                    positionSec = result.entry.positionSec,
                    chapterTitle = result.entry.chapterTitle,
                    reason = result.entry.reason,
                    createdAt = result.entry.createdAt,
                )
            }
        }
    }
}

internal fun AudiobookMediaService.seekToTrackAndPosition(
    trackIndex: Int,
    positionSec: Double,
    autoplay: Boolean? = null,
    cancelPendingSync: Boolean = true,
) {
    if (!player.isPlaying) {
        manualSeekSincePause = true
    }
    val book = activeBook ?: return
    if (book.tracks.isEmpty()) return
    val clampedIdx = trackIndex.coerceIn(0, book.tracks.lastIndex)
    val track = book.tracks[clampedIdx]
    val effectiveDur = when {
        track.durationSec > 0.0 -> track.durationSec
        clampedIdx == player.currentMediaItemIndex && player.duration > 0L -> player.duration / 1000.0
        else -> 0.0
    }
    val safePos = if (positionSec.isFinite()) max(0.0, positionSec) else 0.0
    val clampedSec = if (effectiveDur > 0.0) safePos.coerceIn(0.0, effectiveDur) else safePos
    val clampedPosMs = (clampedSec * 1000.0).toLong()

    if (cancelPendingSync) {
        cancelPendingSyncAndResume()
    }
    localManualSeekSeq++
    hasUnsyncedLocalChange = true
    localProgressUpdatedAtMs = System.currentTimeMillis()
    recordValidPlaybackPosition(clampedIdx, clampedSec)
    val seekChapIdx = ChapterTimelineHelper.findActiveChapterIndex(timeline, track.id, clampedSec)
    sleepTimer.syncActiveChapter(timeline.chapters.getOrNull(seekChapIdx)?.id)
    if (clampedIdx != player.currentMediaItemIndex) {
        player.seekTo(clampedIdx, clampedPosMs)
    } else {
        player.seekTo(clampedPosMs)
    }
    if (autoplay == true) {
        player.play()
    } else if (autoplay == false) {
        player.pause()
    }
    flushProgressAndSession(
        forceSession = false,
        clearSession = false,
        overrideTrackIndex = clampedIdx,
        overridePositionSec = clampedSec,
    )
    emitSnapshot()
}

internal fun AudiobookMediaService.seekOverall(
    overallSec: Double,
    recordHistory: Boolean = true,
    cancelPendingSync: Boolean = true,
) {
    val book = activeBook ?: return
    if (recordHistory) {
        recordPositionHistory("seek")
    }
    val resolved = ChapterTimelineHelper.resolveBookPosition(book.tracks, overallSec, book.durationSec) ?: return
    seekToTrackAndPosition(resolved.trackIndex, resolved.trackPositionSec, cancelPendingSync = cancelPendingSync)
}

internal fun AudiobookMediaService.skipBy(deltaSec: Double) {
    val book = activeBook ?: return
    recordPositionHistory("skip")
    if (book.tracks.size > 1) {
        val currentOverall = ChapterTimelineHelper.computeOverallPosition(
            book.tracks,
            player.currentMediaItemIndex,
            player.currentPosition / 1000.0,
        )
        seekOverall(currentOverall + deltaSec, recordHistory = false, cancelPendingSync = false)
    } else {
        val currentPos = player.currentPosition / 1000.0
        seekToTrackAndPosition(player.currentMediaItemIndex, currentPos + deltaSec, cancelPendingSync = false)
    }
}

internal fun AudiobookMediaService.nextTrack(): Boolean {
    val book = activeBook ?: return false
    if (book.tracks.isEmpty()) return false
    val curIdx = player.currentMediaItemIndex.coerceIn(0, book.tracks.lastIndex)
    if (curIdx + 1 >= book.tracks.size) return false
    recordPositionHistory("chapter")
    seekToTrackAndPosition(curIdx + 1, 0.0)
    return true
}

internal fun AudiobookMediaService.prevTrack() {
    val book = activeBook ?: return
    if (book.tracks.isEmpty()) return
    val curIdx = player.currentMediaItemIndex.coerceIn(0, book.tracks.lastIndex)
    val posSec = player.currentPosition / 1000.0
    recordPositionHistory("chapter")
    if (posSec > 5.0 || curIdx == 0) {
        seekToTrackAndPosition(curIdx, 0.0)
    } else {
        seekToTrackAndPosition(curIdx - 1, 0.0)
    }
}

internal fun AudiobookMediaService.nextChapter(): Boolean {
    val book = activeBook ?: return false
    val trackIdx = player.currentMediaItemIndex.coerceIn(0, max(0, book.tracks.lastIndex))
    val track = book.tracks.getOrNull(trackIdx)
    val activeIdx = ChapterTimelineHelper.findActiveChapterIndex(
        timeline,
        track?.id,
        player.currentPosition / 1000.0,
    )
    val target = ChapterTimelineHelper.getNextChapterTarget(timeline, activeIdx) ?: return false
    recordPositionHistory("chapter")
    seekToTrackAndPosition(target.trackIndex, target.trackStartSec)
    return true
}

internal fun AudiobookMediaService.prevChapter() {
    val book = activeBook ?: return
    if (timeline.chapters.isEmpty()) {
        recordPositionHistory("chapter")
        seekToTrackAndPosition(player.currentMediaItemIndex, 0.0)
        return
    }
    val trackIdx = player.currentMediaItemIndex.coerceIn(0, max(0, book.tracks.lastIndex))
    val track = book.tracks.getOrNull(trackIdx)
    val posSec = player.currentPosition / 1000.0
    val activeIdx = ChapterTimelineHelper.findActiveChapterIndex(timeline, track?.id, posSec)
    val overall = ChapterTimelineHelper.computeOverallPosition(book.tracks, trackIdx, posSec)
    val target = ChapterTimelineHelper.getPrevChapterTarget(timeline, activeIdx, overall) ?: return
    recordPositionHistory("chapter")
    seekToTrackAndPosition(target.chapter.trackIndex, target.chapter.trackStartSec)
}

internal fun AudiobookMediaService.jumpToHistoryEntry(trackId: String?, positionSec: Double) {
    val book = activeBook ?: return
    recordPositionHistory("history_jump")
    val targetTrackIdx = if (!trackId.isNullOrBlank()) {
        book.tracks.indexOfFirst { it.id == trackId }.takeIf { it >= 0 }
            ?: player.currentMediaItemIndex.coerceIn(0, max(0, book.tracks.lastIndex))
    } else {
        player.currentMediaItemIndex.coerceIn(0, max(0, book.tracks.lastIndex))
    }
    seekToTrackAndPosition(targetTrackIdx, positionSec, player.isPlaying)
}

internal fun AudiobookMediaService.cycleSpeed() {
    val speeds = listOf(1.0f, 1.25f, 1.5f, 1.75f, 2.0f)
    val cur = player.playbackParameters.speed
    val next = speeds.firstOrNull { it > cur + 0.05f } ?: speeds.first()
    setPlaybackRate(next)
}

internal fun AudiobookMediaService.applyResolvedBookAudioSettings(bookId: String) {
    val resolved = app.serverConfigStore.resolveBookAudioSettings(bookId)
    app.serverConfigStore.playbackRate = resolved.playbackRate
    app.serverConfigStore.volumeBoostDb = resolved.volumeBoostDb
    app.serverConfigStore.autoNormalizeEnabled = resolved.autoNormalizeEnabled
    app.serverConfigStore.drcEnabled = resolved.drcEnabled
    app.serverConfigStore.eqPreset = resolved.eqPreset
    app.serverConfigStore.eqBandsJson = resolved.eqBandsJson
    player.setPlaybackSpeed(resolved.playbackRate)
    applyVolumeBoost(resolved.volumeBoostDb)
    applyAudioEq(resolved.eqPreset, resolved.eqBandsJson)
}

internal fun AudiobookMediaService.setPlaybackRate(rate: Float) {
    val clamped = if (rate.isFinite()) rate.coerceIn(0.5f, 3.0f) else 1.0f
    player.setPlaybackSpeed(clamped)
    app.serverConfigStore.playbackRate = clamped
    activeBook?.id?.let { bookId ->
        app.serverConfigStore.updateBookAudioOverride(bookId) { it.copy(playbackRate = clamped) }
    }
    emitSnapshot()
}

internal fun AudiobookMediaService.setVolumeBoostDb(db: Int) {
    val clamped = db.coerceIn(0, 12)
    app.serverConfigStore.volumeBoostDb = clamped
    activeBook?.id?.let { bookId ->
        app.serverConfigStore.updateBookAudioOverride(bookId) { it.copy(volumeBoostDb = clamped) }
    }
    applyVolumeBoost(clamped)
    emitSnapshot()
}

internal fun AudiobookMediaService.applyVolumeBoost(db: Int) {
    audioEffects.applyLeveling(
        manualBoostDb = db,
        autoNormalizeEnabled = app.serverConfigStore.autoNormalizeEnabled,
        drcEnabled = app.serverConfigStore.drcEnabled,
    )
}

internal fun AudiobookMediaService.setAudioLeveling(
    autoNormalizeEnabled: Boolean,
    bookLoudnessLufs: Double?,
) {
    app.serverConfigStore.autoNormalizeEnabled = autoNormalizeEnabled
    val sanitizedLufs = SpeechAudioProcessor.sanitizeNullableBookLoudnessLufs(bookLoudnessLufs)
    if (sanitizedLufs != null) {
        activeBookLoudnessLufs = sanitizedLufs
    }
    activeBook?.id?.let { bookId ->
        app.serverConfigStore.updateBookAudioOverride(bookId) {
            it.copy(autoNormalizeEnabled = autoNormalizeEnabled)
        }
    }
    applyVolumeBoost(app.serverConfigStore.volumeBoostDb)
    emitSnapshot()
}

internal fun AudiobookMediaService.setDrcEnabled(enabled: Boolean) {
    app.serverConfigStore.drcEnabled = enabled
    activeBook?.id?.let { bookId ->
        app.serverConfigStore.updateBookAudioOverride(bookId) { it.copy(drcEnabled = enabled) }
    }
    applyVolumeBoost(app.serverConfigStore.volumeBoostDb)
    emitSnapshot()
}

internal fun AudiobookMediaService.setAudioEq(preset: String, bandsJson: String) {
    app.serverConfigStore.eqPreset = preset
    app.serverConfigStore.eqBandsJson = bandsJson
    activeBook?.id?.let { bookId ->
        app.serverConfigStore.updateBookAudioOverride(bookId) {
            it.copy(eqPreset = preset, eqBandsJson = bandsJson)
        }
    }
    applyAudioEq(preset, bandsJson)
    emitSnapshot()
}

internal fun AudiobookMediaService.resetBookAudioOverride(field: String) {
    val bookId = activeBook?.id ?: return
    app.serverConfigStore.updateBookAudioOverride(bookId) { cur ->
        when (field) {
            "rate" -> cur.copy(playbackRate = null)

            "boost" -> cur.copy(volumeBoostDb = null)

            "auto_normalize" -> cur.copy(autoNormalizeEnabled = null)

            "drc" -> cur.copy(drcEnabled = null)

            "leveling" -> cur.copy(autoNormalizeEnabled = null, drcEnabled = null)

            "eq" -> cur.copy(eqPreset = null, eqBandsJson = null)

            "all" -> cur.copy(
                playbackRate = null,
                volumeBoostDb = null,
                autoNormalizeEnabled = null,
                drcEnabled = null,
                eqPreset = null,
                eqBandsJson = null,
            )

            else -> cur
        }
    }
    applyResolvedBookAudioSettings(bookId)
    emitSnapshot()
}

internal fun AudiobookMediaService.applyAudioEq(preset: String, bandsJson: String) {
    audioEffects.applyEq(preset, parseEqBands(bandsJson))
}

internal fun AudiobookMediaService.jumpToBookmark(
    targetTrackIndex: Int,
    targetPositionSec: Double,
    bookmarkTitle: String?,
    autoplay: Boolean,
) {
    val book = activeBook ?: return
    val existing = bookmarkReturnState
    if (existing != null && existing.bookId == book.id) {
        bookmarkReturnState = existing.copy(
            bookmarkTitle = bookmarkTitle ?: existing.bookmarkTitle,
        )
    } else {
        val curTrackIdx = player.currentMediaItemIndex.coerceIn(0, (book.tracks.size - 1).coerceAtLeast(0))
        val curPosSec = (player.currentPosition / 1000.0).coerceAtLeast(0.0)
        val curOverallSec = ChapterTimelineHelper.computeOverallPosition(book.tracks, curTrackIdx, curPosSec)
        bookmarkReturnState = AudiobookMediaService.BookmarkReturnState(
            bookId = book.id,
            trackIndex = curTrackIdx,
            positionSec = curPosSec,
            overallTimeSec = curOverallSec,
            bookmarkTitle = bookmarkTitle,
        )
    }
    seekToTrackAndPosition(targetTrackIndex, targetPositionSec, autoplay)
    emitSnapshot()
}

internal fun AudiobookMediaService.returnFromBookmark() {
    val saved = bookmarkReturnState
    val book = activeBook
    bookmarkReturnState = null
    if (saved != null && book != null && saved.bookId == book.id) {
        seekToTrackAndPosition(saved.trackIndex, saved.positionSec, player.playWhenReady)
    }
    emitSnapshot()
}

internal fun AudiobookMediaService.stayAtBookmarkPosition() {
    bookmarkReturnState = null
    emitSnapshot()
    persistLastPlayedSnapshot()
    flushProgressAndSession(forceSession = false, clearSession = false)
}

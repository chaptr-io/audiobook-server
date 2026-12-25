package com.audiobookserver.app.media

import com.audiobookserver.app.data.ListeningSessionRequest
import com.audiobookserver.app.data.ProgressDto
import java.time.Instant
import java.time.OffsetDateTime
import java.util.UUID
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

fun parseIsoEpochMs(iso: String?): Long? {
    val trimmed = iso?.trim()?.takeIf { it.isNotEmpty() } ?: return null
    return runCatching { OffsetDateTime.parse(trimmed).toInstant().toEpochMilli() }
        .getOrElse { runCatching { Instant.parse(trimmed).toEpochMilli() }.getOrNull() }
}

internal fun formatRemoteSyncToastMessage(positionSec: Double, chapterTitle: String?): String {
    val timeLabel = formatOfflineClock(positionSec)
    val trimmedChapter = chapterTitle?.trim()?.takeIf { it.isNotEmpty() }
    return if (trimmedChapter != null) {
        "Synced to $trimmedChapter · $timeLabel"
    } else {
        "Synced position to $timeLabel"
    }
}

enum class RemoteProgressMode {
    PASSIVE_SYNC,
    RESUME_PLAYBACK,
}

enum class ResumePlayStrategy {
    PLAY_IMMEDIATELY_NO_SYNC,
    PLAY_IMMEDIATELY_AND_SYNC_IN_BACKGROUND,
    SYNC_BEFORE_PLAY,
    BLOCK_OFFLINE_UNAVAILABLE,
}

fun resolveResumePlayStrategy(
    isLocalPlayback: Boolean,
    skipRemoteSync: Boolean,
    hasActiveNetwork: Boolean,
    recentlyUnreachable: Boolean,
): ResumePlayStrategy {
    if (!isLocalPlayback && !hasActiveNetwork) {
        return ResumePlayStrategy.BLOCK_OFFLINE_UNAVAILABLE
    }
    if (skipRemoteSync || !hasActiveNetwork) {
        return ResumePlayStrategy.PLAY_IMMEDIATELY_NO_SYNC
    }
    if (isLocalPlayback) {
        return if (recentlyUnreachable) {
            ResumePlayStrategy.PLAY_IMMEDIATELY_NO_SYNC
        } else {
            ResumePlayStrategy.PLAY_IMMEDIATELY_AND_SYNC_IN_BACKGROUND
        }
    }
    return ResumePlayStrategy.SYNC_BEFORE_PLAY
}

sealed class RemoteProgressDecision {
    data object KeepLocal : RemoteProgressDecision()
    data class SeekTo(val trackId: String?, val positionSec: Double) : RemoteProgressDecision()
    data object ClearPausedPlayer : RemoteProgressDecision()
}

fun resolveRemoteProgressDecision(
    mode: RemoteProgressMode,
    localTrackId: String?,
    localPositionSec: Double,
    localWasFinished: Boolean,
    hasUnsyncedLocalChange: Boolean,
    localUpdatedAtMs: Long?,
    remoteProgress: ProgressDto?,
    toleranceSec: Double = 2.0,
): RemoteProgressDecision {
    if (remoteProgress == null) return RemoteProgressDecision.KeepLocal

    val remoteMs = parseIsoEpochMs(remoteProgress.clientUpdatedAt.ifBlank { remoteProgress.serverUpdatedAt })

    if (
        hasUnsyncedLocalChange &&
        localUpdatedAtMs != null &&
        (remoteMs == null || localUpdatedAtMs >= remoteMs)
    ) {
        return RemoteProgressDecision.KeepLocal
    }

    if (localUpdatedAtMs != null && remoteMs != null && localUpdatedAtMs > remoteMs) {
        return RemoteProgressDecision.KeepLocal
    }

    val isResetToUnread =
        !remoteProgress.isFinished &&
            remoteProgress.positionSec <= 0.0 &&
            remoteProgress.trackId.isNullOrBlank()
    val isRemoteFinished = remoteProgress.isFinished

    if (mode == RemoteProgressMode.RESUME_PLAYBACK) {
        if (isRemoteFinished || isResetToUnread) {
            return RemoteProgressDecision.SeekTo(trackId = null, positionSec = 0.0)
        }
    } else {
        if (isResetToUnread || (isRemoteFinished && !localWasFinished)) {
            return RemoteProgressDecision.ClearPausedPlayer
        }
        if (isRemoteFinished && localWasFinished) {
            return RemoteProgressDecision.KeepLocal
        }
    }

    val remoteTrackId = remoteProgress.trackId?.takeIf { it.isNotBlank() }
    val trackChanged = remoteTrackId != null && remoteTrackId != localTrackId
    val posChanged = abs(remoteProgress.positionSec - localPositionSec) > toleranceSec

    if (trackChanged || posChanged) {
        return RemoteProgressDecision.SeekTo(
            trackId = remoteTrackId,
            positionSec = max(0.0, remoteProgress.positionSec),
        )
    }

    return RemoteProgressDecision.KeepLocal
}

internal fun shouldSkipMiniPlayerRestore(
    reconciledProgress: ProgressDto?,
    hasFetchedRemote: Boolean,
): Boolean {
    if (reconciledProgress?.isFinished == true) return true
    if (hasFetchedRemote) {
        if (reconciledProgress == null) return true
        val isResetToUnread =
            !reconciledProgress.isFinished &&
                reconciledProgress.positionSec <= 0.0 &&
                reconciledProgress.trackId.isNullOrBlank()
        if (isResetToUnread) return true
    }
    return false
}

data class SafeSyncPosition(
    val trackIndex: Int,
    val positionSec: Double,
)

fun resolveSafeSyncPosition(
    mediaItemCount: Int,
    isPlayerIdle: Boolean,
    reportedTrackIndex: Int,
    reportedPositionSec: Double,
    lastValidTrackIndex: Int?,
    lastValidPositionSec: Double?,
    trackCount: Int,
    overrideTrackIndex: Int? = null,
    overridePositionSec: Double? = null,
): SafeSyncPosition? {
    if (trackCount <= 0) return null
    if (overrideTrackIndex != null && overridePositionSec != null) {
        return SafeSyncPosition(
            trackIndex = overrideTrackIndex.coerceIn(0, trackCount - 1),
            positionSec = max(0.0, overridePositionSec),
        )
    }
    if (mediaItemCount <= 0) return null

    val clampedIdx = reportedTrackIndex.coerceIn(0, trackCount - 1)
    val clampedPos = max(0.0, reportedPositionSec)

    if (isPlayerIdle) {
        if (lastValidTrackIndex != null && lastValidPositionSec != null) {
            val hasPriorProgress = lastValidPositionSec > 0.0 || lastValidTrackIndex > 0
            if (hasPriorProgress && clampedPos <= 0.0 && clampedIdx == 0) {
                return SafeSyncPosition(
                    trackIndex = lastValidTrackIndex.coerceIn(0, trackCount - 1),
                    positionSec = max(0.0, lastValidPositionSec),
                )
            }
        } else if (clampedPos <= 0.0 && clampedIdx == 0) {
            return null
        }
    }

    return SafeSyncPosition(trackIndex = clampedIdx, positionSec = clampedPos)
}

class ProgressSyncManager(
    private val nowMs: () -> Long = { System.currentTimeMillis() },
) {
    data class ActiveSession(
        val id: String,
        val bookId: String,
        val startedAtIso: String,
        val startPositionSec: Double,
        var accumulatedSec: Double = 0.0,
        var playingSinceMs: Long? = null,
        var lastActivityMs: Long = 0L,
        var lastFlushedSec: Double = 0.0,
    )

    var activeSession: ActiveSession? = null
        private set

    fun onPlayStarted(bookId: String, overallPositionSec: Double) {
        val now = nowMs()
        val existing = activeSession
        if (existing != null && existing.bookId == bookId) {
            if (existing.playingSinceMs != null) {
                commitDelta(pauseAfter = false)
            }
            val gapMs = now - existing.lastActivityMs
            if (gapMs <= SESSION_COALESCE_MS) {
                existing.playingSinceMs = now
                existing.lastActivityMs = now
                return
            }
        }

        activeSession = ActiveSession(
            id = UUID.randomUUID().toString(),
            bookId = bookId,
            startedAtIso = Instant.ofEpochMilli(now).toString(),
            startPositionSec = max(0.0, overallPositionSec),
            lastActivityMs = now,
            playingSinceMs = now,
        )
    }

    fun onPaused() {
        commitDelta(pauseAfter = true)
    }

    fun discardSession() {
        activeSession = null
    }

    fun commitDelta(pauseAfter: Boolean = false) {
        val s = activeSession ?: return
        val now = nowMs()
        val playingSince = s.playingSinceMs
        if (playingSince != null) {
            val elapsedSec = max(0.0, (now - playingSince) / 1000.0)
            val safeDelta = min(elapsedSec, MAX_SINGLE_DELTA_SEC)
            s.accumulatedSec += safeDelta
            s.lastActivityMs = now
            s.playingSinceMs = if (pauseAfter) null else now
        } else if (pauseAfter) {
            s.playingSinceMs = null
        }
    }

    fun buildFlushPayload(
        endPositionSec: Double,
        force: Boolean = false,
        clearAfter: Boolean = false,
        playbackRate: Float = 1.0f,
    ): ListeningSessionRequest? {
        commitDelta(pauseAfter = false)
        val s = activeSession ?: return null
        if (s.accumulatedSec < MIN_SESSION_PERSIST_SEC) {
            if (clearAfter) activeSession = null
            return null
        }
        val deltaSinceFlush = s.accumulatedSec - s.lastFlushedSec
        if (!force && deltaSinceFlush < MIN_FLUSH_INCREMENT_SEC) {
            return null
        }
        val payload = ListeningSessionRequest(
            id = s.id,
            bookId = s.bookId,
            startedAt = s.startedAtIso,
            endedAt = Instant.ofEpochMilli(nowMs()).toString(),
            durationSec = s.accumulatedSec,
            startPositionSec = s.startPositionSec,
            endPositionSec = max(0.0, endPositionSec),
            playbackRate = playbackRate.coerceIn(0.25f, 5.0f),
        )
        s.lastFlushedSec = s.accumulatedSec
        if (clearAfter) {
            activeSession = null
        }
        return payload
    }

    companion object {
        const val SESSION_COALESCE_MS = 5 * 60 * 1000L
        const val MIN_SESSION_PERSIST_SEC = 5.0
        const val MIN_FLUSH_INCREMENT_SEC = 5.0
        const val MAX_SINGLE_DELTA_SEC = 60.0
    }
}

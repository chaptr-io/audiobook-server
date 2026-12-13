package com.audiobookserver.app.media

data class RecoveryTarget(
    val trackIndex: Int,
    val positionMs: Long,
    val shouldPlay: Boolean,
)

/**
 * Pure-Kotlin state machine for ExoPlayer stream error recovery with exponential backoff
 * and automatic resumption once network connectivity returns.
 */
class PlaybackRecoveryManager(
    private val backoffMs: List<Long> = DEFAULT_BACKOFF_MS,
) {
    var savedTarget: RecoveryTarget? = null
        private set
    var attemptCount: Int = 0
        private set
    var waitingForNetwork: Boolean = false
        private set

    fun onError(
        trackIndex: Int,
        positionMs: Long,
        shouldPlay: Boolean,
        isRecoverable: Boolean,
        hasNetwork: Boolean = true,
    ): Long? {
        if (!isRecoverable) {
            reset()
            return null
        }

        val existing = savedTarget
        val preservedShouldPlay = existing?.shouldPlay ?: shouldPlay
        val safePositionMs = if (existing != null && positionMs <= 0L) {
            existing.positionMs
        } else {
            positionMs.coerceAtLeast(0L)
        }
        val safeTrackIndex = if (existing != null && positionMs <= 0L) {
            existing.trackIndex
        } else {
            trackIndex.coerceAtLeast(0)
        }
        savedTarget = RecoveryTarget(
            trackIndex = safeTrackIndex,
            positionMs = safePositionMs,
            shouldPlay = preservedShouldPlay,
        )
        if (!hasNetwork) {
            waitingForNetwork = true
            return null
        }

        savedTarget = RecoveryTarget(
            trackIndex = safeTrackIndex,
            positionMs = safePositionMs,
            shouldPlay = preservedShouldPlay,
        )
        waitingForNetwork = true

        if (attemptCount < backoffMs.size) {
            val delay = backoffMs[attemptCount]
            attemptCount += 1
            return delay
        }

        return null
    }

    fun consumeNetworkRecovery(): RecoveryTarget? {
        if (!waitingForNetwork) return null
        val target = savedTarget ?: return null
        attemptCount = 0
        return target
    }

    fun reset() {
        savedTarget = null
        attemptCount = 0
        waitingForNetwork = false
    }

    companion object {
        val DEFAULT_BACKOFF_MS = listOf(1_500L, 3_000L, 6_000L, 12_000L, 20_000L, 30_000L)
    }
}

fun isRecoverableErrorCode(errorCode: Int): Boolean {
    return errorCode in 2000..2999 || errorCode == 1002
}

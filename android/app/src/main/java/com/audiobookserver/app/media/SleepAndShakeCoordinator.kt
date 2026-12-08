package com.audiobookserver.app.media

import kotlin.math.ceil
import kotlin.math.max

/**
 * Coordinates the Android sleep timer countdown, shake-to-reset detector lifecycle,
 * warning/reset tone triggers, and playback pause on expiry.
 *
 * Extracted from [AudiobookMediaService] so the state transitions and trigger logic
 * can be unit-tested cleanly on the JVM.
 */
class SleepAndShakeCoordinator(
    val sleepTimer: SleepTimerController = SleepTimerController(),
) {
    data class ShakeConfig(
        val enabled: Boolean,
        val windowSec: Int,
        val resetToneEnabled: Boolean,
        val resetTonePreset: String,
        val resetToneLoudness: Int?,
        val resetToneDuckPercent: Int,
    )

    data class WarningConfig(
        val enabled: Boolean,
        val leadSec: Int,
        val preset: String,
        val loudness: Int?,
        val duckPercent: Int,
    )

    data class ToneRequest(
        val event: ToneEvent,
        val preset: TonePreset,
        val loudnessPercent: Int,
        val duckPercent: Int,
    )

    data class TickResult(
        val shouldListenForShake: Boolean,
        val warningTone: ToneRequest? = null,
        val expired: Boolean = false,
    )

    data class ShakeResetResult(
        val didReset: Boolean,
        val remainingSecBeforeReset: Int? = null,
        val resetTone: ToneRequest? = null,
    )

    var expiredJustNow: Boolean = false

    fun shouldListenForShake(shakeEnabled: Boolean, isPlaying: Boolean, windowSec: Int): Boolean {
        return shakeEnabled && isPlaying && sleepTimer.isWithinShakeWindow(windowSec)
    }

    fun handleShakeDetected(
        isPlaying: Boolean,
        config: ShakeConfig,
    ): ShakeResetResult {
        if (!config.enabled || !isPlaying) return ShakeResetResult(didReset = false)
        if (!sleepTimer.isWithinShakeWindow(config.windowSec)) return ShakeResetResult(didReset = false)

        val remBefore = sleepTimer.remainingSeconds()
        if (!sleepTimer.resetCountdown()) return ShakeResetResult(didReset = false)

        val tone = if (config.resetToneEnabled) {
            ToneRequest(
                event = ToneEvent.SLEEP_TIMER_RESET,
                preset = TonePreset.fromKey(config.resetTonePreset),
                loudnessPercent = config.resetToneLoudness ?: 80,
                duckPercent = config.resetToneDuckPercent,
            )
        } else {
            null
        }
        return ShakeResetResult(
            didReset = true,
            remainingSecBeforeReset = remBefore,
            resetTone = tone,
        )
    }

    fun onTick(
        isPlaying: Boolean,
        shakeEnabled: Boolean,
        shakeWindowSec: Int,
        warningConfig: WarningConfig,
        playbackSpeed: Float,
        activeChapterId: String?,
        activeChapterEndSec: Double?,
        trackId: String?,
        trackDurationSec: Double?,
        playerDurationMs: Long,
        positionSec: Double,
    ): TickResult {
        val shouldListen = shouldListenForShake(shakeEnabled, isPlaying, shakeWindowSec)

        var warningTone: ToneRequest? = null
        if (warningConfig.enabled && isPlaying) {
            val speed = playbackSpeed.coerceAtLeast(0.5f).toDouble()
            val chapterRemRealSec: Int? = if (sleepTimer.state is SleepTimerState.EndOfChapter) {
                val remAudioSec = when {
                    activeChapterEndSec != null -> max(0.0, activeChapterEndSec - positionSec)
                    trackDurationSec != null && trackDurationSec > 0.0 -> max(0.0, trackDurationSec - positionSec)
                    playerDurationMs > 0L -> max(0.0, (playerDurationMs / 1000.0) - positionSec)
                    else -> null
                }
                remAudioSec?.let { ceil(it / speed).toInt() }
            } else {
                null
            }

            val fallbackKey = trackId?.let { "track:$it" }
            if (sleepTimer.checkWarningTrigger(
                    isPlaying = true,
                    leadSec = warningConfig.leadSec,
                    chapterRemainingRealSec = chapterRemRealSec,
                    fallbackChapterKey = fallbackKey,
                )
            ) {
                warningTone = ToneRequest(
                    event = ToneEvent.SLEEP_TIMER_WARNING,
                    preset = TonePreset.fromKey(warningConfig.preset),
                    loudnessPercent = warningConfig.loudness ?: 80,
                    duckPercent = warningConfig.duckPercent,
                )
            }
        }

        val expired = sleepTimer.tick(isPlaying, activeChapterId)
        if (expired) {
            expiredJustNow = true
        }

        return TickResult(
            shouldListenForShake = shouldListen,
            warningTone = warningTone,
            expired = expired,
        )
    }
}

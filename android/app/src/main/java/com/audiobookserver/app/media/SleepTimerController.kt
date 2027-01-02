package com.audiobookserver.app.media

import kotlin.math.ceil
import kotlin.math.max

sealed class SleepTimerState {
    data object Off : SleepTimerState()
    data class Minutes(val durationSec: Int, val endsAtMs: Long?) : SleepTimerState()
    data class EndOfChapter(val activeChapterId: String?) : SleepTimerState()
}

class SleepTimerController(
    private val nowMs: () -> Long = { System.currentTimeMillis() },
) {
    var state: SleepTimerState = SleepTimerState.Off
        private set

    private var warningFiredForKey: String? = null

    fun setOff() {
        state = SleepTimerState.Off
        warningFiredForKey = null
    }

    fun setMinutes(minutes: Int, isCurrentlyPlaying: Boolean) {
        if (minutes <= 0) {
            setOff()
            return
        }
        setSeconds(minutes.coerceIn(1, 720) * 60, isCurrentlyPlaying)
    }

    fun setSeconds(seconds: Int, isCurrentlyPlaying: Boolean) {
        warningFiredForKey = null
        if (seconds <= 0) {
            state = SleepTimerState.Off
            return
        }
        val durationSec = seconds.coerceIn(1, 720 * 60)
        val endsAt = if (isCurrentlyPlaying) nowMs() + durationSec * 1000L else null
        state = SleepTimerState.Minutes(durationSec = durationSec, endsAtMs = endsAt)
    }

    fun setEndOfChapter(currentChapterId: String?) {
        warningFiredForKey = null
        state = SleepTimerState.EndOfChapter(activeChapterId = currentChapterId)
    }

    /**
     * Restores a remembered sleep timer preference without interrupting an already-running
     * countdown when the configured kind/duration matches the current state.
     */
    fun restoreFromPreferences(
        kind: String,
        minutes: Int?,
        isCurrentlyPlaying: Boolean,
        currentChapterId: String?,
        durationSec: Int? = null,
    ) {
        when (kind) {
            "minutes" -> {
                val resolvedDurationSec = when {
                    durationSec != null && durationSec > 0 -> durationSec.coerceIn(1, 720 * 60)
                    minutes != null && minutes > 0 -> minutes.coerceIn(1, 720) * 60
                    else -> null
                }
                if (resolvedDurationSec == null) {
                    state = SleepTimerState.Off
                    return
                }
                val current = state as? SleepTimerState.Minutes
                if (current != null && current.durationSec == resolvedDurationSec) {
                    return
                }
                setSeconds(resolvedDurationSec, isCurrentlyPlaying)
            }

            "end_of_chapter" -> {
                if (state !is SleepTimerState.EndOfChapter) {
                    setEndOfChapter(currentChapterId)
                }
            }

            else -> {
                state = SleepTimerState.Off
            }
        }
    }

    fun onPlayStateChanged(isPlaying: Boolean) {
        val current = state as? SleepTimerState.Minutes ?: run {
            if (!isPlaying) warningFiredForKey = null
            return
        }
        if (isPlaying && current.endsAtMs == null) {
            warningFiredForKey = null
            state = current.copy(endsAtMs = nowMs() + current.durationSec * 1000L)
        } else if (!isPlaying && current.endsAtMs != null) {
            // Reset back to full configured duration (armed) when paused
            warningFiredForKey = null
            state = current.copy(endsAtMs = null)
        }
    }

    /**
     * Resets an actively counting-down timed sleep timer back to its full configured duration.
     * Returns true if a running timer was reset.
     */
    fun resetCountdown(): Boolean {
        val current = state as? SleepTimerState.Minutes ?: return false
        if (current.endsAtMs == null) return false
        warningFiredForKey = null
        state = current.copy(endsAtMs = nowMs() + current.durationSec * 1000L)
        return true
    }

    /**
     * Returns true when an active timed sleep timer is within the configured T-minus window
     * for shake-to-reset (or anytime when [windowSec] <= 0).
     */
    fun isWithinShakeWindow(windowSec: Int): Boolean {
        val current = state as? SleepTimerState.Minutes ?: return false
        if (current.endsAtMs == null) return false
        if (windowSec <= 0) return true
        val rem = remainingSeconds() ?: return false
        return rem <= windowSec
    }

    /**
     * Returns true once per countdown/chapter when remaining time enters [1..leadSec] while playing.
     * Re-arms automatically on reset, pause, expiration, seeking back outside the window, or chapter change.
     */
    fun checkWarningTrigger(
        isPlaying: Boolean,
        leadSec: Int,
        chapterRemainingRealSec: Int? = null,
        fallbackChapterKey: String? = null,
    ): Boolean {
        if (!isPlaying || leadSec <= 0) return false
        return when (val current = state) {
            is SleepTimerState.Off -> false

            is SleepTimerState.Minutes -> {
                val endsAt = current.endsAtMs ?: return false
                val rem = remainingSeconds() ?: return false
                val key = "minutes:$endsAt"
                if (rem > leadSec && warningFiredForKey == key) {
                    warningFiredForKey = null
                }
                if (rem in 1..leadSec && warningFiredForKey != key) {
                    warningFiredForKey = key
                    true
                } else {
                    false
                }
            }

            is SleepTimerState.EndOfChapter -> {
                val chId = current.activeChapterId ?: fallbackChapterKey ?: return false
                val rem = chapterRemainingRealSec ?: return false
                val key = "eoc:$chId"
                if (rem > leadSec && warningFiredForKey == key) {
                    warningFiredForKey = null
                }
                if (rem in 1..leadSec && warningFiredForKey != key) {
                    warningFiredForKey = key
                    true
                } else {
                    false
                }
            }
        }
    }

    /**
     * Updates the tracked chapter for End-of-Chapter mode without firing expiry
     * (used on manual chapter skip, manual seek across chapters, or book switch).
     */
    fun syncActiveChapter(chapterId: String?) {
        if (state is SleepTimerState.EndOfChapter) {
            warningFiredForKey = null
            state = SleepTimerState.EndOfChapter(activeChapterId = chapterId)
        }
    }

    /**
     * Returns true if the timer just expired and playback should pause.
     * Keeps the configured sleep timer armed for the next play session.
     */
    fun tick(isPlaying: Boolean, currentChapterId: String?): Boolean {
        return when (val current = state) {
            is SleepTimerState.Off -> false

            is SleepTimerState.Minutes -> {
                if (!isPlaying || current.endsAtMs == null) return false
                if (nowMs() >= current.endsAtMs) {
                    warningFiredForKey = null
                    state = current.copy(endsAtMs = null)
                    true
                } else {
                    false
                }
            }

            is SleepTimerState.EndOfChapter -> {
                if (!isPlaying) return false
                if (current.activeChapterId != null &&
                    currentChapterId != null &&
                    currentChapterId != current.activeChapterId
                ) {
                    warningFiredForKey = null
                    state = SleepTimerState.EndOfChapter(activeChapterId = currentChapterId)
                    true
                } else {
                    if (current.activeChapterId == null && currentChapterId != null) {
                        state = SleepTimerState.EndOfChapter(currentChapterId)
                    }
                    false
                }
            }
        }
    }

    fun remainingSeconds(): Int? {
        val current = state as? SleepTimerState.Minutes ?: return null
        val endsAt = current.endsAtMs ?: return current.durationSec
        return max(0, ceil((endsAt - nowMs()) / 1000.0).toInt())
    }

    fun remainingExactSeconds(): Double? {
        val current = state as? SleepTimerState.Minutes ?: return null
        val endsAt = current.endsAtMs ?: return current.durationSec.toDouble()
        return max(0.0, (endsAt - nowMs()) / 1000.0)
    }

    fun configuredDurationSeconds(): Int? = (state as? SleepTimerState.Minutes)?.durationSec

    fun kindName(): String = when (state) {
        is SleepTimerState.Off -> "off"
        is SleepTimerState.Minutes -> "minutes"
        is SleepTimerState.EndOfChapter -> "end_of_chapter"
    }
}

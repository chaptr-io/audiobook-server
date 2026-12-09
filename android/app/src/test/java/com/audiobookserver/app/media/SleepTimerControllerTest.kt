package com.audiobookserver.app.media

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SleepTimerControllerTest {

    @Test
    fun `minutes timer resets on pause, restarts on play, and stays armed after expiring`() {
        var now = 1_000_000L
        val timer = SleepTimerController { now }

        timer.setMinutes(2, isCurrentlyPlaying = true)
        assertEquals("minutes", timer.kindName())
        assertEquals(120, timer.remainingSeconds())
        assertEquals(120, timer.configuredDurationSeconds())

        now += 60_000L
        assertFalse(timer.tick(isPlaying = true, currentChapterId = "c1"))
        assertEquals(60, timer.remainingSeconds())

        // Pause resets countdown back to full configured duration
        timer.onPlayStateChanged(isPlaying = false)
        now += 300_000L
        assertFalse(timer.tick(isPlaying = false, currentChapterId = "c1"))
        assertEquals(120, timer.remainingSeconds())

        // Resume starts fresh 2-minute countdown and expires
        timer.onPlayStateChanged(isPlaying = true)
        now += 120_000L
        assertTrue(timer.tick(isPlaying = true, currentChapterId = "c1"))
        // Remains armed at configured 2 minutes instead of turning off
        assertEquals("minutes", timer.kindName())
        assertEquals(120, timer.remainingSeconds())
        assertEquals(120, timer.configuredDurationSeconds())
    }

    @Test
    fun `resetCountdown extends active minutes timer and returns false when inactive`() {
        var now = 1_000_000L
        val timer = SleepTimerController { now }

        assertFalse(timer.resetCountdown())

        timer.setMinutes(5, isCurrentlyPlaying = true)
        now += 180_000L
        assertEquals(120, timer.remainingSeconds())

        assertTrue(timer.resetCountdown())
        assertEquals(300, timer.remainingSeconds())

        // When paused, resetCountdown returns false
        timer.onPlayStateChanged(isPlaying = false)
        assertFalse(timer.resetCountdown())

        // End of chapter cannot be reset as a timed countdown
        timer.setEndOfChapter("c1")
        assertFalse(timer.resetCountdown())
    }

    @Test
    fun `end of chapter timer fires on chapter transition and stays armed for next chapter`() {
        val timer = SleepTimerController()
        timer.setEndOfChapter("c1")
        assertEquals("end_of_chapter", timer.kindName())
        assertNull(timer.configuredDurationSeconds())

        assertFalse(timer.tick(isPlaying = true, currentChapterId = "c1"))
        assertTrue(timer.tick(isPlaying = true, currentChapterId = "c2"))
        // Remains armed for chapter c2
        assertEquals("end_of_chapter", timer.kindName())
        assertFalse(timer.tick(isPlaying = true, currentChapterId = "c2"))
        assertTrue(timer.tick(isPlaying = true, currentChapterId = "c3"))
    }

    @Test
    fun `restoreFromPreferences preserves running timer when config matches`() {
        var now = 1_000_000L
        val timer = SleepTimerController { now }

        timer.setMinutes(10, isCurrentlyPlaying = true)
        now += 120_000L
        assertEquals(480, timer.remainingSeconds())

        // Same config should not reset the active countdown
        timer.restoreFromPreferences("minutes", 10, isCurrentlyPlaying = true, currentChapterId = null)
        assertEquals(480, timer.remainingSeconds())

        // Different duration updates the timer
        timer.restoreFromPreferences("minutes", 15, isCurrentlyPlaying = true, currentChapterId = null)
        assertEquals(900, timer.remainingSeconds())
    }

    @Test
    fun `isWithinShakeWindow gates shake-to-reset by T-minus window and anytime mode`() {
        var now = 1_000_000L
        val timer = SleepTimerController { now }

        assertFalse(timer.isWithinShakeWindow(0))
        timer.setMinutes(5, isCurrentlyPlaying = true) // 300s remaining

        // Anytime (0) works throughout the timer
        assertTrue(timer.isWithinShakeWindow(0))
        // T-minus 60s blocks at 300s remaining
        assertFalse(timer.isWithinShakeWindow(60))

        now += 240_000L // 60s remaining
        assertTrue(timer.isWithinShakeWindow(60))

        now += 30_000L // 30s remaining
        assertTrue(timer.isWithinShakeWindow(60))

        // Paused timer is not within shake window
        timer.onPlayStateChanged(isPlaying = false)
        assertFalse(timer.isWithinShakeWindow(0))
        assertFalse(timer.isWithinShakeWindow(60))
    }

    @Test
    fun `checkWarningTrigger fires once per countdown or chapter and re-arms on reset`() {
        var now = 1_000_000L
        val timer = SleepTimerController { now }

        timer.setMinutes(2, isCurrentlyPlaying = true) // 120s
        assertFalse(timer.checkWarningTrigger(isPlaying = true, leadSec = 30))

        now += 90_000L // 30s remaining -> enters window
        assertTrue(timer.checkWarningTrigger(isPlaying = true, leadSec = 30))
        // Does not repeat on subsequent ticks
        now += 5_000L
        assertFalse(timer.checkWarningTrigger(isPlaying = true, leadSec = 30))

        // Resetting countdown re-arms the warning tone
        assertTrue(timer.resetCountdown())
        assertFalse(timer.checkWarningTrigger(isPlaying = true, leadSec = 30))
        now += 95_000L // 25s remaining
        assertTrue(timer.checkWarningTrigger(isPlaying = true, leadSec = 30))

        // End of chapter mode fires once per chapter and re-arms on chapter transition
        timer.setEndOfChapter("c1")
        assertFalse(timer.checkWarningTrigger(isPlaying = true, leadSec = 30, chapterRemainingRealSec = 45))
        assertTrue(timer.checkWarningTrigger(isPlaying = true, leadSec = 30, chapterRemainingRealSec = 20))
        assertFalse(timer.checkWarningTrigger(isPlaying = true, leadSec = 30, chapterRemainingRealSec = 10))
        assertTrue(timer.tick(isPlaying = true, currentChapterId = "c2"))
        assertTrue(timer.checkWarningTrigger(isPlaying = true, leadSec = 30, chapterRemainingRealSec = 25))
    }

    @Test
    fun `setSeconds supports sub-minute and mixed durations and parseCustomSleepTimerSeconds validates bounds`() {
        var now = 1_000L
        val timer = SleepTimerController(nowMs = { now })

        timer.setSeconds(90, isCurrentlyPlaying = true)
        assertEquals(90, timer.remainingSeconds())
        now += 45_000L
        assertEquals(45, timer.remainingSeconds())
        now += 45_000L
        assertTrue(timer.tick(isPlaying = true, currentChapterId = null))

        assertEquals(90 to null, parseCustomSleepTimerSeconds("1", "30"))
        assertEquals(15 to null, parseCustomSleepTimerSeconds("", "15"))
        assertEquals(600 to null, parseCustomSleepTimerSeconds("10", ""))
        assertEquals(null, parseCustomSleepTimerSeconds("", "").first)
        assertEquals(null, parseCustomSleepTimerSeconds("0", "0").first)
        assertEquals(null, parseCustomSleepTimerSeconds("720", "1").first)
    }

    @Test
    fun `restoreFromPreferences preserves exact custom durationSec and falls back to minutes`() {
        var now = 2_000_000L
        val timer = SleepTimerController { now }

        // Exact custom seconds (1m 30s) restored even when rounded minutes is 2
        timer.restoreFromPreferences(
            kind = "minutes",
            minutes = 2,
            isCurrentlyPlaying = true,
            currentChapterId = null,
            durationSec = 90,
        )
        assertEquals("minutes", timer.kindName())
        assertEquals(90, timer.configuredDurationSeconds())
        assertEquals(90, timer.remainingSeconds())

        // Restoring with the same durationSec does not reset an active countdown
        now += 30_000L
        assertEquals(60, timer.remainingSeconds())
        timer.restoreFromPreferences(
            kind = "minutes",
            minutes = 2,
            isCurrentlyPlaying = true,
            currentChapterId = null,
            durationSec = 90,
        )
        assertEquals(60, timer.remainingSeconds())

        // Falling back to minutes when durationSec is null
        timer.restoreFromPreferences(
            kind = "minutes",
            minutes = 5,
            isCurrentlyPlaying = false,
            currentChapterId = null,
            durationSec = null,
        )
        assertEquals(300, timer.configuredDurationSeconds())
        assertEquals(300, timer.remainingSeconds())
    }

    @Test
    fun `monotonic clock counts down accurately independent of wall-clock epoch`() {
        var monotonicMs = 42_000L
        val timer = SleepTimerController(nowMs = { monotonicMs })

        timer.setSeconds(60, isCurrentlyPlaying = true)
        assertEquals(60, timer.remainingSeconds())

        monotonicMs += 25_000L
        assertEquals(35, timer.remainingSeconds())
        assertFalse(timer.tick(isPlaying = true, currentChapterId = null))

        monotonicMs += 35_000L
        assertTrue(timer.tick(isPlaying = true, currentChapterId = null))
        assertEquals(60, timer.remainingSeconds())
    }
}

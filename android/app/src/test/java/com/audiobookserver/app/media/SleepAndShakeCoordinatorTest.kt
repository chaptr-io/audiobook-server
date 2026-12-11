package com.audiobookserver.app.media

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SleepAndShakeCoordinatorTest {

    private fun defaultShakeConfig(
        enabled: Boolean = true,
        windowSec: Int = 60,
        resetToneEnabled: Boolean = true,
    ) = SleepAndShakeCoordinator.ShakeConfig(
        enabled = enabled,
        windowSec = windowSec,
        resetToneEnabled = resetToneEnabled,
        resetTonePreset = "chime",
        resetToneLoudness = 75,
        resetToneDuckPercent = 50,
    )

    private fun defaultWarningConfig(
        enabled: Boolean = false,
        leadSec: Int = 30,
    ) = SleepAndShakeCoordinator.WarningConfig(
        enabled = enabled,
        leadSec = leadSec,
        preset = "chime",
        loudness = 80,
        duckPercent = 40,
    )

    @Test
    fun `shouldListenForShake requires enabled, playing, and within window`() {
        val coordinator = SleepAndShakeCoordinator()
        coordinator.sleepTimer.setSeconds(30, isCurrentlyPlaying = true)

        assertTrue(coordinator.shouldListenForShake(shakeEnabled = true, isPlaying = true, windowSec = 60))
        assertFalse(coordinator.shouldListenForShake(shakeEnabled = false, isPlaying = true, windowSec = 60))
        assertFalse(coordinator.shouldListenForShake(shakeEnabled = true, isPlaying = false, windowSec = 60))
        assertFalse(coordinator.shouldListenForShake(shakeEnabled = true, isPlaying = true, windowSec = 10))
    }

    @Test
    fun `handleShakeDetected resets countdown and returns reset tone when enabled`() {
        val coordinator = SleepAndShakeCoordinator()
        coordinator.sleepTimer.setSeconds(40, isCurrentlyPlaying = true)

        val result = coordinator.handleShakeDetected(
            isPlaying = true,
            config = defaultShakeConfig(enabled = true, windowSec = 60, resetToneEnabled = true),
        )

        assertTrue(result.didReset)
        assertNotNull(result.remainingSecBeforeReset)
        assertNotNull(result.resetTone)
        assertEquals(ToneEvent.SLEEP_TIMER_RESET, result.resetTone?.event)
        assertEquals(75, result.resetTone?.loudnessPercent)
    }

    @Test
    fun `handleShakeDetected ignores shake when disabled or not playing`() {
        val coordinator = SleepAndShakeCoordinator()
        coordinator.sleepTimer.setSeconds(40, isCurrentlyPlaying = true)

        assertFalse(
            coordinator.handleShakeDetected(
                isPlaying = false,
                config = defaultShakeConfig(enabled = true),
            ).didReset,
        )
        assertFalse(
            coordinator.handleShakeDetected(
                isPlaying = true,
                config = defaultShakeConfig(enabled = false),
            ).didReset,
        )
    }

    @Test
    fun `onTick triggers warning tone for end-of-chapter timer within lead window`() {
        val coordinator = SleepAndShakeCoordinator()
        coordinator.sleepTimer.setEndOfChapter("chap-1")

        val tick = coordinator.onTick(
            isPlaying = true,
            shakeEnabled = false,
            shakeWindowSec = 60,
            warningConfig = defaultWarningConfig(enabled = true, leadSec = 30),
            playbackSpeed = 1.0f,
            activeChapterId = "chap-1",
            activeChapterEndSec = 120.0,
            trackId = "track-1",
            trackDurationSec = 300.0,
            playerDurationMs = 300_000L,
            positionSec = 100.0,
        )

        assertFalse(tick.expired)
        assertNotNull(tick.warningTone)
        assertEquals(ToneEvent.SLEEP_TIMER_WARNING, tick.warningTone?.event)
    }

    @Test
    fun `onTick marks expiredJustNow when end-of-chapter advances`() {
        val coordinator = SleepAndShakeCoordinator()
        coordinator.sleepTimer.setEndOfChapter("chap-1")

        val tick = coordinator.onTick(
            isPlaying = true,
            shakeEnabled = false,
            shakeWindowSec = 60,
            warningConfig = defaultWarningConfig(enabled = false),
            playbackSpeed = 1.0f,
            activeChapterId = "chap-2",
            activeChapterEndSec = 240.0,
            trackId = "track-1",
            trackDurationSec = 300.0,
            playerDurationMs = 300_000L,
            positionSec = 121.0,
        )

        assertTrue(tick.expired)
        assertTrue(coordinator.expiredJustNow)
        assertNull(tick.warningTone)
    }

    @Test
    fun `onTick computes fadeVolumeMultiplier during final seconds of end-of-chapter timer`() {
        val coordinator = SleepAndShakeCoordinator()
        coordinator.sleepTimer.setEndOfChapter("chap-1")

        val tick = coordinator.onTick(
            isPlaying = true,
            shakeEnabled = false,
            shakeWindowSec = 60,
            warningConfig = defaultWarningConfig(enabled = false),
            playbackSpeed = 1.0f,
            activeChapterId = "chap-1",
            activeChapterEndSec = 120.0,
            trackId = "track-1",
            trackDurationSec = 300.0,
            playerDurationMs = 300_000L,
            positionSec = 105.0,
            fadeOutConfig = SleepAndShakeCoordinator.FadeOutConfig(enabled = true, durationSec = 30),
        )

        assertFalse(tick.expired)
        assertEquals(0.5f, tick.fadeVolumeMultiplier, 0.01f)
    }
}

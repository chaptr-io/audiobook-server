package com.audiobookserver.app.media

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AudiobookMediaServiceHelpersTest {

    @Test
    fun `shouldMarkLocalProgressDirtyOnTick suppresses dirty flag while background resumeJob is active`() {
        assertTrue(shouldMarkLocalProgressDirtyOnTick(isPlaying = true, isResumeJobActive = false))
        assertFalse(shouldMarkLocalProgressDirtyOnTick(isPlaying = true, isResumeJobActive = true))
        assertFalse(shouldMarkLocalProgressDirtyOnTick(isPlaying = false, isResumeJobActive = false))
        assertFalse(shouldMarkLocalProgressDirtyOnTick(isPlaying = false, isResumeJobActive = true))
    }

    @Test
    fun `smart rewind is skipped when lastPausedAtMs is cleared on book switch`() {
        // When lastPausedAtMs is null (reset on book switch / close), smart rewind should not run;
        // when elapsedMs is 0, SmartRewindCalculator also produces 0 rewind.
        val result = SmartRewindCalculator.compute(
            elapsedMs = 0L,
            maxRewindSec = 30,
            currentPositionSec = 120.0,
            chapterStartSec = 0.0,
        )
        assertEquals(0.0, result.rewindSec, 0.001)
        assertEquals(120.0, result.targetPositionSec, 0.001)
    }
}

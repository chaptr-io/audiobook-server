package com.audiobookserver.app.media

import org.junit.Assert.assertEquals
import org.junit.Test

class SmartRewindCalculatorTest {
    @Test
    fun `returns zero when elapsed time under 10s`() {
        val res = SmartRewindCalculator.compute(
            elapsedMs = 9_999L,
            maxRewindSec = 30,
            currentPositionSec = 120.0,
        )
        assertEquals(0.0, res.rewindSec, 0.001)
        assertEquals(120.0, res.targetPositionSec, 0.001)
    }

    @Test
    fun `scales across elapsed time tiers for 30s max`() {
        val r1 = SmartRewindCalculator.compute(15_000L, 30, 200.0)
        assertEquals(5.0, r1.rewindSec, 0.001)
        assertEquals(195.0, r1.targetPositionSec, 0.001)

        val r2 = SmartRewindCalculator.compute(3 * 60_000L, 30, 200.0)
        assertEquals(11.0, r2.rewindSec, 0.001)
        assertEquals(189.0, r2.targetPositionSec, 0.001)

        val r3 = SmartRewindCalculator.compute(30 * 60_000L, 30, 200.0)
        assertEquals(20.0, r3.rewindSec, 0.001)
        assertEquals(180.0, r3.targetPositionSec, 0.001)

        val r4 = SmartRewindCalculator.compute(2 * 3600_000L, 30, 200.0)
        assertEquals(30.0, r4.rewindSec, 0.001)
        assertEquals(170.0, r4.targetPositionSec, 0.001)
    }

    @Test
    fun `clamps to chapter start when well inside chapter`() {
        val res = SmartRewindCalculator.compute(
            elapsedMs = 2 * 3600_000L,
            maxRewindSec = 30,
            currentPositionSec = 110.0,
            chapterStartSec = 100.0,
        )
        assertEquals(10.0, res.rewindSec, 0.001)
        assertEquals(100.0, res.targetPositionSec, 0.001)
    }
}

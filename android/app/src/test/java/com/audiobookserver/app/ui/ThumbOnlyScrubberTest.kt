package com.audiobookserver.app.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ThumbOnlyScrubberTest {
    @Test
    fun clampValue_clampsAndSnapsToStep() {
        assertEquals(0f, ThumbOnlyScrubberMath.clampValue(-5f, 100f), 0.001f)
        assertEquals(100f, ThumbOnlyScrubberMath.clampValue(150f, 100f), 0.001f)
        assertEquals(12.5f, ThumbOnlyScrubberMath.clampValue(12.3f, 100f), 0.001f)
        assertEquals(12f, ThumbOnlyScrubberMath.clampValue(12.2f, 100f), 0.001f)
    }

    @Test
    fun isWithinThumbHitTarget_acceptsInsideRadiusAndRejectsTrackTaps() {
        assertTrue(ThumbOnlyScrubberMath.isWithinThumbHitTarget(100f, 100f, 24f))
        assertTrue(ThumbOnlyScrubberMath.isWithinThumbHitTarget(124f, 100f, 24f))
        assertFalse(ThumbOnlyScrubberMath.isWithinThumbHitTarget(125f, 100f, 24f))
        assertFalse(ThumbOnlyScrubberMath.isWithinThumbHitTarget(20f, 100f, 24f))
    }

    @Test
    fun computeValueFromX_mapsHorizontalPosition() {
        assertEquals(0f, ThumbOnlyScrubberMath.computeValueFromX(0f, 200f, 1000f), 0.001f)
        assertEquals(500f, ThumbOnlyScrubberMath.computeValueFromX(100f, 200f, 1000f), 0.001f)
        assertEquals(1000f, ThumbOnlyScrubberMath.computeValueFromX(200f, 200f, 1000f), 0.001f)
        assertEquals(0f, ThumbOnlyScrubberMath.computeValueFromX(-50f, 200f, 1000f), 0.001f)
        assertEquals(1000f, ThumbOnlyScrubberMath.computeValueFromX(350f, 200f, 1000f), 0.001f)
    }

    @Test
    fun isVerticalDragCancelled_triggersBeyondThreshold() {
        assertFalse(ThumbOnlyScrubberMath.isVerticalDragCancelled(100f, 100f, 72f))
        assertFalse(ThumbOnlyScrubberMath.isVerticalDragCancelled(172f, 100f, 72f))
        assertTrue(ThumbOnlyScrubberMath.isVerticalDragCancelled(173f, 100f, 72f))
        assertTrue(ThumbOnlyScrubberMath.isVerticalDragCancelled(27f, 100f, 72f))
    }

    @Test
    fun shouldOfferUndoSeek_triggersOnlyAboveThreshold() {
        assertFalse(ThumbOnlyScrubberMath.shouldOfferUndoSeek(100.0, 100.0))
        assertFalse(ThumbOnlyScrubberMath.shouldOfferUndoSeek(100.0, 115.0))
        assertTrue(ThumbOnlyScrubberMath.shouldOfferUndoSeek(100.0, 116.0))
        assertTrue(ThumbOnlyScrubberMath.shouldOfferUndoSeek(100.0, 84.0))
    }

    @Test
    fun shouldShowWavyTrack_onlyWhenPlayingUnlockedAndProgressed() {
        assertTrue(ThumbOnlyScrubberMath.shouldShowWavyTrack(isPlaying = true, locked = false, fraction = 0.25f))
        assertFalse(ThumbOnlyScrubberMath.shouldShowWavyTrack(isPlaying = false, locked = false, fraction = 0.25f))
        assertFalse(ThumbOnlyScrubberMath.shouldShowWavyTrack(isPlaying = true, locked = true, fraction = 0.25f))
        assertFalse(ThumbOnlyScrubberMath.shouldShowWavyTrack(isPlaying = true, locked = false, fraction = 0f))
        assertFalse(ThumbOnlyScrubberMath.shouldShowWavyTrack(isPlaying = true, locked = false, fraction = Float.NaN))
    }

    @Test
    fun accumulateSkipDelta_sumsConsecutiveSkipsAndClearsOnZero() {
        assertEquals(15.0, ThumbOnlyScrubberMath.accumulateSkipDelta(null, 15.0)!!, 0.001)
        assertEquals(30.0, ThumbOnlyScrubberMath.accumulateSkipDelta(15.0, 15.0)!!, 0.001)
        assertEquals(45.0, ThumbOnlyScrubberMath.accumulateSkipDelta(60.0, -15.0)!!, 0.001)
        assertEquals(-45.0, ThumbOnlyScrubberMath.accumulateSkipDelta(-60.0, 15.0)!!, 0.001)
        assertNull(ThumbOnlyScrubberMath.accumulateSkipDelta(15.0, -15.0))
        assertEquals(-15.0, ThumbOnlyScrubberMath.accumulateSkipDelta(15.0, -30.0)!!, 0.001)
        assertNull(ThumbOnlyScrubberMath.accumulateSkipDelta(null, 0.0))
        assertEquals(15.0, ThumbOnlyScrubberMath.accumulateSkipDelta(15.0, Double.NaN)!!, 0.001)
    }

    @Test
    fun formatSkipPillLabel_formatsSecondsMinutesAndMixedDurations() {
        assertNull(ThumbOnlyScrubberMath.formatSkipPillLabel(null))
        assertNull(ThumbOnlyScrubberMath.formatSkipPillLabel(0.0))
        assertNull(ThumbOnlyScrubberMath.formatSkipPillLabel(Double.NaN))
        assertEquals("+10", ThumbOnlyScrubberMath.formatSkipPillLabel(10.0))
        assertEquals("-15", ThumbOnlyScrubberMath.formatSkipPillLabel(-15.0))
        assertEquals("+45", ThumbOnlyScrubberMath.formatSkipPillLabel(45.0))
        assertEquals("+1m", ThumbOnlyScrubberMath.formatSkipPillLabel(60.0))
        assertEquals("-5m", ThumbOnlyScrubberMath.formatSkipPillLabel(-300.0))
        assertEquals("+1m15s", ThumbOnlyScrubberMath.formatSkipPillLabel(75.0))
        assertEquals("-2m30s", ThumbOnlyScrubberMath.formatSkipPillLabel(-150.0))
    }
}

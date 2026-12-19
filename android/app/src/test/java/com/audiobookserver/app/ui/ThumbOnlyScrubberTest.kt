package com.audiobookserver.app.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
}

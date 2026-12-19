package com.audiobookserver.app.ui

import org.junit.Assert.assertEquals
import org.junit.Test

class CoverBitmapDecoderTest {
    @Test
    fun `computeSampleSize scales by powers of two without undershooting maxDimPx`() {
        assertEquals(1, CoverBitmapDecoder.computeSampleSize(512, 512, 512))
        assertEquals(1, CoverBitmapDecoder.computeSampleSize(900, 900, 512))
        assertEquals(2, CoverBitmapDecoder.computeSampleSize(1024, 1024, 512))
        assertEquals(4, CoverBitmapDecoder.computeSampleSize(2400, 1600, 512))
        assertEquals(1, CoverBitmapDecoder.computeSampleSize(0, 0, 512))
        assertEquals(1, CoverBitmapDecoder.computeSampleSize(1024, 1024, 0))
    }
}

package com.audiobookserver.app.ui

import org.junit.Assert.assertEquals
import org.junit.Test

class NativeBottomChromeMetricsTest {
    @Test
    fun `converts physical pixels to css pixels using ceil`() {
        assertEquals(
            120,
            computeNativeBottomChromeCssPx(
                heightPx = 360,
                density = 3.0f,
                visible = true,
                imeVisible = false,
            ),
        )
        assertEquals(
            138,
            computeNativeBottomChromeCssPx(
                heightPx = 360,
                density = 2.625f,
                visible = true,
                imeVisible = false,
            ),
        )
        assertEquals(
            131,
            computeNativeBottomChromeCssPx(
                heightPx = 360,
                density = 2.75f,
                visible = true,
                imeVisible = false,
            ),
        )
    }

    @Test
    fun `returns zero when hidden, ime visible, or non-positive height`() {
        assertEquals(0, computeNativeBottomChromeCssPx(360, 3.0f, visible = false, imeVisible = false))
        assertEquals(0, computeNativeBottomChromeCssPx(360, 3.0f, visible = true, imeVisible = true))
        assertEquals(0, computeNativeBottomChromeCssPx(0, 3.0f, visible = true, imeVisible = false))
        assertEquals(0, computeNativeBottomChromeCssPx(-10, 3.0f, visible = true, imeVisible = false))
    }

    @Test
    fun `guards against invalid density values`() {
        assertEquals(100, computeNativeBottomChromeCssPx(100, 0f, visible = true, imeVisible = false))
        assertEquals(100, computeNativeBottomChromeCssPx(100, Float.NaN, visible = true, imeVisible = false))
    }

    @Test
    fun `normalizes mini player progress fractions safely`() {
        assertEquals(0f, normalizeMiniProgressFraction(0f), 0.0001f)
        assertEquals(0.42f, normalizeMiniProgressFraction(0.42f), 0.0001f)
        assertEquals(1f, normalizeMiniProgressFraction(1f), 0.0001f)
        assertEquals(0f, normalizeMiniProgressFraction(-0.5f), 0.0001f)
        assertEquals(1f, normalizeMiniProgressFraction(1.7f), 0.0001f)
        assertEquals(0f, normalizeMiniProgressFraction(Float.NaN), 0.0001f)
        assertEquals(0f, normalizeMiniProgressFraction(Float.POSITIVE_INFINITY), 0.0001f)
    }
}

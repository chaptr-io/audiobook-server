package com.audiobookserver.app.widget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class WidgetCoverCropTest {

    @Test
    fun `crops square cover vertically for wide 4x1 widget`() {
        val rect = computeCenterCropRect(
            srcWidth = 512,
            srcHeight = 512,
            targetWidth = 320f,
            targetHeight = 80f,
        )
        assertEquals(CropRect(left = 0, top = 192, width = 512, height = 128), rect)
    }

    @Test
    fun `crops square cover horizontally for tall widget`() {
        val rect = computeCenterCropRect(
            srcWidth = 512,
            srcHeight = 512,
            targetWidth = 100f,
            targetHeight = 200f,
        )
        assertEquals(CropRect(left = 128, top = 0, width = 256, height = 512), rect)
    }

    @Test
    fun `returns full rect when aspect ratio already matches`() {
        val rect = computeCenterCropRect(
            srcWidth = 512,
            srcHeight = 512,
            targetWidth = 200f,
            targetHeight = 200f,
        )
        assertEquals(CropRect(left = 0, top = 0, width = 512, height = 512), rect)
    }

    @Test
    fun `returns null for invalid or non-finite dimensions`() {
        assertNull(computeCenterCropRect(0, 512, 320f, 80f))
        assertNull(computeCenterCropRect(512, -1, 320f, 80f))
        assertNull(computeCenterCropRect(512, 512, 0f, 80f))
        assertNull(computeCenterCropRect(512, 512, 320f, -10f))
        assertNull(computeCenterCropRect(512, 512, Float.NaN, 80f))
        assertNull(computeCenterCropRect(512, 512, 320f, Float.POSITIVE_INFINITY))
    }

    @Test
    fun `leaves dimensions unchanged when within maxDimension`() {
        assertEquals(384 to 384, computeScaledDimensions(384, 384, 384))
        assertEquals(200 to 100, computeScaledDimensions(200, 100, 384))
    }

    @Test
    fun `downscales square, wide, and tall covers proportionally`() {
        assertEquals(384 to 384, computeScaledDimensions(512, 512, 384))
        assertEquals(384 to 96, computeScaledDimensions(512, 128, 384))
        assertEquals(192 to 384, computeScaledDimensions(256, 512, 384))
    }

    @Test
    fun `returns original dimensions for non-positive inputs`() {
        assertEquals(0 to 512, computeScaledDimensions(0, 512, 384))
        assertEquals(512 to -1, computeScaledDimensions(512, -1, 384))
        assertEquals(512 to 512, computeScaledDimensions(512, 512, 0))
    }

    @Test
    fun `resolves portrait and landscape widget dimensions from options`() {
        assertEquals(
            320f to 80f,
            resolveWidgetDimensionsDp(
                minWidthDp = 320,
                maxWidthDp = 420,
                minHeightDp = 64,
                maxHeightDp = 80,
                isLandscape = false,
            ),
        )
        assertEquals(
            420f to 64f,
            resolveWidgetDimensionsDp(
                minWidthDp = 320,
                maxWidthDp = 420,
                minHeightDp = 64,
                maxHeightDp = 80,
                isLandscape = true,
            ),
        )
    }

    @Test
    fun `falls back to default widget dimensions when options are empty`() {
        assertEquals(
            DEFAULT_WIDGET_WIDTH_DP to DEFAULT_WIDGET_HEIGHT_DP,
            resolveWidgetDimensionsDp(0, 0, 0, 0, isLandscape = false),
        )
        assertEquals(
            300f to DEFAULT_WIDGET_HEIGHT_DP,
            resolveWidgetDimensionsDp(0, 300, 0, 0, isLandscape = false),
        )
    }

    @Test
    fun `computes power-of-two sample size for oversized cover bitmaps`() {
        assertEquals(1, computeSampleSize(512, 512, 768))
        assertEquals(1, computeSampleSize(768, 768, 768))
        assertEquals(2, computeSampleSize(1536, 1536, 768))
        assertEquals(4, computeSampleSize(3200, 3200, 768))
        assertEquals(1, computeSampleSize(0, 1000, 768))
    }
}

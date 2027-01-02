package com.audiobookserver.app.ui

import androidx.compose.ui.graphics.Color
import kotlin.math.max
import kotlin.math.min
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CoverPaletteExtractorTest {

    private fun argb(r: Int, g: Int, b: Int, a: Int = 255): Int = ((a and 0xFF) shl 24) or ((r and 0xFF) shl 16) or ((g and 0xFF) shl 8) or (b and 0xFF)

    private fun lightnessOf(color: Color): Float {
        val maxC = max(color.red, max(color.green, color.blue))
        val minC = min(color.red, min(color.green, color.blue))
        return (maxC + minC) / 2f
    }

    @Test
    fun emptyOrTransparentPixelsReturnWarmFallback() {
        assertEquals(
            CoverAmbientPalette.DefaultFallback,
            CoverPaletteExtractor.extractFromPixels(IntArray(0)),
        )
        val transparent = IntArray(64) { argb(255, 0, 0, a = 0) }
        assertEquals(
            CoverAmbientPalette.DefaultFallback,
            CoverPaletteExtractor.extractFromPixels(transparent),
        )
    }

    @Test
    fun vibrantMultiColorCoverExtractsDistinctColors() {
        val pixels = IntArray(300) { idx ->
            when {
                idx < 140 -> argb(20, 140, 180)

                // teal-blue (dominant)
                idx < 230 -> argb(190, 45, 70)

                // crimson (secondary)
                else -> argb(215, 165, 35) // gold (accent)
            }
        }
        val palette = CoverPaletteExtractor.extractFromPixels(pixels)

        assertNotEquals(CoverAmbientPalette.DefaultFallback, palette)
        assertNotEquals(palette.primary, palette.secondary)
        assertNotEquals(palette.primary, palette.accent)
        assertNotEquals(palette.secondary, palette.accent)

        // Primary should be blue/teal leaning (blue > red)
        assertTrue("Expected teal-blue primary, got ${palette.primary}", palette.primary.blue > palette.primary.red)
    }

    @Test
    fun veryDarkCoverIsLiftedIntoVisibleMoodyRange() {
        val darkBlue = IntArray(100) { argb(8, 12, 24) }
        val palette = CoverPaletteExtractor.extractFromPixels(darkBlue)

        val lPrimary = lightnessOf(palette.primary)
        val lGlow = lightnessOf(palette.glow)
        assertTrue("Expected primary lightness >= 0.25, got $lPrimary", lPrimary >= 0.25f)
        assertTrue("Expected glow lightness >= 0.35, got $lGlow", lGlow >= 0.35f)
    }

    @Test
    fun overlyBrightNeonCoverIsClampedForDarkUiContrast() {
        val neonLime = IntArray(100) { argb(220, 255, 190) }
        val palette = CoverPaletteExtractor.extractFromPixels(neonLime)

        val lPrimary = lightnessOf(palette.primary)
        val lSecondary = lightnessOf(palette.secondary)
        assertTrue("Expected primary lightness <= 0.50, got $lPrimary", lPrimary <= 0.50f)
        assertTrue("Expected secondary lightness <= 0.45, got $lSecondary", lSecondary <= 0.45f)
    }

    @Test
    fun monochromeCoverReturnsRefinedValidPalette() {
        val grayscale = IntArray(100) { idx ->
            val v = 40 + (idx % 120)
            argb(v, v, v)
        }
        val palette = CoverPaletteExtractor.extractFromPixels(grayscale)

        listOf(palette.primary, palette.secondary, palette.accent, palette.glow).forEach { c ->
            assertTrue(c.red in 0f..1f && !c.red.isNaN())
            assertTrue(c.green in 0f..1f && !c.green.isNaN())
            assertTrue(c.blue in 0f..1f && !c.blue.isNaN())
            assertEquals(1f, c.alpha, 0.001f)
        }
    }

    @Test
    fun paletteCacheStoresRetrievesAndEvictsLruEntries() {
        CoverPaletteExtractor.clearCache()
        val sample = CoverPaletteExtractor.extractFromPixels(IntArray(16) { argb(20, 120, 220) })

        CoverPaletteExtractor.putCached("book-1", sample)
        assertEquals(sample, CoverPaletteExtractor.getCached("book-1"))
        assertEquals(null, CoverPaletteExtractor.getCached(null))
        assertEquals(null, CoverPaletteExtractor.getCached(""))

        // Fill beyond MAX_CACHE_ENTRIES (32) and verify oldest entry is evicted
        for (i in 2..40) {
            CoverPaletteExtractor.putCached("book-$i", sample)
        }
        assertEquals(null, CoverPaletteExtractor.getCached("book-1"))
        assertEquals(sample, CoverPaletteExtractor.getCached("book-40"))

        CoverPaletteExtractor.clearCache()
        assertEquals(null, CoverPaletteExtractor.getCached("book-40"))
    }

    @Test
    fun neutralPaletteIsFullyTransparent() {
        val neutral = CoverAmbientPalette.Neutral
        assertEquals(0f, neutral.primary.alpha, 0.001f)
        assertEquals(0f, neutral.secondary.alpha, 0.001f)
        assertEquals(0f, neutral.accent.alpha, 0.001f)
        assertEquals(0f, neutral.glow.alpha, 0.001f)
    }
}

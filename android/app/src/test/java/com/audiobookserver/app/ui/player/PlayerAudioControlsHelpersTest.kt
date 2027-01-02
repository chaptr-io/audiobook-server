package com.audiobookserver.app.ui.player

import com.audiobookserver.app.media.parseEqBands
import com.audiobookserver.app.ui.encodeEqBandsJson
import com.audiobookserver.app.ui.formatEqBandDbLabel
import com.audiobookserver.app.ui.hasEqOverride
import com.audiobookserver.app.ui.snapEqBandDb
import java.util.Locale
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PlayerAudioControlsHelpersTest {

    @Test
    fun `snapEqBandDb clamps and snaps to half-decibel steps`() {
        assertEquals(1.5f, snapEqBandDb(1.4f), 0.001f)
        assertEquals(-2.5f, snapEqBandDb(-2.6f), 0.001f)
        assertEquals(12.0f, snapEqBandDb(20.0f), 0.001f)
        assertEquals(-12.0f, snapEqBandDb(-20.0f), 0.001f)
        assertEquals(0.0f, snapEqBandDb(Float.NaN), 0.001f)
    }

    @Test
    fun `formatEqBandDbLabel always uses Locale US decimal separator even under comma locale`() {
        val original = Locale.getDefault()
        try {
            Locale.setDefault(Locale.GERMANY)
            assertEquals("+1.5", formatEqBandDbLabel(1.5f))
            assertEquals("-2.5", formatEqBandDbLabel(-2.5f))
            assertEquals("+0.0", formatEqBandDbLabel(-0.01f))
            assertEquals("[0.0, 1.5, -2.0, 3.5, 0.0]", encodeEqBandsJson(listOf(0f, 1.4f, -2.1f, 3.6f, 0f)))
        } finally {
            Locale.setDefault(original)
        }
    }

    @Test
    fun `encodeEqBandsJson round-trips cleanly through parseEqBands`() {
        val original = listOf(-6.0f, -1.5f, 0.0f, 2.5f, 5.0f)
        val encoded = encodeEqBandsJson(original)
        assertEquals("[-6.0, -1.5, 0.0, 2.5, 5.0]", encoded)
        assertEquals(original, parseEqBands(encoded))
    }

    @Test
    fun `hasEqOverride detects explicit flag, preset mismatch, and band drift`() {
        val flat = listOf(0f, 0f, 0f, 0f, 0f)
        assertFalse(
            hasEqOverride(
                hasExplicitEqOverride = false,
                currentEqPreset = "off",
                activeBands = flat,
                defaultEqPreset = "off",
                defaultBands = flat,
            ),
        )
        assertTrue(
            hasEqOverride(
                hasExplicitEqOverride = true,
                currentEqPreset = "off",
                activeBands = flat,
                defaultEqPreset = "off",
                defaultBands = flat,
            ),
        )
        assertTrue(
            hasEqOverride(
                hasExplicitEqOverride = false,
                currentEqPreset = "vocal_clarity",
                activeBands = flat,
                defaultEqPreset = "off",
                defaultBands = flat,
            ),
        )
        assertTrue(
            hasEqOverride(
                hasExplicitEqOverride = false,
                currentEqPreset = "custom",
                activeBands = listOf(0f, 0.5f, 0f, 0f, 0f),
                defaultEqPreset = "custom",
                defaultBands = flat,
            ),
        )
    }
}

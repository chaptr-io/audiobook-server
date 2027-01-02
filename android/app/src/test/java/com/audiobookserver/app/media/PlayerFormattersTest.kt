package com.audiobookserver.app.media

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class PlayerFormattersTest {

    @Test
    fun parseEqBands_validAndClamped() {
        assertEquals(
            listOf(-12f, -3.5f, 0f, 4.25f, 12f),
            parseEqBands("[-20, -3.5, 0, 4.25, 18.5]")
        )
    }

    @Test
    fun parseEqBands_invalidFallsBackToFlat() {
        val flat = listOf(0f, 0f, 0f, 0f, 0f)
        assertEquals(flat, parseEqBands(""))
        assertEquals(flat, parseEqBands("[1, 2, 3]"))
        assertEquals(flat, parseEqBands("not-json"))
    }

    @Test
    fun formatOfflineClock_formatsMinutesAndHours() {
        assertEquals("0:00", formatOfflineClock(-5.0))
        assertEquals("0:00", formatOfflineClock(Double.NaN))
        assertEquals("0:00", formatOfflineClock(Double.POSITIVE_INFINITY))
        assertEquals("0:09", formatOfflineClock(9.8))
        assertEquals("12:34", formatOfflineClock(754.0))
        assertEquals("1:02:03", formatOfflineClock(3723.0))
    }

    @Test
    fun formatCompactDuration_formatsHoursMinutesAndSeconds() {
        assertEquals("0m", formatCompactDuration(-10.0))
        assertEquals("0m", formatCompactDuration(0.0))
        assertEquals("0m", formatCompactDuration(Double.NaN))
        assertEquals("45s", formatCompactDuration(45.9))
        assertEquals("42m", formatCompactDuration(42 * 60.0 + 15.0))
        assertEquals("2h", formatCompactDuration(2 * 3600.0))
        assertEquals("12h 10m", formatCompactDuration(12 * 3600.0 + 10 * 60.0 + 11.0))
    }

    @Test
    fun formatPlaybackRate_respectsDecimalPrecisionAndTrimsTrailingZeros() {
        assertEquals("1x", formatPlaybackRate(1.0f))
        assertEquals("1.025x", formatPlaybackRate(1.025f))
        assertEquals("1.075x", formatPlaybackRate(1.075f))
        assertEquals("1.25x", formatPlaybackRate(1.25f))
        assertEquals("1.5x", formatPlaybackRate(1.50f))
        assertEquals("10x", formatPlaybackRate(10.0f, decimals = 0))
        assertEquals("1.03x", formatPlaybackRate(1.025f, decimals = 2))
        assertEquals("1.5x", formatPlaybackRate(1.50f, decimals = 2))
        assertEquals("2x", formatPlaybackRate(2.0f, decimals = 2))
    }

    @Test
    fun formatFileSizeLabel_formatsNullableBytesAcrossUnits() {
        assertNull(formatFileSizeLabel(null))
        assertNull(formatFileSizeLabel(0L))
        assertNull(formatFileSizeLabel(-5L))
        assertEquals("512 B", formatFileSizeLabel(512L))
        assertEquals("1.5 KB", formatFileSizeLabel(1536L))
        assertEquals("100 KB", formatFileSizeLabel(102400L))
        assertEquals("5.0 MB", formatFileSizeLabel(5L * 1024L * 1024L))
        assertEquals("150 MB", formatFileSizeLabel(150L * 1024L * 1024L))
        assertEquals("1.5 GB", formatFileSizeLabel((1.5 * 1024 * 1024 * 1024).toLong()))
    }

    @Test
    fun formatStorageMb_formatsOfflineStorageSummary() {
        assertEquals("0 MB", formatStorageMb(0L))
        assertEquals("0 MB", formatStorageMb(-10L))
        assertEquals("< 1 MB", formatStorageMb(512L * 1024L))
        assertEquals("5 MB", formatStorageMb(5L * 1024L * 1024L))
        assertEquals("150 MB", formatStorageMb(150L * 1024L * 1024L))
        assertEquals("1.5 GB", formatStorageMb((1.5 * 1024 * 1024 * 1024).toLong()))
    }

    @Test
    fun formatSleepDurationShort_formatsSecondsMinutesAndZeroLabel() {
        assertEquals("Anytime", formatSleepDurationShort(0, zeroLabel = "Anytime"))
        assertEquals("0s", formatSleepDurationShort(0))
        assertEquals("45s", formatSleepDurationShort(45))
        assertEquals("5m", formatSleepDurationShort(300))
        assertEquals("1m 30s", formatSleepDurationShort(90))
    }

    @Test
    fun parseSleepDurationMinutesSeconds_validatesBoundsAndZero() {
        assertEquals(90 to null, parseSleepDurationMinutesSeconds("1", "30", allowZero = false))
        assertEquals(0 to null, parseSleepDurationMinutesSeconds("0", "", allowZero = true))

        val (zeroRejected, zeroErr) = parseSleepDurationMinutesSeconds("0", "0", allowZero = false)
        assertNull(zeroRejected)
        assertNotNull(zeroErr)

        val (tooShort, shortErr) = parseSleepDurationMinutesSeconds("", "4", allowZero = false)
        assertNull(tooShort)
        assertNotNull(shortErr)

        val (tooLong, longErr) = parseSleepDurationMinutesSeconds("61", "0", allowZero = false)
        assertNull(tooLong)
        assertNotNull(longErr)
    }

    @Test
    fun isEqEffectActive_handlesOffCustomAndNamedPresets() {
        assertEquals(false, isEqEffectActive("off", listOf(3f, 0f, 0f, 0f, 0f)))
        assertEquals(false, isEqEffectActive("custom", listOf(0f, 0f, 0f, 0f, 0f)))
        assertEquals(true, isEqEffectActive("custom", listOf(0f, 2f, 0f, 0f, 0f)))
        assertEquals(true, isEqEffectActive("vocal_clarity", listOf(0f, 0f, 0f, 0f, 0f)))
    }

    @Test
    fun isSoundEffectActive_matchesWebAcrossBoostNormalizeDrcAndEq() {
        val flat = listOf(0f, 0f, 0f, 0f, 0f)
        assertEquals(false, isSoundEffectActive(0, false, -20.0, false, "off", flat))
        assertEquals(true, isSoundEffectActive(3, false, null, false, "off", flat))
        assertEquals(true, isSoundEffectActive(0, true, -20.0, false, "off", flat))
        assertEquals(false, isSoundEffectActive(0, true, -16.0, false, "off", flat))
        assertEquals(true, isSoundEffectActive(0, false, null, true, "off", flat))
        assertEquals(false, isSoundEffectActive(0, false, null, false, "custom", flat))
        assertEquals(true, isSoundEffectActive(0, false, null, false, "custom", listOf(0f, 1.5f, 0f, 0f, 0f)))
    }
}

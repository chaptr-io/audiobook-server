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
        assertEquals("0:09", formatOfflineClock(9.8))
        assertEquals("12:34", formatOfflineClock(754.0))
        assertEquals("1:02:03", formatOfflineClock(3723.0))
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
}

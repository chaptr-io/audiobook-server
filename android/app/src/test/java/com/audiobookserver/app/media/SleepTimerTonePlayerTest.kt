package com.audiobookserver.app.media

import android.media.AudioTrack
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

class SleepTimerTonePlayerTest {

    @Test
    fun `chime PCM has expected length and clean zero endpoints`() {
        val samples = SleepTimerTonePlayer.buildGentleChimePcm()
        val expectedLength = (44_100 * 110) / 1000 + (44_100 * 0.02).toInt() + (44_100 * 150) / 1000
        assertEquals(12_348, expectedLength)
        assertEquals(expectedLength, samples.size)
        assertEquals(0.toShort(), samples.first())
        assertEquals(0.toShort(), samples.last())
    }

    @Test
    fun `chime PCM hits target amplitudes without clipping`() {
        val samples = SleepTimerTonePlayer.buildGentleChimePcm()
        val note1Count = (44_100 * 110) / 1000
        val note1Peak = (0 until note1Count).maxOf { abs(samples[it].toInt()) }
        val overallPeak = samples.maxOf { abs(it.toInt()) }

        assertTrue(
            "Expected note 1 peak near 0.80 full scale, got $note1Peak",
            note1Peak in (0.78 * Short.MAX_VALUE).toInt()..(0.82 * Short.MAX_VALUE).toInt(),
        )
        assertTrue(
            "Expected overall peak near 0.88 full scale, got $overallPeak",
            overallPeak in (0.86 * Short.MAX_VALUE).toInt()..(0.90 * Short.MAX_VALUE).toInt(),
        )
        assertTrue("Expected no clipping below Short.MAX_VALUE, got $overallPeak", overallPeak < Short.MAX_VALUE)
    }

    @Test
    fun `all presets and events synthesize non-empty bounded PCM and obey loudness scaling`() {
        for (event in ToneEvent.entries) {
            for (preset in TonePreset.entries) {
                val silent = SleepTimerTonePlayer.buildTonePcm(event, preset, loudnessPercent = 0)
                assertEquals(0, silent.size)

                val soft = SleepTimerTonePlayer.buildTonePcm(event, preset, loudnessPercent = 25)
                val loud = SleepTimerTonePlayer.buildTonePcm(event, preset, loudnessPercent = 90)
                assertTrue("Expected samples for $event/$preset", soft.isNotEmpty())
                assertEquals(soft.size, loud.size)

                val softPeak = soft.maxOf { abs(it.toInt()) }
                val loudPeak = loud.maxOf { abs(it.toInt()) }
                assertTrue("Expected softPeak > 0 for $event/$preset", softPeak > 0)
                assertTrue("Expected loudPeak > softPeak for $event/$preset", loudPeak > softPeak)
                assertTrue("Expected no clipping for $event/$preset", loudPeak < Short.MAX_VALUE)
            }
        }
    }

    @Test
    fun `samplesToDurationMs accounts for sample rate plus safety tail`() {
        val samples = SleepTimerTonePlayer.buildTonePcm(
            event = ToneEvent.SLEEP_TIMER_WARNING,
            preset = TonePreset.SOFT_CHIME,
            loudnessPercent = 80,
        )
        val durationMs = SleepTimerTonePlayer.samplesToDurationMs(samples.size)
        assertTrue("Expected positive duration > 200ms, got $durationMs", durationMs > 200L)
        assertEquals((samples.size * 1000L) / 44_100L + 60L, durationMs)
    }

    @Test
    fun `isReadyForStaticWrite allows STATE_NO_STATIC_DATA and STATE_INITIALIZED but rejects STATE_UNINITIALIZED`() {
        assertTrue(SleepTimerTonePlayer.isReadyForStaticWrite(AudioTrack.STATE_NO_STATIC_DATA))
        assertTrue(SleepTimerTonePlayer.isReadyForStaticWrite(AudioTrack.STATE_INITIALIZED))
        assertFalse(SleepTimerTonePlayer.isReadyForStaticWrite(AudioTrack.STATE_UNINITIALIZED))
    }

    @Test
    fun `headset rewind single-tone presets parse cleanly and synthesize bounded PCM`() {
        assertEquals(ToneEvent.HEADSET_REWIND, ToneEvent.fromKey("headset_rewind"))
        assertEquals(SingleTonePreset.SOFT_PING, SingleTonePreset.fromKey("unknown_preset"))
        assertEquals(8, SingleTonePreset.entries.size)

        for (preset in SingleTonePreset.entries) {
            assertEquals(preset, SingleTonePreset.fromKey(preset.key))
            val silent = SleepTimerTonePlayer.buildSingleTonePcm(preset, loudnessPercent = 0)
            assertEquals(0, silent.size)

            val soft = SleepTimerTonePlayer.buildSingleTonePcm(preset, loudnessPercent = 25)
            val loud = SleepTimerTonePlayer.buildSingleTonePcm(preset, loudnessPercent = 90)
            assertTrue("Expected samples for $preset", soft.isNotEmpty())
            assertEquals(soft.size, loud.size)
            assertEquals(0.toShort(), loud.first())
            assertEquals(0.toShort(), loud.last())

            val softPeak = soft.maxOf { abs(it.toInt()) }
            val loudPeak = loud.maxOf { abs(it.toInt()) }
            assertTrue("Expected softPeak > 0 for $preset", softPeak > 0)
            assertTrue("Expected loudPeak > softPeak for $preset", loudPeak > softPeak)
            assertTrue("Expected no clipping for $preset", loudPeak < Short.MAX_VALUE)
        }
    }
}

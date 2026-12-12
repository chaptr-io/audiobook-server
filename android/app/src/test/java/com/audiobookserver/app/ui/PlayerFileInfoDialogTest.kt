package com.audiobookserver.app.ui

import com.audiobookserver.app.media.LocalAudioInspector
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PlayerFileInfoDialogTest {
    @Test
    fun formatBitrateLabel_handlesBpsAndKbps() {
        assertEquals("128 kbps", formatBitrateLabel(128000))
        assertEquals("64 kbps", formatBitrateLabel(64000))
        assertEquals("128 kbps", formatBitrateLabel(128))
        assertNull(formatBitrateLabel(0))
        assertNull(formatBitrateLabel(null))
    }

    @Test
    fun formatSampleRateLabel_formatsKhz() {
        assertEquals("44.1 kHz", formatSampleRateLabel(44100))
        assertEquals("48 kHz", formatSampleRateLabel(48000))
        assertNull(formatSampleRateLabel(null))
    }

    @Test
    fun formatChannelsLabel_handlesCountsAndMonoFallback() {
        assertEquals("Mono (1 ch)", formatChannelsLabel(1))
        assertEquals("Stereo (2 ch)", formatChannelsLabel(2))
        assertEquals("6 channels", formatChannelsLabel(6))
        assertEquals("Mono (1 ch)", formatChannelsLabel(null, monoFallback = true))
        assertEquals("Stereo (2 ch)", formatChannelsLabel(null, monoFallback = false))
        assertNull(formatChannelsLabel(null, monoFallback = null))
    }

    @Test
    fun codecLabelFromMime_mapsCommonAudioMimes() {
        assertEquals("AAC", LocalAudioInspector.codecLabelFromMime("audio/mp4a-latm"))
        assertEquals("MP3", LocalAudioInspector.codecLabelFromMime("audio/mpeg"))
        assertEquals("OPUS", LocalAudioInspector.codecLabelFromMime("audio/opus"))
        assertNull(LocalAudioInspector.codecLabelFromMime(null))
    }
}

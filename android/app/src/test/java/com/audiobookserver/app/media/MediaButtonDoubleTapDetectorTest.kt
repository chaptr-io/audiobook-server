package com.audiobookserver.app.media

import org.junit.Assert.assertEquals
import org.junit.Test

class MediaButtonDoubleTapDetectorTest {

    @Test
    fun `single tap while playing toggles play pause`() {
        val detector = MediaButtonDoubleTapDetector(windowMs = 500L)
        assertEquals(
            MediaButtonAction.TOGGLE_PLAY_PAUSE,
            detector.onPlayPauseTap(nowMs = 1_000L, wasPlaying = true),
        )
    }

    @Test
    fun `double tap within window while playing triggers resume and rewind`() {
        val detector = MediaButtonDoubleTapDetector(windowMs = 500L)
        assertEquals(
            MediaButtonAction.TOGGLE_PLAY_PAUSE,
            detector.onPlayPauseTap(nowMs = 1_000L, wasPlaying = true),
        )
        assertEquals(
            MediaButtonAction.RESUME_AND_REWIND,
            detector.onPlayPauseTap(nowMs = 1_350L, wasPlaying = false),
        )
        // Third tap starts a fresh sequence
        assertEquals(
            MediaButtonAction.TOGGLE_PLAY_PAUSE,
            detector.onPlayPauseTap(nowMs = 1_500L, wasPlaying = true),
        )
    }

    @Test
    fun `two taps outside window both toggle play pause`() {
        val detector = MediaButtonDoubleTapDetector(windowMs = 500L)
        assertEquals(
            MediaButtonAction.TOGGLE_PLAY_PAUSE,
            detector.onPlayPauseTap(nowMs = 1_000L, wasPlaying = true),
        )
        assertEquals(
            MediaButtonAction.TOGGLE_PLAY_PAUSE,
            detector.onPlayPauseTap(nowMs = 1_600L, wasPlaying = false),
        )
    }

    @Test
    fun `rapid taps starting from paused do not rewind`() {
        val detector = MediaButtonDoubleTapDetector(windowMs = 500L)
        assertEquals(
            MediaButtonAction.TOGGLE_PLAY_PAUSE,
            detector.onPlayPauseTap(nowMs = 1_000L, wasPlaying = false),
        )
        assertEquals(
            MediaButtonAction.TOGGLE_PLAY_PAUSE,
            detector.onPlayPauseTap(nowMs = 1_250L, wasPlaying = true),
        )
    }
}

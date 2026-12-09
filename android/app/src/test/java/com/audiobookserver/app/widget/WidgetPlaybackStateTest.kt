package com.audiobookserver.app.widget

import androidx.media3.common.Player
import com.audiobookserver.app.media.computeEffectiveIsBuffering
import com.audiobookserver.app.media.computeEffectiveIsPlaying
import com.audiobookserver.app.media.computeWidgetIsPlaying
import com.audiobookserver.app.media.shouldPauseOnTogglePlay
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WidgetPlaybackStateTest {

    @Test
    fun `returns false when there is no active book`() {
        assertFalse(
            computeWidgetIsPlaying(
                hasActiveBook = false,
                isPlaying = true,
                playWhenReady = true,
                playbackState = Player.STATE_READY,
            )
        )
        assertFalse(
            computeWidgetIsPlaying(
                hasActiveBook = false,
                isPlaying = false,
                playWhenReady = true,
                playbackState = Player.STATE_BUFFERING,
            )
        )
    }

    @Test
    fun `returns true when player is actively playing`() {
        assertTrue(
            computeWidgetIsPlaying(
                hasActiveBook = true,
                isPlaying = true,
                playWhenReady = true,
                playbackState = Player.STATE_READY,
            )
        )
    }

    @Test
    fun `returns true while buffering with playWhenReady true`() {
        assertTrue(
            computeWidgetIsPlaying(
                hasActiveBook = true,
                isPlaying = false,
                playWhenReady = true,
                playbackState = Player.STATE_BUFFERING,
            )
        )
    }

    @Test
    fun `returns false while buffering with playWhenReady false`() {
        assertFalse(
            computeWidgetIsPlaying(
                hasActiveBook = true,
                isPlaying = false,
                playWhenReady = false,
                playbackState = Player.STATE_BUFFERING,
            )
        )
    }

    @Test
    fun `returns false when paused, idle after error, or ended`() {
        assertFalse(
            computeWidgetIsPlaying(
                hasActiveBook = true,
                isPlaying = false,
                playWhenReady = false,
                playbackState = Player.STATE_READY,
            )
        )
        assertFalse(
            computeWidgetIsPlaying(
                hasActiveBook = true,
                isPlaying = false,
                playWhenReady = true,
                playbackState = Player.STATE_IDLE,
            )
        )
        assertFalse(
            computeWidgetIsPlaying(
                hasActiveBook = true,
                isPlaying = false,
                playWhenReady = true,
                playbackState = Player.STATE_ENDED,
            )
        )
    }

    @Test
    fun `computeEffectiveIsPlaying preserves playing state while buffering after seek or rewind`() {
        assertTrue(
            computeEffectiveIsPlaying(
                hasActiveBook = true,
                isPlaying = false,
                playWhenReady = true,
                playbackState = Player.STATE_BUFFERING,
            )
        )
        assertTrue(
            computeEffectiveIsPlaying(
                hasActiveBook = true,
                isPlaying = true,
                playWhenReady = true,
                playbackState = Player.STATE_READY,
            )
        )
    }

    @Test
    fun `computeEffectiveIsPlaying returns false when paused during buffering or inactive`() {
        assertFalse(
            computeEffectiveIsPlaying(
                hasActiveBook = true,
                isPlaying = false,
                playWhenReady = false,
                playbackState = Player.STATE_BUFFERING,
            )
        )
        assertFalse(
            computeEffectiveIsPlaying(
                hasActiveBook = true,
                isPlaying = false,
                playWhenReady = false,
                playbackState = Player.STATE_READY,
            )
        )
        assertFalse(
            computeEffectiveIsPlaying(
                hasActiveBook = true,
                isPlaying = false,
                playWhenReady = true,
                playbackState = Player.STATE_IDLE,
            )
        )
        assertFalse(
            computeEffectiveIsPlaying(
                hasActiveBook = true,
                isPlaying = false,
                playWhenReady = true,
                playbackState = Player.STATE_ENDED,
            )
        )
        assertFalse(
            computeEffectiveIsPlaying(
                hasActiveBook = false,
                isPlaying = true,
                playWhenReady = true,
                playbackState = Player.STATE_READY,
            )
        )
    }

    @Test
    fun `shouldPauseOnTogglePlay resumes when idle or ended even if playWhenReady is stale true`() {
        assertFalse(
            shouldPauseOnTogglePlay(
                hasActiveBook = true,
                isResuming = false,
                isPlaying = false,
                playWhenReady = true,
                playbackState = Player.STATE_IDLE,
            )
        )
        assertFalse(
            shouldPauseOnTogglePlay(
                hasActiveBook = true,
                isResuming = false,
                isPlaying = false,
                playWhenReady = true,
                playbackState = Player.STATE_ENDED,
            )
        )
        assertTrue(
            shouldPauseOnTogglePlay(
                hasActiveBook = true,
                isResuming = true,
                isPlaying = false,
                playWhenReady = false,
                playbackState = Player.STATE_IDLE,
            )
        )
        assertTrue(
            shouldPauseOnTogglePlay(
                hasActiveBook = true,
                isResuming = false,
                isPlaying = false,
                playWhenReady = true,
                playbackState = Player.STATE_BUFFERING,
            )
        )
    }

    @Test
    fun `computeEffectiveIsBuffering is false when paused even during transient prepare or seek buffering`() {
        assertFalse(
            computeEffectiveIsBuffering(
                hasActiveBook = true,
                isResuming = false,
                playWhenReady = false,
                playbackState = Player.STATE_BUFFERING,
            )
        )
        assertFalse(
            computeEffectiveIsBuffering(
                hasActiveBook = false,
                isResuming = true,
                playWhenReady = true,
                playbackState = Player.STATE_BUFFERING,
            )
        )
        assertTrue(
            computeEffectiveIsBuffering(
                hasActiveBook = true,
                isResuming = true,
                playWhenReady = false,
                playbackState = Player.STATE_IDLE,
            )
        )
        assertTrue(
            computeEffectiveIsBuffering(
                hasActiveBook = true,
                isResuming = false,
                playWhenReady = true,
                playbackState = Player.STATE_BUFFERING,
            )
        )
    }
}

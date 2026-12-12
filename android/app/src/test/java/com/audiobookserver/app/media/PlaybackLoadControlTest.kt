package com.audiobookserver.app.media

import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.analytics.PlayerId
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

@UnstableApi
class PlaybackLoadControlTest {

    @Test
    fun `buildPlaybackLoadControl retains a 2-minute back-buffer from keyframe for instant streaming rewinds`() {
        val loadControl = AudiobookMediaService.buildPlaybackLoadControl()

        assertEquals(
            AudiobookMediaService.BACK_BUFFER_DURATION_MS * 1_000L,
            loadControl.getBackBufferDurationUs(PlayerId.UNSET),
        )
        assertTrue(loadControl.retainBackBufferFromKeyframe(PlayerId.UNSET))
    }
}

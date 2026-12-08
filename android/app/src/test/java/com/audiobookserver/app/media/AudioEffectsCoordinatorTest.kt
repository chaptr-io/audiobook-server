package com.audiobookserver.app.media

import androidx.media3.common.C
import io.mockk.every
import io.mockk.just
import io.mockk.mockk
import io.mockk.runs
import io.mockk.verify
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AudioEffectsCoordinatorTest {

    @Test
    fun `clampVolumeBoostDb bounds values to 0 to 12`() {
        val coordinator = AudioEffectsCoordinator(
            speechAudioProcessor = mockk(relaxed = true),
            audioEqualizerController = mockk(relaxed = true),
        )
        assertEquals(0, coordinator.clampVolumeBoostDb(-5))
        assertEquals(6, coordinator.clampVolumeBoostDb(6))
        assertEquals(12, coordinator.clampVolumeBoostDb(20))
    }

    @Test
    fun `applyLeveling clamps boost and filters non-finite LUFS`() {
        val processor = mockk<SpeechAudioProcessor>(relaxed = true)
        val coordinator = AudioEffectsCoordinator(
            speechAudioProcessor = processor,
            audioEqualizerController = mockk(relaxed = true),
        )
        coordinator.activeBookLoudnessLufs = Double.NaN

        val applied = coordinator.applyLeveling(
            manualBoostDb = 18,
            autoNormalizeEnabled = true,
            drcEnabled = true,
        )

        assertEquals(12, applied)
        verify {
            processor.configureLeveling(
                manualBoostDb = 12,
                autoNormalizeEnabled = true,
                bookLoudnessLufs = null,
                drcEnabled = true,
            )
        }
    }

    @Test
    fun `releaseAll releases equalizer and resets loudness enhancer state`() {
        val eq = mockk<AudioEqualizerController>(relaxed = true)
        every { eq.release() } just runs
        val coordinator = AudioEffectsCoordinator(
            speechAudioProcessor = mockk(relaxed = true),
            audioEqualizerController = eq,
        )
        coordinator.loudnessEnhancerSessionId = 42

        coordinator.releaseAll()

        assertNull(coordinator.loudnessEnhancer)
        assertEquals(C.AUDIO_SESSION_ID_UNSET, coordinator.loudnessEnhancerSessionId)
        verify { eq.release() }
    }
}

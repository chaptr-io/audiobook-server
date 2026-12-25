package com.audiobookserver.app.media

import androidx.media3.common.util.UnstableApi
import io.mockk.mockk
import io.mockk.verify
import org.junit.Assert.assertEquals
import org.junit.Test

@UnstableApi
class AudioEffectsCoordinatorTest {

    @Test
    fun `clampVolumeBoostDb bounds values to 0 to 12`() {
        val coordinator = AudioEffectsCoordinator(
            speechAudioProcessor = mockk(relaxed = true),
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
    fun `applyEq forwards preset and bands to SpeechAudioProcessor`() {
        val processor = mockk<SpeechAudioProcessor>(relaxed = true)
        val coordinator = AudioEffectsCoordinator(
            speechAudioProcessor = processor,
        )
        val bands = listOf(-2f, 0f, 2f, 1f, -1f)

        coordinator.applyEq("vocal_clarity", bands)

        verify {
            processor.configureEq("vocal_clarity", bands)
        }
    }
}

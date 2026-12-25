package com.audiobookserver.app.media

import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi

/**
 * Coordinates software PCM audio post-processing effects (volume boost, auto-normalization,
 * DRC, and pre-limiter 5-band biquad EQ) inside [SpeechAudioProcessor] for [AudiobookMediaService].
 */
@OptIn(UnstableApi::class)
internal class AudioEffectsCoordinator(
    val speechAudioProcessor: SpeechAudioProcessor = SpeechAudioProcessor(),
) {
    var activeBookLoudnessLufs: Double? = null

    fun clampVolumeBoostDb(db: Int): Int = db.coerceIn(0, 12)

    fun applyLeveling(
        manualBoostDb: Int,
        autoNormalizeEnabled: Boolean,
        drcEnabled: Boolean,
        bookLoudnessLufs: Double? = activeBookLoudnessLufs,
    ): Int {
        val clamped = clampVolumeBoostDb(manualBoostDb)
        speechAudioProcessor.configureLeveling(
            manualBoostDb = clamped,
            autoNormalizeEnabled = autoNormalizeEnabled,
            bookLoudnessLufs = bookLoudnessLufs?.takeIf { it.isFinite() },
            drcEnabled = drcEnabled,
        )
        return clamped
    }

    fun applyEq(preset: String, bandsDb: List<Float>) {
        speechAudioProcessor.configureEq(preset, bandsDb)
    }
}

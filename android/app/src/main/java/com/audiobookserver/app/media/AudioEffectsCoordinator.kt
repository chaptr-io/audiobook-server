package com.audiobookserver.app.media

import android.media.audiofx.LoudnessEnhancer
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi

/**
 * Coordinates audio post-processing effects (volume boost, auto-normalization, DRC, EQ,
 * and legacy LoudnessEnhancer cleanup) for [AudiobookMediaService].
 */
@OptIn(UnstableApi::class)
internal class AudioEffectsCoordinator(
    val speechAudioProcessor: SpeechAudioProcessor = SpeechAudioProcessor(),
    val audioEqualizerController: AudioEqualizerController = AudioEqualizerController(),
) {
    var loudnessEnhancer: LoudnessEnhancer? = null
    var loudnessEnhancerSessionId: Int = C.AUDIO_SESSION_ID_UNSET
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

    fun releaseLoudnessEnhancer() {
        runCatching { loudnessEnhancer?.release() }
        loudnessEnhancer = null
        loudnessEnhancerSessionId = C.AUDIO_SESSION_ID_UNSET
    }

    fun releaseAll() {
        releaseLoudnessEnhancer()
        runCatching { audioEqualizerController.release() }
    }
}

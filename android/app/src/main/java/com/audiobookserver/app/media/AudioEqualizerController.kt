package com.audiobookserver.app.media

import android.media.audiofx.Equalizer
import androidx.media3.common.C
import kotlin.math.abs
import kotlin.math.ln

internal class AudioEqualizerController {
    private var audioEqualizer: Equalizer? = null
    private var audioEqualizerSessionId: Int = C.AUDIO_SESSION_ID_UNSET

    fun apply(sessionId: Int, preset: String, bandsDb: List<Float>) {
        val active = preset != "off" && bandsDb.any { abs(it) > 0.01f }
        if (sessionId == C.AUDIO_SESSION_ID_UNSET || sessionId == 0) {
            if (!active) release()
            return
        }
        if (!active) {
            runCatching {
                audioEqualizer?.enabled = false
            }
            return
        }
        runCatching {
            if (audioEqualizer == null || audioEqualizerSessionId != sessionId) {
                release()
                audioEqualizer = Equalizer(0, sessionId)
                audioEqualizerSessionId = sessionId
            }
            val eq = audioEqualizer ?: return
            val range = eq.bandLevelRange
            val minMb = range[0].toInt()
            val maxMb = range[1].toInt()
            val numBands = eq.numberOfBands.toInt()
            for (b in 0 until numBands) {
                val centerHz = eq.getCenterFreq(b.toShort()) / 1000f
                var nearestIdx = 0
                var bestDist = Float.MAX_VALUE
                for (i in TARGET_FREQS_HZ.indices) {
                    val dist = abs(ln(centerHz.coerceAtLeast(20f)) - ln(TARGET_FREQS_HZ[i]))
                    if (dist < bestDist) {
                        bestDist = dist
                        nearestIdx = i
                    }
                }
                val levelMb = (bandsDb[nearestIdx] * 100f).toInt().coerceIn(minMb, maxMb)
                eq.setBandLevel(b.toShort(), levelMb.toShort())
            }
            eq.enabled = true
        }.onFailure {
            release()
        }
    }

    fun release() {
        runCatching { audioEqualizer?.release() }
        audioEqualizer = null
        audioEqualizerSessionId = C.AUDIO_SESSION_ID_UNSET
    }

    companion object {
        private val TARGET_FREQS_HZ = floatArrayOf(60f, 230f, 910f, 3600f, 14000f)
    }
}

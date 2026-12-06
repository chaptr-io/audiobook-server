package com.audiobookserver.app.media

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.pow
import kotlin.math.sin

enum class ToneEvent(val key: String) {
    SLEEP_TIMER_RESET("sleep_timer_reset"),
    SLEEP_TIMER_WARNING("sleep_timer_warning"),
    HEADSET_REWIND("headset_rewind");

    companion object {
        fun fromKey(raw: String?): ToneEvent = when (raw) {
            "sleep_timer_warning" -> SLEEP_TIMER_WARNING
            "headset_rewind" -> HEADSET_REWIND
            else -> SLEEP_TIMER_RESET
        }
    }
}

enum class SingleTonePreset(val key: String) {
    SOFT_PING("soft_ping"),
    WARM_BELL("warm_bell"),
    WOOD_TAP("wood_tap"),
    CRISP_BLIP("crisp_blip"),
    GENTLE_PULSE("gentle_pulse"),
    CRYSTAL_TICK("crystal_tick"),
    MUSIC_BOX("music_box"),
    DEEP_BOWL("deep_bowl");

    companion object {
        fun fromKey(raw: String?): SingleTonePreset = when (raw) {
            "warm_bell" -> WARM_BELL
            "wood_tap" -> WOOD_TAP
            "crisp_blip" -> CRISP_BLIP
            "gentle_pulse" -> GENTLE_PULSE
            "crystal_tick" -> CRYSTAL_TICK
            "music_box" -> MUSIC_BOX
            "deep_bowl" -> DEEP_BOWL
            else -> SOFT_PING
        }
    }
}

enum class TonePreset(val key: String) {
    SOFT_CHIME("soft_chime"),
    WARM_BELL("warm_bell"),
    GENTLE_PULSE("gentle_pulse"),
    CRYSTAL_HARP("crystal_harp"),
    WOOD_MARIMBA("wood_marimba"),
    MUSIC_BOX("music_box"),
    DEEP_GONG("deep_gong"),
    SOFT_TRIPLE("soft_triple");

    companion object {
        fun fromKey(raw: String?): TonePreset = when (raw) {
            "warm_bell" -> WARM_BELL
            "gentle_pulse" -> GENTLE_PULSE
            "crystal_harp" -> CRYSTAL_HARP
            "wood_marimba" -> WOOD_MARIMBA
            "music_box" -> MUSIC_BOX
            "deep_gong" -> DEEP_GONG
            "soft_triple" -> SOFT_TRIPLE
            else -> SOFT_CHIME
        }
    }
}

/**
 * Plays synthesized sleep-timer confirmation and warning tones via AudioTrack.
 */
class SleepTimerTonePlayer {

    fun play(
        scope: CoroutineScope,
        event: ToneEvent = ToneEvent.SLEEP_TIMER_RESET,
        preset: TonePreset = TonePreset.SOFT_CHIME,
        loudnessPercent: Int = 80,
        onBeforePlay: (suspend () -> Unit)? = null,
        onAfterPlay: (suspend () -> Unit)? = null,
    ) {
        playWithKey(
            scope = scope,
            event = event,
            presetKey = preset.key,
            loudnessPercent = loudnessPercent,
            onBeforePlay = onBeforePlay,
            onAfterPlay = onAfterPlay,
        )
    }

    fun playSingleTone(
        scope: CoroutineScope,
        preset: SingleTonePreset = SingleTonePreset.SOFT_PING,
        loudnessPercent: Int = 80,
        onBeforePlay: (suspend () -> Unit)? = null,
        onAfterPlay: (suspend () -> Unit)? = null,
    ) {
        playWithKey(
            scope = scope,
            event = ToneEvent.HEADSET_REWIND,
            presetKey = preset.key,
            loudnessPercent = loudnessPercent,
            onBeforePlay = onBeforePlay,
            onAfterPlay = onAfterPlay,
        )
    }

    fun playWithKey(
        scope: CoroutineScope,
        event: ToneEvent,
        presetKey: String?,
        loudnessPercent: Int = 80,
        onBeforePlay: (suspend () -> Unit)? = null,
        onAfterPlay: (suspend () -> Unit)? = null,
    ) {
        val clampedLoudness = loudnessPercent.coerceIn(0, 100)
        if (clampedLoudness <= 0) return

        scope.launch(Dispatchers.Default) {
            val samples = runCatching {
                if (event == ToneEvent.HEADSET_REWIND) {
                    buildSingleTonePcm(SingleTonePreset.fromKey(presetKey), clampedLoudness)
                } else {
                    buildTonePcm(event, TonePreset.fromKey(presetKey), clampedLoudness)
                }
            }
                .onFailure { Log.w(TAG, "Failed to synthesize tone", it) }
                .getOrNull()
            if (samples == null || samples.isEmpty()) return@launch

            var didInvokeBefore = false
            try {
                onBeforePlay?.invoke()
                didInvokeBefore = true

                val track = AudioTrack.Builder()
                    .setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .build()
                    )
                    .setAudioFormat(
                        AudioFormat.Builder()
                            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                            .setSampleRate(SAMPLE_RATE)
                            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                            .build()
                    )
                    .setTransferMode(AudioTrack.MODE_STATIC)
                    .setBufferSizeInBytes(samples.size * 2)
                    .build()

                try {
                    if (!isReadyForStaticWrite(track.state)) {
                        Log.w(TAG, "AudioTrack failed to initialize (state=${track.state}) for $event/$presetKey")
                        return@launch
                    }
                    val written = track.write(samples, 0, samples.size)
                    if (written < 0) {
                        Log.w(TAG, "AudioTrack.write failed ($written) for $event/$presetKey")
                        return@launch
                    }
                    if (track.state != AudioTrack.STATE_INITIALIZED) {
                        Log.w(TAG, "AudioTrack not initialized after write (state=${track.state}) for $event/$presetKey")
                        return@launch
                    }
                    track.play()
                    val durationMs = samplesToDurationMs(samples.size)
                    delay(durationMs)
                    track.stop()
                } finally {
                    track.release()
                }
            } catch (err: Throwable) {
                if (err is kotlinx.coroutines.CancellationException) throw err
                Log.w(TAG, "Failed to play tone ($event/$presetKey)", err)
            } finally {
                if (didInvokeBefore && onAfterPlay != null) {
                    withContext(NonCancellable) {
                        runCatching { onAfterPlay.invoke() }
                            .onFailure { Log.w(TAG, "Failed in tone onAfterPlay hook", it) }
                    }
                }
            }
        }
    }

    companion object {
        private const val TAG = "SleepTimerTonePlayer"
        private const val SAMPLE_RATE = 44_100

        internal fun samplesToDurationMs(sampleCount: Int): Long =
            (sampleCount * 1000L) / SAMPLE_RATE + 60L

        internal fun isReadyForStaticWrite(state: Int): Boolean =
            state != AudioTrack.STATE_UNINITIALIZED

        private data class NoteSpec(
            val freqHz: Double,
            val durationMs: Int,
            val gapAfterSec: Double,
            val relGain: Double,
            val harmonic2Gain: Double = 0.0,
            val bellDecay: Boolean = false,
        )

        internal fun loudnessPercentToGain(loudnessPercent: Int): Double {
            val clamped = loudnessPercent.coerceIn(0, 100)
            if (clamped <= 0) return 0.0
            return (clamped / 100.0).pow(1.8) * 0.9
        }

        internal fun buildGentleChimePcm(): ShortArray {
            val note1 = renderNote(
                freqHz = 523.25,
                durationMs = 110,
                amplitude = 0.80,
                harmonic2Gain = 0.0,
                bellDecay = false,
            )
            val gap = ShortArray((SAMPLE_RATE * 0.02).toInt())
            val note2 = renderNote(
                freqHz = 659.25,
                durationMs = 150,
                amplitude = 0.88,
                harmonic2Gain = 0.0,
                bellDecay = false,
            )
            return note1 + gap + note2
        }

        internal fun buildTonePcm(
            event: ToneEvent,
            preset: TonePreset,
            loudnessPercent: Int,
        ): ShortArray {
            val masterGain = loudnessPercentToGain(loudnessPercent)
            if (masterGain <= 0.0) return ShortArray(0)

            val notes = noteSpecsFor(event, preset)
            return renderNotes(notes, masterGain)
        }

        internal fun buildSingleTonePcm(
            preset: SingleTonePreset,
            loudnessPercent: Int,
        ): ShortArray {
            val masterGain = loudnessPercentToGain(loudnessPercent)
            if (masterGain <= 0.0) return ShortArray(0)

            return renderNotes(listOf(noteSpecForSingleTone(preset)), masterGain)
        }

        private fun renderNotes(notes: List<NoteSpec>, masterGain: Double): ShortArray {
            val chunks = ArrayList<ShortArray>(notes.size * 2)
            for (note in notes) {
                chunks.add(
                    renderNote(
                        freqHz = note.freqHz,
                        durationMs = note.durationMs,
                        amplitude = masterGain * note.relGain,
                        harmonic2Gain = note.harmonic2Gain,
                        bellDecay = note.bellDecay,
                    )
                )
                if (note.gapAfterSec > 0.0) {
                    chunks.add(ShortArray((SAMPLE_RATE * note.gapAfterSec).toInt()))
                }
            }
            val totalSize = chunks.sumOf { it.size }
            val out = ShortArray(totalSize)
            var offset = 0
            for (chunk in chunks) {
                chunk.copyInto(out, offset)
                offset += chunk.size
            }
            return out
        }

        private fun noteSpecForSingleTone(preset: SingleTonePreset): NoteSpec = when (preset) {
            SingleTonePreset.WARM_BELL ->
                NoteSpec(440.0, 190, 0.0, 0.86, harmonic2Gain = 0.35, bellDecay = true)
            SingleTonePreset.WOOD_TAP ->
                NoteSpec(329.63, 85, 0.0, 0.90, harmonic2Gain = 0.18, bellDecay = true)
            SingleTonePreset.CRISP_BLIP ->
                NoteSpec(783.99, 75, 0.0, 0.82)
            SingleTonePreset.GENTLE_PULSE ->
                NoteSpec(349.23, 140, 0.0, 0.84)
            SingleTonePreset.CRYSTAL_TICK ->
                NoteSpec(880.0, 150, 0.0, 0.82, harmonic2Gain = 0.25, bellDecay = true)
            SingleTonePreset.MUSIC_BOX ->
                NoteSpec(987.77, 180, 0.0, 0.78, harmonic2Gain = 0.40, bellDecay = true)
            SingleTonePreset.DEEP_BOWL ->
                NoteSpec(220.0, 260, 0.0, 0.88, harmonic2Gain = 0.45, bellDecay = true)
            SingleTonePreset.SOFT_PING ->
                NoteSpec(587.33, 120, 0.0, 0.86)
        }

        private fun noteSpecsFor(event: ToneEvent, preset: TonePreset): List<NoteSpec> {
            val isReset = event == ToneEvent.SLEEP_TIMER_RESET
            return when (preset) {
                TonePreset.WARM_BELL -> if (isReset) {
                    listOf(
                        NoteSpec(392.0, 160, 0.03, 0.80, harmonic2Gain = 0.35, bellDecay = true),
                        NoteSpec(493.88, 240, 0.0, 0.88, harmonic2Gain = 0.35, bellDecay = true),
                    )
                } else {
                    listOf(
                        NoteSpec(493.88, 160, 0.03, 0.84, harmonic2Gain = 0.35, bellDecay = true),
                        NoteSpec(392.0, 260, 0.0, 0.78, harmonic2Gain = 0.35, bellDecay = true),
                    )
                }
                TonePreset.GENTLE_PULSE -> if (isReset) {
                    listOf(
                        NoteSpec(440.0, 140, 0.03, 0.78),
                        NoteSpec(554.37, 180, 0.0, 0.85),
                    )
                } else {
                    listOf(
                        NoteSpec(293.66, 160, 0.035, 0.84),
                        NoteSpec(220.0, 220, 0.0, 0.78),
                    )
                }
                TonePreset.CRYSTAL_HARP -> if (isReset) {
                    listOf(
                        NoteSpec(523.25, 130, 0.02, 0.76, harmonic2Gain = 0.25, bellDecay = true),
                        NoteSpec(659.25, 130, 0.02, 0.82, harmonic2Gain = 0.25, bellDecay = true),
                        NoteSpec(783.99, 240, 0.0, 0.88, harmonic2Gain = 0.25, bellDecay = true),
                    )
                } else {
                    listOf(
                        NoteSpec(783.99, 130, 0.025, 0.84, harmonic2Gain = 0.25, bellDecay = true),
                        NoteSpec(659.25, 130, 0.025, 0.80, harmonic2Gain = 0.25, bellDecay = true),
                        NoteSpec(523.25, 260, 0.0, 0.76, harmonic2Gain = 0.25, bellDecay = true),
                    )
                }
                TonePreset.WOOD_MARIMBA -> if (isReset) {
                    listOf(
                        NoteSpec(293.66, 90, 0.03, 0.84, harmonic2Gain = 0.18, bellDecay = true),
                        NoteSpec(440.0, 120, 0.0, 0.90, harmonic2Gain = 0.18, bellDecay = true),
                    )
                } else {
                    listOf(
                        NoteSpec(440.0, 90, 0.035, 0.86, harmonic2Gain = 0.18, bellDecay = true),
                        NoteSpec(293.66, 140, 0.0, 0.80, harmonic2Gain = 0.18, bellDecay = true),
                    )
                }
                TonePreset.MUSIC_BOX -> if (isReset) {
                    listOf(
                        NoteSpec(659.25, 140, 0.025, 0.72, harmonic2Gain = 0.40, bellDecay = true),
                        NoteSpec(987.77, 240, 0.0, 0.78, harmonic2Gain = 0.40, bellDecay = true),
                    )
                } else {
                    listOf(
                        NoteSpec(987.77, 140, 0.03, 0.76, harmonic2Gain = 0.40, bellDecay = true),
                        NoteSpec(659.25, 260, 0.0, 0.70, harmonic2Gain = 0.40, bellDecay = true),
                    )
                }
                TonePreset.DEEP_GONG -> if (isReset) {
                    listOf(
                        NoteSpec(196.0, 240, 0.04, 0.84, harmonic2Gain = 0.45, bellDecay = true),
                        NoteSpec(261.63, 420, 0.0, 0.90, harmonic2Gain = 0.45, bellDecay = true),
                    )
                } else {
                    listOf(
                        NoteSpec(261.63, 240, 0.045, 0.86, harmonic2Gain = 0.45, bellDecay = true),
                        NoteSpec(196.0, 460, 0.0, 0.82, harmonic2Gain = 0.45, bellDecay = true),
                    )
                }
                TonePreset.SOFT_TRIPLE -> if (isReset) {
                    listOf(
                        NoteSpec(261.63, 100, 0.025, 0.76),
                        NoteSpec(329.63, 100, 0.025, 0.82),
                        NoteSpec(392.0, 160, 0.0, 0.88),
                    )
                } else {
                    listOf(
                        NoteSpec(392.0, 100, 0.03, 0.84),
                        NoteSpec(329.63, 100, 0.03, 0.78),
                        NoteSpec(261.63, 180, 0.0, 0.72),
                    )
                }
                TonePreset.SOFT_CHIME -> if (isReset) {
                    listOf(
                        NoteSpec(523.25, 110, 0.02, 0.80),
                        NoteSpec(659.25, 150, 0.0, 0.88),
                    )
                } else {
                    listOf(
                        NoteSpec(659.25, 120, 0.025, 0.86),
                        NoteSpec(523.25, 170, 0.0, 0.78),
                    )
                }
            }
        }

        private fun renderNote(
            freqHz: Double,
            durationMs: Int,
            amplitude: Double,
            harmonic2Gain: Double,
            bellDecay: Boolean,
        ): ShortArray {
            val count = (SAMPLE_RATE * durationMs) / 1000
            if (count <= 0) return ShortArray(0)
            val out = ShortArray(count)
            val fadeSamples = minOf(count / 3, (SAMPLE_RATE * 25) / 1000)
            val normFactor = if (harmonic2Gain > 0.0) 1.0 / (1.0 + harmonic2Gain) else 1.0

            for (i in 0 until count) {
                val attackRelease = when {
                    i < fadeSamples -> 0.5 * (1.0 - cos(PI * i / fadeSamples))
                    i >= count - fadeSamples -> 0.5 * (1.0 - cos(PI * (count - 1 - i) / fadeSamples))
                    else -> 1.0
                }
                val decay = if (bellDecay && i >= fadeSamples) {
                    val progress = (i - fadeSamples).toDouble() / maxOf(1, count - fadeSamples)
                    exp(-3.2 * progress)
                } else {
                    1.0
                }
                val env = attackRelease * decay
                val phase = 2.0 * PI * freqHz * i / SAMPLE_RATE
                val wave = if (harmonic2Gain > 0.0) {
                    (sin(phase) + harmonic2Gain * sin(phase * 2.0)) * normFactor
                } else {
                    sin(phase)
                }
                val sample = wave * amplitude * env
                out[i] = (sample * Short.MAX_VALUE)
                    .toInt()
                    .coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt())
                    .toShort()
            }
            return out
        }
    }
}

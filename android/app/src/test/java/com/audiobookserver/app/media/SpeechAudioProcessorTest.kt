package com.audiobookserver.app.media

import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.util.UnstableApi
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.sin
import kotlin.math.sqrt

@UnstableApi
class SpeechAudioProcessorTest {

    private fun processFloatMono(
        processor: SpeechAudioProcessor,
        samples: FloatArray,
    ): FloatArray {
        val input = ByteBuffer.allocateDirect(samples.size * 4).order(ByteOrder.LITTLE_ENDIAN)
        for (s in samples) input.putFloat(s)
        input.flip()

        val collected = ArrayList<Float>(samples.size)
        processor.queueInput(input)
        val out1 = processor.output.order(ByteOrder.LITTLE_ENDIAN)
        while (out1.hasRemaining()) collected.add(out1.float)

        processor.queueEndOfStream()
        val out2 = processor.output.order(ByteOrder.LITTLE_ENDIAN)
        while (out2.hasRemaining()) collected.add(out2.float)

        return collected.toFloatArray()
    }

    @Test
    fun `configureLeveling computes auto-normalize plus manual boost`() {
        val processor = SpeechAudioProcessor()
        processor.configureLeveling(
            manualBoostDb = 3,
            autoNormalizeEnabled = true,
            bookLoudnessLufs = -22.0,
        )
        // +6 auto + 3 manual = 9 dB
        assertEquals(9.0, processor.getEffectiveGainDb(), 0.01)
    }

    @Test
    fun `configureLeveling ignores 0 LUFS from WebView null coercion instead of attenuating by -6 dB`() {
        val processor = SpeechAudioProcessor()
        processor.configureLeveling(
            manualBoostDb = 0,
            autoNormalizeEnabled = true,
            bookLoudnessLufs = 0.0,
        )
        assertEquals(0.0, processor.getEffectiveGainDb(), 0.001)
    }

    @Test
    fun `bypass passes audio untouched with zero latency`() {
        val processor = SpeechAudioProcessor()
        processor.configure(AudioProcessor.AudioFormat(44100, 1, C.ENCODING_PCM_16BIT))
        processor.flush(AudioProcessor.StreamMetadata.DEFAULT)
        processor.configureLeveling(
            manualBoostDb = 0,
            autoNormalizeEnabled = false,
            bookLoudnessLufs = null,
            drcEnabled = false,
        )

        val input = ByteBuffer.allocateDirect(4).order(ByteOrder.LITTLE_ENDIAN)
        input.putShort(1234)
        input.putShort(-5678)
        input.flip()

        processor.queueInput(input)
        val output = processor.output.order(ByteOrder.LITTLE_ENDIAN)
        assertEquals(4, output.remaining())
        assertEquals(1234.toShort(), output.short)
        assertEquals((-5678).toShort(), output.short)
    }

    @Test
    fun `queueInput applies gain and lookahead-limits loud sine wave cleanly without clipping`() {
        val sampleRate = 44100
        val processor = SpeechAudioProcessor()
        processor.configure(AudioProcessor.AudioFormat(sampleRate, 1, C.ENCODING_PCM_16BIT))
        processor.flush(AudioProcessor.StreamMetadata.DEFAULT)
        processor.configureLeveling(
            manualBoostDb = 12,
            autoNormalizeEnabled = false,
            bookLoudnessLufs = null,
        )

        // Generate 50 ms of 1 kHz sine wave at 0.5 amplitude (+12 dB would push it to ~2.0)
        val totalFrames = sampleRate / 20
        val input = ByteBuffer.allocateDirect(totalFrames * 2).order(ByteOrder.LITTLE_ENDIAN)
        for (i in 0 until totalFrames) {
            val s = 0.5 * sin(2.0 * PI * 1000.0 * i / sampleRate)
            input.putShort((s * 32767.0).toInt().toShort())
        }
        input.flip()

        val outSamples = ArrayList<Short>(totalFrames)
        processor.queueInput(input)
        val out1 = processor.output.order(ByteOrder.LITTLE_ENDIAN)
        while (out1.hasRemaining()) outSamples.add(out1.short)

        processor.queueEndOfStream()
        val out2 = processor.output.order(ByteOrder.LITTLE_ENDIAN)
        while (out2.hasRemaining()) outSamples.add(out2.short)

        // End-of-stream draining should preserve exact frame count
        assertEquals(totalFrames, outSamples.size)

        val maxAbs = outSamples.maxOf { abs(it.toInt()) }
        val ceilingShort = (SpeechAudioProcessor.LIMITER_CEILING * 32767.0).toInt() + 2
        assertTrue("Peak ($maxAbs) should not exceed limiter ceiling ($ceilingShort)", maxAbs <= ceilingShort)
        assertTrue("Signal should still be loud (> 25000), got $maxAbs", maxAbs > 25000)
    }

    @Test
    fun `queueInput supports PCM float for auto-normalize and drains end of stream`() {
        val sampleRate = 44100
        val processor = SpeechAudioProcessor()
        val configured = processor.configure(AudioProcessor.AudioFormat(sampleRate, 1, C.ENCODING_PCM_FLOAT))
        assertEquals(C.ENCODING_PCM_FLOAT, configured.encoding)
        processor.flush(AudioProcessor.StreamMetadata.DEFAULT)
        processor.configureLeveling(
            manualBoostDb = 0,
            autoNormalizeEnabled = true,
            bookLoudnessLufs = -22.0, // +6 dB auto (~2.0x)
        )

        // 30 ms of quiet 1 kHz sine wave (0.02 amplitude -> below leveler threshold)
        val totalFrames = (sampleRate * 0.03).toInt()
        val input = FloatArray(totalFrames) { i ->
            (0.02 * sin(2.0 * PI * 1000.0 * i / sampleRate)).toFloat()
        }
        val output = processFloatMono(processor, input)
        assertEquals(totalFrames, output.size)

        // Measure steady-state peak in the second half (after HPF settles)
        val peakOut = output.drop(totalFrames / 2).maxOf { abs(it) }
        assertTrue("Quiet float sine should be boosted (~0.04), got $peakOut", peakOut in 0.036f..0.044f)
    }

    @Test
    fun `high-pass filter attenuates subsonic rumble while preserving speech band`() {
        val sampleRate = 44100
        val totalFrames = sampleRate / 5 // 200 ms

        // Test 20 Hz subsonic rumble with +3 dB boost
        val processorLow = SpeechAudioProcessor()
        processorLow.configure(AudioProcessor.AudioFormat(sampleRate, 1, C.ENCODING_PCM_FLOAT))
        processorLow.flush(AudioProcessor.StreamMetadata.DEFAULT)
        processorLow.configureLeveling(manualBoostDb = 3, autoNormalizeEnabled = false, bookLoudnessLufs = null)
        val rumbleIn = FloatArray(totalFrames) { i ->
            (0.05 * sin(2.0 * PI * 20.0 * i / sampleRate)).toFloat()
        }
        val rumbleOut = processFloatMono(processorLow, rumbleIn)
        val rumbleRms = rms(rumbleOut, totalFrames / 2)

        // Test 1 kHz speech-band tone with same +3 dB boost
        val processorSpeech = SpeechAudioProcessor()
        processorSpeech.configure(AudioProcessor.AudioFormat(sampleRate, 1, C.ENCODING_PCM_FLOAT))
        processorSpeech.flush(AudioProcessor.StreamMetadata.DEFAULT)
        processorSpeech.configureLeveling(manualBoostDb = 3, autoNormalizeEnabled = false, bookLoudnessLufs = null)
        val speechIn = FloatArray(totalFrames) { i ->
            (0.05 * sin(2.0 * PI * 1000.0 * i / sampleRate)).toFloat()
        }
        val speechOut = processFloatMono(processorSpeech, speechIn)
        val speechRms = rms(speechOut, totalFrames / 2)

        // 20 Hz is 2 octaves below 80 Hz -> 2nd-order Butterworth attenuates by ~24 dB (> 10x smaller)
        assertTrue(
            "20 Hz rumble ($rumbleRms) should be heavily attenuated vs 1 kHz speech ($speechRms)",
            rumbleRms < speechRms * 0.15,
        )
    }

    @Test
    fun `stereo channels receive identical linked gain reduction`() {
        val sampleRate = 44100
        val processor = SpeechAudioProcessor()
        processor.configure(AudioProcessor.AudioFormat(sampleRate, 2, C.ENCODING_PCM_FLOAT))
        processor.flush(AudioProcessor.StreamMetadata.DEFAULT)
        processor.configureLeveling(
            manualBoostDb = 12,
            autoNormalizeEnabled = false,
            bookLoudnessLufs = null,
            drcEnabled = true,
        )

        // Left channel loud (0.4), right channel half as loud (0.2) — stereo ratio 2:1 should be preserved
        val totalFrames = sampleRate / 20
        val input = ByteBuffer.allocateDirect(totalFrames * 2 * 4).order(ByteOrder.LITTLE_ENDIAN)
        for (i in 0 until totalFrames) {
            val s = sin(2.0 * PI * 1000.0 * i / sampleRate)
            input.putFloat((0.4 * s).toFloat())
            input.putFloat((0.2 * s).toFloat())
        }
        input.flip()

        val outLeft = ArrayList<Float>(totalFrames)
        val outRight = ArrayList<Float>(totalFrames)

        fun drain(buf: ByteBuffer) {
            val le = buf.order(ByteOrder.LITTLE_ENDIAN)
            while (le.remaining() >= 8) {
                outLeft.add(le.float)
                outRight.add(le.float)
            }
        }

        processor.queueInput(input)
        drain(processor.output)
        processor.queueEndOfStream()
        drain(processor.output)

        assertEquals(totalFrames, outLeft.size)
        val leftRms = rms(outLeft.toFloatArray(), totalFrames / 2)
        val rightRms = rms(outRight.toFloatArray(), totalFrames / 2)
        val ratio = leftRms / rightRms
        assertEquals("Stereo L/R ratio should remain 2.0", 2.0, ratio, 0.05)
    }

    @Test
    fun `5-band pre-limiter EQ boosts target band and limits peaks without clipping`() {
        val sampleRate = 44100
        val totalFrames = sampleRate / 10 // 100 ms
        val processor = SpeechAudioProcessor()
        processor.configure(AudioProcessor.AudioFormat(sampleRate, 1, C.ENCODING_PCM_FLOAT))
        processor.flush(AudioProcessor.StreamMetadata.DEFAULT)
        // Boost 910 Hz by +12 dB on a 0.5 amplitude 910 Hz sine -> must be limited below ceiling
        processor.configureEq("custom", listOf(0f, 0f, 12f, 0f, 0f))

        val input = FloatArray(totalFrames) { i ->
            (0.5 * sin(2.0 * PI * 910.0 * i / sampleRate)).toFloat()
        }
        val output = processFloatMono(processor, input)
        assertEquals(totalFrames, output.size)
        val peak = output.maxOf { abs(it) }
        assertTrue(
            "Pre-limiter EQ peak ($peak) should stay at or below ceiling (${SpeechAudioProcessor.LIMITER_CEILING})",
            peak <= SpeechAudioProcessor.LIMITER_CEILING.toFloat() + 0.01f,
        )
        assertEquals(listOf(-2f, 0f, 2f, 1f, -1f), SpeechAudioProcessor.EQ_PRESET_BANDS["vocal_clarity"])
    }

    @Test
    fun `24-bit PCM input is converted to float and processed instead of bypassed`() {
        val sampleRate = 44100
        val processor = SpeechAudioProcessor()
        val outFmt = processor.configure(AudioProcessor.AudioFormat(sampleRate, 1, C.ENCODING_PCM_24BIT))
        assertEquals(C.ENCODING_PCM_FLOAT, outFmt.encoding)
        processor.flush(AudioProcessor.StreamMetadata.DEFAULT)
        processor.configureLeveling(manualBoostDb = 6, autoNormalizeEnabled = false, bookLoudnessLufs = null)

        val totalFrames = 256
        val input = ByteBuffer.allocateDirect(totalFrames * 3).order(ByteOrder.LITTLE_ENDIAN)
        for (i in 0 until totalFrames) {
            val v = (0.05 * sin(2.0 * PI * 1000.0 * i / sampleRate) * 8388607.0).toInt()
            input.put((v and 0xFF).toByte())
            input.put(((v shr 8) and 0xFF).toByte())
            input.put(((v shr 16) and 0xFF).toByte())
        }
        input.flip()

        val out = ArrayList<Float>(totalFrames)
        processor.queueInput(input)
        val b1 = processor.output.order(ByteOrder.LITTLE_ENDIAN)
        while (b1.hasRemaining()) out.add(b1.float)
        processor.queueEndOfStream()
        val b2 = processor.output.order(ByteOrder.LITTLE_ENDIAN)
        while (b2.hasRemaining()) out.add(b2.float)

        assertEquals(totalFrames, out.size)
        assertTrue("24-bit PCM signal should be boosted", out.maxOf { abs(it) } > 0.07f)
    }

    @Test
    fun `non-finite float input samples are sanitized without poisoning HPF`() {
        val sampleRate = 44100
        val processor = SpeechAudioProcessor()
        processor.configure(AudioProcessor.AudioFormat(sampleRate, 1, C.ENCODING_PCM_FLOAT))
        processor.flush(AudioProcessor.StreamMetadata.DEFAULT)
        processor.configureLeveling(manualBoostDb = 3, autoNormalizeEnabled = false, bookLoudnessLufs = null)

        val samples = FloatArray(512) { i ->
            when (i) {
                10 -> Float.NaN
                20 -> Float.POSITIVE_INFINITY
                30 -> Float.NEGATIVE_INFINITY
                else -> (0.1 * sin(2.0 * PI * 1000.0 * i / sampleRate)).toFloat()
            }
        }
        val output = processFloatMono(processor, samples)
        assertEquals(samples.size, output.size)
        assertTrue("No NaN/Infinite samples should be emitted", output.all { it.isFinite() })
    }

    private fun rms(samples: FloatArray, startIndex: Int): Double {
        var sumSq = 0.0
        val count = samples.size - startIndex
        for (i in startIndex until samples.size) {
            val v = samples[i].toDouble()
            sumSq += v * v
        }
        return sqrt(sumSq / count)
    }
}

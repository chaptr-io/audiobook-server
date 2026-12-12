package com.audiobookserver.app.media

import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.UnstableApi
import java.nio.ByteBuffer
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.ln
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Custom ExoPlayer PCM AudioProcessor for spoken-word audiobooks.
 *
 * Replaces Android's inconsistent LoudnessEnhancer with deterministic, transparent processing:
 * 1. 80 Hz 2nd-order Butterworth high-pass filter (removes subsonic rumble/plosives).
 * 2. Stereo-linked dynamics:
 *    - Spoken-word DRC when enabled (-24 dBFS, 3:1, 6 dB knee, 15ms/200ms, +3 dB makeup).
 *    - Subtle pre-boost speech leveler when boosting with DRC off (-20 dBFS, 2:1, 8 dB knee).
 * 3. Combined gain (EBU R128 auto-normalization + manual volume boost trim).
 * 4. 4 ms lookahead peak limiter (-0.5 dBFS ceiling, 1.5 ms attack, 80 ms release) to prevent
 *    digital clipping without harmonic waveshaping distortion.
 *
 * Passes buffers through untouched (zero CPU overhead, zero latency) when gain == 0 dB and DRC is off.
 */
@UnstableApi
class SpeechAudioProcessor : BaseAudioProcessor() {

    @Volatile
    private var totalGainDb: Double = 0.0

    @Volatile
    private var drcEnabled: Boolean = false

    private var channelCount: Int = 1
    private var sampleRate: Int = 44100

    // 80 Hz 2nd-order Butterworth HPF coefficients & per-channel state
    private var hpfB0: Double = 1.0
    private var hpfB1: Double = 0.0
    private var hpfB2: Double = 0.0
    private var hpfA1: Double = 0.0
    private var hpfA2: Double = 0.0
    private var hpfX1: DoubleArray = DoubleArray(1)
    private var hpfX2: DoubleArray = DoubleArray(1)
    private var hpfY1: DoubleArray = DoubleArray(1)
    private var hpfY2: DoubleArray = DoubleArray(1)

    // Stereo-linked compressor envelope state
    private var envelope: Double = 0.0
    private var drcAttackCoeff: Double = 0.0
    private var drcReleaseCoeff: Double = 0.0
    private var levelerAttackCoeff: Double = 0.0
    private var levelerReleaseCoeff: Double = 0.0

    // 4 ms lookahead peak limiter state
    private var lookaheadFrames: Int = 176
    private var ringBuffer: DoubleArray = DoubleArray(176)
    private var ringPos: Int = 0
    private var ringFilled: Int = 0
    private var frameCounter: Long = 0L
    private var limiterGain: Double = 1.0
    private var limiterAttackCoeff: Double = 0.0
    private var limiterReleaseCoeff: Double = 0.0

    // O(1) sliding-window max deque for lookahead peak detection
    private var dequeCapacity: Int = 177
    private var dequeIndices: LongArray = LongArray(177)
    private var dequePeaks: DoubleArray = DoubleArray(177)
    private var dequeHead: Int = 0
    private var dequeTail: Int = 0
    private var dequeSize: Int = 0

    // Scratch buffer for current frame channels (avoids allocations in queueInput)
    private var frameScratch: DoubleArray = DoubleArray(1)

    fun configureLeveling(
        manualBoostDb: Int,
        autoNormalizeEnabled: Boolean,
        bookLoudnessLufs: Double?,
        drcEnabled: Boolean = this.drcEnabled,
    ) {
        val clampedManual = manualBoostDb.coerceIn(0, 12).toDouble()
        val safeLufs = sanitizeNullableBookLoudnessLufs(bookLoudnessLufs)
        val autoGain = if (autoNormalizeEnabled && safeLufs != null) {
            (TARGET_LOUDNESS_LUFS - safeLufs).coerceIn(MIN_AUTO_GAIN_DB, MAX_AUTO_GAIN_DB)
        } else {
            0.0
        }
        this.drcEnabled = drcEnabled
        this.totalGainDb = clampedManual + autoGain
    }

    fun setDrcEnabled(enabled: Boolean) {
        this.drcEnabled = enabled
    }

    fun isDrcEnabled(): Boolean = drcEnabled

    fun getEffectiveGainDb(): Double = totalGainDb + if (drcEnabled) DRC_MAKEUP_GAIN_DB else 0.0

    override fun onConfigure(inputAudioFormat: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat {
        if (inputAudioFormat.encoding != C.ENCODING_PCM_16BIT &&
            inputAudioFormat.encoding != C.ENCODING_PCM_FLOAT
        ) {
            return AudioProcessor.AudioFormat.NOT_SET
        }
        sampleRate = inputAudioFormat.sampleRate.coerceAtLeast(8000)
        channelCount = inputAudioFormat.channelCount.coerceAtLeast(1)
        val sr = sampleRate.toDouble()

        // 2nd-order Butterworth high-pass filter at 80 Hz (Q = 1/sqrt(2))
        val w0 = 2.0 * PI * HPF_CUTOFF_HZ / sr
        val cosW0 = cos(w0)
        val sinW0 = sin(w0)
        val alpha = sinW0 / sqrt(2.0)
        val a0 = 1.0 + alpha
        hpfB0 = ((1.0 + cosW0) * 0.5) / a0
        hpfB1 = (-(1.0 + cosW0)) / a0
        hpfB2 = ((1.0 + cosW0) * 0.5) / a0
        hpfA1 = (-2.0 * cosW0) / a0
        hpfA2 = (1.0 - alpha) / a0

        hpfX1 = DoubleArray(channelCount)
        hpfX2 = DoubleArray(channelCount)
        hpfY1 = DoubleArray(channelCount)
        hpfY2 = DoubleArray(channelCount)
        frameScratch = DoubleArray(channelCount)

        drcAttackCoeff = exp(-1.0 / (DRC_ATTACK_SEC * sr))
        drcReleaseCoeff = exp(-1.0 / (DRC_RELEASE_SEC * sr))
        levelerAttackCoeff = exp(-1.0 / (LEVELER_ATTACK_SEC * sr))
        levelerReleaseCoeff = exp(-1.0 / (LEVELER_RELEASE_SEC * sr))

        lookaheadFrames = (LIMITER_LOOKAHEAD_SEC * sr).toInt().coerceAtLeast(1)
        ringBuffer = DoubleArray(lookaheadFrames * channelCount)
        dequeCapacity = lookaheadFrames + 1
        dequeIndices = LongArray(dequeCapacity)
        dequePeaks = DoubleArray(dequeCapacity)

        limiterAttackCoeff = exp(-1.0 / (LIMITER_ATTACK_SEC * sr))
        limiterReleaseCoeff = exp(-1.0 / (LIMITER_RELEASE_SEC * sr))

        resetDspState()
        return inputAudioFormat
    }

    override fun onFlush(streamMetadata: AudioProcessor.StreamMetadata) {
        resetDspState()
    }

    override fun onReset() {
        resetDspState()
    }

    private fun resetDspState() {
        envelope = 0.0
        hpfX1.fill(0.0)
        hpfX2.fill(0.0)
        hpfY1.fill(0.0)
        hpfY2.fill(0.0)
        ringBuffer.fill(0.0)
        ringPos = 0
        ringFilled = 0
        frameCounter = 0L
        limiterGain = 1.0
        dequeHead = 0
        dequeTail = 0
        dequeSize = 0
    }

    override fun queueInput(inputBuffer: ByteBuffer) {
        val remaining = inputBuffer.remaining()
        if (remaining == 0) return

        val drc = drcEnabled
        val baseGainDb = totalGainDb
        val gainDb = baseGainDb + if (drc) DRC_MAKEUP_GAIN_DB else 0.0
        val bypass = !drc && abs(gainDb) < 0.05

        if (bypass) {
            if (ringFilled > 0) {
                resetDspState()
            }
            val outputBuffer = replaceOutputBuffer(remaining)
            outputBuffer.put(inputBuffer)
            outputBuffer.flip()
            return
        }

        val isFloatPcm = inputAudioFormat.encoding == C.ENCODING_PCM_FLOAT
        val bytesPerSample = if (isFloatPcm) 4 else 2
        val bytesPerFrame = bytesPerSample * channelCount
        val frameCount = remaining / bytesPerFrame
        if (frameCount == 0) return

        val framesToEmit = max(0, (ringFilled + frameCount) - lookaheadFrames)
        val outputBuffer = replaceOutputBuffer(framesToEmit * bytesPerFrame)

        val linearGain = 10.0.pow(gainDb / 20.0)
        val useBoostLeveler = !drc && baseGainDb > BOOST_LEVELER_MIN_GAIN_DB
        val useComp = drc || useBoostLeveler
        val compThresholdDb = if (drc) DRC_THRESHOLD_DB else LEVELER_THRESHOLD_DB
        val compKneeDb = if (drc) DRC_KNEE_DB else LEVELER_KNEE_DB
        val compHalfKnee = compKneeDb * 0.5
        val compSlope = 1.0 - (1.0 / if (drc) DRC_RATIO else LEVELER_RATIO)
        val compAttack = if (drc) drcAttackCoeff else levelerAttackCoeff
        val compRelease = if (drc) drcReleaseCoeff else levelerReleaseCoeff

        for (f in 0 until frameCount) {
            var framePeak = 0.0

            // 1. Read frame & apply 80 Hz Butterworth high-pass filter per channel
            for (ch in 0 until channelCount) {
                val raw = if (isFloatPcm) {
                    inputBuffer.float.toDouble()
                } else {
                    inputBuffer.short / 32768.0
                }
                val filtered = hpfB0 * raw + hpfB1 * hpfX1[ch] + hpfB2 * hpfX2[ch] -
                    hpfA1 * hpfY1[ch] - hpfA2 * hpfY2[ch]
                hpfX2[ch] = hpfX1[ch]
                hpfX1[ch] = raw
                hpfY2[ch] = hpfY1[ch]
                hpfY1[ch] = filtered
                frameScratch[ch] = filtered
                val absSample = abs(filtered)
                if (absSample > framePeak) framePeak = absSample
            }

            // 2. Stereo-linked dynamics (DRC or pre-boost leveler)
            var compLinearGain = 1.0
            if (useComp) {
                val coeff = if (framePeak > envelope) compAttack else compRelease
                envelope = coeff * envelope + (1.0 - coeff) * framePeak
                val envDb = if (envelope > 1e-6) 20.0 * log10(envelope) else -120.0
                val overDb = envDb - compThresholdDb
                val gainReductionDb = when {
                    overDb <= -compHalfKnee -> 0.0
                    overDb >= compHalfKnee -> overDb * compSlope
                    else -> {
                        val x = overDb + compHalfKnee
                        compSlope * (x * x) / (2.0 * compKneeDb)
                    }
                }
                if (gainReductionDb > 0.0) {
                    compLinearGain = exp(-gainReductionDb * LN10_OVER_20)
                }
            }

            // 3. Apply combined dynamics + makeup/boost gain and track post-gain peak
            val totalLinear = compLinearGain * linearGain
            var postGainPeak = 0.0
            for (ch in 0 until channelCount) {
                val boosted = frameScratch[ch] * totalLinear
                frameScratch[ch] = boosted
                val absBoosted = abs(boosted)
                if (absBoosted > postGainPeak) postGainPeak = absBoosted
            }

            // 4. Push post-gain peak into O(1) sliding-window max deque
            pushDequePeak(frameCounter, postGainPeak)
            expireDeque(frameCounter - lookaheadFrames)

            val ringOffset = ringPos * channelCount
            if (ringFilled < lookaheadFrames) {
                // Still priming the 4 ms lookahead buffer
                for (ch in 0 until channelCount) {
                    ringBuffer[ringOffset + ch] = frameScratch[ch]
                }
                ringFilled++
            } else {
                // Emit oldest delayed frame with smooth lookahead gain reduction
                val windowPeak = if (dequeSize > 0) dequePeaks[dequeHead] else 0.0
                val targetGain = if (windowPeak > LIMITER_CEILING) LIMITER_CEILING / windowPeak else 1.0
                val coeff = if (targetGain < limiterGain) limiterAttackCoeff else limiterReleaseCoeff
                limiterGain = coeff * limiterGain + (1.0 - coeff) * targetGain

                // Hard safety net on the delayed frame so peaks never exceed ceiling
                var delayedPeak = 0.0
                for (ch in 0 until channelCount) {
                    val absDelayed = abs(ringBuffer[ringOffset + ch])
                    if (absDelayed > delayedPeak) delayedPeak = absDelayed
                }
                val appliedGain = if (delayedPeak * limiterGain > LIMITER_CEILING) {
                    val safeGain = LIMITER_CEILING / delayedPeak
                    limiterGain = safeGain
                    safeGain
                } else {
                    limiterGain
                }

                for (ch in 0 until channelCount) {
                    val outSample = min(1.0, max(-1.0, ringBuffer[ringOffset + ch] * appliedGain))
                    writeSample(outputBuffer, outSample, isFloatPcm)
                    ringBuffer[ringOffset + ch] = frameScratch[ch]
                }
            }

            ringPos = (ringPos + 1) % lookaheadFrames
            frameCounter++
        }

        outputBuffer.flip()
    }

    override fun onQueueEndOfStream() {
        if (ringFilled == 0) return

        val isFloatPcm = inputAudioFormat.encoding == C.ENCODING_PCM_FLOAT
        val bytesPerSample = if (isFloatPcm) 4 else 2
        val bytesPerFrame = bytesPerSample * channelCount
        val outputBuffer = replaceOutputBuffer(ringFilled * bytesPerFrame)

        // Oldest frame is at (ringPos - ringFilled + lookaheadFrames) % lookaheadFrames
        var readPos = (ringPos - ringFilled + lookaheadFrames) % lookaheadFrames
        val framesToDrain = ringFilled
        for (f in 0 until framesToDrain) {
            expireDeque(frameCounter - lookaheadFrames)
            val windowPeak = if (dequeSize > 0) dequePeaks[dequeHead] else 0.0
            val targetGain = if (windowPeak > LIMITER_CEILING) LIMITER_CEILING / windowPeak else 1.0
            val coeff = if (targetGain < limiterGain) limiterAttackCoeff else limiterReleaseCoeff
            limiterGain = coeff * limiterGain + (1.0 - coeff) * targetGain

            val ringOffset = readPos * channelCount
            var delayedPeak = 0.0
            for (ch in 0 until channelCount) {
                val absDelayed = abs(ringBuffer[ringOffset + ch])
                if (absDelayed > delayedPeak) delayedPeak = absDelayed
            }
            val appliedGain = if (delayedPeak * limiterGain > LIMITER_CEILING) {
                val safeGain = LIMITER_CEILING / delayedPeak
                limiterGain = safeGain
                safeGain
            } else {
                limiterGain
            }

            for (ch in 0 until channelCount) {
                val outSample = min(1.0, max(-1.0, ringBuffer[ringOffset + ch] * appliedGain))
                writeSample(outputBuffer, outSample, isFloatPcm)
            }
            readPos = (readPos + 1) % lookaheadFrames
            frameCounter++
        }

        ringFilled = 0
        ringPos = 0
        dequeHead = 0
        dequeTail = 0
        dequeSize = 0
        outputBuffer.flip()
    }

    private fun pushDequePeak(index: Long, peak: Double) {
        while (dequeSize > 0) {
            val lastIdx = (dequeTail - 1 + dequeCapacity) % dequeCapacity
            if (dequePeaks[lastIdx] <= peak) {
                dequeTail = lastIdx
                dequeSize--
            } else {
                break
            }
        }
        dequeIndices[dequeTail] = index
        dequePeaks[dequeTail] = peak
        dequeTail = (dequeTail + 1) % dequeCapacity
        dequeSize++
    }

    private fun expireDeque(minValidIndex: Long) {
        while (dequeSize > 0 && dequeIndices[dequeHead] <= minValidIndex) {
            dequeHead = (dequeHead + 1) % dequeCapacity
            dequeSize--
        }
    }

    private fun writeSample(buffer: ByteBuffer, clamped: Double, isFloatPcm: Boolean) {
        if (isFloatPcm) {
            buffer.putFloat(clamped.toFloat())
        } else {
            buffer.putShort((clamped * 32767.0).toInt().toShort())
        }
    }

    companion object {
        const val TARGET_LOUDNESS_LUFS = -16.0
        const val MIN_AUTO_GAIN_DB = -6.0
        const val MAX_AUTO_GAIN_DB = 18.0

        const val HPF_CUTOFF_HZ = 80.0

        const val DRC_THRESHOLD_DB = -24.0
        const val DRC_KNEE_DB = 6.0
        const val DRC_RATIO = 3.0
        const val DRC_ATTACK_SEC = 0.015
        const val DRC_RELEASE_SEC = 0.200
        const val DRC_MAKEUP_GAIN_DB = 3.0

        const val BOOST_LEVELER_MIN_GAIN_DB = 0.5
        const val LEVELER_THRESHOLD_DB = -20.0
        const val LEVELER_KNEE_DB = 8.0
        const val LEVELER_RATIO = 2.0
        const val LEVELER_ATTACK_SEC = 0.010
        const val LEVELER_RELEASE_SEC = 0.180

        const val LIMITER_LOOKAHEAD_SEC = 0.004
        const val LIMITER_ATTACK_SEC = 0.0015
        const val LIMITER_RELEASE_SEC = 0.080
        const val LIMITER_CEILING = 0.94406 // -0.5 dBFS

        private val LN10_OVER_20 = ln(10.0) / 20.0

        /**
         * Rejects non-finite, non-negative (notably WebView `null -> 0.0` JS coercion),
         * and silence-floor (<= -70 LUFS) values so unmeasured audiobooks are never attenuated.
         */
        fun sanitizeBookLoudnessLufs(raw: Double): Double =
            if (raw.isFinite() && raw < 0.0 && raw > -70.0) raw else Double.NaN

        fun sanitizeNullableBookLoudnessLufs(raw: Double?): Double? =
            raw?.takeIf { it.isFinite() && it < 0.0 && it > -70.0 }
    }
}

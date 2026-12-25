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
 * Replaces Android's inconsistent audiofx effects (LoudnessEnhancer & hardware Equalizer)
 * with deterministic, transparent processing matching Web's Web Audio pipeline:
 * 1. 80 Hz 2nd-order Butterworth high-pass filter (removes subsonic rumble/plosives).
 * 2. 5-band RBJ biquad EQ (60 Hz lowshelf, 230/910/3600 Hz peaking, 14 kHz highshelf) pre-limiter.
 * 3. Stereo-linked dynamics:
 *    - Spoken-word DRC when enabled (-24 dBFS, 3:1, 6 dB knee, 15ms/200ms, +3 dB makeup).
 *    - Subtle pre-boost speech leveler when boosting with DRC off (-20 dBFS, 2:1, 8 dB knee).
 * 4. Combined gain (EBU R128 auto-normalization + manual volume boost trim) with smooth ramping.
 * 5. 4 ms lookahead peak limiter (-1.0 dBFS ceiling, 1.5 ms attack, 80 ms release) to prevent
 *    digital clipping on positive boost, DRC, or positive EQ without harmonic waveshaping distortion.
 *
 * Passes buffers through untouched (zero CPU overhead, zero latency) when gain == 0 dB, DRC is off,
 * and EQ is off/flat.
 */
@UnstableApi
class SpeechAudioProcessor : BaseAudioProcessor() {

    private data class DspConfig(
        val totalGainDb: Double = 0.0,
        val drcEnabled: Boolean = false,
        val eqPreset: String = "off",
        val eqBandsDb: DoubleArray = DoubleArray(EQ_BAND_COUNT),
        val eqActive: Boolean = false,
        val hasPositiveEqBoost: Boolean = false,
        val eqVersion: Long = 0L,
    )

    @Volatile
    private var config: DspConfig = DspConfig()

    private var channelCount: Int = 1
    private var sampleRate: Int = 44100
    private var inputEncoding: Int = C.ENCODING_PCM_16BIT
    private var outputEncoding: Int = C.ENCODING_PCM_16BIT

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

    // 5-band biquad EQ coefficients & per-band/per-channel state
    private var appliedEqVersion: Long = -1L
    private val eqBandEnabled = BooleanArray(EQ_BAND_COUNT)
    private val eqB0 = DoubleArray(EQ_BAND_COUNT) { 1.0 }
    private val eqB1 = DoubleArray(EQ_BAND_COUNT)
    private val eqB2 = DoubleArray(EQ_BAND_COUNT)
    private val eqA1 = DoubleArray(EQ_BAND_COUNT)
    private val eqA2 = DoubleArray(EQ_BAND_COUNT)
    private var eqX1 = Array(EQ_BAND_COUNT) { DoubleArray(1) }
    private var eqX2 = Array(EQ_BAND_COUNT) { DoubleArray(1) }
    private var eqY1 = Array(EQ_BAND_COUNT) { DoubleArray(1) }
    private var eqY2 = Array(EQ_BAND_COUNT) { DoubleArray(1) }

    // Stereo-linked compressor envelope state
    private var envelope: Double = 0.0
    private var drcAttackCoeff: Double = 0.0
    private var drcReleaseCoeff: Double = 0.0
    private var levelerAttackCoeff: Double = 0.0
    private var levelerReleaseCoeff: Double = 0.0

    // Smoothed linear gain to avoid clicks on sudden level changes
    private var smoothedLinearGain: Double = 1.0
    private var gainSmoothCoeff: Double = 0.0
    private var gainInitialized: Boolean = false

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
    private var dequeCapacity: Int = 178
    private var dequeIndices: LongArray = LongArray(178)
    private var dequePeaks: DoubleArray = DoubleArray(178)
    private var dequeHead: Int = 0
    private var dequeTail: Int = 0
    private var dequeSize: Int = 0

    // Scratch buffer for current frame channels (avoids allocations in queueInput)
    private var frameScratch: DoubleArray = DoubleArray(1)

    @Synchronized
    fun configureLeveling(
        manualBoostDb: Int,
        autoNormalizeEnabled: Boolean,
        bookLoudnessLufs: Double?,
        drcEnabled: Boolean = config.drcEnabled,
    ) {
        val clampedManual = manualBoostDb.coerceIn(0, 12).toDouble()
        val safeLufs = sanitizeNullableBookLoudnessLufs(bookLoudnessLufs)
        val autoGain = if (autoNormalizeEnabled && safeLufs != null) {
            (TARGET_LOUDNESS_LUFS - safeLufs).coerceIn(MIN_AUTO_GAIN_DB, MAX_AUTO_GAIN_DB)
        } else {
            0.0
        }
        val prev = config
        config = prev.copy(
            totalGainDb = clampedManual + autoGain,
            drcEnabled = drcEnabled,
        )
    }

    @Synchronized
    fun configureEq(preset: String, bandsDb: List<Float>) {
        val resolved = resolveEqPresetBands(preset, bandsDb)
        val arr = DoubleArray(EQ_BAND_COUNT) { idx ->
            val v = resolved.getOrElse(idx) { 0f }.toDouble()
            if (v.isFinite()) v.coerceIn(-12.0, 12.0) else 0.0
        }
        val active = preset != "off" && arr.any { abs(it) > 0.01 }
        val hasPositive = active && arr.any { it > 0.01 }
        val prev = config
        config = prev.copy(
            eqPreset = preset,
            eqBandsDb = arr,
            eqActive = active,
            hasPositiveEqBoost = hasPositive,
            eqVersion = prev.eqVersion + 1L,
        )
    }

    @Synchronized
    fun setDrcEnabled(enabled: Boolean) {
        config = config.copy(drcEnabled = enabled)
    }

    fun isDrcEnabled(): Boolean = config.drcEnabled

    fun getEffectiveGainDb(): Double {
        val c = config
        return c.totalGainDb + if (c.drcEnabled) DRC_MAKEUP_GAIN_DB else 0.0
    }

    override fun onConfigure(inputAudioFormat: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat {
        val enc = inputAudioFormat.encoding
        val outEnc = when (enc) {
            C.ENCODING_PCM_16BIT -> C.ENCODING_PCM_16BIT
            C.ENCODING_PCM_FLOAT -> C.ENCODING_PCM_FLOAT
            C.ENCODING_PCM_24BIT,
            C.ENCODING_PCM_24BIT_BIG_ENDIAN,
            C.ENCODING_PCM_32BIT,
            C.ENCODING_PCM_32BIT_BIG_ENDIAN -> C.ENCODING_PCM_FLOAT
            else -> return AudioProcessor.AudioFormat.NOT_SET
        }
        inputEncoding = enc
        outputEncoding = outEnc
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
        eqX1 = Array(EQ_BAND_COUNT) { DoubleArray(channelCount) }
        eqX2 = Array(EQ_BAND_COUNT) { DoubleArray(channelCount) }
        eqY1 = Array(EQ_BAND_COUNT) { DoubleArray(channelCount) }
        eqY2 = Array(EQ_BAND_COUNT) { DoubleArray(channelCount) }
        appliedEqVersion = -1L
        frameScratch = DoubleArray(channelCount)

        drcAttackCoeff = exp(-1.0 / (DRC_ATTACK_SEC * sr))
        drcReleaseCoeff = exp(-1.0 / (DRC_RELEASE_SEC * sr))
        levelerAttackCoeff = exp(-1.0 / (LEVELER_ATTACK_SEC * sr))
        levelerReleaseCoeff = exp(-1.0 / (LEVELER_RELEASE_SEC * sr))
        gainSmoothCoeff = exp(-1.0 / (GAIN_SMOOTH_SEC * sr))

        lookaheadFrames = (LIMITER_LOOKAHEAD_SEC * sr).toInt().coerceAtLeast(1)
        ringBuffer = DoubleArray(lookaheadFrames * channelCount)
        dequeCapacity = lookaheadFrames + 2
        dequeIndices = LongArray(dequeCapacity)
        dequePeaks = DoubleArray(dequeCapacity)

        limiterAttackCoeff = exp(-1.0 / (LIMITER_ATTACK_SEC * sr))
        limiterReleaseCoeff = exp(-1.0 / (LIMITER_RELEASE_SEC * sr))

        resetDspState()
        return AudioProcessor.AudioFormat(sampleRate, channelCount, outEnc)
    }

    override fun onFlush(streamMetadata: AudioProcessor.StreamMetadata) {
        resetDspState()
    }

    override fun onReset() {
        resetDspState()
    }

    private fun resetDspState() {
        envelope = 0.0
        gainInitialized = false
        smoothedLinearGain = 1.0
        hpfX1.fill(0.0)
        hpfX2.fill(0.0)
        hpfY1.fill(0.0)
        hpfY2.fill(0.0)
        for (b in 0 until EQ_BAND_COUNT) {
            eqX1[b].fill(0.0)
            eqX2[b].fill(0.0)
            eqY1[b].fill(0.0)
            eqY2[b].fill(0.0)
        }
        ringBuffer.fill(0.0)
        ringPos = 0
        ringFilled = 0
        frameCounter = 0L
        limiterGain = 1.0
        dequeHead = 0
        dequeTail = 0
        dequeSize = 0
    }

    private fun updateEqCoefficientsIfNeeded(c: DspConfig) {
        if (appliedEqVersion == c.eqVersion) return
        appliedEqVersion = c.eqVersion
        val sr = sampleRate.toDouble()
        for (b in 0 until EQ_BAND_COUNT) {
            val gainDb = c.eqBandsDb[b]
            if (!c.eqActive || abs(gainDb) < 0.01) {
                eqBandEnabled[b] = false
                eqB0[b] = 1.0
                eqB1[b] = 0.0
                eqB2[b] = 0.0
                eqA1[b] = 0.0
                eqA2[b] = 0.0
                continue
            }
            eqBandEnabled[b] = true
            val freq = min(EQ_BAND_FREQS_HZ[b], sr * 0.45)
            val w0 = 2.0 * PI * freq / sr
            val cosW0 = cos(w0)
            val sinW0 = sin(w0)
            val a = 10.0.pow(gainDb / 40.0)

            val b0: Double
            val b1: Double
            val b2: Double
            val a0: Double
            val a1: Double
            val a2: Double
            when (b) {
                0 -> {
                    // Low-shelf (W3C Web Audio BiquadFilterNode shelf slope S = 1)
                    val alpha = sinW0 / sqrt(2.0)
                    val twoSqrtAAlpha = 2.0 * sqrt(a) * alpha
                    b0 = a * ((a + 1.0) - (a - 1.0) * cosW0 + twoSqrtAAlpha)
                    b1 = 2.0 * a * ((a - 1.0) - (a + 1.0) * cosW0)
                    b2 = a * ((a + 1.0) - (a - 1.0) * cosW0 - twoSqrtAAlpha)
                    a0 = (a + 1.0) + (a - 1.0) * cosW0 + twoSqrtAAlpha
                    a1 = -2.0 * ((a - 1.0) + (a + 1.0) * cosW0)
                    a2 = (a + 1.0) + (a - 1.0) * cosW0 - twoSqrtAAlpha
                }
                EQ_BAND_COUNT - 1 -> {
                    // High-shelf (W3C Web Audio BiquadFilterNode shelf slope S = 1)
                    val alpha = sinW0 / sqrt(2.0)
                    val twoSqrtAAlpha = 2.0 * sqrt(a) * alpha
                    b0 = a * ((a + 1.0) + (a - 1.0) * cosW0 + twoSqrtAAlpha)
                    b1 = -2.0 * a * ((a - 1.0) + (a + 1.0) * cosW0)
                    b2 = a * ((a + 1.0) + (a - 1.0) * cosW0 - twoSqrtAAlpha)
                    a0 = (a + 1.0) - (a - 1.0) * cosW0 + twoSqrtAAlpha
                    a1 = 2.0 * ((a - 1.0) - (a + 1.0) * cosW0)
                    a2 = (a + 1.0) - (a - 1.0) * cosW0 - twoSqrtAAlpha
                }
                else -> {
                    // Peaking EQ (Q = 1.4)
                    val alpha = sinW0 / (2.0 * EQ_PEAKING_Q)
                    b0 = 1.0 + alpha * a
                    b1 = -2.0 * cosW0
                    b2 = 1.0 - alpha * a
                    a0 = 1.0 + alpha / a
                    a1 = -2.0 * cosW0
                    a2 = 1.0 - alpha / a
                }
            }
            eqB0[b] = b0 / a0
            eqB1[b] = b1 / a0
            eqB2[b] = b2 / a0
            eqA1[b] = a1 / a0
            eqA2[b] = a2 / a0
        }
    }

    private fun readSample(buffer: ByteBuffer): Double {
        return when (inputEncoding) {
            C.ENCODING_PCM_FLOAT -> {
                val v = buffer.float.toDouble()
                if (v.isFinite()) v else 0.0
            }
            C.ENCODING_PCM_16BIT -> buffer.short / 32768.0
            C.ENCODING_PCM_24BIT -> {
                val b0 = buffer.get().toInt() and 0xFF
                val b1 = buffer.get().toInt() and 0xFF
                val b2 = buffer.get().toInt()
                val sample = (b2 shl 16) or (b1 shl 8) or b0
                sample / 8388608.0
            }
            C.ENCODING_PCM_24BIT_BIG_ENDIAN -> {
                val b2 = buffer.get().toInt()
                val b1 = buffer.get().toInt() and 0xFF
                val b0 = buffer.get().toInt() and 0xFF
                val sample = (b2 shl 16) or (b1 shl 8) or b0
                sample / 8388608.0
            }
            C.ENCODING_PCM_32BIT -> {
                val b0 = buffer.get().toInt() and 0xFF
                val b1 = buffer.get().toInt() and 0xFF
                val b2 = buffer.get().toInt() and 0xFF
                val b3 = buffer.get().toInt()
                val sample = (b3 shl 24) or (b2 shl 16) or (b1 shl 8) or b0
                sample / 2147483648.0
            }
            C.ENCODING_PCM_32BIT_BIG_ENDIAN -> {
                val b3 = buffer.get().toInt()
                val b2 = buffer.get().toInt() and 0xFF
                val b1 = buffer.get().toInt() and 0xFF
                val b0 = buffer.get().toInt() and 0xFF
                val sample = (b3 shl 24) or (b2 shl 16) or (b1 shl 8) or b0
                sample / 2147483648.0
            }
            else -> 0.0
        }
    }

    private fun bytesPerInputSample(): Int = when (inputEncoding) {
        C.ENCODING_PCM_16BIT -> 2
        C.ENCODING_PCM_24BIT, C.ENCODING_PCM_24BIT_BIG_ENDIAN -> 3
        else -> 4
    }

    override fun queueInput(inputBuffer: ByteBuffer) {
        val remaining = inputBuffer.remaining()
        if (remaining == 0) return

        val c = config
        val drc = c.drcEnabled
        val baseGainDb = c.totalGainDb
        val gainDb = baseGainDb + if (drc) DRC_MAKEUP_GAIN_DB else 0.0
        val eqActive = c.eqActive
        val bypass = !drc && !eqActive && abs(gainDb) < 0.05

        val inBytesPerSample = bytesPerInputSample()
        val inBytesPerFrame = inBytesPerSample * channelCount
        val frameCount = remaining / inBytesPerFrame
        if (frameCount == 0) return

        val outFloatPcm = outputEncoding == C.ENCODING_PCM_FLOAT
        val outBytesPerSample = if (outFloatPcm) 4 else 2
        val outBytesPerFrame = outBytesPerSample * channelCount

        if (bypass && inputEncoding == outputEncoding) {
            if (ringFilled > 0) {
                // Drain buffered lookahead frames smoothly before passing through raw input
                val outputBuffer = replaceOutputBuffer(ringFilled * outBytesPerFrame + remaining)
                drainRingBufferInto(outputBuffer, outFloatPcm)
                resetDspState()
                outputBuffer.put(inputBuffer)
                outputBuffer.flip()
                return
            }
            val outputBuffer = replaceOutputBuffer(remaining)
            outputBuffer.put(inputBuffer)
            outputBuffer.flip()
            return
        }

        if (bypass) {
            // Format conversion only (e.g., 24-bit/32-bit -> float) with zero DSP
            val outputBuffer = replaceOutputBuffer(ringFilled * outBytesPerFrame + frameCount * outBytesPerFrame)
            if (ringFilled > 0) {
                drainRingBufferInto(outputBuffer, outFloatPcm)
                resetDspState()
            }
            for (f in 0 until frameCount) {
                for (ch in 0 until channelCount) {
                    writeSample(outputBuffer, readSample(inputBuffer), outFloatPcm)
                }
            }
            outputBuffer.flip()
            return
        }

        updateEqCoefficientsIfNeeded(c)

        val useHpf = drc || gainDb > 0.05
        val useLimiter = drc || gainDb > 0.05 || c.hasPositiveEqBoost
        val targetLinearGain = 10.0.pow(gainDb / 20.0)
        if (!gainInitialized) {
            smoothedLinearGain = targetLinearGain
            gainInitialized = true
        }
        val useBoostLeveler = !drc && baseGainDb > BOOST_LEVELER_MIN_GAIN_DB
        val useComp = drc || useBoostLeveler
        val compThresholdDb = if (drc) DRC_THRESHOLD_DB else LEVELER_THRESHOLD_DB
        val compKneeDb = if (drc) DRC_KNEE_DB else LEVELER_KNEE_DB
        val compHalfKnee = compKneeDb * 0.5
        val compSlope = 1.0 - (1.0 / if (drc) DRC_RATIO else LEVELER_RATIO)
        val compAttack = if (drc) drcAttackCoeff else levelerAttackCoeff
        val compRelease = if (drc) drcReleaseCoeff else levelerReleaseCoeff

        val framesToEmit = if (useLimiter) {
            max(0, (ringFilled + frameCount) - lookaheadFrames)
        } else {
            ringFilled + frameCount
        }
        val outputBuffer = replaceOutputBuffer(framesToEmit * outBytesPerFrame)

        if (!useLimiter && ringFilled > 0) {
            drainRingBufferInto(outputBuffer, outFloatPcm)
            ringFilled = 0
            ringPos = 0
            dequeHead = 0
            dequeTail = 0
            dequeSize = 0
            limiterGain = 1.0
        }

        for (f in 0 until frameCount) {
            var framePeak = 0.0

            // 1. Read frame, apply optional 80 Hz HPF, then optional 5-band pre-limiter EQ
            for (ch in 0 until channelCount) {
                var sample = readSample(inputBuffer)
                if (useHpf) {
                    val filtered = hpfB0 * sample + hpfB1 * hpfX1[ch] + hpfB2 * hpfX2[ch] -
                        hpfA1 * hpfY1[ch] - hpfA2 * hpfY2[ch]
                    hpfX2[ch] = hpfX1[ch]
                    hpfX1[ch] = sample
                    hpfY2[ch] = hpfY1[ch]
                    hpfY1[ch] = filtered
                    sample = filtered
                }
                if (eqActive) {
                    for (b in 0 until EQ_BAND_COUNT) {
                        if (!eqBandEnabled[b]) continue
                        val x1Arr = eqX1[b]
                        val x2Arr = eqX2[b]
                        val y1Arr = eqY1[b]
                        val y2Arr = eqY2[b]
                        val y = eqB0[b] * sample + eqB1[b] * x1Arr[ch] + eqB2[b] * x2Arr[ch] -
                            eqA1[b] * y1Arr[ch] - eqA2[b] * y2Arr[ch]
                        x2Arr[ch] = x1Arr[ch]
                        x1Arr[ch] = sample
                        y2Arr[ch] = y1Arr[ch]
                        y1Arr[ch] = y
                        sample = y
                    }
                }
                frameScratch[ch] = sample
                val absSample = abs(sample)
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
            } else if (envelope > 0.0) {
                envelope *= drcReleaseCoeff
                if (envelope < 1e-7) envelope = 0.0
            }

            // 3. Apply smoothed combined dynamics + makeup/boost gain and track post-gain peak
            smoothedLinearGain = gainSmoothCoeff * smoothedLinearGain + (1.0 - gainSmoothCoeff) * targetLinearGain
            val totalLinear = compLinearGain * smoothedLinearGain
            var postGainPeak = 0.0
            for (ch in 0 until channelCount) {
                val boosted = frameScratch[ch] * totalLinear
                frameScratch[ch] = boosted
                val absBoosted = abs(boosted)
                if (absBoosted > postGainPeak) postGainPeak = absBoosted
            }

            if (!useLimiter) {
                for (ch in 0 until channelCount) {
                    val outSample = sanitizeClamp(frameScratch[ch])
                    writeSample(outputBuffer, outSample, outFloatPcm)
                }
                frameCounter++
                continue
            }

            // 4. Push post-gain peak into O(1) sliding-window max deque (keep emitted frame valid)
            val ringOffset = ringPos * channelCount
            if (ringFilled < lookaheadFrames) {
                pushDequePeak(frameCounter, postGainPeak)
                for (ch in 0 until channelCount) {
                    ringBuffer[ringOffset + ch] = frameScratch[ch]
                }
                ringFilled++
            } else {
                val emittedIndex = frameCounter - lookaheadFrames
                expireDeque(emittedIndex)
                pushDequePeak(frameCounter, postGainPeak)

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
                    val outSample = sanitizeClamp(ringBuffer[ringOffset + ch] * appliedGain)
                    writeSample(outputBuffer, outSample, outFloatPcm)
                    ringBuffer[ringOffset + ch] = frameScratch[ch]
                }
            }

            ringPos = (ringPos + 1) % lookaheadFrames
            frameCounter++
        }

        outputBuffer.flip()
    }

    private fun drainRingBufferInto(outputBuffer: ByteBuffer, outFloatPcm: Boolean) {
        var readPos = (ringPos - ringFilled + lookaheadFrames) % lookaheadFrames
        val framesToDrain = ringFilled
        val firstEmittedIndex = frameCounter - framesToDrain
        for (f in 0 until framesToDrain) {
            expireDeque(firstEmittedIndex + f)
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
                val outSample = sanitizeClamp(ringBuffer[ringOffset + ch] * appliedGain)
                writeSample(outputBuffer, outSample, outFloatPcm)
            }
            readPos = (readPos + 1) % lookaheadFrames
            frameCounter++
        }
    }

    override fun onQueueEndOfStream() {
        if (ringFilled == 0) return

        val outFloatPcm = outputEncoding == C.ENCODING_PCM_FLOAT
        val outBytesPerSample = if (outFloatPcm) 4 else 2
        val outBytesPerFrame = outBytesPerSample * channelCount
        val outputBuffer = replaceOutputBuffer(ringFilled * outBytesPerFrame)

        drainRingBufferInto(outputBuffer, outFloatPcm)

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
        while (dequeSize > 0 && dequeIndices[dequeHead] < minValidIndex) {
            dequeHead = (dequeHead + 1) % dequeCapacity
            dequeSize--
        }
    }

    private fun sanitizeClamp(sample: Double): Double =
        if (sample.isFinite()) min(1.0, max(-1.0, sample)) else 0.0

    private fun writeSample(buffer: ByteBuffer, clamped: Double, isFloatPcm: Boolean) {
        val safe = sanitizeClamp(clamped)
        if (isFloatPcm) {
            buffer.putFloat(safe.toFloat())
        } else {
            buffer.putShort((safe * 32767.0).toInt().toShort())
        }
    }

    companion object {
        const val TARGET_LOUDNESS_LUFS = -16.0
        const val MIN_AUTO_GAIN_DB = -6.0
        const val MAX_AUTO_GAIN_DB = 18.0

        const val HPF_CUTOFF_HZ = 80.0

        const val EQ_BAND_COUNT = 5
        const val EQ_PEAKING_Q = 1.4
        val EQ_BAND_FREQS_HZ = doubleArrayOf(60.0, 230.0, 910.0, 3600.0, 14000.0)

        /** 1:1 parity with web/src/lib/audio-eq.ts EQ_PRESETS. */
        val EQ_PRESET_BANDS: Map<String, List<Float>> = mapOf(
            "off" to listOf(0f, 0f, 0f, 0f, 0f),
            "vocal_clarity" to listOf(-2f, 0f, 2f, 1f, -1f),
            "reduce_bass" to listOf(-6f, -3f, 0f, 1f, 0f),
            "treble_boost" to listOf(0f, 0f, 1f, 3f, 5f),
            "warm" to listOf(2f, 2f, 0f, -1f, -2f),
        )

        fun resolveEqPresetBands(preset: String, customBands: List<Float>): List<Float> {
            if (preset == "custom") {
                return if (customBands.size == EQ_BAND_COUNT) {
                    customBands.map { if (it.isFinite()) it.coerceIn(-12f, 12f) else 0f }
                } else {
                    listOf(0f, 0f, 0f, 0f, 0f)
                }
            }
            return EQ_PRESET_BANDS[preset] ?: listOf(0f, 0f, 0f, 0f, 0f)
        }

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

        const val GAIN_SMOOTH_SEC = 0.005

        const val LIMITER_LOOKAHEAD_SEC = 0.004
        const val LIMITER_ATTACK_SEC = 0.0015
        const val LIMITER_RELEASE_SEC = 0.080
        const val LIMITER_CEILING = 0.89125 // -1.0 dBFS, matching Web Audio limiter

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

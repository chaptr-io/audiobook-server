package com.audiobookserver.app.media

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.PowerManager
import android.os.SystemClock
import kotlin.math.sqrt

enum class ShakeIntensity(val key: String, val sliderValue: Int, val thresholdG: Float) {
    LIGHT("light", 20, 0.95f),
    MEDIUM("medium", 50, 1.45f),
    STRONG("strong", 80, 2.15f);

    companion object {
        const val DEFAULT_VALUE = 50
        const val MIN_THRESHOLD_G = 0.55f
        const val MAX_THRESHOLD_G = 2.65f

        fun normalize(raw: Any?): Int = when (raw) {
            is Number -> raw.toInt().coerceIn(0, 100)
            else -> DEFAULT_VALUE
        }

        /**
         * Maps 0..100 slider intensity piecewise-linearly to G-force threshold,
         * preserving exact Light (20 -> 0.95g), Medium (50 -> 1.45g), and Strong (80 -> 2.15g) values.
         */
        fun thresholdGFor(intensity: Int): Float {
            val v = intensity.coerceIn(0, 100)
            return when {
                v <= LIGHT.sliderValue -> {
                    val t = v.toFloat() / LIGHT.sliderValue
                    MIN_THRESHOLD_G + t * (LIGHT.thresholdG - MIN_THRESHOLD_G)
                }
                v <= MEDIUM.sliderValue -> {
                    val t = (v - LIGHT.sliderValue).toFloat() / (MEDIUM.sliderValue - LIGHT.sliderValue)
                    LIGHT.thresholdG + t * (MEDIUM.thresholdG - LIGHT.thresholdG)
                }
                v <= STRONG.sliderValue -> {
                    val t = (v - MEDIUM.sliderValue).toFloat() / (STRONG.sliderValue - MEDIUM.sliderValue)
                    MEDIUM.thresholdG + t * (STRONG.thresholdG - MEDIUM.thresholdG)
                }
                else -> {
                    val t = (v - STRONG.sliderValue).toFloat() / (100 - STRONG.sliderValue)
                    STRONG.thresholdG + t * (MAX_THRESHOLD_G - STRONG.thresholdG)
                }
            }
        }

        fun labelFor(intensity: Int): String {
            val v = intensity.coerceIn(0, 100)
            return when {
                v <= 15 -> "Very light"
                v <= 35 -> "Light"
                v <= 65 -> "Medium"
                v <= 85 -> "Strong"
                else -> "Very strong"
            }
        }
    }
}

/**
 * Pure-Kotlin shake detection logic using a gravity high-pass filter and multi-peak windowing
 * so gentle movement or a single accidental bump does not trigger a reset.
 */
class ShakeDetectorLogic(
    private var peakThresholdG: Float = ShakeIntensity.MEDIUM.thresholdG,
    private val requiredPeaks: Int = 2,
    private val peakWindowMs: Long = 600L,
    private val minPeakSpacingMs: Long = 80L,
    private val cooldownMs: Long = 2000L,
) {
    private var initialized = false
    private var gx = 0f
    private var gy = 0f
    private var gz = 0f
    private var peakCount = 0
    private var firstPeakMs = 0L
    private var lastPeakMs = 0L
    private var lastTriggerMs = Long.MIN_VALUE

    fun setIntensity(intensity: ShakeIntensity) {
        peakThresholdG = intensity.thresholdG
    }

    fun setIntensity(intensity: Int) {
        peakThresholdG = ShakeIntensity.thresholdGFor(intensity)
    }

        private var lastSampleMs: Long = Long.MIN_VALUE

    fun reset() {
        initialized = false
        lastSampleMs = Long.MIN_VALUE
        gx = 0f
        gy = 0f
        gz = 0f
        peakCount = 0
        firstPeakMs = 0L
        lastPeakMs = 0L
        lastTriggerMs = Long.MIN_VALUE
    }

    fun onSample(ax: Float, ay: Float, az: Float, timestampMs: Long): Boolean {
        if (!initialized) {
            gx = ax
            gy = ay
            gz = az
            lastSampleMs = timestampMs
            initialized = true
            return false
        }

        val dtSec = if (lastSampleMs != Long.MIN_VALUE && timestampMs > lastSampleMs) {
            (timestampMs - lastSampleMs).coerceIn(1L, 500L) / 1000f
        } else {
            0.06f
        }
        lastSampleMs = timestampMs
        val alpha = GRAVITY_FILTER_TAU_SEC / (GRAVITY_FILTER_TAU_SEC + dtSec)
        gx = alpha * gx + (1f - alpha) * ax
        gy = alpha * gy + (1f - alpha) * ay
        gz = alpha * gz + (1f - alpha) * az

        val lx = ax - gx
        val ly = ay - gy
        val lz = az - gz
        val linearG = sqrt(lx * lx + ly * ly + lz * lz) / GRAVITY_EARTH

        if (lastTriggerMs != Long.MIN_VALUE && timestampMs - lastTriggerMs < cooldownMs) {
            return false
        }

        if (linearG < peakThresholdG) {
            return false
        }

        if (peakCount > 0 && timestampMs - lastPeakMs < minPeakSpacingMs) {
            return false
        }

        if (peakCount == 0 || timestampMs - firstPeakMs > peakWindowMs) {
            peakCount = 1
            firstPeakMs = timestampMs
            lastPeakMs = timestampMs
            return false
        }

        peakCount += 1
        lastPeakMs = timestampMs
        if (peakCount >= requiredPeaks) {
            peakCount = 0
            firstPeakMs = 0L
            lastPeakMs = 0L
            lastTriggerMs = timestampMs
            return true
        }
        return false
    }

    companion object {
        private const val GRAVITY_EARTH = 9.80665f
        private const val GRAVITY_FILTER_TAU_SEC = 0.25f
    }
}

/**
 * Monitors the accelerometer even while the screen is off (via PARTIAL_WAKE_LOCK and
 * zero-latency sensor reporting) while active playback + timed sleep timer are running.
 */
class AndroidShakeDetector internal constructor(
    private val sensorManager: SensorManager?,
    private val accelerometer: Sensor?,
    private val wakeLock: PowerManager.WakeLock?,
    private val onShake: () -> Unit,
    private val nowElapsedMs: () -> Long = { SystemClock.elapsedRealtime() },
) : SensorEventListener {

    constructor(
        context: Context,
        onShake: () -> Unit,
    ) : this(
        sensorManager = context.getSystemService(Context.SENSOR_SERVICE) as? SensorManager,
        accelerometer = (context.getSystemService(Context.SENSOR_SERVICE) as? SensorManager)
            ?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER),
        wakeLock = (context.getSystemService(Context.POWER_SERVICE) as? PowerManager)
            ?.newWakeLock(
                PowerManager.PARTIAL_WAKE_LOCK,
                "AudiobookServer:ShakeSleepTimer",
            )?.apply {
                setReferenceCounted(false)
            },
        onShake = onShake,
    )

    private val logic = ShakeDetectorLogic()
    private var running = false
    private var wakeLockExpiresAtElapsedMs: Long = Long.MIN_VALUE

    fun setIntensity(intensity: Int) {
        logic.setIntensity(intensity)
    }

    fun start(timeoutMs: Long = DEFAULT_WAKE_LOCK_TIMEOUT_MS) {
        val sensor = accelerometer ?: return
        val sm = sensorManager ?: return
        val safeTimeoutMs = timeoutMs.coerceIn(MIN_WAKE_LOCK_TIMEOUT_MS, MAX_WAKE_LOCK_TIMEOUT_MS)
        val desiredDeadlineMs = nowElapsedMs() + safeTimeoutMs
        if (running) {
            // Non-reference-counted WakeLock: only re-acquire when the sleep timer deadline is
            // actually extended (e.g., reset/increased by >30s), avoiding redundant IPC every 500ms tick.
            if (shouldReacquireWakeLock(desiredDeadlineMs, wakeLockExpiresAtElapsedMs)) {
                runCatching { wakeLock?.acquire(safeTimeoutMs) }
                wakeLockExpiresAtElapsedMs = desiredDeadlineMs
            }
            return
        }
        logic.reset()
        runCatching { wakeLock?.acquire(safeTimeoutMs) }
        val registered = runCatching {
            sm.registerListener(
                this,
                sensor,
                SensorManager.SENSOR_DELAY_UI,
                SENSOR_BATCH_LATENCY_US,
            )
        }.getOrDefault(false)
        if (!registered) {
            runCatching {
                if (wakeLock?.isHeld == true) {
                    wakeLock.release()
                }
            }
            wakeLockExpiresAtElapsedMs = Long.MIN_VALUE
            return
        }
        wakeLockExpiresAtElapsedMs = desiredDeadlineMs
        running = true
    }

    companion object {
        internal const val MIN_WAKE_LOCK_TIMEOUT_MS = 60_000L
        internal const val DEFAULT_WAKE_LOCK_TIMEOUT_MS = 4L * 60L * 60L * 1000L
        internal const val MAX_WAKE_LOCK_TIMEOUT_MS = 12L * 60L * 60L * 1000L
        internal const val WAKE_LOCK_EXTEND_THRESHOLD_MS = 30_000L
        private const val SENSOR_BATCH_LATENCY_US = 100_000

        internal fun shouldReacquireWakeLock(
            desiredDeadlineElapsedMs: Long,
            currentExpiresAtElapsedMs: Long,
        ): Boolean =
            currentExpiresAtElapsedMs == Long.MIN_VALUE ||
                desiredDeadlineElapsedMs > currentExpiresAtElapsedMs + WAKE_LOCK_EXTEND_THRESHOLD_MS
    }

    fun stop() {
        if (!running) return
        running = false
        wakeLockExpiresAtElapsedMs = Long.MIN_VALUE
        sensorManager?.unregisterListener(this)
        runCatching {
            if (wakeLock?.isHeld == true) {
                wakeLock.release()
            }
        }
        logic.reset()
    }

    override fun onSensorChanged(event: SensorEvent?) {
        val ev = event ?: return
        if (ev.sensor.type != Sensor.TYPE_ACCELEROMETER || ev.values.size < 3) return
        val timestampMs = ev.timestamp / 1_000_000L
        if (logic.onSample(ev.values[0], ev.values[1], ev.values[2], timestampMs)) {
            onShake()
        }
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit
}

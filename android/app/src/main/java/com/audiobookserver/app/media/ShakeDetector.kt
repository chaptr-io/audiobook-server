package com.audiobookserver.app.media

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.PowerManager
import kotlin.math.sqrt

enum class ShakeIntensity(val key: String, val sliderValue: Int, val thresholdG: Float) {
    LIGHT("light", 20, 0.95f),
    MEDIUM("medium", 50, 1.45f),
    STRONG("strong", 80, 2.15f);

    companion object {
        const val DEFAULT_VALUE = 50
        const val MIN_THRESHOLD_G = 0.55f
        const val MAX_THRESHOLD_G = 2.65f

        fun fromKey(raw: String?): ShakeIntensity = when (raw) {
            "light" -> LIGHT
            "strong" -> STRONG
            else -> MEDIUM
        }

        fun normalize(raw: Any?): Int = when (raw) {
            is Number -> raw.toInt().coerceIn(0, 100)
            is String -> when (raw.trim().lowercase()) {
                "light" -> LIGHT.sliderValue
                "medium" -> MEDIUM.sliderValue
                "strong" -> STRONG.sliderValue
                else -> raw.trim().toDoubleOrNull()?.toInt()?.coerceIn(0, 100) ?: DEFAULT_VALUE
            }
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

    fun reset() {
        initialized = false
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
            initialized = true
            return false
        }

        val alpha = 0.8f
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
    }
}

/**
 * Monitors the accelerometer even while the screen is off (via PARTIAL_WAKE_LOCK and
 * zero-latency sensor reporting) while active playback + timed sleep timer are running.
 */
class AndroidShakeDetector(
    context: Context,
    private val onShake: () -> Unit,
) : SensorEventListener {

    private val sensorManager = context.getSystemService(Context.SENSOR_SERVICE) as? SensorManager
    private val accelerometer: Sensor? = sensorManager?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
    private val powerManager = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
    private val wakeLock: PowerManager.WakeLock? = powerManager?.newWakeLock(
        PowerManager.PARTIAL_WAKE_LOCK,
        "AudiobookServer:ShakeSleepTimer",
    )?.apply {
        setReferenceCounted(false)
    }

    private val logic = ShakeDetectorLogic()
    private var running = false

    fun setIntensity(intensity: Int) {
        logic.setIntensity(intensity)
    }

    fun setIntensity(intensityKey: String?) {
        logic.setIntensity(ShakeIntensity.normalize(intensityKey))
    }

    fun start() {
        if (running || accelerometer == null || sensorManager == null) return
        running = true
        logic.reset()
        runCatching { wakeLock?.acquire(4L * 60L * 60L * 1000L) }
        sensorManager.registerListener(
            this,
            accelerometer,
            SensorManager.SENSOR_DELAY_UI,
            0,
        )
    }

    fun stop() {
        if (!running) return
        running = false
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

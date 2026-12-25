package com.audiobookserver.app.media

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ShakeDetectorTest {

    @Test
    fun `stationary gravity and gentle movement do not trigger shake`() {
        val detector = ShakeDetectorLogic()
        var t = 1_000L
        for (i in 0 until 20) {
            assertFalse(detector.onSample(0f, 0f, 9.81f, t))
            t += 20L
        }
        // Gentle movement (< threshold)
        assertFalse(detector.onSample(1.5f, 0.5f, 10.2f, t))
        assertFalse(detector.onSample(-1.2f, 0.4f, 9.6f, t + 100L))
    }

    @Test
    fun `single bump does not trigger shake`() {
        val detector = ShakeDetectorLogic()
        assertFalse(detector.onSample(0f, 0f, 9.81f, 1_000L))
        // One sharp spike only
        assertFalse(detector.onSample(20f, 0f, 9.81f, 1_100L))
        // Settled back down
        assertFalse(detector.onSample(0f, 0f, 9.81f, 1_800L))
    }

    @Test
    fun `two peaks within window trigger shake and respect cooldown`() {
        val detector = ShakeDetectorLogic()
        assertFalse(detector.onSample(0f, 0f, 9.81f, 1_000L))
        // First peak
        assertFalse(detector.onSample(22f, 0f, 9.81f, 1_100L))
        // Second peak 120ms later
        assertTrue(detector.onSample(-22f, 0f, 9.81f, 1_220L))

        // During 2000ms cooldown, further shakes should not trigger
        assertFalse(detector.onSample(24f, 0f, 9.81f, 1_500L))
        assertFalse(detector.onSample(-24f, 0f, 9.81f, 1_650L))

        // After cooldown expires, another two-peak shake triggers again
        assertFalse(detector.onSample(0f, 0f, 9.81f, 3_300L))
        assertFalse(detector.onSample(24f, 0f, 9.81f, 3_400L))
        assertTrue(detector.onSample(-24f, 0f, 9.81f, 3_520L))
    }

    @Test
    fun `intensity levels adjust required acceleration threshold`() {
        // Gentle ~1.1g shake: triggers on LIGHT, does not trigger on STRONG
        val lightDetector = ShakeDetectorLogic()
        lightDetector.setIntensity(ShakeIntensity.LIGHT)
        assertFalse(lightDetector.onSample(0f, 0f, 9.81f, 1_000L))
        assertFalse(lightDetector.onSample(15f, 0f, 9.81f, 1_100L))
        assertTrue(lightDetector.onSample(-15f, 0f, 9.81f, 1_220L))

        val strongDetector = ShakeDetectorLogic()
        strongDetector.setIntensity(ShakeIntensity.STRONG)
        assertFalse(strongDetector.onSample(0f, 0f, 9.81f, 1_000L))
        assertFalse(strongDetector.onSample(15f, 0f, 9.81f, 1_100L))
        assertFalse(strongDetector.onSample(-15f, 0f, 9.81f, 1_220L))

        // Vigorous ~2.5g shake triggers on STRONG
        assertFalse(strongDetector.onSample(0f, 0f, 9.81f, 2_000L))
        assertFalse(strongDetector.onSample(30f, 0f, 9.81f, 2_100L))
        assertTrue(strongDetector.onSample(-30f, 0f, 9.81f, 2_220L))
    }

    @Test
    fun `numeric slider intensity clamps range and maps thresholds smoothly`() {
        assertEquals(65, ShakeIntensity.normalize(65))
        assertEquals(0, ShakeIntensity.normalize(-5))
        assertEquals(100, ShakeIntensity.normalize(150))
        assertEquals(50, ShakeIntensity.normalize("light"))
        assertEquals(50, ShakeIntensity.normalize(null))

        assertEquals(0.55f, ShakeIntensity.thresholdGFor(0), 0.001f)
        assertEquals(0.95f, ShakeIntensity.thresholdGFor(20), 0.001f)
        assertEquals(1.45f, ShakeIntensity.thresholdGFor(50), 0.001f)
        assertEquals(2.15f, ShakeIntensity.thresholdGFor(80), 0.001f)
        assertEquals(2.65f, ShakeIntensity.thresholdGFor(100), 0.001f)

        // Midpoint between Light (20) and Medium (50) is 35 -> 1.20g
        assertEquals(1.20f, ShakeIntensity.thresholdGFor(35), 0.001f)
    }

    @Test
    fun `resolves local vs network wake mode and scoped shake wake lock timeout`() {
        assertEquals(androidx.media3.common.C.WAKE_MODE_LOCAL, resolveExoPlayerWakeMode(allLocalFiles = true))
        assertEquals(androidx.media3.common.C.WAKE_MODE_NETWORK, resolveExoPlayerWakeMode(allLocalFiles = false))
        assertEquals(10L * 60L * 1000L, computeShakeWakeLockTimeoutMs(remainingSleepSec = null))
        assertEquals((300L + 120L) * 1000L, computeShakeWakeLockTimeoutMs(remainingSleepSec = 300))
    }

    @Test
    fun `AndroidShakeDetector throttles WakeLock re-acquires on shrinking ticks and re-acquires on extension over 30s`() {
        val sensorManager = io.mockk.mockk<android.hardware.SensorManager>(relaxed = true)
        val sensor = io.mockk.mockk<android.hardware.Sensor>(relaxed = true)
        val wakeLock = io.mockk.mockk<android.os.PowerManager.WakeLock>(relaxed = true)
        io.mockk.every {
            sensorManager.registerListener(any<android.hardware.SensorEventListener>(), sensor, any<Int>(), any<Int>())
        } returns true
        io.mockk.every { wakeLock.isHeld } returns true

        var nowMs = 1_000L
        val detector = AndroidShakeDetector(
            sensorManager = sensorManager,
            accelerometer = sensor,
            wakeLock = wakeLock,
            onShake = {},
            nowElapsedMs = { nowMs },
        )

        // Initial start with 5 min remaining (+2 min buffer = 420s -> expires at 421_000ms)
        detector.start(timeoutMs = 420_000L)
        io.mockk.verify(exactly = 1) { wakeLock.acquire(420_000L) }

        // Simulate 20 ticker ticks (500ms each) as sleep timer counts down: deadline stays <= 421_000ms
        var remainingMs = 420_000L
        repeat(20) {
            nowMs += 500L
            remainingMs -= 500L
            detector.start(timeoutMs = remainingMs)
        }
        io.mockk.verify(exactly = 1) { wakeLock.acquire(any<Long>()) }

        // A small jitter/bump under 30s must NOT re-acquire WakeLock
        detector.start(timeoutMs = remainingMs + 25_000L)
        io.mockk.verify(exactly = 1) { wakeLock.acquire(any<Long>()) }

        // Extending/resetting sleep timer by >30s DOES re-acquire WakeLock once
        detector.start(timeoutMs = remainingMs + 60_000L)
        io.mockk.verify(exactly = 2) { wakeLock.acquire(any<Long>()) }

        // Further shrinking ticks after extension stay throttled
        nowMs += 1_000L
        detector.start(timeoutMs = remainingMs + 59_000L)
        io.mockk.verify(exactly = 2) { wakeLock.acquire(any<Long>()) }

        // Stopping resets deadline so a fresh start acquires again
        detector.stop()
        io.mockk.verify(exactly = 1) { wakeLock.release() }
        detector.start(timeoutMs = 300_000L)
        io.mockk.verify(exactly = 3) { wakeLock.acquire(any<Long>()) }
    }
}

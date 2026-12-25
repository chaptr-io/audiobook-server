package com.audiobookserver.app.data

import android.content.SharedPreferences
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PlayerPreferencesStoreTest {

    private class FakeSharedPreferences : SharedPreferences {
        private val values = mutableMapOf<String, Any?>()

        override fun getAll(): MutableMap<String, *> = values.toMutableMap()
        override fun getString(key: String?, defValue: String?): String? = values[key] as? String ?: defValue
        @Suppress("UNCHECKED_CAST")
        override fun getStringSet(key: String?, defValues: MutableSet<String>?): MutableSet<String>? =
            values[key] as? MutableSet<String> ?: defValues
        override fun getInt(key: String?, defValue: Int): Int = values[key] as? Int ?: defValue
        override fun getLong(key: String?, defValue: Long): Long = values[key] as? Long ?: defValue
        override fun getFloat(key: String?, defValue: Float): Float = values[key] as? Float ?: defValue
        override fun getBoolean(key: String?, defValue: Boolean): Boolean = values[key] as? Boolean ?: defValue
        override fun contains(key: String?): Boolean = values.containsKey(key)
        override fun edit(): SharedPreferences.Editor = Editor(values)
        override fun registerOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener?) {}
        override fun unregisterOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener?) {}

        private class Editor(private val target: MutableMap<String, Any?>) : SharedPreferences.Editor {
            private val pending = mutableMapOf<String, Any?>()
            private val removals = mutableSetOf<String>()
            private var clearAll = false

            override fun putString(key: String?, value: String?) = apply { if (key != null) pending[key] = value }
            override fun putStringSet(key: String?, values: MutableSet<String>?) = apply { if (key != null) pending[key] = values }
            override fun putInt(key: String?, value: Int) = apply { if (key != null) pending[key] = value }
            override fun putLong(key: String?, value: Long) = apply { if (key != null) pending[key] = value }
            override fun putFloat(key: String?, value: Float) = apply { if (key != null) pending[key] = value }
            override fun putBoolean(key: String?, value: Boolean) = apply { if (key != null) pending[key] = value }
            override fun remove(key: String?) = apply { if (key != null) removals.add(key) }
            override fun clear() = apply { clearAll = true }
            override fun commit(): Boolean {
                apply()
                return true
            }
            override fun apply() {
                if (clearAll) target.clear()
                removals.forEach { target.remove(it) }
                pending.forEach { (k, v) -> if (v == null) target.remove(k) else target[k] = v }
            }
        }
    }

    @Test
    fun writeSyncedPlayerPreferences_preservesShakeWindowZeroAndExtendedRange() {
        val prefs = FakeSharedPreferences()
        val store = PlayerPreferencesStore { prefs }

        // Regression: shakeToResetWindowSec == 0 ("anytime") must not be clamped to 15
        store.writeSyncedPlayerPreferences(PlayerPreferencesDto(shakeToResetWindowSec = 0))
        assertEquals(0, store.shakeToResetWindowSec)
        assertEquals(0, store.readPlayerPreferencesDto().shakeToResetWindowSec)

        // Regression: values > 300 (up to 3600) must not be truncated to 300
        store.writeSyncedPlayerPreferences(PlayerPreferencesDto(shakeToResetWindowSec = 900))
        assertEquals(900, store.shakeToResetWindowSec)
        assertEquals(900, store.readPlayerPreferencesDto().shakeToResetWindowSec)

        // Values below 5 (but > 0) clamp to 5; values above 3600 clamp to 3600
        store.writeSyncedPlayerPreferences(PlayerPreferencesDto(shakeToResetWindowSec = 2))
        assertEquals(5, store.shakeToResetWindowSec)

        store.writeSyncedPlayerPreferences(PlayerPreferencesDto(shakeToResetWindowSec = 9999))
        assertEquals(3600, store.shakeToResetWindowSec)
    }

    @Test
    fun writeSyncedPlayerPreferences_roundTripsFieldsAndNullLoudnessReset() {
        val prefs = FakeSharedPreferences()
        val store = PlayerPreferencesStore { prefs }

        val input = PlayerPreferencesDto(
            useChapterTrack = false,
            showChapterSkipButtons = true,
            rewindSec = 10,
            forwardSec = 45,
            longRewindSec = 600,
            longForwardSec = 900,
            smartRewindEnabled = true,
            smartRewindMaxSec = 45,
            autoNormalizeEnabled = false,
            drcEnabled = true,
            shakeToResetSleepTimer = true,
            shakeToResetIntensity = 75,
            shakeToResetWindowSec = 120,
            sleepTimerResetToneEnabled = false,
            sleepTimerResetTonePreset = "soft_chime",
            sleepTimerResetToneLoudness = 80,
            sleepTimerResetToneDuckPercent = 50,
            sleepTimerWarningToneEnabled = true,
            sleepTimerWarningLeadSec = 45,
            sleepTimerWarningTonePreset = "soft_chime",
            sleepTimerWarningToneLoudness = 60,
            sleepTimerWarningToneDuckPercent = 30,
            sleepTimerFadeOutEnabled = true,
            sleepTimerFadeOutSec = 20,
            headsetRewindToneEnabled = true,
            headsetRewindTonePreset = "soft_ping",
            headsetRewindToneLoudness = 70,
            headsetRewindToneDuckPercent = 40,
            eqPreset = "vocal_clarity",
            eqBands = listOf(1.5f, -0.5f, 2.0f, 1.0f, 0.0f),
            defaultPlaybackRate = 1.35f,
            defaultVolumeBoostDb = 6,
        )

        store.writeSyncedPlayerPreferences(input)
        val roundTripped = store.readPlayerPreferencesDto()
        assertEquals(input.copy(updatedAt = null), roundTripped)

        // Clearing nullable loudness fields removes stored overrides
        store.writeSyncedPlayerPreferences(
            input.copy(
                sleepTimerResetToneLoudness = null,
                sleepTimerWarningToneLoudness = null,
                headsetRewindToneLoudness = null,
            )
        )
        val cleared = store.readPlayerPreferencesDto()
        assertNull(cleared.sleepTimerResetToneLoudness)
        assertNull(cleared.sleepTimerWarningToneLoudness)
        assertNull(cleared.headsetRewindToneLoudness)
        assertTrue(cleared.drcEnabled)
    }
}

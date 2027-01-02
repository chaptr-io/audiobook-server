package com.audiobookserver.app.data

import android.content.SharedPreferences
import com.audiobookserver.app.media.ShakeIntensity
import com.audiobookserver.app.media.parseEqBands
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

class PlayerPreferencesStore(
    private val prefsProvider: () -> SharedPreferences,
) {
    private val prefs: SharedPreferences
        get() = prefsProvider()

    private fun readRewindSec(): Int = prefs.getInt(KEY_REWIND_SEC, 15).coerceIn(1, 300)

    private val rewindSecFlowLazy = lazy { MutableStateFlow(readRewindSec()) }
    val rewindSecFlow: StateFlow<Int>
        get() = rewindSecFlowLazy.value.asStateFlow()

    var rewindSec: Int
        get() = readRewindSec()
        set(value) {
            val clamped = value.coerceIn(1, 300)
            prefs.edit().putInt(KEY_REWIND_SEC, clamped).apply()
            if (rewindSecFlowLazy.isInitialized()) {
                rewindSecFlowLazy.value.value = clamped
            }
        }

    var forwardSec: Int
        get() = prefs.getInt(KEY_FORWARD_SEC, 15).coerceIn(1, 300)
        set(value) = prefs.edit().putInt(KEY_FORWARD_SEC, value.coerceIn(1, 300)).apply()

    var longRewindSec: Int
        get() = prefs.getInt(KEY_LONG_REWIND_SEC, 300).coerceIn(1, 3600)
        set(value) = prefs.edit().putInt(KEY_LONG_REWIND_SEC, value.coerceIn(1, 3600)).apply()

    var longForwardSec: Int
        get() = prefs.getInt(KEY_LONG_FORWARD_SEC, 300).coerceIn(1, 3600)
        set(value) = prefs.edit().putInt(KEY_LONG_FORWARD_SEC, value.coerceIn(1, 3600)).apply()

    var smartRewindEnabled: Boolean
        get() = prefs.getBoolean(KEY_SMART_REWIND_ENABLED, false)
        set(value) = prefs.edit().putBoolean(KEY_SMART_REWIND_ENABLED, value).apply()

    var smartRewindMaxSec: Int
        get() = prefs.getInt(KEY_SMART_REWIND_MAX_SEC, 30).coerceIn(5, 120)
        set(value) = prefs.edit().putInt(KEY_SMART_REWIND_MAX_SEC, value.coerceIn(5, 120)).apply()

    var autoPlayNextInSeries: Boolean
        get() = prefs.getBoolean(KEY_AUTO_PLAY_NEXT_IN_SERIES, true)
        set(value) = prefs.edit().putBoolean(KEY_AUTO_PLAY_NEXT_IN_SERIES, value).apply()

    var autoPlayNextIncludeDecimals: Boolean
        get() = prefs.getBoolean(KEY_AUTO_PLAY_NEXT_INCLUDE_DECIMALS, true)
        set(value) = prefs.edit().putBoolean(KEY_AUTO_PLAY_NEXT_INCLUDE_DECIMALS, value).apply()

    var useChapterTrack: Boolean
        get() = prefs.getBoolean(KEY_USE_CHAPTER_TRACK, true)
        set(value) = prefs.edit().putBoolean(KEY_USE_CHAPTER_TRACK, value).apply()

    var showChapterSkipButtons: Boolean
        get() = prefs.getBoolean(KEY_SHOW_CHAPTER_SKIP_BUTTONS, false)
        set(value) = prefs.edit().putBoolean(KEY_SHOW_CHAPTER_SKIP_BUTTONS, value).apply()

    var sleepTimerKind: String
        get() = when (prefs.getString(KEY_SLEEP_TIMER_KIND, "off")) {
            "minutes", "end_of_chapter" -> prefs.getString(KEY_SLEEP_TIMER_KIND, "off")!!
            else -> "off"
        }
        set(value) {
            val normalized = if (value == "minutes" || value == "end_of_chapter") value else "off"
            prefs.edit().putString(KEY_SLEEP_TIMER_KIND, normalized).apply()
        }

    var sleepTimerMinutes: Int?
        get() {
            val stored = prefs.getInt(KEY_SLEEP_TIMER_MINUTES, -1)
            return if (stored in 1..720) stored else null
        }
        set(value) {
            if (value == null || value <= 0) {
                prefs.edit().remove(KEY_SLEEP_TIMER_MINUTES).apply()
            } else {
                prefs.edit().putInt(KEY_SLEEP_TIMER_MINUTES, value.coerceIn(1, 720)).apply()
            }
        }

    var sleepTimerDurationSec: Int?
        get() {
            val stored = prefs.getInt(KEY_SLEEP_TIMER_DURATION_SEC, -1)
            return if (stored in 1..(720 * 60)) stored else null
        }
        set(value) {
            if (value == null || value <= 0) {
                prefs.edit().remove(KEY_SLEEP_TIMER_DURATION_SEC).apply()
            } else {
                prefs.edit().putInt(KEY_SLEEP_TIMER_DURATION_SEC, value.coerceIn(1, 720 * 60)).apply()
            }
        }

    var shakeToResetSleepTimer: Boolean
        get() = prefs.getBoolean(KEY_SHAKE_TO_RESET_SLEEP_TIMER, false)
        set(value) = prefs.edit().putBoolean(KEY_SHAKE_TO_RESET_SLEEP_TIMER, value).apply()

    var shakeToResetIntensity: Int
        get() = runCatching {
            prefs.getInt(KEY_SHAKE_TO_RESET_INTENSITY, ShakeIntensity.DEFAULT_VALUE)
        }.getOrElse {
            prefs.getString(KEY_SHAKE_TO_RESET_INTENSITY, null)?.toIntOrNull()
                ?: ShakeIntensity.DEFAULT_VALUE
        }.coerceIn(0, 100)
        set(value) {
            prefs.edit().putInt(KEY_SHAKE_TO_RESET_INTENSITY, value.coerceIn(0, 100)).apply()
        }

    var shakeToResetWindowSec: Int
        get() {
            val stored = prefs.getInt(KEY_SHAKE_TO_RESET_WINDOW_SEC, 0)
            return if (stored <= 0) 0 else stored.coerceIn(5, 3600)
        }
        set(value) {
            val normalized = if (value <= 0) 0 else value.coerceIn(5, 3600)
            prefs.edit().putInt(KEY_SHAKE_TO_RESET_WINDOW_SEC, normalized).apply()
        }

    var sleepTimerResetToneEnabled: Boolean
        get() = prefs.getBoolean(KEY_SLEEP_TIMER_RESET_TONE_ENABLED, true)
        set(value) = prefs.edit().putBoolean(KEY_SLEEP_TIMER_RESET_TONE_ENABLED, value).apply()

    var sleepTimerResetTonePreset: String
        get() = normalizeTonePreset(prefs.getString(KEY_SLEEP_TIMER_RESET_TONE_PRESET, "soft_chime"))
        set(value) = prefs.edit().putString(KEY_SLEEP_TIMER_RESET_TONE_PRESET, normalizeTonePreset(value)).apply()

    var sleepTimerResetToneLoudness: Int?
        get() {
            val stored = prefs.getInt(KEY_SLEEP_TIMER_RESET_TONE_LOUDNESS, -1)
            return if (stored in 0..100) stored else null
        }
        set(value) {
            if (value == null) {
                prefs.edit().remove(KEY_SLEEP_TIMER_RESET_TONE_LOUDNESS).apply()
            } else {
                prefs.edit().putInt(KEY_SLEEP_TIMER_RESET_TONE_LOUDNESS, value.coerceIn(0, 100)).apply()
            }
        }

    var sleepTimerWarningToneEnabled: Boolean
        get() = prefs.getBoolean(KEY_SLEEP_TIMER_WARNING_TONE_ENABLED, false)
        set(value) = prefs.edit().putBoolean(KEY_SLEEP_TIMER_WARNING_TONE_ENABLED, value).apply()

    var sleepTimerWarningLeadSec: Int
        get() = prefs.getInt(KEY_SLEEP_TIMER_WARNING_LEAD_SEC, 30).coerceIn(5, 3600)
        set(value) = prefs.edit().putInt(KEY_SLEEP_TIMER_WARNING_LEAD_SEC, value.coerceIn(5, 3600)).apply()

    var sleepTimerWarningTonePreset: String
        get() = normalizeTonePreset(prefs.getString(KEY_SLEEP_TIMER_WARNING_TONE_PRESET, "soft_chime"))
        set(value) = prefs.edit().putString(KEY_SLEEP_TIMER_WARNING_TONE_PRESET, normalizeTonePreset(value)).apply()

    var sleepTimerWarningToneLoudness: Int?
        get() {
            val stored = prefs.getInt(KEY_SLEEP_TIMER_WARNING_TONE_LOUDNESS, -1)
            return if (stored in 0..100) stored else null
        }
        set(value) {
            if (value == null) {
                prefs.edit().remove(KEY_SLEEP_TIMER_WARNING_TONE_LOUDNESS).apply()
            } else {
                prefs.edit().putInt(KEY_SLEEP_TIMER_WARNING_TONE_LOUDNESS, value.coerceIn(0, 100)).apply()
            }
        }

    var headsetRewindToneEnabled: Boolean
        get() = prefs.getBoolean(KEY_HEADSET_REWIND_TONE_ENABLED, false)
        set(value) = prefs.edit().putBoolean(KEY_HEADSET_REWIND_TONE_ENABLED, value).apply()

    var headsetRewindTonePreset: String
        get() = normalizeSingleTonePreset(prefs.getString(KEY_HEADSET_REWIND_TONE_PRESET, "soft_ping"))
        set(value) = prefs.edit().putString(KEY_HEADSET_REWIND_TONE_PRESET, normalizeSingleTonePreset(value)).apply()

    var headsetRewindToneLoudness: Int?
        get() {
            val stored = prefs.getInt(KEY_HEADSET_REWIND_TONE_LOUDNESS, -1)
            return if (stored in 0..100) stored else null
        }
        set(value) {
            if (value == null) {
                prefs.edit().remove(KEY_HEADSET_REWIND_TONE_LOUDNESS).apply()
            } else {
                prefs.edit().putInt(KEY_HEADSET_REWIND_TONE_LOUDNESS, value.coerceIn(0, 100)).apply()
            }
        }

    var sleepTimerResetToneDuckPercent: Int
        get() = prefs.getInt(KEY_SLEEP_TIMER_RESET_TONE_DUCK_PERCENT, 0).coerceIn(0, 100)
        set(value) = prefs.edit()
            .putInt(KEY_SLEEP_TIMER_RESET_TONE_DUCK_PERCENT, value.coerceIn(0, 100))
            .apply()

    var sleepTimerWarningToneDuckPercent: Int
        get() = prefs.getInt(KEY_SLEEP_TIMER_WARNING_TONE_DUCK_PERCENT, 0).coerceIn(0, 100)
        set(value) = prefs.edit()
            .putInt(KEY_SLEEP_TIMER_WARNING_TONE_DUCK_PERCENT, value.coerceIn(0, 100))
            .apply()

    var sleepTimerFadeOutEnabled: Boolean
        get() = prefs.getBoolean(KEY_SLEEP_TIMER_FADE_OUT_ENABLED, false)
        set(value) = prefs.edit().putBoolean(KEY_SLEEP_TIMER_FADE_OUT_ENABLED, value).apply()

    var sleepTimerFadeOutSec: Int
        get() = prefs.getInt(KEY_SLEEP_TIMER_FADE_OUT_SEC, 30).coerceIn(5, 300)
        set(value) = prefs.edit()
            .putInt(KEY_SLEEP_TIMER_FADE_OUT_SEC, value.coerceIn(5, 300))
            .apply()

    var headsetRewindToneDuckPercent: Int
        get() = prefs.getInt(KEY_HEADSET_REWIND_TONE_DUCK_PERCENT, 0).coerceIn(0, 100)
        set(value) = prefs.edit()
            .putInt(KEY_HEADSET_REWIND_TONE_DUCK_PERCENT, value.coerceIn(0, 100))
            .apply()

    private fun normalizeTonePreset(raw: String?): String = when (raw) {
        "warm_bell",
        "gentle_pulse",
        "crystal_harp",
        "wood_marimba",
        "music_box",
        "deep_gong",
        "soft_triple",
        -> raw

        else -> "soft_chime"
    }

    private fun normalizeSingleTonePreset(raw: String?): String = when (raw) {
        "warm_bell",
        "wood_tap",
        "crisp_blip",
        "gentle_pulse",
        "crystal_tick",
        "music_box",
        "deep_bowl",
        -> raw

        else -> "soft_ping"
    }

    var playbackRate: Float
        get() = prefs.getFloat(KEY_PLAYBACK_RATE, 1.0f).coerceIn(0.5f, 3.0f)
        set(value) = prefs.edit().putFloat(KEY_PLAYBACK_RATE, value.coerceIn(0.5f, 3.0f)).apply()

    var defaultPlaybackRate: Float
        get() = prefs.getFloat(KEY_DEFAULT_PLAYBACK_RATE, 1.0f).coerceIn(0.5f, 3.0f)
        set(value) = prefs.edit().putFloat(KEY_DEFAULT_PLAYBACK_RATE, value.coerceIn(0.5f, 3.0f)).apply()

    var volumeBoostDb: Int
        get() = prefs.getInt(KEY_VOLUME_BOOST_DB, 0).coerceIn(0, 12)
        set(value) = prefs.edit().putInt(KEY_VOLUME_BOOST_DB, value.coerceIn(0, 12)).apply()

    var defaultVolumeBoostDb: Int
        get() = prefs.getInt(KEY_DEFAULT_VOLUME_BOOST_DB, 0).coerceIn(0, 12)
        set(value) = prefs.edit().putInt(KEY_DEFAULT_VOLUME_BOOST_DB, value.coerceIn(0, 12)).apply()

    var autoNormalizeEnabled: Boolean
        get() = prefs.getBoolean(KEY_AUTO_NORMALIZE_ENABLED, true)
        set(value) = prefs.edit().putBoolean(KEY_AUTO_NORMALIZE_ENABLED, value).apply()

    var defaultAutoNormalizeEnabled: Boolean
        get() = prefs.getBoolean(KEY_DEFAULT_AUTO_NORMALIZE_ENABLED, autoNormalizeEnabled)
        set(value) = prefs.edit().putBoolean(KEY_DEFAULT_AUTO_NORMALIZE_ENABLED, value).apply()

    var drcEnabled: Boolean
        get() = prefs.getBoolean(KEY_DRC_ENABLED, false)
        set(value) = prefs.edit().putBoolean(KEY_DRC_ENABLED, value).apply()

    var defaultDrcEnabled: Boolean
        get() = prefs.getBoolean(KEY_DEFAULT_DRC_ENABLED, drcEnabled)
        set(value) = prefs.edit().putBoolean(KEY_DEFAULT_DRC_ENABLED, value).apply()

    var eqPreset: String
        get() = prefs.getString(KEY_EQ_PRESET, "off") ?: "off"
        set(value) = prefs.edit().putString(KEY_EQ_PRESET, value).apply()

    var defaultEqPreset: String
        get() = prefs.getString(KEY_DEFAULT_EQ_PRESET, "off") ?: "off"
        set(value) = prefs.edit().putString(KEY_DEFAULT_EQ_PRESET, value).apply()

    var eqBandsJson: String
        get() = prefs.getString(KEY_EQ_BANDS_JSON, "[0,0,0,0,0]") ?: "[0,0,0,0,0]"
        set(value) = prefs.edit().putString(KEY_EQ_BANDS_JSON, value).apply()

    var defaultEqBandsJson: String
        get() = prefs.getString(KEY_DEFAULT_EQ_BANDS_JSON, "[0,0,0,0,0]") ?: "[0,0,0,0,0]"
        set(value) = prefs.edit().putString(KEY_DEFAULT_EQ_BANDS_JSON, value).apply()

    fun writeSyncedPlayerPreferences(prefsDto: PlayerPreferencesDto) {
        prefs.edit().apply {
            putInt(KEY_REWIND_SEC, prefsDto.rewindSec.coerceIn(1, 300))
            putInt(KEY_FORWARD_SEC, prefsDto.forwardSec.coerceIn(1, 300))
            putInt(KEY_LONG_REWIND_SEC, prefsDto.longRewindSec.coerceIn(1, 3600))
            putInt(KEY_LONG_FORWARD_SEC, prefsDto.longForwardSec.coerceIn(1, 3600))
            putBoolean(KEY_SMART_REWIND_ENABLED, prefsDto.smartRewindEnabled)
            putInt(KEY_SMART_REWIND_MAX_SEC, prefsDto.smartRewindMaxSec.coerceIn(5, 120))
            putBoolean(KEY_AUTO_PLAY_NEXT_IN_SERIES, prefsDto.autoPlayNextInSeries)
            putBoolean(KEY_AUTO_PLAY_NEXT_INCLUDE_DECIMALS, prefsDto.autoPlayNextIncludeDecimals)
            putBoolean(KEY_USE_CHAPTER_TRACK, prefsDto.useChapterTrack)
            putBoolean(KEY_SHOW_CHAPTER_SKIP_BUTTONS, prefsDto.showChapterSkipButtons)
            putBoolean(KEY_SHAKE_TO_RESET_SLEEP_TIMER, prefsDto.shakeToResetSleepTimer)
            putInt(KEY_SHAKE_TO_RESET_INTENSITY, prefsDto.shakeToResetIntensity.coerceIn(0, 100))
            putInt(
                KEY_SHAKE_TO_RESET_WINDOW_SEC,
                if (prefsDto.shakeToResetWindowSec <= 0) 0 else prefsDto.shakeToResetWindowSec.coerceIn(5, 3600),
            )
            putBoolean(KEY_SLEEP_TIMER_RESET_TONE_ENABLED, prefsDto.sleepTimerResetToneEnabled)
            putString(KEY_SLEEP_TIMER_RESET_TONE_PRESET, normalizeTonePreset(prefsDto.sleepTimerResetTonePreset))
            val resetLoudness = prefsDto.sleepTimerResetToneLoudness
            if (resetLoudness == null) {
                remove(KEY_SLEEP_TIMER_RESET_TONE_LOUDNESS)
            } else {
                putInt(KEY_SLEEP_TIMER_RESET_TONE_LOUDNESS, resetLoudness.coerceIn(0, 100))
            }
            putInt(KEY_SLEEP_TIMER_RESET_TONE_DUCK_PERCENT, prefsDto.sleepTimerResetToneDuckPercent.coerceIn(0, 100))
            putBoolean(KEY_SLEEP_TIMER_WARNING_TONE_ENABLED, prefsDto.sleepTimerWarningToneEnabled)
            putInt(KEY_SLEEP_TIMER_WARNING_LEAD_SEC, prefsDto.sleepTimerWarningLeadSec.coerceIn(5, 3600))
            putString(KEY_SLEEP_TIMER_WARNING_TONE_PRESET, normalizeTonePreset(prefsDto.sleepTimerWarningTonePreset))
            val warningLoudness = prefsDto.sleepTimerWarningToneLoudness
            if (warningLoudness == null) {
                remove(KEY_SLEEP_TIMER_WARNING_TONE_LOUDNESS)
            } else {
                putInt(KEY_SLEEP_TIMER_WARNING_TONE_LOUDNESS, warningLoudness.coerceIn(0, 100))
            }
            putInt(KEY_SLEEP_TIMER_WARNING_TONE_DUCK_PERCENT, prefsDto.sleepTimerWarningToneDuckPercent.coerceIn(0, 100))
            putBoolean(KEY_SLEEP_TIMER_FADE_OUT_ENABLED, prefsDto.sleepTimerFadeOutEnabled)
            putInt(KEY_SLEEP_TIMER_FADE_OUT_SEC, prefsDto.sleepTimerFadeOutSec.coerceIn(5, 300))
            putBoolean(KEY_HEADSET_REWIND_TONE_ENABLED, prefsDto.headsetRewindToneEnabled)
            putString(KEY_HEADSET_REWIND_TONE_PRESET, normalizeSingleTonePreset(prefsDto.headsetRewindTonePreset))
            val headsetLoudness = prefsDto.headsetRewindToneLoudness
            if (headsetLoudness == null) {
                remove(KEY_HEADSET_REWIND_TONE_LOUDNESS)
            } else {
                putInt(KEY_HEADSET_REWIND_TONE_LOUDNESS, headsetLoudness.coerceIn(0, 100))
            }
            putInt(KEY_HEADSET_REWIND_TONE_DUCK_PERCENT, prefsDto.headsetRewindToneDuckPercent.coerceIn(0, 100))
            putBoolean(KEY_DEFAULT_AUTO_NORMALIZE_ENABLED, prefsDto.autoNormalizeEnabled)
            putBoolean(KEY_DEFAULT_DRC_ENABLED, prefsDto.drcEnabled)
            putString(KEY_DEFAULT_EQ_PRESET, prefsDto.eqPreset)
            if (prefsDto.eqBands.size == 5) {
                putString(
                    KEY_DEFAULT_EQ_BANDS_JSON,
                    prefsDto.eqBands.joinToString(prefix = "[", postfix = "]") { it.toString() },
                )
            }
            putFloat(KEY_DEFAULT_PLAYBACK_RATE, prefsDto.defaultPlaybackRate.coerceIn(0.5f, 3.0f))
            putInt(KEY_DEFAULT_VOLUME_BOOST_DB, prefsDto.defaultVolumeBoostDb.coerceIn(0, 12))
        }.apply()
    }

    fun readPlayerPreferencesDto(): PlayerPreferencesDto = PlayerPreferencesDto(
        useChapterTrack = useChapterTrack,
        showChapterSkipButtons = showChapterSkipButtons,
        rewindSec = rewindSec,
        forwardSec = forwardSec,
        longRewindSec = longRewindSec,
        longForwardSec = longForwardSec,
        smartRewindEnabled = smartRewindEnabled,
        smartRewindMaxSec = smartRewindMaxSec,
        autoPlayNextInSeries = autoPlayNextInSeries,
        autoPlayNextIncludeDecimals = autoPlayNextIncludeDecimals,
        autoNormalizeEnabled = defaultAutoNormalizeEnabled,
        drcEnabled = defaultDrcEnabled,
        sleepTimerKind = sleepTimerKind,
        sleepTimerMinutes = sleepTimerMinutes,
        shakeToResetSleepTimer = shakeToResetSleepTimer,
        shakeToResetIntensity = shakeToResetIntensity,
        shakeToResetWindowSec = shakeToResetWindowSec,
        sleepTimerResetToneEnabled = sleepTimerResetToneEnabled,
        sleepTimerResetTonePreset = sleepTimerResetTonePreset,
        sleepTimerResetToneLoudness = sleepTimerResetToneLoudness,
        sleepTimerResetToneDuckPercent = sleepTimerResetToneDuckPercent,
        sleepTimerWarningToneEnabled = sleepTimerWarningToneEnabled,
        sleepTimerWarningLeadSec = sleepTimerWarningLeadSec,
        sleepTimerWarningTonePreset = sleepTimerWarningTonePreset,
        sleepTimerWarningToneLoudness = sleepTimerWarningToneLoudness,
        sleepTimerWarningToneDuckPercent = sleepTimerWarningToneDuckPercent,
        sleepTimerFadeOutEnabled = sleepTimerFadeOutEnabled,
        sleepTimerFadeOutSec = sleepTimerFadeOutSec,
        headsetRewindToneEnabled = headsetRewindToneEnabled,
        headsetRewindTonePreset = headsetRewindTonePreset,
        headsetRewindToneLoudness = headsetRewindToneLoudness,
        headsetRewindToneDuckPercent = headsetRewindToneDuckPercent,
        eqPreset = defaultEqPreset,
        eqBands = parseEqBands(defaultEqBandsJson),
        defaultPlaybackRate = defaultPlaybackRate,
        defaultVolumeBoostDb = defaultVolumeBoostDb,
    )

    companion object {
        private const val KEY_REWIND_SEC = "rewind_sec"
        private const val KEY_FORWARD_SEC = "forward_sec"
        private const val KEY_LONG_REWIND_SEC = "long_rewind_sec"
        private const val KEY_LONG_FORWARD_SEC = "long_forward_sec"
        private const val KEY_SMART_REWIND_ENABLED = "smart_rewind_enabled"
        private const val KEY_SMART_REWIND_MAX_SEC = "smart_rewind_max_sec"
        private const val KEY_AUTO_PLAY_NEXT_IN_SERIES = "auto_play_next_in_series"
        private const val KEY_AUTO_PLAY_NEXT_INCLUDE_DECIMALS = "auto_play_next_include_decimals"
        private const val KEY_USE_CHAPTER_TRACK = "use_chapter_track"
        private const val KEY_SHOW_CHAPTER_SKIP_BUTTONS = "show_chapter_skip_buttons"
        private const val KEY_SLEEP_TIMER_KIND = "sleep_timer_kind"
        private const val KEY_SLEEP_TIMER_MINUTES = "sleep_timer_minutes"
        private const val KEY_SLEEP_TIMER_DURATION_SEC = "sleep_timer_duration_sec"
        private const val KEY_SHAKE_TO_RESET_SLEEP_TIMER = "shake_to_reset_sleep_timer"
        private const val KEY_SHAKE_TO_RESET_INTENSITY = "shake_to_reset_intensity"
        private const val KEY_SHAKE_TO_RESET_WINDOW_SEC = "shake_to_reset_window_sec"
        private const val KEY_SLEEP_TIMER_RESET_TONE_ENABLED = "sleep_timer_reset_tone_enabled"
        private const val KEY_SLEEP_TIMER_RESET_TONE_PRESET = "sleep_timer_reset_tone_preset"
        private const val KEY_SLEEP_TIMER_RESET_TONE_LOUDNESS = "sleep_timer_reset_tone_loudness"
        private const val KEY_SLEEP_TIMER_WARNING_TONE_ENABLED = "sleep_timer_warning_tone_enabled"
        private const val KEY_SLEEP_TIMER_WARNING_LEAD_SEC = "sleep_timer_warning_lead_sec"
        private const val KEY_SLEEP_TIMER_WARNING_TONE_PRESET = "sleep_timer_warning_tone_preset"
        private const val KEY_SLEEP_TIMER_WARNING_TONE_LOUDNESS = "sleep_timer_warning_tone_loudness"
        private const val KEY_HEADSET_REWIND_TONE_ENABLED = "headset_rewind_tone_enabled"
        private const val KEY_HEADSET_REWIND_TONE_PRESET = "headset_rewind_tone_preset"
        private const val KEY_HEADSET_REWIND_TONE_LOUDNESS = "headset_rewind_tone_loudness"
        private const val KEY_PLAYBACK_RATE = "playback_rate"
        private const val KEY_DEFAULT_PLAYBACK_RATE = "default_playback_rate"
        private const val KEY_VOLUME_BOOST_DB = "volume_boost_db"
        private const val KEY_DEFAULT_VOLUME_BOOST_DB = "default_volume_boost_db"
        private const val KEY_AUTO_NORMALIZE_ENABLED = "auto_normalize_enabled"
        private const val KEY_DEFAULT_AUTO_NORMALIZE_ENABLED = "default_auto_normalize_enabled"
        private const val KEY_DRC_ENABLED = "drc_enabled"
        private const val KEY_DEFAULT_DRC_ENABLED = "default_drc_enabled"
        private const val KEY_EQ_PRESET = "eq_preset"
        private const val KEY_EQ_BANDS_JSON = "eq_bands_json"
        private const val KEY_DEFAULT_EQ_PRESET = "default_eq_preset"
        private const val KEY_DEFAULT_EQ_BANDS_JSON = "default_eq_bands_json"
        private const val KEY_SLEEP_TIMER_RESET_TONE_DUCK_PERCENT = "sleep_timer_reset_tone_duck_percent"
        private const val KEY_SLEEP_TIMER_FADE_OUT_ENABLED = "sleep_timer_fade_out_enabled"
        private const val KEY_SLEEP_TIMER_FADE_OUT_SEC = "sleep_timer_fade_out_sec"
        private const val KEY_SLEEP_TIMER_WARNING_TONE_DUCK_PERCENT = "sleep_timer_warning_tone_duck_percent"
        private const val KEY_HEADSET_REWIND_TONE_DUCK_PERCENT = "headset_rewind_tone_duck_percent"
    }
}

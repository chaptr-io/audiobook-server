package com.audiobookserver.app.ui

internal const val LONG_SKIP_SEC = 300.0

internal val SLEEP_PRESETS = listOf(5, 10, 15, 30, 45, 60)

internal val SKIP_INTERVAL_OPTIONS = listOf(5, 10, 15, 30, 45, 60)

internal val LONG_SKIP_INTERVAL_OPTIONS = listOf(60, 120, 300, 600, 900, 1800)

internal val SMART_REWIND_MAX_OPTIONS = listOf(15, 30, 45, 60)

internal val SPEED_PRESETS = listOf(1.0f, 1.25f, 1.5f, 1.75f, 2.0f)

internal fun formatSkipDurationShort(seconds: Int): String {
    val safe = seconds.coerceAtLeast(1)
    if (safe < 60) return "${safe}s"
    val mins = safe / 60
    val rem = safe % 60
    return if (rem == 0) "${mins}m" else "${mins}m ${rem}s"
}

internal val SHAKE_WINDOWS: List<Pair<Int, String>> = listOf(
    0 to "Anytime",
    15 to "15s",
    30 to "30s",
    60 to "1m",
    120 to "2m",
)

internal val TONE_PRESET_OPTIONS: List<Pair<String, String>> = listOf(
    "soft_chime" to "Soft Chime",
    "warm_bell" to "Warm Bell",
    "gentle_pulse" to "Gentle Pulse",
    "crystal_harp" to "Crystal Harp",
    "wood_marimba" to "Wood Marimba",
    "music_box" to "Music Box",
    "deep_gong" to "Deep Gong",
    "soft_triple" to "Soft Triple",
)

internal val SINGLE_TONE_PRESET_OPTIONS: List<Pair<String, String>> = listOf(
    "soft_ping" to "Soft Ping",
    "warm_bell" to "Warm Bell",
    "wood_tap" to "Wood Tap",
    "crisp_blip" to "Crisp Blip",
    "gentle_pulse" to "Gentle Pulse",
    "crystal_tick" to "Crystal Tick",
    "music_box" to "Music Box",
    "deep_bowl" to "Deep Bowl",
)

internal val TONE_WARNING_LEAD_PRESETS: List<Pair<Int, String>> = listOf(
    15 to "15s",
    30 to "30s",
    60 to "60s",
    120 to "2m",
)

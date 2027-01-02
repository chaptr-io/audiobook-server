@file:androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)

package com.audiobookserver.app.media

import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt

internal fun isEqEffectActive(eqPreset: String, eqBands: List<Float>): Boolean {
    if (eqPreset == "off") return false
    if (eqPreset == "custom") {
        return eqBands.any { abs(it) >= 0.05f }
    }
    return true
}

internal fun isSoundEffectActive(
    volumeBoostDb: Int,
    autoNormalizeEnabled: Boolean,
    bookLoudnessLufs: Double?,
    drcEnabled: Boolean,
    eqPreset: String,
    eqBands: List<Float>,
): Boolean {
    val safeLufs = SpeechAudioProcessor.sanitizeNullableBookLoudnessLufs(bookLoudnessLufs)
    val hasNormalizeGain = autoNormalizeEnabled &&
        safeLufs != null &&
        abs(-16.0 - safeLufs) >= 0.25
    return volumeBoostDb > 0 || hasNormalizeGain || drcEnabled || isEqEffectActive(eqPreset, eqBands)
}

internal fun parseEqBands(bandsJson: String): List<Float> = runCatching {
    val trimmed = bandsJson.trim().removePrefix("[").removeSuffix("]")
    val parts = trimmed.split(",").mapNotNull { it.trim().toFloatOrNull() }
    if (parts.size == 5) {
        parts.map { if (it.isFinite()) it.coerceIn(-12f, 12f) else 0f }
    } else {
        listOf(0f, 0f, 0f, 0f, 0f)
    }
}.getOrDefault(listOf(0f, 0f, 0f, 0f, 0f))

internal fun formatOfflineClock(seconds: Double): String {
    if (!seconds.isFinite() || seconds <= 0.0) return "0:00"
    val total = seconds.toLong()
    val h = total / 3600
    val m = (total % 3600) / 60
    val s = total % 60
    return if (h > 0) {
        String.format(Locale.US, "%d:%02d:%02d", h, m, s)
    } else {
        String.format(Locale.US, "%d:%02d", m, s)
    }
}

internal fun formatCompactDuration(seconds: Double): String {
    if (!seconds.isFinite() || seconds <= 0.0) return "0m"
    val total = seconds.toLong()
    val hours = total / 3600
    val mins = (total % 3600) / 60
    val secs = total % 60
    return when {
        hours > 0 -> if (mins > 0) "${hours}h ${mins}m" else "${hours}h"
        mins > 0 -> "${mins}m"
        else -> "${secs}s"
    }
}

internal fun formatPlaybackRate(rate: Float, decimals: Int = 3): String {
    val safeDecimals = decimals.coerceIn(0, 4)
    val scale = when (safeDecimals) {
        0 -> 1f
        1 -> 10f
        2 -> 100f
        3 -> 1000f
        else -> 10000f
    }
    val rounded = (rate * scale).roundToInt() / scale
    val formatted = String.format(Locale.US, "%.${safeDecimals}f", rounded).let { raw ->
        if ('.' in raw) raw.trimEnd('0').trimEnd('.') else raw
    }
    return "${formatted}x"
}

internal fun formatFileSizeLabel(bytes: Long?): String? {
    if (bytes == null || bytes <= 0L) return null
    val units = arrayOf("B", "KB", "MB", "GB")
    var value = bytes.toDouble()
    var unitIndex = 0
    while (value >= 1024.0 && unitIndex < units.lastIndex) {
        value /= 1024.0
        unitIndex++
    }
    val pattern = when {
        unitIndex == 0 -> "%.0f %s"
        value >= 100.0 -> "%.0f %s"
        else -> "%.1f %s"
    }
    return String.format(Locale.US, pattern, value, units[unitIndex])
}

internal fun formatStorageMb(bytes: Long): String {
    if (bytes <= 0L) return "0 MB"
    val mb = bytes / (1024.0 * 1024.0)
    return when {
        mb >= 1024.0 -> String.format(Locale.US, "%.1f GB", mb / 1024.0)
        mb < 1.0 -> "< 1 MB"
        else -> "${mb.roundToInt()} MB"
    }
}

internal fun formatSleepDurationShort(seconds: Int, zeroLabel: String? = null): String {
    if (seconds <= 0 && zeroLabel != null) return zeroLabel
    val safe = seconds.coerceAtLeast(0)
    if (safe < 60) return "${safe}s"
    val mins = safe / 60
    val secs = safe % 60
    return if (secs == 0) "${mins}m" else "${mins}m ${secs}s"
}

internal fun parseSleepDurationMinutesSeconds(
    minutesRaw: String,
    secondsRaw: String,
    allowZero: Boolean,
): Pair<Int?, String?> {
    val error = if (allowZero) {
        "Enter 0 (anytime) or between 5s and 60m."
    } else {
        "Enter a duration between 5s and 60m."
    }
    val mTrim = minutesRaw.trim()
    val sTrim = secondsRaw.trim()
    if (mTrim.isEmpty() && sTrim.isEmpty()) return null to error
    val minutes = if (mTrim.isEmpty()) 0 else mTrim.toIntOrNull() ?: return null to error
    val seconds = if (sTrim.isEmpty()) 0 else sTrim.toIntOrNull() ?: return null to error
    if (minutes < 0 || seconds < 0) return null to error
    val total = minutes * 60 + seconds
    val valid = if (allowZero) {
        total == 0 || total in 5..3600
    } else {
        total in 5..3600
    }
    return if (valid) total to null else null to error
}

internal fun parseCustomSleepTimerSeconds(
    minutesRaw: String,
    secondsRaw: String,
): Pair<Int?, String?> {
    val error = "Enter between 1s and 720m."
    val mTrim = minutesRaw.trim()
    val sTrim = secondsRaw.trim()
    if (mTrim.isEmpty() && sTrim.isEmpty()) return null to error
    val minutes = if (mTrim.isEmpty()) 0 else mTrim.toIntOrNull() ?: return null to error
    val seconds = if (sTrim.isEmpty()) 0 else sTrim.toIntOrNull() ?: return null to error
    if (minutes < 0 || seconds < 0) return null to error
    val total = minutes * 60 + seconds
    return if (total in 1..(720 * 60)) total to null else null to error
}

package com.audiobookserver.app.ui

import kotlinx.serialization.Serializable

@Serializable
internal data class AuthPayload(
    val accessToken: String,
    val refreshToken: String,
    val sessionId: String? = null,
    val username: String? = null,
    val role: String? = null,
)

@Serializable
data class NativeServerAccountDto(
    val id: String,
    val username: String,
    val role: String? = null,
    val isActive: Boolean,
)

@Serializable
internal data class PreferencesPayload(
    val useChapterTrack: Boolean? = null,
    val showChapterSkipButtons: Boolean? = null,
    val rewindSec: Int? = null,
    val forwardSec: Int? = null,
    val longRewindSec: Int? = null,
    val longForwardSec: Int? = null,
    val smartRewindEnabled: Boolean? = null,
    val smartRewindMaxSec: Int? = null,
    val autoPlayNextInSeries: Boolean? = null,
    val autoPlayNextIncludeDecimals: Boolean? = null,
    val shakeToResetSleepTimer: Boolean? = null,
    val shakeToResetIntensity: Int? = null,
    val shakeToResetWindowSec: Int? = null,
    val sleepTimerResetToneEnabled: Boolean? = null,
    val sleepTimerResetTonePreset: String? = null,
    val sleepTimerResetToneLoudness: Int? = null,
    val sleepTimerResetToneDuckPercent: Int? = null,
    val sleepTimerWarningToneEnabled: Boolean? = null,
    val sleepTimerWarningLeadSec: Int? = null,
    val sleepTimerWarningTonePreset: String? = null,
    val sleepTimerWarningToneLoudness: Int? = null,
    val sleepTimerWarningToneDuckPercent: Int? = null,
    val sleepTimerFadeOutEnabled: Boolean? = null,
    val sleepTimerFadeOutSec: Int? = null,
    val headsetRewindToneEnabled: Boolean? = null,
    val headsetRewindTonePreset: String? = null,
    val headsetRewindToneLoudness: Int? = null,
    val headsetRewindToneDuckPercent: Int? = null,
    val eqPreset: String? = null,
    val eqBands: List<Float>? = null,
    val autoNormalizeEnabled: Boolean? = null,
    val drcEnabled: Boolean? = null,
    val defaultPlaybackRate: Float? = null,
    val defaultVolumeBoostDb: Int? = null,
    val uiLocale: String? = null,
)

@Serializable
data class PendingExpandPlayerRequest(
    val bookId: String? = null,
)

@Serializable
data class ReloadDiagnosticDto(
    val cause: String,
    val detail: String? = null,
    val source: String = "android",
    val timestampMs: Long = System.currentTimeMillis(),
)

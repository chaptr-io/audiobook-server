@file:androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)

package com.audiobookserver.app.ui

import android.app.LocaleManager
import android.os.Build
import android.os.Bundle
import android.os.LocaleList
import android.util.Log
import android.webkit.WebView
import com.audiobookserver.app.data.AppJson
import com.audiobookserver.app.data.OfflineSyncStore
import com.audiobookserver.app.data.ServerConfigStore
import com.audiobookserver.app.media.AudiobookMediaService
import com.audiobookserver.app.media.ShakeIntensity
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

internal class BridgePreferencesDelegate(
    private val scope: CoroutineScope,
    private val webViewProvider: () -> WebView?,
    private val offlineSyncStoreProvider: () -> OfflineSyncStore,
    private val serverConfigStoreProvider: (() -> ServerConfigStore)?,
    private val onPreferencesUpdated: () -> Unit,
    private val sendCommand: (String, Bundle) -> Unit,
) {
    private val json get() = AppJson.instance

    internal fun updatePreferences(payloadJson: String) {
        runCatching {
            // Do not let stale WebView server-sync payloads clobber unsynced native preference edits.
            if (offlineSyncStoreProvider().getPendingPreferences() != null) return
            val prefs = json.decodeFromString<PreferencesPayload>(payloadJson)
            val rawObj = runCatching { json.parseToJsonElement(payloadJson).jsonObject }.getOrNull()
            val store = serverConfigStoreProvider?.invoke()
            if (store != null) {
                prefs.useChapterTrack?.let { store.useChapterTrack = it }
                prefs.eqPreset?.let { store.defaultEqPreset = it }
                prefs.eqBands?.takeIf { it.size == 5 }?.let { bands ->
                    store.defaultEqBandsJson = bands.joinToString(prefix = "[", postfix = "]") { it.toString() }
                }
                prefs.autoNormalizeEnabled?.let { store.defaultAutoNormalizeEnabled = it }
                prefs.drcEnabled?.let { store.defaultDrcEnabled = it }
                prefs.defaultPlaybackRate?.let { store.defaultPlaybackRate = it }
                prefs.defaultVolumeBoostDb?.let { store.defaultVolumeBoostDb = it }
                prefs.showChapterSkipButtons?.let { store.showChapterSkipButtons = it }
                prefs.rewindSec?.let { store.rewindSec = it }
                prefs.forwardSec?.let { store.forwardSec = it }
                prefs.longRewindSec?.let { store.longRewindSec = it }
                prefs.longForwardSec?.let { store.longForwardSec = it }
                prefs.smartRewindEnabled?.let { store.smartRewindEnabled = it }
                prefs.smartRewindMaxSec?.let { store.smartRewindMaxSec = it }
                prefs.autoPlayNextInSeries?.let { store.autoPlayNextInSeries = it }
                prefs.autoPlayNextIncludeDecimals?.let { store.autoPlayNextIncludeDecimals = it }
                prefs.shakeToResetSleepTimer?.let { store.shakeToResetSleepTimer = it }
                prefs.shakeToResetIntensity?.let { store.shakeToResetIntensity = ShakeIntensity.normalize(it) }
                prefs.shakeToResetWindowSec?.let { store.shakeToResetWindowSec = it }
                prefs.sleepTimerResetToneEnabled?.let { store.sleepTimerResetToneEnabled = it }
                prefs.sleepTimerResetTonePreset?.let { store.sleepTimerResetTonePreset = it }
                applyOptionalToneLoudness(
                    rawObj = rawObj,
                    key = "sleepTimerResetToneLoudness",
                    fallback = prefs.sleepTimerResetToneLoudness,
                    setter = { store.sleepTimerResetToneLoudness = it },
                )
                prefs.sleepTimerResetToneDuckPercent?.let { store.sleepTimerResetToneDuckPercent = it }
                prefs.sleepTimerWarningToneEnabled?.let { store.sleepTimerWarningToneEnabled = it }
                prefs.sleepTimerWarningLeadSec?.let { store.sleepTimerWarningLeadSec = it }
                prefs.sleepTimerWarningTonePreset?.let { store.sleepTimerWarningTonePreset = it }
                applyOptionalToneLoudness(
                    rawObj = rawObj,
                    key = "sleepTimerWarningToneLoudness",
                    fallback = prefs.sleepTimerWarningToneLoudness,
                    setter = { store.sleepTimerWarningToneLoudness = it },
                )
                prefs.sleepTimerWarningToneDuckPercent?.let { store.sleepTimerWarningToneDuckPercent = it }
                prefs.sleepTimerFadeOutEnabled?.let { store.sleepTimerFadeOutEnabled = it }
                prefs.sleepTimerFadeOutSec?.let { store.sleepTimerFadeOutSec = it }
                prefs.headsetRewindToneEnabled?.let { store.headsetRewindToneEnabled = it }
                prefs.headsetRewindTonePreset?.let { store.headsetRewindTonePreset = it }
                applyOptionalToneLoudness(
                    rawObj = rawObj,
                    key = "headsetRewindToneLoudness",
                    fallback = prefs.headsetRewindToneLoudness,
                    setter = { store.headsetRewindToneLoudness = it },
                )
                prefs.headsetRewindToneDuckPercent?.let { store.headsetRewindToneDuckPercent = it }
            }
            sendCommand(AudiobookMediaService.CMD_UPDATE_PREFS, Bundle.EMPTY ?: Bundle())
            onPreferencesUpdated()
        }.onFailure { err ->
            Log.w("AudiobookJsBridge", "Failed to parse/apply preferences from WebView", err)
        }
    }

    private fun applyOptionalToneLoudness(
        rawObj: JsonObject?,
        key: String,
        fallback: Int?,
        setter: (Int?) -> Unit,
    ) {
        if (rawObj != null && rawObj.containsKey(key)) {
            val value = rawObj[key]?.jsonPrimitive?.intOrNull ?: -1
            setter(if (value in 0..100) value else null)
        } else {
            fallback?.let(setter)
        }
    }

    internal fun setUiLocale(locale: String) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        val normalized = locale.trim().lowercase()
        val ctx = webViewProvider()?.context?.applicationContext ?: return
        scope.launch(Dispatchers.Main) {
            runCatching {
                val localeManager = ctx.getSystemService(LocaleManager::class.java) ?: return@runCatching
                localeManager.applicationLocales =
                    if (normalized.isEmpty() || normalized == "auto" || normalized == "pseudo") {
                        LocaleList.getEmptyLocaleList()
                    } else {
                        LocaleList.forLanguageTags(normalized)
                    }
            }.onFailure { err ->
                Log.w("AudiobookJsBridge", "Failed to apply UI locale '$normalized'", err)
            }
        }
    }
}

@file:androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)

package com.audiobookserver.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.audiobookserver.app.R
import com.audiobookserver.app.data.PlayerPreferencesDto
import com.audiobookserver.app.media.ShakeIntensity
import com.audiobookserver.app.media.SmartRewindCalculator
import java.util.Locale
import kotlin.math.roundToInt

private fun formatSpeedLabel(rate: Float): String {
    val rounded = ((rate * 100f).roundToInt() / 100f)
    val formatted = String.format(Locale.US, "%.2f", rounded)
        .trimEnd('0')
        .trimEnd('.')
    return "${formatted}x"
}

@Composable
internal fun PlaybackSettingsTab(
    prefs: PlayerPreferencesDto,
    onUpdate: ((PlayerPreferencesDto) -> PlayerPreferencesDto) -> Unit,
    onPlayTonePreview: (event: String, preset: String, loudnessPercent: Int, duckPercent: Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val theme = LocalVisualTheme.current
    val skipOptions = SKIP_INTERVAL_OPTIONS.map { it to "${it}s" }
    val longSkipOptions = LONG_SKIP_INTERVAL_OPTIONS.map { it to formatSkipDurationShort(it) }
    val smartRewindOptions = SMART_REWIND_MAX_OPTIONS.map { it to "${it}s" }
    val speedOptions = SPEED_PRESETS.map { it to formatSpeedLabel(it) }
    val effectiveHeadsetLoudness = prefs.headsetRewindToneLoudness ?: 80
    var showSmartRewindInfo by remember { mutableStateOf(false) }

    Column(
        modifier = modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        // 1. Player Controls
        CollapsibleSettingsPanel(title = "Player Controls") {
            SettingsToggleRow(
                title = "Use chapter track",
                subtitle = "Scope the progress bar and elapsed/remaining timers to the current chapter",
                checked = prefs.useChapterTrack,
                onCheckedChange = { checked -> onUpdate { it.copy(useChapterTrack = checked) } },
            )
            HorizontalDivider(color = theme.border)
            SettingsToggleRow(
                title = "Show previous / next buttons",
                subtitle = "Show previous and next chapter/track skip buttons in the player controls",
                checked = prefs.showChapterSkipButtons,
                onCheckedChange = { checked -> onUpdate { it.copy(showChapterSkipButtons = checked) } },
            )
        }

        // 2. Skip & Rewind
        CollapsibleSettingsPanel(
            title = "Skip & Rewind",
            summary = "${prefs.rewindSec}s / ${prefs.forwardSec}s · ${formatSkipDurationShort(prefs.longRewindSec)} / ${formatSkipDurationShort(prefs.longForwardSec)}",
        ) {
            SecondsPresetWithCustomSection(
                title = "Jump backward",
                valueSec = prefs.rewindSec,
                presets = skipOptions,
                minSec = 1,
                maxSec = 300,
                onSelectSec = { sec -> onUpdate { it.copy(rewindSec = sec) } },
            )
            HorizontalDivider(color = theme.border)
            SecondsPresetWithCustomSection(
                title = "Jump forward",
                valueSec = prefs.forwardSec,
                presets = skipOptions,
                minSec = 1,
                maxSec = 300,
                onSelectSec = { sec -> onUpdate { it.copy(forwardSec = sec) } },
            )
            HorizontalDivider(color = theme.border)
            SecondsPresetWithCustomSection(
                title = "Long-press jump backward",
                valueSec = prefs.longRewindSec,
                presets = longSkipOptions,
                minSec = 1,
                maxSec = 3600,
                formatValue = ::formatSkipDurationShort,
                onSelectSec = { sec -> onUpdate { it.copy(longRewindSec = sec) } },
            )
            HorizontalDivider(color = theme.border)
            SecondsPresetWithCustomSection(
                title = "Long-press jump forward",
                valueSec = prefs.longForwardSec,
                presets = longSkipOptions,
                minSec = 1,
                maxSec = 3600,
                formatValue = ::formatSkipDurationShort,
                onSelectSec = { sec -> onUpdate { it.copy(longForwardSec = sec) } },
            )
        }

        // 3. Smart Rewind
        CollapsibleSettingsPanel(
            title = "Smart Rewind",
            summary = if (prefs.smartRewindEnabled) "On · ${prefs.smartRewindMaxSec}s" else "Off",
        ) {
            SettingsToggleRow(
                title = "Smart rewind on resume",
                subtitle = "Automatically rewinds slightly when resuming playback based on how long you were away",
                checked = prefs.smartRewindEnabled,
                onCheckedChange = { checked -> onUpdate { it.copy(smartRewindEnabled = checked) } },
                titleAccessory = {
                    IconButton(
                        onClick = { showSmartRewindInfo = !showSmartRewindInfo },
                        modifier = Modifier.size(28.dp),
                    ) {
                        Icon(
                            painter = painterResource(R.drawable.ic_info),
                            contentDescription = "How smart rewind works",
                            tint = if (showSmartRewindInfo) theme.accent else theme.muted,
                            modifier = Modifier.size(16.dp),
                        )
                    }
                },
            )
            if (showSmartRewindInfo) {
                val maxSec = prefs.smartRewindMaxSec
                val tiers = listOf(
                    Triple("Under 10s", "0%", 0),
                    Triple(
                        "10s – 1 min",
                        "15% (min 2s)",
                        SmartRewindCalculator.compute(15_000L, maxSec, 1000.0).rewindSec.roundToInt(),
                    ),
                    Triple(
                        "1 – 10 min",
                        "35%",
                        SmartRewindCalculator.compute(120_000L, maxSec, 1000.0).rewindSec.roundToInt(),
                    ),
                    Triple(
                        "10 – 60 min",
                        "65%",
                        SmartRewindCalculator.compute(1_200_000L, maxSec, 1000.0).rewindSec.roundToInt(),
                    ),
                    Triple(
                        "60+ min",
                        "100%",
                        SmartRewindCalculator.compute(3_600_000L, maxSec, 1000.0).rewindSec.roundToInt(),
                    ),
                )
                SettingsCard {
                    Text(
                        text = "When resuming after a pause, playback rewinds by a fraction of your Max rewind (${maxSec}s) based on time away:",
                        color = theme.text,
                        style = MaterialTheme.typography.bodySmall,
                    )
                    tiers.forEach { (label, rule, sec) ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Text(label, color = theme.muted, style = MaterialTheme.typography.labelSmall)
                            Text(
                                text = "${sec}s ($rule)",
                                color = theme.accent,
                                style = MaterialTheme.typography.labelSmall,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                    }
                    Text(
                        text = "Never rewinds past 0:00, and stops at the start of the current chapter unless you paused within 3 seconds of the chapter boundary.",
                        color = theme.muted,
                        style = MaterialTheme.typography.labelSmall,
                    )
                }
            }
            if (prefs.smartRewindEnabled) {
                HorizontalDivider(color = theme.border)
                SecondsPresetWithCustomSection(
                    title = "Max rewind",
                    valueSec = prefs.smartRewindMaxSec,
                    presets = smartRewindOptions,
                    minSec = 5,
                    maxSec = 120,
                    onSelectSec = { sec -> onUpdate { it.copy(smartRewindMaxSec = sec) } },
                )
            }
        }

        // 3b. Series Auto-Play
        CollapsibleSettingsPanel(
            title = "Series Auto-Play",
            summary = when {
                !prefs.autoPlayNextInSeries -> "Off"
                prefs.autoPlayNextIncludeDecimals -> "On · Incl. decimals"
                else -> "On · Integers only"
            },
        ) {
            SettingsToggleRow(
                title = "Auto-play next book in series",
                subtitle = "When a book finishes, automatically load and play the next consecutive book in the same series. Never skips a missing number.",
                checked = prefs.autoPlayNextInSeries,
                onCheckedChange = { checked ->
                    onUpdate { it.copy(autoPlayNextInSeries = checked) }
                },
            )
            if (prefs.autoPlayNextInSeries) {
                HorizontalDivider(color = theme.border)
                SettingsToggleRow(
                    title = "Include decimal / novella entries",
                    subtitle = "Play intermediate decimal entries (e.g. 1 → 1.5 → 2). Turn off for strict whole numbers only (1 → 2).",
                    checked = prefs.autoPlayNextIncludeDecimals,
                    onCheckedChange = { checked ->
                        onUpdate { it.copy(autoPlayNextIncludeDecimals = checked) }
                    },
                )
            }
        }

        // 4. Headset Controls
        CollapsibleSettingsPanel(
            title = "Headset Controls",
            summary = if (prefs.headsetRewindToneEnabled) "On" else "Off",
        ) {
            SettingsToggleRow(
                title = "Double-tap rewind tone",
                subtitle = "Play a short single confirmation tone when double-tapping your headset's play/pause button to rewind",
                checked = prefs.headsetRewindToneEnabled,
                onCheckedChange = { checked ->
                    onUpdate { it.copy(headsetRewindToneEnabled = checked) }
                },
            )

            if (prefs.headsetRewindToneEnabled) {
                HorizontalDivider(color = theme.border)
                TonePresetPickerRow(
                    selectedPreset = prefs.headsetRewindTonePreset,
                    previewEnabled = effectiveHeadsetLoudness > 0,
                    options = SINGLE_TONE_PRESET_OPTIONS,
                    onSelectPreset = { key ->
                        onUpdate { it.copy(headsetRewindTonePreset = key) }
                    },
                    onPreview = {
                        onPlayTonePreview(
                            "headset_rewind",
                            prefs.headsetRewindTonePreset,
                            effectiveHeadsetLoudness,
                            prefs.headsetRewindToneDuckPercent,
                        )
                    },
                )
                ToneLoudnessSliderRow(
                    loudness = effectiveHeadsetLoudness,
                    onLoudnessChange = { value ->
                        onUpdate { it.copy(headsetRewindToneLoudness = value) }
                    },
                )
                ToneDuckingSliderRow(
                    duckPercent = prefs.headsetRewindToneDuckPercent,
                    onDuckPercentChange = { value ->
                        onUpdate { it.copy(headsetRewindToneDuckPercent = value) }
                    },
                )
            }
        }

        // 5. Default Speed
        CollapsibleSettingsPanel(
            title = "Default Speed",
            summary = formatSpeedLabel(prefs.defaultPlaybackRate),
        ) {
            var draftDefaultRate by remember {
                mutableFloatStateOf(prefs.defaultPlaybackRate.coerceIn(0.5f, 3.0f))
            }
            LaunchedEffect(prefs.defaultPlaybackRate) {
                draftDefaultRate = prefs.defaultPlaybackRate.coerceIn(0.5f, 3.0f)
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "Default playback speed",
                        color = theme.text,
                        style = MaterialTheme.typography.labelLarge,
                    )
                    Text(
                        text = "Applied to books without a per-book speed override",
                        color = theme.muted,
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
                Text(
                    text = formatSpeedLabel(draftDefaultRate),
                    color = theme.accent,
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.SemiBold,
                )
            }

            ChipOptionRow(
                options = speedOptions,
                selectedValue = prefs.defaultPlaybackRate,
                onSelect = { rate ->
                    draftDefaultRate = rate
                    onUpdate { it.copy(defaultPlaybackRate = rate) }
                },
            )

            PlayerSlider(
                value = draftDefaultRate,
                onValueChange = { raw ->
                    draftDefaultRate = ((raw * 40f).roundToInt() / 40f).coerceIn(0.5f, 3.0f)
                },
                onValueChangeFinished = {
                    val snapped = ((draftDefaultRate * 40f).roundToInt() / 40f).coerceIn(0.5f, 3.0f)
                    if (snapped != prefs.defaultPlaybackRate) {
                        onUpdate { it.copy(defaultPlaybackRate = snapped) }
                    }
                },
                valueRange = 0.5f..3.0f,
                colors = SliderDefaults.colors(
                    thumbColor = theme.accent,
                    activeTrackColor = theme.accent,
                    inactiveTrackColor = theme.border,
                ),
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text("0.5x", color = theme.muted, style = MaterialTheme.typography.labelSmall)
                Text("1.0x", color = theme.muted, style = MaterialTheme.typography.labelSmall)
                Text("2.0x", color = theme.muted, style = MaterialTheme.typography.labelSmall)
                Text("3.0x", color = theme.muted, style = MaterialTheme.typography.labelSmall)
            }
        }
    }
}

@Composable
internal fun SleepTimerSettingsTab(
    prefs: PlayerPreferencesDto,
    onUpdate: ((PlayerPreferencesDto) -> PlayerPreferencesDto) -> Unit,
    onPlayTonePreview: (event: String, preset: String, loudnessPercent: Int, duckPercent: Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val theme = LocalVisualTheme.current
    val effectiveResetLoudness = prefs.sleepTimerResetToneLoudness ?: 80
    val effectiveWarningLoudness = prefs.sleepTimerWarningToneLoudness ?: 80

    Column(
        modifier = modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        // Panel 1: Shake to Reset
        CollapsibleSettingsPanel(
            title = "Shake to Reset",
            summary = if (prefs.shakeToResetSleepTimer) "On" else "Off",
        ) {
            SettingsToggleRow(
                title = "Shake to Reset",
                subtitle = "Shake phone to restart an active sleep timer",
                checked = prefs.shakeToResetSleepTimer,
                onCheckedChange = { checked -> onUpdate { it.copy(shakeToResetSleepTimer = checked) } },
            )

            if (prefs.shakeToResetSleepTimer) {
                HorizontalDivider(color = theme.border)

                var draftShakeIntensity by remember {
                    mutableIntStateOf(prefs.shakeToResetIntensity.coerceIn(0, 100))
                }
                LaunchedEffect(prefs.shakeToResetIntensity) {
                    draftShakeIntensity = prefs.shakeToResetIntensity.coerceIn(0, 100)
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        "Sensitivity",
                        color = theme.muted,
                        style = MaterialTheme.typography.labelMedium,
                    )
                    Text(
                        "${draftShakeIntensity}% · ${ShakeIntensity.labelFor(draftShakeIntensity)}",
                        color = theme.accent,
                        style = MaterialTheme.typography.labelMedium,
                    )
                }
                PlayerSlider(
                    value = draftShakeIntensity.toFloat(),
                    onValueChange = { raw ->
                        draftShakeIntensity = raw.roundToInt().coerceIn(0, 100)
                    },
                    onValueChangeFinished = {
                        if (draftShakeIntensity != prefs.shakeToResetIntensity) {
                            onUpdate { it.copy(shakeToResetIntensity = draftShakeIntensity) }
                        }
                    },
                    valueRange = 0f..100f,
                    colors = SliderDefaults.colors(
                        thumbColor = theme.accent,
                        activeTrackColor = theme.accent,
                        inactiveTrackColor = theme.trackColor,
                    ),
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text("Light", color = theme.muted, style = MaterialTheme.typography.labelSmall)
                    Text("Medium", color = theme.muted, style = MaterialTheme.typography.labelSmall)
                    Text("Strong", color = theme.muted, style = MaterialTheme.typography.labelSmall)
                }

                DurationPresetWithCustomSection(
                    title = "Active Window",
                    valueSec = prefs.shakeToResetWindowSec,
                    presets = SHAKE_WINDOWS,
                    zeroLabel = "Anytime",
                    allowZero = true,
                    onSelectSec = { sec ->
                        onUpdate { it.copy(shakeToResetWindowSec = sec) }
                    },
                )

                HorizontalDivider(color = theme.border)

                SettingsToggleRow(
                    title = "Confirmation Tone",
                    subtitle = "Play a chime when shake resets the timer",
                    checked = prefs.sleepTimerResetToneEnabled,
                    onCheckedChange = { checked ->
                        onUpdate { it.copy(sleepTimerResetToneEnabled = checked) }
                    },
                )

                if (prefs.sleepTimerResetToneEnabled) {
                    TonePresetPickerRow(
                        selectedPreset = prefs.sleepTimerResetTonePreset,
                        previewEnabled = effectiveResetLoudness > 0,
                        onSelectPreset = { key ->
                            onUpdate { it.copy(sleepTimerResetTonePreset = key) }
                        },
                        onPreview = {
                            onPlayTonePreview(
                                "sleep_timer_reset",
                                prefs.sleepTimerResetTonePreset,
                                effectiveResetLoudness,
                                prefs.sleepTimerResetToneDuckPercent,
                            )
                        },
                    )
                    ToneLoudnessSliderRow(
                        loudness = effectiveResetLoudness,
                        onLoudnessChange = { value ->
                            onUpdate { it.copy(sleepTimerResetToneLoudness = value) }
                        },
                    )
                    ToneDuckingSliderRow(
                        duckPercent = prefs.sleepTimerResetToneDuckPercent,
                        onDuckPercentChange = { value ->
                            onUpdate { it.copy(sleepTimerResetToneDuckPercent = value) }
                        },
                    )
                }
            }
        }

        // Panel 2: End-of-Timer Warning
        CollapsibleSettingsPanel(
            title = "End-of-Timer Warning",
            summary = if (prefs.sleepTimerWarningToneEnabled) "On" else "Off",
        ) {
            SettingsToggleRow(
                title = "Ending Warning",
                subtitle = "Play a soft tone shortly before sleep pauses playback",
                checked = prefs.sleepTimerWarningToneEnabled,
                onCheckedChange = { checked ->
                    onUpdate { it.copy(sleepTimerWarningToneEnabled = checked) }
                },
            )

            if (prefs.sleepTimerWarningToneEnabled) {
                HorizontalDivider(color = theme.border)

                DurationPresetWithCustomSection(
                    title = "Warn Before End",
                    valueSec = prefs.sleepTimerWarningLeadSec,
                    presets = TONE_WARNING_LEAD_PRESETS,
                    zeroLabel = null,
                    allowZero = false,
                    onSelectSec = { sec ->
                        onUpdate { it.copy(sleepTimerWarningLeadSec = sec) }
                    },
                )

                TonePresetPickerRow(
                    selectedPreset = prefs.sleepTimerWarningTonePreset,
                    previewEnabled = effectiveWarningLoudness > 0,
                    onSelectPreset = { key ->
                        onUpdate { it.copy(sleepTimerWarningTonePreset = key) }
                    },
                    onPreview = {
                        onPlayTonePreview(
                            "sleep_timer_warning",
                            prefs.sleepTimerWarningTonePreset,
                            effectiveWarningLoudness,
                            prefs.sleepTimerWarningToneDuckPercent,
                        )
                    },
                )

                ToneLoudnessSliderRow(
                    loudness = effectiveWarningLoudness,
                    onLoudnessChange = { value ->
                        onUpdate { it.copy(sleepTimerWarningToneLoudness = value) }
                    },
                )
                ToneDuckingSliderRow(
                    duckPercent = prefs.sleepTimerWarningToneDuckPercent,
                    onDuckPercentChange = { value ->
                        onUpdate { it.copy(sleepTimerWarningToneDuckPercent = value) }
                    },
                )
            }
        }

        val fadeDurationLabel = if (prefs.sleepTimerFadeOutSec >= 60 && prefs.sleepTimerFadeOutSec % 60 == 0) {
            "${prefs.sleepTimerFadeOutSec / 60}m"
        } else if (prefs.sleepTimerFadeOutSec >= 60) {
            "${prefs.sleepTimerFadeOutSec / 60}m ${prefs.sleepTimerFadeOutSec % 60}s"
        } else {
            "${prefs.sleepTimerFadeOutSec}s"
        }

        CollapsibleSettingsPanel(
            title = "Volume Fade Out",
            summary = if (prefs.sleepTimerFadeOutEnabled) fadeDurationLabel else "Off",
        ) {
            SettingsToggleRow(
                title = "Fade out before sleep",
                subtitle = "Gradually lower volume during the final seconds before sleep pauses playback",
                checked = prefs.sleepTimerFadeOutEnabled,
                onCheckedChange = { checked ->
                    onUpdate { it.copy(sleepTimerFadeOutEnabled = checked) }
                },
            )

            if (prefs.sleepTimerFadeOutEnabled) {
                HorizontalDivider(color = theme.border)

                var fadeDraft by remember { mutableStateOf(prefs.sleepTimerFadeOutSec.toString()) }
                var fadeSliderDraft by remember {
                    mutableIntStateOf(prefs.sleepTimerFadeOutSec.coerceIn(5, 300))
                }
                var fadeFieldHadFocus by remember { mutableStateOf(false) }
                LaunchedEffect(prefs.sleepTimerFadeOutSec) {
                    fadeDraft = prefs.sleepTimerFadeOutSec.toString()
                    fadeSliderDraft = prefs.sleepTimerFadeOutSec.coerceIn(5, 300)
                }
                val latestFadeSec by rememberUpdatedState(prefs.sleepTimerFadeOutSec)
                val latestOnUpdate by rememberUpdatedState(onUpdate)
                val commitFadeDraft = {
                    val parsed = fadeDraft.trim().toIntOrNull()
                    if (parsed != null) {
                        val clamped = parsed.coerceIn(5, 300)
                        fadeDraft = clamped.toString()
                        fadeSliderDraft = clamped
                        if (clamped != latestFadeSec) {
                            latestOnUpdate { it.copy(sleepTimerFadeOutSec = clamped) }
                        }
                    } else {
                        fadeDraft = latestFadeSec.toString()
                        fadeSliderDraft = latestFadeSec.coerceIn(5, 300)
                    }
                }
                DisposableEffect(Unit) {
                    onDispose {
                        commitFadeDraft()
                    }
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = "Fade duration",
                        style = MaterialTheme.typography.bodySmall,
                        color = theme.textSecondary,
                    )
                    Text(
                        text = fadeDurationLabel,
                        style = MaterialTheme.typography.labelMedium,
                        color = theme.accent,
                        fontWeight = FontWeight.SemiBold,
                    )
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    PlayerSlider(
                        value = fadeSliderDraft.toFloat(),
                        onValueChange = { raw ->
                            val snapped = ((raw / 5f).roundToInt() * 5).coerceIn(5, 300)
                            fadeSliderDraft = snapped
                            fadeDraft = snapped.toString()
                        },
                        onValueChangeFinished = {
                            if (fadeSliderDraft != prefs.sleepTimerFadeOutSec) {
                                onUpdate { it.copy(sleepTimerFadeOutSec = fadeSliderDraft) }
                            }
                        },
                        valueRange = 5f..300f,
                        modifier = Modifier.weight(1f),
                        colors = SliderDefaults.colors(
                            thumbColor = theme.accent,
                            activeTrackColor = theme.accent,
                            inactiveTrackColor = theme.trackColor,
                        ),
                    )
                    OutlinedTextField(
                        value = fadeDraft,
                        onValueChange = { raw ->
                            fadeDraft = raw.filter { it.isDigit() }.take(3)
                        },
                        singleLine = true,
                        suffix = {
                            Text(
                                text = "s",
                                style = MaterialTheme.typography.labelSmall,
                                color = theme.muted,
                            )
                        },
                        keyboardOptions = KeyboardOptions(
                            keyboardType = KeyboardType.Number,
                            imeAction = ImeAction.Done,
                        ),
                        keyboardActions = KeyboardActions(onDone = { commitFadeDraft() }),
                        textStyle = MaterialTheme.typography.bodySmall.copy(color = theme.text),
                        colors = OutlinedTextFieldDefaults.colors(
                            focusedBorderColor = theme.accent,
                            unfocusedBorderColor = theme.border,
                            focusedTextColor = theme.text,
                            unfocusedTextColor = theme.text,
                            cursorColor = theme.accent,
                        ),
                        modifier = Modifier
                            .width(84.dp)
                            .onFocusChanged { focusState ->
                                if (focusState.isFocused) {
                                    fadeFieldHadFocus = true
                                } else if (fadeFieldHadFocus) {
                                    fadeFieldHadFocus = false
                                    commitFadeDraft()
                                }
                            },
                    )
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun AudioDefaultsSettingsTab(
    prefs: PlayerPreferencesDto,
    onUpdate: ((PlayerPreferencesDto) -> PlayerPreferencesDto) -> Unit,
    modifier: Modifier = Modifier,
) {
    val theme = LocalVisualTheme.current
    val boostPresets = listOf(0 to "Off", 3 to "+3 dB", 6 to "+6 dB", 9 to "+9 dB", 12 to "+12 dB")
    val eqPresets = listOf(
        Triple("off", "Off", com.audiobookserver.app.media.SpeechAudioProcessor.EQ_PRESET_BANDS["off"]!!),
        Triple("vocal_clarity", "Vocal", com.audiobookserver.app.media.SpeechAudioProcessor.EQ_PRESET_BANDS["vocal_clarity"]!!),
        Triple("reduce_bass", "De-boom", com.audiobookserver.app.media.SpeechAudioProcessor.EQ_PRESET_BANDS["reduce_bass"]!!),
        Triple("treble_boost", "Crisp", com.audiobookserver.app.media.SpeechAudioProcessor.EQ_PRESET_BANDS["treble_boost"]!!),
        Triple("warm", "Warm", com.audiobookserver.app.media.SpeechAudioProcessor.EQ_PRESET_BANDS["warm"]!!),
    )
    val bandLabels = listOf("60 Hz", "230 Hz", "910 Hz", "3.6 kHz", "14 kHz")
    val activeBands = remember(prefs.eqPreset, prefs.eqBands) {
        com.audiobookserver.app.media.SpeechAudioProcessor.resolveEqPresetBands(prefs.eqPreset, prefs.eqBands)
    }

    Column(
        modifier = modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(
            text = "Default audio settings apply to all books unless overridden per book in the Sound menu.",
            style = MaterialTheme.typography.bodySmall,
            color = theme.muted,
        )

        SettingsToggleRow(
            title = "Auto-normalize loudness",
            subtitle = "Levels audiobooks to -16 LUFS using analyzed loudness",
            checked = prefs.autoNormalizeEnabled,
            onCheckedChange = { enabled -> onUpdate { it.copy(autoNormalizeEnabled = enabled) } },
        )

        SettingsToggleRow(
            title = "Spoken-word dynamic range compression",
            subtitle = "Raises quiet whispers and tames loud peaks",
            checked = prefs.drcEnabled,
            onCheckedChange = { enabled -> onUpdate { it.copy(drcEnabled = enabled) } },
        )

        HorizontalDivider(color = theme.border)

        Text(
            text = "Default volume boost: ${if (prefs.defaultVolumeBoostDb > 0) "+${prefs.defaultVolumeBoostDb} dB" else "Off"}",
            style = MaterialTheme.typography.labelLarge,
            color = theme.text,
            fontWeight = FontWeight.SemiBold,
        )
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            boostPresets.forEach { (db, label) ->
                val selected = prefs.defaultVolumeBoostDb == db
                FilterChip(
                    selected = selected,
                    onClick = { onUpdate { it.copy(defaultVolumeBoostDb = db) } },
                    label = { Text(label) },
                    colors = FilterChipDefaults.filterChipColors(
                        selectedContainerColor = theme.accent,
                        selectedLabelColor = theme.onAccent,
                        labelColor = theme.textSecondary,
                    ),
                    border = FilterChipDefaults.filterChipBorder(
                        enabled = true,
                        selected = selected,
                        borderColor = theme.border,
                        selectedBorderColor = theme.accent,
                    ),
                )
            }
        }

        HorizontalDivider(color = theme.border)

        Text(
            text = "Default vocal EQ",
            style = MaterialTheme.typography.labelLarge,
            color = theme.text,
            fontWeight = FontWeight.SemiBold,
        )
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            eqPresets.forEach { (id, label, bands) ->
                val selected = prefs.eqPreset == id
                FilterChip(
                    selected = selected,
                    onClick = { onUpdate { it.copy(eqPreset = id, eqBands = bands) } },
                    label = { Text(label) },
                    colors = FilterChipDefaults.filterChipColors(
                        selectedContainerColor = theme.accent,
                        selectedLabelColor = theme.onAccent,
                        labelColor = theme.textSecondary,
                    ),
                    border = FilterChipDefaults.filterChipBorder(
                        enabled = true,
                        selected = selected,
                        borderColor = theme.border,
                        selectedBorderColor = theme.accent,
                    ),
                )
            }
            val customSelected = prefs.eqPreset == "custom"
            FilterChip(
                selected = customSelected,
                onClick = { onUpdate { it.copy(eqPreset = "custom", eqBands = activeBands) } },
                label = { Text("Custom") },
                colors = FilterChipDefaults.filterChipColors(
                    selectedContainerColor = theme.accent,
                    selectedLabelColor = theme.onAccent,
                    labelColor = theme.textSecondary,
                ),
                border = FilterChipDefaults.filterChipBorder(
                    enabled = true,
                    selected = customSelected,
                    borderColor = theme.border,
                    selectedBorderColor = theme.accent,
                ),
            )
        }

        var draftBands by remember { mutableStateOf(activeBands) }
        LaunchedEffect(activeBands) {
            draftBands = activeBands
        }
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            bandLabels.forEachIndexed { idx, label ->
                val bandVal = draftBands.getOrElse(idx) { 0f }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        text = label,
                        style = MaterialTheme.typography.labelSmall,
                        color = theme.muted,
                        modifier = Modifier.width(50.dp),
                    )
                    PlayerSlider(
                        value = bandVal,
                        onValueChange = { raw ->
                            val snapped = (raw.coerceIn(-12f, 12f) * 2f).roundToInt() / 2f
                            val next = draftBands.toMutableList()
                            if (idx < next.size) {
                                next[idx] = snapped
                                draftBands = next
                            }
                        },
                        onValueChangeFinished = {
                            onUpdate { it.copy(eqPreset = "custom", eqBands = draftBands) }
                        },
                        valueRange = -12f..12f,
                        modifier = Modifier.weight(1f),
                        colors = SliderDefaults.colors(
                            thumbColor = theme.accent,
                            activeTrackColor = theme.accent,
                            inactiveTrackColor = theme.trackColor,
                        ),
                    )
                    Text(
                        text = if (bandVal >= 0f) {
                            String.format(java.util.Locale.US, "+%.1f", bandVal)
                        } else {
                            String.format(java.util.Locale.US, "%.1f", bandVal)
                        },
                        style = MaterialTheme.typography.labelSmall,
                        color = theme.textSecondary,
                        modifier = Modifier.width(40.dp),
                    )
                }
            }
        }
    }
}

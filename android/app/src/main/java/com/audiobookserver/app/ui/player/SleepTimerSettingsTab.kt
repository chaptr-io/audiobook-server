@file:androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)

package com.audiobookserver.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.audiobookserver.app.data.PlayerPreferencesDto
import com.audiobookserver.app.media.formatSleepDurationShort
import kotlin.math.roundToInt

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

                ShakeSensitivitySliderSection(
                    intensity = prefs.shakeToResetIntensity,
                    onIntensityChange = { next ->
                        onUpdate { it.copy(shakeToResetIntensity = next) }
                    },
                )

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

        val fadeDurationLabel = formatSleepDurationShort(prefs.sleepTimerFadeOutSec)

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

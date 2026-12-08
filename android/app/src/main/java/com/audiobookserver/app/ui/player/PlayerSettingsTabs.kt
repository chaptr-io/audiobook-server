package com.audiobookserver.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.audiobookserver.app.data.PlayerPreferencesDto
import com.audiobookserver.app.media.ShakeIntensity
import kotlin.math.roundToInt

@Composable
internal fun PlaybackSettingsTab(
    prefs: PlayerPreferencesDto,
    onUpdate: ((PlayerPreferencesDto) -> PlayerPreferencesDto) -> Unit,
    onPlayTonePreview: (event: String, preset: String, loudnessPercent: Int, duckPercent: Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val theme = LocalVisualTheme.current
    val skipOptions = SKIP_INTERVAL_OPTIONS.map { it to "${it}s" }
    val smartRewindOptions = SMART_REWIND_MAX_OPTIONS.map { it to "${it}s" }
    val effectiveHeadsetLoudness = prefs.headsetRewindToneLoudness ?: 80

    Column(
        modifier = modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        SettingsToggleRow(
            title = "Chapter-Track Scrubber",
            subtitle = "Show progress within the current chapter",
            checked = prefs.useChapterTrack,
            onCheckedChange = { checked -> onUpdate { it.copy(useChapterTrack = checked) } },
        )
        SettingsToggleRow(
            title = "Chapter Skip Buttons",
            subtitle = "Show previous/next chapter buttons in player",
            checked = prefs.showChapterSkipButtons,
            onCheckedChange = { checked -> onUpdate { it.copy(showChapterSkipButtons = checked) } },
        )

        Text("Rewind Interval", color = theme.text, style = MaterialTheme.typography.labelLarge)
        ChipOptionRow(
            options = skipOptions,
            selectedValue = prefs.rewindSec,
            onSelect = { sec -> onUpdate { it.copy(rewindSec = sec) } },
        )

        Text("Forward Interval", color = theme.text, style = MaterialTheme.typography.labelLarge)
        ChipOptionRow(
            options = skipOptions,
            selectedValue = prefs.forwardSec,
            onSelect = { sec -> onUpdate { it.copy(forwardSec = sec) } },
        )

        SettingsToggleRow(
            title = "Smart Rewind on Resume",
            subtitle = "Automatically rewind slightly based on time away",
            checked = prefs.smartRewindEnabled,
            onCheckedChange = { checked -> onUpdate { it.copy(smartRewindEnabled = checked) } },
        )
        if (prefs.smartRewindEnabled) {
            Text("Max Smart Rewind", color = theme.muted, style = MaterialTheme.typography.labelMedium)
            ChipOptionRow(
                options = smartRewindOptions,
                selectedValue = prefs.smartRewindMaxSec,
                onSelect = { sec -> onUpdate { it.copy(smartRewindMaxSec = sec) } },
            )
        }

        HorizontalDivider(color = theme.border)

        SettingsCard {
            Text(
                text = "HEADSET CONTROLS",
                color = theme.muted,
                style = MaterialTheme.typography.labelSmall,
                fontWeight = FontWeight.SemiBold,
            )
            SettingsToggleRow(
                title = "Double-tap Rewind Tone",
                subtitle = "Play a short single tone when double-tapping headset play/pause to rewind",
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
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        // Card 1: Shake to Reset
        SettingsCard {
            SettingsToggleRow(
                title = "Shake to Reset",
                subtitle = "Shake phone to restart an active sleep timer",
                checked = prefs.shakeToResetSleepTimer,
                onCheckedChange = { checked -> onUpdate { it.copy(shakeToResetSleepTimer = checked) } },
            )

            if (prefs.shakeToResetSleepTimer) {
                HorizontalDivider(color = theme.border)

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
                        "${prefs.shakeToResetIntensity}% · ${ShakeIntensity.labelFor(prefs.shakeToResetIntensity)}",
                        color = theme.accent,
                        style = MaterialTheme.typography.labelMedium,
                    )
                }
                PlayerSlider(
                    value = prefs.shakeToResetIntensity.toFloat(),
                    onValueChange = { raw ->
                        val next = raw.roundToInt().coerceIn(0, 100)
                        if (next != prefs.shakeToResetIntensity) {
                            onUpdate { it.copy(shakeToResetIntensity = next) }
                        }
                    },
                    valueRange = 0f..100f,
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

        // Card 2: Ending Warning
        SettingsCard {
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
    }
}

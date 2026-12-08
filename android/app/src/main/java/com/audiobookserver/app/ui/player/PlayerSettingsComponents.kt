package com.audiobookserver.app.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.audiobookserver.app.media.formatSleepDurationShort
import com.audiobookserver.app.media.parseSleepDurationMinutesSeconds

@Composable
internal fun SettingsCard(
    content: @Composable ColumnScope.() -> Unit,
) {
    val theme = LocalVisualTheme.current
    Surface(
        color = theme.surface,
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(1.dp, theme.border),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            content = content,
        )
    }
}

@Composable
internal fun SettingsToggleRow(
    title: String,
    subtitle: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
) {
    val theme = LocalVisualTheme.current
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Column(modifier = Modifier.weight(1f).padding(end = 8.dp)) {
            Text(title, color = theme.text, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
            Text(subtitle, color = theme.muted, style = MaterialTheme.typography.labelSmall)
        }
        Switch(
            checked = checked,
            onCheckedChange = onCheckedChange,
            colors = SwitchDefaults.colors(
                checkedThumbColor = theme.onAccent,
                checkedTrackColor = theme.accent,
                uncheckedThumbColor = theme.muted,
                uncheckedTrackColor = theme.surfaceElevated,
                uncheckedBorderColor = theme.border,
            ),
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun <T> ChipOptionRow(
    options: List<Pair<T, String>>,
    selectedValue: T,
    onSelect: (T) -> Unit,
) {
    val theme = LocalVisualTheme.current
    FlowRow(
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        options.forEach { (value, label) ->
            val selected = value == selectedValue
            FilterChip(
                selected = selected,
                onClick = { onSelect(value) },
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
}

@Composable
internal fun ToneLoudnessSliderRow(
    loudness: Int,
    onLoudnessChange: (Int) -> Unit,
) {
    val theme = LocalVisualTheme.current
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text("Loudness", color = theme.muted, style = MaterialTheme.typography.labelMedium)
        Text(
            text = if (loudness == 0) "Muted" else "$loudness%",
            color = theme.accent,
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.SemiBold,
        )
    }
    PlayerSlider(
        value = loudness.toFloat(),
        onValueChange = { v -> onLoudnessChange(v.toInt().coerceIn(0, 100)) },
        valueRange = 0f..100f,
        colors = SliderDefaults.colors(
            thumbColor = theme.accent,
            activeTrackColor = theme.accent,
            inactiveTrackColor = theme.border,
        ),
    )
}

@Composable
internal fun ToneDuckingSliderRow(
    duckPercent: Int,
    onDuckPercentChange: (Int) -> Unit,
) {
    val theme = LocalVisualTheme.current
    val clamped = duckPercent.coerceIn(0, 100)
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text("Playback ducking", color = theme.muted, style = MaterialTheme.typography.labelMedium)
        Text(
            text = when {
                clamped <= 0 -> "Off"
                clamped >= 100 -> "Mute"
                else -> "-$clamped%"
            },
            color = theme.accent,
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.SemiBold,
        )
    }
    PlayerSlider(
        value = clamped.toFloat(),
        onValueChange = { v -> onDuckPercentChange(v.toInt().coerceIn(0, 100)) },
        valueRange = 0f..100f,
        colors = SliderDefaults.colors(
            thumbColor = theme.accent,
            activeTrackColor = theme.accent,
            inactiveTrackColor = theme.border,
        ),
    )
    Text(
        text = "Lowers audiobook volume while the tone plays (0% = off, 100% = mute).",
        color = theme.muted,
        style = MaterialTheme.typography.bodySmall,
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun DurationPresetWithCustomSection(
    title: String,
    valueSec: Int,
    presets: List<Pair<Int, String>>,
    zeroLabel: String?,
    allowZero: Boolean,
    onSelectSec: (Int) -> Unit,
) {
    val theme = LocalVisualTheme.current
    val isCustomValue = presets.none { it.first == valueSec }
    var customExpanded by remember { mutableStateOf(isCustomValue) }
    var minInput by remember { mutableStateOf((valueSec.coerceAtLeast(0) / 60).toString()) }
    var secInput by remember { mutableStateOf((valueSec.coerceAtLeast(0) % 60).toString()) }
    var errorText by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(valueSec) {
        val safe = valueSec.coerceAtLeast(0)
        minInput = (safe / 60).toString()
        secInput = (safe % 60).toString()
        errorText = null
        if (presets.none { it.first == valueSec }) {
            customExpanded = true
        }
    }

    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(title, color = theme.muted, style = MaterialTheme.typography.labelMedium)
        Text(
            text = formatSleepDurationShort(valueSec, zeroLabel),
            color = theme.accent,
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.SemiBold,
        )
    }

    FlowRow(
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        presets.forEach { (sec, label) ->
            val selected = valueSec == sec && !customExpanded
            FilterChip(
                selected = selected,
                onClick = {
                    customExpanded = false
                    errorText = null
                    onSelectSec(sec)
                },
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
        val customSelected = isCustomValue || customExpanded
        FilterChip(
            selected = customSelected,
            onClick = { customExpanded = !customExpanded },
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

    if (customExpanded) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                val fieldColors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = theme.accent,
                    unfocusedBorderColor = theme.border,
                    focusedTextColor = theme.text,
                    unfocusedTextColor = theme.text,
                    focusedLabelColor = theme.accent,
                    unfocusedLabelColor = theme.muted,
                    cursorColor = theme.accent,
                )
                OutlinedTextField(
                    value = minInput,
                    onValueChange = { raw ->
                        minInput = raw.filter { it.isDigit() }.take(3)
                        errorText = null
                    },
                    label = { Text("Min") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    modifier = Modifier.weight(1f),
                    colors = fieldColors,
                )
                OutlinedTextField(
                    value = secInput,
                    onValueChange = { raw ->
                        secInput = raw.filter { it.isDigit() }.take(4)
                        errorText = null
                    },
                    label = { Text("Sec") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    modifier = Modifier.weight(1f),
                    colors = fieldColors,
                )
                Button(
                    onClick = {
                        val (parsed, err) = parseSleepDurationMinutesSeconds(
                            minutesRaw = minInput,
                            secondsRaw = secInput,
                            allowZero = allowZero,
                        )
                        if (parsed == null) {
                            errorText = err
                        } else {
                            errorText = null
                            minInput = (parsed / 60).toString()
                            secInput = (parsed % 60).toString()
                            onSelectSec(parsed)
                        }
                    },
                    colors = ButtonDefaults.buttonColors(
                        containerColor = theme.accent,
                        contentColor = theme.onAccent,
                    ),
                    contentPadding = PaddingValues(horizontal = 14.dp, vertical = 10.dp),
                ) {
                    Text("Apply", fontWeight = FontWeight.SemiBold)
                }
            }
            Text(
                text = errorText ?: if (allowZero) "0 = anytime, or 5s–60m" else "5s–60m",
                color = if (errorText != null) MaterialTheme.colorScheme.error else theme.muted,
                style = MaterialTheme.typography.labelSmall,
            )
        }
    }
}

@Composable
internal fun TonePresetPickerRow(
    selectedPreset: String,
    previewEnabled: Boolean,
    options: List<Pair<String, String>> = TONE_PRESET_OPTIONS,
    onSelectPreset: (String) -> Unit,
    onPreview: () -> Unit,
) {
    val theme = LocalVisualTheme.current
    var expanded by remember { mutableStateOf(false) }
    val selectedLabel = options.firstOrNull { it.first == selectedPreset }?.second
        ?: options.firstOrNull()?.second
        ?: "Soft Chime"

    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = "Sound",
            color = theme.muted,
            style = MaterialTheme.typography.labelMedium,
        )
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Box {
                OutlinedButton(
                    onClick = { expanded = true },
                    border = BorderStroke(1.dp, theme.border),
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                ) {
                    Text(
                        text = "$selectedLabel ▾",
                        color = theme.text,
                        style = MaterialTheme.typography.labelMedium,
                    )
                }
                DropdownMenu(
                    expanded = expanded,
                    onDismissRequest = { expanded = false },
                    containerColor = theme.surfaceElevated,
                    border = BorderStroke(1.dp, theme.border),
                ) {
                    options.forEach { (key, label) ->
                        val isSelected = key == selectedPreset
                        DropdownMenuItem(
                            text = {
                                Text(
                                    text = label,
                                    color = if (isSelected) theme.accent else theme.text,
                                    fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Normal,
                                )
                            },
                            onClick = {
                                expanded = false
                                onSelectPreset(key)
                            },
                        )
                    }
                }
            }
            TextButton(
                onClick = onPreview,
                enabled = previewEnabled,
                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp),
            ) {
                Text(
                    text = "Preview",
                    color = if (previewEnabled) theme.accent else theme.muted,
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.SemiBold,
                )
            }
        }
    }
}

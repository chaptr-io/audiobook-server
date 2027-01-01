package com.audiobookserver.app.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.layout.size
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
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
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
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.audiobookserver.app.R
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
internal fun CollapsibleSettingsPanel(
    title: String,
    summary: String? = null,
    defaultOpen: Boolean = false,
    content: @Composable ColumnScope.() -> Unit,
) {
    val theme = LocalVisualTheme.current
    var open by remember { mutableStateOf(defaultOpen) }

    Surface(
        color = theme.surface,
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(1.dp, theme.border),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.fillMaxWidth()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable { open = !open }
                    .padding(horizontal = 14.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(
                    text = title.uppercase(),
                    color = theme.muted,
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    if (!summary.isNullOrBlank()) {
                        Surface(
                            color = theme.surfaceElevated,
                            shape = RoundedCornerShape(999.dp),
                        ) {
                            Text(
                                text = summary,
                                color = theme.text,
                                style = MaterialTheme.typography.labelSmall,
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                            )
                        }
                    }
                    Icon(
                        painter = painterResource(R.drawable.ic_lucide_chevron_down),
                        contentDescription = if (open) "Collapse $title" else "Expand $title",
                        tint = theme.muted,
                        modifier = Modifier
                            .size(16.dp)
                            .rotate(if (open) 180f else 0f),
                    )
                }
            }

            AnimatedVisibility(visible = open) {
                Column(modifier = Modifier.fillMaxWidth()) {
                    HorizontalDivider(color = theme.border)
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(14.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                        content = content,
                    )
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun SecondsPresetWithCustomSection(
    title: String,
    valueSec: Int,
    presets: List<Pair<Int, String>>,
    minSec: Int,
    maxSec: Int,
    formatValue: (Int) -> String = { "${it}s" },
    onSelectSec: (Int) -> Unit,
) {
    val theme = LocalVisualTheme.current
    val isCustomValue = presets.none { it.first == valueSec }
    var customExpanded by remember { mutableStateOf(isCustomValue) }
    var secInput by remember { mutableStateOf(valueSec.toString()) }
    var errorText by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(valueSec) {
        secInput = valueSec.toString()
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
        Text(title, color = theme.text, style = MaterialTheme.typography.labelLarge)
        Text(
            text = formatValue(valueSec),
            color = theme.accent,
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.SemiBold,
        )
    }

    FlowRow(
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        presets.forEach { (presetSec, label) ->
            val selected = valueSec == presetSec
            FilterChip(
                selected = selected,
                onClick = {
                    customExpanded = false
                    errorText = null
                    onSelectSec(presetSec)
                },
                label = { Text(label, style = MaterialTheme.typography.labelSmall) },
                colors = FilterChipDefaults.filterChipColors(
                    selectedContainerColor = theme.accent,
                    selectedLabelColor = theme.onAccent,
                    containerColor = theme.surfaceElevated,
                    labelColor = theme.text,
                ),
            )
        }
        FilterChip(
            selected = customExpanded || isCustomValue,
            onClick = { customExpanded = !customExpanded },
            label = { Text("Custom", style = MaterialTheme.typography.labelSmall) },
            colors = FilterChipDefaults.filterChipColors(
                selectedContainerColor = theme.accent,
                selectedLabelColor = theme.onAccent,
                containerColor = theme.surfaceElevated,
                labelColor = theme.text,
            ),
        )
    }

    if (customExpanded || isCustomValue) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            OutlinedTextField(
                value = secInput,
                onValueChange = { raw ->
                    secInput = raw.filter { it.isDigit() }.take(4)
                    errorText = null
                },
                label = { Text("Seconds ($minSec–$maxSec)") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                modifier = Modifier.weight(1f),
            )
            OutlinedButton(
                onClick = {
                    val parsed = secInput.trim().toIntOrNull()
                    if (parsed == null || parsed !in minSec..maxSec) {
                        errorText = "Enter a whole number between $minSec and $maxSec seconds."
                    } else {
                        errorText = null
                        onSelectSec(parsed)
                    }
                },
            ) {
                Text("Apply")
            }
        }
        errorText?.let { err ->
            Text(
                text = err,
                color = MaterialTheme.colorScheme.error,
                style = MaterialTheme.typography.labelSmall,
            )
        }
    }
}

@Composable
internal fun SettingsToggleRow(
    title: String,
    subtitle: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    titleAccessory: (@Composable () -> Unit)? = null,
) {
    val theme = LocalVisualTheme.current
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Column(modifier = Modifier.weight(1f).padding(end = 8.dp)) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text(title, color = theme.text, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
                titleAccessory?.invoke()
            }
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
    var draftLoudness by remember { mutableIntStateOf(loudness.coerceIn(0, 100)) }
    LaunchedEffect(loudness) {
        draftLoudness = loudness.coerceIn(0, 100)
    }
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text("Loudness", color = theme.muted, style = MaterialTheme.typography.labelMedium)
        Text(
            text = if (draftLoudness == 0) "Muted" else "$draftLoudness%",
            color = theme.accent,
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.SemiBold,
        )
    }
    PlayerSlider(
        value = draftLoudness.toFloat(),
        onValueChange = { v -> draftLoudness = v.toInt().coerceIn(0, 100) },
        onValueChangeFinished = {
            if (draftLoudness != loudness) {
                onLoudnessChange(draftLoudness)
            }
        },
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
    var draftDuck by remember { mutableIntStateOf(clamped) }
    LaunchedEffect(clamped) {
        draftDuck = clamped
    }
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text("Playback ducking", color = theme.muted, style = MaterialTheme.typography.labelMedium)
        Text(
            text = when {
                draftDuck <= 0 -> "Off"
                draftDuck >= 100 -> "Mute"
                else -> "-$draftDuck%"
            },
            color = theme.accent,
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.SemiBold,
        )
    }
    PlayerSlider(
        value = draftDuck.toFloat(),
        onValueChange = { v -> draftDuck = v.toInt().coerceIn(0, 100) },
        onValueChangeFinished = {
            if (draftDuck != clamped) {
                onDuckPercentChange(draftDuck)
            }
        },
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

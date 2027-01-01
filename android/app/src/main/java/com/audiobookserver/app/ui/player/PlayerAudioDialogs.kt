@file:androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)

package com.audiobookserver.app.ui


import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.audiobookserver.app.R
import kotlin.math.roundToInt

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun OfflineSpeedDialog(
    currentRate: Float,
    defaultRate: Float,
    hasExplicitBookOverride: Boolean = false,
    onSetRate: (Double) -> Unit,
    onResetToDefault: () -> Unit = { onSetRate(defaultRate.toDouble()) },
    onDismiss: () -> Unit,
) {
    val theme = LocalVisualTheme.current
    val hasBookOverride =
        hasExplicitBookOverride || kotlin.math.abs(currentRate - defaultRate) >= 0.005f
    var draftRate by remember { mutableFloatStateOf(currentRate.coerceIn(0.5f, 3.0f)) }
    LaunchedEffect(currentRate) {
        draftRate = currentRate.coerceIn(0.5f, 3.0f)
    }
    PlayerModalDialogCard(
        containerColor = theme.surface,
        titleContentColor = theme.text,
        title = {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text("Playback Speed")
                if (hasBookOverride) {
                    Surface(
                        color = theme.surfaceElevated,
                        shape = RoundedCornerShape(999.dp),
                        border = BorderStroke(1.dp, theme.border),
                    ) {
                        Text(
                            text = "Book override",
                            style = MaterialTheme.typography.labelSmall,
                            color = theme.textSecondary,
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                        )
                    }
                }
            }
        },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(16.dp),
                ) {
                    OutlinedButton(
                        onClick = {
                            val next = ((draftRate - 0.025f).coerceIn(0.5f, 3.0f) * 40f).roundToInt() / 40.0
                            draftRate = next.toFloat()
                            onSetRate(next)
                        },
                        enabled = draftRate > 0.501f,
                        border = BorderStroke(1.dp, theme.border),
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                    ) {
                        Text("-0.025x", color = if (draftRate > 0.501f) theme.text else theme.muted)
                    }
                    Text(
                        text = OfflineChapterTimeline.formatPlaybackRate(draftRate),
                        color = theme.accent,
                        style = MaterialTheme.typography.headlineSmall,
                        fontWeight = FontWeight.Bold,
                    )
                    OutlinedButton(
                        onClick = {
                            val next = ((draftRate + 0.025f).coerceIn(0.5f, 3.0f) * 40f).roundToInt() / 40.0
                            draftRate = next.toFloat()
                            onSetRate(next)
                        },
                        enabled = draftRate < 2.999f,
                        border = BorderStroke(1.dp, theme.border),
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                    ) {
                        Text("+0.025x", color = if (draftRate < 2.999f) theme.text else theme.muted)
                    }
                }
                PlayerSlider(
                    value = draftRate,
                    onValueChange = { raw ->
                        draftRate = ((raw.coerceIn(0.5f, 3.0f) * 40f).roundToInt() / 40f)
                    },
                    onValueChangeFinished = {
                        val snapped = (draftRate.coerceIn(0.5f, 3.0f) * 40f).roundToInt() / 40.0
                        onSetRate(snapped)
                    },
                    valueRange = 0.5f..3.0f,
                    colors = SliderDefaults.colors(
                        thumbColor = theme.accent,
                        activeTrackColor = theme.accent,
                        inactiveTrackColor = theme.trackColor,
                    ),
                    modifier = Modifier.fillMaxWidth(),
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text("0.5x", style = MaterialTheme.typography.labelSmall, color = theme.muted)
                    Text(
                        "Default: ${OfflineChapterTimeline.formatPlaybackRate(defaultRate)}",
                        style = MaterialTheme.typography.labelSmall,
                        color = theme.muted,
                    )
                    Text("3.0x", style = MaterialTheme.typography.labelSmall, color = theme.muted)
                }
                if (hasBookOverride) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.Start,
                    ) {
                        TextButton(
                            onClick = onResetToDefault,
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                        ) {
                            Text("Reset to default", color = theme.textSecondary)
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) {
                Text("Done", color = theme.accent)
            }
        },
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun OfflineVolumeBoostDialog(
    autoNormalizeEnabled: Boolean,
    defaultAutoNormalizeEnabled: Boolean,
    drcEnabled: Boolean,
    defaultDrcEnabled: Boolean,
    bookLoudnessLufs: Double?,
    currentBoostDb: Int,
    defaultBoostDb: Int,
    currentEqPreset: String,
    currentEqBands: List<Float>,
    defaultEqPreset: String,
    defaultEqBands: List<Float>,
    hasExplicitLevelingOverride: Boolean = false,
    hasExplicitBoostOverride: Boolean = false,
    hasExplicitEqOverride: Boolean = false,
    onSetAudioLeveling: (Boolean) -> Unit,
    onSetDrcEnabled: (Boolean) -> Unit,
    onSetBoostDb: (Int) -> Unit,
    onSetAudioEq: (String, String) -> Unit,
    onResetOverride: (String) -> Unit = {},
    onDismiss: () -> Unit,
) {
    val theme = LocalVisualTheme.current
    val boostPresets = listOf(
        0 to "Off",
        3 to "+3 dB",
        6 to "+6 dB",
        9 to "+9 dB",
        12 to "+12 dB",
    )
    val eqPresets = listOf(
        Triple("off", "Off", com.audiobookserver.app.media.SpeechAudioProcessor.EQ_PRESET_BANDS["off"]!!),
        Triple("vocal_clarity", "Vocal", com.audiobookserver.app.media.SpeechAudioProcessor.EQ_PRESET_BANDS["vocal_clarity"]!!),
        Triple("reduce_bass", "De-boom", com.audiobookserver.app.media.SpeechAudioProcessor.EQ_PRESET_BANDS["reduce_bass"]!!),
        Triple("treble_boost", "Crisp", com.audiobookserver.app.media.SpeechAudioProcessor.EQ_PRESET_BANDS["treble_boost"]!!),
        Triple("warm", "Warm", com.audiobookserver.app.media.SpeechAudioProcessor.EQ_PRESET_BANDS["warm"]!!),
    )
    val bandLabels = listOf("60 Hz", "230 Hz", "910 Hz", "3.6 kHz", "14 kHz")
    val activeBands = remember(currentEqPreset, currentEqBands) {
        if (currentEqPreset == "custom") {
            if (currentEqBands.size == 5) currentEqBands else listOf(0f, 0f, 0f, 0f, 0f)
        } else {
            eqPresets.firstOrNull { it.first == currentEqPreset }?.third ?: listOf(0f, 0f, 0f, 0f, 0f)
        }
    }
    val resolvedDefaultBands = remember(defaultEqPreset, defaultEqBands) {
        if (defaultEqPreset == "custom") {
            if (defaultEqBands.size == 5) defaultEqBands else listOf(0f, 0f, 0f, 0f, 0f)
        } else {
            eqPresets.firstOrNull { it.first == defaultEqPreset }?.third ?: listOf(0f, 0f, 0f, 0f, 0f)
        }
    }
    val hasBookEqOverride = remember(
        hasExplicitEqOverride,
        currentEqPreset,
        activeBands,
        defaultEqPreset,
        resolvedDefaultBands,
    ) {
        hasExplicitEqOverride ||
            currentEqPreset != defaultEqPreset ||
            activeBands.indices.any { idx ->
                kotlin.math.abs(activeBands[idx] - resolvedDefaultBands.getOrElse(idx) { 0f }) > 0.01f
            }
    }
    fun encodeBands(bands: List<Float>): String =
        bands.joinToString(prefix = "[", postfix = "]") { ((it * 2f).roundToInt() / 2f).toString() }

    Surface(
        color = theme.bg,
        modifier = Modifier.fillMaxSize(),
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding(),
        ) {
            // Header
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(theme.surface)
                    .padding(horizontal = 16.dp, vertical = 14.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "Sound",
                        color = theme.text,
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.Bold,
                    )
                    Text(
                        text = "Audio leveling, volume boost, and vocal equalizer.",
                        color = theme.muted,
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
                IconButton(onClick = onDismiss) {
                    Icon(
                        painter = painterResource(R.drawable.ic_lucide_x),
                        contentDescription = "Close sound settings",
                        tint = theme.textSecondary,
                        modifier = Modifier.size(22.dp),
                    )
                }
            }

            HorizontalDivider(color = theme.border)

            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f)
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 16.dp, vertical = 16.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                val safeLufs = com.audiobookserver.app.media.SpeechAudioProcessor.sanitizeNullableBookLoudnessLufs(bookLoudnessLufs)
                val autoNormalizeSubtitle = if (safeLufs != null) {
                    val gainDb = (-16.0 - safeLufs).coerceIn(-6.0, 18.0)
                    val formatted = if (gainDb >= 0.0) {
                        String.format(java.util.Locale.US, "+%.1f dB", gainDb)
                    } else {
                        String.format(java.util.Locale.US, "%.1f dB", gainDb)
                    }
                    "Levels book to -16 LUFS ($formatted)"
                } else {
                    "Not yet analyzed for this book"
                }

                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { onSetAudioLeveling(!autoNormalizeEnabled) }
                            .padding(vertical = 2.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Auto-normalize",
                                style = MaterialTheme.typography.titleSmall,
                                color = theme.text,
                                fontWeight = FontWeight.SemiBold,
                            )
                            Text(
                                text = autoNormalizeSubtitle,
                                style = MaterialTheme.typography.bodySmall,
                                color = theme.muted,
                            )
                        }
                        Switch(
                            checked = autoNormalizeEnabled,
                            onCheckedChange = { checked ->
                                onSetAudioLeveling(checked)
                            },
                            colors = SwitchDefaults.colors(
                                checkedThumbColor = theme.onAccent,
                                checkedTrackColor = theme.accent,
                                uncheckedThumbColor = theme.textSecondary,
                                uncheckedTrackColor = theme.surfaceElevated,
                                uncheckedBorderColor = theme.border,
                            ),
                        )
                    }
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { onSetDrcEnabled(!drcEnabled) }
                            .padding(vertical = 2.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Dynamic range compression",
                                style = MaterialTheme.typography.titleSmall,
                                color = theme.text,
                                fontWeight = FontWeight.SemiBold,
                            )
                            Text(
                                text = "Evens out whispers & loud moments",
                                style = MaterialTheme.typography.bodySmall,
                                color = theme.muted,
                            )
                        }
                        Switch(
                            checked = drcEnabled,
                            onCheckedChange = { checked ->
                                onSetDrcEnabled(checked)
                            },
                            colors = SwitchDefaults.colors(
                                checkedThumbColor = theme.onAccent,
                                checkedTrackColor = theme.accent,
                                uncheckedThumbColor = theme.textSecondary,
                                uncheckedTrackColor = theme.surfaceElevated,
                                uncheckedBorderColor = theme.border,
                            ),
                        )
                    }
                    val hasLevelingOverride =
                        hasExplicitLevelingOverride ||
                            autoNormalizeEnabled != defaultAutoNormalizeEnabled ||
                            drcEnabled != defaultDrcEnabled
                    if (hasLevelingOverride) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Surface(
                                color = theme.surfaceElevated,
                                shape = RoundedCornerShape(999.dp),
                                border = BorderStroke(1.dp, theme.border),
                            ) {
                                Text(
                                    text = "Book override",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = theme.textSecondary,
                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                                )
                            }
                            TextButton(
                                onClick = { onResetOverride("leveling") },
                                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                            ) {
                                Text("Reset", style = MaterialTheme.typography.labelMedium, color = theme.textSecondary)
                            }
                        }
                    }
                }

                HorizontalDivider(color = theme.border)

                val hasBoostOverride =
                    hasExplicitBoostOverride || currentBoostDb != defaultBoostDb
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Text(
                            text = "Volume boost: ${if (currentBoostDb > 0) "+$currentBoostDb dB" else "Off"}",
                            style = MaterialTheme.typography.titleSmall,
                            color = theme.accent,
                            fontWeight = FontWeight.SemiBold,
                        )
                        if (hasBoostOverride) {
                            Surface(
                                color = theme.surfaceElevated,
                                shape = RoundedCornerShape(999.dp),
                                border = BorderStroke(1.dp, theme.border),
                            ) {
                                Text(
                                    text = "Book override",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = theme.textSecondary,
                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                                )
                            }
                        }
                    }
                    if (hasBoostOverride) {
                        TextButton(
                            onClick = { onResetOverride("boost") },
                            contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp),
                        ) {
                            Text("Reset", style = MaterialTheme.typography.labelMedium, color = theme.textSecondary)
                        }
                    }
                }
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    boostPresets.forEach { (db, label) ->
                        val selected = currentBoostDb == db
                        FilterChip(
                            selected = selected,
                            onClick = { onSetBoostDb(db) },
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

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Text(
                            text = "Vocal EQ",
                            style = MaterialTheme.typography.titleSmall,
                            color = theme.accent,
                            fontWeight = FontWeight.SemiBold,
                        )
                        if (hasBookEqOverride) {
                            Surface(
                                color = theme.surfaceElevated,
                                shape = RoundedCornerShape(999.dp),
                                border = BorderStroke(1.dp, theme.border),
                            ) {
                                Text(
                                    text = "Book override",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = theme.textSecondary,
                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                                )
                            }
                        }
                    }
                    if (hasBookEqOverride) {
                        TextButton(
                            onClick = { onResetOverride("eq") },
                            contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp),
                        ) {
                            Text(
                                text = "Reset",
                                style = MaterialTheme.typography.labelMedium,
                                color = theme.textSecondary,
                            )
                        }
                    }
                }
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    eqPresets.forEach { (id, label, bands) ->
                        val selected = currentEqPreset == id
                        FilterChip(
                            selected = selected,
                            onClick = { onSetAudioEq(id, encodeBands(bands)) },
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
                    val customSelected = currentEqPreset == "custom"
                    FilterChip(
                        selected = customSelected,
                        onClick = { onSetAudioEq("custom", encodeBands(activeBands)) },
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
                        val db = draftBands.getOrElse(idx) { 0f }
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            Text(
                                text = label,
                                style = MaterialTheme.typography.labelMedium,
                                color = theme.muted,
                                modifier = Modifier.width(52.dp),
                            )
                            PlayerSlider(
                                value = db,
                                onValueChange = { nextVal ->
                                    val snapped = (kotlin.math.round(nextVal * 2f) / 2f).coerceIn(-12f, 12f)
                                    val updated = draftBands.toMutableList()
                                    if (idx < updated.size) {
                                        updated[idx] = snapped
                                        draftBands = updated
                                    }
                                },
                                onValueChangeFinished = {
                                    onSetAudioEq("custom", encodeBands(draftBands))
                                },
                                valueRange = -12f..12f,
                                modifier = Modifier.weight(1f),
                                colors = SliderDefaults.colors(
                                    thumbColor = theme.accent,
                                    activeTrackColor = theme.accent,
                                    inactiveTrackColor = theme.trackColor,
                                ),
                            )
                            val formattedDb = if (db % 1f == 0f) {
                                if (db > 0f) "+${db.toInt()}" else "${db.toInt()}"
                            } else {
                                if (db > 0f) "+${"%.1f".format(db)}" else "%.1f".format(db)
                            }
                            Text(
                                text = formattedDb,
                                style = MaterialTheme.typography.labelMedium,
                                color = theme.textSecondary,
                                modifier = Modifier.width(36.dp),
                            )
                        }
                    }
                }
            }
        }
    }
}


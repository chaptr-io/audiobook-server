@file:androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)

package com.audiobookserver.app.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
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
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.audiobookserver.app.R
import com.audiobookserver.app.media.ShakeIntensity
import com.audiobookserver.app.media.SpeechAudioProcessor
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt

internal val VOLUME_BOOST_PRESETS: List<Pair<Int, String>> = listOf(
    0 to "Off",
    3 to "+3 dB",
    6 to "+6 dB",
    9 to "+9 dB",
    12 to "+12 dB",
)

internal val VOCAL_EQ_PRESET_OPTIONS: List<Triple<String, String, List<Float>>> = listOf(
    Triple("off", "Off", SpeechAudioProcessor.EQ_PRESET_BANDS["off"]!!),
    Triple("vocal_clarity", "Vocal", SpeechAudioProcessor.EQ_PRESET_BANDS["vocal_clarity"]!!),
    Triple("reduce_bass", "De-boom", SpeechAudioProcessor.EQ_PRESET_BANDS["reduce_bass"]!!),
    Triple("treble_boost", "Crisp", SpeechAudioProcessor.EQ_PRESET_BANDS["treble_boost"]!!),
    Triple("warm", "Warm", SpeechAudioProcessor.EQ_PRESET_BANDS["warm"]!!),
)

internal val EQ_BAND_LABELS: List<String> = listOf("60 Hz", "230 Hz", "910 Hz", "3.6 kHz", "14 kHz")

internal fun snapEqBandDb(raw: Float): Float {
    val safe = if (raw.isFinite()) raw.coerceIn(-12f, 12f) else 0f
    return ((safe * 2f).roundToInt() / 2f).coerceIn(-12f, 12f)
}

internal fun formatEqBandDbLabel(db: Float): String {
    val snapped = snapEqBandDb(db)
    val normalized = if (abs(snapped) < 0.05f) 0f else snapped
    return if (normalized >= 0f) {
        String.format(Locale.US, "+%.1f", normalized)
    } else {
        String.format(Locale.US, "%.1f", normalized)
    }
}

internal fun encodeEqBandsJson(bands: List<Float>): String = bands.joinToString(prefix = "[", postfix = "]") { band ->
    String.format(Locale.US, "%.1f", snapEqBandDb(band))
}

internal fun hasEqOverride(
    hasExplicitEqOverride: Boolean,
    currentEqPreset: String,
    activeBands: List<Float>,
    defaultEqPreset: String,
    defaultBands: List<Float>,
): Boolean = hasExplicitEqOverride ||
    currentEqPreset != defaultEqPreset ||
    activeBands.indices.any { idx ->
        abs(activeBands[idx] - defaultBands.getOrElse(idx) { 0f }) > 0.01f
    }

@Composable
internal fun BookOverrideBadgeRow(
    modifier: Modifier = Modifier,
    onReset: (() -> Unit)? = null,
) {
    val theme = LocalVisualTheme.current
    Row(
        modifier = modifier.fillMaxWidth(),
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
        if (onReset != null) {
            TextButton(
                onClick = onReset,
                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
            ) {
                Text(
                    text = "Reset",
                    style = MaterialTheme.typography.labelMedium,
                    color = theme.textSecondary,
                )
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun VolumeBoostChipRow(
    selectedDb: Int,
    onSelectDb: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val theme = LocalVisualTheme.current
    FlowRow(
        modifier = modifier,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        VOLUME_BOOST_PRESETS.forEach { (db, label) ->
            val selected = selectedDb == db
            FilterChip(
                selected = selected,
                onClick = { onSelectDb(db) },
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

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun VocalEqControlsSection(
    selectedPreset: String,
    activeBands: List<Float>,
    onSelectPreset: (presetId: String, bands: List<Float>) -> Unit,
    onBandsChanged: (bands: List<Float>) -> Unit,
    labelWidthDp: Int = 50,
    valueWidthDp: Int = 40,
    modifier: Modifier = Modifier,
) {
    val theme = LocalVisualTheme.current
    Column(
        modifier = modifier,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            VOCAL_EQ_PRESET_OPTIONS.forEach { (id, label, bands) ->
                val selected = selectedPreset == id
                FilterChip(
                    selected = selected,
                    onClick = { onSelectPreset(id, bands) },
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
            val customSelected = selectedPreset == "custom"
            FilterChip(
                selected = customSelected,
                onClick = { onSelectPreset("custom", activeBands) },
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
            EQ_BAND_LABELS.forEachIndexed { idx, label ->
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
                        modifier = Modifier.width(labelWidthDp.dp),
                    )
                    PlayerSlider(
                        value = bandVal,
                        onValueChange = { raw ->
                            val snapped = snapEqBandDb(raw)
                            val next = draftBands.toMutableList()
                            if (idx < next.size) {
                                next[idx] = snapped
                                draftBands = next
                            }
                        },
                        onValueChangeFinished = {
                            onBandsChanged(draftBands)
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
                        text = formatEqBandDbLabel(bandVal),
                        style = MaterialTheme.typography.labelSmall,
                        color = theme.textSecondary,
                        modifier = Modifier.width(valueWidthDp.dp),
                    )
                }
            }
        }
    }
}

@Composable
internal fun ShakeSensitivitySliderSection(
    intensity: Int,
    onIntensityChange: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val theme = LocalVisualTheme.current
    var draftIntensity by remember { mutableIntStateOf(intensity.coerceIn(0, 100)) }
    LaunchedEffect(intensity) {
        draftIntensity = intensity.coerceIn(0, 100)
    }

    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = "Sensitivity",
                color = theme.muted,
                style = MaterialTheme.typography.labelMedium,
            )
            Text(
                text = "$draftIntensity% · ${ShakeIntensity.labelFor(draftIntensity)}",
                color = theme.accent,
                style = MaterialTheme.typography.labelMedium,
            )
        }
        PlayerSlider(
            value = draftIntensity.toFloat(),
            onValueChange = { raw ->
                draftIntensity = raw.roundToInt().coerceIn(0, 100)
            },
            onValueChangeFinished = {
                if (draftIntensity != intensity) {
                    onIntensityChange(draftIntensity)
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
            Text(
                text = stringResource(R.string.sleep_shake_light),
                color = theme.muted,
                style = MaterialTheme.typography.labelSmall,
            )
            Text(
                text = stringResource(R.string.sleep_shake_medium),
                color = theme.muted,
                style = MaterialTheme.typography.labelSmall,
            )
            Text(
                text = stringResource(R.string.sleep_shake_strong),
                color = theme.muted,
                style = MaterialTheme.typography.labelSmall,
            )
        }
    }
}

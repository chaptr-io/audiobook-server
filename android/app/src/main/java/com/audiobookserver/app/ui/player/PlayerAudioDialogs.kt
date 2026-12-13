package com.audiobookserver.app.ui

import com.audiobookserver.app.media.formatOfflineClock
import com.audiobookserver.app.media.formatSleepDurationShort
import com.audiobookserver.app.media.parseSleepDurationMinutesSeconds

import android.content.Context
import android.graphics.Bitmap
import androidx.activity.compose.BackHandler
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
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
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.audiobookserver.app.R
import com.audiobookserver.app.data.BookDetailDto
import com.audiobookserver.app.data.BookDownloadStateDto
import com.audiobookserver.app.data.BookmarkDto
import com.audiobookserver.app.data.NativePlayerStateSnapshot
import com.audiobookserver.app.data.PlaybackHistoryStore
import com.audiobookserver.app.data.PlaybackPositionHistoryEntryDto
import com.audiobookserver.app.data.PlayerPreferencesDto
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlin.math.roundToInt

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun OfflineSpeedDialog(
    currentRate: Float,
    defaultRate: Float,
    onSetRate: (Double) -> Unit,
    onSetDefaultRate: (Float) -> Unit,
    onDismiss: () -> Unit,
) {
    val theme = LocalVisualTheme.current
    val hasBookOverride = kotlin.math.abs(currentRate - defaultRate) >= 0.005f
    AlertDialog(
        onDismissRequest = onDismiss,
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
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(16.dp),
                ) {
                    OutlinedButton(
                        onClick = {
                            val next = ((currentRate - 0.025f).coerceIn(0.5f, 3.0f) * 40f).roundToInt() / 40.0
                            onSetRate(next)
                        },
                        border = BorderStroke(1.dp, theme.border),
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                    ) {
                        Text("-0.025x", color = theme.text)
                    }
                    Text(
                        text = OfflineChapterTimeline.formatPlaybackRate(currentRate),
                        color = theme.accent,
                        style = MaterialTheme.typography.headlineSmall,
                        fontWeight = FontWeight.Bold,
                    )
                    OutlinedButton(
                        onClick = {
                            val next = ((currentRate + 0.025f).coerceIn(0.5f, 3.0f) * 40f).roundToInt() / 40.0
                            onSetRate(next)
                        },
                        border = BorderStroke(1.dp, theme.border),
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                    ) {
                        Text("+0.025x", color = theme.text)
                    }
                }
                PlayerSlider(
                    value = currentRate.coerceIn(0.5f, 3.0f),
                    onValueChange = { raw ->
                        val snapped = (raw.coerceIn(0.5f, 3.0f) * 40f).roundToInt() / 40.0
                        onSetRate(snapped)
                    },
                    valueRange = 0.5f..3.0f,
                    colors = SliderDefaults.colors(
                        thumbColor = theme.accent,
                        activeTrackColor = theme.accent,
                        inactiveTrackColor = theme.border,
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
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        TextButton(
                            onClick = { onSetRate(defaultRate.toDouble()) },
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                        ) {
                            Text("Reset to default", color = theme.textSecondary)
                        }
                        TextButton(
                            onClick = { onSetDefaultRate(currentRate) },
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                        ) {
                            Text("Set as default", color = theme.accent)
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
    onSetAudioLeveling: (Boolean) -> Unit,
    onSetDefaultAutoNormalize: (Boolean) -> Unit,
    onSetDrcEnabled: (Boolean) -> Unit,
    onSetDefaultDrcEnabled: (Boolean) -> Unit,
    onSetBoostDb: (Int) -> Unit,
    onSetDefaultBoostDb: (Int) -> Unit,
    onSetAudioEq: (String, String) -> Unit,
    onSetDefaultAudioEq: (String, String) -> Unit,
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
        Triple("off", "Off", listOf(0f, 0f, 0f, 0f, 0f)),
        Triple("vocal_clarity", "Vocal", listOf(-3f, -1f, 3f, 4f, 1f)),
        Triple("reduce_bass", "De-boom", listOf(-6f, -3f, 0f, 1f, 0f)),
        Triple("treble_boost", "Crisp", listOf(0f, 0f, 1f, 3f, 5f)),
        Triple("warm", "Warm", listOf(2f, 2f, 0f, -1f, -2f)),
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
    val hasBookEqOverride = remember(currentEqPreset, activeBands, defaultEqPreset, resolvedDefaultBands) {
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
                val autoNormalizeSubtitle = if (bookLoudnessLufs != null && bookLoudnessLufs.isFinite()) {
                    val gainDb = (-16.0 - bookLoudnessLufs).coerceIn(-6.0, 18.0)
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
                        autoNormalizeEnabled != defaultAutoNormalizeEnabled || drcEnabled != defaultDrcEnabled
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
                            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                TextButton(
                                    onClick = {
                                        onSetAudioLeveling(defaultAutoNormalizeEnabled)
                                        onSetDrcEnabled(defaultDrcEnabled)
                                    },
                                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                                ) {
                                    Text("Reset", style = MaterialTheme.typography.labelMedium, color = theme.textSecondary)
                                }
                                TextButton(
                                    onClick = {
                                        onSetDefaultAutoNormalize(autoNormalizeEnabled)
                                        onSetDefaultDrcEnabled(drcEnabled)
                                    },
                                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                                ) {
                                    Text("Set as default", style = MaterialTheme.typography.labelMedium, color = theme.accent)
                                }
                            }
                        }
                    }
                }

                HorizontalDivider(color = theme.border)

                val hasBoostOverride = currentBoostDb != defaultBoostDb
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
                        Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                            TextButton(
                                onClick = { onSetBoostDb(defaultBoostDb) },
                                contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp),
                            ) {
                                Text("Reset", style = MaterialTheme.typography.labelMedium, color = theme.textSecondary)
                            }
                            TextButton(
                                onClick = { onSetDefaultBoostDb(currentBoostDb) },
                                contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp),
                            ) {
                                Text("Set default", style = MaterialTheme.typography.labelMedium, color = theme.accent)
                            }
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
                        Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                            TextButton(
                                onClick = { onSetAudioEq(defaultEqPreset, encodeBands(resolvedDefaultBands)) },
                                contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp),
                            ) {
                                Text(
                                    text = "Reset",
                                    style = MaterialTheme.typography.labelMedium,
                                    color = theme.textSecondary,
                                )
                            }
                            TextButton(
                                onClick = { onSetDefaultAudioEq(currentEqPreset, encodeBands(currentEqBands)) },
                                contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp),
                            ) {
                                Text(
                                    text = "Set default",
                                    style = MaterialTheme.typography.labelMedium,
                                    color = theme.accent,
                                )
                            }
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

                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    bandLabels.forEachIndexed { idx, label ->
                        val db = activeBands.getOrElse(idx) { 0f }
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
                                    val updated = activeBands.toMutableList()
                                    updated[idx] = snapped
                                    onSetAudioEq("custom", encodeBands(updated))
                                },
                                valueRange = -12f..12f,
                                modifier = Modifier.weight(1f),
                                colors = SliderDefaults.colors(
                                    thumbColor = theme.accent,
                                    activeTrackColor = theme.accent,
                                    inactiveTrackColor = theme.surfaceElevated,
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


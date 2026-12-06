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
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import com.audiobookserver.app.media.ShakeIntensity
import kotlin.math.roundToInt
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
internal fun OfflinePlayerSettingsDialog(
    initialPreferences: PlayerPreferencesDto,
    onApply: (PlayerPreferencesDto) -> Unit,
    onPlayTonePreview: (event: String, preset: String, loudnessPercent: Int) -> Unit,
    onOpenWebSettings: (() -> Unit)? = null,
    onDismiss: () -> Unit,
) {
    val theme = LocalVisualTheme.current
    var prefs by remember { mutableStateOf(initialPreferences) }
    var activeTab by remember { mutableStateOf("playback") }

    fun update(transform: (PlayerPreferencesDto) -> PlayerPreferencesDto) {
        val next = transform(prefs)
        prefs = next
        onApply(next)
    }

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
                        text = "Player Settings",
                        color = theme.text,
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.Bold,
                    )
                    Text(
                        text = "Synced to your account across devices.",
                        color = theme.muted,
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
                IconButton(onClick = onDismiss) {
                    Icon(
                        painter = painterResource(R.drawable.ic_lucide_x),
                        contentDescription = "Close settings",
                        tint = theme.textSecondary,
                        modifier = Modifier.size(22.dp),
                    )
                }
            }

            HorizontalDivider(color = theme.border)

            // Tab selector: Playback | Sleep Timer
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(theme.surface)
                    .padding(horizontal = 16.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                listOf("playback" to "Playback", "sleep_timer" to "Sleep Timer").forEach { (tabId, label) ->
                    val selected = activeTab == tabId
                    FilterChip(
                        selected = selected,
                        onClick = { activeTab = tabId },
                        label = {
                            Text(
                                text = label,
                                fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                            )
                        },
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

            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(horizontal = 16.dp, vertical = 14.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                if (activeTab == "playback") {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .weight(1f)
                        .verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                ) {
                    SettingsToggleRow(
                        title = "Chapter-Track Scrubber",
                        subtitle = "Show progress within the current chapter",
                        checked = prefs.useChapterTrack,
                        onCheckedChange = { checked -> update { it.copy(useChapterTrack = checked) } },
                    )
                    SettingsToggleRow(
                        title = "Chapter Skip Buttons",
                        subtitle = "Show previous/next chapter buttons in player",
                        checked = prefs.showChapterSkipButtons,
                        onCheckedChange = { checked -> update { it.copy(showChapterSkipButtons = checked) } },
                    )

                    Text("Rewind Interval", color = theme.text, style = MaterialTheme.typography.labelLarge)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        SKIP_INTERVAL_OPTIONS.forEach { sec ->
                            val selected = prefs.rewindSec == sec
                            FilterChip(
                                selected = selected,
                                onClick = { update { it.copy(rewindSec = sec) } },
                                label = { Text("${sec}s") },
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

                    Text("Forward Interval", color = theme.text, style = MaterialTheme.typography.labelLarge)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        SKIP_INTERVAL_OPTIONS.forEach { sec ->
                            val selected = prefs.forwardSec == sec
                            FilterChip(
                                selected = selected,
                                onClick = { update { it.copy(forwardSec = sec) } },
                                label = { Text("${sec}s") },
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

                    SettingsToggleRow(
                        title = "Smart Rewind on Resume",
                        subtitle = "Automatically rewind slightly based on time away",
                        checked = prefs.smartRewindEnabled,
                        onCheckedChange = { checked -> update { it.copy(smartRewindEnabled = checked) } },
                    )
                    if (prefs.smartRewindEnabled) {
                        Text("Max Smart Rewind", color = theme.muted, style = MaterialTheme.typography.labelMedium)
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            listOf(15, 30, 45, 60).forEach { sec ->
                                val selected = prefs.smartRewindMaxSec == sec
                                FilterChip(
                                    selected = selected,
                                    onClick = { update { it.copy(smartRewindMaxSec = sec) } },
                                    label = { Text("${sec}s") },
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

                    HorizontalDivider(color = theme.border)

                    val effectiveHeadsetLoudness = prefs.headsetRewindToneLoudness ?: 80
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
                                update { it.copy(headsetRewindToneEnabled = checked) }
                            },
                        )

                        if (prefs.headsetRewindToneEnabled) {
                            HorizontalDivider(color = theme.border)
                            TonePresetPickerRow(
                                selectedPreset = prefs.headsetRewindTonePreset,
                                previewEnabled = effectiveHeadsetLoudness > 0,
                                options = SINGLE_TONE_PRESET_OPTIONS,
                                onSelectPreset = { key ->
                                    update { it.copy(headsetRewindTonePreset = key) }
                                },
                                onPreview = {
                                    onPlayTonePreview(
                                        "headset_rewind",
                                        prefs.headsetRewindTonePreset,
                                        effectiveHeadsetLoudness,
                                    )
                                },
                            )
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text("Loudness", color = theme.muted, style = MaterialTheme.typography.labelMedium)
                                Text(
                                    text = if (effectiveHeadsetLoudness == 0) "Muted" else "${effectiveHeadsetLoudness}%",
                                    color = theme.accent,
                                    style = MaterialTheme.typography.labelMedium,
                                    fontWeight = FontWeight.SemiBold,
                                )
                            }
                            Slider(
                                value = effectiveHeadsetLoudness.toFloat(),
                                onValueChange = { v ->
                                    update { it.copy(headsetRewindToneLoudness = v.toInt().coerceIn(0, 100)) }
                                },
                                valueRange = 0f..100f,
                                colors = SliderDefaults.colors(
                                    thumbColor = theme.accent,
                                    activeTrackColor = theme.accent,
                                    inactiveTrackColor = theme.border,
                                ),
                            )
                        }
                    }
                }
                } else {
                    val effectiveResetLoudness = prefs.sleepTimerResetToneLoudness ?: 80
                    val effectiveWarningLoudness = prefs.sleepTimerWarningToneLoudness ?: 80
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .weight(1f)
                            .verticalScroll(rememberScrollState()),
                        verticalArrangement = Arrangement.spacedBy(14.dp),
                    ) {
                        // Card 1: Shake to Reset
                        SettingsCard {
                            SettingsToggleRow(
                                title = "Shake to Reset",
                                subtitle = "Shake phone to restart an active sleep timer",
                                checked = prefs.shakeToResetSleepTimer,
                                onCheckedChange = { checked -> update { it.copy(shakeToResetSleepTimer = checked) } },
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
                                Slider(
                                    value = prefs.shakeToResetIntensity.toFloat(),
                                    onValueChange = { raw ->
                                        val next = raw.roundToInt().coerceIn(0, 100)
                                        if (next != prefs.shakeToResetIntensity) {
                                            update { it.copy(shakeToResetIntensity = next) }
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
                                        update { it.copy(shakeToResetWindowSec = sec) }
                                    },
                                )

                                HorizontalDivider(color = theme.border)

                                SettingsToggleRow(
                                    title = "Confirmation Tone",
                                    subtitle = "Play a chime when shake resets the timer",
                                    checked = prefs.sleepTimerResetToneEnabled,
                                    onCheckedChange = { checked ->
                                        update { it.copy(sleepTimerResetToneEnabled = checked) }
                                    },
                                )

                                if (prefs.sleepTimerResetToneEnabled) {
                                    TonePresetPickerRow(
                                        selectedPreset = prefs.sleepTimerResetTonePreset,
                                        previewEnabled = effectiveResetLoudness > 0,
                                        onSelectPreset = { key ->
                                            update { it.copy(sleepTimerResetTonePreset = key) }
                                        },
                                        onPreview = {
                                            onPlayTonePreview(
                                                "sleep_timer_reset",
                                                prefs.sleepTimerResetTonePreset,
                                                effectiveResetLoudness,
                                            )
                                        },
                                    )
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        Text("Loudness", color = theme.muted, style = MaterialTheme.typography.labelMedium)
                                        Text(
                                            text = if (effectiveResetLoudness == 0) "Muted" else "${effectiveResetLoudness}%",
                                            color = theme.accent,
                                            style = MaterialTheme.typography.labelMedium,
                                            fontWeight = FontWeight.SemiBold,
                                        )
                                    }
                                    Slider(
                                        value = effectiveResetLoudness.toFloat(),
                                        onValueChange = { v ->
                                            update { it.copy(sleepTimerResetToneLoudness = v.toInt().coerceIn(0, 100)) }
                                        },
                                        valueRange = 0f..100f,
                                        colors = SliderDefaults.colors(
                                            thumbColor = theme.accent,
                                            activeTrackColor = theme.accent,
                                            inactiveTrackColor = theme.border,
                                        ),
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
                                    update { it.copy(sleepTimerWarningToneEnabled = checked) }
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
                                        update { it.copy(sleepTimerWarningLeadSec = sec) }
                                    },
                                )

                                TonePresetPickerRow(
                                    selectedPreset = prefs.sleepTimerWarningTonePreset,
                                    previewEnabled = effectiveWarningLoudness > 0,
                                    onSelectPreset = { key ->
                                        update { it.copy(sleepTimerWarningTonePreset = key) }
                                    },
                                    onPreview = {
                                        onPlayTonePreview(
                                            "sleep_timer_warning",
                                            prefs.sleepTimerWarningTonePreset,
                                            effectiveWarningLoudness,
                                        )
                                    },
                                )

                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Text("Loudness", color = theme.muted, style = MaterialTheme.typography.labelMedium)
                                    Text(
                                        text = if (effectiveWarningLoudness == 0) "Muted" else "${effectiveWarningLoudness}%",
                                        color = theme.accent,
                                        style = MaterialTheme.typography.labelMedium,
                                        fontWeight = FontWeight.SemiBold,
                                    )
                                }
                                Slider(
                                    value = effectiveWarningLoudness.toFloat(),
                                    onValueChange = { v ->
                                        update { it.copy(sleepTimerWarningToneLoudness = v.toInt().coerceIn(0, 100)) }
                                    },
                                    valueRange = 0f..100f,
                                    colors = SliderDefaults.colors(
                                        thumbColor = theme.accent,
                                        activeTrackColor = theme.accent,
                                        inactiveTrackColor = theme.border,
                                    ),
                                )
                            }
                        }
                    }
                }

                if (onOpenWebSettings != null) {
                    HorizontalDivider(color = theme.border)
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.End,
                    ) {
                        TextButton(onClick = onOpenWebSettings) {
                            Text(
                                text = "All Settings…",
                                color = theme.accent,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SettingsCard(
    content: @Composable androidx.compose.foundation.layout.ColumnScope.() -> Unit,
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

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DurationPresetWithCustomSection(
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
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = theme.accent,
                        unfocusedBorderColor = theme.border,
                        focusedTextColor = theme.text,
                        unfocusedTextColor = theme.text,
                        focusedLabelColor = theme.accent,
                        unfocusedLabelColor = theme.muted,
                        cursorColor = theme.accent,
                    ),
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
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = theme.accent,
                        unfocusedBorderColor = theme.border,
                        focusedTextColor = theme.text,
                        unfocusedTextColor = theme.text,
                        focusedLabelColor = theme.accent,
                        unfocusedLabelColor = theme.muted,
                        cursorColor = theme.accent,
                    ),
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
private fun TonePresetPickerRow(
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

@Composable
private fun SettingsToggleRow(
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


package com.audiobookserver.app.ui

import com.audiobookserver.app.media.formatOfflineClock
import com.audiobookserver.app.media.formatSleepDurationShort
import com.audiobookserver.app.media.parseCustomSleepTimerSeconds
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
import androidx.compose.foundation.lazy.rememberLazyListState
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
internal fun OfflineSleepTimerDialog(
    sleepTimerKind: String,
    sleepRemainingSec: Int?,
    sleepDurationSec: Int?,
    shakeToResetEnabled: Boolean = false,
    shakeIntensity: Int = 50,
    onToggleShakeToReset: ((Boolean) -> Unit)? = null,
    onChangeShakeIntensity: ((Int) -> Unit)? = null,
    onSetMinutes: (Int) -> Unit,
    onSetSeconds: (Int) -> Unit,
    onSetEndOfChapter: () -> Unit,
    onTurnOff: () -> Unit,
    onDismiss: () -> Unit,
) {
    val theme = LocalVisualTheme.current
    var customMinutesText by remember { mutableStateOf("") }
    var customSecondsText by remember { mutableStateOf("") }
    var customError by remember { mutableStateOf<String?>(null) }
    val activeLabel = OfflineChapterTimeline.formatSleepCountdown(sleepRemainingSec, sleepTimerKind)

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = theme.surface,
        titleContentColor = theme.text,
        title = { Text("Sleep Timer") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (activeLabel != null) {
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(
                            text = "Active: $activeLabel",
                            color = theme.accent,
                            style = MaterialTheme.typography.bodyMedium,
                            fontWeight = FontWeight.SemiBold,
                        )
                        if (sleepTimerKind == "minutes") {
                            Text(
                                text = "Resets on pause, restarts on play",
                                color = theme.muted,
                                style = MaterialTheme.typography.labelSmall,
                            )
                        }
                    }
                }
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    SLEEP_PRESETS.forEach { mins ->
                        val isActivePreset =
                            sleepTimerKind == "minutes" && sleepDurationSec == mins * 60
                        if (isActivePreset) {
                            Button(
                                onClick = { onSetMinutes(mins) },
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = theme.accent,
                                    contentColor = theme.onAccent,
                                ),
                                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                            ) {
                                Text("${mins}m")
                            }
                        } else {
                            OutlinedButton(
                                onClick = { onSetMinutes(mins) },
                                border = BorderStroke(1.dp, theme.border),
                                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                            ) {
                                Text("${mins}m", color = theme.text)
                            }
                        }
                    }
                }
                Button(
                    onClick = onSetEndOfChapter,
                    colors = ButtonDefaults.buttonColors(
                        containerColor = if (sleepTimerKind == "end_of_chapter") theme.accent else theme.surfaceElevated,
                        contentColor = if (sleepTimerKind == "end_of_chapter") theme.onAccent else theme.text,
                    ),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text("End of Chapter")
                }
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    val fieldColors = OutlinedTextFieldDefaults.colors(
                        focusedTextColor = theme.text,
                        unfocusedTextColor = theme.text,
                        focusedBorderColor = theme.accent,
                        unfocusedBorderColor = theme.border,
                        focusedLabelColor = theme.accent,
                        unfocusedLabelColor = theme.muted,
                        cursorColor = theme.accent,
                    )
                    OutlinedTextField(
                        value = customMinutesText,
                        onValueChange = { input ->
                            customMinutesText = input.filter { it.isDigit() }.take(3)
                            customError = null
                        },
                        label = { Text("Min") },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        colors = fieldColors,
                        modifier = Modifier.weight(1f),
                    )
                    OutlinedTextField(
                        value = customSecondsText,
                        onValueChange = { input ->
                            customSecondsText = input.filter { it.isDigit() }.take(2)
                            customError = null
                        },
                        label = { Text("Sec") },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        colors = fieldColors,
                        modifier = Modifier.weight(1f),
                    )
                    Button(
                        onClick = {
                            val (secs, err) = parseCustomSleepTimerSeconds(
                                customMinutesText,
                                customSecondsText,
                            )
                            if (secs != null) {
                                customError = null
                                onSetSeconds(secs)
                            } else {
                                customError = err
                            }
                        },
                        enabled = customMinutesText.isNotEmpty() || customSecondsText.isNotEmpty(),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = theme.accent,
                            contentColor = theme.onAccent,
                        ),
                    ) {
                        Text("Set")
                    }
                }
                customError?.let { errorText ->
                    Text(
                        text = errorText,
                        color = theme.danger,
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
                if (onToggleShakeToReset != null) {
                    HorizontalDivider(color = theme.border)
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Shake to reset timer",
                                color = theme.text,
                                style = MaterialTheme.typography.bodySmall,
                                fontWeight = FontWeight.Medium,
                            )
                            Text(
                                text = "Shake device near expiry to extend",
                                color = theme.muted,
                                style = MaterialTheme.typography.labelSmall,
                            )
                        }
                        Switch(
                            checked = shakeToResetEnabled,
                            onCheckedChange = onToggleShakeToReset,
                            colors = SwitchDefaults.colors(
                                checkedThumbColor = theme.onAccent,
                                checkedTrackColor = theme.accent,
                                uncheckedThumbColor = theme.textSecondary,
                                uncheckedTrackColor = theme.surfaceElevated,
                                uncheckedBorderColor = theme.border,
                            ),
                        )
                    }
                    if (shakeToResetEnabled && onChangeShakeIntensity != null) {
                        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            PlayerSlider(
                                value = shakeIntensity.toFloat().coerceIn(0f, 100f),
                                onValueChange = { raw ->
                                    val next = raw.roundToInt().coerceIn(0, 100)
                                    if (next != shakeIntensity) {
                                        onChangeShakeIntensity(next)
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
                        }
                    }
                }
                if (activeLabel != null) {
                    OutlinedButton(
                        onClick = onTurnOff,
                        border = BorderStroke(1.dp, theme.danger.copy(alpha = 0.6f)),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text("Turn Off Timer", color = theme.danger)
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) {
                Text("Close", color = theme.textSecondary)
            }
        },
    )
}

@Composable
internal fun OfflineChaptersDialog(
    bookDetail: BookDetailDto?,
    activeChapterId: String?,
    activeTrackIndex: Int,
    onSelectChapter: (String) -> Unit,
    onSelectTrack: (Int) -> Unit,
    onDismiss: () -> Unit,
) {
    val theme = LocalVisualTheme.current
    val timeline = remember(bookDetail) {
        bookDetail?.let { com.audiobookserver.app.media.ChapterTimelineHelper.buildBookTimeline(it) }
    }
    val timelineChapters = timeline?.chapters.orEmpty()
    val tracks = remember(bookDetail) { bookDetail?.tracks?.sortedBy { it.trackIndex }.orEmpty() }
    val showTimelineChapters = timelineChapters.isNotEmpty()
    val hasExplicitChapters = remember(bookDetail) { !bookDetail?.chapters.isNullOrEmpty() }
    val fallbackTrackTitles = remember(tracks) {
        com.audiobookserver.app.media.ChapterTimelineHelper.resolveFallbackTrackTitles(tracks)
    }
    val activeIdx = remember(showTimelineChapters, timelineChapters, activeChapterId, activeTrackIndex) {
        if (showTimelineChapters) {
            timelineChapters.indexOfFirst { it.id == activeChapterId }.takeIf { it >= 0 }
                ?: timelineChapters.indexOfFirst { it.trackIndex == activeTrackIndex }.coerceAtLeast(0)
        } else {
            activeTrackIndex.coerceIn(0, (tracks.size - 1).coerceAtLeast(0))
        }
    }
    val listState = rememberLazyListState()
    LaunchedEffect(activeIdx, showTimelineChapters, timelineChapters.size, tracks.size) {
        val count = if (showTimelineChapters) timelineChapters.size else tracks.size
        if (count > 0 && activeIdx in 0 until count) {
            listState.scrollToItem((activeIdx - 1).coerceAtLeast(0))
        }
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = theme.surface,
        titleContentColor = theme.text,
        title = {
            Text(
                if (hasExplicitChapters && showTimelineChapters) {
                    "Chapters (${timelineChapters.size})"
                } else {
                    "Tracks (${if (showTimelineChapters) timelineChapters.size else tracks.size})"
                }
            )
        },
        text = {
            LazyColumn(
                state = listState,
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 360.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                if (showTimelineChapters) {
                    itemsIndexed(timelineChapters, key = { _, ch -> ch.id }) { idx, ch ->
                        val isCurrent = ch.id == activeChapterId ||
                            (activeChapterId == null && idx == activeIdx)
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(theme.cornerRadiusDp(10)))
                                .background(if (isCurrent) theme.surfaceElevated else Color.Transparent)
                                .clickable {
                                    if (ch.id.startsWith("track:")) {
                                        onSelectTrack(ch.trackIndex)
                                    } else {
                                        onSelectChapter(ch.id)
                                    }
                                }
                                .padding(horizontal = 10.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = ch.title.ifBlank {
                                        if (hasExplicitChapters) "Chapter ${idx + 1}" else "Track ${idx + 1}"
                                    },
                                    color = if (isCurrent) theme.accent else theme.text,
                                    style = MaterialTheme.typography.bodyMedium,
                                    fontWeight = if (isCurrent) FontWeight.SemiBold else FontWeight.Normal,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                Text(
                                    text = formatOfflineClock(ch.bookStartSec),
                                    color = theme.muted,
                                    style = MaterialTheme.typography.labelSmall,
                                )
                            }
                            Spacer(modifier = Modifier.width(8.dp))
                            Text(
                                text = formatOfflineClock(ch.durationSec),
                                color = theme.muted,
                                style = MaterialTheme.typography.labelSmall,
                            )
                        }
                    }
                } else {
                    itemsIndexed(tracks, key = { _, tr -> tr.id }) { idx, tr ->
                        val isCurrent = idx == activeTrackIndex
                        val startOffset = remember(tracks, idx) {
                            tracks.take(idx).sumOf { it.durationSec.coerceAtLeast(0.0) }
                        }
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(theme.cornerRadiusDp(10)))
                                .background(if (isCurrent) theme.surfaceElevated else Color.Transparent)
                                .clickable { onSelectTrack(idx) }
                                .padding(horizontal = 10.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = fallbackTrackTitles.getOrNull(idx) ?: "Track ${idx + 1}",
                                    color = if (isCurrent) theme.accent else theme.text,
                                    style = MaterialTheme.typography.bodyMedium,
                                    fontWeight = if (isCurrent) FontWeight.SemiBold else FontWeight.Normal,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                Text(
                                    text = formatOfflineClock(startOffset),
                                    color = theme.muted,
                                    style = MaterialTheme.typography.labelSmall,
                                )
                            }
                            Spacer(modifier = Modifier.width(8.dp))
                            Text(
                                text = formatOfflineClock(tr.durationSec),
                                color = theme.muted,
                                style = MaterialTheme.typography.labelSmall,
                            )
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) {
                Text("Close", color = theme.textSecondary)
            }
        },
    )
}


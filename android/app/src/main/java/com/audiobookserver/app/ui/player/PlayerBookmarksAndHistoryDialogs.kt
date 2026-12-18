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

@Composable
internal fun NativeBookmarksDialog(
    bookmarks: List<BookmarkDto>,
    isOnline: Boolean,
    isBusy: Boolean = false,
    errorMessage: String? = null,
    onCreate: (String?) -> Unit,
    onUpdate: (String, String) -> Unit,
    onDelete: (String) -> Unit,
    onJump: (BookmarkDto) -> Unit,
    onDismiss: () -> Unit,
) {
    val theme = LocalVisualTheme.current
    var newNote by remember { mutableStateOf("") }
    var editingId by remember { mutableStateOf<String?>(null) }
    var editingTitle by remember { mutableStateOf("") }
    val textFieldColors = OutlinedTextFieldDefaults.colors(
        focusedTextColor = theme.text,
        unfocusedTextColor = theme.text,
        focusedBorderColor = theme.accent,
        unfocusedBorderColor = theme.border,
        focusedPlaceholderColor = theme.muted,
        unfocusedPlaceholderColor = theme.muted,
        cursorColor = theme.accent,
    )

    PlayerModalDialogCard(
        containerColor = theme.surface,
        titleContentColor = theme.text,
        textContentColor = theme.textSecondary,
        title = { Text("Bookmarks") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    OutlinedTextField(
                        value = newNote,
                        onValueChange = { newNote = it },
                        placeholder = { Text("Add note (optional)") },
                        singleLine = true,
                        enabled = !isBusy,
                        colors = textFieldColors,
                        modifier = Modifier.weight(1f),
                    )
                    Button(
                        onClick = {
                            onCreate(newNote.trim().ifBlank { null })
                            newNote = ""
                        },
                        enabled = !isBusy,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = theme.accent,
                            contentColor = theme.onAccent,
                        ),
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
                    ) {
                        Text("Add", fontWeight = FontWeight.SemiBold)
                    }
                }
                if (!isOnline) {
                    Text(
                        text = "Offline mode — changes will sync when reconnected.",
                        style = MaterialTheme.typography.bodySmall,
                        color = theme.muted,
                    )
                }

                if (!errorMessage.isNullOrBlank()) {
                    Text(
                        text = errorMessage,
                        style = MaterialTheme.typography.bodySmall,
                        color = theme.danger,
                    )
                }

                if (bookmarks.isEmpty()) {
                    Text(
                        text = "No bookmarks yet for this book.",
                        style = MaterialTheme.typography.bodySmall,
                        color = theme.muted,
                    )
                } else {
                    LazyColumn(
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(max = 280.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        items(bookmarks, key = { it.id }) { bm ->
                            Surface(
                                color = theme.surfaceElevated,
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable { onJump(bm) },
                            ) {
                                Column(modifier = Modifier.padding(10.dp)) {
                                    if (editingId == bm.id) {
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                        ) {
                                            OutlinedTextField(
                                                value = editingTitle,
                                                onValueChange = { editingTitle = it },
                                                singleLine = true,
                                                enabled = !isBusy,
                                                colors = textFieldColors,
                                                modifier = Modifier.weight(1f),
                                            )
                                            TextButton(
                                                onClick = {
                                                    val trimmed = editingTitle.trim()
                                                    if (trimmed.isNotEmpty()) {
                                                        onUpdate(bm.id, trimmed)
                                                        editingId = null
                                                    }
                                                },
                                                enabled = !isBusy && editingTitle.trim().isNotEmpty(),
                                            ) {
                                                Text("Save", color = theme.accent)
                                            }
                                        }
                                    } else {
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            horizontalArrangement = Arrangement.SpaceBetween,
                                            verticalAlignment = Alignment.CenterVertically,
                                        ) {
                                            Column(modifier = Modifier.weight(1f)) {
                                                Text(
                                                    text = bm.title?.takeIf { it.isNotBlank() } ?: "Bookmark",
                                                    color = theme.text,
                                                    style = MaterialTheme.typography.bodyMedium,
                                                    fontWeight = FontWeight.Medium,
                                                    maxLines = 1,
                                                    overflow = TextOverflow.Ellipsis,
                                                )
                                                Text(
                                                    text = formatOfflineClock(
                                                        bm.timeSec.takeIf { it > 0.0 } ?: bm.positionSec,
                                                    ),
                                                    color = theme.accent,
                                                    style = MaterialTheme.typography.labelSmall,
                                                )
                                            }
                                            Row {
                                                TextButton(
                                                    onClick = {
                                                        editingId = bm.id
                                                        editingTitle = bm.title.orEmpty()
                                                    },
                                                    enabled = !isBusy,
                                                    contentPadding = PaddingValues(horizontal = 6.dp),
                                                ) {
                                                    Text("Edit", color = theme.textSecondary, style = MaterialTheme.typography.labelSmall)
                                                }
                                                TextButton(
                                                    onClick = { onDelete(bm.id) },
                                                    enabled = !isBusy,
                                                    contentPadding = PaddingValues(horizontal = 6.dp),
                                                ) {
                                                    Text("Delete", color = theme.danger, style = MaterialTheme.typography.labelSmall)
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) {
                Text("Close", color = theme.accent)
            }
        },
    )
}

@Composable
internal fun NativePlaybackHistoryDialog(
    bookTitle: String,
    entries: List<PlaybackPositionHistoryEntryDto>,
    onJump: (PlaybackPositionHistoryEntryDto) -> Unit,
    onClear: () -> Unit,
    onDismiss: () -> Unit,
) {
    val theme = LocalVisualTheme.current
    var showClearConfirm by remember { mutableStateOf(false) }

    if (showClearConfirm) {
        AlertDialog(
            onDismissRequest = { showClearConfirm = false },
            containerColor = theme.surface,
            titleContentColor = theme.text,
            textContentColor = theme.textSecondary,
            title = {
                Text(
                    text = "Clear Playback History?",
                    style = MaterialTheme.typography.titleMedium,
                )
            },
            text = {
                Text(
                    text = if (bookTitle.isNotBlank()) {
                        "Clear all recorded playback positions for \"$bookTitle\"? This cannot be undone."
                    } else {
                        "Clear all recorded playback positions for this book? This cannot be undone."
                    },
                    style = MaterialTheme.typography.bodySmall,
                )
            },
            dismissButton = {
                TextButton(onClick = { showClearConfirm = false }) {
                    Text("Cancel", color = theme.textSecondary)
                }
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        showClearConfirm = false
                        onClear()
                    },
                ) {
                    Text("Clear History", color = theme.danger)
                }
            },
        )
    }

    PlayerModalDialogCard(
        containerColor = theme.surface,
        titleContentColor = theme.text,
        textContentColor = theme.textSecondary,
        title = {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Icon(
                            painter = painterResource(R.drawable.ic_lucide_history),
                            contentDescription = null,
                            tint = theme.accent,
                            modifier = Modifier.size(18.dp),
                        )
                        Text(
                            text = "Playback Position History",
                            style = MaterialTheme.typography.titleMedium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    if (bookTitle.isNotBlank()) {
                        Text(
                            text = bookTitle,
                            color = theme.muted,
                            style = MaterialTheme.typography.bodySmall,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                if (entries.isNotEmpty()) {
                    TextButton(
                        onClick = { showClearConfirm = true },
                        contentPadding = PaddingValues(horizontal = 8.dp),
                    ) {
                        Text(
                            text = "Clear",
                            color = theme.danger,
                            style = MaterialTheme.typography.labelMedium,
                        )
                    }
                }
            }
        },
        text = {
            if (entries.isEmpty()) {
                Text(
                    text = "No playback positions recorded yet for this book.\nPlaying, pausing, seeking, skipping, or changing chapters will appear here so you can jump back.",
                    color = theme.muted,
                    style = MaterialTheme.typography.bodySmall,
                    textAlign = TextAlign.Center,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 16.dp),
                )
            } else {
                LazyColumn(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 360.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    items(entries, key = { it.id }) { entry ->
                        val relTime = remember(entry.createdAt) {
                            PlaybackHistoryStore.formatRelativeTime(entry.createdAt)
                        }
                        Surface(
                            shape = RoundedCornerShape(10.dp),
                            color = theme.bg,
                            border = BorderStroke(1.dp, theme.border),
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { onJump(entry) },
                        ) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 12.dp, vertical = 10.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Column(
                                    modifier = Modifier.weight(1f),
                                    verticalArrangement = Arrangement.spacedBy(3.dp),
                                ) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                                    ) {
                                        Text(
                                            text = formatOfflineClock(entry.positionSec),
                                            color = theme.accent,
                                            fontFamily = FontFamily.Monospace,
                                            fontWeight = FontWeight.SemiBold,
                                            style = MaterialTheme.typography.bodyMedium,
                                        )
                                        Surface(
                                            shape = RoundedCornerShape(4.dp),
                                            color = theme.surface,
                                        ) {
                                            Text(
                                                text = PlaybackHistoryStore.reasonLabel(entry.reason),
                                                color = theme.textSecondary,
                                                style = MaterialTheme.typography.labelSmall,
                                                modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                                            )
                                        }
                                    }
                                    val chapterLabel = PlaybackHistoryStore.formatChapterLabel(entry.chapterTitle)
                                    if (chapterLabel != null) {
                                        Text(
                                            text = chapterLabel,
                                            color = theme.textSecondary,
                                            style = MaterialTheme.typography.bodySmall,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                    }
                                }
                                if (relTime.isNotEmpty()) {
                                    Text(
                                        text = relTime,
                                        color = theme.muted,
                                        style = MaterialTheme.typography.labelSmall,
                                        modifier = Modifier.padding(start = 8.dp),
                                    )
                                }
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) {
                Text("Close", color = theme.accent)
            }
        },
    )
}

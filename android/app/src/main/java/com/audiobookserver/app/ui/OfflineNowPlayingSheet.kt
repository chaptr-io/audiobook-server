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

private const val LONG_SKIP_SEC = 300.0
internal val SLEEP_PRESETS = listOf(5, 10, 15, 30, 45, 60)
internal val SKIP_INTERVAL_OPTIONS = listOf(5, 10, 15, 30, 45, 60)
internal val SHAKE_INTENSITIES = listOf("light" to "Light", "medium" to "Medium", "strong" to "Strong")
internal val SHAKE_WINDOWS = listOf(0 to "Anytime", 15 to "15s", 30 to "30s", 60 to "1m", 120 to "2m")
private val TONE_PRESETS = listOf(
    "soft_chime" to "Soft Chime",
    "warm_bell" to "Warm Bell",
    "gentle_pulse" to "Gentle Pulse",
)
private val WARNING_LEAD_OPTIONS = listOf(15, 30, 60)

internal enum class OfflineSheetPanel {
    SPEED,
    HISTORY,
    BOOST,
    SLEEP,
    BOOKMARKS,
    CHAPTERS,
    DOWNLOAD_CANCEL,
    DOWNLOAD_REMOVE,
    SETTINGS,
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun OfflineNowPlayingSheet(
    title: String,
    author: String?,
    coverBitmap: Bitmap?,
    bookDetail: BookDetailDto?,
    playerState: NativePlayerStateSnapshot,
    preferences: PlayerPreferencesDto,
    bookmarks: List<BookmarkDto> = emptyList(),
    bookmarksError: String? = null,
    bookmarksBusy: Boolean = false,
    playbackHistory: List<PlaybackPositionHistoryEntryDto> = emptyList(),
    isOnline: Boolean = false,
    downloadState: BookDownloadStateDto? = null,
    onCollapse: () -> Unit,
    onClosePlayer: () -> Unit,
    onTogglePlay: () -> Unit,
    onSkip: (Double) -> Unit,
    onSeekOverall: (Double) -> Unit,
    onPrevChapter: () -> Unit,
    onNextChapter: () -> Unit,
    onPrevTrack: () -> Unit = {},
    onNextTrack: () -> Unit = {},
    onSelectChapter: (String) -> Unit,
    onSelectTrack: (Int) -> Unit,
    onSetPlaybackRate: (Double) -> Unit,
    onSetVolumeBoostDb: (Int) -> Unit = {},
    onSetAudioLeveling: (Boolean) -> Unit = { _ -> },
    onSetDrcEnabled: (Boolean) -> Unit = { _ -> },
    onSetAudioEq: (String, String) -> Unit = { _, _ -> },
    onSetSleepMinutes: (Int) -> Unit,
    onSetSleepSeconds: (Int) -> Unit = { secs -> onSetSleepMinutes(((secs + 30) / 60).coerceAtLeast(1)) },
    onSetSleepEndOfChapter: () -> Unit,
    onUpdatePreferences: (PlayerPreferencesDto) -> Unit,
    onPlayTonePreview: (event: String, preset: String, loudnessPercent: Int) -> Unit,
    onCreateBookmark: (String?) -> Unit = {},
    onUpdateBookmark: (String, String) -> Unit = { _, _ -> },
    onDeleteBookmark: (String) -> Unit = {},
    onRefreshBookmarks: () -> Unit = {},
    onJumpToBookmark: (BookmarkDto) -> Unit = {},
    onReturnFromBookmark: () -> Unit = {},
    onStayAtBookmarkPosition: () -> Unit = {},
    onRefreshPlaybackHistory: () -> Unit = {},
    onJumpToHistoryEntry: (PlaybackPositionHistoryEntryDto) -> Unit = {},
    onClearPlaybackHistory: () -> Unit = {},
    onOpenBookDetail: (() -> Unit)? = null,
    onOpenWebSettings: (() -> Unit)? = null,
    onStartDownload: (() -> Unit)? = null,
    onCancelDownload: (() -> Unit)? = null,
    onRemoveDownload: (() -> Unit)? = null,
) {
    val theme = LocalVisualTheme.current
    val scrubber = remember(bookDetail, playerState) {
        OfflineChapterTimeline.computeScrubberState(
            book = bookDetail,
            playerState = playerState,
            useChapterTrack = playerState.useChapterTrack,
        )
    }

    val context = LocalContext.current
    val scrubberPrefs = remember(context) {
        context.getSharedPreferences("audiobook_player_prefs", Context.MODE_PRIVATE)
    }
    var scrubberLocked by remember {
        mutableStateOf(scrubberPrefs.getBoolean("scrubber_locked", false))
    }
    var undoSeekPreviousOverallSec by remember(bookDetail?.id) { mutableStateOf<Double?>(null) }

    var isScrubbing by remember { mutableStateOf(false) }
    var scrubValueSec by remember { mutableFloatStateOf(0f) }
    var activePanel by remember { mutableStateOf<OfflineSheetPanel?>(null) }
    var controlsLocked by remember { mutableStateOf(false) }
    var longSkipFeedback by remember { mutableStateOf<String?>(null) }

    val paletteCacheKey = remember(bookDetail?.id, playerState.bookId, coverBitmap) {
        bookDetail?.id?.takeIf { it.isNotBlank() }
            ?: playerState.bookId?.takeIf { it.isNotBlank() }
            ?: coverBitmap?.let { "bmp:${System.identityHashCode(it)}" }
    }
    val initialAmbientPalette = remember(paletteCacheKey, coverBitmap) {
        CoverPaletteExtractor.getCached(paletteCacheKey)
            ?: if (coverBitmap != null) {
                CoverPaletteExtractor.extractAndCache(paletteCacheKey, coverBitmap)
            } else {
                CoverAmbientPalette.Neutral
            }
    }
    val ambientPalette by produceState(
        initialValue = initialAmbientPalette,
        key1 = paletteCacheKey,
        key2 = coverBitmap,
    ) {
        val cached = CoverPaletteExtractor.getCached(paletteCacheKey)
        if (cached != null) {
            value = cached
        } else if (coverBitmap != null) {
            value = withContext(Dispatchers.Default) {
                CoverPaletteExtractor.extractAndCache(paletteCacheKey, coverBitmap)
            }
        }
    }
    val coverGlowColor by animateColorAsState(
        targetValue = ambientPalette.glow,
        animationSpec = tween(durationMillis = 700),
        label = "coverGlow",
    )

    BackHandler(enabled = activePanel != null) {
        activePanel = null
    }

    LaunchedEffect(longSkipFeedback) {
        if (longSkipFeedback != null) {
            delay(900L)
            longSkipFeedback = null
        }
    }

    LaunchedEffect(undoSeekPreviousOverallSec) {
        if (undoSeekPreviousOverallSec != null) {
            delay(7000L)
            undoSeekPreviousOverallSec = null
        }
    }

    val displayedSec = if (isScrubbing) scrubValueSec.toDouble() else scrubber.currentSec
    val displayedRemaining = (scrubber.durationSec - displayedSec).coerceAtLeast(0.0)
    val sleepLabel = OfflineChapterTimeline.formatSleepCountdown(
        playerState.sleepRemainingSec,
        playerState.sleepTimerKind,
    )
    val hasChapters = !bookDetail?.chapters.isNullOrEmpty()
    val hasMultipleTracks = (bookDetail?.tracks?.size ?: 0) > 1
    val canNavigateChapters = hasChapters || hasMultipleTracks
    val hasChaptersOrTracks = (bookDetail?.chapters?.isNotEmpty() == true) || (bookDetail?.tracks?.isNotEmpty() == true)
    val dlStatus = downloadState?.status
    val isDownloading = dlStatus == "queued" || dlStatus == "downloading"
    val isDownloaded = dlStatus == "downloaded" || !isOnline
    val downloadPercentLabel = if (isDownloading) {
        val total = downloadState.totalBytes
        val downloaded = downloadState.bytesDownloaded
        if (total > 0L) {
            val pct = ((downloaded.toDouble() / total.toDouble()) * 100.0)
                .roundToInt()
                .coerceIn(0, 100)
            "$pct%"
        } else {
            "..."
        }
    } else {
        null
    }
    val downloadEnabled = when {
        isDownloading -> onCancelDownload != null
        isDownloaded -> isOnline && onRemoveDownload != null
        else -> isOnline && onStartDownload != null
    }

    val dragOffsetY = remember { Animatable(0f) }
    val dragScope = rememberCoroutineScope()
    val dismissThresholdPx = with(LocalDensity.current) { 100.dp.toPx() }
    val scrollState = rememberScrollState()

    val nestedScrollConnection = remember(dismissThresholdPx) {
        object : NestedScrollConnection {
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                if (source == NestedScrollSource.UserInput && available.y < 0f && dragOffsetY.value > 0f) {
                    val consumedY = available.y.coerceAtLeast(-dragOffsetY.value)
                    dragScope.launch { dragOffsetY.snapTo((dragOffsetY.value + consumedY).coerceAtLeast(0f)) }
                    return Offset(0f, consumedY)
                }
                return Offset.Zero
            }

            override fun onPostScroll(
                consumed: Offset,
                available: Offset,
                source: NestedScrollSource,
            ): Offset {
                if (source == NestedScrollSource.UserInput && available.y > 0f && scrollState.value == 0) {
                    dragScope.launch { dragOffsetY.snapTo((dragOffsetY.value + available.y).coerceAtLeast(0f)) }
                    return Offset(0f, available.y)
                }
                return Offset.Zero
            }

            override suspend fun onPreFling(available: Velocity): Velocity {
                if (dragOffsetY.value > 0f) {
                    if (dragOffsetY.value > dismissThresholdPx || available.y > 600f) {
                        onCollapse()
                    }
                    dragOffsetY.animateTo(0f, animationSpec = tween(180))
                    return available
                }
                return Velocity.Zero
            }
        }
    }

    Surface(
        color = theme.bg,
        modifier = Modifier
            .fillMaxSize()
            .graphicsLayer { translationY = dragOffsetY.value }
            .nestedScroll(nestedScrollConnection),
    ) {
        Box(modifier = Modifier.fillMaxSize()) {
            // Dynamic multi-color ambient aura extracted from cover art
            AmbientPlayerBackdrop(
                palette = ambientPalette,
                isPlaying = playerState.isPlaying,
                modifier = Modifier.fillMaxSize(),
            )

            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .statusBarsPadding()
                    .navigationBarsPadding()
                    .verticalScroll(scrollState)
                    .padding(horizontal = 20.dp, vertical = 10.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                // Header & drag handle (direct swipe-down target)
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .pointerInput(dismissThresholdPx) {
                            detectVerticalDragGestures(
                                onDragEnd = {
                                    dragScope.launch {
                                        if (dragOffsetY.value > dismissThresholdPx) {
                                            onCollapse()
                                        }
                                        dragOffsetY.animateTo(0f, animationSpec = tween(180))
                                    }
                                },
                                onDragCancel = {
                                    dragScope.launch {
                                        dragOffsetY.animateTo(0f, animationSpec = tween(180))
                                    }
                                },
                                onVerticalDrag = { _, dragAmount ->
                                    val next = (dragOffsetY.value + dragAmount).coerceAtLeast(0f)
                                    dragScope.launch { dragOffsetY.snapTo(next) }
                                },
                            )
                        },
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Box(
                        modifier = Modifier
                            .width(40.dp)
                            .height(4.dp)
                            .clip(RoundedCornerShape(2.dp))
                            .background(theme.text.copy(alpha = 0.25f))
                    )
                    Spacer(modifier = Modifier.height(6.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        IconButton(onClick = onCollapse, modifier = Modifier.size(36.dp)) {
                            Icon(
                                painter = painterResource(R.drawable.ic_lucide_chevron_down),
                                contentDescription = "Minimize",
                                tint = theme.textSecondary,
                                modifier = Modifier.size(22.dp),
                            )
                        }
                        var showHeaderMenu by remember { mutableStateOf(false) }

                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            IconButton(
                                onClick = {
                                    showHeaderMenu = false
                                    activePanel = null
                                    controlsLocked = true
                                },
                                modifier = Modifier.size(36.dp),
                            ) {
                                Icon(
                                    painter = painterResource(R.drawable.ic_lucide_lock),
                                    contentDescription = "Lock controls",
                                    tint = theme.textSecondary,
                                    modifier = Modifier.size(18.dp),
                                )
                            }
                            Box {
                                IconButton(
                                    onClick = { showHeaderMenu = true },
                                    modifier = Modifier.size(36.dp),
                                ) {
                                    Icon(
                                        painter = painterResource(R.drawable.ic_lucide_more),
                                        contentDescription = "Player menu",
                                        tint = theme.textSecondary,
                                        modifier = Modifier.size(20.dp),
                                    )
                                }
                            DropdownMenu(
                                expanded = showHeaderMenu,
                                onDismissRequest = { showHeaderMenu = false },
                                offset = DpOffset(0.dp, 6.dp),
                                shape = RoundedCornerShape(16.dp),
                                containerColor = theme.surface,
                                tonalElevation = 0.dp,
                                shadowElevation = 12.dp,
                                border = BorderStroke(1.dp, theme.border),
                                modifier = Modifier.widthIn(min = 216.dp),
                            ) {
                                DropdownMenuItem(
                                    leadingIcon = {
                                        Icon(
                                            painter = painterResource(R.drawable.ic_lucide_sliders),
                                            contentDescription = null,
                                            tint = theme.muted,
                                            modifier = Modifier.size(18.dp),
                                        )
                                    },
                                    text = {
                                        Text(
                                            text = "Player settings",
                                            color = theme.text,
                                            fontSize = 14.sp,
                                            fontWeight = FontWeight.Medium,
                                        )
                                    },
                                    contentPadding = PaddingValues(horizontal = 14.dp, vertical = 2.dp),
                                    onClick = {
                                        showHeaderMenu = false
                                        activePanel = OfflineSheetPanel.SETTINGS
                                    },
                                )
                                HorizontalDivider(
                                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp),
                                    color = theme.border,
                                )
                                DropdownMenuItem(
                                    leadingIcon = {
                                        Icon(
                                            painter = painterResource(R.drawable.ic_lucide_x),
                                            contentDescription = null,
                                            tint = theme.danger,
                                            modifier = Modifier.size(18.dp),
                                        )
                                    },
                                    text = {
                                        Text(
                                            text = "Close player",
                                            color = theme.danger,
                                            fontSize = 14.sp,
                                            fontWeight = FontWeight.Medium,
                                        )
                                    },
                                    contentPadding = PaddingValues(horizontal = 14.dp, vertical = 2.dp),
                                    onClick = {
                                        showHeaderMenu = false
                                        onClosePlayer()
                                        onCollapse()
                                    },
                                )
                            }
                            }
                        }
                    }
                    val sourceLabel = when {
                        isDownloading -> "SAVING ${downloadPercentLabel ?: "..."}"
                        !isOnline -> "PLAYING LOCALLY · OFFLINE"
                        playerState.isPlayingLocal || isDownloaded -> "PLAYING LOCALLY"
                        downloadEnabled -> "STREAMING · SAVE"
                        else -> "STREAMING"
                    }
                    val chipBorderColor = when {
                        isDownloading -> theme.accent.copy(alpha = 0.45f)
                        isDownloaded || playerState.isPlayingLocal -> theme.border.copy(alpha = 0.6f)
                        else -> theme.border.copy(alpha = 0.45f)
                    }
                    val chipBgColor = when {
                        isDownloading -> theme.accent.copy(alpha = 0.14f)
                        else -> theme.surface.copy(alpha = 0.72f)
                    }
                    val chipTextColor = when {
                        isDownloading -> theme.accent
                        else -> theme.textSecondary.copy(alpha = 0.9f)
                    }
                    Surface(
                        color = chipBgColor,
                        shape = RoundedCornerShape(999.dp),
                        border = BorderStroke(1.dp, chipBorderColor),
                        modifier = Modifier
                            .clip(RoundedCornerShape(999.dp))
                            .clickable(enabled = downloadEnabled) {
                                when {
                                    isDownloading -> activePanel = OfflineSheetPanel.DOWNLOAD_CANCEL
                                    isDownloaded -> activePanel = OfflineSheetPanel.DOWNLOAD_REMOVE
                                    else -> onStartDownload?.invoke()
                                }
                            },
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(5.dp),
                        ) {
                            Icon(
                                painter = painterResource(
                                    if (isDownloaded || playerState.isPlayingLocal || isDownloading) {
                                        R.drawable.ic_lucide_download
                                    } else {
                                        R.drawable.ic_lucide_download
                                    },
                                ),
                                contentDescription = null,
                                tint = if (isDownloading) theme.accent else theme.muted,
                                modifier = Modifier.size(12.dp),
                            )
                            Text(
                                text = sourceLabel,
                                color = chipTextColor,
                                fontSize = 10.sp,
                                fontWeight = FontWeight.SemiBold,
                                letterSpacing = 0.8.sp,
                                maxLines = 1,
                            )
                        }
                    }
                    val overallRem = (scrubber.overallDurationSec - scrubber.overallPositionSec).coerceAtLeast(0.0)
                    if (scrubber.overallDurationSec > 0.0) {
                        Text(
                            text = "Book ${formatOfflineClock(scrubber.overallPositionSec)} / ${formatOfflineClock(scrubber.overallDurationSec)} · ${formatOfflineClock(overallRem)} left",
                            color = theme.muted,
                            fontSize = 11.sp,
                            fontFamily = FontFamily.Monospace,
                        )
                    }
                }

            Spacer(modifier = Modifier.weight(1f, fill = true))

            // Cover Art with soft ambient radial glow behind the card
            Box(
                modifier = Modifier
                    .widthIn(max = 368.dp)
                    .fillMaxWidth(0.92f),
                contentAlignment = Alignment.Center,
            ) {
                Canvas(
                    modifier = Modifier
                        .matchParentSize()
                        .graphicsLayer {
                            scaleX = 1.16f
                            scaleY = 1.16f
                        },
                ) {
                    val radius = size.minDimension * 0.56f
                    drawCircle(
                        brush = Brush.radialGradient(
                            colorStops = arrayOf(
                                0.0f to coverGlowColor.copy(alpha = 0.34f),
                                0.55f to coverGlowColor.copy(alpha = 0.14f),
                                1.0f to Color.Transparent,
                            ),
                            center = center,
                            radius = radius,
                        ),
                        radius = radius,
                        center = center,
                    )
                }
                Box(
                    modifier = Modifier
                        .widthIn(max = 340.dp)
                        .fillMaxWidth(0.935f)
                        .aspectRatio(1f)
                        .clip(RoundedCornerShape(18.dp))
                        .background(theme.surface)
                        .border(1.dp, theme.border, RoundedCornerShape(18.dp))
                        .then(
                            if (onOpenBookDetail != null) {
                                Modifier.clickable(onClick = onOpenBookDetail)
                            } else {
                                Modifier
                            }
                        ),
                    contentAlignment = Alignment.Center,
                ) {
                    if (coverBitmap != null) {
                        Image(
                            bitmap = coverBitmap.asImageBitmap(),
                            contentDescription = title,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier.fillMaxSize(),
                        )
                    } else {
                        Icon(
                            painter = painterResource(R.drawable.ic_headphones),
                            contentDescription = null,
                            tint = theme.muted,
                            modifier = Modifier.size(64.dp),
                        )
                    }
                }
            }

            Spacer(modifier = Modifier.height(18.dp))

            // Book metadata (tapping title/author opens Book Details when online)
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .then(
                        if (onOpenBookDetail != null) {
                            Modifier.clickable(onClick = onOpenBookDetail)
                        } else {
                            Modifier
                        }
                    )
                    .padding(horizontal = 8.dp, vertical = 4.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text(
                    text = title,
                    color = theme.text,
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    textAlign = TextAlign.Center,
                )
                if (!author.isNullOrBlank()) {
                    Spacer(modifier = Modifier.height(3.dp))
                    Text(
                        text = author,
                        color = theme.textSecondary,
                        style = MaterialTheme.typography.bodyMedium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        textAlign = TextAlign.Center,
                    )
                }
            }
            if (!scrubber.chapterHeading.isNullOrBlank()) {
                Spacer(modifier = Modifier.height(10.dp))
                if (hasChaptersOrTracks) {
                    Surface(
                        onClick = { activePanel = OfflineSheetPanel.CHAPTERS },
                        shape = RoundedCornerShape(8.dp),
                        color = Color.White.copy(alpha = 0.08f),
                        border = BorderStroke(1.dp, Color.White.copy(alpha = 0.10f)),
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Text(
                                text = scrubber.chapterHeading,
                                color = theme.text,
                                style = MaterialTheme.typography.labelMedium,
                                fontWeight = FontWeight.Medium,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f, fill = false),
                            )
                            if (scrubber.mode == OfflineScrubberState.Mode.CHAPTER) {
                                Text(
                                    text = "Ch",
                                    color = theme.accent,
                                    style = MaterialTheme.typography.labelSmall.copy(
                                        fontSize = 10.sp,
                                        fontWeight = FontWeight.SemiBold,
                                    ),
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(4.dp))
                                        .background(theme.accent.copy(alpha = 0.20f))
                                        .padding(horizontal = 6.dp, vertical = 1.dp),
                                )
                            }
                        }
                    }
                } else {
                    Text(
                        text = scrubber.chapterHeading,
                        color = theme.textSecondary,
                        style = MaterialTheme.typography.labelMedium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        textAlign = TextAlign.Center,
                    )
                }
            }

            Spacer(modifier = Modifier.weight(1f, fill = true))

            // Undo Seek Pill
            val undoPrevSec = undoSeekPreviousOverallSec
            if (undoPrevSec != null) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(bottom = 6.dp),
                    horizontalArrangement = Arrangement.Center,
                ) {
                    Surface(
                        shape = RoundedCornerShape(999.dp),
                        color = theme.surface.copy(alpha = 0.95f),
                        border = BorderStroke(1.dp, theme.accent.copy(alpha = 0.4f)),
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 5.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Text(
                                text = "Jumped from ${formatOfflineClock(undoPrevSec)}",
                                color = theme.text.copy(alpha = 0.85f),
                                style = MaterialTheme.typography.labelSmall,
                            )
                            Text(
                                text = "Undo",
                                color = theme.accent,
                                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
                                modifier = Modifier
                                    .clip(RoundedCornerShape(999.dp))
                                    .background(theme.accent.copy(alpha = 0.18f))
                                    .clickable {
                                        undoSeekPreviousOverallSec = null
                                        onSeekOverall(undoPrevSec)
                                    }
                                    .padding(horizontal = 8.dp, vertical = 2.dp),
                            )
                            Icon(
                                painter = painterResource(R.drawable.ic_lucide_x),
                                contentDescription = "Dismiss undo seek",
                                tint = theme.muted,
                                modifier = Modifier
                                    .size(14.dp)
                                    .clickable { undoSeekPreviousOverallSec = null },
                            )
                        }
                    }
                }
            }

            // Interactive Thumb-Only Scrubber + Lock Toggle
            val maxSec = scrubber.durationSec.coerceAtLeast(1.0).toFloat()
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                ThumbOnlyScrubber(
                    value = displayedSec.toFloat().coerceIn(0f, maxSec),
                    max = maxSec,
                    locked = scrubberLocked,
                    accentColor = theme.accent,
                    trackColor = theme.border,
                    thumbRingColor = theme.surface,
                    onPreviewChange = { previewVal ->
                        if (previewVal != null) {
                            isScrubbing = true
                            scrubValueSec = previewVal
                        } else {
                            isScrubbing = false
                        }
                    },
                    onCommit = { committedVal ->
                        val prevOverall = scrubber.overallPositionSec
                        val targetOverall = scrubber.toOverallSec(committedVal.toDouble())
                        isScrubbing = false
                        if (ThumbOnlyScrubberMath.shouldOfferUndoSeek(prevOverall, targetOverall)) {
                            undoSeekPreviousOverallSec = prevOverall
                        }
                        onSeekOverall(targetOverall)
                    },
                    modifier = Modifier.weight(1f),
                )
                IconButton(
                    onClick = {
                        val next = !scrubberLocked
                        scrubberLocked = next
                        scrubberPrefs.edit().putBoolean("scrubber_locked", next).apply()
                    },
                    modifier = Modifier.size(32.dp),
                ) {
                    Box(
                        modifier = Modifier
                            .size(26.dp)
                            .clip(RoundedCornerShape(7.dp))
                            .background(if (scrubberLocked) theme.accent.copy(alpha = 0.2f) else Color.Transparent),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            painter = painterResource(
                                if (scrubberLocked) R.drawable.ic_lucide_lock else R.drawable.ic_lucide_unlock,
                            ),
                            contentDescription = if (scrubberLocked) "Unlock scrubber" else "Lock scrubber",
                            tint = if (scrubberLocked) theme.accent else theme.muted.copy(alpha = 0.65f),
                            modifier = Modifier.size(15.dp),
                        )
                    }
                }
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(
                    text = formatOfflineClock(displayedSec),
                    color = theme.muted,
                    style = MaterialTheme.typography.labelSmall,
                )
                if (scrubber.mode == OfflineScrubberState.Mode.CHAPTER && scrubber.overallDurationSec > 0.0) {
                    val bookPct = ((scrubber.overallPositionSec / scrubber.overallDurationSec) * 100)
                        .roundToInt()
                        .coerceIn(0, 100)
                    Text(
                        text = "$bookPct% of book",
                        color = theme.muted.copy(alpha = 0.8f),
                        style = MaterialTheme.typography.labelSmall,
                    )
                }
                Text(
                    text = "-${formatOfflineClock(displayedRemaining)}",
                    color = theme.muted,
                    style = MaterialTheme.typography.labelSmall,
                )
            }

            val returnOverallSec = playerState.bookmarkReturnOverallSec
            if (returnOverallSec != null) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(bottom = 8.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(theme.accent.copy(alpha = 0.14f))
                        .border(1.dp, theme.accent.copy(alpha = 0.35f), RoundedCornerShape(12.dp))
                        .padding(horizontal = 10.dp, vertical = 6.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Surface(
                        onClick = onReturnFromBookmark,
                        shape = RoundedCornerShape(8.dp),
                        color = theme.accent,
                    ) {
                        Text(
                            text = "Return to ${formatOfflineClock(returnOverallSec)}",
                            color = theme.onAccent,
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                        )
                    }
                    Surface(
                        onClick = onStayAtBookmarkPosition,
                        shape = RoundedCornerShape(8.dp),
                        color = theme.surface.copy(alpha = 0.85f),
                        border = BorderStroke(
                            1.dp,
                            theme.accent.copy(alpha = 0.35f),
                        ),
                    ) {
                        Text(
                            text = "Stay here",
                            color = theme.accent,
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = FontWeight.Medium,
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                        )
                    }
                }
            }

            // Long-press feedback badge
            Box(
                modifier = Modifier.height(22.dp),
                contentAlignment = Alignment.Center,
            ) {
                if (longSkipFeedback != null) {
                    Text(
                        text = "Skipped $longSkipFeedback",
                        color = theme.accent,
                        style = MaterialTheme.typography.labelSmall,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
            }

            // Main Transport Controls
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceEvenly,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (preferences.showChapterSkipButtons) {
                    IconButton(
                        onClick = { if (hasChapters) onPrevChapter() else onPrevTrack() },
                        enabled = canNavigateChapters,
                    ) {
                        Icon(
                            painter = painterResource(R.drawable.ic_prev_chapter),
                            contentDescription = "Previous chapter",
                            tint = if (canNavigateChapters) theme.text else theme.muted.copy(alpha = 0.4f),
                            modifier = Modifier.size(28.dp),
                        )
                    }
                }

                // Rewind (tap = -rewindSec, long-press = -5m)
                Box(
                    modifier = Modifier
                        .height(64.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .combinedClickable(
                            onClick = { onSkip(-playerState.rewindSec.toDouble()) },
                            onLongClick = {
                                onSkip(-LONG_SKIP_SEC)
                                longSkipFeedback = "-5m"
                            },
                        )
                        .padding(horizontal = 12.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        painter = painterResource(R.drawable.ic_rewind),
                        contentDescription = "Rewind ${playerState.rewindSec}s (hold for -5m)",
                        tint = theme.text,
                        modifier = Modifier.size(28.dp),
                    )
                    Text(
                        text = "${playerState.rewindSec}s",
                        color = theme.muted,
                        fontSize = 11.sp,
                        lineHeight = 12.sp,
                        fontFamily = FontFamily.Monospace,
                        fontWeight = FontWeight.Medium,
                        modifier = Modifier.align(Alignment.BottomCenter),
                    )
                }

                // Play / Pause
                Box(
                    modifier = Modifier
                        .size(64.dp)
                        .clip(CircleShape)
                        .background(theme.accent)
                        .clickable(onClick = onTogglePlay),
                    contentAlignment = Alignment.Center,
                ) {
                    if (playerState.isBuffering) {
                        CircularProgressIndicator(
                            color = theme.onAccent,
                            strokeWidth = 3.dp,
                            modifier = Modifier.size(28.dp),
                        )
                    } else {
                        Icon(
                            painter = painterResource(if (playerState.isPlaying) R.drawable.ic_pause else R.drawable.ic_play),
                            contentDescription = if (playerState.isPlaying) "Pause" else "Play",
                            tint = theme.onAccent,
                            modifier = Modifier.size(32.dp),
                        )
                    }
                }

                // Forward (tap = +forwardSec, long-press = +5m)
                Box(
                    modifier = Modifier
                        .height(64.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .combinedClickable(
                            onClick = { onSkip(playerState.forwardSec.toDouble()) },
                            onLongClick = {
                                onSkip(LONG_SKIP_SEC)
                                longSkipFeedback = "+5m"
                            },
                        )
                        .padding(horizontal = 12.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        painter = painterResource(R.drawable.ic_forward),
                        contentDescription = "Forward ${playerState.forwardSec}s (hold for +5m)",
                        tint = theme.text,
                        modifier = Modifier.size(28.dp),
                    )
                    Text(
                        text = "${playerState.forwardSec}s",
                        color = theme.muted,
                        fontSize = 11.sp,
                        lineHeight = 12.sp,
                        fontFamily = FontFamily.Monospace,
                        fontWeight = FontWeight.Medium,
                        modifier = Modifier.align(Alignment.BottomCenter),
                    )
                }

                if (preferences.showChapterSkipButtons) {
                    IconButton(
                        onClick = { if (hasChapters) onNextChapter() else onNextTrack() },
                        enabled = canNavigateChapters,
                    ) {
                        Icon(
                            painter = painterResource(R.drawable.ic_next_chapter),
                            contentDescription = "Next chapter",
                            tint = if (canNavigateChapters) theme.text else theme.muted.copy(alpha = 0.4f),
                            modifier = Modifier.size(28.dp),
                        )
                    }
                }
            }

            Spacer(modifier = Modifier.height(24.dp))

            // Utility Bar (5 primary actions: Speed, Sound, Sleep, Bookmarks, Chapters/Tracks)
            Surface(
                color = theme.surface,
                shape = RoundedCornerShape(18.dp),
                border = BorderStroke(
                    1.dp,
                    if (theme.isLight) theme.border else theme.border.copy(alpha = 0.35f),
                ),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 8.dp, vertical = 10.dp),
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    UtilityButton(
                        modifier = Modifier.weight(1f),
                        label = OfflineChapterTimeline.formatPlaybackRate(playerState.playbackRate),
                        sublabel = "Speed",
                        highlighted = playerState.playbackRate != 1.0f,
                        onClick = { activePanel = OfflineSheetPanel.SPEED },
                    )
                    UtilityButton(
                        modifier = Modifier.weight(1f),
                        label = null,
                        iconRes = R.drawable.ic_lucide_volume,
                        sublabel = "Sound",
                        highlighted = playerState.volumeBoostDb > 0 || playerState.eqPreset != "off",
                        onClick = { activePanel = OfflineSheetPanel.BOOST },
                    )
                    UtilityButton(
                        modifier = Modifier.weight(1f),
                        label = sleepLabel,
                        iconRes = if (sleepLabel == null) R.drawable.ic_lucide_moon else null,
                        sublabel = "Sleep",
                        highlighted = sleepLabel != null,
                        onClick = { activePanel = OfflineSheetPanel.SLEEP },
                    )
                    UtilityButton(
                        modifier = Modifier.weight(1f),
                        label = if (bookmarks.isNotEmpty()) "${bookmarks.size}" else null,
                        iconRes = if (bookmarks.isEmpty()) R.drawable.ic_lucide_bookmark else null,
                        sublabel = "Bookmarks",
                        highlighted = false,
                        onClick = {
                            onRefreshBookmarks()
                            activePanel = OfflineSheetPanel.BOOKMARKS
                        },
                    )
                    UtilityButton(
                        modifier = Modifier.weight(1f),
                        label = null,
                        iconRes = R.drawable.ic_lucide_list,
                        sublabel = if (hasChapters) "Chapters" else "Tracks",
                        highlighted = false,
                        enabled = hasChaptersOrTracks,
                        onClick = { activePanel = OfflineSheetPanel.CHAPTERS },
                    )
                }
            }
        }
        }
        if (controlsLocked) {
            var unlockHolding by remember { mutableStateOf(false) }
            LaunchedEffect(unlockHolding) {
                if (unlockHolding) {
                    kotlinx.coroutines.delay(600)
                    unlockHolding = false
                    controlsLocked = false
                }
            }
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(Color.Black.copy(alpha = 0.58f))
                    .pointerInput(Unit) {
                        awaitPointerEventScope {
                            while (true) {
                                awaitPointerEvent().changes.forEach { it.consume() }
                            }
                        }
                    },
                contentAlignment = Alignment.BottomCenter,
            ) {
                Column(
                    modifier = Modifier.padding(bottom = 52.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Row(
                        modifier = Modifier
                            .clip(RoundedCornerShape(999.dp))
                            .background(Color(0xFF0C0A09).copy(alpha = 0.9f))
                            .padding(horizontal = 14.dp, vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Icon(
                            painter = painterResource(R.drawable.ic_lucide_lock),
                            contentDescription = null,
                            tint = Color(0xFFF59E0B),
                            modifier = Modifier.size(14.dp),
                        )
                        Text(
                            text = "Controls locked",
                            color = Color(0xFFD6D3D1),
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium,
                        )
                    }
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(999.dp))
                            .background(if (unlockHolding) Color(0xFFF59E0B) else Color(0xFF1C1917))
                            .border(
                                width = 1.dp,
                                color = Color(0xFFF59E0B).copy(alpha = 0.6f),
                                shape = RoundedCornerShape(999.dp),
                            )
                            .pointerInput(Unit) {
                                awaitPointerEventScope {
                                    while (true) {
                                        val down = awaitPointerEvent()
                                        if (down.changes.any { it.pressed }) {
                                            down.changes.forEach { it.consume() }
                                            unlockHolding = true
                                            while (true) {
                                                val ev = awaitPointerEvent()
                                                ev.changes.forEach { it.consume() }
                                                if (ev.changes.none { it.pressed }) {
                                                    unlockHolding = false
                                                    break
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                            .padding(horizontal = 24.dp, vertical = 12.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Icon(
                                painter = painterResource(R.drawable.ic_lucide_lock),
                                contentDescription = null,
                                tint = if (unlockHolding) Color(0xFF0C0A09) else Color(0xFFF59E0B),
                                modifier = Modifier.size(16.dp),
                            )
                            Text(
                                text = if (unlockHolding) "Unlocking…" else "Hold to unlock",
                                color = if (unlockHolding) Color(0xFF0C0A09) else Color(0xFFF59E0B),
                                fontSize = 14.sp,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                    }
                }
            }
        }
    }

    val switchSheetTab: (OfflineSheetPanel) -> Unit = { target ->
        when (target) {
            OfflineSheetPanel.BOOKMARKS -> onRefreshBookmarks()
            OfflineSheetPanel.HISTORY -> onRefreshPlaybackHistory()
            else -> Unit
        }
        activePanel = target
    }
    val chaptersTabLabel = if (hasChapters) "Chapters" else "Tracks"

    when (activePanel) {
        OfflineSheetPanel.SPEED -> {
            OfflineSpeedDialog(
                currentRate = playerState.playbackRate,
                onSetRate = onSetPlaybackRate,
                onDismiss = { activePanel = null },
            )
        }

        OfflineSheetPanel.HISTORY -> {
            NativePlaybackHistoryDialog(
                bookTitle = title,
                entries = playbackHistory,
                chaptersLabel = chaptersTabLabel,
                showChaptersTab = hasChaptersOrTracks,
                onSwitchTab = switchSheetTab,
                onJump = { entry ->
                    onJumpToHistoryEntry(entry)
                    activePanel = null
                },
                onClear = onClearPlaybackHistory,
                onDismiss = { activePanel = null },
            )
        }

        OfflineSheetPanel.BOOST -> {
            OfflineVolumeBoostDialog(
                autoNormalizeEnabled = playerState.autoNormalizeEnabled,
                drcEnabled = playerState.drcEnabled,
                bookLoudnessLufs = playerState.bookLoudnessLufs,
                currentBoostDb = playerState.volumeBoostDb,
                currentEqPreset = playerState.eqPreset,
                currentEqBands = playerState.eqBands,
                defaultEqPreset = playerState.defaultEqPreset,
                defaultEqBands = playerState.defaultEqBands,
                onSetAudioLeveling = onSetAudioLeveling,
                onSetDrcEnabled = onSetDrcEnabled,
                onSetBoostDb = onSetVolumeBoostDb,
                onSetAudioEq = onSetAudioEq,
                onDismiss = { activePanel = null },
            )
        }

        OfflineSheetPanel.SLEEP -> {
            OfflineSleepTimerDialog(
                sleepTimerKind = playerState.sleepTimerKind,
                sleepRemainingSec = playerState.sleepRemainingSec,
                onSetMinutes = { mins ->
                    onSetSleepMinutes(mins)
                    activePanel = null
                },
                onSetSeconds = { secs ->
                    onSetSleepSeconds(secs)
                    activePanel = null
                },
                onSetEndOfChapter = {
                    onSetSleepEndOfChapter()
                    activePanel = null
                },
                onTurnOff = {
                    onSetSleepMinutes(0)
                    activePanel = null
                },
                onDismiss = { activePanel = null },
            )
        }

        OfflineSheetPanel.BOOKMARKS -> {
            NativeBookmarksDialog(
                bookmarks = bookmarks,
                isOnline = isOnline,
                isBusy = bookmarksBusy,
                errorMessage = bookmarksError,
                chaptersLabel = chaptersTabLabel,
                showChaptersTab = hasChaptersOrTracks,
                onSwitchTab = switchSheetTab,
                onCreate = { note -> onCreateBookmark(note) },
                onUpdate = { id, newTitle -> onUpdateBookmark(id, newTitle) },
                onDelete = { id -> onDeleteBookmark(id) },
                onJump = { bm ->
                    onJumpToBookmark(bm)
                    activePanel = null
                },
                onDismiss = { activePanel = null },
            )
        }

        OfflineSheetPanel.CHAPTERS -> {
            OfflineChaptersDialog(
                bookDetail = bookDetail,
                activeChapterId = scrubber.activeChapter?.id,
                activeTrackIndex = playerState.trackIndex,
                chaptersLabel = chaptersTabLabel,
                onSwitchTab = switchSheetTab,
                onSelectChapter = { chapterId ->
                    onSelectChapter(chapterId)
                    activePanel = null
                },
                onSelectTrack = { trackIndex ->
                    onSelectTrack(trackIndex)
                    activePanel = null
                },
                onDismiss = { activePanel = null },
            )
        }

        OfflineSheetPanel.DOWNLOAD_CANCEL -> {
            AlertDialog(
                onDismissRequest = { activePanel = null },
                containerColor = theme.surface,
                titleContentColor = theme.text,
                textContentColor = theme.textSecondary,
                title = { Text("Cancel Download?") },
                text = { Text("Stop downloading \"$title\" for offline listening?") },
                confirmButton = {
                    Button(
                        onClick = {
                            activePanel = null
                            onCancelDownload?.invoke()
                        },
                        colors = ButtonDefaults.buttonColors(
                            containerColor = theme.danger,
                            contentColor = if (theme.isLight) Color.White else theme.bg,
                        ),
                    ) {
                        Text("Cancel Download")
                    }
                },
                dismissButton = {
                    TextButton(onClick = { activePanel = null }) {
                        Text("Keep", color = theme.textSecondary)
                    }
                },
            )
        }

        OfflineSheetPanel.DOWNLOAD_REMOVE -> {
            AlertDialog(
                onDismissRequest = { activePanel = null },
                containerColor = theme.surface,
                titleContentColor = theme.text,
                textContentColor = theme.textSecondary,
                title = { Text("Remove Download?") },
                text = { Text("Remove the offline copy of \"$title\" from this device?") },
                confirmButton = {
                    Button(
                        onClick = {
                            activePanel = null
                            onRemoveDownload?.invoke()
                        },
                        colors = ButtonDefaults.buttonColors(
                            containerColor = theme.danger,
                            contentColor = if (theme.isLight) Color.White else theme.bg,
                        ),
                    ) {
                        Text("Remove")
                    }
                },
                dismissButton = {
                    TextButton(onClick = { activePanel = null }) {
                        Text("Keep", color = theme.textSecondary)
                    }
                },
            )
        }

        OfflineSheetPanel.SETTINGS -> {
            OfflinePlayerSettingsDialog(
                initialPreferences = preferences.copy(
                    useChapterTrack = playerState.useChapterTrack,
                    rewindSec = playerState.rewindSec,
                    forwardSec = playerState.forwardSec,
                ),
                onApply = { updated ->
                    onUpdatePreferences(updated)
                },
                onPlayTonePreview = onPlayTonePreview,
                onOpenWebSettings = onOpenWebSettings?.let { open ->
                    {
                        activePanel = null
                        open()
                    }
                },
                onDismiss = { activePanel = null },
            )
        }

        null -> Unit
    }
}

@Composable
private fun UtilityButton(
    label: String?,
    sublabel: String,
    highlighted: Boolean,
    enabled: Boolean = true,
    iconRes: Int? = null,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    val theme = LocalVisualTheme.current
    val contentColor = when {
        !enabled -> theme.muted.copy(alpha = 0.45f)
        highlighted -> theme.accent
        else -> theme.text
    }
    val containerBg = if (highlighted && enabled) {
        theme.accent.copy(alpha = 0.14f)
    } else {
        Color.Transparent
    }
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(12.dp))
            .background(containerBg)
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 4.dp, vertical = 7.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            modifier = Modifier.height(22.dp),
            contentAlignment = Alignment.Center,
        ) {
            if (iconRes != null) {
                Icon(
                    painter = painterResource(iconRes),
                    contentDescription = sublabel,
                    tint = contentColor,
                    modifier = Modifier.size(19.dp),
                )
            } else {
                Text(
                    text = label.orEmpty(),
                    color = contentColor,
                    fontFamily = FontFamily.Monospace,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    softWrap = false,
                )
            }
        }
        Spacer(modifier = Modifier.height(3.dp))
        Text(
            text = sublabel,
            color = when {
                !enabled -> theme.muted.copy(alpha = 0.45f)
                highlighted -> theme.accent.copy(alpha = 0.9f)
                else -> theme.muted
            },
            style = MaterialTheme.typography.labelSmall,
            maxLines = 1,
            softWrap = false,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
internal fun PlayerSheetTabRow(
    activeTab: OfflineSheetPanel,
    chaptersLabel: String,
    showChaptersTab: Boolean,
    onSelectTab: (OfflineSheetPanel) -> Unit,
) {
    val theme = LocalVisualTheme.current
    val tabs = buildList {
        if (showChaptersTab) {
            add(OfflineSheetPanel.CHAPTERS to chaptersLabel)
        }
        add(OfflineSheetPanel.BOOKMARKS to "Bookmarks")
        add(OfflineSheetPanel.HISTORY to "History")
    }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(theme.surfaceElevated)
            .padding(3.dp),
        horizontalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        tabs.forEach { (panel, title) ->
            val selected = panel == activeTab
            Box(
                modifier = Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(8.dp))
                    .background(if (selected) theme.accent.copy(alpha = 0.18f) else Color.Transparent)
                    .clickable {
                        if (!selected) onSelectTab(panel)
                    }
                    .padding(vertical = 7.dp, horizontal = 4.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = title,
                    color = if (selected) theme.accent else theme.muted,
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}


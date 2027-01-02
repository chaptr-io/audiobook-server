package com.audiobookserver.app.ui

import android.content.Context
import android.graphics.Bitmap
import androidx.activity.compose.BackHandler
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.hideFromAccessibility
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.audiobookserver.app.R
import com.audiobookserver.app.data.BookDetailDto
import com.audiobookserver.app.data.BookDownloadStateDto
import com.audiobookserver.app.data.BookmarkDto
import com.audiobookserver.app.data.NativePlayerStateSnapshot
import com.audiobookserver.app.data.PlaybackPositionHistoryEntryDto
import com.audiobookserver.app.data.PlayerPreferencesDto
import kotlin.math.roundToInt
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

@Composable
fun OfflineNowPlayingSheet(
    title: String,
    author: String?,
    coverBitmap: Bitmap?,
    bookDetail: BookDetailDto?,
    playerState: NativePlayerStateSnapshot,
    preferences: PlayerPreferencesDto,
    serverId: String = "",
    bookmarks: List<BookmarkDto> = emptyList(),
    bookmarksError: String? = null,
    bookmarksBusy: Boolean = false,
    playbackHistory: List<PlaybackPositionHistoryEntryDto> = emptyList(),
    isOnline: Boolean = false,
    downloadState: BookDownloadStateDto? = null,
    onCollapse: () -> Unit,
    onClosePlayer: () -> Unit,
    controls: PlayerControlsCallbacks,
    onOpenBookDetail: (() -> Unit)? = null,
    onStartDownload: (() -> Unit)? = null,
    onCancelDownload: (() -> Unit)? = null,
    onRemoveDownload: (() -> Unit)? = null,
    motionState: PlayerSheetMotionState = remember { PlayerSheetMotionState(initialExpanded = true) },
    onDragDismissTarget: (() -> Unit)? = null,
) {
    val theme = LocalVisualTheme.current
    val preparedTimeline = remember(bookDetail) {
        OfflineChapterTimeline.prepareBookTimeline(bookDetail)
    }
    val coverImageBitmap = remember(coverBitmap) { coverBitmap?.asImageBitmap() }
    val scrubber = remember(preparedTimeline, playerState) {
        OfflineChapterTimeline.computeScrubberState(
            prepared = preparedTimeline,
            playerState = playerState,
            useChapterTrack = playerState.useChapterTrack,
        )
    }

    val context = LocalContext.current
    var scrubberPrefs by remember(context) { mutableStateOf<android.content.SharedPreferences?>(null) }
    var scrubberLocked by remember { mutableStateOf(false) }
    var userToggledScrubberLock by remember { mutableStateOf(false) }
    LaunchedEffect(context) {
        val (prefs, locked) = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            val p = context.getSharedPreferences("audiobook_player_prefs", Context.MODE_PRIVATE)
            p to p.getBoolean("scrubber_locked", false)
        }
        scrubberPrefs = prefs
        if (!userToggledScrubberLock) {
            scrubberLocked = locked
        }
    }
    var undoSeekPreviousOverallSec by remember(bookDetail?.id) { mutableStateOf<Double?>(null) }

    var isScrubbing by remember { mutableStateOf(false) }
    var scrubValueSec by remember { mutableFloatStateOf(0f) }
    var activePanel by remember { mutableStateOf<OfflineSheetPanel?>(null) }
    var controlsLocked by remember { mutableStateOf(false) }
    var skipBadgeDeltaSec by remember(bookDetail?.id) { mutableStateOf<Double?>(null) }
    var skipBadgeSeq by remember(bookDetail?.id) { mutableIntStateOf(0) }

    val paletteCacheKey = remember(serverId, bookDetail?.id, bookDetail?.coverUrl, playerState.bookId, coverBitmap) {
        val id = bookDetail?.id?.takeIf { it.isNotBlank() }
            ?: playerState.bookId?.takeIf { it.isNotBlank() }
        if (id != null) {
            "$serverId|$id|${bookDetail?.coverUrl.orEmpty()}"
        } else {
            coverBitmap?.let { "bmp:${System.identityHashCode(it)}" }
        }
    }
    val initialAmbientPalette = remember(paletteCacheKey) {
        CoverPaletteExtractor.getCached(paletteCacheKey) ?: CoverAmbientPalette.Neutral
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
        } else {
            value = CoverAmbientPalette.Neutral
        }
    }
    val coverGlowColor by animateColorAsState(
        targetValue = ambientPalette.glow,
        animationSpec = tween(durationMillis = 700),
        label = "coverGlow",
    )
    val glowScale = (theme.style.ambientGlow / 100f).coerceIn(0f, 1.5f)

    BackHandler(enabled = controlsLocked) {
        // Block back navigation while player controls are locked (parity with Web).
    }

    BackHandler(enabled = activePanel != null && !controlsLocked) {
        if (!(activePanel == OfflineSheetPanel.BOOKMARKS && bookmarksBusy)) {
            activePanel = null
        }
    }

    LaunchedEffect(skipBadgeSeq, skipBadgeDeltaSec) {
        if (skipBadgeDeltaSec != null) {
            delay(ThumbOnlyScrubberMath.SKIP_FEEDBACK_DURATION_MS)
            skipBadgeDeltaSec = null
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
    val chapters = bookDetail?.chapters.orEmpty()
    val trackCount = bookDetail?.tracks?.size ?: 0
    val hasChapters = chapters.isNotEmpty()
    val hasMultipleTracks = trackCount > 1
    val canNavigateChapters = hasChapters || hasMultipleTracks
    val canSkipNext = if (hasChapters) {
        val activeIdx = scrubber.activeChapter?.let { active ->
            chapters.indexOfFirst { it.id == active.id }
        } ?: -1
        if (activeIdx >= 0) activeIdx < chapters.lastIndex else chapters.size > 1
    } else {
        hasMultipleTracks && playerState.trackIndex < trackCount - 1
    }
    val hasChaptersOrTracks = hasChapters || trackCount > 0
    val dlStatus = downloadState?.status
    val isDownloading = dlStatus == "queued" || dlStatus == "downloading"
    val isFailed = dlStatus == "failed"
    val isDownloaded = !isFailed && (dlStatus == "downloaded" || !isOnline)
    val canRetryDownload = isFailed && isOnline && onStartDownload != null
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
        isFailed -> canRetryDownload || onCancelDownload != null
        isDownloaded -> onRemoveDownload != null
        else -> isOnline && onStartDownload != null
    }

    val dragScope = rememberCoroutineScope()
    val scrollState = rememberScrollState()

    val nestedScrollConnection = remember(motionState, onCollapse, onDragDismissTarget) {
        object : NestedScrollConnection {
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                if (source == NestedScrollSource.UserInput && available.y < 0f && motionState.progress < 1f) {
                    motionState.dragBy(available.y, dragScope)
                    return Offset(0f, available.y)
                }
                return Offset.Zero
            }

            override fun onPostScroll(
                consumed: Offset,
                available: Offset,
                source: NestedScrollSource,
            ): Offset {
                if (source == NestedScrollSource.UserInput && available.y > 0f && scrollState.value == 0) {
                    motionState.dragBy(available.y, dragScope)
                    return Offset(0f, available.y)
                }
                return Offset.Zero
            }

            override suspend fun onPreFling(available: Velocity): Velocity {
                if (motionState.isDragging || motionState.progress < 1f) {
                    motionState.endDrag(
                        velocityPxPerSec = available.y,
                        startedExpanded = true,
                        onTargetDecided = { expanded ->
                            if (!expanded) {
                                (onDragDismissTarget ?: onCollapse).invoke()
                            }
                        },
                    )
                    return available
                }
                return Velocity.Zero
            }
        }
    }

    val density = LocalDensity.current

    CompositionLocalProvider(LocalVisualTheme provides theme) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .onGloballyPositioned { coords ->
                    motionState.updateOverlayBounds(coords.unclippedBoundsInWindow())
                },
        ) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .drawWithContent {
                        val p = motionState.progress
                        val navH = motionState.bottomNavHeightPx
                        if (navH > 0f && p < 0.999f) {
                            val clipBottom = PlayerSheetVisuals.sheetBottomClipY(p, size.height, navH)
                            clipRect(left = 0f, top = 0f, right = size.width, bottom = clipBottom) {
                                this@drawWithContent.drawContent()
                            }
                        } else {
                            drawContent()
                        }
                    },
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .drawBehind {
                            val p = motionState.progress
                            if (p < 0.999f) {
                                val a = PlayerSheetVisuals.scrimAlpha(p)
                                if (a > 0f) {
                                    drawRect(Color.Black.copy(alpha = a))
                                }
                            }
                        },
                )
                Surface(
                    color = Color.Transparent,
                    modifier = Modifier
                        .fillMaxSize()
                        .graphicsLayer {
                            val p = motionState.progress
                            translationY = PlayerSheetVisuals.sheetTranslationY(p, motionState.travelDistancePx)
                            alpha = PlayerSheetVisuals.sheetAlpha(p)
                        }
                        .drawBehind {
                            val p = motionState.progress
                            val bgAlpha = PlayerSheetVisuals.sheetBackgroundAlpha(
                                progress = p,
                                glassAlpha = NATIVE_CHROME_GLASS_ALPHA,
                            )
                            if (bgAlpha > 0.001f) {
                                drawRect(theme.bg.copy(alpha = bgAlpha))
                            }
                        }
                        .nestedScroll(nestedScrollConnection),
                ) {
                    Box(modifier = Modifier.fillMaxSize()) {
                        // Dynamic multi-color ambient aura fades with full content so the collapsing bar stays clean & solid
                        AmbientPlayerBackdrop(
                            palette = ambientPalette,
                            isPlaying = playerState.isPlaying && motionState.targetExpanded,
                            modifier = Modifier
                                .fillMaxSize()
                                .graphicsLayer {
                                    alpha = PlayerSheetVisuals.fullContentAlpha(motionState.progress)
                                },
                        )

                        val suppressUnderlyingAccessibility = controlsLocked || activePanel != null
                        Column(
                            modifier = Modifier
                                .fillMaxSize()
                                .then(
                                    if (suppressUnderlyingAccessibility) {
                                        Modifier.clearAndSetSemantics { hideFromAccessibility() }
                                    } else {
                                        Modifier
                                    }
                                )
                                .graphicsLayer {
                                    alpha = PlayerSheetVisuals.fullContentAlpha(motionState.progress)
                                }
                                .statusBarsPadding()
                                .navigationBarsPadding()
                                .verticalScroll(scrollState)
                                .padding(horizontal = 20.dp, vertical = 10.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                        ) {
                            PlayerSheetHeader(
                                onDragStart = { motionState.beginDrag() },
                                onDragDelta = { deltaY -> motionState.dragBy(deltaY, dragScope) },
                                onDragEnd = { velocityY ->
                                    motionState.endDrag(
                                        velocityPxPerSec = velocityY,
                                        startedExpanded = true,
                                        onTargetDecided = { expanded ->
                                            if (!expanded) {
                                                (onDragDismissTarget ?: onCollapse).invoke()
                                            }
                                        },
                                    )
                                },
                                isOnline = isOnline,
                                isPlayingLocal = playerState.isPlayingLocal,
                                isDownloading = isDownloading,
                                isFailed = isFailed,
                                isDownloaded = isDownloaded,
                                canRetryDownload = canRetryDownload,
                                downloadPercentLabel = downloadPercentLabel,
                                downloadEnabled = downloadEnabled,
                                onCollapse = onCollapse,
                                onClosePlayer = onClosePlayer,
                                onLockControls = {
                                    activePanel = null
                                    controlsLocked = true
                                },
                                onOpenSettings = { activePanel = OfflineSheetPanel.SETTINGS },
                                onOpenFileInfo = { activePanel = OfflineSheetPanel.FILE_INFO },
                                onRetryDownload = { onStartDownload?.invoke() },
                                onDismissFailedDownload = { onCancelDownload?.invoke() },
                                onDownloadChipClick = {
                                    when {
                                        isDownloading -> activePanel = OfflineSheetPanel.DOWNLOAD_CANCEL
                                        isDownloaded -> activePanel = OfflineSheetPanel.DOWNLOAD_REMOVE
                                        else -> onStartDownload?.invoke()
                                    }
                                },
                            )

                            Spacer(modifier = Modifier.weight(0.8f, fill = true))

                            // Cover Art with soft ambient radial glow behind the card
                            Box(
                                modifier = Modifier
                                    .widthIn(max = 368.dp)
                                    .fillMaxWidth(0.92f),
                                contentAlignment = Alignment.Center,
                            ) {
                                if (glowScale > 0f) {
                                    Box(
                                        modifier = Modifier
                                            .matchParentSize()
                                            .graphicsLayer {
                                                scaleX = 1.16f
                                                scaleY = 1.16f
                                            }
                                            .drawWithCache {
                                                val radius = size.minDimension * 0.56f
                                                val glowCenter = Offset(size.width / 2f, size.height / 2f)
                                                val glowBrush = Brush.radialGradient(
                                                    colorStops = arrayOf(
                                                        0.0f to coverGlowColor.copy(alpha = (0.34f * glowScale).coerceIn(0f, 1f)),
                                                        0.55f to coverGlowColor.copy(alpha = (0.14f * glowScale).coerceIn(0f, 1f)),
                                                        1.0f to Color.Transparent,
                                                    ),
                                                    center = glowCenter,
                                                    radius = radius.coerceAtLeast(1f),
                                                )
                                                onDrawBehind {
                                                    drawCircle(
                                                        brush = glowBrush,
                                                        radius = radius,
                                                        center = glowCenter,
                                                    )
                                                }
                                            },
                                    )
                                }
                                Box(
                                    modifier = Modifier
                                        .widthIn(max = 340.dp)
                                        .fillMaxWidth(0.935f)
                                        .aspectRatio(1f)
                                        .onGloballyPositioned { coords ->
                                            motionState.updateFullCoverBoundsFromWindow(coords.unclippedBoundsInWindow())
                                        }
                                        .graphicsLayer {
                                            val p = motionState.progress
                                            val flying = motionState.hasValidCoverMorphGeometry &&
                                                PlayerSheetVisuals.isFlyingCoverActive(p)
                                            alpha = if (flying) 0f else 1f
                                        }
                                        .clip(RoundedCornerShape(theme.cornerRadiusDp(18)))
                                        .background(theme.surface)
                                        .border(1.dp, theme.border, RoundedCornerShape(theme.cornerRadiusDp(18)))
                                        .then(
                                            if (onOpenBookDetail != null) {
                                                Modifier.clickable(onClick = onOpenBookDetail)
                                            } else {
                                                Modifier
                                            },
                                        ),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    if (coverImageBitmap != null) {
                                        Image(
                                            bitmap = coverImageBitmap,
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
                                        },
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
                                    val isSharp = theme.style.radius == "sharp"
                                    Surface(
                                        onClick = { activePanel = OfflineSheetPanel.CHAPTERS },
                                        shape = RoundedCornerShape(if (isSharp) 6.dp else 999.dp),
                                        color = theme.surfaceElevated.copy(alpha = if (theme.isLight) 0.85f else 0.65f),
                                        border = BorderStroke(1.dp, theme.border),
                                    ) {
                                        Row(
                                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 5.dp),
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
                                                    color = theme.accentSecondary,
                                                    style = MaterialTheme.typography.labelSmall.copy(
                                                        fontSize = 10.sp,
                                                        fontWeight = FontWeight.SemiBold,
                                                    ),
                                                    modifier = Modifier
                                                        .clip(RoundedCornerShape(if (isSharp) 3.dp else 999.dp))
                                                        .background(theme.accentSecondary.copy(alpha = 0.20f))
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

                            Spacer(modifier = Modifier.height(12.dp))
                            Spacer(modifier = Modifier.weight(0.55f, fill = true))

                            val playbackErrorMsg = playerState.playbackError
                            if (!playbackErrorMsg.isNullOrBlank()) {
                                val errorSurface = androidx.compose.ui.graphics.lerp(
                                    theme.surface,
                                    theme.danger,
                                    if (theme.isLight) 0.14f else 0.24f,
                                )
                                Surface(
                                    color = errorSurface.copy(alpha = 0.94f),
                                    shape = RoundedCornerShape(theme.cornerRadiusDp(12)),
                                    border = BorderStroke(1.dp, theme.danger.copy(alpha = 0.5f)),
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(bottom = 10.dp),
                                ) {
                                    Row(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .padding(horizontal = 12.dp, vertical = 8.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                                    ) {
                                        Text(
                                            text = playbackErrorMsg,
                                            color = theme.text,
                                            style = MaterialTheme.typography.labelMedium,
                                            maxLines = 2,
                                            overflow = TextOverflow.Ellipsis,
                                            modifier = Modifier.weight(1f),
                                        )
                                        IconButton(
                                            onClick = controls.onDismissPlaybackError,
                                            modifier = Modifier.size(24.dp),
                                        ) {
                                            Icon(
                                                painter = painterResource(R.drawable.ic_lucide_x),
                                                contentDescription = stringResource(R.string.player_dismiss_error),
                                                tint = theme.danger,
                                                modifier = Modifier.size(14.dp),
                                            )
                                        }
                                    }
                                }
                            }

                            PlayerScrubberSection(
                                scrubber = scrubber,
                                displayedSec = displayedSec,
                                displayedRemaining = displayedRemaining,
                                scrubberLocked = scrubberLocked,
                                isPlaying = playerState.isPlaying && !playerState.isBuffering && motionState.targetExpanded,
                                skipBadgeLabel = ThumbOnlyScrubberMath.formatSkipPillLabel(skipBadgeDeltaSec),
                                undoSeekPreviousOverallSec = undoSeekPreviousOverallSec,
                                bookmarkReturnOverallSec = playerState.bookmarkReturnOverallSec,
                                onPreviewChange = { previewVal ->
                                    if (previewVal != null) {
                                        skipBadgeDeltaSec = null
                                        isScrubbing = true
                                        scrubValueSec = previewVal
                                    } else {
                                        isScrubbing = false
                                    }
                                },
                                onCommitSeek = { committedVal ->
                                    val prevOverall = scrubber.overallPositionSec
                                    val targetOverall = scrubber.toOverallSec(committedVal.toDouble())
                                    isScrubbing = false
                                    if (ThumbOnlyScrubberMath.shouldOfferUndoSeek(prevOverall, targetOverall)) {
                                        undoSeekPreviousOverallSec = prevOverall
                                    }
                                    controls.onSeekOverall(targetOverall)
                                },
                                onToggleScrubberLock = {
                                    userToggledScrubberLock = true
                                    val next = !scrubberLocked
                                    scrubberLocked = next
                                    scrubberPrefs?.edit()?.putBoolean("scrubber_locked", next)?.apply()
                                },
                                onUndoSeek = { prevSec ->
                                    undoSeekPreviousOverallSec = null
                                    controls.onSeekOverall(prevSec)
                                },
                                onDismissUndoSeek = { undoSeekPreviousOverallSec = null },
                                onReturnFromBookmark = controls.onReturnFromBookmark,
                                onStayAtBookmarkPosition = controls.onStayAtBookmarkPosition,
                            )

                            PlayerTransportControls(
                                playerState = playerState,
                                showChapterSkipButtons = preferences.showChapterSkipButtons,
                                hasChapters = hasChapters,
                                canNavigateChapters = canNavigateChapters,
                                canSkipNext = canSkipNext,
                                onTogglePlay = controls.onTogglePlay,
                                onSkip = { deltaSec ->
                                    skipBadgeDeltaSec = ThumbOnlyScrubberMath.accumulateSkipDelta(
                                        skipBadgeDeltaSec,
                                        deltaSec,
                                    )
                                    skipBadgeSeq += 1
                                    controls.onSkip(deltaSec)
                                },
                                onPrevChapter = controls.onPrevChapter,
                                onNextChapter = controls.onNextChapter,
                                onPrevTrack = controls.onPrevTrack,
                                onNextTrack = controls.onNextTrack,
                            )

                            Spacer(modifier = Modifier.height(24.dp))
                            Spacer(modifier = Modifier.weight(0.65f, fill = true))

                            PlayerUtilityBar(
                                playbackRate = playerState.playbackRate,
                                volumeBoostDb = playerState.volumeBoostDb,
                                autoNormalizeEnabled = playerState.autoNormalizeEnabled,
                                bookLoudnessLufs = playerState.bookLoudnessLufs,
                                drcEnabled = playerState.drcEnabled,
                                eqPreset = playerState.eqPreset,
                                eqBands = playerState.eqBands,
                                sleepLabel = sleepLabel,
                                bookmarkCount = bookmarks.size,
                                onOpenPanel = { activePanel = it },
                                onRefreshBookmarks = controls.onRefreshBookmarks,
                                onRefreshPlaybackHistory = controls.onRefreshPlaybackHistory,
                            )
                        }

                        if (controlsLocked) {
                            PlayerControlsLockOverlay(
                                onUnlock = { controlsLocked = false },
                            )
                        }
                    }
                }
            }

            // GPU-accelerated flying cover art that morphs smoothly between mini player and full sheet
            val fullCoverRect = motionState.fullCoverBoundsInOverlay
            if (!fullCoverRect.isEmpty) {
                val coverWidthDp = with(density) { fullCoverRect.width.toDp() }
                val coverHeightDp = with(density) { fullCoverRect.height.toDp() }
                val miniCoverCornerPx = with(density) { 8.dp.toPx() }
                val fullCoverCornerPx = with(density) { theme.cornerRadiusDp(18).toPx() }
                val borderWidthPx = with(density) { 1.dp.toPx() }
                Box(
                    modifier = Modifier
                        .size(width = coverWidthDp, height = coverHeightDp)
                        .graphicsLayer {
                            val p = motionState.progress
                            val active = motionState.hasValidCoverMorphGeometry &&
                                PlayerSheetVisuals.isFlyingCoverActive(p)
                            alpha = if (active) 1f else 0f
                            if (active) {
                                val overlay = motionState.overlayBoundsInWindow
                                val mini = motionState.miniCoverBoundsInWindow
                                val miniLeft = mini.left - overlay.left
                                val miniTop = mini.top - overlay.top
                                val fullW = fullCoverRect.width.coerceAtLeast(1f)
                                val fullH = fullCoverRect.height.coerceAtLeast(1f)
                                val curW = PlayerSheetVisuals.lerp(mini.width, fullW, p)
                                val curH = PlayerSheetVisuals.lerp(mini.height, fullH, p)
                                val sx = (curW / fullW).coerceAtLeast(0.01f)
                                val sy = (curH / fullH).coerceAtLeast(0.01f)
                                val unscaledRadiusPx = PlayerSheetVisuals.flyingCoverUnscaledCornerRadiusPx(
                                    progress = p,
                                    miniCornerRadiusPx = miniCoverCornerPx,
                                    fullCornerRadiusPx = fullCoverCornerPx,
                                    scale = minOf(sx, sy),
                                )
                                transformOrigin = TransformOrigin(0f, 0f)
                                translationX = PlayerSheetVisuals.lerp(miniLeft, fullCoverRect.left, p)
                                translationY = PlayerSheetVisuals.lerp(miniTop, fullCoverRect.top, p)
                                scaleX = sx
                                scaleY = sy
                                shape = RoundedCornerShape(unscaledRadiusPx)
                                clip = true
                            }
                        }
                        .background(theme.surface)
                        .drawWithContent {
                            drawContent()
                            val p = motionState.progress
                            val active = motionState.hasValidCoverMorphGeometry &&
                                PlayerSheetVisuals.isFlyingCoverActive(p)
                            if (active) {
                                val mini = motionState.miniCoverBoundsInWindow
                                val fullW = fullCoverRect.width.coerceAtLeast(1f)
                                val fullH = fullCoverRect.height.coerceAtLeast(1f)
                                val curW = PlayerSheetVisuals.lerp(mini.width, fullW, p)
                                val curH = PlayerSheetVisuals.lerp(mini.height, fullH, p)
                                val scale = minOf(
                                    (curW / fullW).coerceAtLeast(0.01f),
                                    (curH / fullH).coerceAtLeast(0.01f),
                                )
                                val unscaledRadiusPx = PlayerSheetVisuals.flyingCoverUnscaledCornerRadiusPx(
                                    progress = p,
                                    miniCornerRadiusPx = miniCoverCornerPx,
                                    fullCornerRadiusPx = fullCoverCornerPx,
                                    scale = scale,
                                )
                                val strokePx = borderWidthPx / scale
                                val inset = strokePx / 2f
                                drawRoundRect(
                                    color = theme.border,
                                    topLeft = Offset(inset, inset),
                                    size = Size(
                                        (size.width - strokePx).coerceAtLeast(0f),
                                        (size.height - strokePx).coerceAtLeast(0f),
                                    ),
                                    cornerRadius = CornerRadius((unscaledRadiusPx - inset).coerceAtLeast(0f)),
                                    style = Stroke(width = strokePx),
                                )
                            }
                        },
                    contentAlignment = Alignment.Center,
                ) {
                    if (coverImageBitmap != null) {
                        Image(
                            bitmap = coverImageBitmap,
                            contentDescription = null,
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
        }

        PlayerSheetPanelHost(
            activePanel = activePanel,
            title = title,
            bookDetail = bookDetail,
            scrubber = scrubber,
            playerState = playerState,
            preferences = preferences,
            bookmarks = bookmarks,
            bookmarksError = bookmarksError,
            bookmarksBusy = bookmarksBusy,
            playbackHistory = playbackHistory,
            isOnline = isOnline,
            controls = controls,
            onCancelDownload = onCancelDownload,
            onRemoveDownload = onRemoveDownload,
            onPanelChange = { activePanel = it },
        )
    }
}

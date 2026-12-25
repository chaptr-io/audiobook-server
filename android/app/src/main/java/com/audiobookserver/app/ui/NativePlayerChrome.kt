package com.audiobookserver.app.ui

import android.graphics.Bitmap
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.audiobookserver.app.R
import com.audiobookserver.app.data.BookDetailDto
import com.audiobookserver.app.data.NativeNavItemDto
import com.audiobookserver.app.data.NativeNavStateDto
import com.audiobookserver.app.data.NativePlayerStateSnapshot
import kotlin.math.ceil

internal const val NATIVE_CHROME_GLASS_ALPHA = 0.80f

internal data class NativeChromeGlassTokens(
    val isGlass: Boolean,
    val barSurfaceColor: Color,
    val topBorderColor: Color,
    val sheenTopAlpha: Float,
    val buttonFillColor: Color,
    val buttonBorderColor: Color,
    val buttonCornerRadiusDp: Int,
    val playButtonSheenAlpha: Float,
)

internal enum class NativeChromeSurface {
    PLAYER,
    NAVIGATION,
}

internal fun resolveNativeChromeGlassTokens(
    theme: AppVisualTheme,
    surface: NativeChromeSurface = NativeChromeSurface.PLAYER,
): NativeChromeGlassTokens {
    val style = theme.style
    val surfaceStyle = when (surface) {
        NativeChromeSurface.PLAYER -> style.playerChromeStyle
        NativeChromeSurface.NAVIGATION -> style.bottomChromeStyle
    }
    if (surfaceStyle != "glass") {
        val backdrop = when (surface) {
            NativeChromeSurface.PLAYER -> style.classicPlayerBackdrop
            NativeChromeSurface.NAVIGATION -> style.classicBottomBackdrop
        }
        val alpha = when (backdrop) {
            "solid" -> 1f
            "hidden" -> 0f
            else -> NATIVE_CHROME_GLASS_ALPHA
        }
        return NativeChromeGlassTokens(
            isGlass = false,
            barSurfaceColor = theme.bg.copy(alpha = alpha),
            topBorderColor = theme.border.copy(alpha = alpha),
            sheenTopAlpha = 0f,
            buttonFillColor = Color.Transparent,
            buttonBorderColor = Color.Transparent,
            buttonCornerRadiusDp = 8,
            playButtonSheenAlpha = 0f,
        )
    }

    val glassOpacity = when (surface) {
        NativeChromeSurface.PLAYER -> style.playerGlassOpacity
        NativeChromeSurface.NAVIGATION -> style.bottomGlassOpacity
    }
    val glassBorder = when (surface) {
        NativeChromeSurface.PLAYER -> style.playerGlassBorder
        NativeChromeSurface.NAVIGATION -> style.bottomGlassBorder
    }
    val glassSheen = when (surface) {
        NativeChromeSurface.PLAYER -> style.playerGlassSheen
        NativeChromeSurface.NAVIGATION -> style.bottomGlassSheen
    }
    val sheenScale = (glassSheen / 100f).coerceIn(0f, 1.5f)
    val barOpacity = if (theme.isLight) {
        ((glassOpacity + 24) / 100f).coerceIn(0.24f, 0.94f)
    } else {
        ((glassOpacity + 22) / 100f).coerceIn(0.24f, 0.94f)
    }
    val barBaseTint = if (theme.isLight) {
        lerp(theme.surface, Color.White, 0.45f)
    } else {
        lerp(theme.bg, theme.surface, 0.16f)
    }
    val topBorderAlpha = (
        ((glassBorder + 6) / 100f).coerceIn(0f, 1f) * 0.65f *
            if (theme.isLight) 0.95f else 0.45f
        ).coerceIn(0f, 1f)
    val sheenTopAlpha = (
        (if (theme.isLight) 0.40f else 0.06f) * sheenScale
        ).coerceIn(0f, 0.6f)
    val buttonTint = if (theme.isLight) {
        Color.White
    } else {
        lerp(theme.surface, theme.surfaceElevated, 0.14f)
    }
    val buttonFillAlpha = (
        (glassOpacity + if (theme.isLight) 16 else 0) / 100f
        ).coerceIn(0f, 1f)
    val buttonBorderAlpha = (
        (glassBorder / 100f).coerceIn(0f, 1f) * 0.65f *
            if (theme.isLight) 0.9f else 0.45f
        ).coerceIn(0f, 1f)
    val playSheenAlpha = (
        (if (theme.isLight) 0.28f else 0.14f) * sheenScale
        ).coerceIn(0f, 0.45f)

    return NativeChromeGlassTokens(
        isGlass = true,
        barSurfaceColor = barBaseTint.copy(alpha = barOpacity),
        topBorderColor = Color.White.copy(alpha = topBorderAlpha),
        sheenTopAlpha = sheenTopAlpha,
        buttonFillColor = buttonTint.copy(alpha = buttonFillAlpha),
        buttonBorderColor = Color.White.copy(alpha = buttonBorderAlpha),
        buttonCornerRadiusDp = if (style.headerGlassPill) 999 else 8,
        playButtonSheenAlpha = playSheenAlpha,
    )
}

internal fun computeNativeBottomChromeCssPx(
    heightPx: Int,
    density: Float,
    visible: Boolean,
    imeVisible: Boolean,
): Int {
    if (!visible || imeVisible || heightPx <= 0) return 0
    val safeDensity = if (density.isFinite() && density > 0f) density.coerceAtLeast(1f) else 1f
    return ceil(heightPx / safeDensity).toInt()
}

internal fun formatNativeInsetsJson(
    topPx: Int,
    bottomPx: Int,
    bottomChromeCssPx: Int,
): String {
    val safeTop = topPx.coerceAtLeast(0)
    val safeBottom = bottomPx.coerceAtLeast(0)
    val safeBottomChrome = bottomChromeCssPx.coerceAtLeast(0)
    return """{"top":$safeTop,"bottom":$safeBottom,"bottomChrome":$safeBottomChrome}"""
}

internal fun normalizeMiniProgressFraction(fraction: Float): Float {
    if (!fraction.isFinite() || fraction <= 0f) return 0f
    return fraction.coerceIn(0f, 1f)
}

internal fun shouldCaptureResumeSnapshot(
    showServerSetup: Boolean,
    showOfflineLibrary: Boolean,
    hasWebError: Boolean,
    webContentReady: Boolean,
    playerExpanded: Boolean,
    moreSheetOpen: Boolean,
    hasCapturedSnapshot: Boolean,
    captureInFlight: Boolean,
    imeVisible: Boolean = false,
): Boolean {
    return !showServerSetup &&
        !showOfflineLibrary &&
        !hasWebError &&
        webContentReady &&
        !playerExpanded &&
        !moreSheetOpen &&
        !hasCapturedSnapshot &&
        !captureInFlight &&
        !imeVisible
}

internal fun shouldShowResumeSnapshot(
    bitmapWidth: Int,
    bitmapHeight: Int,
    containerWidth: Int,
    containerHeight: Int,
): Boolean {
    if (bitmapWidth <= 0 || bitmapHeight <= 0) return false
    if (containerWidth <= 0 || containerHeight <= 0) return false
    return bitmapWidth == containerWidth && bitmapHeight == containerHeight
}

internal fun shouldPushPlayerStateToWebView(
    prev: NativePlayerStateSnapshot?,
    next: NativePlayerStateSnapshot,
    elapsedMs: Long,
    minPositionOnlyIntervalMs: Long = 1000L,
): Boolean {
    if (prev == null) return true
    if (elapsedMs >= minPositionOnlyIntervalMs) return true
    if (next.progress != null) return true
    if (kotlin.math.abs(next.currentTime - prev.currentTime) > 1.5) return true
    if (next.sleepRemainingSec != prev.sleepRemainingSec && next.sleepRemainingSec == 0) return true
    return prev.bookId != next.bookId ||
        prev.trackIndex != next.trackIndex ||
        prev.trackId != next.trackId ||
        prev.duration != next.duration ||
        prev.isPlaying != next.isPlaying ||
        prev.isBuffering != next.isBuffering ||
        prev.playbackRate != next.playbackRate ||
        prev.defaultPlaybackRate != next.defaultPlaybackRate ||
        prev.volumeBoostDb != next.volumeBoostDb ||
        prev.defaultVolumeBoostDb != next.defaultVolumeBoostDb ||
        prev.autoNormalizeEnabled != next.autoNormalizeEnabled ||
        prev.defaultAutoNormalizeEnabled != next.defaultAutoNormalizeEnabled ||
        prev.drcEnabled != next.drcEnabled ||
        prev.defaultDrcEnabled != next.defaultDrcEnabled ||
        prev.bookLoudnessLufs != next.bookLoudnessLufs ||
        prev.eqPreset != next.eqPreset ||
        prev.eqBands != next.eqBands ||
        prev.defaultEqPreset != next.defaultEqPreset ||
        prev.defaultEqBands != next.defaultEqBands ||
        prev.sleepTimerKind != next.sleepTimerKind ||
        prev.sleepDurationSec != next.sleepDurationSec ||
        prev.rewindSec != next.rewindSec ||
        prev.forwardSec != next.forwardSec ||
        prev.longRewindSec != next.longRewindSec ||
        prev.longForwardSec != next.longForwardSec ||
        prev.useChapterTrack != next.useChapterTrack ||
        prev.isPlayingLocal != next.isPlayingLocal ||
        prev.bookmarkReturnOverallSec != next.bookmarkReturnOverallSec ||
        prev.bookmarkReturnTitle != next.bookmarkReturnTitle ||
        prev.playbackError != next.playbackError
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun NativeMiniPlayer(
    bookDetail: BookDetailDto?,
    fallbackTitle: String? = null,
    playerState: NativePlayerStateSnapshot,
    coverBitmap: Bitmap?,
    includeNavBarsPadding: Boolean = false,
    motionState: PlayerSheetMotionState? = null,
    onDragStart: (() -> Unit)? = null,
    onDragDelta: ((Float) -> Unit)? = null,
    onDragEnd: ((velocityPxPerSec: Float) -> Unit)? = null,
    onExpand: () -> Unit,
    onTogglePlay: () -> Unit,
    onSkip: (Double) -> Unit,
    onClose: () -> Unit,
) {
    val preparedTimeline = remember(bookDetail) {
        OfflineChapterTimeline.prepareBookTimeline(bookDetail)
    }
    val coverImageBitmap = remember(coverBitmap) { coverBitmap?.asImageBitmap() }
    val miniScrubber = remember(preparedTimeline, playerState) {
        OfflineChapterTimeline.computeScrubberState(
            prepared = preparedTimeline,
            playerState = playerState,
            useChapterTrack = playerState.useChapterTrack,
        )
    }
    val sleepLabel = OfflineChapterTimeline.formatSleepCountdown(
        playerState.sleepRemainingSec,
        playerState.sleepTimerKind,
    )

    val remainingSec = (miniScrubber.durationSec - miniScrubber.currentSec).coerceAtLeast(0.0)
    val subtitleText = miniScrubber.chapterHeading?.takeIf { it.isNotBlank() }
        ?: bookDetail?.author?.takeIf { it.isNotBlank() }
        ?: "Audiobook"

    val theme = LocalVisualTheme.current
    val glass = remember(theme) { resolveNativeChromeGlassTokens(theme, NativeChromeSurface.PLAYER) }
    val currentOnDragStart by androidx.compose.runtime.rememberUpdatedState(onDragStart)
    val currentOnDragDelta by androidx.compose.runtime.rememberUpdatedState(onDragDelta)
    val currentOnDragEnd by androidx.compose.runtime.rememberUpdatedState(onDragEnd)
    val dragModifier = if (onDragDelta != null && onDragEnd != null) {
        Modifier.pointerInput(Unit) {
            val velocityTracker = VelocityTracker()
            detectVerticalDragGestures(
                onDragStart = {
                    velocityTracker.resetTracking()
                    currentOnDragStart?.invoke()
                },
                onDragEnd = {
                    val velocityY = velocityTracker.calculateVelocity().y
                    currentOnDragEnd?.invoke(velocityY)
                },
                onDragCancel = {
                    currentOnDragEnd?.invoke(0f)
                },
                onVerticalDrag = { change, dragAmount ->
                    velocityTracker.addPosition(change.uptimeMillis, change.position)
                    currentOnDragDelta?.invoke(dragAmount)
                },
            )
        }
    } else {
        Modifier
    }
    Surface(
        color = glass.barSurfaceColor,
        modifier = Modifier
            .fillMaxWidth()
            .then(if (includeNavBarsPadding) Modifier.navigationBarsPadding() else Modifier)
            .onGloballyPositioned { coords ->
                motionState?.updateMiniBarBounds(coords.unclippedBoundsInWindow())
            }
            .graphicsLayer {
                val p = motionState?.progress ?: 0f
                val navH = motionState?.bottomNavHeightPx ?: 0f
                translationY = PlayerSheetVisuals.bottomNavTranslationY(p, navH)
                alpha = PlayerSheetVisuals.miniPlayerAlpha(p)
            }
            .then(dragModifier)
            .clickable(onClick = onExpand),
    ) {
        val sheenModifier = if (glass.isGlass && glass.sheenTopAlpha > 0f) {
            Modifier.background(
                Brush.verticalGradient(
                    0f to Color.White.copy(alpha = glass.sheenTopAlpha),
                    0.45f to Color.Transparent,
                )
            )
        } else {
            Modifier
        }
        Column(modifier = Modifier.fillMaxWidth().then(sheenModifier)) {
            // Edge-to-edge 2.5dp accent progress bar matching web PlayerBar (acts as the top edge)
            val progressFraction = normalizeMiniProgressFraction(miniScrubber.progressFraction)
            val trackColor = if (glass.isGlass) {
                theme.muted.copy(alpha = 0.22f)
            } else if (theme.border.alpha > 0f) {
                theme.border.copy(alpha = (theme.border.alpha * 0.9f).coerceAtLeast(0.25f))
            } else {
                theme.muted.copy(alpha = 0.25f)
            }
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(2.5.dp)
                    .background(trackColor),
            ) {
                if (progressFraction > 0f) {
                    Box(
                        modifier = Modifier
                            .fillMaxHeight()
                            .fillMaxWidth(progressFraction)
                            .background(theme.accent),
                    )
                }
            }
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    modifier = Modifier
                        .size(40.dp)
                        .onGloballyPositioned { coords ->
                            motionState?.updateMiniCoverBounds(coords.unclippedBoundsInWindow())
                        }
                        .graphicsLayer {
                            val p = motionState?.progress ?: 0f
                            val flying = motionState != null &&
                                motionState.hasValidCoverMorphGeometry &&
                                PlayerSheetVisuals.isFlyingCoverActive(p)
                            alpha = if (flying) 0f else 1f
                        }
                        .clip(RoundedCornerShape(8.dp))
                        .background(theme.surface)
                        .border(1.dp, theme.border, RoundedCornerShape(8.dp)),
                    contentAlignment = Alignment.Center,
                ) {
                    if (coverImageBitmap != null) {
                        Image(
                            bitmap = coverImageBitmap,
                            contentDescription = bookDetail?.title ?: fallbackTitle ?: "Cover",
                            contentScale = ContentScale.Crop,
                            modifier = Modifier.fillMaxSize(),
                        )
                    } else {
                        Icon(
                            painter = painterResource(R.drawable.ic_headphones),
                            contentDescription = null,
                            tint = theme.muted,
                            modifier = Modifier.size(18.dp),
                        )
                    }
                }
                Spacer(modifier = Modifier.width(10.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = bookDetail?.title ?: fallbackTitle ?: "Playing",
                        color = theme.text,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.SemiBold,
                        lineHeight = 17.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        text = subtitleText,
                        color = theme.muted,
                        fontSize = 12.sp,
                        lineHeight = 15.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Text(
                            text = formatMiniClock(miniScrubber.currentSec),
                            color = theme.muted,
                            fontSize = 11.sp,
                            fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace,
                            lineHeight = 14.sp,
                        )
                        Text(
                            text = "/",
                            color = theme.muted.copy(alpha = 0.6f),
                            fontSize = 11.sp,
                            fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace,
                            lineHeight = 14.sp,
                        )
                        Text(
                            text = "-${formatMiniClock(remainingSec)}",
                            color = theme.muted.copy(alpha = 0.85f),
                            fontSize = 11.sp,
                            fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace,
                            lineHeight = 14.sp,
                        )
                        if (sleepLabel != null) {
                            Text(
                                text = "• ☾ $sleepLabel",
                                color = theme.accentSecondary,
                                fontSize = 11.sp,
                                lineHeight = 14.sp,
                            )
                        }
                    }
                }
                Spacer(modifier = Modifier.width(8.dp))
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    val isSharp = theme.style.radius == "sharp"
                    val rewindInteractionSource = remember { MutableInteractionSource() }
                    val rewindPressed by rewindInteractionSource.collectIsPressedAsState()
                    val rewindCornerRadius by animateDpAsState(
                        targetValue = when {
                            isSharp -> if (rewindPressed) 4.dp else 6.dp
                            rewindPressed -> 10.dp
                            glass.isGlass -> if (glass.buttonCornerRadiusDp >= 100) 20.dp else glass.buttonCornerRadiusDp.dp
                            else -> 20.dp
                        },
                        animationSpec = spring(
                            dampingRatio = Spring.DampingRatioMediumBouncy,
                            stiffness = Spring.StiffnessMediumLow,
                        ),
                        label = "miniRewindCorner",
                    )
                    val rewindShape = RoundedCornerShape(rewindCornerRadius)
                    Row(
                        modifier = Modifier
                            .clip(rewindShape)
                            .then(
                                if (glass.isGlass) {
                                    Modifier
                                        .background(glass.buttonFillColor, rewindShape)
                                        .border(1.dp, glass.buttonBorderColor, rewindShape)
                                } else {
                                    Modifier
                                }
                            )
                            .combinedClickable(
                                interactionSource = rewindInteractionSource,
                                indication = LocalIndication.current,
                                onClick = { onSkip(-playerState.rewindSec.toDouble()) },
                                onLongClick = { onSkip(-playerState.longRewindSec.toDouble()) },
                            )
                            .padding(horizontal = 10.dp, vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(2.dp),
                    ) {
                        Icon(
                            painter = painterResource(R.drawable.ic_rewind),
                            contentDescription = "Rewind",
                            tint = theme.text,
                            modifier = Modifier.size(16.dp),
                        )
                        Text(
                            text = "${playerState.rewindSec}",
                            color = theme.text,
                            fontSize = 11.sp,
                            fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace,
                            fontWeight = FontWeight.Medium,
                        )
                    }
                    val playInteractionSource = remember { MutableInteractionSource() }
                    val playPressed by playInteractionSource.collectIsPressedAsState()
                    val playCornerRadius by animateDpAsState(
                        targetValue = when {
                            isSharp -> if (playPressed) 4.dp else 6.dp
                            playPressed -> 10.dp
                            playerState.isPlaying -> 13.dp
                            else -> 20.dp
                        },
                        animationSpec = spring(
                            dampingRatio = Spring.DampingRatioMediumBouncy,
                            stiffness = Spring.StiffnessMediumLow,
                        ),
                        label = "miniPlayCorner",
                    )
                    val playShape = RoundedCornerShape(playCornerRadius)
                    Box(
                        modifier = Modifier
                            .size(40.dp)
                            .clip(playShape)
                            .background(theme.accent)
                            .then(
                                if (glass.playButtonSheenAlpha > 0f) {
                                    Modifier.background(
                                        Brush.verticalGradient(
                                            0f to Color.White.copy(alpha = glass.playButtonSheenAlpha),
                                            0.6f to Color.Transparent,
                                        )
                                    )
                                } else {
                                    Modifier
                                }
                            )
                            .clickable(
                                interactionSource = playInteractionSource,
                                indication = LocalIndication.current,
                                onClick = onTogglePlay,
                            ),
                        contentAlignment = Alignment.Center,
                    ) {
                        if (playerState.isBuffering) {
                            CircularProgressIndicator(
                                color = theme.onAccent,
                                strokeWidth = 2.5.dp,
                                modifier = Modifier.size(18.dp),
                            )
                        } else {
                            Icon(
                                painter = painterResource(if (playerState.isPlaying) R.drawable.ic_pause else R.drawable.ic_play),
                                contentDescription = if (playerState.isPlaying) "Pause" else "Play",
                                tint = theme.onAccent,
                                modifier = Modifier.size(18.dp),
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun NativeBottomNavBar(
    navState: NativeNavStateDto,
    moreOpen: Boolean,
    stackedBelowMiniPlayer: Boolean = false,
    motionState: PlayerSheetMotionState? = null,
    onSelectItem: (NativeNavItemDto) -> Unit,
    onToggleMore: () -> Unit,
) {
    val theme = LocalVisualTheme.current
    val glass = remember(theme) { resolveNativeChromeGlassTokens(theme, NativeChromeSurface.NAVIGATION) }
    val moreActive = moreOpen || navState.overflow.any { it.isActive }
    Surface(
        color = glass.barSurfaceColor,
        modifier = Modifier
            .fillMaxWidth()
            .onGloballyPositioned { coords ->
                motionState?.updateBottomNavHeight(coords.size.height.toFloat())
            }
            .graphicsLayer {
                val p = motionState?.progress ?: 0f
                translationY = PlayerSheetVisuals.bottomNavTranslationY(p, size.height)
                alpha = PlayerSheetVisuals.bottomNavAlpha(p)
            },
    ) {
        val sheenModifier = if (!stackedBelowMiniPlayer && glass.isGlass && glass.sheenTopAlpha > 0f) {
            Modifier.background(
                Brush.verticalGradient(
                    0f to Color.White.copy(alpha = glass.sheenTopAlpha),
                    0.45f to Color.Transparent,
                )
            )
        } else {
            Modifier
        }
        Column(modifier = Modifier.then(sheenModifier).navigationBarsPadding()) {
            if (!stackedBelowMiniPlayer && glass.topBorderColor.alpha > 0f) {
                HorizontalDivider(color = glass.topBorderColor, thickness = 1.dp)
            }
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(56.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                navState.primary.forEach { item ->
                    val isActive = item.isActive && !moreOpen
                    NativeBottomNavItem(
                        label = item.label,
                        iconRes = navIconRes(item.key),
                        isActive = isActive,
                        theme = theme,
                        modifier = Modifier.weight(1f),
                        onClick = { onSelectItem(item) },
                        badge = if (!item.badge.isNullOrBlank()) {
                            {
                                Box(
                                    modifier = Modifier
                                        .offset(x = 10.dp, y = (-4).dp)
                                        .clip(RoundedCornerShape(999.dp))
                                        .background(if (isActive) theme.accent else theme.surfaceElevated)
                                        .border(1.dp, theme.bg, RoundedCornerShape(999.dp))
                                        .padding(horizontal = 4.dp, vertical = 0.dp)
                                ) {
                                    Text(
                                        text = item.badge,
                                        fontSize = 9.sp,
                                        fontWeight = FontWeight.Bold,
                                        color = if (isActive) theme.onAccent else theme.textSecondary,
                                        lineHeight = 12.sp,
                                    )
                                }
                            }
                        } else {
                            null
                        },
                    )
                }

                // More tab
                NativeBottomNavItem(
                    label = "More",
                    iconRes = R.drawable.ic_lucide_more,
                    isActive = moreActive,
                    theme = theme,
                    modifier = Modifier.weight(1f),
                    onClick = onToggleMore,
                    badge = if (navState.hasMoreBadge) {
                        {
                            Box(
                                modifier = Modifier
                                    .size(7.dp)
                                    .clip(CircleShape)
                                    .background(theme.accentSecondary)
                            )
                        }
                    } else {
                        null
                    },
                )
            }
        }
    }
}

@Composable
private fun NativeBottomNavItem(
    label: String,
    iconRes: Int,
    isActive: Boolean,
    theme: AppVisualTheme,
    modifier: Modifier = Modifier,
    badge: (@Composable () -> Unit)? = null,
    onClick: () -> Unit,
) {
    val interactionSource = remember { MutableInteractionSource() }
    val isPressed by interactionSource.collectIsPressedAsState()
    val pressScale by animateFloatAsState(
        targetValue = if (isPressed) 0.94f else 1f,
        animationSpec = tween(durationMillis = 90),
        label = "bottomNavItemPressScale",
    )
    Box(
        modifier = modifier
            .fillMaxSize()
            .clickable(
                interactionSource = interactionSource,
                indication = null,
                role = Role.Tab,
                onClick = onClick,
            ),
        contentAlignment = Alignment.Center,
    ) {
        if (isActive) {
            Box(
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .width(28.dp)
                    .height(2.dp)
                    .clip(RoundedCornerShape(1.dp))
                    .background(theme.accent)
            )
        }
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
            modifier = Modifier.graphicsLayer {
                scaleX = pressScale
                scaleY = pressScale
            },
        ) {
            Box(contentAlignment = Alignment.TopEnd) {
                Icon(
                    painter = painterResource(iconRes),
                    contentDescription = label,
                    tint = if (isActive) theme.accent else theme.muted,
                    modifier = Modifier.size(20.dp),
                )
                badge?.invoke()
            }
            Text(
                text = label,
                fontSize = 10.sp,
                fontWeight = if (isActive) FontWeight.SemiBold else FontWeight.Medium,
                color = if (isActive) theme.accent else theme.muted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
fun NativeMoreSheet(
    items: List<NativeNavItemDto>,
    onSelectItem: (NativeNavItemDto) -> Unit,
    onDismiss: () -> Unit,
) {
    val theme = LocalVisualTheme.current
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black.copy(alpha = 0.67f))
            .clickable(onClick = onDismiss),
        contentAlignment = Alignment.BottomCenter,
    ) {
        Surface(
            color = theme.surface,
            shape = RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp),
            modifier = Modifier
                .fillMaxWidth()
                .statusBarsPadding()
                .clickable(enabled = false, onClick = {}),
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .navigationBarsPadding()
                    .padding(horizontal = 16.dp, vertical = 14.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = "More",
                        color = theme.text,
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                    )
                    IconButton(onClick = onDismiss) {
                        Icon(
                            painter = painterResource(R.drawable.ic_lucide_x),
                            contentDescription = "Close",
                            tint = theme.muted,
                            modifier = Modifier.size(18.dp),
                        )
                    }
                }
                Spacer(modifier = Modifier.height(8.dp))
                LazyVerticalGrid(
                    columns = GridCells.Fixed(3),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                    contentPadding = PaddingValues(bottom = 8.dp),
                ) {
                    items(items, key = { it.key }) { item ->
                        Surface(
                            color = if (item.isActive) theme.accent.copy(alpha = 0.16f) else theme.surfaceElevated,
                            shape = RoundedCornerShape(14.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { onSelectItem(item) },
                        ) {
                            Column(
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 12.dp),
                                horizontalAlignment = Alignment.CenterHorizontally,
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                                ) {
                                    Icon(
                                        painter = painterResource(navIconRes(item.key)),
                                        contentDescription = item.label,
                                        tint = if (item.isActive) theme.accent else theme.text,
                                        modifier = Modifier.size(20.dp),
                                    )
                                    if (!item.badge.isNullOrBlank()) {
                                        Box(
                                            modifier = Modifier
                                                .clip(RoundedCornerShape(999.dp))
                                                .background(theme.accentSecondary.copy(alpha = 0.20f))
                                                .padding(horizontal = 5.dp, vertical = 1.dp)
                                        ) {
                                            Text(
                                                text = item.badge,
                                                fontSize = 10.sp,
                                                fontWeight = FontWeight.Bold,
                                                color = theme.accentSecondary,
                                            )
                                        }
                                    }
                                }
                                Spacer(modifier = Modifier.height(4.dp))
                                Text(
                                    text = item.label,
                                    style = MaterialTheme.typography.labelMedium,
                                    fontWeight = if (item.isActive) FontWeight.SemiBold else FontWeight.Medium,
                                    color = if (item.isActive) theme.accent else theme.textSecondary,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

private fun navIconRes(key: String): Int = when (key) {
    "home" -> R.drawable.ic_lucide_home
    "library" -> R.drawable.ic_lucide_book_headphones
    "authors" -> R.drawable.ic_lucide_user
    "narrators" -> R.drawable.ic_lucide_mic
    "stats" -> R.drawable.ic_lucide_stats
    "collections" -> R.drawable.ic_lucide_folders
    "downloads" -> R.drawable.ic_lucide_download
    "inbox" -> R.drawable.ic_lucide_inbox
    "issues" -> R.drawable.ic_lucide_alert
    "history" -> R.drawable.ic_lucide_activity
    "recycle-bin" -> R.drawable.ic_lucide_trash
    else -> R.drawable.ic_lucide_more
}

private fun formatMiniClock(seconds: Double): String {
    val total = seconds.coerceAtLeast(0.0).toLong()
    val h = total / 3600
    val m = (total % 3600) / 60
    val s = total % 60
    return if (h > 0) String.format(java.util.Locale.US, "%d:%02d:%02d", h, m, s) else String.format(java.util.Locale.US, "%d:%02d", m, s)
}

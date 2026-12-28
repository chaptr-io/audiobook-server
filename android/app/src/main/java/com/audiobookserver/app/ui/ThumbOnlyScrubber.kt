package com.audiobookserver.app.ui

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlin.math.sin

object ThumbOnlyScrubberMath {
    const val UNDO_SEEK_MIN_DELTA_SEC = 15.0
    const val SKIP_FEEDBACK_DURATION_MS = 1400L

    fun accumulateSkipDelta(previousDeltaSec: Double?, nextDeltaSec: Double): Double? {
        val validPrev = previousDeltaSec?.takeIf { it.isFinite() && it != 0.0 }
        if (!nextDeltaSec.isFinite() || nextDeltaSec == 0.0) {
            return validPrev
        }
        val sum = ((validPrev ?: 0.0) + nextDeltaSec).roundToInt()
        return if (sum == 0) null else sum.toDouble()
    }

    fun formatSkipPillLabel(deltaSec: Double?): String? {
        if (deltaSec == null || !deltaSec.isFinite()) return null
        val rounded = deltaSec.roundToInt()
        if (rounded == 0) return null
        val sign = if (rounded > 0) "+" else "-"
        val absSec = abs(rounded)
        if (absSec < 60) {
            return "$sign$absSec"
        }
        val mins = absSec / 60
        val secs = absSec % 60
        return if (secs == 0) "$sign${mins}m" else "$sign${mins}m${secs}s"
    }

    fun clampValue(value: Float, max: Float, step: Float = 0.5f): Float {
        if (!max.isFinite() || max <= 0f || !value.isFinite()) return 0f
        val clamped = value.coerceIn(0f, max)
        if (!step.isFinite() || step <= 0f) return clamped
        val snapped = (clamped / step).roundToInt() * step
        return snapped.coerceIn(0f, max)
    }

    fun isWithinThumbHitTarget(
        touchX: Float,
        thumbCenterX: Float,
        hitRadiusPx: Float,
    ): Boolean {
        return abs(touchX - thumbCenterX) <= hitRadiusPx
    }

    fun computeValueFromX(
        x: Float,
        widthPx: Float,
        max: Float,
        step: Float = 0.5f,
    ): Float {
        if (!widthPx.isFinite() || widthPx <= 0f) return 0f
        val ratio = (x / widthPx).coerceIn(0f, 1f)
        return clampValue(ratio * max, max, step)
    }

    fun isVerticalDragCancelled(
        pointerY: Float,
        trackCenterY: Float,
        cancelDistancePx: Float,
    ): Boolean {
        return abs(pointerY - trackCenterY) > cancelDistancePx
    }

    fun shouldOfferUndoSeek(
        previousOverallSec: Double,
        targetOverallSec: Double,
        minDeltaSec: Double = UNDO_SEEK_MIN_DELTA_SEC,
    ): Boolean {
        if (!previousOverallSec.isFinite() || !targetOverallSec.isFinite()) return false
        return abs(targetOverallSec - previousOverallSec) > minDeltaSec
    }

    fun shouldShowWavyTrack(
        isPlaying: Boolean,
        locked: Boolean,
        fraction: Float,
    ): Boolean {
        return isPlaying && !locked && fraction.isFinite() && fraction > 0f
    }
}

@Composable
fun ThumbOnlyScrubber(
    value: Float,
    max: Float,
    locked: Boolean,
    accentColor: Color,
    trackColor: Color,
    thumbRingColor: Color,
    onPreviewChange: (Float?) -> Unit,
    onCommit: (Float) -> Unit,
    modifier: Modifier = Modifier,
    isPlaying: Boolean = false,
    skipBadgeLabel: String? = null,
    onAccentColor: Color = Color.Unspecified,
    chapterTickFractions: List<Float> = emptyList(),
) {
    val safeMax = if (max.isFinite() && max > 0f) max else 1f
    val clampedLive = value.coerceIn(0f, safeMax)

    val currentLive by rememberUpdatedState(clampedLive)
    val currentMax by rememberUpdatedState(safeMax)
    val currentLocked by rememberUpdatedState(locked)
    val currentOnPreview by rememberUpdatedState(onPreviewChange)
    val currentOnCommit by rememberUpdatedState(onCommit)

    var widthPx by remember { mutableFloatStateOf(0f) }
    var heightPx by remember { mutableFloatStateOf(0f) }
    var isDragging by remember { mutableStateOf(false) }
    var isCancelled by remember { mutableStateOf(false) }
    var draftValue by remember { mutableFloatStateOf(clampedLive) }
    var pillWidthPx by remember { mutableFloatStateOf(0f) }
    var lastSkipBadgeLabel by remember { mutableStateOf<String?>(null) }
    if (!skipBadgeLabel.isNullOrBlank()) {
        lastSkipBadgeLabel = skipBadgeLabel
    }
    val showSkipBadge = !skipBadgeLabel.isNullOrBlank() && !isDragging
    val renderedSkipBadgeLabel = skipBadgeLabel?.takeIf { it.isNotBlank() } ?: lastSkipBadgeLabel
    val skipBadgeProgress by animateFloatAsState(
        targetValue = if (showSkipBadge) 1f else 0f,
        animationSpec = tween(durationMillis = 150),
        label = "scrubberSkipBadgeProgress",
    )

    val density = LocalDensity.current
    val hitRadiusPx = with(density) { 24.dp.toPx() }
    val cancelDistancePx = with(density) { 72.dp.toPx() }
    val trackHeightPx = with(density) { 5.dp.toPx() }
    val waveStrokeWidthPx = with(density) { 3.dp.toPx() }
    val waveMaxAmplitudePx = with(density) { 2.2.dp.toPx() }
    val waveLengthPx = with(density) { 24.dp.toPx() }
    val waveStepPx = with(density) { 3.dp.toPx() }
    val handleGapPx = with(density) { 5.dp.toPx() }
    val handleWidthNormalPx = with(density) { 4.dp.toPx() }
    val handleWidthDraggingPx = with(density) { 5.dp.toPx() }
    val handleWidthLockedPx = with(density) { 3.5.dp.toPx() }
    val handleHeightNormalPx = with(density) { 18.dp.toPx() }
    val handleHeightDraggingPx = with(density) { 22.dp.toPx() }
    val handleHeightLockedPx = with(density) { 12.dp.toPx() }

    val displayValue = if (isDragging && !isCancelled) draftValue else clampedLive
    val fraction = (displayValue / safeMax).coerceIn(0f, 1f)
    val showWave = ThumbOnlyScrubberMath.shouldShowWavyTrack(isPlaying, locked, fraction)

    val waveAmpFactorState = animateFloatAsState(
        targetValue = if (showWave) 1f else 0f,
        animationSpec = spring(
            dampingRatio = Spring.DampingRatioNoBouncy,
            stiffness = Spring.StiffnessMediumLow,
        ),
        label = "scrubberWaveAmp",
    )
    val wavePhaseState: State<Float>? = if (showWave) {
        val infiniteTransition = rememberInfiniteTransition(label = "scrubberWavePhase")
        infiniteTransition.animateFloat(
            initialValue = 0f,
            targetValue = 1f,
            animationSpec = infiniteRepeatable(
                animation = tween(durationMillis = 1150, easing = LinearEasing),
                repeatMode = RepeatMode.Restart,
            ),
            label = "scrubberWavePhaseValue",
        )
    } else {
        null
    }
    val wavePath = remember { Path() }

    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(36.dp)
            .semantics {
                contentDescription = if (locked) "Playback scrubber (locked)" else "Playback scrubber"
                stateDescription = com.audiobookserver.app.media.formatOfflineClock(displayValue.toDouble())
                progressBarRangeInfo = ProgressBarRangeInfo(
                    current = displayValue.coerceIn(0f, safeMax),
                    range = 0f..safeMax,
                )
                if (!locked) {
                    setProgress { target ->
                        val clamped = target.coerceIn(0f, safeMax)
                        currentOnCommit(clamped)
                        true
                    }
                }
            }
            .onSizeChanged { size ->
                widthPx = size.width.toFloat()
                heightPx = size.height.toFloat()
            }
            .pointerInput(Unit) {
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = false)
                    if (currentLocked || widthPx <= 0f) return@awaitEachGesture

                    val liveFraction = (currentLive / currentMax).coerceIn(0f, 1f)
                    val thumbCenterX = liveFraction * widthPx
                    if (!ThumbOnlyScrubberMath.isWithinThumbHitTarget(down.position.x, thumbCenterX, hitRadiusPx)) {
                        // Stray tap on the track — ignore completely
                        return@awaitEachGesture
                    }

                    down.consume()
                    val trackCenterY = heightPx / 2f
                    var activeDraft = currentLive
                    var cancelled = false
                    isDragging = true
                    isCancelled = false
                    draftValue = activeDraft
                    currentOnPreview(activeDraft)

                    while (true) {
                        val event = awaitPointerEvent()
                        val change = event.changes.firstOrNull { it.id == down.id } ?: break
                        if (!change.pressed) {
                            change.consume()
                            isDragging = false
                            isCancelled = false
                            currentOnPreview(null)
                            if (!cancelled) {
                                currentOnCommit(activeDraft)
                            }
                            break
                        }

                        if (change.positionChange() != Offset.Zero) {
                            change.consume()
                            if (ThumbOnlyScrubberMath.isVerticalDragCancelled(
                                    change.position.y,
                                    trackCenterY,
                                    cancelDistancePx,
                                )
                            ) {
                                if (!cancelled) {
                                    cancelled = true
                                    isCancelled = true
                                    currentOnPreview(null)
                                }
                            } else {
                                cancelled = false
                                isCancelled = false
                                activeDraft = ThumbOnlyScrubberMath.computeValueFromX(
                                    change.position.x,
                                    widthPx,
                                    currentMax,
                                )
                                draftValue = activeDraft
                                currentOnPreview(activeDraft)
                            }
                        }
                    }
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        Canvas(modifier = Modifier.fillMaxWidth().height(36.dp)) {
            val centerY = size.height / 2f
            val corner = CornerRadius(trackHeightPx / 2f, trackHeightPx / 2f)

            val handleWidth = when {
                locked -> handleWidthLockedPx
                isDragging && !isCancelled -> handleWidthDraggingPx
                else -> handleWidthNormalPx
            }
            val handleHeight = when {
                locked -> handleHeightLockedPx
                isDragging && !isCancelled -> handleHeightDraggingPx
                else -> handleHeightNormalPx
            }
            val halfHandleW = handleWidth / 2f
            val fillWidth = (size.width * fraction).coerceIn(0f, size.width)
            val thumbX = fillWidth.coerceIn(halfHandleW, (size.width - halfHandleW).coerceAtLeast(halfHandleW))
            val activeEndX = (thumbX - handleGapPx).coerceAtLeast(0f)
            val inactiveStartX = (thumbX + handleGapPx).coerceAtMost(size.width)

            // Inactive right track (with M3E gap after vertical handle)
            if (inactiveStartX < size.width) {
                drawRoundRect(
                    color = trackColor,
                    topLeft = Offset(inactiveStartX, centerY - trackHeightPx / 2f),
                    size = Size(size.width - inactiveStartX, trackHeightPx),
                    cornerRadius = corner,
                )
            }

            // Active left track (wavy sine-wave path when playing & unlocked, flat pill when paused/locked)
            if (activeEndX > 0f) {
                val waveAmpFactor = waveAmpFactorState.value
                val wavePhase = wavePhaseState?.value ?: 0f
                val activeColor = if (locked) accentColor.copy(alpha = 0.5f) else accentColor
                if (waveAmpFactor > 0.04f && activeEndX > waveStrokeWidthPx) {
                    val amp = waveMaxAmplitudePx * waveAmpFactor
                    val twoPi = (2.0 * PI).toFloat()
                    wavePath.reset()
                    var x = 0f
                    var first = true
                    while (x <= activeEndX) {
                        val y = centerY + sin(((x / waveLengthPx) - wavePhase) * twoPi) * amp
                        if (first) {
                            wavePath.moveTo(x, y)
                            first = false
                        } else {
                            wavePath.lineTo(x, y)
                        }
                        if (x == activeEndX) break
                        x = (x + waveStepPx).coerceAtMost(activeEndX)
                    }
                    drawPath(
                        path = wavePath,
                        color = activeColor,
                        style = Stroke(width = waveStrokeWidthPx, cap = StrokeCap.Round),
                    )
                } else {
                    drawRoundRect(
                        color = activeColor,
                        topLeft = Offset(0f, centerY - trackHeightPx / 2f),
                        size = Size(activeEndX, trackHeightPx),
                        cornerRadius = corner,
                    )
                }
            }

            // Chapter boundary ticks in book mode (skip right around vertical handle gap)
            if (chapterTickFractions.isNotEmpty() && size.width > 0f) {
                val tickWidthPx = 1.5.dp.toPx()
                val tickTop = centerY - trackHeightPx / 2f
                for (tickFrac in chapterTickFractions) {
                    val tickX = (size.width * tickFrac.coerceIn(0f, 1f)) - tickWidthPx / 2f
                    if (abs(tickX - thumbX) <= handleGapPx) continue
                    val isBeforeThumb = tickX <= activeEndX
                    drawRect(
                        color = if (isBeforeThumb) thumbRingColor.copy(alpha = 0.55f) else thumbRingColor.copy(alpha = 0.35f),
                        topLeft = Offset(tickX, tickTop),
                        size = Size(tickWidthPx, trackHeightPx),
                    )
                }
            }

            // M3E Vertical-bar handle (fades out while YouTube-style skip pill is visible)
            val handleAlpha = (1f - skipBadgeProgress).coerceIn(0f, 1f)
            if (handleAlpha > 0.01f) {
                val baseAlpha = if (locked) 0.6f else 1f
                drawRoundRect(
                    color = accentColor.copy(alpha = baseAlpha * handleAlpha),
                    topLeft = Offset(thumbX - halfHandleW, centerY - handleHeight / 2f),
                    size = Size(handleWidth, handleHeight),
                    cornerRadius = CornerRadius(halfHandleW, halfHandleW),
                )
            }
        }

        // YouTube-style skip delta pill anchored to the thumb and clamped within track bounds
        if (skipBadgeProgress > 0.01f && renderedSkipBadgeLabel != null) {
            val pillShape = RoundedCornerShape(999.dp)
            val resolvedOnAccent = if (onAccentColor != Color.Unspecified) onAccentColor else thumbRingColor
            Box(
                modifier = Modifier
                    .align(Alignment.CenterStart)
                    .onSizeChanged { pillSize ->
                        pillWidthPx = pillSize.width.toFloat()
                    }
                    .graphicsLayer {
                        val thumbCenterX = (widthPx * fraction).coerceIn(0f, widthPx)
                        val maxLeft = (widthPx - pillWidthPx).coerceAtLeast(0f)
                        translationX = (thumbCenterX - pillWidthPx / 2f).coerceIn(0f, maxLeft)
                        alpha = skipBadgeProgress
                        val s = 0.78f + (0.22f * skipBadgeProgress)
                        scaleX = s
                        scaleY = s
                    }
                    .shadow(elevation = 4.dp, shape = pillShape, clip = false)
                    .clip(pillShape)
                    .background(accentColor)
                    .defaultMinSize(minWidth = 44.dp, minHeight = 22.dp)
                    .padding(horizontal = 8.dp, vertical = 3.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = renderedSkipBadgeLabel,
                    color = resolvedOnAccent,
                    fontFamily = FontFamily.Monospace,
                    fontSize = 11.sp,
                    lineHeight = 12.sp,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    softWrap = false,
                )
            }
        }
    }
}

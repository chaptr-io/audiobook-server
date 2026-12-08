package com.audiobookserver.app.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import kotlin.math.abs
import kotlin.math.roundToInt

object ThumbOnlyScrubberMath {
    const val UNDO_SEEK_MIN_DELTA_SEC = 15.0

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

    val density = LocalDensity.current
    val hitRadiusPx = with(density) { 24.dp.toPx() }
    val cancelDistancePx = with(density) { 72.dp.toPx() }
    val trackHeightPx = with(density) { 6.dp.toPx() }
    val thumbRadiusNormalPx = with(density) { 7.dp.toPx() }
    val thumbRadiusDraggingPx = with(density) { 8.75.dp.toPx() }
    val thumbRadiusLockedPx = with(density) { 5.dp.toPx() }
    val thumbRingWidthPx = with(density) { 2.dp.toPx() }

    val displayValue = if (isDragging && !isCancelled) draftValue else clampedLive
    val fraction = (displayValue / safeMax).coerceIn(0f, 1f)

    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(36.dp)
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

            // Inactive track
            drawRoundRect(
                color = trackColor,
                topLeft = Offset(0f, centerY - trackHeightPx / 2f),
                size = Size(size.width, trackHeightPx),
                cornerRadius = corner,
            )

            // Active fill
            val fillWidth = (size.width * fraction).coerceIn(0f, size.width)
            if (fillWidth > 0f) {
                drawRoundRect(
                    color = if (locked) accentColor.copy(alpha = 0.5f) else accentColor,
                    topLeft = Offset(0f, centerY - trackHeightPx / 2f),
                    size = Size(fillWidth, trackHeightPx),
                    cornerRadius = corner,
                )
            }

            // Chapter boundary ticks in book mode
            if (chapterTickFractions.isNotEmpty() && size.width > 0f) {
                val tickWidthPx = 1.5.dp.toPx()
                val tickTop = centerY - trackHeightPx / 2f
                for (tickFrac in chapterTickFractions) {
                    val tickX = (size.width * tickFrac.coerceIn(0f, 1f)) - tickWidthPx / 2f
                    val isBeforeThumb = tickX <= fillWidth
                    drawRect(
                        color = if (isBeforeThumb) thumbRingColor.copy(alpha = 0.55f) else thumbRingColor.copy(alpha = 0.35f),
                        topLeft = Offset(tickX, tickTop),
                        size = Size(tickWidthPx, trackHeightPx),
                    )
                }
            }

            // Thumb
            val thumbRadius = when {
                locked -> thumbRadiusLockedPx
                isDragging && !isCancelled -> thumbRadiusDraggingPx
                else -> thumbRadiusNormalPx
            }
            val thumbX = fillWidth.coerceIn(thumbRadius, (size.width - thumbRadius).coerceAtLeast(thumbRadius))

            drawCircle(
                color = thumbRingColor,
                radius = thumbRadius + thumbRingWidthPx,
                center = Offset(thumbX, centerY),
            )
            drawCircle(
                color = if (locked) accentColor.copy(alpha = 0.6f) else accentColor,
                radius = thumbRadius,
                center = Offset(thumbX, centerY),
            )
        }
    }
}

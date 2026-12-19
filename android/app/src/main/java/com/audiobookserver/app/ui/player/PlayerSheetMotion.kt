package com.audiobookserver.app.ui.player

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.positionInWindow
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

internal const val PLAYER_SHEET_FLING_VELOCITY_PX = 600f
internal const val PLAYER_SHEET_EXPAND_THRESHOLD = 0.25f
internal const val PLAYER_SHEET_COLLAPSE_THRESHOLD = 0.75f
internal const val PLAYER_SHEET_VISIBILITY_EPSILON = 0.0005f
internal const val PLAYER_SHEET_SPRING_THRESHOLD = 0.0005f

/**
 * Returns the unclipped bounding rect in window coordinates using `positionInWindow()` + `size`,
 * avoiding viewport clipping distortion when a bar is translated partially off-screen.
 */
internal fun LayoutCoordinates.unclippedBoundsInWindow(): Rect {
    val pos = positionInWindow()
    return Rect(
        left = pos.x,
        top = pos.y,
        right = pos.x + size.width.toFloat(),
        bottom = pos.y + size.height.toFloat(),
    )
}

/**
 * Decides whether a vertical drag/fling on the player sheet should settle to expanded (`true`)
 * or collapsed (`false`).
 *
 * @param progress Current normalized expansion progress in `0f..1f` (`0f` = mini player, `1f` = full sheet).
 * @param velocityPxPerSec Vertical release velocity in px/s (positive = downward, negative = upward).
 * @param startedExpanded Whether the gesture began from the expanded state.
 */
internal fun resolvePlayerSheetSettleTarget(
    progress: Float,
    velocityPxPerSec: Float,
    startedExpanded: Boolean,
): Boolean {
    val clamped = progress.coerceIn(0f, 1f)
    if (velocityPxPerSec <= -PLAYER_SHEET_FLING_VELOCITY_PX) return true
    if (velocityPxPerSec >= PLAYER_SHEET_FLING_VELOCITY_PX) return false
    return if (startedExpanded) {
        clamped >= PLAYER_SHEET_COLLAPSE_THRESHOLD
    } else {
        clamped >= PLAYER_SHEET_EXPAND_THRESHOLD
    }
}

/**
 * Pure visual interpolation helpers for the YouTube Music-style morph transition.
 * Designed to be called inside GPU `graphicsLayer` / `drawBehind` blocks for 0 recompositions/frame.
 */
internal object PlayerSheetVisuals {
    fun smoothstep(edge0: Float, edge1: Float, x: Float): Float {
        if (edge1 <= edge0) return if (x >= edge1) 1f else 0f
        val t = ((x - edge0) / (edge1 - edge0)).coerceIn(0f, 1f)
        return t * t * (3f - 2f * t)
    }

    fun lerp(a: Float, b: Float, t: Float): Float = a + (b - a) * t

    fun sheetTranslationY(progress: Float, travelPx: Float): Float {
        val clamped = progress.coerceIn(0f, 1f)
        return (1f - clamped) * travelPx.coerceAtLeast(0f)
    }

    fun sheetAlpha(progress: Float): Float {
        return if (progress.coerceIn(0f, 1f) <= PLAYER_SHEET_VISIBILITY_EPSILON) 0f else 1f
    }

    /**
     * Porter-Duff `SRC_OVER` compensated background alpha for the morphing sheet.
     * Ensures the combined opacity of the sheet over `NativeMiniPlayer` stays monotonically
     * at `glassAlpha -> 1f` during the `0.0..0.10` crossfade instead of dipping and flashing
     * the underlying page brighter before settling.
     */
    fun sheetBackgroundAlpha(progress: Float, glassAlpha: Float = 0.80f): Float {
        val clamped = progress.coerceIn(0f, 1f)
        val safeGlass = glassAlpha.coerceIn(0f, 1f)
        val targetAlpha = lerp(safeGlass, 1f, smoothstep(0.0f, 0.55f, clamped))
        val miniBgAlpha = miniPlayerAlpha(clamped) * safeGlass
        if (miniBgAlpha >= 1f) return 0f
        return ((targetAlpha - miniBgAlpha) / (1f - miniBgAlpha)).coerceIn(0f, 1f)
    }

    fun fullContentAlpha(progress: Float): Float {
        return smoothstep(0.25f, 0.75f, progress.coerceIn(0f, 1f))
    }

    fun scrimAlpha(progress: Float): Float {
        val clamped = progress.coerceIn(0f, 1f)
        return (clamped * 0.55f).coerceIn(0f, 0.55f)
    }

    fun topCornerRadiusDp(progress: Float): Float {
        val clamped = progress.coerceIn(0f, 1f)
        val cornerFactor = 1f - smoothstep(0.84f, 1.0f, clamped)
        return 18f * cornerFactor
    }

    fun miniPlayerAlpha(progress: Float): Float {
        return 1f - smoothstep(0.0f, 0.10f, progress.coerceIn(0f, 1f))
    }

    fun bottomNavTranslationY(progress: Float, navHeightPx: Float): Float {
        val clamped = progress.coerceIn(0f, 1f)
        return navHeightPx.coerceAtLeast(0f) * clamped
    }

    fun bottomNavAlpha(progress: Float): Float = 1f

    /**
     * Bottom clip Y for the player sheet & scrim so the rising/descending bottom nav bar
     * is never covered during expand or minimize (exact 1:1 edge alignment).
     */
    fun sheetBottomClipY(progress: Float, overlayHeightPx: Float, bottomNavHeightPx: Float): Float {
        val clamped = progress.coerceIn(0f, 1f)
        val visibleNavH = bottomNavHeightPx.coerceAtLeast(0f) * (1f - clamped)
        return (overlayHeightPx - visibleNavH).coerceIn(0f, overlayHeightPx.coerceAtLeast(0f))
    }

    fun isFlyingCoverActive(progress: Float): Boolean {
        return progress > PLAYER_SHEET_VISIBILITY_EPSILON && progress < (1f - PLAYER_SHEET_VISIBILITY_EPSILON)
    }

    /**
     * Computes the unscaled corner radius (in px) to apply inside the flying cover's
     * `graphicsLayer` so that after `scaleX`/`scaleY` are applied, the visible on-screen
     * corner radius smoothly interpolates from [miniCornerRadiusPx] (`p = 0`) to
     * [fullCornerRadiusPx] (`p = 1`) instead of shrinking to near-square at mini-player scale.
     */
    fun flyingCoverUnscaledCornerRadiusPx(
        progress: Float,
        miniCornerRadiusPx: Float,
        fullCornerRadiusPx: Float,
        scale: Float,
    ): Float {
        val clamped = progress.coerceIn(0f, 1f)
        val desiredPx = lerp(
            miniCornerRadiusPx.coerceAtLeast(0f),
            fullCornerRadiusPx.coerceAtLeast(0f),
            clamped,
        )
        return desiredPx / scale.coerceAtLeast(0.01f)
    }
}

@Stable
class PlayerSheetMotionState(
    initialExpanded: Boolean = false,
) {
    val progressAnimatable = Animatable(
        initialValue = if (initialExpanded) 1f else 0f,
        visibilityThreshold = PLAYER_SHEET_SPRING_THRESHOLD,
    )

    var targetExpanded by mutableStateOf(initialExpanded)
        private set

    var isDragging by mutableStateOf(false)
        private set

    var travelDistancePx by mutableFloatStateOf(1600f)
        private set

    // Layout geometry stored in plain fields (no per-frame recomposition when read in graphicsLayer).
    var overlayBoundsInWindow: Rect = Rect.Zero
        private set

    var miniBarBoundsInWindow: Rect = Rect.Zero
        private set

    var miniCoverBoundsInWindow: Rect = Rect.Zero
        private set

    var bottomNavHeightPx: Float = 0f
        private set

    var miniBarHeightPx: Float = 0f
        private set

    var fullCoverBoundsInOverlay: Rect by mutableStateOf(Rect.Zero)
        private set

    internal var animationRequestId by mutableIntStateOf(0)
        private set

    internal var snapRequestId by mutableIntStateOf(0)
        private set

    internal var pendingVelocityPxPerSec by mutableFloatStateOf(0f)
        private set

    /**
     * Read ONLY inside `graphicsLayer`, `drawBehind`, or gesture/coroutine callbacks —
     * never directly in composition!
     */
    val progress: Float
        get() = progressAnimatable.value

    val isOverlayVisible: Boolean by derivedStateOf {
        targetExpanded || isDragging || progressAnimatable.value > PLAYER_SHEET_VISIBILITY_EPSILON
    }

    val hasValidCoverMorphGeometry: Boolean
        get() = !miniCoverBoundsInWindow.isEmpty &&
            !fullCoverBoundsInOverlay.isEmpty &&
            !overlayBoundsInWindow.isEmpty

    fun updateOverlayBounds(boundsInWindow: Rect) {
        if (boundsInWindow.height > 1f) {
            overlayBoundsInWindow = boundsInWindow
            recomputeTravelDistance()
        }
    }

    fun updateMiniBarBounds(boundsInWindow: Rect) {
        if (boundsInWindow.height > 1f) {
            miniBarHeightPx = boundsInWindow.height
            if (progressAnimatable.value <= PLAYER_SHEET_VISIBILITY_EPSILON || miniBarBoundsInWindow.isEmpty) {
                miniBarBoundsInWindow = boundsInWindow
            }
            recomputeTravelDistance()
        }
    }

    fun updateMiniCoverBounds(boundsInWindow: Rect) {
        if (boundsInWindow.width > 1f && boundsInWindow.height > 1f) {
            if (progressAnimatable.value <= PLAYER_SHEET_VISIBILITY_EPSILON || miniCoverBoundsInWindow.isEmpty) {
                miniCoverBoundsInWindow = boundsInWindow
            }
        }
    }

    fun updateBottomNavHeight(heightPx: Float) {
        if (heightPx >= 0f && heightPx != bottomNavHeightPx) {
            bottomNavHeightPx = heightPx
            recomputeTravelDistance()
        }
    }

    /**
     * Records the full-screen cover rect in untranslated overlay coordinates.
     * [boundsInWindow] is the cover's current window bounds; we remove the sheet's
     * active `translationY` so the settled target rect stays invariant during drag/animation.
     */
    fun updateFullCoverBoundsFromWindow(boundsInWindow: Rect) {
        if (boundsInWindow.width <= 1f || boundsInWindow.height <= 1f) return
        val currentTranslateY = PlayerSheetVisuals.sheetTranslationY(progressAnimatable.value, travelDistancePx)
        val overlayLeft = overlayBoundsInWindow.left
        val overlayTop = overlayBoundsInWindow.top
        val settled = Rect(
            left = boundsInWindow.left - overlayLeft,
            top = (boundsInWindow.top - overlayTop) - currentTranslateY,
            right = boundsInWindow.right - overlayLeft,
            bottom = (boundsInWindow.bottom - overlayTop) - currentTranslateY,
        )
        if (settled.width > 1f && settled.height > 1f) {
            val prev = fullCoverBoundsInOverlay
            val changed = prev.isEmpty ||
                kotlin.math.abs(settled.left - prev.left) > 1f ||
                kotlin.math.abs(settled.top - prev.top) > 1f ||
                kotlin.math.abs(settled.width - prev.width) > 1f ||
                kotlin.math.abs(settled.height - prev.height) > 1f
            if (changed) {
                fullCoverBoundsInOverlay = settled
            }
        }
    }

    private fun recomputeTravelDistance() {
        val overlayH = overlayBoundsInWindow.height
        val computed = when {
            overlayH > 1f && miniBarHeightPx > 1f -> {
                (overlayH - bottomNavHeightPx - miniBarHeightPx).coerceIn(1f, overlayH)
            }
            overlayH > 1f -> overlayH
            else -> travelDistancePx
        }
        if (computed > 1f) {
            travelDistancePx = computed
        }
    }

    fun requestSnapTo(expanded: Boolean) {
        isDragging = false
        targetExpanded = expanded
        pendingVelocityPxPerSec = 0f
        snapRequestId += 1
    }

    fun requestAnimateTo(
        expanded: Boolean,
        initialVelocityPxPerSec: Float = 0f,
    ) {
        isDragging = false
        targetExpanded = expanded
        pendingVelocityPxPerSec = initialVelocityPxPerSec
        animationRequestId += 1
    }

    fun beginDrag() {
        isDragging = true
    }

    fun dragBy(deltaYPx: Float, composeScope: CoroutineScope) {
        if (!isDragging) {
            beginDrag()
        }
        val travel = travelDistancePx.coerceAtLeast(1f)
        val next = (progressAnimatable.value - (deltaYPx / travel)).coerceIn(0f, 1f)
        composeScope.launch {
            progressAnimatable.snapTo(next)
        }
    }

    fun endDrag(
        velocityPxPerSec: Float,
        startedExpanded: Boolean,
        onTargetDecided: (Boolean) -> Unit,
    ) {
        val shouldExpand = resolvePlayerSheetSettleTarget(
            progress = progressAnimatable.value,
            velocityPxPerSec = velocityPxPerSec,
            startedExpanded = startedExpanded,
        )
        onTargetDecided(shouldExpand)
        requestAnimateTo(
            expanded = shouldExpand,
            initialVelocityPxPerSec = velocityPxPerSec,
        )
    }
}

/**
 * Binds [motionState] to Compose's frame clock so `requestAnimateTo` and `requestSnapTo`
 * can safely be triggered from any caller (including Activity callbacks outside Compose).
 */
@Composable
fun BindPlayerSheetMotion(
    motionState: PlayerSheetMotionState,
    onSettled: ((Boolean) -> Unit)? = null,
) {
    LaunchedEffect(motionState, motionState.snapRequestId) {
        if (motionState.snapRequestId > 0) {
            val target = motionState.targetExpanded
            motionState.progressAnimatable.snapTo(if (target) 1f else 0f)
            onSettled?.invoke(target)
        }
    }

    LaunchedEffect(motionState, motionState.animationRequestId, motionState.isDragging) {
        if (motionState.animationRequestId > 0 && !motionState.isDragging) {
            val target = motionState.targetExpanded
            val targetValue = if (target) 1f else 0f
            val travel = motionState.travelDistancePx
            val velocityFraction = if (travel > 1f) {
                (-motionState.pendingVelocityPxPerSec / travel).coerceIn(-6f, 6f)
            } else {
                0f
            }
            motionState.progressAnimatable.animateTo(
                targetValue = targetValue,
                animationSpec = spring(
                    dampingRatio = Spring.DampingRatioNoBouncy,
                    stiffness = 460f,
                    visibilityThreshold = PLAYER_SHEET_SPRING_THRESHOLD,
                ),
                initialVelocity = velocityFraction,
            )
            onSettled?.invoke(target)
        }
    }
}

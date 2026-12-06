package com.audiobookserver.app.ui

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

private const val TWO_PI = (2.0 * PI).toFloat()
private const val CYCLE_DURATION_SEC = 22f

/**
 * Multi-color ambient aura backdrop for the Android full-screen player.
 *
 * Renders 3 soft, overlapping radial color washes over the active theme background,
 * concentrated in the upper half and behind the cover art, fading cleanly into
 * the theme background behind the playback controls for crisp legibility.
 *
 * When [isPlaying] is true, the washes gently drift and breathe; when paused,
 * they settle smoothly in place without jumping. Color changes crossfade smoothly.
 */
@Composable
fun AmbientPlayerBackdrop(
    palette: CoverAmbientPalette,
    isPlaying: Boolean,
    modifier: Modifier = Modifier,
) {
    val theme = LocalVisualTheme.current
    val baseColor = theme.bg
    val orbScale = if (theme.isLight) 0.45f else 1f
    val primaryColor by animateColorAsState(
        targetValue = palette.primary,
        animationSpec = tween(durationMillis = 700),
        label = "ambientPrimary",
    )
    val secondaryColor by animateColorAsState(
        targetValue = palette.secondary,
        animationSpec = tween(durationMillis = 700),
        label = "ambientSecondary",
    )
    val accentColor by animateColorAsState(
        targetValue = palette.accent,
        animationSpec = tween(durationMillis = 700),
        label = "ambientAccent",
    )

    var phase by remember { mutableFloatStateOf(0f) }

    LaunchedEffect(isPlaying) {
        if (!isPlaying) return@LaunchedEffect
        var lastNanos = 0L
        while (true) {
            withFrameNanos { frameNanos ->
                if (lastNanos != 0L) {
                    val deltaSec = ((frameNanos - lastNanos) / 1_000_000_000f).coerceIn(0f, 0.1f)
                    phase = (phase + (deltaSec / CYCLE_DURATION_SEC) * TWO_PI) % TWO_PI
                }
                lastNanos = frameNanos
            }
        }
    }

    Canvas(modifier = modifier) {
        val w = size.width
        val h = size.height
        if (w <= 0f || h <= 0f) return@Canvas

        // Solid theme background base
        drawRect(color = baseColor)

        val sin1 = sin(phase)
        val cos1 = cos(phase)
        val sin2 = sin(phase * 0.7f + 1.4f)
        val cos2 = cos(phase * 0.7f + 1.4f)
        val breathe = 1f + 0.06f * sin(phase * 1.3f)

        // Orb 1: Primary color — upper-left / top-center behind header & cover art
        val primaryCenter = Offset(
            x = w * (0.28f + 0.08f * sin1),
            y = h * (0.18f + 0.04f * cos1),
        )
        val primaryRadius = (w * 0.92f) * breathe
        drawCircle(
            brush = Brush.radialGradient(
                colorStops = arrayOf(
                    0.0f to primaryColor.copy(alpha = 0.56f * orbScale),
                    0.48f to primaryColor.copy(alpha = 0.24f * orbScale),
                    1.0f to Color.Transparent,
                ),
                center = primaryCenter,
                radius = primaryRadius,
            ),
            radius = primaryRadius,
            center = primaryCenter,
        )

        // Orb 2: Secondary color — upper-right behind cover art
        val secondaryCenter = Offset(
            x = w * (0.78f + 0.07f * cos2),
            y = h * (0.28f + 0.05f * sin2),
        )
        val secondaryRadius = (w * 0.85f) * (1f + 0.05f * cos1)
        drawCircle(
            brush = Brush.radialGradient(
                colorStops = arrayOf(
                    0.0f to secondaryColor.copy(alpha = 0.48f * orbScale),
                    0.50f to secondaryColor.copy(alpha = 0.18f * orbScale),
                    1.0f to Color.Transparent,
                ),
                center = secondaryCenter,
                radius = secondaryRadius,
            ),
            radius = secondaryRadius,
            center = secondaryCenter,
        )

        // Orb 3: Accent color — soft center-lower halo right behind the cover art
        val accentCenter = Offset(
            x = w * (0.50f + 0.06f * cos1),
            y = h * (0.38f + 0.04f * sin1),
        )
        val accentRadius = (w * 0.78f) * (1f + 0.04f * sin2)
        drawCircle(
            brush = Brush.radialGradient(
                colorStops = arrayOf(
                    0.0f to accentColor.copy(alpha = 0.34f * orbScale),
                    0.55f to accentColor.copy(alpha = 0.12f * orbScale),
                    1.0f to Color.Transparent,
                ),
                center = accentCenter,
                radius = accentRadius,
            ),
            radius = accentRadius,
            center = accentCenter,
        )

        // Vertical theme scrim so the bottom half (controls, scrubber, utility bar)
        // stays calm and high-contrast.
        drawRect(
            brush = Brush.verticalGradient(
                colorStops = arrayOf(
                    0.0f to baseColor.copy(alpha = 0.18f),
                    0.38f to baseColor.copy(alpha = 0.26f),
                    0.62f to baseColor.copy(alpha = 0.82f),
                    0.80f to baseColor.copy(alpha = 0.97f),
                    1.0f to baseColor,
                )
            )
        )
    }
}

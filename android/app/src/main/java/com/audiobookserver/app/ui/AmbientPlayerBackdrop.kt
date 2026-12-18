package com.audiobookserver.app.ui

import android.provider.Settings
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.platform.LocalContext
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

private const val TWO_PI = (2.0 * PI).toFloat()
private const val CYCLE_DURATION_SEC = 13f
private const val MIN_PHASE_STEP_NANOS = 40_000_000L // ~25 FPS cap for 13s slow drift

internal data class AmbientOrbState(
    val centerX: Float,
    val centerY: Float,
    val radius: Float,
    val coreAlpha: Float,
    val midAlpha: Float,
    val midStop: Float,
)

/**
 * Computes the positions, radii, and alpha intensities for the 3 ambient color orbs
 * at the given animation [phase] (in radians).
 *
 * Uses non-harmonic frequency multipliers so the washes smoothly cross, swirl, and
 * blend behind the cover art without feeling like a stiff repeating loop.
 */
internal fun computeAmbientOrbs(
    phase: Float,
    width: Float,
    height: Float,
    isLightTheme: Boolean,
): List<AmbientOrbState> {
    val orbScale = if (isLightTheme) 0.58f else 1f

    val sin1 = sin(phase)
    val cos1 = cos(phase)
    val sin2 = sin(phase * 0.73f + 1.4f)
    val cos2 = cos(phase * 0.73f + 1.4f)
    val sin3 = sin(phase * 1.31f + 2.6f)
    val cos3 = cos(phase * 1.31f + 2.6f)

    // Orb 1: Primary color — sweeps broadly across upper-left & top-center
    val primaryPulse = 1f + 0.14f * sin(phase * 1.15f)
    val primaryOrb = AmbientOrbState(
        centerX = width * (0.34f + 0.22f * sin1),
        centerY = height * (0.20f + 0.10f * cos1),
        radius = (width * 0.94f) * (1f + 0.11f * sin3),
        coreAlpha = (0.62f * orbScale * primaryPulse).coerceIn(0f, 1f),
        midAlpha = (0.28f * orbScale * primaryPulse).coerceIn(0f, 1f),
        midStop = 0.48f,
    )

    // Orb 2: Secondary color — counter-orbits across upper-right & behind cover
    val secondaryPulse = 1f + 0.15f * cos(phase * 0.89f + 0.8f)
    val secondaryOrb = AmbientOrbState(
        centerX = width * (0.68f + 0.20f * cos2),
        centerY = height * (0.29f + 0.12f * sin2),
        radius = (width * 0.88f) * (1f + 0.10f * cos1),
        coreAlpha = (0.54f * orbScale * secondaryPulse).coerceIn(0f, 1f),
        midAlpha = (0.22f * orbScale * secondaryPulse).coerceIn(0f, 1f),
        midStop = 0.50f,
    )

    // Orb 3: Accent color — weaves behind the cover art center-lower halo
    val accentPulse = 1f + 0.16f * sin(phase * 1.43f + 1.9f)
    val accentOrb = AmbientOrbState(
        centerX = width * (0.50f + 0.18f * cos3),
        centerY = height * (0.37f + 0.09f * sin3),
        radius = (width * 0.80f) * (1f + 0.10f * sin2),
        coreAlpha = (0.42f * orbScale * accentPulse).coerceIn(0f, 1f),
        midAlpha = (0.16f * orbScale * accentPulse).coerceIn(0f, 1f),
        midStop = 0.55f,
    )

    return listOf(primaryOrb, secondaryOrb, accentOrb)
}

/**
 * Multi-color ambient aura backdrop for the Android full-screen player.
 *
 * Renders 3 soft, overlapping radial color washes over the active theme background,
 * concentrated in the upper half and behind the cover art, fading cleanly into
 * the theme background behind the playback controls for crisp legibility.
 *
 * When [isPlaying] is true (and system animations are enabled), the washes smoothly
 * orbit, breathe, and pulse; when paused, they settle in place without jumping.
 * Color changes crossfade smoothly.
 */
@Composable
fun AmbientPlayerBackdrop(
    palette: CoverAmbientPalette,
    isPlaying: Boolean,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val animationsEnabled = remember(context) {
        runCatching {
            Settings.Global.getFloat(
                context.contentResolver,
                Settings.Global.ANIMATOR_DURATION_SCALE,
                1f,
            ) > 0f
        }.getOrDefault(true)
    }

    val theme = LocalVisualTheme.current
    val baseColor = theme.bg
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

    val glowScale = (theme.style.ambientGlow / 100f).coerceIn(0f, 1.5f)
    var phase by remember { mutableFloatStateOf(0f) }

    LaunchedEffect(isPlaying, animationsEnabled, glowScale > 0f) {
        if (!isPlaying || !animationsEnabled || glowScale <= 0f) return@LaunchedEffect
        var lastCommitNanos = 0L
        while (true) {
            withFrameNanos { frameNanos ->
                if (lastCommitNanos == 0L) {
                    lastCommitNanos = frameNanos
                } else {
                    val elapsedNanos = frameNanos - lastCommitNanos
                    if (elapsedNanos >= MIN_PHASE_STEP_NANOS) {
                        val deltaSec = (elapsedNanos / 1_000_000_000f).coerceIn(0f, 0.25f)
                        phase = (phase + (deltaSec / CYCLE_DURATION_SEC) * TWO_PI) % (TWO_PI * 100f)
                        lastCommitNanos = frameNanos
                    }
                }
            }
        }
    }

    val isLightTheme = theme.isLight
    Box(
        modifier = modifier.drawWithCache {
            val w = size.width
            val h = size.height
            val scrimBrush = Brush.verticalGradient(
                colorStops = arrayOf(
                    0.0f to baseColor.copy(alpha = 0.10f),
                    0.38f to baseColor.copy(alpha = 0.16f),
                    0.62f to baseColor.copy(alpha = 0.80f),
                    0.80f to baseColor.copy(alpha = 0.97f),
                    1.0f to baseColor,
                ),
            )
            // Pre-build unit-radius radial gradients once per color/glow change and transform per frame.
            val sampleOrbs = if (glowScale > 0f && w > 0f && h > 0f) {
                computeAmbientOrbs(phase = 0f, width = w, height = h, isLightTheme = isLightTheme)
            } else {
                emptyList()
            }
            val orbColors = arrayOf(primaryColor, secondaryColor, accentColor)
            val unitOrbBrushes = sampleOrbs.mapIndexed { index, orb ->
                val color = orbColors[index]
                Brush.radialGradient(
                    colorStops = arrayOf(
                        0.0f to color.copy(alpha = (orb.coreAlpha * glowScale).coerceIn(0f, 1f)),
                        orb.midStop to color.copy(alpha = (orb.midAlpha * glowScale).coerceIn(0f, 1f)),
                        1.0f to Color.Transparent,
                    ),
                    center = Offset.Zero,
                    radius = 1f,
                )
            }

            onDrawBehind {
                if (w <= 0f || h <= 0f) return@onDrawBehind

                // Solid theme background base
                drawRect(color = baseColor)

                if (glowScale > 0f && unitOrbBrushes.isNotEmpty()) {
                    val orbs = computeAmbientOrbs(
                        phase = phase,
                        width = w,
                        height = h,
                        isLightTheme = isLightTheme,
                    )
                    for (index in orbs.indices) {
                        val orb = orbs[index]
                        val brush = unitOrbBrushes[index]
                        withTransform({
                            translate(left = orb.centerX, top = orb.centerY)
                            scale(scaleX = orb.radius, scaleY = orb.radius, pivot = Offset.Zero)
                        }) {
                            drawCircle(
                                brush = brush,
                                radius = 1f,
                                center = Offset.Zero,
                            )
                        }
                    }
                }

                // Vertical theme scrim so the bottom half (controls, scrubber, utility bar)
                // stays calm and high-contrast while the upper aura stays vivid.
                drawRect(brush = scrimBrush)
            }
        },
    )
}

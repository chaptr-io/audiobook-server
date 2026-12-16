package com.audiobookserver.app.ui.player

import androidx.compose.ui.geometry.Rect
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PlayerSheetMotionTest {
    @Test
    fun resolveSettleTarget_expandsOnUpwardFlingEvenAtLowProgress() {
        assertTrue(
            resolvePlayerSheetSettleTarget(
                progress = 0.08f,
                velocityPxPerSec = -800f,
                startedExpanded = false,
            ),
        )
    }

    @Test
    fun resolveSettleTarget_collapsesOnDownwardFlingEvenAtHighProgress() {
        assertFalse(
            resolvePlayerSheetSettleTarget(
                progress = 0.92f,
                velocityPxPerSec = 800f,
                startedExpanded = true,
            ),
        )
    }

    @Test
    fun resolveSettleTarget_usesExpandThresholdWhenStartingCollapsed() {
        assertFalse(
            resolvePlayerSheetSettleTarget(
                progress = 0.15f,
                velocityPxPerSec = 0f,
                startedExpanded = false,
            ),
        )
        assertTrue(
            resolvePlayerSheetSettleTarget(
                progress = 0.25f,
                velocityPxPerSec = 0f,
                startedExpanded = false,
            ),
        )
    }

    @Test
    fun resolveSettleTarget_usesCollapseThresholdWhenStartingExpanded() {
        assertTrue(
            resolvePlayerSheetSettleTarget(
                progress = 0.85f,
                velocityPxPerSec = 0f,
                startedExpanded = true,
            ),
        )
        assertFalse(
            resolvePlayerSheetSettleTarget(
                progress = 0.70f,
                velocityPxPerSec = 0f,
                startedExpanded = true,
            ),
        )
    }

    @Test
    fun visualHelpers_clampAndInterpolateCleanly() {
        assertEquals(1000f, PlayerSheetVisuals.sheetTranslationY(0f, 1000f), 0.01f)
        assertEquals(0f, PlayerSheetVisuals.sheetTranslationY(1f, 1000f), 0.01f)
        assertEquals(0f, PlayerSheetVisuals.scrimAlpha(0f), 0.01f)
        assertEquals(0.55f, PlayerSheetVisuals.scrimAlpha(1f), 0.01f)
        assertEquals(18f, PlayerSheetVisuals.topCornerRadiusDp(0f), 0.01f)
        assertEquals(0f, PlayerSheetVisuals.topCornerRadiusDp(1f), 0.01f)
        assertEquals(1f, PlayerSheetVisuals.miniPlayerAlpha(0f), 0.01f)
        assertEquals(0f, PlayerSheetVisuals.miniPlayerAlpha(0.2f), 0.01f)
        assertEquals(0f, PlayerSheetVisuals.sheetAlpha(0f), 0.01f)
        assertEquals(1f, PlayerSheetVisuals.sheetAlpha(0.12f), 0.01f)
        assertEquals(0f, PlayerSheetVisuals.sheetBackgroundAlpha(0f, 0.80f), 0.01f)
        assertEquals(1f, PlayerSheetVisuals.sheetBackgroundAlpha(1f, 0.80f), 0.01f)
        assertEquals(0f, PlayerSheetVisuals.fullContentAlpha(0.1f), 0.01f)
        assertEquals(1f, PlayerSheetVisuals.fullContentAlpha(0.8f), 0.01f)
        assertFalse(PlayerSheetVisuals.isFlyingCoverActive(0f))
        assertTrue(PlayerSheetVisuals.isFlyingCoverActive(0.5f))
        assertFalse(PlayerSheetVisuals.isFlyingCoverActive(1f))
        assertEquals(0f, PlayerSheetVisuals.bottomNavTranslationY(0f, 120f), 0.01f)
        assertEquals(60f, PlayerSheetVisuals.bottomNavTranslationY(0.5f, 120f), 0.01f)
        assertEquals(120f, PlayerSheetVisuals.bottomNavTranslationY(1f, 120f), 0.01f)
        assertEquals(1f, PlayerSheetVisuals.bottomNavAlpha(0.5f), 0.01f)
        assertEquals(880f, PlayerSheetVisuals.sheetBottomClipY(0f, 1000f, 120f), 0.01f)
        assertEquals(940f, PlayerSheetVisuals.sheetBottomClipY(0.5f, 1000f, 120f), 0.01f)
        assertEquals(1000f, PlayerSheetVisuals.sheetBottomClipY(1f, 1000f, 120f), 0.01f)
    }

    @Test
    fun sheetOverMiniBar_combinedAlphaNeverDipsBelowGlassAlpha() {
        val glass = 0.80f
        var previousCombined = glass
        for (step in 0..100) {
            val p = step / 100f
            val aSheet = PlayerSheetVisuals.sheetBackgroundAlpha(p, glass)
            val aMini = PlayerSheetVisuals.miniPlayerAlpha(p) * glass
            val combined = aSheet + aMini * (1f - aSheet)
            assertTrue(
                "Combined alpha dipped at p=$p: $combined < $glass",
                combined >= glass - 0.001f,
            )
            assertTrue(
                "Combined alpha decreased at p=$p: $combined < $previousCombined",
                combined >= previousCombined - 0.001f,
            )
            previousCombined = combined
        }
    }

    @Test
    fun motionState_requestsUpdateTargetAndOverlayVisibilityWithoutFrameClock() {
        val state = PlayerSheetMotionState(initialExpanded = false)
        assertFalse(state.isOverlayVisible)

        state.requestAnimateTo(expanded = true, initialVelocityPxPerSec = -900f)
        assertTrue(state.targetExpanded)
        assertTrue(state.isOverlayVisible)
        assertEquals(1, state.animationRequestId)

        state.requestSnapTo(expanded = false)
        assertFalse(state.targetExpanded)
        assertFalse(state.isOverlayVisible)
        assertEquals(1, state.snapRequestId)
    }

    @Test
    fun motionState_travelDistanceStopsAtTopOfMiniBar() {
        val state = PlayerSheetMotionState(initialExpanded = false)
        state.updateOverlayBounds(Rect(0f, 0f, 1080f, 2400f))
        state.updateMiniBarBounds(Rect(0f, 2240f, 1080f, 2400f)) // height = 160px
        state.updateBottomNavHeight(200f)

        // Exact top of mini bar = 2400 - 200 (nav) - 160 (mini bar) = 2040px
        assertEquals(2040f, state.travelDistancePx, 0.01f)
        assertEquals(2040f, PlayerSheetVisuals.sheetTranslationY(0f, state.travelDistancePx), 0.01f)
    }

    @Test
    fun flyingCoverUnscaledCornerRadius_preservesVisibleRadiusAcrossScale() {
        val miniSize = 120f
        val fullSize = 1020f
        val miniCorner = 24f // 8dp at 3x density
        val fullCorner = 54f // 18dp at 3x density

        // At p = 0 (mini player size), scaled radius must equal miniCorner
        val scaleAtZero = miniSize / fullSize
        val unscaledAtZero = PlayerSheetVisuals.flyingCoverUnscaledCornerRadiusPx(
            progress = 0f,
            miniCornerRadiusPx = miniCorner,
            fullCornerRadiusPx = fullCorner,
            scale = scaleAtZero,
        )
        assertEquals(miniCorner, unscaledAtZero * scaleAtZero, 0.01f)

        // At p = 0.5, scaled radius must equal midpoint of miniCorner and fullCorner
        val curSizeMid = PlayerSheetVisuals.lerp(miniSize, fullSize, 0.5f)
        val scaleAtMid = curSizeMid / fullSize
        val unscaledAtMid = PlayerSheetVisuals.flyingCoverUnscaledCornerRadiusPx(
            progress = 0.5f,
            miniCornerRadiusPx = miniCorner,
            fullCornerRadiusPx = fullCorner,
            scale = scaleAtMid,
        )
        assertEquals(39f, unscaledAtMid * scaleAtMid, 0.01f)

        // At p = 1 (full sheet size), scaled radius must equal fullCorner
        val unscaledAtOne = PlayerSheetVisuals.flyingCoverUnscaledCornerRadiusPx(
            progress = 1f,
            miniCornerRadiusPx = miniCorner,
            fullCornerRadiusPx = fullCorner,
            scale = 1f,
        )
        assertEquals(fullCorner, unscaledAtOne, 0.01f)
    }
}

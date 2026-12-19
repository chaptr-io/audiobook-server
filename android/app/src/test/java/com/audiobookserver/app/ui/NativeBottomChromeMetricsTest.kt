package com.audiobookserver.app.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NativeBottomChromeMetricsTest {
    @Test
    fun `converts physical pixels to css pixels using ceil`() {
        assertEquals(
            120,
            computeNativeBottomChromeCssPx(
                heightPx = 360,
                density = 3.0f,
                visible = true,
                imeVisible = false,
            ),
        )
        assertEquals(
            138,
            computeNativeBottomChromeCssPx(
                heightPx = 360,
                density = 2.625f,
                visible = true,
                imeVisible = false,
            ),
        )
        assertEquals(
            131,
            computeNativeBottomChromeCssPx(
                heightPx = 360,
                density = 2.75f,
                visible = true,
                imeVisible = false,
            ),
        )
    }

    @Test
    fun `returns zero when hidden, ime visible, or non-positive height`() {
        assertEquals(0, computeNativeBottomChromeCssPx(360, 3.0f, visible = false, imeVisible = false))
        assertEquals(0, computeNativeBottomChromeCssPx(360, 3.0f, visible = true, imeVisible = true))
        assertEquals(0, computeNativeBottomChromeCssPx(0, 3.0f, visible = true, imeVisible = false))
        assertEquals(0, computeNativeBottomChromeCssPx(-10, 3.0f, visible = true, imeVisible = false))
    }

    @Test
    fun `guards against invalid density values`() {
        assertEquals(100, computeNativeBottomChromeCssPx(100, 0f, visible = true, imeVisible = false))
        assertEquals(100, computeNativeBottomChromeCssPx(100, Float.NaN, visible = true, imeVisible = false))
    }

    @Test
    fun `normalizes mini player progress fractions safely`() {
        assertEquals(0f, normalizeMiniProgressFraction(0f), 0.0001f)
        assertEquals(0.42f, normalizeMiniProgressFraction(0.42f), 0.0001f)
        assertEquals(1f, normalizeMiniProgressFraction(1f), 0.0001f)
        assertEquals(0f, normalizeMiniProgressFraction(-0.5f), 0.0001f)
        assertEquals(1f, normalizeMiniProgressFraction(1.7f), 0.0001f)
        assertEquals(0f, normalizeMiniProgressFraction(Float.NaN), 0.0001f)
        assertEquals(0f, normalizeMiniProgressFraction(Float.POSITIVE_INFINITY), 0.0001f)
    }

    @Test
    fun `allows resume snapshot capture only when web content is active without native overlays`() {
        assertTrue(
            shouldCaptureResumeSnapshot(
                showServerSetup = false,
                showOfflineLibrary = false,
                hasWebError = false,
                webContentReady = true,
                playerExpanded = false,
                moreSheetOpen = false,
                hasCapturedSnapshot = false,
                captureInFlight = false,
            ),
        )
        assertFalse(
            shouldCaptureResumeSnapshot(
                showServerSetup = true,
                showOfflineLibrary = false,
                hasWebError = false,
                webContentReady = true,
                playerExpanded = false,
                moreSheetOpen = false,
                hasCapturedSnapshot = false,
                captureInFlight = false,
            ),
        )
        assertFalse(
            shouldCaptureResumeSnapshot(
                showServerSetup = false,
                showOfflineLibrary = true,
                hasWebError = false,
                webContentReady = true,
                playerExpanded = false,
                moreSheetOpen = false,
                hasCapturedSnapshot = false,
                captureInFlight = false,
            ),
        )
        assertFalse(
            shouldCaptureResumeSnapshot(
                showServerSetup = false,
                showOfflineLibrary = false,
                hasWebError = true,
                webContentReady = true,
                playerExpanded = false,
                moreSheetOpen = false,
                hasCapturedSnapshot = false,
                captureInFlight = false,
            ),
        )
        assertFalse(
            shouldCaptureResumeSnapshot(
                showServerSetup = false,
                showOfflineLibrary = false,
                hasWebError = false,
                webContentReady = false,
                playerExpanded = false,
                moreSheetOpen = false,
                hasCapturedSnapshot = false,
                captureInFlight = false,
            ),
        )
        assertFalse(
            shouldCaptureResumeSnapshot(
                showServerSetup = false,
                showOfflineLibrary = false,
                hasWebError = false,
                webContentReady = true,
                playerExpanded = true,
                moreSheetOpen = false,
                hasCapturedSnapshot = false,
                captureInFlight = false,
            ),
        )
        assertFalse(
            shouldCaptureResumeSnapshot(
                showServerSetup = false,
                showOfflineLibrary = false,
                hasWebError = false,
                webContentReady = true,
                playerExpanded = false,
                moreSheetOpen = true,
                hasCapturedSnapshot = false,
                captureInFlight = false,
            ),
        )
        assertFalse(
            shouldCaptureResumeSnapshot(
                showServerSetup = false,
                showOfflineLibrary = false,
                hasWebError = false,
                webContentReady = true,
                playerExpanded = false,
                moreSheetOpen = false,
                hasCapturedSnapshot = true,
                captureInFlight = false,
            ),
        )
        assertFalse(
            shouldCaptureResumeSnapshot(
                showServerSetup = false,
                showOfflineLibrary = false,
                hasWebError = false,
                webContentReady = true,
                playerExpanded = false,
                moreSheetOpen = false,
                hasCapturedSnapshot = false,
                captureInFlight = true,
            ),
        )
        assertFalse(
            shouldCaptureResumeSnapshot(
                showServerSetup = false,
                showOfflineLibrary = false,
                hasWebError = false,
                webContentReady = true,
                playerExpanded = false,
                moreSheetOpen = false,
                hasCapturedSnapshot = false,
                captureInFlight = false,
                imeVisible = true,
            ),
        )
    }

    @Test
    fun `allows showing resume snapshot only when bitmap dimensions match container`() {
        assertTrue(
            shouldShowResumeSnapshot(
                bitmapWidth = 1080,
                bitmapHeight = 2340,
                containerWidth = 1080,
                containerHeight = 2340,
            ),
        )
        assertFalse(
            shouldShowResumeSnapshot(
                bitmapWidth = 1080,
                bitmapHeight = 1480,
                containerWidth = 1080,
                containerHeight = 2340,
            ),
        )
        assertFalse(
            shouldShowResumeSnapshot(
                bitmapWidth = 0,
                bitmapHeight = 2340,
                containerWidth = 0,
                containerHeight = 2340,
            ),
        )
        assertFalse(
            shouldShowResumeSnapshot(
                bitmapWidth = 1080,
                bitmapHeight = 2340,
                containerWidth = 1080,
                containerHeight = 0,
            ),
        )
    }

    @Test
    fun `formats native insets json with non-negative clamping`() {
        assertEquals(
            """{"top":32,"bottom":24,"bottomChrome":138}""",
            formatNativeInsetsJson(topPx = 32, bottomPx = 24, bottomChromeCssPx = 138),
        )
        assertEquals(
            """{"top":0,"bottom":0,"bottomChrome":0}""",
            formatNativeInsetsJson(topPx = -8, bottomPx = -1, bottomChromeCssPx = -42),
        )
    }

    @Test
    fun `resolves glass and classic native chrome tokens for dark and light themes`() {
        val darkGlass = resolveNativeChromeGlassTokens(VisualThemes.WarmStone)
        assertTrue(darkGlass.isGlass)
        assertEquals(0.60f, darkGlass.barSurfaceColor.alpha, 0.01f)
        assertEquals(999, darkGlass.buttonCornerRadiusDp)
        assertTrue(darkGlass.sheenTopAlpha > 0f)
        assertTrue(darkGlass.buttonFillColor.alpha > 0f)

        val lightTheme = VisualThemes.resolve("clean-light", null, """{"headerGlassPill":false}""")
        val lightGlass = resolveNativeChromeGlassTokens(lightTheme)
        assertTrue(lightGlass.isGlass)
        assertEquals(0.62f, lightGlass.barSurfaceColor.alpha, 0.01f)
        assertEquals(8, lightGlass.buttonCornerRadiusDp)
        assertTrue(lightGlass.sheenTopAlpha > darkGlass.sheenTopAlpha)
        assertTrue(lightGlass.buttonFillColor.alpha > darkGlass.buttonFillColor.alpha)

        val classicTheme = VisualThemes.resolve("warm-stone", null, """{"chromeStyle":"classic"}""")
        val classic = resolveNativeChromeGlassTokens(classicTheme)
        assertFalse(classic.isGlass)
        assertEquals(NATIVE_CHROME_GLASS_ALPHA, classic.barSurfaceColor.alpha, 0.001f)
        assertEquals(0f, classic.sheenTopAlpha, 0.001f)
        assertEquals(0f, classic.buttonFillColor.alpha, 0.001f)
        assertEquals(8, classic.buttonCornerRadiusDp)
    }

    @Test
    fun `docked native mini-player and bottom nav use vertical sheen to avoid stacked seam`() {
        val chromeFile = java.io.File("src/main/java/com/audiobookserver/app/ui/NativePlayerChrome.kt")
        assertTrue(chromeFile.exists())
        val source = chromeFile.readText()
        val sheenBlocks = Regex("""val sheenModifier = [\s\S]*?Modifier\.background\([\s\S]*?\)""")
            .findAll(source)
            .map { it.value }
            .toList()
        assertEquals(2, sheenBlocks.size)
        for (block in sheenBlocks) {
            assertTrue(block.contains("Brush.verticalGradient("))
            assertFalse(block.contains("Brush.linearGradient("))
        }
    }

    @Test
    fun `resolves mixed classic and solid native chrome tokens`() {
        val mixedTheme = VisualThemes.resolve(
            "warm-stone",
            null,
            """{"playerChromeStyle":"solid","bottomChromeStyle":"classic"}""",
        )
        val solidPlayer = resolveNativeChromeGlassTokens(mixedTheme, NativeChromeSurface.PLAYER)
        val classicNav = resolveNativeChromeGlassTokens(mixedTheme, NativeChromeSurface.NAVIGATION)
        assertFalse(solidPlayer.isGlass)
        assertEquals(1f, solidPlayer.barSurfaceColor.alpha, 0.001f)
        assertEquals(1f, solidPlayer.topBorderColor.alpha, 0.001f)
        assertFalse(classicNav.isGlass)
        assertEquals(NATIVE_CHROME_GLASS_ALPHA, classicNav.barSurfaceColor.alpha, 0.001f)

        val mixedGlassTheme = VisualThemes.resolve(
            "warm-stone",
            null,
            """{"playerChromeStyle":"solid","bottomChromeStyle":"glass"}""",
        )
        val solidPlayer2 = resolveNativeChromeGlassTokens(mixedGlassTheme, NativeChromeSurface.PLAYER)
        val glassNav = resolveNativeChromeGlassTokens(mixedGlassTheme, NativeChromeSurface.NAVIGATION)
        assertFalse(solidPlayer2.isGlass)
        assertEquals(1f, solidPlayer2.barSurfaceColor.alpha, 0.001f)
        assertTrue(glassNav.isGlass)

        val hiddenNavTheme = VisualThemes.resolve(
            "warm-stone",
            null,
            """{"playerChromeStyle":"solid","bottomChromeStyle":"classic","classicBottomBackdrop":"hidden"}""",
        )
        val hiddenNav = resolveNativeChromeGlassTokens(hiddenNavTheme, NativeChromeSurface.NAVIGATION)
        assertFalse(hiddenNav.isGlass)
        assertEquals(0f, hiddenNav.barSurfaceColor.alpha, 0.001f)
        assertEquals(0f, hiddenNav.topBorderColor.alpha, 0.001f)
    }

    @Test
    fun `throttles position-only WebView player state pushes while pushing state changes immediately`() {
        val base = com.audiobookserver.app.data.NativePlayerStateSnapshot(
            bookId = "book-1",
            trackId = "track-1",
            currentTime = 10.0,
            duration = 600.0,
            isPlaying = true,
            sleepRemainingSec = 300,
        )
        assertTrue(shouldPushPlayerStateToWebView(prev = null, next = base, elapsedMs = 0L))

        val ticked500ms = base.copy(currentTime = 10.5, sleepRemainingSec = 299)
        assertFalse(shouldPushPlayerStateToWebView(prev = base, next = ticked500ms, elapsedMs = 500L))
        assertTrue(shouldPushPlayerStateToWebView(prev = base, next = ticked500ms, elapsedMs = 1000L))

        // Immediate push on pause, seek jump, sleep expiry, or explicit progress payload
        assertTrue(shouldPushPlayerStateToWebView(prev = base, next = base.copy(isPlaying = false), elapsedMs = 100L))
        assertTrue(shouldPushPlayerStateToWebView(prev = base, next = base.copy(currentTime = 25.0), elapsedMs = 100L))
        assertTrue(shouldPushPlayerStateToWebView(prev = base, next = base.copy(sleepRemainingSec = 0), elapsedMs = 100L))
        assertTrue(
            shouldPushPlayerStateToWebView(
                prev = base,
                next = base.copy(
                    progress = com.audiobookserver.app.data.ProgressDto(
                        bookId = "book-1",
                        trackId = "track-1",
                        positionSec = 10.5,
                        isFinished = false,
                        clientUpdatedAt = "2026-12-19T00:00:00Z",
                        serverUpdatedAt = "2026-12-19T00:00:00Z",
                    ),
                ),
                elapsedMs = 100L,
            ),
        )
    }
}

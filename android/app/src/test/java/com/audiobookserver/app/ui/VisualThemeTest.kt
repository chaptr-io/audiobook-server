package com.audiobookserver.app.ui

import androidx.compose.ui.graphics.Color
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class VisualThemeTest {
    @Test
    fun parsesDarkCustomThemeJson() {
        val json = """
            {
              "mode": "dark",
              "bg": "#101218",
              "surface": "#1b1f2a",
              "border": "#2d3345",
              "text": "#f3f6ff",
              "muted": "#94a0bd",
              "accent": "#22d3ee"
            }
        """.trimIndent()

        val theme = VisualThemes.fromCustomJson(json)
        assertNotNull(theme)
        assertEquals("custom", theme!!.id)
        assertFalse(theme.isLight)
        assertEquals(Color(0xFF101218), theme.bg)
        assertEquals(Color(0xFF1B1F2A), theme.surface)
        assertEquals(Color(0xFF22D3EE), theme.accent)
        // Bright cyan accent should choose dark onAccent text
        assertEquals(Color(0xFF0C0A09), theme.onAccent)
    }

    @Test
    fun parsesLightCustomThemeJsonWithHighContrastOnAccent() {
        val json = """
            {
              "mode": "light",
              "bg": "#f7f4ef",
              "surface": "#ffffff",
              "border": "#dcd5c9",
              "text": "#1f1b16",
              "muted": "#6e655a",
              "accent": "#1d4ed8"
            }
        """.trimIndent()

        val theme = VisualThemes.resolve("custom", json)
        assertEquals("custom", theme.id)
        assertTrue(theme.isLight)
        assertEquals(Color(0xFFF7F4EF), theme.bg)
        // Deep blue accent should choose white onAccent text
        assertEquals(Color(0xFFFFFFFF), theme.onAccent)
    }

    @Test
    fun rejectsMalformedCustomJsonAndFallsBackToWarmStone() {
        assertNull(VisualThemes.fromCustomJson("not-json"))
        assertNull(VisualThemes.fromCustomJson("""{"mode":"dark","bg":"bad"}"""))

        val resolved = VisualThemes.resolve("custom", "bad-json")
        assertEquals(VisualThemes.WarmStone.id, resolved.id)
    }

    @Test
    fun resolvesMidToneAndAdditionalLightThemes() {
        assertEquals(117, VisualThemes.ALL.size)

        val slateDusk = VisualThemes.resolve("slate-dusk", null)
        assertEquals("slate-dusk", slateDusk.id)
        assertFalse(slateDusk.isLight)

        val warmTaupe = VisualThemes.resolve("warm-taupe", null)
        assertEquals("warm-taupe", warmTaupe.id)
        assertFalse(warmTaupe.isLight)

        val overcast = VisualThemes.resolve("overcast", null)
        assertEquals("overcast", overcast.id)
        assertTrue(overcast.isLight)

        val sandstone = VisualThemes.resolve("sandstone", null)
        assertEquals("sandstone", sandstone.id)
        assertTrue(sandstone.isLight)

        for (id in listOf("lavender-cloud", "coastal-breeze", "solarized-cream", "nordic-snow")) {
            val resolved = VisualThemes.resolve(id, null)
            assertEquals(id, resolved.id)
            assertTrue("Expected $id to be light", resolved.isLight)
        }

        val darkDeveloperIds = listOf(
            "dracula",
            "tokyo-night",
            "catppuccin-mocha",
            "gruvbox-dark",
            "one-dark",
            "monokai-pro",
            "solarized-dark",
            "github-dark",
            "rose-pine",
            "kanagawa",
            "vscode-dark",
            "phosphor-terminal",
            "synthwave-84",
            "cyberpunk",
            "pipboy-amber",
            "matrix",
            "espresso",
            "kyoto-dusk",
            "ocean-abyss",
            "nord",
            "everforest-dark",
            "ayu-mirage",
            "catppuccin-macchiato",
            "hifi-vinyl",
            "blueprint",
            "chalkboard",
            "lcars",
            "nostromo",
            "arrakis",
            "oled-pitch",
            "high-contrast-dark",
            "cupertino-dark",
            "space-black",
            "art-deco",
            "thinkpad",
            "analog-synth",
            "nothing-glyph",
            "night-vision",
            "fireside",
            "aurora",
            "rainy-cafe",
            "commodore",
            "teletext",
            "flexoki-dark",
            "pewter",
            "basalt",
            "mocha-suede",
            "space-gray",
            "midnight-aluminum",
        )
        for (id in darkDeveloperIds) {
            val resolved = VisualThemes.resolve(id, null)
            assertEquals(id, resolved.id)
            assertFalse("Expected $id to be dark", resolved.isLight)
        }

        val lightDeveloperIds = listOf(
            "catppuccin-latte",
            "gruvbox-light",
            "github-light",
            "rose-pine-dawn",
            "gameboy-dmg",
            "vaporwave",
            "autumn-library",
            "matcha",
            "desert-mirage",
            "everforest-light",
            "flexoki-light",
            "cupertino-light",
            "mac-aqua",
            "ipod-classic",
            "mac-classic",
            "paperback",
            "bauhaus",
            "braun",
            "win95",
            "tokyo-night-day",
            "fog",
            "concrete",
            "oat-milk",
            "caramel-latte",
            "kraft-paper",
            "sepia",
            "mushroom",
            "chai-cream",
            "biscuit",
            "adobe-clay",
            "safari-khaki",
            "raw-linen",
            "toffee",
            "almond-milk",
            "starlight",
            "natural-titanium",
            "desert-titanium",
            "bondi-blue",
        )
        for (id in lightDeveloperIds) {
            val resolved = VisualThemes.resolve(id, null)
            assertEquals(id, resolved.id)
            assertTrue("Expected $id to be light", resolved.isLight)
        }
    }

    private fun resolveUiSourceFile(relativePath: String): File {
        val candidates = listOf(
            File("src/main/java/com/audiobookserver/app/ui/$relativePath"),
            File("app/src/main/java/com/audiobookserver/app/ui/$relativePath"),
        )
        return candidates.firstOrNull { it.exists() } ?: candidates.first()
    }

    @Test
    fun playerLockOverlayAndChapterChipUseVisualTheme() {
        val lockOverlayFile = resolveUiSourceFile("player/PlayerControlsLockOverlay.kt")
        assertTrue("Expected PlayerControlsLockOverlay.kt to exist at ${lockOverlayFile.path}", lockOverlayFile.exists())
        val lockOverlaySource = lockOverlayFile.readText()
        assertTrue(lockOverlaySource.contains("LocalVisualTheme.current"))
        assertFalse(lockOverlaySource.contains("Color(0xFF0C0A09)"))
        assertFalse(lockOverlaySource.contains("Color(0xFF1C1917)"))
        assertFalse(lockOverlaySource.contains("Color(0xFFD6D3D1)"))
        assertFalse(lockOverlaySource.contains("Color(0xFFF59E0B)"))

        val offlineSheetFile = resolveUiSourceFile("OfflineNowPlayingSheet.kt")
        assertTrue("Expected OfflineNowPlayingSheet.kt to exist at ${offlineSheetFile.path}", offlineSheetFile.exists())
        val offlineSheetSource = offlineSheetFile.readText()
        assertFalse(offlineSheetSource.contains("Color.White.copy(alpha = 0.08f)"))
        assertFalse(offlineSheetSource.contains("Color.White.copy(alpha = 0.10f)"))
    }

    @Test
    fun offlineLibraryUsesNativeMiniPlayerAndServerSetupHasBrandCard() {
        val offlineLibraryFile = resolveUiSourceFile("OfflineLibraryScreen.kt")
        assertTrue("Expected OfflineLibraryScreen.kt to exist at ${offlineLibraryFile.path}", offlineLibraryFile.exists())
        val offlineLibrarySource = offlineLibraryFile.readText()
        assertTrue(offlineLibrarySource.contains("NativeMiniPlayer("))
        assertTrue(offlineLibrarySource.contains("includeNavBarsPadding = true"))
        assertFalse(offlineLibrarySource.contains("formatOfflineClock("))

        val serverSetupFile = resolveUiSourceFile("ServerSetupScreen.kt")
        assertTrue("Expected ServerSetupScreen.kt to exist at ${serverSetupFile.path}", serverSetupFile.exists())
        val serverSetupSource = serverSetupFile.readText()
        assertTrue(serverSetupSource.contains("R.drawable.ic_headphones"))
        assertTrue(serverSetupSource.contains("color = theme.surface"))
        assertTrue(serverSetupSource.contains("BorderStroke(1.dp, theme.border)"))
    }

    @Test
    fun parsesAndAppliesVisualThemeStyleOverrides() {
        val styleJson = """
            {
              "borders": "none",
              "borderStrength": 0,
              "shadows": "dramatic",
              "shadowStrength": 165,
              "shadowTint": "accent",
              "radius": "sharp",
              "ambientGlow": 80
            }
        """.trimIndent()

        val resolved = VisualThemes.resolve("oled-black", null, styleJson)
        assertEquals(Color.Transparent, resolved.border)
        assertEquals("none", resolved.style.borders)
        assertEquals(0, resolved.style.borderStrength)
        assertEquals("dramatic", resolved.style.shadows)
        assertEquals(165, resolved.style.shadowStrength)
        assertEquals("accent", resolved.style.shadowTint)
        assertEquals("sharp", resolved.style.radius)
        assertEquals(80, resolved.style.ambientGlow)

        val subtleResolved = VisualThemes.resolve(
            "oled-black",
            null,
            """{"borders":"subtle","borderStrength":50}""",
        )
        assertEquals(0.5f, subtleResolved.border.alpha, 0.01f)

        val malformedResolved = VisualThemes.resolve("oled-black", null, "not-json")
        assertEquals(0.5f, malformedResolved.border.alpha, 0.01f)
        assertEquals("subtle", malformedResolved.style.borders)
        assertEquals(50, malformedResolved.style.borderStrength)
        assertEquals("subtle", malformedResolved.style.shadows)
        assertEquals(45, malformedResolved.style.shadowStrength)

        val standardResolved = VisualThemes.resolve(
            "oled-black",
            null,
            """{"borders":"default","shadows":"default"}""",
        )
        assertEquals(VisualThemes.OledBlack.border, standardResolved.border)
        assertEquals("default", standardResolved.style.borders)
        assertEquals(100, standardResolved.style.borderStrength)
        assertEquals("default", standardResolved.style.shadows)
        assertEquals(100, standardResolved.style.shadowStrength)
    }

    @Test
    fun mainActivityAndWebViewUseActiveThemeBackground() {
        val mainActivitySource = resolveUiSourceFile("MainActivity.kt").readText()
        assertTrue(mainActivitySource.contains("fun currentThemeBackgroundColor(): Int"))
        assertTrue(mainActivitySource.contains("webView?.setBackgroundColor(bgColor)"))
        assertTrue(mainActivitySource.contains("rootLayout.setBackgroundColor(bgColor)"))
        assertTrue(mainActivitySource.contains("loadingScrimView.setBackgroundColor(bgColor)"))
        assertFalse(mainActivitySource.contains("setBackgroundColor(APP_BACKGROUND_COLOR)"))

        val webViewSource = resolveUiSourceFile("MainActivityWebView.kt").readText()
        assertTrue(webViewSource.contains("setBackgroundColor(activity.currentThemeBackgroundColor())"))
        assertFalse(webViewSource.contains("setBackgroundColor(MainActivity.APP_BACKGROUND_COLOR)"))
    }

    @Test
    fun resolvesDuotoneAndDerivedSecondaryAccentsAndMaterialScheme() {
        assertEquals(65, VisualThemes.DUOTONE_SECONDARY_ACCENTS.size)
        assertEquals(Color(0xFF0E7490), VisualThemes.Vaporwave.accentSecondary)
        assertEquals(Color(0xFF9A6B16), VisualThemes.Manuscript.accentSecondary)
        assertEquals(Color(0xFF0284C7), VisualThemes.TeenageOp1.accentSecondary)
        assertEquals(Color(0xFF36F9F6), VisualThemes.Synthwave84.accentSecondary)
        assertEquals(Color(0xFF00F0FF), VisualThemes.Cyberpunk.accentSecondary)

        for (theme in VisualThemes.ALL) {
            val expected = VisualThemes.DUOTONE_SECONDARY_ACCENTS[theme.id]
                ?: VisualThemes.deriveSecondaryAccent(theme.accent, theme.isLight)
            assertEquals("Expected secondary accent for ${theme.id}", expected, theme.accentSecondary)
            assertEquals(theme.accentSecondary, theme.toMaterialColorScheme().secondary)
            assertFalse("Expected ${theme.id} secondary accent to differ from primary", theme.accentSecondary == theme.accent)
        }
    }

    @Test
    fun resolvesCircadianDayAndNightThemesAndCornerRadiusScaling() {
        val styleJson = """
            {
              "circadianEnabled": true,
              "circadianDayTheme": "matcha",
              "circadianNightTheme": "espresso",
              "circadianDayStartHour": 7,
              "circadianNightStartHour": 19,
              "radius": "sharp"
            }
        """.trimIndent()

        val dayTheme = VisualThemes.resolve("warm-stone", null, styleJson, hourOfDay = 10)
        assertEquals("matcha", dayTheme.id)
        assertTrue(dayTheme.isLight)
        assertTrue(dayTheme.cornerRadiusDp(12).value < 12f)

        val nightTheme = VisualThemes.resolve("warm-stone", null, styleJson, hourOfDay = 22)
        assertEquals("espresso", nightTheme.id)
        assertFalse(nightTheme.isLight)

        val roundedTheme = VisualThemes.resolve("warm-stone", null, """{"radius":"rounded"}""", hourOfDay = 12)
        assertTrue(roundedTheme.cornerRadiusDp(12).value > 12f)

        // Ensure OfflineNowPlayingSheet error banner uses theme tokens, not hardcoded crimson hexes (M17)
        val sheetSource = resolveUiSourceFile("OfflineNowPlayingSheet.kt").readText()
        assertFalse(sheetSource.contains("0xFF7F1D1D"))
        assertFalse(sheetSource.contains("0xFFFEE2E2"))
    }

    @Test
    fun parsesAndClampsChromeStyleAndGlassTokens() {
        val defaults = VisualThemes.parseStyleJson(null)
        assertEquals("glass", defaults.chromeStyle)
        assertEquals("glass", defaults.headerChromeStyle)
        assertEquals("glass", defaults.playerChromeStyle)
        assertEquals("glass", defaults.bottomChromeStyle)
        assertEquals(18, defaults.headerGlassOpacity)
        assertEquals(16, defaults.headerGlassBlur)
        assertEquals(26, defaults.headerGlassBorder)
        assertEquals(100, defaults.headerGlassSheen)
        assertEquals(180, defaults.headerGlassSaturation)
        assertTrue(defaults.headerGlassPill)

        val custom = VisualThemes.parseStyleJson(
            """
            {
              "chromeStyle": "classic",
              "headerChromeStyle": "solid",
              "playerChromeStyle": "glass",
              "headerGlassOpacity": 150,
              "headerGlassBlur": 64,
              "headerGlassBorder": -10,
              "headerGlassSheen": 200,
              "headerGlassSaturation": 80,
              "headerGlassPill": false
            }
            """.trimIndent(),
        )
        assertEquals("classic", custom.chromeStyle)
        assertEquals("classic", custom.headerChromeStyle)
        assertEquals("glass", custom.playerChromeStyle)
        assertEquals("classic", custom.bottomChromeStyle)
        assertEquals(100, custom.headerGlassOpacity)
        assertEquals(56, custom.headerGlassBlur)
        assertEquals(0, custom.headerGlassBorder)
        assertEquals(150, custom.headerGlassSheen)
        assertEquals(80, custom.headerGlassSaturation)
        assertFalse(custom.headerGlassPill)

        val invalid = VisualThemes.parseStyleJson("""{"chromeStyle":"neon"}""")
        assertEquals("glass", invalid.chromeStyle)

        val hiddenNav = VisualThemes.parseStyleJson(
            """{"bottomChromeStyle":"classic","classicBottomBackdrop":"hidden","classicPlayerBackdrop":"hidden"}""",
        )
        assertEquals("hidden", hiddenNav.classicBottomBackdrop)
        assertEquals("translucent", hiddenNav.classicPlayerBackdrop)
    }

    @Test
    fun resolvePreservesSyncedCustomChameleonPaletteWhenCircadianIsEnabled() {
        val customJson = """
            {
              "name": "Chameleon Tint",
              "mode": "dark",
              "bg": "#111214",
              "surface": "#1a1b1f",
              "border": "#30333b",
              "text": "#f5f5f4",
              "muted": "#a8a29e",
              "accent": "#22c55e",
              "accentSecondary": "#16a34a"
            }
        """.trimIndent()
        val circadianStyleJson = """
            {
              "circadianEnabled": true,
              "circadianDayTheme": "matcha",
              "circadianNightTheme": "espresso",
              "circadianDayStartHour": 7,
              "circadianNightStartHour": 19,
              "chameleonMode": "full"
            }
        """.trimIndent()

        val resolvedDay = VisualThemes.resolve(
            id = "custom",
            customJson = customJson,
            styleJson = circadianStyleJson,
            hourOfDay = 12,
        )
        assertEquals("custom", resolvedDay.id)
        assertEquals(Color(0xFF22C55E), resolvedDay.accent)
        assertTrue(resolvedDay.style.circadianEnabled)

        val resolvedBuiltIn = VisualThemes.resolve(
            id = "warm-stone",
            customJson = null,
            styleJson = circadianStyleJson,
            hourOfDay = 12,
        )
        assertEquals("matcha", resolvedBuiltIn.id)
    }

    @Test
    fun applyChameleonTintIgnoresNeutralTransparentPaletteAndOfflineSheetDoesNotDoubleTint() {
        val baseFull = VisualThemes.resolve(
            id = "warm-stone",
            customJson = null,
            styleJson = """{"chameleonMode":"full"}""",
        )
        val baseAccent = VisualThemes.resolve(
            id = "warm-stone",
            customJson = null,
            styleJson = """{"chameleonMode":"accent"}""",
        )

        assertEquals(baseFull, VisualThemes.applyChameleonTint(baseFull, CoverAmbientPalette.Neutral))
        assertEquals(baseAccent, VisualThemes.applyChameleonTint(baseAccent, CoverAmbientPalette.Neutral))

        val realPalette = CoverAmbientPalette(
            primary = Color(0xFF1D4ED8),
            secondary = Color(0xFF0F766E),
            accent = Color(0xFFF59E0B),
            glow = Color(0xFF3B82F6),
        )
        val tinted = VisualThemes.applyChameleonTint(baseFull, realPalette)
        assertEquals(realPalette.accent, tinted.accent)
        assertFalse(tinted.bg == baseFull.bg)

        val offlineSheetSource = resolveUiSourceFile("OfflineNowPlayingSheet.kt").readText()
        assertFalse(
            "OfflineNowPlayingSheet should not re-apply applyChameleonTint on LocalVisualTheme.current",
            offlineSheetSource.contains("VisualThemes.applyChameleonTint("),
        )
        assertTrue(
            "OfflineNowPlayingSheet paletteCacheKey should include serverId to match MainActivity",
            offlineSheetSource.contains("\"\$serverId|\$id|\${bookDetail?.coverUrl.orEmpty()}\""),
        )
        assertTrue(
            "OfflineNowPlayingSheet should reset ambientPalette to Neutral when coverBitmap is null",
            offlineSheetSource.contains("value = CoverAmbientPalette.Neutral"),
        )
    }

    @Test
    fun resolvesCircadianTransitionsBetweenBuiltInAndSavedCustomThemes() {
        val lightCustomJson = """
            {
              "mode": "light",
              "bg": "#f7f4ef",
              "surface": "#ffffff",
              "border": "#dcd5c9",
              "text": "#1f1b16",
              "muted": "#6e655a",
              "accent": "#1d4ed8"
            }
        """.trimIndent()
        val circadianStyleJson = """
            {
              "circadianEnabled": true,
              "circadianDayTheme": "custom:sunlit-1",
              "circadianNightTheme": "dracula",
              "circadianDayStartHour": 7,
              "circadianNightStartHour": 20
            }
        """.trimIndent()

        // Starting from built-in night theme during daytime resolves saved custom:<id> theme
        val dayFromBuiltIn = VisualThemes.resolve(
            id = "dracula",
            customJson = lightCustomJson,
            styleJson = circadianStyleJson,
            hourOfDay = 12,
        )
        assertEquals("custom", dayFromBuiltIn.id)
        assertTrue(dayFromBuiltIn.isLight)
        assertEquals(Color(0xFFF7F4EF), dayFromBuiltIn.bg)

        // Starting from built-in theme during nighttime resolves built-in night theme
        val nightFromBuiltIn = VisualThemes.resolve(
            id = "warm-stone",
            customJson = lightCustomJson,
            styleJson = circadianStyleJson,
            hourOfDay = 22,
        )
        assertEquals("dracula", nightFromBuiltIn.id)
        assertFalse(nightFromBuiltIn.isLight)
    }
}

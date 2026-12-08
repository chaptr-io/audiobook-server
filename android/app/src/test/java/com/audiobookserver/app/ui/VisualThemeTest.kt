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
    fun rejectsMalformedCustomJsonAndFallsBackToOledBlack() {
        assertNull(VisualThemes.fromCustomJson("not-json"))
        assertNull(VisualThemes.fromCustomJson("""{"mode":"dark","bg":"bad"}"""))

        val resolved = VisualThemes.resolve("custom", "bad-json")
        assertEquals(VisualThemes.OledBlack.id, resolved.id)
    }

    @Test
    fun resolvesMidToneAndAdditionalLightThemes() {
        assertEquals(57, VisualThemes.ALL.size)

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
        assertEquals(VisualThemes.OledBlack.border, malformedResolved.border)
        assertEquals("default", malformedResolved.style.borders)
    }
}

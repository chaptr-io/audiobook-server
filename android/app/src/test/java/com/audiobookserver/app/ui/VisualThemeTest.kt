package com.audiobookserver.app.ui

import androidx.compose.ui.graphics.Color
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
}

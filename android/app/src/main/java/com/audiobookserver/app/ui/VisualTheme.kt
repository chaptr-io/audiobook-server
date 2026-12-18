package com.audiobookserver.app.ui

import androidx.compose.material3.ColorScheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@Serializable
data class VisualThemeStylePayload(
    val borders: String = "default",
    val borderStrength: Int = 100,
    val shadows: String = "default",
    val shadowStrength: Int = 100,
    val shadowTint: String = "default",
    val radius: String = "default",
    val ambientGlow: Int = 100,
    val chromeStyle: String = "glass",
    val headerChromeStyle: String? = null,
    val playerChromeStyle: String? = null,
    val bottomChromeStyle: String? = null,
    val classicPlayerBackdrop: String? = null,
    val classicBottomBackdrop: String? = null,
    val headerGlassOpacity: Int = 18,
    val headerGlassBlur: Int = 16,
    val headerGlassBorder: Int = 26,
    val headerGlassSheen: Int = 100,
    val headerGlassSaturation: Int = 180,
    val headerGlassPill: Boolean = true,
    val surfaceEffect: String = "auto",
    val surfaceEffectStrength: Int = 100,
    val chameleonMode: String = "off",
    val circadianEnabled: Boolean = false,
    val circadianDayTheme: String = "matcha",
    val circadianNightTheme: String = "espresso",
    val circadianDayStartHour: Int = 7,
    val circadianNightStartHour: Int = 19,
)

@Immutable
data class VisualThemeStyle(
    val borders: String = "default",
    val borderStrength: Int = 100,
    val shadows: String = "default",
    val shadowStrength: Int = 100,
    val shadowTint: String = "default",
    val radius: String = "default",
    val ambientGlow: Int = 100,
    val chromeStyle: String = "glass",
    val headerChromeStyle: String = "glass",
    val playerChromeStyle: String = "glass",
    val bottomChromeStyle: String = "glass",
    val classicPlayerBackdrop: String = "translucent",
    val classicBottomBackdrop: String = "translucent",
    val headerGlassOpacity: Int = 18,
    val headerGlassBlur: Int = 16,
    val headerGlassBorder: Int = 26,
    val headerGlassSheen: Int = 100,
    val headerGlassSaturation: Int = 180,
    val headerGlassPill: Boolean = true,
    val surfaceEffect: String = "auto",
    val surfaceEffectStrength: Int = 100,
    val chameleonMode: String = "off",
    val circadianEnabled: Boolean = false,
    val circadianDayTheme: String = "matcha",
    val circadianNightTheme: String = "espresso",
    val circadianDayStartHour: Int = 7,
    val circadianNightStartHour: Int = 19,
)

@Serializable
data class CustomVisualThemePayload(
    val mode: String,
    val bg: String,
    val surface: String,
    val border: String,
    val text: String,
    val muted: String,
    val accent: String,
    val accentSecondary: String? = null,
    val style: VisualThemeStylePayload? = null,
)

@Immutable
data class AppVisualTheme(
    val id: String,
    val isLight: Boolean,
    val bg: Color,
    val surface: Color,
    val surfaceElevated: Color,
    val border: Color,
    val text: Color,
    val textSecondary: Color,
    val muted: Color,
    val accent: Color,
    val onAccent: Color,
    val danger: Color,
    val accentSecondary: Color = VisualThemes.resolveSecondaryAccent(id, accent, isLight),
    val style: VisualThemeStyle = VisualThemeStyle(),
) {
    fun cornerRadiusDp(baseDp: Int): Dp = when (style.radius) {
        "sharp" -> (baseDp * 0.35f).dp
        "rounded" -> (baseDp * 1.35f).dp
        else -> baseDp.dp
    }

    fun toMaterialColorScheme(): ColorScheme = if (isLight) {
        lightColorScheme(
            primary = accent,
            onPrimary = onAccent,
            secondary = accentSecondary,
            background = bg,
            onBackground = text,
            surface = surface,
            onSurface = text,
            surfaceVariant = surfaceElevated,
            onSurfaceVariant = muted,
            outline = border,
            error = danger,
        )
    } else {
        darkColorScheme(
            primary = accent,
            onPrimary = onAccent,
            secondary = accentSecondary,
            background = bg,
            onBackground = text,
            surface = surface,
            onSurface = text,
            surfaceVariant = surfaceElevated,
            onSurfaceVariant = muted,
            outline = border,
            error = danger,
        )
    }
}

val LocalVisualTheme = staticCompositionLocalOf { VisualThemes.WarmStone }

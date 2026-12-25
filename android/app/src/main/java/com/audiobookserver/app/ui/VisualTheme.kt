package com.audiobookserver.app.ui

import androidx.compose.material3.ColorScheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.serialization.Serializable

@Serializable
data class VisualThemeStylePayload(
    val borders: String = "subtle",
    val borderStrength: Int? = null,
    val shadows: String = "subtle",
    val shadowStrength: Int? = null,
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
    val bottomGlassOpacity: Int? = null,
    val bottomGlassBlur: Int? = null,
    val bottomGlassBorder: Int? = null,
    val bottomGlassSheen: Int? = null,
    val bottomGlassSaturation: Int? = null,
    val playerGlassOpacity: Int? = null,
    val playerGlassBlur: Int? = null,
    val playerGlassBorder: Int? = null,
    val playerGlassSheen: Int? = null,
    val playerGlassSaturation: Int? = null,
    val floatingMobileChrome: Boolean = false,
    val floatingMobileChromeShape: String = "pill",
    val floatingMobileChromeCompact: Boolean = false,
    val navMenuBorder: Boolean = true,
    val playerShadow: Boolean = true,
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
    val borders: String = "subtle",
    val borderStrength: Int = 50,
    val shadows: String = "subtle",
    val shadowStrength: Int = 45,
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
    val bottomGlassOpacity: Int = 18,
    val bottomGlassBlur: Int = 16,
    val bottomGlassBorder: Int = 26,
    val bottomGlassSheen: Int = 100,
    val bottomGlassSaturation: Int = 180,
    val playerGlassOpacity: Int = 18,
    val playerGlassBlur: Int = 16,
    val playerGlassBorder: Int = 26,
    val playerGlassSheen: Int = 100,
    val playerGlassSaturation: Int = 180,
    val floatingMobileChrome: Boolean = false,
    val floatingMobileChromeShape: String = "pill",
    val floatingMobileChromeCompact: Boolean = false,
    val navMenuBorder: Boolean = true,
    val playerShadow: Boolean = true,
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
    val trackColor: Color = border,
    val text: Color,
    val textSecondary: Color,
    val muted: Color,
    val accent: Color,
    val onAccent: Color,
    val danger: Color,
    val onDanger: Color = Color(0xFFFFFFFF),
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

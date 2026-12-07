package com.audiobookserver.app.ui

import androidx.compose.material3.ColorScheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.luminance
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
    val style: VisualThemeStyle = VisualThemeStyle(),
) {
    fun toMaterialColorScheme(): ColorScheme = if (isLight) {
        lightColorScheme(
            primary = accent,
            onPrimary = onAccent,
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

object VisualThemes {
    const val DEFAULT_ID = "oled-black"

    val OledBlack = AppVisualTheme(
        id = "oled-black",
        isLight = false,
        bg = Color(0xFF000000),
        surface = Color(0xFF0E0E10),
        surfaceElevated = Color(0xFF18181B),
        border = Color(0xFF232327),
        text = Color(0xFFFAFAFA),
        textSecondary = Color(0xFFD4D4D8),
        muted = Color(0xFFA1A1AA),
        accent = Color(0xFFFBBF24),
        onAccent = Color(0xFF0C0A09),
        danger = Color(0xFFF87171),
    )

    val WarmStone = AppVisualTheme(
        id = "warm-stone",
        isLight = false,
        bg = Color(0xFF0C0A09),
        surface = Color(0xFF1C1917),
        surfaceElevated = Color(0xFF262220),
        border = Color(0xFF292524),
        text = Color(0xFFF5F5F4),
        textSecondary = Color(0xFFD6D3D1),
        muted = Color(0xFFA8A29E),
        accent = Color(0xFFF59E0B),
        onAccent = Color(0xFF0C0A09),
        danger = Color(0xFFF87171),
    )

    val Graphite = AppVisualTheme(
        id = "graphite",
        isLight = false,
        bg = Color(0xFF121214),
        surface = Color(0xFF1B1B1F),
        surfaceElevated = Color(0xFF25252B),
        border = Color(0xFF2C2C32),
        text = Color(0xFFF4F4F5),
        textSecondary = Color(0xFFD4D4D8),
        muted = Color(0xFFA1A1AA),
        accent = Color(0xFFD4D4D8),
        onAccent = Color(0xFF121214),
        danger = Color(0xFFF87171),
    )

    val Gunmetal = AppVisualTheme(
        id = "gunmetal",
        isLight = false,
        bg = Color(0xFF16191D),
        surface = Color(0xFF20252B),
        surfaceElevated = Color(0xFF2A3139),
        border = Color(0xFF313842),
        text = Color(0xFFF1F5F9),
        textSecondary = Color(0xFFCBD5E1),
        muted = Color(0xFF9AA4B2),
        accent = Color(0xFF93C5FD),
        onAccent = Color(0xFF0F172A),
        danger = Color(0xFFF87171),
    )

    val AshAmber = AppVisualTheme(
        id = "ash-amber",
        isLight = false,
        bg = Color(0xFF1C1D20),
        surface = Color(0xFF27292E),
        surfaceElevated = Color(0xFF32353C),
        border = Color(0xFF3A3D45),
        text = Color(0xFFF3F4F6),
        textSecondary = Color(0xFFD1D5DB),
        muted = Color(0xFFA1A7B3),
        accent = Color(0xFFF59E0B),
        onAccent = Color(0xFF1C1D20),
        danger = Color(0xFFF87171),
    )

    val MidnightBlue = AppVisualTheme(
        id = "midnight-blue",
        isLight = false,
        bg = Color(0xFF070D19),
        surface = Color(0xFF0F172A),
        surfaceElevated = Color(0xFF18243E),
        border = Color(0xFF1E293B),
        text = Color(0xFFF1F5F9),
        textSecondary = Color(0xFFCBD5E1),
        muted = Color(0xFF94A3B8),
        accent = Color(0xFF38BDF8),
        onAccent = Color(0xFF070D19),
        danger = Color(0xFFF87171),
    )

    val DeepForest = AppVisualTheme(
        id = "deep-forest",
        isLight = false,
        bg = Color(0xFF07110D),
        surface = Color(0xFF0E1D17),
        surfaceElevated = Color(0xFF162B22),
        border = Color(0xFF1B3128),
        text = Color(0xFFECFDF5),
        textSecondary = Color(0xFFC6E5D7),
        muted = Color(0xFF8FB3A4),
        accent = Color(0xFF34D399),
        onAccent = Color(0xFF07110D),
        danger = Color(0xFFF87171),
    )

    val NordicFrost = AppVisualTheme(
        id = "nordic-frost",
        isLight = false,
        bg = Color(0xFF141923),
        surface = Color(0xFF1E2533),
        surfaceElevated = Color(0xFF283144),
        border = Color(0xFF2E384B),
        text = Color(0xFFECEFF4),
        textSecondary = Color(0xFFCBD5E1),
        muted = Color(0xFF9AA8BE),
        accent = Color(0xFF88C0D0),
        onAccent = Color(0xFF141923),
        danger = Color(0xFFF87171),
    )

    val VelvetPlum = AppVisualTheme(
        id = "velvet-plum",
        isLight = false,
        bg = Color(0xFF110B18),
        surface = Color(0xFF1C1227),
        surfaceElevated = Color(0xFF271A36),
        border = Color(0xFF312042),
        text = Color(0xFFF5F0FF),
        textSecondary = Color(0xFFD8C8EE),
        muted = Color(0xFFAD9CC4),
        accent = Color(0xFFC084FC),
        onAccent = Color(0xFF110B18),
        danger = Color(0xFFF87171),
    )

    val CrimsonStudy = AppVisualTheme(
        id = "crimson-study",
        isLight = false,
        bg = Color(0xFF140B0C),
        surface = Color(0xFF211315),
        surfaceElevated = Color(0xFF2E1B1E),
        border = Color(0xFF382024),
        text = Color(0xFFFDF2F4),
        textSecondary = Color(0xFFE5CDD1),
        muted = Color(0xFFBFA0A5),
        accent = Color(0xFFFB7185),
        onAccent = Color(0xFF140B0C),
        danger = Color(0xFFFCA5A5),
    )

    val SunsetCopper = AppVisualTheme(
        id = "sunset-copper",
        isLight = false,
        bg = Color(0xFF120E0B),
        surface = Color(0xFF1F1712),
        surfaceElevated = Color(0xFF2C211A),
        border = Color(0xFF36281F),
        text = Color(0xFFFCF6F0),
        textSecondary = Color(0xFFE2D2C4),
        muted = Color(0xFFBBA696),
        accent = Color(0xFFFB923C),
        onAccent = Color(0xFF120E0B),
        danger = Color(0xFFF87171),
    )

    val SlateDusk = AppVisualTheme(
        id = "slate-dusk",
        isLight = false,
        bg = Color(0xFF262B36),
        surface = Color(0xFF313746),
        surfaceElevated = Color(0xFF3C4456),
        border = Color(0xFF444C60),
        text = Color(0xFFF1F5F9),
        textSecondary = Color(0xFFDDE4EF),
        muted = Color(0xFFAEB7C9),
        accent = Color(0xFF818CF8),
        onAccent = Color(0xFF1E1B4B),
        danger = Color(0xFFF87171),
    )

    val WarmTaupe = AppVisualTheme(
        id = "warm-taupe",
        isLight = false,
        bg = Color(0xFF2C2623),
        surface = Color(0xFF38302C),
        surfaceElevated = Color(0xFF453B36),
        border = Color(0xFF4E433D),
        text = Color(0xFFF5F0EB),
        textSecondary = Color(0xFFE5DCD4),
        muted = Color(0xFFBFB2A8),
        accent = Color(0xFFEAB308),
        onAccent = Color(0xFF2C2623),
        danger = Color(0xFFF87171),
    )

    val Overcast = AppVisualTheme(
        id = "overcast",
        isLight = true,
        bg = Color(0xFFDCE1E8),
        surface = Color(0xFFE8ECF1),
        surfaceElevated = Color(0xFFD0D7E0),
        border = Color(0xFFC2CBD6),
        text = Color(0xFF161F2C),
        textSecondary = Color(0xFF283446),
        muted = Color(0xFF4D5B6E),
        accent = Color(0xFF2563EB),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val Sandstone = AppVisualTheme(
        id = "sandstone",
        isLight = true,
        bg = Color(0xFFE5DDD0),
        surface = Color(0xFFEFE9DF),
        surfaceElevated = Color(0xFFD9CFBF),
        border = Color(0xFFCDC2B0),
        text = Color(0xFF272018),
        textSecondary = Color(0xFF3A3127),
        muted = Color(0xFF5F5446),
        accent = Color(0xFFC2410C),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val WarmPaper = AppVisualTheme(
        id = "warm-paper",
        isLight = true,
        bg = Color(0xFFF7F2E8),
        surface = Color(0xFFFFFCF7),
        surfaceElevated = Color(0xFFF0E8DA),
        border = Color(0xFFDFD6C5),
        text = Color(0xFF29231D),
        textSecondary = Color(0xFF4B4239),
        muted = Color(0xFF6E6459),
        accent = Color(0xFFB45309),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val CleanLight = AppVisualTheme(
        id = "clean-light",
        isLight = true,
        bg = Color(0xFFF4F6FA),
        surface = Color(0xFFFFFFFF),
        surfaceElevated = Color(0xFFEAEFF6),
        border = Color(0xFFDBE2EC),
        text = Color(0xFF0F172A),
        textSecondary = Color(0xFF334155),
        muted = Color(0xFF64748B),
        accent = Color(0xFF2563EB),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val SageMist = AppVisualTheme(
        id = "sage-mist",
        isLight = true,
        bg = Color(0xFFF1F5F2),
        surface = Color(0xFFFBFDFB),
        surfaceElevated = Color(0xFFE5ECE7),
        border = Color(0xFFD3DFD7),
        text = Color(0xFF13241D),
        textSecondary = Color(0xFF2E473C),
        muted = Color(0xFF536D61),
        accent = Color(0xFF0F766E),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val RoseQuartz = AppVisualTheme(
        id = "rose-quartz",
        isLight = true,
        bg = Color(0xFFFAF3F4),
        surface = Color(0xFFFFFCFD),
        surfaceElevated = Color(0xFFF3E5E8),
        border = Color(0xFFE6D3D7),
        text = Color(0xFF2B171D),
        textSecondary = Color(0xFF52323B),
        muted = Color(0xFF7A5C65),
        accent = Color(0xFFBE185D),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val LavenderCloud = AppVisualTheme(
        id = "lavender-cloud",
        isLight = true,
        bg = Color(0xFFF4F1FA),
        surface = Color(0xFFFCFAFF),
        surfaceElevated = Color(0xFFEAE3F5),
        border = Color(0xFFDDD6EE),
        text = Color(0xFF211833),
        textSecondary = Color(0xFF35294C),
        muted = Color(0xFF62567C),
        accent = Color(0xFF7C3AED),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val CoastalBreeze = AppVisualTheme(
        id = "coastal-breeze",
        isLight = true,
        bg = Color(0xFFEFF6F9),
        surface = Color(0xFFF9FDFF),
        surfaceElevated = Color(0xFFE0EEF4),
        border = Color(0xFFCFE2EB),
        text = Color(0xFF0F2530),
        textSecondary = Color(0xFF1E3B4A),
        muted = Color(0xFF4B6B7A),
        accent = Color(0xFF0284C7),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val SolarizedCream = AppVisualTheme(
        id = "solarized-cream",
        isLight = true,
        bg = Color(0xFFF5EEDC),
        surface = Color(0xFFFDF8EB),
        surfaceElevated = Color(0xFFEBE2CA),
        border = Color(0xFFDFD5BC),
        text = Color(0xFF223036),
        textSecondary = Color(0xFF34444B),
        muted = Color(0xFF5E6D73),
        accent = Color(0xFF0D9488),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val NordicSnow = AppVisualTheme(
        id = "nordic-snow",
        isLight = true,
        bg = Color(0xFFEEF1F6),
        surface = Color(0xFFF8FAFC),
        surfaceElevated = Color(0xFFE2E8F0),
        border = Color(0xFFD3DCE8),
        text = Color(0xFF1E293B),
        textSecondary = Color(0xFF334155),
        muted = Color(0xFF55657D),
        accent = Color(0xFF3B82F6),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val Dracula = AppVisualTheme(
        id = "dracula",
        isLight = false,
        bg = Color(0xFF282A36),
        surface = Color(0xFF313442),
        surfaceElevated = Color(0xFF3B3F51),
        border = Color(0xFF44475A),
        text = Color(0xFFF8F8F2),
        textSecondary = Color(0xFFD9DBE4),
        muted = Color(0xFF909CC2),
        accent = Color(0xFFBD93F9),
        onAccent = Color(0xFF1E1B2E),
        danger = Color(0xFFFF5555),
    )

    val TokyoNight = AppVisualTheme(
        id = "tokyo-night",
        isLight = false,
        bg = Color(0xFF1A1B26),
        surface = Color(0xFF24283B),
        surfaceElevated = Color(0xFF2F354D),
        border = Color(0xFF3B4261),
        text = Color(0xFFC0CAF5),
        textSecondary = Color(0xFFA9B4E0),
        muted = Color(0xFF828BB8),
        accent = Color(0xFF7AA2F7),
        onAccent = Color(0xFF151724),
        danger = Color(0xFFF7768E),
    )

    val CatppuccinMocha = AppVisualTheme(
        id = "catppuccin-mocha",
        isLight = false,
        bg = Color(0xFF1E1E2E),
        surface = Color(0xFF2A2A3C),
        surfaceElevated = Color(0xFF36364D),
        border = Color(0xFF45475A),
        text = Color(0xFFCDD6F4),
        textSecondary = Color(0xFFBAC2DE),
        muted = Color(0xFF9399B2),
        accent = Color(0xFFCBA6F7),
        onAccent = Color(0xFF1E1E2E),
        danger = Color(0xFFF38BA8),
    )

    val GruvboxDark = AppVisualTheme(
        id = "gruvbox-dark",
        isLight = false,
        bg = Color(0xFF282828),
        surface = Color(0xFF32302F),
        surfaceElevated = Color(0xFF3C3836),
        border = Color(0xFF504945),
        text = Color(0xFFEBDBB2),
        textSecondary = Color(0xFFD5C4A1),
        muted = Color(0xFFA89984),
        accent = Color(0xFFFABD2F),
        onAccent = Color(0xFF282828),
        danger = Color(0xFFFB4934),
    )

    val OneDark = AppVisualTheme(
        id = "one-dark",
        isLight = false,
        bg = Color(0xFF21252B),
        surface = Color(0xFF282C34),
        surfaceElevated = Color(0xFF323742),
        border = Color(0xFF3E4451),
        text = Color(0xFFD7DAE0),
        textSecondary = Color(0xFFBFC5D0),
        muted = Color(0xFF8B929E),
        accent = Color(0xFF61AFEF),
        onAccent = Color(0xFF181C22),
        danger = Color(0xFFE06C75),
    )

    val MonokaiPro = AppVisualTheme(
        id = "monokai-pro",
        isLight = false,
        bg = Color(0xFF221F22),
        surface = Color(0xFF2D2A2E),
        surfaceElevated = Color(0xFF3A363B),
        border = Color(0xFF49464B),
        text = Color(0xFFFCFCFA),
        textSecondary = Color(0xFFDFDEDC),
        muted = Color(0xFF9E9B9E),
        accent = Color(0xFFFFD866),
        onAccent = Color(0xFF221F22),
        danger = Color(0xFFFF6188),
    )

    val SolarizedDark = AppVisualTheme(
        id = "solarized-dark",
        isLight = false,
        bg = Color(0xFF002B36),
        surface = Color(0xFF073642),
        surfaceElevated = Color(0xFF0E414E),
        border = Color(0xFF1A4B57),
        text = Color(0xFFEEE8D5),
        textSecondary = Color(0xFFCFD2C3),
        muted = Color(0xFF93A1A1),
        accent = Color(0xFF2AA198),
        onAccent = Color(0xFF002B36),
        danger = Color(0xFFDC322F),
    )

    val GithubDark = AppVisualTheme(
        id = "github-dark",
        isLight = false,
        bg = Color(0xFF0D1117),
        surface = Color(0xFF161B22),
        surfaceElevated = Color(0xFF21262D),
        border = Color(0xFF30363D),
        text = Color(0xFFE6EDF3),
        textSecondary = Color(0xFFC9D1D9),
        muted = Color(0xFF8B949E),
        accent = Color(0xFF58A6FF),
        onAccent = Color(0xFF0D1117),
        danger = Color(0xFFF85149),
    )

    val RosePine = AppVisualTheme(
        id = "rose-pine",
        isLight = false,
        bg = Color(0xFF191724),
        surface = Color(0xFF1F1D2E),
        surfaceElevated = Color(0xFF2A273F),
        border = Color(0xFF393552),
        text = Color(0xFFE0DEF4),
        textSecondary = Color(0xFFC7C4DC),
        muted = Color(0xFF908CAA),
        accent = Color(0xFFEBBCBA),
        onAccent = Color(0xFF191724),
        danger = Color(0xFFEB6F92),
    )

    val Kanagawa = AppVisualTheme(
        id = "kanagawa",
        isLight = false,
        bg = Color(0xFF1F1F28),
        surface = Color(0xFF2A2A37),
        surfaceElevated = Color(0xFF333343),
        border = Color(0xFF363646),
        text = Color(0xFFDCD7BA),
        textSecondary = Color(0xFFC5BFB4),
        muted = Color(0xFF938AA9),
        accent = Color(0xFF7E9CD8),
        onAccent = Color(0xFF1F1F28),
        danger = Color(0xFFE82424),
    )

    val VscodeDark = AppVisualTheme(
        id = "vscode-dark",
        isLight = false,
        bg = Color(0xFF181818),
        surface = Color(0xFF1F1F1F),
        surfaceElevated = Color(0xFF2B2B2B),
        border = Color(0xFF3C3C3C),
        text = Color(0xFFD4D4D4),
        textSecondary = Color(0xFFC2C2C2),
        muted = Color(0xFF9D9D9D),
        accent = Color(0xFF3794FF),
        onAccent = Color(0xFF0B192C),
        danger = Color(0xFFF14C4C),
    )

    val PhosphorTerminal = AppVisualTheme(
        id = "phosphor-terminal",
        isLight = false,
        bg = Color(0xFF080C08),
        surface = Color(0xFF0F170F),
        surfaceElevated = Color(0xFF162416),
        border = Color(0xFF1E331E),
        text = Color(0xFFD8F5D8),
        textSecondary = Color(0xFFB8DFB8),
        muted = Color(0xFF78A878),
        accent = Color(0xFF33FF66),
        onAccent = Color(0xFF051A09),
        danger = Color(0xFFFF6B6B),
    )

    val CatppuccinLatte = AppVisualTheme(
        id = "catppuccin-latte",
        isLight = true,
        bg = Color(0xFFEFF1F5),
        surface = Color(0xFFF8F9FC),
        surfaceElevated = Color(0xFFE6E9EF),
        border = Color(0xFFCCD0DA),
        text = Color(0xFF4C4F69),
        textSecondary = Color(0xFF575B74),
        muted = Color(0xFF6C6F85),
        accent = Color(0xFF8839EF),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFD20F39),
    )

    val GruvboxLight = AppVisualTheme(
        id = "gruvbox-light",
        isLight = true,
        bg = Color(0xFFF2E5BC),
        surface = Color(0xFFFBF1C7),
        surfaceElevated = Color(0xFFEBDBB2),
        border = Color(0xFFD5C4A1),
        text = Color(0xFF3C3836),
        textSecondary = Color(0xFF4A4542),
        muted = Color(0xFF665C54),
        accent = Color(0xFFD65D0E),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFCC241D),
    )

    val GithubLight = AppVisualTheme(
        id = "github-light",
        isLight = true,
        bg = Color(0xFFF6F8FA),
        surface = Color(0xFFFFFFFF),
        surfaceElevated = Color(0xFFEAEEF2),
        border = Color(0xFFD0D7DE),
        text = Color(0xFF1F2328),
        textSecondary = Color(0xFF32383F),
        muted = Color(0xFF656D76),
        accent = Color(0xFF0969DA),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFCF222E),
    )

    val RosePineDawn = AppVisualTheme(
        id = "rose-pine-dawn",
        isLight = true,
        bg = Color(0xFFFAF4ED),
        surface = Color(0xFFFFFAF3),
        surfaceElevated = Color(0xFFF2E9E1),
        border = Color(0xFFDFDAD9),
        text = Color(0xFF575279),
        textSecondary = Color(0xFF625D82),
        muted = Color(0xFF797593),
        accent = Color(0xFFB4637A),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFB4637A),
    )

    val ALL: List<AppVisualTheme> = listOf(
        OledBlack,
        WarmStone,
        Graphite,
        Gunmetal,
        AshAmber,
        MidnightBlue,
        DeepForest,
        NordicFrost,
        VelvetPlum,
        CrimsonStudy,
        SunsetCopper,
        SlateDusk,
        WarmTaupe,
        Overcast,
        Sandstone,
        WarmPaper,
        CleanLight,
        SageMist,
        RoseQuartz,
        LavenderCloud,
        CoastalBreeze,
        SolarizedCream,
        NordicSnow,
        Dracula,
        TokyoNight,
        CatppuccinMocha,
        GruvboxDark,
        OneDark,
        MonokaiPro,
        SolarizedDark,
        GithubDark,
        RosePine,
        Kanagawa,
        VscodeDark,
        PhosphorTerminal,
        CatppuccinLatte,
        GruvboxLight,
        GithubLight,
        RosePineDawn,
    )

    private val byId: Map<String, AppVisualTheme> = ALL.associateBy { it.id }

    private val customJsonParser = Json { ignoreUnknownKeys = true }

    private fun parseHexColor(raw: String): Color? {
        val trimmed = raw.trim()
        if (!trimmed.matches(Regex("^#[0-9a-fA-F]{6}$"))) return null
        val rgb = trimmed.substring(1).toLongOrNull(16) ?: return null
        return Color(0xFF000000L or rgb)
    }

    fun fromCustomJson(rawJson: String?): AppVisualTheme? {
        if (rawJson.isNullOrBlank()) return null
        val payload = runCatching {
            customJsonParser.decodeFromString<CustomVisualThemePayload>(rawJson)
        }.getOrNull() ?: return null
        val isLight = when (payload.mode.trim().lowercase()) {
            "light" -> true
            "dark" -> false
            else -> return null
        }
        val bg = parseHexColor(payload.bg) ?: return null
        val surface = parseHexColor(payload.surface) ?: return null
        val border = parseHexColor(payload.border) ?: return null
        val text = parseHexColor(payload.text) ?: return null
        val muted = parseHexColor(payload.muted) ?: return null
        val accent = parseHexColor(payload.accent) ?: return null

        val surfaceElevated = if (isLight) {
            lerp(surface, border, 0.35f)
        } else {
            lerp(surface, text, 0.08f)
        }
        val textSecondary = lerp(text, muted, 0.45f)
        val onAccent = if (accent.luminance() > 0.42f) {
            Color(0xFF0C0A09)
        } else {
            Color(0xFFFFFFFF)
        }
        val danger = if (isLight) Color(0xFFDC2626) else Color(0xFFF87171)

        return AppVisualTheme(
            id = "custom",
            isLight = isLight,
            bg = bg,
            surface = surface,
            surfaceElevated = surfaceElevated,
            border = border,
            text = text,
            textSecondary = textSecondary,
            muted = muted,
            accent = accent,
            onAccent = onAccent,
            danger = danger,
        )
    }

    fun parseStyleJson(rawJson: String?): VisualThemeStyle {
        if (rawJson.isNullOrBlank()) return VisualThemeStyle()
        val payload = runCatching {
            customJsonParser.decodeFromString<VisualThemeStylePayload>(rawJson)
        }.getOrNull() ?: return VisualThemeStyle()
        val borders = when (payload.borders.trim().lowercase()) {
            "default", "subtle", "minimal", "none" -> payload.borders.trim().lowercase()
            else -> "default"
        }
        val shadows = when (payload.shadows.trim().lowercase()) {
            "none", "subtle", "default", "dramatic" -> payload.shadows.trim().lowercase()
            else -> "default"
        }
        val radius = when (payload.radius.trim().lowercase()) {
            "sharp", "default", "rounded" -> payload.radius.trim().lowercase()
            else -> "default"
        }
        val shadowTintRaw = payload.shadowTint.trim().lowercase()
        val shadowTint = when {
            shadowTintRaw == "default" || shadowTintRaw == "accent" -> shadowTintRaw
            shadowTintRaw.matches(Regex("^#[0-9a-f]{6}$")) -> shadowTintRaw
            else -> "default"
        }
        return VisualThemeStyle(
            borders = borders,
            borderStrength = payload.borderStrength.coerceIn(0, 150),
            shadows = shadows,
            shadowStrength = payload.shadowStrength.coerceIn(0, 200),
            shadowTint = shadowTint,
            radius = radius,
            ambientGlow = payload.ambientGlow.coerceIn(0, 150),
        )
    }

    fun applyStyle(base: AppVisualTheme, style: VisualThemeStyle): AppVisualTheme {
        val effectiveBorder = when {
            style.borders == "none" || style.borderStrength <= 0 -> Color.Transparent
            style.borders == "minimal" -> Color.Transparent
            style.borderStrength < 100 ->
                base.border.copy(alpha = (style.borderStrength / 100f).coerceIn(0.1f, 1f))
            style.borderStrength > 100 ->
                lerp(base.border, base.muted, ((style.borderStrength - 100) / 100f).coerceIn(0f, 0.6f))
            else -> base.border
        }
        return base.copy(border = effectiveBorder, style = style)
    }

    fun fromId(id: String?): AppVisualTheme =
        byId[id?.trim()?.lowercase()] ?: OledBlack

    fun resolve(id: String?, customJson: String?, styleJson: String? = null): AppVisualTheme {
        val normalized = id?.trim()?.lowercase()
        val base = if (normalized == "custom") {
            fromCustomJson(customJson) ?: OledBlack
        } else {
            fromId(normalized)
        }
        val style = parseStyleJson(styleJson)
        return applyStyle(base, style)
    }
}

val LocalVisualTheme = staticCompositionLocalOf { VisualThemes.OledBlack }

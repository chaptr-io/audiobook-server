package com.audiobookserver.app.ui

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.luminance
import kotlinx.serialization.json.Json

object VisualThemes {
    const val DEFAULT_ID = "warm-stone"
    const val DEFAULT_LIGHT_ID = "teenage-op1"

    val DUOTONE_SECONDARY_ACCENTS: Map<String, Color> = mapOf(
        "synthwave-84" to Color(0xFF36F9F6),
        "cyberpunk" to Color(0xFF00F0FF),
        "vaporwave" to Color(0xFF0E7490),
        "lcars" to Color(0xFFCC99FF),
        "nostromo" to Color(0xFF34D399),
        "risograph" to Color(0xFF2563EB),
        "blueprint" to Color(0xFFFBBF24),
        "arrakis" to Color(0xFFE08E45),
        "teenage-op1" to Color(0xFF0284C7),
        "walkman-sport" to Color(0xFF2563EB),
        "hifi-vinyl" to Color(0xFF4ADE80),
        "manuscript" to Color(0xFF9A6B16),
        "ghibli-meadow" to Color(0xFF3B82F6),
        "kyoto-dusk" to Color(0xFFF5B041),
        "dracula" to Color(0xFF8BE9FD),
        "tokyo-night" to Color(0xFFBB9AF7),
        "catppuccin-mocha" to Color(0xFF94E2D5),
        "gruvbox-dark" to Color(0xFF8EC07C),
        "nord" to Color(0xFFA3BE8C),
        "monokai-pro" to Color(0xFF78DCE8),
        "cupertino-light" to Color(0xFF00838F),
        "cupertino-dark" to Color(0xFF64D2FF),
        "space-black" to Color(0xFF5AC8FA),
        "mac-aqua" to Color(0xFF008B8B),
        "ipod-classic" to Color(0xFF0F766E),
        "mac-classic" to Color(0xFFB45309),
        "paperback" to Color(0xFF1D4ED8),
        "art-deco" to Color(0xFF38BDF8),
        "bauhaus" to Color(0xFF1D4ED8),
        "braun" to Color(0xFF15803D),
        "thinkpad" to Color(0xFF38BDF8),
        "analog-synth" to Color(0xFFEF4444),
        "nothing-glyph" to Color(0xFFE4E4E7),
        "night-vision" to Color(0xFF991B1B),
        "fireside" to Color(0xFFEAB308),
        "aurora" to Color(0xFFA78BFA),
        "rainy-cafe" to Color(0xFF60A5FA),
        "win95" to Color(0xFF008080),
        "commodore" to Color(0xFFFBBF24),
        "teletext" to Color(0xFF22D3EE),
        "flexoki-dark" to Color(0xFF3AA99F),
        "tokyo-night-day" to Color(0xFF9854F1),
        "fog" to Color(0xFF64748B),
        "concrete" to Color(0xFF6B6B66),
        "pewter" to Color(0xFF94A3B8),
        "basalt" to Color(0xFFC2A878),
        "oat-milk" to Color(0xFF6B705C),
        "caramel-latte" to Color(0xFF7F5539),
        "kraft-paper" to Color(0xFF4A5D4E),
        "mocha-suede" to Color(0xFFC28562),
        "sepia" to Color(0xFF5C6B4D),
        "mushroom" to Color(0xFF5B6D5B),
        "chai-cream" to Color(0xFF3F6212),
        "biscuit" to Color(0xFF4D6B53),
        "adobe-clay" to Color(0xFF2F5D62),
        "safari-khaki" to Color(0xFF7C5C38),
        "raw-linen" to Color(0xFF7C5E3C),
        "toffee" to Color(0xFF3D5A4C),
        "almond-milk" to Color(0xFF8A6544),
        "starlight" to Color(0xFF4A607A),
        "natural-titanium" to Color(0xFF786855),
        "desert-titanium" to Color(0xFF4B6475),
        "space-gray" to Color(0xFF64D2FF),
        "midnight-aluminum" to Color(0xFF818CF8),
        "bondi-blue" to Color(0xFF3B5998),
    )

    fun deriveSecondaryAccent(accent: Color, isLight: Boolean): Color {
        val r = accent.red
        val g = accent.green
        val b = accent.blue
        val max = maxOf(r, g, b)
        val min = minOf(r, g, b)
        val d = max - min
        var h = 0f
        val l = (max + min) / 2f
        val s = if (d == 0f) 0f else d / (1f - kotlin.math.abs(2f * l - 1f))
        if (d != 0f) {
            h = when (max) {
                r -> ((g - b) / d + if (g < b) 6f else 0f) / 6f
                g -> ((b - r) / d + 2f) / 6f
                else -> ((r - g) / d + 4f) / 6f
            }
        }
        val nextH = (h + 0.14f) % 1f // +50deg harmonious companion hue
        val nextS = if (s < 0.08f) 0.12f else s.coerceIn(0.35f, 0.85f)
        val nextL = if (isLight) l.coerceIn(0.32f, 0.46f) else l.coerceIn(0.56f, 0.72f)
        val q = if (nextL < 0.5f) nextL * (1f + nextS) else nextL + nextS - nextL * nextS
        val p = 2f * nextL - q
        fun hue2rgb(tRaw: Float): Float {
            var t = tRaw
            if (t < 0f) t += 1f
            if (t > 1f) t -= 1f
            return when {
                t < 1f / 6f -> p + (q - p) * 6f * t
                t < 1f / 2f -> q
                t < 2f / 3f -> p + (q - p) * (2f / 3f - t) * 6f
                else -> p
            }
        }
        return Color(
            red = hue2rgb(nextH + 1f / 3f).coerceIn(0f, 1f),
            green = hue2rgb(nextH).coerceIn(0f, 1f),
            blue = hue2rgb(nextH - 1f / 3f).coerceIn(0f, 1f),
            alpha = 1f,
        )
    }

    fun resolveSecondaryAccent(id: String, accent: Color, isLight: Boolean): Color =
        DUOTONE_SECONDARY_ACCENTS[id] ?: deriveSecondaryAccent(accent, isLight)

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

    val Synthwave84 = AppVisualTheme(
        id = "synthwave-84",
        isLight = false,
        bg = Color(0xFF1A102B),
        surface = Color(0xFF26173E),
        surfaceElevated = Color(0xFF311E50),
        border = Color(0xFF3D2661),
        text = Color(0xFFF5EBFF),
        textSecondary = Color(0xFFD5C3EC),
        muted = Color(0xFFB59CD6),
        accent = Color(0xFFFF2E97),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFF87171),
    )

    val Cyberpunk = AppVisualTheme(
        id = "cyberpunk",
        isLight = false,
        bg = Color(0xFF0B0C14),
        surface = Color(0xFF151726),
        surfaceElevated = Color(0xFF1F2238),
        border = Color(0xFF2B2F4A),
        text = Color(0xFFF2F5FF),
        textSecondary = Color(0xFFC3C9E2),
        muted = Color(0xFF949DC2),
        accent = Color(0xFFFCEE0A),
        onAccent = Color(0xFF0B0C14),
        danger = Color(0xFFF87171),
    )

    val PipboyAmber = AppVisualTheme(
        id = "pipboy-amber",
        isLight = false,
        bg = Color(0xFF120D05),
        surface = Color(0xFF1C1408),
        surfaceElevated = Color(0xFF291D0B),
        border = Color(0xFF3B290F),
        text = Color(0xFFFFCF70),
        textSecondary = Color(0xFFDCAA53),
        muted = Color(0xFFB88635),
        accent = Color(0xFFFFB000),
        onAccent = Color(0xFF120D05),
        danger = Color(0xFFF87171),
    )

    val Matrix = AppVisualTheme(
        id = "matrix",
        isLight = false,
        bg = Color(0xFF030804),
        surface = Color(0xFF09140B),
        surfaceElevated = Color(0xFF102214),
        border = Color(0xFF17361D),
        text = Color(0xFFD4FFE0),
        textSecondary = Color(0xFF9DDCAE),
        muted = Color(0xFF66B87A),
        accent = Color(0xFF00FF41),
        onAccent = Color(0xFF030804),
        danger = Color(0xFFF87171),
    )

    val GameboyDmg = AppVisualTheme(
        id = "gameboy-dmg",
        isLight = true,
        bg = Color(0xFFCADC9F),
        surface = Color(0xFFD7E6B3),
        surfaceElevated = Color(0xFFC0D492),
        border = Color(0xFF8BAC0F),
        text = Color(0xFF0F380F),
        textSecondary = Color(0xFF1F4D1F),
        muted = Color(0xFF306230),
        accent = Color(0xFF306230),
        onAccent = Color(0xFFF3F8E4),
        danger = Color(0xFFDC2626),
    )

    val Vaporwave = AppVisualTheme(
        id = "vaporwave",
        isLight = true,
        bg = Color(0xFFF7ECFF),
        surface = Color(0xFFFFF7FF),
        surfaceElevated = Color(0xFFF2E2FA),
        border = Color(0xFFE2C4F5),
        text = Color(0xFF2D1B4E),
        textSecondary = Color(0xFF4E3774),
        muted = Color(0xFF6E5299),
        accent = Color(0xFFFF4DA6),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val Espresso = AppVisualTheme(
        id = "espresso",
        isLight = false,
        bg = Color(0xFF140E0B),
        surface = Color(0xFF211813),
        surfaceElevated = Color(0xFF2C2019),
        border = Color(0xFF382921),
        text = Color(0xFFF5EBE4),
        textSecondary = Color(0xFFD3C2B7),
        muted = Color(0xFFB0998B),
        accent = Color(0xFFD99B52),
        onAccent = Color(0xFF140E0B),
        danger = Color(0xFFF87171),
    )

    val KyotoDusk = AppVisualTheme(
        id = "kyoto-dusk",
        isLight = false,
        bg = Color(0xFF12131F),
        surface = Color(0xFF1C1E30),
        surfaceElevated = Color(0xFF252840),
        border = Color(0xFF2E324D),
        text = Color(0xFFF2F0EC),
        textSecondary = Color(0xFFC7C7D2),
        muted = Color(0xFF9B9DB8),
        accent = Color(0xFFE85D4A),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFF87171),
    )

    val OceanAbyss = AppVisualTheme(
        id = "ocean-abyss",
        isLight = false,
        bg = Color(0xFF06111A),
        surface = Color(0xFF0C1D2B),
        surfaceElevated = Color(0xFF12293C),
        border = Color(0xFF19354A),
        text = Color(0xFFE6F4FA),
        textSecondary = Color(0xFFB2CDDC),
        muted = Color(0xFF7EA6BF),
        accent = Color(0xFF22D3EE),
        onAccent = Color(0xFF06111A),
        danger = Color(0xFFF87171),
    )

    val AutumnLibrary = AppVisualTheme(
        id = "autumn-library",
        isLight = true,
        bg = Color(0xFFF5EDE0),
        surface = Color(0xFFFCF7EE),
        surfaceElevated = Color(0xFFF1E6D6),
        border = Color(0xFFDFD0BA),
        text = Color(0xFF332418),
        textSecondary = Color(0xFF534030),
        muted = Color(0xFF735B48),
        accent = Color(0xFFB8532A),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val Matcha = AppVisualTheme(
        id = "matcha",
        isLight = true,
        bg = Color(0xFFF2F5EB),
        surface = Color(0xFFFAFCF7),
        surfaceElevated = Color(0xFFE9EFE0),
        border = Color(0xFFD3DEC4),
        text = Color(0xFF1F2E1C),
        textSecondary = Color(0xFF3C4E38),
        muted = Color(0xFF596E54),
        accent = Color(0xFF4F7A3E),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val DesertMirage = AppVisualTheme(
        id = "desert-mirage",
        isLight = true,
        bg = Color(0xFFF7EFE6),
        surface = Color(0xFFFFFAF5),
        surfaceElevated = Color(0xFFF4E7D9),
        border = Color(0xFFE5D2BF),
        text = Color(0xFF3B261D),
        textSecondary = Color(0xFF5F453A),
        muted = Color(0xFF826356),
        accent = Color(0xFFC9643B),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val Nord = AppVisualTheme(
        id = "nord",
        isLight = false,
        bg = Color(0xFF2E3440),
        surface = Color(0xFF3B4252),
        surfaceElevated = Color(0xFF434C5E),
        border = Color(0xFF4C566A),
        text = Color(0xFFECEFF4),
        textSecondary = Color(0xFFC9D0DC),
        muted = Color(0xFFA5B1C4),
        accent = Color(0xFF88C0D0),
        onAccent = Color(0xFF2E3440),
        danger = Color(0xFFF87171),
    )

    val EverforestDark = AppVisualTheme(
        id = "everforest-dark",
        isLight = false,
        bg = Color(0xFF272E33),
        surface = Color(0xFF2E383C),
        surfaceElevated = Color(0xFF374247),
        border = Color(0xFF414B50),
        text = Color(0xFFD3C6AA),
        textSecondary = Color(0xFFACAC9A),
        muted = Color(0xFF859289),
        accent = Color(0xFFA7C080),
        onAccent = Color(0xFF272E33),
        danger = Color(0xFFF87171),
    )

    val AyuMirage = AppVisualTheme(
        id = "ayu-mirage",
        isLight = false,
        bg = Color(0xFF1F2430),
        surface = Color(0xFF272D3B),
        surfaceElevated = Color(0xFF303748),
        border = Color(0xFF374054),
        text = Color(0xFFCBCCC6),
        textSecondary = Color(0xFF9EA3A9),
        muted = Color(0xFF707A8C),
        accent = Color(0xFFFFCC66),
        onAccent = Color(0xFF1F2430),
        danger = Color(0xFFF87171),
    )

    val CatppuccinMacchiato = AppVisualTheme(
        id = "catppuccin-macchiato",
        isLight = false,
        bg = Color(0xFF24273A),
        surface = Color(0xFF30344C),
        surfaceElevated = Color(0xFF3C415D),
        border = Color(0xFF494D64),
        text = Color(0xFFCAD3F5),
        textSecondary = Color(0xFFAFB7D6),
        muted = Color(0xFF939AB7),
        accent = Color(0xFFC6A0F6),
        onAccent = Color(0xFF24273A),
        danger = Color(0xFFF87171),
    )

    val EverforestLight = AppVisualTheme(
        id = "everforest-light",
        isLight = true,
        bg = Color(0xFFFDF6E3),
        surface = Color(0xFFF4F0D9),
        surfaceElevated = Color(0xFFEBE6CE),
        border = Color(0xFFE0DCC7),
        text = Color(0xFF5C6A72),
        textSecondary = Color(0xFF6F7E7A),
        muted = Color(0xFF829181),
        accent = Color(0xFF8DA101),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val FlexokiLight = AppVisualTheme(
        id = "flexoki-light",
        isLight = true,
        bg = Color(0xFFFFFCF0),
        surface = Color(0xFFF2F0E5),
        surfaceElevated = Color(0xFFE8E6DA),
        border = Color(0xFFDAD8CE),
        text = Color(0xFF100F0F),
        textSecondary = Color(0xFF403F3C),
        muted = Color(0xFF6F6E69),
        accent = Color(0xFF205EA6),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val WalkmanSport = AppVisualTheme(
        id = "walkman-sport",
        isLight = true,
        bg = Color(0xFFF7D94C),
        surface = Color(0xFFFFF4BD),
        surfaceElevated = Color(0xFFF2E29B),
        border = Color(0xFFD6B62F),
        text = Color(0xFF1C1B18),
        textSecondary = Color(0xFF3A372B),
        muted = Color(0xFF59533F),
        accent = Color(0xFFE85D1A),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val HifiVinyl = AppVisualTheme(
        id = "hifi-vinyl",
        isLight = false,
        bg = Color(0xFF16110D),
        surface = Color(0xFF241C16),
        surfaceElevated = Color(0xFF30261E),
        border = Color(0xFF3D3025),
        text = Color(0xFFF4EADC),
        textSecondary = Color(0xFFD5C6B3),
        muted = Color(0xFFB5A38E),
        accent = Color(0xFFE5A93C),
        onAccent = Color(0xFF16110D),
        danger = Color(0xFFF87171),
    )

    val TeenageOp1 = AppVisualTheme(
        id = "teenage-op1",
        isLight = true,
        bg = Color(0xFFF0F0EC),
        surface = Color(0xFFFAFAF7),
        surfaceElevated = Color(0xFFE8E8E2),
        border = Color(0xFFD4D4CE),
        text = Color(0xFF1B1C1E),
        textSecondary = Color(0xFF414347),
        muted = Color(0xFF66686E),
        accent = Color(0xFFFF5500),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val EinkPaper = AppVisualTheme(
        id = "eink-paper",
        isLight = true,
        bg = Color(0xFFF4F3EF),
        surface = Color(0xFFFAF9F5),
        surfaceElevated = Color(0xFFEAE9E4),
        border = Color(0xFFCFCEC8),
        text = Color(0xFF141414),
        textSecondary = Color(0xFF363634),
        muted = Color(0xFF575754),
        accent = Color(0xFF262626),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val Blueprint = AppVisualTheme(
        id = "blueprint",
        isLight = false,
        bg = Color(0xFF0C2340),
        surface = Color(0xFF123157),
        surfaceElevated = Color(0xFF1B406D),
        border = Color(0xFF244F82),
        text = Color(0xFFEEF6FF),
        textSecondary = Color(0xFFBED5ED),
        muted = Color(0xFF8EB4DB),
        accent = Color(0xFF56C2FF),
        onAccent = Color(0xFF0C2340),
        danger = Color(0xFFF87171),
    )

    val Risograph = AppVisualTheme(
        id = "risograph",
        isLight = true,
        bg = Color(0xFFFAF6EF),
        surface = Color(0xFFFFFDF9),
        surfaceElevated = Color(0xFFF2ECE1),
        border = Color(0xFFE2D9CB),
        text = Color(0xFF1D2754),
        textSecondary = Color(0xFF3E4874),
        muted = Color(0xFF5E6894),
        accent = Color(0xFFFF3B7F),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val Chalkboard = AppVisualTheme(
        id = "chalkboard",
        isLight = false,
        bg = Color(0xFF1B2B24),
        surface = Color(0xFF24382F),
        surfaceElevated = Color(0xFF2E453B),
        border = Color(0xFF375246),
        text = Color(0xFFF2F5F0),
        textSecondary = Color(0xFFCBD7CF),
        muted = Color(0xFFA4B8AE),
        accent = Color(0xFFF5D76E),
        onAccent = Color(0xFF1B2B24),
        danger = Color(0xFFF87171),
    )

    val Manuscript = AppVisualTheme(
        id = "manuscript",
        isLight = true,
        bg = Color(0xFFF3EAD8),
        surface = Color(0xFFFAF4E8),
        surfaceElevated = Color(0xFFECE0C8),
        border = Color(0xFFD9CBB0),
        text = Color(0xFF2E1A18),
        textSecondary = Color(0xFF513833),
        muted = Color(0xFF73574E),
        accent = Color(0xFF9E2A2B),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val Lcars = AppVisualTheme(
        id = "lcars",
        isLight = false,
        bg = Color(0xFF050508),
        surface = Color(0xFF12121C),
        surfaceElevated = Color(0xFF1E1D2E),
        border = Color(0xFF2A2840),
        text = Color(0xFFF5F2EB),
        textSecondary = Color(0xFFC8C4D8),
        muted = Color(0xFF9B96C4),
        accent = Color(0xFFFF9933),
        onAccent = Color(0xFF050508),
        danger = Color(0xFFF87171),
    )

    val Nostromo = AppVisualTheme(
        id = "nostromo",
        isLight = false,
        bg = Color(0xFF06110E),
        surface = Color(0xFF0D1F1A),
        surfaceElevated = Color(0xFF152D26),
        border = Color(0xFF1C3B32),
        text = Color(0xFFD6F5EA),
        textSecondary = Color(0xFFA2CEC0),
        muted = Color(0xFF6FA695),
        accent = Color(0xFFF59E0B),
        onAccent = Color(0xFF06110E),
        danger = Color(0xFFF87171),
    )

    val Arrakis = AppVisualTheme(
        id = "arrakis",
        isLight = false,
        bg = Color(0xFF120D09),
        surface = Color(0xFF1F1710),
        surfaceElevated = Color(0xFF2D2117),
        border = Color(0xFF3A2B1D),
        text = Color(0xFFF5EADB),
        textSecondary = Color(0xFFD5C3AF),
        muted = Color(0xFFB59C82),
        accent = Color(0xFF3B9EFF),
        onAccent = Color(0xFF120D09),
        danger = Color(0xFFF87171),
    )

    val GhibliMeadow = AppVisualTheme(
        id = "ghibli-meadow",
        isLight = true,
        bg = Color(0xFFF3F7EE),
        surface = Color(0xFFFBFDF8),
        surfaceElevated = Color(0xFFE7EFE0),
        border = Color(0xFFD2DFC6),
        text = Color(0xFF223026),
        textSecondary = Color(0xFF3F5044),
        muted = Color(0xFF5C7061),
        accent = Color(0xFFD96B43),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val OledPitch = AppVisualTheme(
        id = "oled-pitch",
        isLight = false,
        bg = Color(0xFF000000),
        surface = Color(0xFF0A0A0A),
        surfaceElevated = Color(0xFF141414),
        border = Color(0xFF1F1F1F),
        text = Color(0xFFFAFAFA),
        textSecondary = Color(0xFFCCCCCC),
        muted = Color(0xFF999999),
        accent = Color(0xFF38BDF8),
        onAccent = Color(0xFF000000),
        danger = Color(0xFFF87171),
    )

    val HighContrastDark = AppVisualTheme(
        id = "high-contrast-dark",
        isLight = false,
        bg = Color(0xFF000000),
        surface = Color(0xFF121212),
        surfaceElevated = Color(0xFF1F1F1F),
        border = Color(0xFF525252),
        text = Color(0xFFFFFFFF),
        textSecondary = Color(0xFFEAEAEA),
        muted = Color(0xFFD4D4D4),
        accent = Color(0xFFFFD60A),
        onAccent = Color(0xFF000000),
        danger = Color(0xFFFF6B6B),
    )

    val HighContrastLight = AppVisualTheme(
        id = "high-contrast-light",
        isLight = true,
        bg = Color(0xFFFFFFFF),
        surface = Color(0xFFF5F5F5),
        surfaceElevated = Color(0xFFE8E8E8),
        border = Color(0xFF525252),
        text = Color(0xFF000000),
        textSecondary = Color(0xFF1A1A1A),
        muted = Color(0xFF333333),
        accent = Color(0xFF0044CC),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFB91C1C),
    )

    val CupertinoLight = AppVisualTheme(
        id = "cupertino-light",
        isLight = true,
        bg = Color(0xFFF5F5F7),
        surface = Color(0xFFFFFFFF),
        surfaceElevated = Color(0xFFECECF0),
        border = Color(0xFFD2D2D7),
        text = Color(0xFF1D1D1F),
        textSecondary = Color(0xFF424245),
        muted = Color(0xFF6E6E73),
        accent = Color(0xFF007AFF),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val CupertinoDark = AppVisualTheme(
        id = "cupertino-dark",
        isLight = false,
        bg = Color(0xFF1C1C1E),
        surface = Color(0xFF2C2C2E),
        surfaceElevated = Color(0xFF363638),
        border = Color(0xFF3A3A3C),
        text = Color(0xFFF5F5F7),
        textSecondary = Color(0xFFCBCBD0),
        muted = Color(0xFF98989D),
        accent = Color(0xFF0A84FF),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFF87171),
    )

    val SpaceBlack = AppVisualTheme(
        id = "space-black",
        isLight = false,
        bg = Color(0xFF0D0D0F),
        surface = Color(0xFF18181C),
        surfaceElevated = Color(0xFF232329),
        border = Color(0xFF2A2A30),
        text = Color(0xFFF5F5F7),
        textSecondary = Color(0xFFC7C7CC),
        muted = Color(0xFF8E8E93),
        accent = Color(0xFFFF6B00),
        onAccent = Color(0xFF0D0D0F),
        danger = Color(0xFFF87171),
    )

    val MacAqua = AppVisualTheme(
        id = "mac-aqua",
        isLight = true,
        bg = Color(0xFFEEF3F8),
        surface = Color(0xFFFFFFFF),
        surfaceElevated = Color(0xFFE5EDF5),
        border = Color(0xFFC5D2E0),
        text = Color(0xFF1A2330),
        textSecondary = Color(0xFF3B4755),
        muted = Color(0xFF5C6B7A),
        accent = Color(0xFF0077ED),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val IpodClassic = AppVisualTheme(
        id = "ipod-classic",
        isLight = true,
        bg = Color(0xFFF4F5F7),
        surface = Color(0xFFE6E8EC),
        surfaceElevated = Color(0xFFDADDE3),
        border = Color(0xFFC9CDD4),
        text = Color(0xFF1B1F24),
        textSecondary = Color(0xFF3D434A),
        muted = Color(0xFF5F6670),
        accent = Color(0xFF2563EB),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val MacClassic = AppVisualTheme(
        id = "mac-classic",
        isLight = true,
        bg = Color(0xFFE6E5DF),
        surface = Color(0xFFF4F3EE),
        surfaceElevated = Color(0xFFD8D7D0),
        border = Color(0xFF8C8B85),
        text = Color(0xFF141413),
        textSecondary = Color(0xFF353430),
        muted = Color(0xFF55544E),
        accent = Color(0xFF1D4ED8),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val Paperback = AppVisualTheme(
        id = "paperback",
        isLight = true,
        bg = Color(0xFFF6EFE2),
        surface = Color(0xFFFDF9F0),
        surfaceElevated = Color(0xFFFEFCF7),
        border = Color(0xFFDED2BD),
        text = Color(0xFF1F1A16),
        textSecondary = Color(0xFF38312A),
        muted = Color(0xFF665C50),
        accent = Color(0xFFE05A1E),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val ArtDeco = AppVisualTheme(
        id = "art-deco",
        isLight = false,
        bg = Color(0xFF0B1412),
        surface = Color(0xFF13211E),
        surfaceElevated = Color(0xFF1B2D28),
        border = Color(0xFF243B35),
        text = Color(0xFFF5EFE2),
        textSecondary = Color(0xFFD9DBD0),
        muted = Color(0xFFA6B5AE),
        accent = Color(0xFFD4AF37),
        onAccent = Color(0xFF0C0A09),
        danger = Color(0xFFF87171),
    )

    val Bauhaus = AppVisualTheme(
        id = "bauhaus",
        isLight = true,
        bg = Color(0xFFF2F0EA),
        surface = Color(0xFFFBFAF6),
        surfaceElevated = Color(0xFFFDFCFA),
        border = Color(0xFFC8C4B8),
        text = Color(0xFF141414),
        textSecondary = Color(0xFF2B2B2A),
        muted = Color(0xFF575652),
        accent = Color(0xFFD62828),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val Braun = AppVisualTheme(
        id = "braun",
        isLight = true,
        bg = Color(0xFFE6E5E0),
        surface = Color(0xFFF2F1ED),
        surfaceElevated = Color(0xFFF8F7F5),
        border = Color(0xFFC5C3BA),
        text = Color(0xFF1C1C1A),
        textSecondary = Color(0xFF333330),
        muted = Color(0xFF5E5D58),
        accent = Color(0xFFEA580C),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val Thinkpad = AppVisualTheme(
        id = "thinkpad",
        isLight = false,
        bg = Color(0xFF111214),
        surface = Color(0xFF1B1C1F),
        surfaceElevated = Color(0xFF242529),
        border = Color(0xFF2E3036),
        text = Color(0xFFF2F2F3),
        textSecondary = Color(0xFFD3D4D8),
        muted = Color(0xFF9A9DA6),
        accent = Color(0xFFE11D48),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFF87171),
    )

    val AnalogSynth = AppVisualTheme(
        id = "analog-synth",
        isLight = false,
        bg = Color(0xFF191411),
        surface = Color(0xFF261E19),
        surfaceElevated = Color(0xFF30261F),
        border = Color(0xFF3D3027),
        text = Color(0xFFF4ECE3),
        textSecondary = Color(0xFFDDD1C5),
        muted = Color(0xFFB29F8D),
        accent = Color(0xFFF59E0B),
        onAccent = Color(0xFF0C0A09),
        danger = Color(0xFFF87171),
    )

    val NothingGlyph = AppVisualTheme(
        id = "nothing-glyph",
        isLight = false,
        bg = Color(0xFF09090A),
        surface = Color(0xFF141416),
        surfaceElevated = Color(0xFF1D1D21),
        border = Color(0xFF29292E),
        text = Color(0xFFF5F5F7),
        textSecondary = Color(0xFFD6D6DB),
        muted = Color(0xFF9C9CA6),
        accent = Color(0xFFE11D48),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFF87171),
    )

    val NightVision = AppVisualTheme(
        id = "night-vision",
        isLight = false,
        bg = Color(0xFF000000),
        surface = Color(0xFF0D0404),
        surfaceElevated = Color(0xFF180808),
        border = Color(0xFF260C0C),
        text = Color(0xFFE05A5A),
        textSecondary = Color(0xFFC44E4E),
        muted = Color(0xFF8F3838),
        accent = Color(0xFFDC2626),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFF87171),
    )

    val Fireside = AppVisualTheme(
        id = "fireside",
        isLight = false,
        bg = Color(0xFF170E0B),
        surface = Color(0xFF241611),
        surfaceElevated = Color(0xFF2F1D16),
        border = Color(0xFF3C251D),
        text = Color(0xFFF8EFE8),
        textSecondary = Color(0xFFE2D3C9),
        muted = Color(0xFFBA9F90),
        accent = Color(0xFFF97316),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFF87171),
    )

    val Aurora = AppVisualTheme(
        id = "aurora",
        isLight = false,
        bg = Color(0xFF09131F),
        surface = Color(0xFF112033),
        surfaceElevated = Color(0xFF182A41),
        border = Color(0xFF203652),
        text = Color(0xFFEBF5FF),
        textSecondary = Color(0xFFCADAEA),
        muted = Color(0xFF8DA8C4),
        accent = Color(0xFF2DD4BF),
        onAccent = Color(0xFF0C0A09),
        danger = Color(0xFFF87171),
    )

    val RainyCafe = AppVisualTheme(
        id = "rainy-cafe",
        isLight = false,
        bg = Color(0xFF181D24),
        surface = Color(0xFF222933),
        surfaceElevated = Color(0xFF2A323F),
        border = Color(0xFF343E4D),
        text = Color(0xFFEDF1F5),
        textSecondary = Color(0xFFCFD5DE),
        muted = Color(0xFF96A2B3),
        accent = Color(0xFFF59E0B),
        onAccent = Color(0xFF0C0A09),
        danger = Color(0xFFF87171),
    )

    val Win95 = AppVisualTheme(
        id = "win95",
        isLight = true,
        bg = Color(0xFFC0C0C0),
        surface = Color(0xFFDFDFDF),
        surfaceElevated = Color(0xFFEDEDED),
        border = Color(0xFF808080),
        text = Color(0xFF0A0A0A),
        textSecondary = Color(0xFF202020),
        muted = Color(0xFF4A4A4A),
        accent = Color(0xFF000080),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val Commodore = AppVisualTheme(
        id = "commodore",
        isLight = false,
        bg = Color(0xFF1A1852),
        surface = Color(0xFF25236E),
        surfaceElevated = Color(0xFF312F85),
        border = Color(0xFF403DA1),
        text = Color(0xFFB8C4FF),
        textSecondary = Color(0xFFA6B3F4),
        muted = Color(0xFF8594E0),
        accent = Color(0xFF7AA2FF),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFF87171),
    )

    val Teletext = AppVisualTheme(
        id = "teletext",
        isLight = false,
        bg = Color(0xFF050507),
        surface = Color(0xFF101016),
        surfaceElevated = Color(0xFF191923),
        border = Color(0xFF242433),
        text = Color(0xFFF7F7FA),
        textSecondary = Color(0xFFD9D9E2),
        muted = Color(0xFFA1A1B5),
        accent = Color(0xFFFACC15),
        onAccent = Color(0xFF0C0A09),
        danger = Color(0xFFF87171),
    )

    val FlexokiDark = AppVisualTheme(
        id = "flexoki-dark",
        isLight = false,
        bg = Color(0xFF100F0F),
        surface = Color(0xFF1C1B1A),
        surfaceElevated = Color(0xFF21201F),
        border = Color(0xFF282726),
        text = Color(0xFFCECDC3),
        textSecondary = Color(0xFFB5B4AC),
        muted = Color(0xFF878580),
        accent = Color(0xFFDA702C),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFF87171),
    )

    val TokyoNightDay = AppVisualTheme(
        id = "tokyo-night-day",
        isLight = true,
        bg = Color(0xFFE1E2E7),
        surface = Color(0xFFEDEEF2),
        surfaceElevated = Color(0xFFF5F6F8),
        border = Color(0xFFC4C8DA),
        text = Color(0xFF3760BF),
        textSecondary = Color(0xFF4666BA),
        muted = Color(0xFF6172B0),
        accent = Color(0xFF2E7DE9),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val Fog = AppVisualTheme(
        id = "fog",
        isLight = true,
        bg = Color(0xFFE5E7EA),
        surface = Color(0xFFF1F2F4),
        surfaceElevated = Color(0xFFF7F8F9),
        border = Color(0xFFCFD3D8),
        text = Color(0xFF181A1D),
        textSecondary = Color(0xFF2E3137),
        muted = Color(0xFF575C66),
        accent = Color(0xFF475569),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val Concrete = AppVisualTheme(
        id = "concrete",
        isLight = true,
        bg = Color(0xFFD4D4D2),
        surface = Color(0xFFE2E2DF),
        surfaceElevated = Color(0xFFEFEFED),
        border = Color(0xFFBCBCB8),
        text = Color(0xFF1C1C1A),
        textSecondary = Color(0xFF2F2F2C),
        muted = Color(0xFF52524E),
        accent = Color(0xFF3A3A3C),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val Pewter = AppVisualTheme(
        id = "pewter",
        isLight = false,
        bg = Color(0xFF262729),
        surface = Color(0xFF313336),
        surfaceElevated = Color(0xFF3A3C3F),
        border = Color(0xFF45474B),
        text = Color(0xFFF2F2F3),
        textSecondary = Color(0xFFD7D8DB),
        muted = Color(0xFFA6A8AD),
        accent = Color(0xFFC8CCD4),
        onAccent = Color(0xFF0C0A09),
        danger = Color(0xFFF87171),
    )

    val Basalt = AppVisualTheme(
        id = "basalt",
        isLight = false,
        bg = Color(0xFF1E1E1C),
        surface = Color(0xFF292926),
        surfaceElevated = Color(0xFF32322E),
        border = Color(0xFF3D3D38),
        text = Color(0xFFF3F2EE),
        textSecondary = Color(0xFFD7D6D1),
        muted = Color(0xFFA3A29A),
        accent = Color(0xFFA3B18A),
        onAccent = Color(0xFF0C0A09),
        danger = Color(0xFFF87171),
    )

    val OatMilk = AppVisualTheme(
        id = "oat-milk",
        isLight = true,
        bg = Color(0xFFE8DFD1),
        surface = Color(0xFFF3ECE1),
        surfaceElevated = Color(0xFFF8F5EF),
        border = Color(0xFFD2C5B2),
        text = Color(0xFF2B221A),
        textSecondary = Color(0xFF41362C),
        muted = Color(0xFF6B5B4C),
        accent = Color(0xFF8C5A32),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val CaramelLatte = AppVisualTheme(
        id = "caramel-latte",
        isLight = true,
        bg = Color(0xFFE2D2BE),
        surface = Color(0xFFEEE2D3),
        surfaceElevated = Color(0xFFF6EFE7),
        border = Color(0xFFCAB69E),
        text = Color(0xFF2C1E14),
        textSecondary = Color(0xFF413124),
        muted = Color(0xFF695341),
        accent = Color(0xFFA45A2A),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val KraftPaper = AppVisualTheme(
        id = "kraft-paper",
        isLight = true,
        bg = Color(0xFFD9C5A9),
        surface = Color(0xFFE5D5BE),
        surfaceElevated = Color(0xFFF1E8DB),
        border = Color(0xFFBFA889),
        text = Color(0xFF261B12),
        textSecondary = Color(0xFF392B1F),
        muted = Color(0xFF5C4938),
        accent = Color(0xFF7C3F1D),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val MochaSuede = AppVisualTheme(
        id = "mocha-suede",
        isLight = false,
        bg = Color(0xFF362A22),
        surface = Color(0xFF44352B),
        surfaceElevated = Color(0xFF4F3E33),
        border = Color(0xFF5C493C),
        text = Color(0xFFF7EFE8),
        textSecondary = Color(0xFFE8DBD1),
        muted = Color(0xFFCBB7A6),
        accent = Color(0xFFD99B52),
        onAccent = Color(0xFF0C0A09),
        danger = Color(0xFFF87171),
    )

    val Sepia = AppVisualTheme(
        id = "sepia",
        isLight = true,
        bg = Color(0xFFEBE0C9),
        surface = Color(0xFFF4ECD8),
        surfaceElevated = Color(0xFFF9F5EA),
        border = Color(0xFFD3C3A3),
        text = Color(0xFF382819),
        textSecondary = Color(0xFF4B3927),
        muted = Color(0xFF6E5942),
        accent = Color(0xFF7A4B24),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val Mushroom = AppVisualTheme(
        id = "mushroom",
        isLight = true,
        bg = Color(0xFFDCD6CE),
        surface = Color(0xFFE8E3DC),
        surfaceElevated = Color(0xFFF2F0EC),
        border = Color(0xFFC1B9AE),
        text = Color(0xFF24201C),
        textSecondary = Color(0xFF38332E),
        muted = Color(0xFF5E564E),
        accent = Color(0xFF4A423B),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val ChaiCream = AppVisualTheme(
        id = "chai-cream",
        isLight = true,
        bg = Color(0xFFE7D9C4),
        surface = Color(0xFFF2E7D6),
        surfaceElevated = Color(0xFFF8F2E8),
        border = Color(0xFFCDBBA0),
        text = Color(0xFF2B1E14),
        textSecondary = Color(0xFF403123),
        muted = Color(0xFF685340),
        accent = Color(0xFF9A4E1C),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val Biscuit = AppVisualTheme(
        id = "biscuit",
        isLight = true,
        bg = Color(0xFFE6D3B1),
        surface = Color(0xFFF1E3C8),
        surfaceElevated = Color(0xFFF7F0E1),
        border = Color(0xFFCCB68E),
        text = Color(0xFF2A1F12),
        textSecondary = Color(0xFF3F3120),
        muted = Color(0xFF66533A),
        accent = Color(0xFF854D0E),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val AdobeClay = AppVisualTheme(
        id = "adobe-clay",
        isLight = true,
        bg = Color(0xFFE4CFC2),
        surface = Color(0xFFEFE0D6),
        surfaceElevated = Color(0xFFF6EEE8),
        border = Color(0xFFCBB0A0),
        text = Color(0xFF2B1A14),
        textSecondary = Color(0xFF412D25),
        muted = Color(0xFF6B4F45),
        accent = Color(0xFF9F3A2A),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val SafariKhaki = AppVisualTheme(
        id = "safari-khaki",
        isLight = true,
        bg = Color(0xFFDAD2BE),
        surface = Color(0xFFE7E1D1),
        surfaceElevated = Color(0xFFF2EFE6),
        border = Color(0xFFBFB69E),
        text = Color(0xFF212218),
        textSecondary = Color(0xFF353528),
        muted = Color(0xFF595945),
        accent = Color(0xFF3F5A36),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val RawLinen = AppVisualTheme(
        id = "raw-linen",
        isLight = true,
        bg = Color(0xFFE3DCCF),
        surface = Color(0xFFEFEAE0),
        surfaceElevated = Color(0xFFF6F3EE),
        border = Color(0xFFC9C0AF),
        text = Color(0xFF23201B),
        textSecondary = Color(0xFF38342D),
        muted = Color(0xFF5E584E),
        accent = Color(0xFF2C4251),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val Toffee = AppVisualTheme(
        id = "toffee",
        isLight = true,
        bg = Color(0xFFCFB495),
        surface = Color(0xFFDDC7AD),
        surfaceElevated = Color(0xFFECE0D2),
        border = Color(0xFFB49573),
        text = Color(0xFF24170C),
        textSecondary = Color(0xFF362517),
        muted = Color(0xFF573F2B),
        accent = Color(0xFF5C2D16),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val AlmondMilk = AppVisualTheme(
        id = "almond-milk",
        isLight = true,
        bg = Color(0xFFE9DFD5),
        surface = Color(0xFFF5EEE6),
        surfaceElevated = Color(0xFFFAF6F1),
        border = Color(0xFFD2C4B6),
        text = Color(0xFF29211D),
        textSecondary = Color(0xFF3E342F),
        muted = Color(0xFF665851),
        accent = Color(0xFF6D4C5C),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val Starlight = AppVisualTheme(
        id = "starlight",
        isLight = true,
        bg = Color(0xFFEAE5DC),
        surface = Color(0xFFF5F2EC),
        surfaceElevated = Color(0xFFFAF8F5),
        border = Color(0xFFD2CBBD),
        text = Color(0xFF1D1B18),
        textSecondary = Color(0xFF36322D),
        muted = Color(0xFF635D54),
        accent = Color(0xFF8C6D46),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val NaturalTitanium = AppVisualTheme(
        id = "natural-titanium",
        isLight = true,
        bg = Color(0xFFD9D6CF),
        surface = Color(0xFFE8E6E0),
        surfaceElevated = Color(0xFFF2F1EE),
        border = Color(0xFFBDB9B0),
        text = Color(0xFF1B1B19),
        textSecondary = Color(0xFF30302C),
        muted = Color(0xFF575650),
        accent = Color(0xFF475569),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val DesertTitanium = AppVisualTheme(
        id = "desert-titanium",
        isLight = true,
        bg = Color(0xFFE3D7C7),
        surface = Color(0xFFEFE6DA),
        surfaceElevated = Color(0xFFF6F1EB),
        border = Color(0xFFC9B9A4),
        text = Color(0xFF241D16),
        textSecondary = Color(0xFF3A3127),
        muted = Color(0xFF635547),
        accent = Color(0xFF8F6239),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
    )

    val SpaceGray = AppVisualTheme(
        id = "space-gray",
        isLight = false,
        bg = Color(0xFF24262A),
        surface = Color(0xFF303339),
        surfaceElevated = Color(0xFF393C43),
        border = Color(0xFF444850),
        text = Color(0xFFF2F3F5),
        textSecondary = Color(0xFFD6D8DD),
        muted = Color(0xFFA2A6B0),
        accent = Color(0xFF0A84FF),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFF87171),
    )

    val MidnightAluminum = AppVisualTheme(
        id = "midnight-aluminum",
        isLight = false,
        bg = Color(0xFF101521),
        surface = Color(0xFF192133),
        surfaceElevated = Color(0xFF212A40),
        border = Color(0xFF2B3650),
        text = Color(0xFFEFF4FF),
        textSecondary = Color(0xFFCED8EA),
        muted = Color(0xFF92A3C4),
        accent = Color(0xFF64D2FF),
        onAccent = Color(0xFF0C0A09),
        danger = Color(0xFFF87171),
    )

    val BondiBlue = AppVisualTheme(
        id = "bondi-blue",
        isLight = true,
        bg = Color(0xFFE6F2F4),
        surface = Color(0xFFF4FAFB),
        surfaceElevated = Color(0xFFF9FCFD),
        border = Color(0xFFBDD6DC),
        text = Color(0xFF102429),
        textSecondary = Color(0xFF243C42),
        muted = Color(0xFF496870),
        accent = Color(0xFF008694),
        onAccent = Color(0xFFFFFFFF),
        danger = Color(0xFFDC2626),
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
        Synthwave84,
        Cyberpunk,
        PipboyAmber,
        Matrix,
        GameboyDmg,
        Vaporwave,
        Espresso,
        KyotoDusk,
        OceanAbyss,
        AutumnLibrary,
        Matcha,
        DesertMirage,
        Nord,
        EverforestDark,
        AyuMirage,
        CatppuccinMacchiato,
        EverforestLight,
        FlexokiLight,
        WalkmanSport,
        HifiVinyl,
        TeenageOp1,
        EinkPaper,
        Blueprint,
        Risograph,
        Chalkboard,
        Manuscript,
        Lcars,
        Nostromo,
        Arrakis,
        GhibliMeadow,
        OledPitch,
        HighContrastDark,
        HighContrastLight,
        CupertinoLight,
        CupertinoDark,
        SpaceBlack,
        MacAqua,
        IpodClassic,
        MacClassic,
        Paperback,
        ArtDeco,
        Bauhaus,
        Braun,
        Thinkpad,
        AnalogSynth,
        NothingGlyph,
        NightVision,
        Fireside,
        Aurora,
        RainyCafe,
        Win95,
        Commodore,
        Teletext,
        FlexokiDark,
        TokyoNightDay,
        Fog,
        Concrete,
        Pewter,
        Basalt,
        OatMilk,
        CaramelLatte,
        KraftPaper,
        MochaSuede,
        Sepia,
        Mushroom,
        ChaiCream,
        Biscuit,
        AdobeClay,
        SafariKhaki,
        RawLinen,
        Toffee,
        AlmondMilk,
        Starlight,
        NaturalTitanium,
        DesertTitanium,
        SpaceGray,
        MidnightAluminum,
        BondiBlue,
    )

    private val byId: Map<String, AppVisualTheme> = ALL.associateBy { it.id }

    private val customJsonParser by lazy { Json { ignoreUnknownKeys = true } }
    private val hexColorRegex = Regex("^#[0-9a-fA-F]{6}$")
    private val lowerHexColorRegex = Regex("^#[0-9a-f]{6}$")

    private fun parseHexColor(raw: String): Color? {
        val trimmed = raw.trim()
        if (!trimmed.matches(hexColorRegex)) return null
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
        val accentSecondary = payload.accentSecondary?.let { parseHexColor(it) }
            ?: deriveSecondaryAccent(accent, isLight)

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
            accentSecondary = accentSecondary,
        )
    }

    fun parseStyleJson(rawJson: String?): VisualThemeStyle {
        if (rawJson.isNullOrBlank()) return VisualThemeStyle()
        val payload = runCatching {
            customJsonParser.decodeFromString<VisualThemeStylePayload>(rawJson)
        }.getOrNull() ?: return VisualThemeStyle()
        val borders = when (payload.borders.trim().lowercase()) {
            "default", "subtle", "minimal", "none" -> payload.borders.trim().lowercase()
            else -> "subtle"
        }
        val defaultBorderStrength = when (borders) {
            "none" -> 0
            "subtle" -> 50
            else -> 100
        }
        val shadows = when (payload.shadows.trim().lowercase()) {
            "none", "subtle", "default", "dramatic" -> payload.shadows.trim().lowercase()
            else -> "subtle"
        }
        val defaultShadowStrength = when (shadows) {
            "none" -> 0
            "subtle" -> 45
            "dramatic" -> 165
            else -> 100
        }
        val radius = when (payload.radius.trim().lowercase()) {
            "sharp", "default", "rounded" -> payload.radius.trim().lowercase()
            else -> "default"
        }
        val shadowTintRaw = payload.shadowTint.trim().lowercase()
        val shadowTint = when {
            shadowTintRaw == "default" || shadowTintRaw == "accent" -> shadowTintRaw
            shadowTintRaw.matches(lowerHexColorRegex) -> shadowTintRaw
            else -> "default"
        }
        val surfaceEffect = when (payload.surfaceEffect.trim().lowercase()) {
            "auto",
            "none",
            "scanlines",
            "paper-grain",
            "neon-glow",
            "dot-matrix",
            "blueprint-grid",
            "film-grain",
            -> payload.surfaceEffect.trim().lowercase()
            else -> "auto"
        }
        val chameleonMode = when (payload.chameleonMode.trim().lowercase()) {
            "off", "accent", "full" -> payload.chameleonMode.trim().lowercase()
            else -> "off"
        }
        val chromeStyle = when (payload.chromeStyle.trim().lowercase()) {
            "glass", "classic" -> payload.chromeStyle.trim().lowercase()
            else -> "glass"
        }
        fun parseSectionChromeStyle(raw: String?): String = when (raw?.trim()?.lowercase()) {
            "glass", "classic" -> raw.trim().lowercase()
            "solid" -> "classic"
            else -> chromeStyle
        }
        fun parseBarBackdrop(
            rawBackdrop: String?,
            rawSectionStyle: String?,
            allowHidden: Boolean = false,
        ): String =
            when (val normalized = rawBackdrop?.trim()?.lowercase()) {
                "translucent", "solid" -> normalized
                "hidden" -> if (allowHidden) "hidden" else "translucent"
                else -> if (rawSectionStyle?.trim()?.lowercase() == "solid") "solid" else "translucent"
            }
        return VisualThemeStyle(
            borders = borders,
            borderStrength = (payload.borderStrength ?: defaultBorderStrength).coerceIn(0, 150),
            shadows = shadows,
            shadowStrength = (payload.shadowStrength ?: defaultShadowStrength).coerceIn(0, 200),
            shadowTint = shadowTint,
            radius = radius,
            ambientGlow = payload.ambientGlow.coerceIn(0, 150),
            chromeStyle = chromeStyle,
            headerChromeStyle = parseSectionChromeStyle(payload.headerChromeStyle),
            playerChromeStyle = parseSectionChromeStyle(payload.playerChromeStyle),
            bottomChromeStyle = parseSectionChromeStyle(payload.bottomChromeStyle),
            classicPlayerBackdrop = parseBarBackdrop(payload.classicPlayerBackdrop, payload.playerChromeStyle),
            classicBottomBackdrop = parseBarBackdrop(
                payload.classicBottomBackdrop,
                payload.bottomChromeStyle,
                allowHidden = true,
            ),
            headerGlassOpacity = payload.headerGlassOpacity.coerceIn(0, 100),
            headerGlassBlur = payload.headerGlassBlur.coerceIn(0, 56),
            headerGlassBorder = payload.headerGlassBorder.coerceIn(0, 100),
            headerGlassSheen = payload.headerGlassSheen.coerceIn(0, 150),
            headerGlassSaturation = payload.headerGlassSaturation.coerceIn(40, 240),
            headerGlassPill = payload.headerGlassPill,
            bottomGlassOpacity = (payload.bottomGlassOpacity ?: payload.headerGlassOpacity).coerceIn(0, 100),
            bottomGlassBlur = (payload.bottomGlassBlur ?: payload.headerGlassBlur).coerceIn(0, 56),
            bottomGlassBorder = (payload.bottomGlassBorder ?: payload.headerGlassBorder).coerceIn(0, 100),
            bottomGlassSheen = (payload.bottomGlassSheen ?: payload.headerGlassSheen).coerceIn(0, 150),
            bottomGlassSaturation = (payload.bottomGlassSaturation ?: payload.headerGlassSaturation).coerceIn(40, 240),
            playerGlassOpacity = (payload.playerGlassOpacity ?: payload.headerGlassOpacity).coerceIn(0, 100),
            playerGlassBlur = (payload.playerGlassBlur ?: payload.headerGlassBlur).coerceIn(0, 56),
            playerGlassBorder = (payload.playerGlassBorder ?: payload.headerGlassBorder).coerceIn(0, 100),
            playerGlassSheen = (payload.playerGlassSheen ?: payload.headerGlassSheen).coerceIn(0, 150),
            playerGlassSaturation = (payload.playerGlassSaturation ?: payload.headerGlassSaturation).coerceIn(40, 240),
            floatingMobileChrome = payload.floatingMobileChrome,
            floatingMobileChromeShape = when (payload.floatingMobileChromeShape.trim().lowercase()) {
                "squircle" -> "squircle"
                else -> "pill"
            },
            floatingMobileChromeCompact = payload.floatingMobileChromeCompact,
            navMenuBorder = payload.navMenuBorder,
            playerShadow = payload.playerShadow,
            surfaceEffect = surfaceEffect,
            surfaceEffectStrength = payload.surfaceEffectStrength.coerceIn(0, 150),
            chameleonMode = chameleonMode,
            circadianEnabled = payload.circadianEnabled,
            circadianDayTheme = payload.circadianDayTheme.trim().ifEmpty { "matcha" },
            circadianNightTheme = payload.circadianNightTheme.trim().ifEmpty { "espresso" },
            circadianDayStartHour = payload.circadianDayStartHour.coerceIn(0, 23),
            circadianNightStartHour = payload.circadianNightStartHour.coerceIn(0, 23),
        )
    }

    fun resolveCircadianThemeId(
        baseId: String?,
        style: VisualThemeStyle,
        hourOfDay: Int,
    ): String {
        if (!style.circadianEnabled) return baseId?.trim()?.lowercase() ?: WarmStone.id
        val hour = hourOfDay.coerceIn(0, 23)
        val dayStart = style.circadianDayStartHour.coerceIn(0, 23)
        val nightStart = style.circadianNightStartHour.coerceIn(0, 23)
        val isDay = if (dayStart < nightStart) {
            hour in dayStart until nightStart
        } else {
            hour >= dayStart || hour < nightStart
        }
        return (if (isDay) style.circadianDayTheme else style.circadianNightTheme).trim().lowercase()
    }

    fun applyChameleonTint(
        base: AppVisualTheme,
        palette: CoverAmbientPalette?,
    ): AppVisualTheme {
        if (
            palette == null ||
            palette == CoverAmbientPalette.Neutral ||
            palette.accent.alpha <= 0f ||
            base.style.chameleonMode == "off"
        ) {
            return base
        }
        // Custom themes synced from Web already carry Web's Chameleon palette; avoid double-tinting.
        if (base.id == "custom") return base
        val accent = palette.accent
        val onAccent = if (accent.luminance() > 0.42f) Color(0xFF0C0A09) else Color(0xFFFFFFFF)
        if (base.style.chameleonMode == "accent") {
            return base.copy(
                accent = accent,
                onAccent = onAccent,
                accentSecondary = palette.secondary,
            )
        }
        val bgRatio = if (base.isLight) 0.1f else 0.24f
        val surfaceRatio = if (base.isLight) 0.12f else 0.26f
        val borderRatio = if (base.isLight) 0.16f else 0.3f
        val tintedSurface = lerp(base.surface, palette.secondary, surfaceRatio)
        val tintedElevated = lerp(base.surfaceElevated, palette.secondary, surfaceRatio * 0.85f)
        val tintedBorder = lerp(base.border, palette.primary, borderRatio)
        val tintedTrack = lerp(base.trackColor, palette.primary, borderRatio)
        return base.copy(
            bg = lerp(base.bg, palette.primary, bgRatio),
            surface = tintedSurface,
            surfaceElevated = tintedElevated,
            border = tintedBorder,
            trackColor = tintedTrack,
            accent = accent,
            onAccent = onAccent,
            accentSecondary = palette.secondary,
        )
    }

    fun applyStyle(base: AppVisualTheme, style: VisualThemeStyle): AppVisualTheme {
        val rawBorder = base.trackColor.takeIf { it != Color.Transparent } ?: base.border
        val effectiveBorder = when {
            style.borders == "none" || style.borderStrength <= 0 -> Color.Transparent
            style.borders == "minimal" -> Color.Transparent
            style.borderStrength < 100 ->
                rawBorder.copy(alpha = (style.borderStrength / 100f).coerceIn(0.1f, 1f))
            style.borderStrength > 100 ->
                lerp(rawBorder, base.muted, ((style.borderStrength - 100) / 100f).coerceIn(0f, 0.6f))
            else -> rawBorder
        }
        val onDanger = if (base.danger.luminance() > 0.42f) Color(0xFF0C0A09) else Color(0xFFFFFFFF)
        return base.copy(
            border = effectiveBorder,
            trackColor = rawBorder,
            onDanger = onDanger,
            style = style,
        )
    }

    fun fromId(id: String?): AppVisualTheme =
        byId[id?.trim()?.lowercase()] ?: WarmStone

    fun resolve(
        id: String?,
        customJson: String?,
        styleJson: String? = null,
        hourOfDay: Int = java.util.Calendar.getInstance().get(java.util.Calendar.HOUR_OF_DAY),
    ): AppVisualTheme {
        var style = parseStyleJson(styleJson)
        val normalizedId = id?.trim()?.lowercase()
        val effectiveId = if (normalizedId == "custom") {
            "custom"
        } else {
            resolveCircadianThemeId(id, style, hourOfDay)
        }
        val isCustom = effectiveId == "custom" || effectiveId.startsWith("custom:")
        val base = if (isCustom) {
            val customPayload = customJson?.trim()?.takeIf { it.isNotEmpty() }?.let { raw ->
                runCatching { customJsonParser.decodeFromString<CustomVisualThemePayload>(raw) }.getOrNull()
            }
            if (customPayload?.style != null && styleJson.isNullOrBlank()) {
                style = parseStyleJson(customJsonParser.encodeToString(VisualThemeStylePayload.serializer(), customPayload.style))
            }
            fromCustomJson(customJson) ?: WarmStone
        } else {
            fromId(effectiveId)
        }
        return applyStyle(base, style)
    }
}


package com.audiobookserver.app.ui

import android.graphics.Bitmap
import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Harmonious, dark-UI-safe color set extracted from audiobook cover art
 * for rendering the full-screen player's ambient background aura and cover glow.
 */
@Immutable
data class CoverAmbientPalette(
    val primary: Color,
    val secondary: Color,
    val accent: Color,
    val glow: Color,
) {
    companion object {
        /**
         * Transparent neutral palette used while a cover bitmap is still loading,
         * preventing an orange flash before the real cover colors arrive.
         */
        val Neutral = CoverAmbientPalette(
            primary = Color.Transparent,
            secondary = Color.Transparent,
            accent = Color.Transparent,
            glow = Color.Transparent,
        )

        /**
         * Warm amber & deep bronze fallback used when no cover art is available
         * or when a cover is completely transparent/empty.
         */
        val DefaultFallback = CoverAmbientPalette(
            primary = Color(0xFF9A5B1A),
            secondary = Color(0xFF5C3317),
            accent = Color(0xFFB4691E),
            glow = Color(0xFFD9822B),
        )
    }
}

/**
 * Pure-Kotlin, zero-dependency color extractor that samples a cover bitmap
 * into hue buckets weighted by saturation and mid-range lightness, then normalizes
 * the top 3 distinct colors into a moody, dark-UI-friendly palette.
 */
object CoverPaletteExtractor {

    private const val SAMPLE_GRID = 24
    private const val HUE_BUCKETS = 24 // 15° per bucket
    private const val MIN_HUE_SEPARATION_DEG = 34f
    private const val MAX_CACHE_ENTRIES = 32

    private val cacheLock = Any()
    private val paletteCache = object : LinkedHashMap<String, CoverAmbientPalette>(
        MAX_CACHE_ENTRIES + 1,
        0.75f,
        true,
    ) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, CoverAmbientPalette>?): Boolean {
            return size > MAX_CACHE_ENTRIES
        }
    }

    fun getCached(key: String?): CoverAmbientPalette? {
        if (key.isNullOrBlank()) return null
        return synchronized(cacheLock) { paletteCache[key] }
    }

    fun putCached(key: String?, palette: CoverAmbientPalette) {
        if (key.isNullOrBlank()) return
        synchronized(cacheLock) { paletteCache[key] = palette }
    }

    fun extractAndCache(key: String?, bitmap: Bitmap?): CoverAmbientPalette {
        getCached(key)?.let { return it }
        val extracted = extractFromBitmap(bitmap)
        if (!key.isNullOrBlank() && bitmap != null && !bitmap.isRecycled) {
            putCached(key, extracted)
        }
        return extracted
    }

    fun clearCache() {
        synchronized(cacheLock) { paletteCache.clear() }
    }

    private data class Hsl(val h: Float, val s: Float, val l: Float)

    private class HueBucket {
        var totalWeight = 0.0
        var sumR = 0.0
        var sumG = 0.0
        var sumB = 0.0
        var sumS = 0.0
        var sumL = 0.0
        var count = 0

        fun add(r: Int, g: Int, b: Int, s: Float, l: Float, weight: Double) {
            totalWeight += weight
            sumR += r * weight
            sumG += g * weight
            sumB += b * weight
            sumS += s * weight
            sumL += l * weight
            count++
        }

        fun averageHsl(): Hsl {
            if (totalWeight <= 0.0) return Hsl(30f, 0.35f, 0.35f)
            val r = (sumR / totalWeight).roundToInt().coerceIn(0, 255)
            val g = (sumG / totalWeight).roundToInt().coerceIn(0, 255)
            val b = (sumB / totalWeight).roundToInt().coerceIn(0, 255)
            return rgbToHsl(r, g, b)
        }
    }

    fun extractFromBitmap(bitmap: Bitmap?): CoverAmbientPalette {
        if (bitmap == null || bitmap.isRecycled || bitmap.width <= 0 || bitmap.height <= 0) {
            return CoverAmbientPalette.DefaultFallback
        }
        val width = bitmap.width
        val height = bitmap.height
        val stepX = max(1, width / SAMPLE_GRID)
        val stepY = max(1, height / SAMPLE_GRID)
        val samples = IntArray(SAMPLE_GRID * SAMPLE_GRID)
        var idx = 0
        var y = stepY / 2
        while (y < height && idx < samples.size) {
            var x = stepX / 2
            while (x < width && idx < samples.size) {
                samples[idx++] = bitmap.getPixel(x, y)
                x += stepX
            }
            y += stepY
        }
        if (idx == 0) return CoverAmbientPalette.DefaultFallback
        return extractFromPixels(if (idx == samples.size) samples else samples.copyOf(idx))
    }

    fun extractFromPixels(pixels: IntArray): CoverAmbientPalette {
        if (pixels.isEmpty()) return CoverAmbientPalette.DefaultFallback

        val chromaticBuckets = Array(HUE_BUCKETS) { HueBucket() }
        val neutralBucket = HueBucket()
        var validPixels = 0

        for (argb in pixels) {
            val a = (argb ushr 24) and 0xFF
            if (a < 128) continue
            validPixels++

            val r = (argb ushr 16) and 0xFF
            val g = (argb ushr 8) and 0xFF
            val b = argb and 0xFF
            val hsl = rgbToHsl(r, g, b)

            // Favor mid-lightness pixels so pure black borders or pure white text don't dominate.
            val lightnessScore = 1.0 - abs(hsl.l - 0.48f) * 1.45
            val clampedLightnessScore = lightnessScore.coerceIn(0.12, 1.0)

            if (hsl.s < 0.14f) {
                neutralBucket.add(r, g, b, hsl.s, hsl.l, clampedLightnessScore * 0.5)
            } else {
                val saturationScore = 0.35 + hsl.s * 1.65
                val weight = saturationScore * clampedLightnessScore
                val bucketIdx = ((hsl.h / 360f) * HUE_BUCKETS).toInt().coerceIn(0, HUE_BUCKETS - 1)
                chromaticBuckets[bucketIdx].add(r, g, b, hsl.s, hsl.l, weight)
            }
        }

        if (validPixels == 0) return CoverAmbientPalette.DefaultFallback

        val rankedChromatic = chromaticBuckets
            .filter { it.count > 0 && it.totalWeight > 0.0 }
            .sortedByDescending { it.totalWeight }

        // Monochrome / near-grayscale cover: blend a refined cool-slate or warm-stone mood
        // with a subtle hint of warm amber so it never looks flat or muddy.
        if (rankedChromatic.isEmpty()) {
            val neutralHsl = if (neutralBucket.count > 0) neutralBucket.averageHsl() else Hsl(32f, 0.18f, 0.34f)
            val baseHue = if (neutralHsl.s > 0.03f) neutralHsl.h else 32f
            val primaryHsl = Hsl(baseHue, 0.24f, 0.34f)
            val secondaryHsl = Hsl((baseHue + 24f) % 360f, 0.20f, 0.25f)
            val accentHsl = Hsl((baseHue + 336f) % 360f, 0.28f, 0.38f)
            return CoverAmbientPalette(
                primary = hslToColor(primaryHsl),
                secondary = hslToColor(secondaryHsl),
                accent = hslToColor(accentHsl),
                glow = hslToColor(Hsl(baseHue, 0.32f, 0.44f)),
            )
        }

        val selected = mutableListOf<Hsl>()
        for (bucket in rankedChromatic) {
            val candidate = bucket.averageHsl()
            val isDistinct = selected.all { existing ->
                hueDistanceDeg(existing.h, candidate.h) >= MIN_HUE_SEPARATION_DEG
            }
            if (isDistinct) {
                selected.add(candidate)
                if (selected.size == 3) break
            }
        }

        val primaryRaw = selected[0]
        val secondaryRaw = selected.getOrNull(1) ?: Hsl(
            h = (primaryRaw.h + 38f) % 360f,
            s = (primaryRaw.s * 0.85f).coerceIn(0.28f, 0.65f),
            l = (primaryRaw.l * 0.82f).coerceIn(0.24f, 0.42f),
        )
        val accentRaw = selected.getOrNull(2) ?: Hsl(
            h = (primaryRaw.h + 325f) % 360f,
            s = (primaryRaw.s * 0.95f).coerceIn(0.32f, 0.72f),
            l = (primaryRaw.l * 1.05f).coerceIn(0.30f, 0.48f),
        )

        val primary = normalizeMoody(primaryRaw, minL = 0.28f, maxL = 0.46f, minS = 0.30f, maxS = 0.72f)
        val secondary = normalizeMoody(secondaryRaw, minL = 0.22f, maxL = 0.40f, minS = 0.26f, maxS = 0.66f)
        val accent = normalizeMoody(accentRaw, minL = 0.30f, maxL = 0.48f, minS = 0.34f, maxS = 0.76f)
        val glow = normalizeMoody(primaryRaw, minL = 0.38f, maxL = 0.56f, minS = 0.38f, maxS = 0.78f)

        return CoverAmbientPalette(
            primary = hslToColor(primary),
            secondary = hslToColor(secondary),
            accent = hslToColor(accent),
            glow = hslToColor(glow),
        )
    }

    private fun normalizeMoody(
        hsl: Hsl,
        minL: Float,
        maxL: Float,
        minS: Float,
        maxS: Float,
    ): Hsl {
        return Hsl(
            h = ((hsl.h % 360f) + 360f) % 360f,
            s = hsl.s.coerceIn(minS, maxS),
            l = hsl.l.coerceIn(minL, maxL),
        )
    }

    private fun hueDistanceDeg(h1: Float, h2: Float): Float {
        val diff = abs(h1 - h2) % 360f
        return min(diff, 360f - diff)
    }

    private fun rgbToHsl(r: Int, g: Int, b: Int): Hsl {
        val rf = r / 255f
        val gf = g / 255f
        val bf = b / 255f
        val maxC = max(rf, max(gf, bf))
        val minC = min(rf, min(gf, bf))
        val delta = maxC - minC
        val l = (maxC + minC) / 2f

        if (delta == 0f) {
            return Hsl(0f, 0f, l)
        }

        val s = if (l < 0.5f) delta / (maxC + minC) else delta / (2f - maxC - minC)
        val hRaw = when (maxC) {
            rf -> ((gf - bf) / delta) + (if (gf < bf) 6f else 0f)
            gf -> ((bf - rf) / delta) + 2f
            else -> ((rf - gf) / delta) + 4f
        }
        return Hsl((hRaw * 60f) % 360f, s.coerceIn(0f, 1f), l.coerceIn(0f, 1f))
    }

    private fun hslToColor(hsl: Hsl): Color {
        val c = (1f - abs(2f * hsl.l - 1f)) * hsl.s
        val x = c * (1f - abs((hsl.h / 60f) % 2f - 1f))
        val m = hsl.l - c / 2f
        val (r1, g1, b1) = when {
            hsl.h < 60f -> Triple(c, x, 0f)
            hsl.h < 120f -> Triple(x, c, 0f)
            hsl.h < 180f -> Triple(0f, c, x)
            hsl.h < 240f -> Triple(0f, x, c)
            hsl.h < 300f -> Triple(x, 0f, c)
            else -> Triple(c, 0f, x)
        }
        return Color(
            red = (r1 + m).coerceIn(0f, 1f),
            green = (g1 + m).coerceIn(0f, 1f),
            blue = (b1 + m).coerceIn(0f, 1f),
            alpha = 1f,
        )
    }
}

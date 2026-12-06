package com.audiobookserver.app.media

import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

data class SmartRewindResult(
    val rewindSec: Double,
    val targetPositionSec: Double,
)

object SmartRewindCalculator {
    const val DEFAULT_ENABLED = false
    const val DEFAULT_MAX_SEC = 30
    const val MIN_MAX_SEC = 5
    const val MAX_MAX_SEC = 120

    fun clampMaxSec(raw: Int): Int = raw.coerceIn(MIN_MAX_SEC, MAX_MAX_SEC)

    /**
     * Mirrors web/src/lib/smart-rewind.ts:
     * - < 10s       -> 0s
     * - 10s .. <1m  -> ~15% of max (min 2s)
     * - 1m .. <10m  -> ~35% of max
     * - 10m .. <60m -> ~65% of max
     * - >= 60m      -> 100% of max
     */
    fun compute(
        elapsedMs: Long,
        maxRewindSec: Int,
        currentPositionSec: Double,
        chapterStartSec: Double? = null,
    ): SmartRewindResult {
        val safePos = if (currentPositionSec.isFinite()) max(0.0, currentPositionSec) else 0.0
        if (elapsedMs < 10_000L || safePos <= 0.0) {
            return SmartRewindResult(rewindSec = 0.0, targetPositionSec = safePos)
        }

        val maxSec = clampMaxSec(maxRewindSec)
        val elapsedSec = elapsedMs / 1000.0

        val rawRewindSec = when {
            elapsedSec < 60.0 -> max(2, (maxSec * 0.15).roundToInt())
            elapsedSec < 600.0 -> (maxSec * 0.35).roundToInt()
            elapsedSec < 3600.0 -> (maxSec * 0.65).roundToInt()
            else -> maxSec
        }.coerceIn(0, maxSec)

        val floorSec = if (
            chapterStartSec != null &&
            chapterStartSec.isFinite() &&
            chapterStartSec > 0.0 &&
            safePos > chapterStartSec + 3.0
        ) {
            chapterStartSec
        } else {
            0.0
        }

        val targetPositionSec = max(floorSec, safePos - rawRewindSec.toDouble())
        val actualRewindSec = max(0.0, safePos - targetPositionSec)

        return SmartRewindResult(
            rewindSec = actualRewindSec,
            targetPositionSec = min(safePos, targetPositionSec),
        )
    }
}

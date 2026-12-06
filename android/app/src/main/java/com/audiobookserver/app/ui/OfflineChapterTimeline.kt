package com.audiobookserver.app.ui

import com.audiobookserver.app.data.BookDetailDto
import com.audiobookserver.app.data.ChapterDto
import com.audiobookserver.app.data.NativePlayerStateSnapshot
import kotlin.math.max
import kotlin.math.roundToInt

internal data class OfflineScrubberState(
    val mode: Mode,
    val currentSec: Double,
    val durationSec: Double,
    val rangeStartOverallSec: Double,
    val overallPositionSec: Double,
    val overallDurationSec: Double,
    val activeChapter: ChapterDto?,
    val activeChapterIndex: Int,
    val chapterCount: Int,
    val chapterHeading: String?,
) {
    enum class Mode {
        CHAPTER,
        BOOK,
    }

    val progressFraction: Float
        get() = if (durationSec > 0.0) (currentSec / durationSec).toFloat().coerceIn(0f, 1f) else 0f

    val remainingSec: Double
        get() = max(0.0, durationSec - currentSec)

    fun toOverallSec(sliderSec: Double): Double {
        val clamped = sliderSec.coerceIn(0.0, durationSec)
        return when (mode) {
            Mode.CHAPTER -> (rangeStartOverallSec + clamped).coerceIn(0.0, overallDurationSec)
            Mode.BOOK -> clamped.coerceIn(0.0, overallDurationSec)
        }
    }
}

internal object OfflineChapterTimeline {
    fun computeOverallPositionSec(
        book: BookDetailDto?,
        playerState: NativePlayerStateSnapshot,
    ): Double {
        if (book == null || book.tracks.isEmpty()) {
            return playerState.currentTime.coerceAtLeast(0.0)
        }
        val tracks = book.tracks.sortedBy { it.trackIndex }
        val activeIdx = playerState.trackIndex.coerceIn(0, tracks.lastIndex)
        var offset = 0.0
        for (i in 0 until activeIdx) {
            offset += tracks[i].durationSec.coerceAtLeast(0.0)
        }
        return (offset + playerState.currentTime.coerceAtLeast(0.0))
            .coerceAtMost(computeOverallDurationSec(book, playerState))
    }

    fun computeOverallDurationSec(
        book: BookDetailDto?,
        playerState: NativePlayerStateSnapshot,
    ): Double {
        if (book == null) return playerState.duration.coerceAtLeast(0.0)
        val sumTracks = book.tracks.sumOf { it.durationSec.coerceAtLeast(0.0) }
        return max(book.durationSec, max(sumTracks, playerState.duration)).coerceAtLeast(0.0)
    }

    fun findChapterAtOverallTime(
        chapters: List<ChapterDto>,
        overallSec: Double,
    ): Pair<Int, ChapterDto>? {
        if (chapters.isEmpty()) return null
        val sorted = chapters.sortedBy { it.chapterIndex }
        val pos = overallSec.coerceAtLeast(0.0)
        for (i in sorted.indices) {
            val ch = sorted[i]
            val isLast = i == sorted.lastIndex
            if (pos >= ch.startSec - 0.05 && (pos < ch.endSec - 0.05 || isLast)) {
                return i to ch
            }
        }
        return if (pos < sorted.first().startSec) {
            0 to sorted.first()
        } else {
            sorted.lastIndex to sorted.last()
        }
    }

    fun computeScrubberState(
        book: BookDetailDto?,
        playerState: NativePlayerStateSnapshot,
        useChapterTrack: Boolean,
    ): OfflineScrubberState {
        val overallDuration = computeOverallDurationSec(book, playerState)
        val overallPos = computeOverallPositionSec(book, playerState)
        val chapters = book?.chapters?.sortedBy { it.chapterIndex }.orEmpty()
        val found = findChapterAtOverallTime(chapters, overallPos)
        val activeIdx = found?.first ?: -1
        val activeChapter = found?.second
        val heading = activeChapter?.title?.takeIf { it.isNotBlank() }
            ?: book?.tracks?.sortedBy { it.trackIndex }?.getOrNull(playerState.trackIndex)?.let { track ->
                track.title?.takeIf { it.isNotBlank() } ?: "Track ${track.trackIndex + 1}"
            }

        if (useChapterTrack && activeChapter != null) {
            val chStart = activeChapter.startSec.coerceAtLeast(0.0)
            val chDur = max(0.0, activeChapter.endSec - chStart)
            if (chDur > 0.0) {
                return OfflineScrubberState(
                    mode = OfflineScrubberState.Mode.CHAPTER,
                    currentSec = (overallPos - chStart).coerceIn(0.0, chDur),
                    durationSec = chDur,
                    rangeStartOverallSec = chStart,
                    overallPositionSec = overallPos,
                    overallDurationSec = overallDuration,
                    activeChapter = activeChapter,
                    activeChapterIndex = activeIdx,
                    chapterCount = chapters.size,
                    chapterHeading = heading,
                )
            }
        }

        return OfflineScrubberState(
            mode = OfflineScrubberState.Mode.BOOK,
            currentSec = overallPos.coerceIn(0.0, overallDuration),
            durationSec = overallDuration,
            rangeStartOverallSec = 0.0,
            overallPositionSec = overallPos,
            overallDurationSec = overallDuration,
            activeChapter = activeChapter,
            activeChapterIndex = activeIdx,
            chapterCount = chapters.size,
            chapterHeading = heading,
        )
    }

    fun formatPlaybackRate(rate: Float): String {
        val rounded = (rate * 1000f).roundToInt() / 1000f
        val formatted = String.format(java.util.Locale.US, "%.3f", rounded)
            .replace(Regex("\\.?0+$"), "")
        return "${formatted}x"
    }

    fun formatSleepCountdown(remainingSec: Int?, kind: String): String? {
        if (kind == "end_of_chapter") return "EoC"
        if (remainingSec == null || remainingSec <= 0) return null
        val h = remainingSec / 3600
        val m = (remainingSec % 3600) / 60
        val s = remainingSec % 60
        return if (h > 0) {
            String.format(java.util.Locale.US, "%d:%02d:%02d", h, m, s)
        } else {
            String.format(java.util.Locale.US, "%d:%02d", m, s)
        }
    }
}

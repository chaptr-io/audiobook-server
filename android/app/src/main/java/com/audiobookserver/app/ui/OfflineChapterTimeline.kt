package com.audiobookserver.app.ui

import com.audiobookserver.app.data.BookDetailDto
import com.audiobookserver.app.data.ChapterDto
import com.audiobookserver.app.data.NativePlayerStateSnapshot
import com.audiobookserver.app.media.BookTimeline
import com.audiobookserver.app.media.ChapterTimelineHelper
import com.audiobookserver.app.media.TimelineChapter
import kotlin.math.max
import kotlin.math.roundToInt

internal data class PreparedBookTimeline(
    val normalizedBook: BookDetailDto?,
    val timeline: BookTimeline,
    val trackOffsets: DoubleArray,
    val sumTrackDurationSec: Double,
    val chaptersById: Map<String, ChapterDto>,
)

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
    val chapterTickFractions: List<Float> = emptyList(),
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
    private val TRAILING_ZERO_REGEX = Regex("\\.?0+$")

    fun prepareBookTimeline(book: BookDetailDto?): PreparedBookTimeline {
        val normalizedBook = book?.let { b ->
            if (b.tracks.size > 1) b.copy(tracks = b.tracks.sortedBy { it.trackIndex }) else b
        }
        val timeline = ChapterTimelineHelper.buildBookTimeline(normalizedBook)
        val tracks = normalizedBook?.tracks.orEmpty()
        val offsets = DoubleArray(tracks.size)
        var running = 0.0
        for (i in tracks.indices) {
            offsets[i] = running
            running += tracks[i].durationSec.coerceAtLeast(0.0)
        }
        val chaptersById = normalizedBook?.chapters?.associateBy { it.id }.orEmpty()
        return PreparedBookTimeline(
            normalizedBook = normalizedBook,
            timeline = timeline,
            trackOffsets = offsets,
            sumTrackDurationSec = running,
            chaptersById = chaptersById,
        )
    }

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

    fun findTimelineChapterAtOverallTime(
        chapters: List<TimelineChapter>,
        overallSec: Double,
    ): Pair<Int, TimelineChapter>? {
        if (chapters.isEmpty()) return null
        val pos = overallSec.coerceAtLeast(0.0)
        for (i in chapters.indices) {
            val ch = chapters[i]
            val isLast = i == chapters.lastIndex
            if (pos >= ch.bookStartSec - 0.05 && (pos < ch.bookEndSec - 0.05 || isLast)) {
                return i to ch
            }
        }
        return if (pos < chapters.first().bookStartSec) {
            0 to chapters.first()
        } else {
            chapters.lastIndex to chapters.last()
        }
    }

    fun computeScrubberState(
        book: BookDetailDto?,
        playerState: NativePlayerStateSnapshot,
        useChapterTrack: Boolean,
    ): OfflineScrubberState {
        return computeScrubberState(
            prepared = prepareBookTimeline(book),
            playerState = playerState,
            useChapterTrack = useChapterTrack,
        )
    }

    fun computeScrubberState(
        prepared: PreparedBookTimeline,
        playerState: NativePlayerStateSnapshot,
        useChapterTrack: Boolean,
    ): OfflineScrubberState {
        val normalizedBook = prepared.normalizedBook
        val timeline = prepared.timeline
        val bookDuration = if (normalizedBook == null) {
            playerState.duration.coerceAtLeast(0.0)
        } else {
            max(normalizedBook.durationSec, max(prepared.sumTrackDurationSec, playerState.duration))
                .coerceAtLeast(0.0)
        }
        val overallDuration = max(timeline.totalDurationSec, bookDuration)
        val overallPos = if (prepared.trackOffsets.isEmpty()) {
            playerState.currentTime.coerceAtLeast(0.0)
        } else {
            val activeIdx = playerState.trackIndex.coerceIn(0, prepared.trackOffsets.lastIndex)
            prepared.trackOffsets[activeIdx] + playerState.currentTime.coerceAtLeast(0.0)
        }.coerceIn(0.0, overallDuration)

        val found = findTimelineChapterAtOverallTime(timeline.chapters, overallPos)
        val activeIdx = found?.first ?: -1
        val activeTimelineChapter = found?.second
        val activeChapterDto = activeTimelineChapter?.let { tc -> prepared.chaptersById[tc.id] }
        val heading = activeTimelineChapter?.title?.takeIf { it.isNotBlank() }
            ?: normalizedBook?.tracks?.getOrNull(playerState.trackIndex)?.let { track ->
                track.title?.takeIf { it.isNotBlank() } ?: "Track ${track.trackIndex + 1}"
            }

        val chapterCoversPosition = activeTimelineChapter != null &&
            activeTimelineChapter.durationSec > 0.0 &&
            overallPos <= activeTimelineChapter.bookEndSec + 1.0

        if (useChapterTrack && chapterCoversPosition) {
            val ch = activeTimelineChapter
            return OfflineScrubberState(
                mode = OfflineScrubberState.Mode.CHAPTER,
                currentSec = (overallPos - ch.bookStartSec).coerceIn(0.0, ch.durationSec),
                durationSec = ch.durationSec,
                rangeStartOverallSec = ch.bookStartSec,
                overallPositionSec = overallPos,
                overallDurationSec = overallDuration,
                activeChapter = activeChapterDto,
                activeChapterIndex = activeIdx,
                chapterCount = timeline.chapters.size,
                chapterHeading = heading,
            )
        }

        val chapterTickFractions = if (overallDuration > 0.0 && timeline.chapters.size > 1) {
            timeline.chapters.mapNotNull { ch ->
                val frac = (ch.bookStartSec / overallDuration).toFloat()
                if (frac > 0.005f && frac < 0.995f) frac else null
            }
        } else {
            emptyList()
        }

        return OfflineScrubberState(
            mode = OfflineScrubberState.Mode.BOOK,
            currentSec = overallPos.coerceIn(0.0, overallDuration),
            durationSec = overallDuration,
            rangeStartOverallSec = 0.0,
            overallPositionSec = overallPos,
            overallDurationSec = overallDuration,
            activeChapter = activeChapterDto,
            activeChapterIndex = activeIdx,
            chapterCount = timeline.chapters.size,
            chapterHeading = heading,
            chapterTickFractions = chapterTickFractions,
        )
    }

    fun formatPlaybackRate(rate: Float): String {
        val rounded = (rate * 1000f).roundToInt() / 1000f
        val formatted = String.format(java.util.Locale.US, "%.3f", rounded)
            .replace(TRAILING_ZERO_REGEX, "")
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

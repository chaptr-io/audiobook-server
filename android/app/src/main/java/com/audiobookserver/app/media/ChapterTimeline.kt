package com.audiobookserver.app.media

import com.audiobookserver.app.data.BookDetailDto
import com.audiobookserver.app.data.TrackDto
import kotlin.math.max

data class TimelineChapter(
    val id: String,
    val index: Int,
    val title: String,
    val trackId: String,
    val trackIndex: Int,
    val trackStartSec: Double,
    val trackEndSec: Double,
    val bookStartSec: Double,
    val bookEndSec: Double,
    val durationSec: Double,
)

data class BookTimeline(
    val tracks: List<TrackDto>,
    val trackOffsets: List<Double>,
    val totalDurationSec: Double,
    val chapters: List<TimelineChapter>,
)

data class ResolvedBookPosition(
    val trackIndex: Int,
    val trackId: String,
    val trackPositionSec: Double,
    val overallSec: Double,
)

data class PrevChapterTarget(
    val kind: Kind,
    val chapter: TimelineChapter,
) {
    enum class Kind { RESTART, PREVIOUS }
}

object ChapterTimelineHelper {
    const val PREV_CHAPTER_RESTART_THRESHOLD_SEC = 5.0
    private const val CHAPTER_START_TOLERANCE_SEC = 0.1
    private val AUDIO_EXT_RE = Regex("\\.(mp3|m4b|m4a|ogg|opus|flac|wav|aac|wma)$", RegexOption.IGNORE_CASE)

    fun buildBookTimeline(book: BookDetailDto?): BookTimeline {
        if (book == null) {
            return BookTimeline(emptyList(), emptyList(), 0.0, emptyList())
        }
        val tracks = book.tracks
        val offsets = mutableListOf<Double>()
        val trackIndexById = HashMap<String, Int>(tracks.size)
        var acc = 0.0
        tracks.forEachIndexed { idx, track ->
            offsets.add(acc)
            trackIndexById[track.id] = idx
            acc += max(0.0, track.durationSec)
        }
        val totalDuration = if (acc > 0.0) acc else max(0.0, book.durationSec)

        if (book.chapters.isNotEmpty()) {
            val ordered = book.chapters
                .filter { trackIndexById.containsKey(it.trackId) }
                .sortedWith(
                    compareBy<com.audiobookserver.app.data.ChapterDto>(
                        { trackIndexById[it.trackId] ?: 0 },
                        { it.chapterIndex },
                        { it.startSec },
                    )
                )
            val chapters = ordered.mapIndexed { idx, ch ->
                val trackIdx = trackIndexById[ch.trackId]!!
                val track = tracks[trackIdx]
                val trackOffset = offsets[trackIdx]
                val trackStart = max(0.0, ch.startSec)
                var trackEnd = ch.endSec
                if (!trackEnd.isFinite() || trackEnd <= trackStart) {
                    val nextSame = ordered.getOrNull(idx + 1)
                    trackEnd = if (nextSame != null && nextSame.trackId == ch.trackId && nextSame.startSec > trackStart) {
                        nextSame.startSec
                    } else {
                        max(trackStart, track.durationSec)
                    }
                }
                val bookStart = trackOffset + trackStart
                var bookEnd = trackOffset + max(trackStart, trackEnd)
                val nextChapter = ordered.getOrNull(idx + 1)
                if (nextChapter != null) {
                    val nextTrackIdx = trackIndexById[nextChapter.trackId]!!
                    val nextBookStart = offsets[nextTrackIdx] + max(0.0, nextChapter.startSec)
                    if (nextBookStart > bookEnd) {
                        bookEnd = nextBookStart
                    }
                } else if (totalDuration > bookEnd && trackEnd >= track.durationSec - 0.5) {
                    bookEnd = totalDuration
                }
                TimelineChapter(
                    id = ch.id,
                    index = idx,
                    title = ch.title.ifBlank { "Chapter ${idx + 1}" },
                    trackId = ch.trackId,
                    trackIndex = trackIdx,
                    trackStartSec = trackStart,
                    trackEndSec = max(trackStart, trackEnd),
                    bookStartSec = bookStart,
                    bookEndSec = bookEnd,
                    durationSec = max(0.0, bookEnd - bookStart),
                )
            }
            return BookTimeline(tracks, offsets, totalDuration, chapters)
        }

        if (tracks.size > 1) {
            val chapters = tracks.mapIndexed { idx, track ->
                val trackOffset = offsets[idx]
                val dur = max(0.0, track.durationSec)
                val cleanTitle = track.title?.takeIf { it.isNotBlank() }
                    ?: track.filename.replace(AUDIO_EXT_RE, "").trim().ifBlank { "Part ${idx + 1}" }
                TimelineChapter(
                    id = "track:${track.id}",
                    index = idx,
                    title = cleanTitle,
                    trackId = track.id,
                    trackIndex = idx,
                    trackStartSec = 0.0,
                    trackEndSec = dur,
                    bookStartSec = trackOffset,
                    bookEndSec = trackOffset + dur,
                    durationSec = dur,
                )
            }
            return BookTimeline(tracks, offsets, totalDuration, chapters)
        }

        return BookTimeline(tracks, offsets, totalDuration, emptyList())
    }

    fun computeOverallPosition(tracks: List<TrackDto>, trackIndex: Int, positionSec: Double): Double {
        if (tracks.isEmpty()) return 0.0
        val clampedIdx = trackIndex.coerceIn(0, tracks.lastIndex)
        var acc = 0.0
        for (i in 0 until clampedIdx) {
            acc += max(0.0, tracks[i].durationSec)
        }
        return acc + max(0.0, positionSec)
    }

    fun resolveBookPosition(tracks: List<TrackDto>, overallSec: Double, fallbackDurationSec: Double = 0.0): ResolvedBookPosition? {
        if (tracks.isEmpty()) return null
        val totalTrackDur = tracks.sumOf { max(0.0, it.durationSec) }
        val maxDur = if (totalTrackDur > 0) totalTrackDur else max(0.0, fallbackDurationSec)
        val target = overallSec.coerceIn(0.0, maxDur)

        var acc = 0.0
        for (i in tracks.indices) {
            val dur = max(0.0, tracks[i].durationSec)
            if (target < acc + dur || i == tracks.lastIndex) {
                return ResolvedBookPosition(
                    trackIndex = i,
                    trackId = tracks[i].id,
                    trackPositionSec = (target - acc).coerceIn(0.0, dur),
                    overallSec = target,
                )
            }
            acc += dur
        }
        return null
    }

    fun findActiveChapterIndex(timeline: BookTimeline, trackId: String?, trackPositionSec: Double): Int {
        if (timeline.chapters.isEmpty() || trackId == null) return -1
        val trackIdx = timeline.tracks.indexOfFirst { it.id == trackId }
        if (trackIdx < 0) return -1
        val overallSec = (timeline.trackOffsets.getOrNull(trackIdx) ?: 0.0) + max(0.0, trackPositionSec)
        val idx = timeline.chapters.indexOfLast { ch ->
            overallSec + CHAPTER_START_TOLERANCE_SEC >= ch.bookStartSec
        }
        return if (idx >= 0) idx else 0
    }

    fun getNextChapterTarget(timeline: BookTimeline, activeIndex: Int): TimelineChapter? {
        if (timeline.chapters.isEmpty()) return null
        if (activeIndex < 0) return timeline.chapters.first()
        return timeline.chapters.getOrNull(activeIndex + 1)
    }

    fun getPrevChapterTarget(
        timeline: BookTimeline,
        activeIndex: Int,
        overallTimeSec: Double,
        restartThresholdSec: Double = PREV_CHAPTER_RESTART_THRESHOLD_SEC,
    ): PrevChapterTarget? {
        if (timeline.chapters.isEmpty()) return null
        val currentIdx = if (activeIndex >= 0) activeIndex else 0
        val current = timeline.chapters.getOrNull(currentIdx) ?: return null
        val elapsedInChapter = overallTimeSec - current.bookStartSec
        if (currentIdx == 0 || elapsedInChapter > restartThresholdSec) {
            return PrevChapterTarget(PrevChapterTarget.Kind.RESTART, current)
        }
        val prev = timeline.chapters[currentIdx - 1]
        return PrevChapterTarget(PrevChapterTarget.Kind.PREVIOUS, prev)
    }
}

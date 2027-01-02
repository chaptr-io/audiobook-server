package com.audiobookserver.app.media

import com.audiobookserver.app.data.BookDetailDto
import com.audiobookserver.app.data.ProgressDto
import com.audiobookserver.app.data.TrackDto
import kotlin.math.max
import kotlin.math.min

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

data class ResolvedProgressTarget(
    val trackIndex: Int,
    val trackId: String,
    val positionSec: Double,
    val wasRemapped: Boolean,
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
    private val TRACK_CHAPTER_KEYWORD_RE = Regex(
        "^(chapter|ch\\.?|part|pt\\.?|track|trk\\.?|disc|disk|cd|section|sec\\.?|episode|ep\\.?|prologue|epilogue|intro|introduction|outro|appendix|interlude)\\b",
        RegexOption.IGNORE_CASE,
    )
    private val LEADING_ZEROS_LABEL_RE = Regex(
        "^(chapter|ch\\.?|part|pt\\.?|track|trk\\.?|disc|disk|cd|section|sec\\.?|episode|ep\\.?)\\s+0+(\\d+)\\b",
        RegexOption.IGNORE_CASE,
    )
    private val TRAILING_NUMBER_RE = Regex("^(.+?)\\s+(\\d+)$")
    private val PURE_DIGITS_RE = Regex("^\\d+$")
    private val EDGE_SEPARATORS_RE = Regex("^[\\s\\-–—:|_]+|[\\s\\-–—:|_]+$")
    private val PREFIX_SEP_RE = Regex("(?:\\s*[-–—:|]\\s+|\\s+[-–—:|]\\s*|_+|[.]\\s+)")
    private val SUFFIX_SEP_RE = Regex("(?:\\s+[-–—:|]\\s*|\\s*[-–—:|]\\s+|_+)")
    private val WHITESPACE_RE = Regex("\\s+")

    private fun normalizeForComparison(value: String): String = value.trim().replace(WHITESPACE_RE, " ").lowercase()

    private fun findLongestCommonPrefix(values: List<String>): String {
        if (values.size < 2) return ""
        val first = values[0]
        var len = first.length
        for (i in 1 until values.size) {
            val cur = values[i]
            len = minOf(len, cur.length)
            var j = 0
            while (j < len && first[j].lowercaseChar() == cur[j].lowercaseChar()) {
                j++
            }
            len = j
            if (len == 0) return ""
        }
        return first.substring(0, len)
    }

    private fun findLongestCommonSuffix(values: List<String>): String {
        if (values.size < 2) return ""
        val first = values[0]
        var len = first.length
        for (i in 1 until values.size) {
            val cur = values[i]
            len = minOf(len, cur.length)
            var j = 0
            while (
                j < len &&
                first[first.length - 1 - j].lowercaseChar() == cur[cur.length - 1 - j].lowercaseChar()
            ) {
                j++
            }
            len = j
            if (len == 0) return ""
        }
        return first.substring(first.length - len)
    }

    private fun findLastPrefixSeparatorEnd(prefix: String): Int {
        var lastEnd = 0
        for (match in PREFIX_SEP_RE.findAll(prefix)) {
            if (match.range.first > 0) {
                lastEnd = match.range.last + 1
            }
        }
        return lastEnd
    }

    private fun findFirstSuffixSeparatorStart(suffix: String): Int {
        val match = SUFFIX_SEP_RE.find(suffix) ?: return -1
        return match.range.first
    }

    fun resolveFallbackTrackTitles(tracks: List<TrackDto>, bookTitle: String? = null): List<String> {
        if (tracks.isEmpty()) return emptyList()

        val nonBlankTitles = tracks.mapNotNull { it.title?.trim()?.takeIf { s -> s.isNotEmpty() } }
        val uniqueNormalizedTitles = nonBlankTitles.map { normalizeForComparison(it) }.toSet()
        val normalizedBookTitle = bookTitle?.let { normalizeForComparison(it) } ?: ""
        val titlesAreUseless = nonBlankTitles.isEmpty() ||
            (nonBlankTitles.size > 1 && uniqueNormalizedTitles.size <= 1) ||
            (
                normalizedBookTitle.isNotEmpty() &&
                    nonBlankTitles.all { normalizeForComparison(it) == normalizedBookTitle }
                )

        var labels = tracks.map { track ->
            val raw = if (titlesAreUseless) {
                track.filename.replace(AUDIO_EXT_RE, "")
            } else {
                track.title?.trim()?.takeIf { it.isNotEmpty() }
                    ?: track.filename.replace(AUDIO_EXT_RE, "")
            }
            raw.trim()
        }

        if (labels.size > 1 && labels.all { it.isNotEmpty() }) {
            val lcp = findLongestCommonPrefix(labels)
            val prefixCut = findLastPrefixSeparatorEnd(lcp)
            if (prefixCut > 0) {
                val prefixHead = lcp.substring(0, prefixCut).replace(EDGE_SEPARATORS_RE, "").trim()
                if (prefixHead.isNotEmpty() && !TRACK_CHAPTER_KEYWORD_RE.containsMatchIn(prefixHead)) {
                    val stripped = labels.map { it.substring(prefixCut).trim() }
                    if (stripped.all { it.isNotEmpty() }) {
                        labels = stripped
                    }
                }
            }

            val trailingMatches = labels.mapNotNull { TRAILING_NUMBER_RE.matchEntire(it) }
            if (trailingMatches.size == labels.size && trailingMatches.isNotEmpty()) {
                val firstHead = normalizeForComparison(trailingMatches[0].groupValues[1])
                if (
                    firstHead.isNotEmpty() &&
                    !TRACK_CHAPTER_KEYWORD_RE.containsMatchIn(firstHead) &&
                    trailingMatches.all { normalizeForComparison(it.groupValues[1]) == firstHead }
                ) {
                    labels = trailingMatches.map { it.groupValues[2] }
                }
            }

            val lcs = findLongestCommonSuffix(labels)
            val suffixStart = findFirstSuffixSeparatorStart(lcs)
            if (suffixStart >= 0) {
                val suffixLen = lcs.length - suffixStart
                if (suffixLen > 0) {
                    val stripped = labels.map { it.substring(0, it.length - suffixLen).trim() }
                    if (stripped.all { it.isNotEmpty() }) {
                        labels = stripped
                    }
                }
            }
        }

        return labels.mapIndexed { idx, raw ->
            val cleaned = raw.replace(EDGE_SEPARATORS_RE, "").trim()
            when {
                cleaned.isEmpty() -> "Chapter ${idx + 1}"

                PURE_DIGITS_RE.matches(cleaned) -> {
                    val parsed = cleaned.toIntOrNull()
                    if (parsed != null) "Chapter $parsed" else "Chapter ${idx + 1}"
                }

                else -> LEADING_ZEROS_LABEL_RE.replace(cleaned) { m ->
                    val keyword = m.groupValues[1]
                    val num = m.groupValues[2].toIntOrNull()
                    if (num != null) "$keyword $num" else m.value
                }
            }
        }
    }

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
            val chapters = ordered.mapIndexedNotNull { idx, ch ->
                val trackIdx = trackIndexById[ch.trackId] ?: return@mapIndexedNotNull null
                val track = tracks.getOrNull(trackIdx) ?: return@mapIndexedNotNull null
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
                val nextTrackIdx = nextChapter?.let { trackIndexById[it.trackId] }
                if (nextChapter != null && nextTrackIdx != null) {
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
            val resolvedTitles = resolveFallbackTrackTitles(tracks, book.title)
            val chapters = tracks.mapIndexed { idx, track ->
                val trackOffset = offsets[idx]
                val dur = max(0.0, track.durationSec)
                val cleanTitle = resolvedTitles.getOrNull(idx)?.takeIf { it.isNotBlank() }
                    ?: "Chapter ${idx + 1}"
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
                val localPos = if (dur > 0.0) (target - acc).coerceIn(0.0, dur) else max(0.0, target - acc)
                return ResolvedBookPosition(
                    trackIndex = i,
                    trackId = tracks[i].id,
                    trackPositionSec = localPos,
                    overallSec = target,
                )
            }
            acc += dur
        }
        return null
    }

    /**
     * Resolves a progress position (which may reference a trackId from another book version,
     * e.g. a converted single-file M4B vs. a locally downloaded multi-track MP3) onto [tracks].
     * When [trackId] is not present in [tracks], maps [overallPositionSec] (falling back to
     * [positionSec]) across [tracks] instead of dumping the raw timestamp onto track 0.
     */
    fun resolveProgressForTracks(
        tracks: List<TrackDto>,
        trackId: String?,
        positionSec: Double,
        overallPositionSec: Double? = null,
        fallbackDurationSec: Double = 0.0,
    ): ResolvedProgressTarget {
        val rawPos = if (positionSec.isFinite()) max(0.0, positionSec) else 0.0
        if (tracks.isEmpty()) {
            return ResolvedProgressTarget(
                trackIndex = 0,
                trackId = trackId.orEmpty(),
                positionSec = rawPos,
                wasRemapped = false,
            )
        }

        if (!trackId.isNullOrBlank()) {
            val idx = tracks.indexOfFirst { it.id == trackId }
            if (idx >= 0) {
                val track = tracks[idx]
                val dur = max(0.0, track.durationSec)
                return ResolvedProgressTarget(
                    trackIndex = idx,
                    trackId = track.id,
                    positionSec = if (dur > 0.0) min(rawPos, dur) else rawPos,
                    wasRemapped = false,
                )
            }

            val overallTarget = overallPositionSec?.takeIf { it.isFinite() && it >= 0.0 } ?: rawPos
            val mapped = resolveBookPosition(tracks, overallTarget, fallbackDurationSec)
            if (mapped != null) {
                return ResolvedProgressTarget(
                    trackIndex = mapped.trackIndex,
                    trackId = mapped.trackId,
                    positionSec = mapped.trackPositionSec,
                    wasRemapped = true,
                )
            }
        }

        val overallFallback = overallPositionSec?.takeIf { it.isFinite() && it > 0.0 } ?: rawPos
        val firstTrack = tracks.first()
        val firstDur = max(0.0, firstTrack.durationSec)
        if (overallFallback > 0.0 && tracks.size > 1 && firstDur > 0.0 && overallFallback > firstDur) {
            val mapped = resolveBookPosition(tracks, overallFallback, fallbackDurationSec)
            if (mapped != null) {
                return ResolvedProgressTarget(
                    trackIndex = mapped.trackIndex,
                    trackId = mapped.trackId,
                    positionSec = mapped.trackPositionSec,
                    wasRemapped = true,
                )
            }
        }

        return ResolvedProgressTarget(
            trackIndex = 0,
            trackId = firstTrack.id,
            positionSec = if (firstDur > 0.0) min(rawPos, firstDur) else rawPos,
            wasRemapped = false,
        )
    }

    fun resolveProgressForTracks(
        tracks: List<TrackDto>,
        progress: ProgressDto,
        fallbackDurationSec: Double = 0.0,
    ): ResolvedProgressTarget = resolveProgressForTracks(
        tracks = tracks,
        trackId = progress.trackId,
        positionSec = progress.positionSec,
        overallPositionSec = progress.overallPositionSec,
        fallbackDurationSec = fallbackDurationSec,
    )

    fun remapProgressToTracks(
        tracks: List<TrackDto>,
        progress: ProgressDto?,
        fallbackDurationSec: Double = 0.0,
    ): ProgressDto? {
        if (progress == null || tracks.isEmpty()) return progress
        val isResetToUnread = !progress.isFinished && progress.positionSec <= 0.0 && progress.trackId.isNullOrBlank()
        if (isResetToUnread || progress.isFinished) return progress
        val resolved = resolveProgressForTracks(tracks, progress, fallbackDurationSec)
        if (!resolved.wasRemapped) return progress
        return progress.copy(
            trackId = resolved.trackId,
            positionSec = resolved.positionSec,
        )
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

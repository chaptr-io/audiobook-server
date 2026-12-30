package com.audiobookserver.app.media

import kotlin.math.abs
import kotlin.math.floor

data class SeriesBookCandidate(
    val id: String,
    val title: String? = null,
    val sequence: String?,
    val isFinished: Boolean = false,
    val dramatized: Boolean = false,
    val hasAudio: Boolean = true,
)

object NextInSeriesResolver {
    private val SEQUENCE_PREFIX_RE = Regex("^(?:book\\s*)?#?\\s*", RegexOption.IGNORE_CASE)
    private val STRICT_NUMBER_RE = Regex("^\\d+(?:\\.\\d+)?$")
    private const val FLOAT_EPSILON = 1e-9

    fun parseSeriesSequenceNumber(sequence: String?): Double? {
        if (sequence.isNullOrBlank()) return null
        val cleaned = sequence.trim().replaceFirst(SEQUENCE_PREFIX_RE, "").trim()
        if (cleaned.isEmpty() || !STRICT_NUMBER_RE.matches(cleaned)) return null
        val parsed = cleaned.toDoubleOrNull() ?: return null
        return if (parsed.isFinite()) parsed else null
    }

    fun findNextConsecutiveSeriesBook(
        currentBookId: String,
        currentSequence: String?,
        candidates: List<SeriesBookCandidate>,
        includeDecimals: Boolean = true,
        preferredDramatized: Boolean? = null,
    ): SeriesBookCandidate? {
        val currentNum = parseSeriesSequenceNumber(currentSequence) ?: return null
        val nextInteger = floor(currentNum) + 1.0

        val eligible = mutableListOf<Pair<SeriesBookCandidate, Double>>()
        for (candidate in candidates) {
            if (candidate.id == currentBookId || !candidate.hasAudio) continue
            val num = parseSeriesSequenceNumber(candidate.sequence) ?: continue
            if (includeDecimals) {
                if (num > currentNum + FLOAT_EPSILON && num <= nextInteger + FLOAT_EPSILON) {
                    eligible.add(candidate to num)
                }
            } else {
                val isInteger = abs(num - floor(num)) < FLOAT_EPSILON
                if (isInteger && abs(num - nextInteger) < FLOAT_EPSILON) {
                    eligible.add(candidate to num)
                }
            }
        }

        if (eligible.isEmpty()) return null

        eligible.sortWith(
            Comparator { a, b ->
                if (preferredDramatized != null) {
                    val aMatch = if (a.first.dramatized == preferredDramatized) 0 else 1
                    val bMatch = if (b.first.dramatized == preferredDramatized) 0 else 1
                    if (aMatch != bMatch) return@Comparator aMatch - bMatch
                }
                val numDiff = a.second - b.second
                if (abs(numDiff) > FLOAT_EPSILON) {
                    if (numDiff < 0) -1 else 1
                } else {
                    val titleCmp = (a.first.title ?: "").compareTo(b.first.title ?: "", ignoreCase = true)
                    if (titleCmp != 0) titleCmp else a.first.id.compareTo(b.first.id)
                }
            }
        )

        return eligible.firstOrNull()?.first
    }
}

package com.audiobookserver.app.media

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class NextInSeriesResolverTest {
    private val books = listOf(
        SeriesBookCandidate(id = "b1", title = "Book 1", sequence = "1"),
        SeriesBookCandidate(id = "b1.5", title = "Novella 1.5", sequence = "1.5"),
        SeriesBookCandidate(id = "b2", title = "Book 2", sequence = "2"),
        SeriesBookCandidate(id = "b2.5", title = "Novella 2.5", sequence = "2.5"),
        SeriesBookCandidate(id = "b4", title = "Book 4", sequence = "4"),
    )

    @Test
    fun parsesValidSequenceNumbersAndRejectsRanges() {
        assertEquals(1.5, NextInSeriesResolver.parseSeriesSequenceNumber("#1.5"))
        assertEquals(2.0, NextInSeriesResolver.parseSeriesSequenceNumber("Book 2"))
        assertNull(NextInSeriesResolver.parseSeriesSequenceNumber("1-3"))
        assertNull(NextInSeriesResolver.parseSeriesSequenceNumber("Prequel"))
        assertNull(NextInSeriesResolver.parseSeriesSequenceNumber(null))
    }

    @Test
    fun advancesWithDecimalsWhenEnabledAndBlocksSkips() {
        assertEquals(
            "b1.5",
            NextInSeriesResolver.findNextConsecutiveSeriesBook("b1", "1", books, includeDecimals = true)?.id
        )
        assertEquals(
            "b2",
            NextInSeriesResolver.findNextConsecutiveSeriesBook("b1.5", "1.5", books, includeDecimals = true)?.id
        )
        assertNull(
            NextInSeriesResolver.findNextConsecutiveSeriesBook("b2.5", "2.5", books, includeDecimals = true)
        )
    }

    @Test
    fun strictIntegerModeSkipsDecimalsAndRequiresNextInteger() {
        assertEquals(
            "b2",
            NextInSeriesResolver.findNextConsecutiveSeriesBook("b1", "1", books, includeDecimals = false)?.id
        )
        assertEquals(
            "b2",
            NextInSeriesResolver.findNextConsecutiveSeriesBook("b1.5", "1.5", books, includeDecimals = false)?.id
        )
        assertNull(
            NextInSeriesResolver.findNextConsecutiveSeriesBook("b2", "2", books, includeDecimals = false)
        )
    }

    @Test
    fun prefersMatchingDramatizedEditionAndFallsBackWhenUnavailable() {
        val mixed = listOf(
            SeriesBookCandidate(id = "std-1", title = "Book 1", sequence = "1", dramatized = false),
            SeriesBookCandidate(id = "dram-1", title = "Book 1", sequence = "1", dramatized = true),
            SeriesBookCandidate(id = "std-2", title = "Book 2", sequence = "2", dramatized = false),
            SeriesBookCandidate(id = "dram-2", title = "Book 2", sequence = "2", dramatized = true),
            SeriesBookCandidate(id = "std-3", title = "Book 3", sequence = "3", dramatized = false),
        )
        assertEquals(
            "dram-2",
            NextInSeriesResolver.findNextConsecutiveSeriesBook(
                "dram-1",
                "1",
                mixed,
                includeDecimals = true,
                preferredDramatized = true,
            )?.id
        )
        assertEquals(
            "std-2",
            NextInSeriesResolver.findNextConsecutiveSeriesBook(
                "std-1",
                "1",
                mixed,
                includeDecimals = true,
                preferredDramatized = false,
            )?.id
        )
        assertEquals(
            "std-3",
            NextInSeriesResolver.findNextConsecutiveSeriesBook(
                "dram-2",
                "2",
                mixed,
                includeDecimals = true,
                preferredDramatized = true,
            )?.id
        )
    }
}

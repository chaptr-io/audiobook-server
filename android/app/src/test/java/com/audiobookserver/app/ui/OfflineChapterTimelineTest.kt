package com.audiobookserver.app.ui

import com.audiobookserver.app.data.BookDetailDto
import com.audiobookserver.app.data.ChapterDto
import com.audiobookserver.app.data.NativePlayerStateSnapshot
import com.audiobookserver.app.data.TrackDto
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class OfflineChapterTimelineTest {

    private fun sampleBook(): BookDetailDto = BookDetailDto(
        id = "b1",
        libraryId = "lib1",
        title = "Sample Book",
        author = "Author Name",
        durationSec = 300.0,
        tracks = listOf(
            TrackDto(id = "t1", bookId = "b1", filename = "01.mp3", title = "Part 1", trackIndex = 0, durationSec = 100.0),
            TrackDto(id = "t2", bookId = "b1", filename = "02.mp3", title = "Part 2", trackIndex = 1, durationSec = 200.0),
        ),
        chapters = listOf(
            // Track-local timestamps matching the server API schema
            ChapterDto(id = "c1", bookId = "b1", trackId = "t1", chapterIndex = 0, title = "Chapter 1", startSec = 0.0, endSec = 100.0),
            ChapterDto(id = "c2", bookId = "b1", trackId = "t2", chapterIndex = 1, title = "Chapter 2", startSec = 0.0, endSec = 120.0),
            ChapterDto(id = "c3", bookId = "b1", trackId = "t2", chapterIndex = 2, title = "Chapter 3", startSec = 120.0, endSec = 200.0),
        ),
    )

    @Test
    fun `computes chapter-track scrubber state and overall seek conversion`() {
        val state = NativePlayerStateSnapshot(
            bookId = "b1",
            trackIndex = 1,
            trackId = "t2",
            currentTime = 50.0, // overall = 150.0 -> inside Chapter 2 (100..220)
            duration = 200.0,
            useChapterTrack = true,
        )

        val scrubber = OfflineChapterTimeline.computeScrubberState(sampleBook(), state, useChapterTrack = true)
        assertEquals(OfflineScrubberState.Mode.CHAPTER, scrubber.mode)
        assertEquals("Chapter 2", scrubber.chapterHeading)
        assertEquals(1, scrubber.activeChapterIndex)
        assertEquals(50.0, scrubber.currentSec, 0.01)
        assertEquals(120.0, scrubber.durationSec, 0.01)
        assertEquals(70.0, scrubber.remainingSec, 0.01)
        assertEquals(150.0, scrubber.overallPositionSec, 0.01)
        assertEquals(180.0, scrubber.toOverallSec(80.0), 0.01)
    }

    @Test
    fun `computes full-book scrubber state when chapter track disabled`() {
        val state = NativePlayerStateSnapshot(
            bookId = "b1",
            trackIndex = 1,
            trackId = "t2",
            currentTime = 50.0,
            duration = 200.0,
            useChapterTrack = false,
        )

        val scrubber = OfflineChapterTimeline.computeScrubberState(sampleBook(), state, useChapterTrack = false)
        assertEquals(OfflineScrubberState.Mode.BOOK, scrubber.mode)
        assertEquals("Chapter 2", scrubber.chapterHeading)
        assertEquals(150.0, scrubber.currentSec, 0.01)
        assertEquals(300.0, scrubber.durationSec, 0.01)
        assertEquals(200.0, scrubber.toOverallSec(200.0), 0.01)
    }

    @Test
    fun `formats playback rates and sleep countdowns cleanly`() {
        assertEquals("1x", OfflineChapterTimeline.formatPlaybackRate(1.0f))
        assertEquals("1.025x", OfflineChapterTimeline.formatPlaybackRate(1.025f))
        assertEquals("1.075x", OfflineChapterTimeline.formatPlaybackRate(1.075f))
        assertEquals("1.25x", OfflineChapterTimeline.formatPlaybackRate(1.25f))
        assertEquals("1.5x", OfflineChapterTimeline.formatPlaybackRate(1.50f))
        assertEquals("EoC", OfflineChapterTimeline.formatSleepCountdown(null, "end_of_chapter"))
        assertEquals("14:05", OfflineChapterTimeline.formatSleepCountdown(845, "minutes"))
        assertEquals("1:05:00", OfflineChapterTimeline.formatSleepCountdown(3900, "minutes"))
        assertNull(OfflineChapterTimeline.formatSleepCountdown(0, "off"))
    }

    @Test
    fun `falls back to book scrubber when stub chapter metadata ends before playback position`() {
        val stubBook = BookDetailDto(
            id = "b2",
            libraryId = "lib1",
            title = "Death World",
            author = "B. V. Larson",
            durationSec = 46_440.0, // 12h 54m
            tracks = listOf(
                TrackDto(
                    id = "t1",
                    bookId = "b2",
                    filename = "death-world.m4b",
                    title = "Death World",
                    trackIndex = 0,
                    durationSec = 46_440.0,
                ),
            ),
            chapters = listOf(
                // Stub/truncated intro chapter ending at 0.4s on a 12h54m book
                ChapterDto(
                    id = "c0",
                    bookId = "b2",
                    trackId = "t1",
                    chapterIndex = 0,
                    title = "Death World Undying Mercenaries, Book 5",
                    startSec = 0.0,
                    endSec = 0.4,
                ),
            ),
        )
        val state = NativePlayerStateSnapshot(
            bookId = "b2",
            trackIndex = 0,
            trackId = "t1",
            currentTime = 1_500.0, // 25m
            duration = 46_440.0,
            useChapterTrack = true,
        )

        val scrubber = OfflineChapterTimeline.computeScrubberState(stubBook, state, useChapterTrack = true)
        assertEquals(OfflineScrubberState.Mode.BOOK, scrubber.mode)
        assertEquals(1_500.0, scrubber.currentSec, 0.01)
        assertEquals(46_440.0, scrubber.durationSec, 0.01)
        assertEquals(1_500.0 / 46_440.0, scrubber.progressFraction.toDouble(), 0.001)
    }

    @Test
    fun `synthesizes track-based chapters on multi-track books with no embedded chapters`() {
        val multiTrackBook = BookDetailDto(
            id = "b3",
            libraryId = "lib1",
            title = "Multi-Track",
            durationSec = 600.0,
            tracks = listOf(
                TrackDto(id = "t1", bookId = "b3", filename = "01.mp3", title = "Part 1", trackIndex = 0, durationSec = 200.0),
                TrackDto(id = "t2", bookId = "b3", filename = "02.mp3", title = "Part 2", trackIndex = 1, durationSec = 400.0),
            ),
            chapters = emptyList(),
        )
        val state = NativePlayerStateSnapshot(
            bookId = "b3",
            trackIndex = 1,
            trackId = "t2",
            currentTime = 100.0, // 100s into Part 2 (25% of track)
            duration = 400.0,
            useChapterTrack = true,
        )

        val scrubber = OfflineChapterTimeline.computeScrubberState(multiTrackBook, state, useChapterTrack = true)
        assertEquals(OfflineScrubberState.Mode.CHAPTER, scrubber.mode)
        assertEquals("Part 2", scrubber.chapterHeading)
        assertEquals(100.0, scrubber.currentSec, 0.01)
        assertEquals(400.0, scrubber.durationSec, 0.01)
        assertEquals(0.25f, scrubber.progressFraction, 0.001f)
    }
}

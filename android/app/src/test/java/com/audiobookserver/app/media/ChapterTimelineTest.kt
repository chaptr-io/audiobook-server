package com.audiobookserver.app.media

import com.audiobookserver.app.data.BookDetailDto
import com.audiobookserver.app.data.ChapterDto
import com.audiobookserver.app.data.TrackDto
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class ChapterTimelineTest {

    @Test
    fun `builds multi-track embedded chapter timeline with book-global offsets`() {
        val book = BookDetailDto(
            id = "b1",
            libraryId = "lib1",
            title = "Test Book",
            durationSec = 300.0,
            tracks = listOf(
                TrackDto(id = "t1", bookId = "b1", filename = "01.mp3", trackIndex = 0, durationSec = 100.0),
                TrackDto(id = "t2", bookId = "b1", filename = "02.mp3", trackIndex = 1, durationSec = 200.0),
            ),
            chapters = listOf(
                ChapterDto(id = "c1", bookId = "b1", trackId = "t1", chapterIndex = 0, title = "Ch 1", startSec = 0.0, endSec = 60.0),
                ChapterDto(id = "c2", bookId = "b1", trackId = "t1", chapterIndex = 1, title = "Ch 2", startSec = 60.0, endSec = 100.0),
                ChapterDto(id = "c3", bookId = "b1", trackId = "t2", chapterIndex = 2, title = "Ch 3", startSec = 0.0, endSec = 200.0),
            ),
        )

        val tl = ChapterTimelineHelper.buildBookTimeline(book)
        assertEquals(3, tl.chapters.size)
        assertEquals(100.0, tl.chapters[2].bookStartSec, 0.01)
        assertEquals(300.0, tl.chapters[2].bookEndSec, 0.01)

        val activeIdx = ChapterTimelineHelper.findActiveChapterIndex(tl, "t1", 65.0)
        assertEquals(1, activeIdx)

        val next = ChapterTimelineHelper.getNextChapterTarget(tl, activeIdx)
        assertEquals("c3", next?.id)

        // Within 5s threshold of Ch 3 start -> goes to previous chapter (Ch 2)
        val prevNearStart = ChapterTimelineHelper.getPrevChapterTarget(tl, 2, 102.0)
        assertEquals(PrevChapterTarget.Kind.PREVIOUS, prevNearStart?.kind)
        assertEquals("c2", prevNearStart?.chapter?.id)

        // Past 5s threshold -> restarts Ch 3
        val prevMidChapter = ChapterTimelineHelper.getPrevChapterTarget(tl, 2, 120.0)
        assertEquals(PrevChapterTarget.Kind.RESTART, prevMidChapter?.kind)
        assertEquals("c3", prevMidChapter?.chapter?.id)
    }

    @Test
    fun `falls back to tracks as chapters when multi-track book has no embedded chapters`() {
        val book = BookDetailDto(
            id = "b2",
            libraryId = "lib1",
            title = "Multi Track",
            durationSec = 250.0,
            tracks = listOf(
                TrackDto(id = "t1", bookId = "b2", filename = "Part 1.mp3", trackIndex = 0, durationSec = 100.0),
                TrackDto(id = "t2", bookId = "b2", filename = "Part 2.mp3", trackIndex = 1, durationSec = 150.0),
            ),
        )
        val tl = ChapterTimelineHelper.buildBookTimeline(book)
        assertEquals(2, tl.chapters.size)
        assertEquals("Part 1", tl.chapters[0].title)
        assertEquals("Part 2", tl.chapters[1].title)

        val resolved = ChapterTimelineHelper.resolveBookPosition(book.tracks, 125.0)
        assertNotNull(resolved)
        assertEquals(1, resolved?.trackIndex)
        assertEquals(25.0, resolved?.trackPositionSec ?: 0.0, 0.01)
    }

    @Test
    fun `returns empty chapters for single-file book without embedded chapters`() {
        val book = BookDetailDto(
            id = "b3",
            libraryId = "lib1",
            title = "Single",
            durationSec = 100.0,
            tracks = listOf(
                TrackDto(id = "t1", bookId = "b3", filename = "book.mp3", trackIndex = 0, durationSec = 100.0),
            ),
        )
        val tl = ChapterTimelineHelper.buildBookTimeline(book)
        assertEquals(0, tl.chapters.size)
        assertNull(ChapterTimelineHelper.getNextChapterTarget(tl, -1))
    }

    @Test
    fun crossTrackChapterPreservesFullDurationAndStaysActive() {
        val book = BookDetailDto(
            id = "b4",
            libraryId = "lib1",
            title = "Offset Multi-Track",
            durationSec = 600.0,
            tracks = listOf(
                TrackDto(id = "t1", bookId = "b4", filename = "part1.mp3", trackIndex = 0, durationSec = 300.0),
                TrackDto(id = "t2", bookId = "b4", filename = "part2.mp3", trackIndex = 1, durationSec = 300.0),
            ),
            chapters = listOf(
                ChapterDto(id = "c1", bookId = "b4", trackId = "t1", chapterIndex = 1, title = "Ch 1", startSec = 0.0, endSec = 297.0),
                ChapterDto(id = "c2", bookId = "b4", trackId = "t1", chapterIndex = 2, title = "Ch 2", startSec = 297.0, endSec = 300.0),
                ChapterDto(id = "c3", bookId = "b4", trackId = "t2", chapterIndex = 3, title = "Ch 3", startSec = 297.0, endSec = 300.0),
            ),
        )
        val tl = ChapterTimelineHelper.buildBookTimeline(book)
        assertEquals(297.0, tl.chapters[1].bookStartSec, 0.01)
        assertEquals(597.0, tl.chapters[1].bookEndSec, 0.01)
        assertEquals(300.0, tl.chapters[1].durationSec, 0.01)

        assertEquals(1, ChapterTimelineHelper.findActiveChapterIndex(tl, "t1", 298.0))
        assertEquals(1, ChapterTimelineHelper.findActiveChapterIndex(tl, "t2", 0.0))
        assertEquals(1, ChapterTimelineHelper.findActiveChapterIndex(tl, "t2", 50.0))
        assertEquals(2, ChapterTimelineHelper.findActiveChapterIndex(tl, "t2", 298.0))
    }

    @Test
    fun `ignores repeated book-title tags and strips shared filename prefixes on multi-track books`() {
        val repeatedTag = "Death World Undying Mercenaries, Book 5 (Unabridged)"
        val book = BookDetailDto(
            id = "b5",
            libraryId = "lib1",
            title = "Death World",
            durationSec = 2645.0,
            tracks = listOf(
                TrackDto(id = "t1", bookId = "b5", filename = "Undying Mercenaries 05 - Death World - Part 01.mp3", title = repeatedTag, trackIndex = 0, durationSec = 653.0),
                TrackDto(id = "t2", bookId = "b5", filename = "Undying Mercenaries 05 - Death World - Part 02.mp3", title = repeatedTag, trackIndex = 1, durationSec = 1214.0),
                TrackDto(id = "t3", bookId = "b5", filename = "Undying Mercenaries 05 - Death World - Part 03.mp3", title = repeatedTag, trackIndex = 2, durationSec = 778.0),
            ),
        )
        val tl = ChapterTimelineHelper.buildBookTimeline(book)
        assertEquals(listOf("Part 1", "Part 2", "Part 3"), tl.chapters.map { it.title })
    }

    @Test
    fun `normalizes shared prefix or suffix and bare track numbers to Chapter N`() {
        val prefixTracks = listOf(
            TrackDto(id = "t1", bookId = "b6", filename = "Death World 01.mp3", trackIndex = 0, durationSec = 100.0),
            TrackDto(id = "t2", bookId = "b6", filename = "Death World 02.mp3", trackIndex = 1, durationSec = 100.0),
            TrackDto(id = "t3", bookId = "b6", filename = "Death World 10.mp3", trackIndex = 2, durationSec = 100.0),
        )
        assertEquals(
            listOf("Chapter 1", "Chapter 2", "Chapter 10"),
            ChapterTimelineHelper.resolveFallbackTrackTitles(prefixTracks, "Death World"),
        )

        val suffixTracks = listOf(
            TrackDto(id = "t1", bookId = "b7", filename = "01 - Undying Mercenaries 05 - Death World.mp3", trackIndex = 0, durationSec = 100.0),
            TrackDto(id = "t2", bookId = "b7", filename = "02 - Undying Mercenaries 05 - Death World.mp3", trackIndex = 1, durationSec = 100.0),
        )
        assertEquals(
            listOf("Chapter 1", "Chapter 2"),
            ChapterTimelineHelper.resolveFallbackTrackTitles(suffixTracks, "Death World"),
        )
    }

    @Test
    fun `preserves distinct meaningful track titles and strips shared book title prefix`() {
        val distinctTracks = listOf(
            TrackDto(id = "t1", bookId = "b8", filename = "01.mp3", title = "Prologue", trackIndex = 0, durationSec = 100.0),
            TrackDto(id = "t2", bookId = "b8", filename = "02.mp3", title = "Chapter 1: Arrival", trackIndex = 1, durationSec = 100.0),
            TrackDto(id = "t3", bookId = "b8", filename = "03.mp3", title = "Chapter 2: Escape", trackIndex = 2, durationSec = 100.0),
        )
        assertEquals(
            listOf("Prologue", "Chapter 1: Arrival", "Chapter 2: Escape"),
            ChapterTimelineHelper.resolveFallbackTrackTitles(distinctTracks),
        )

        val prefixedTitles = listOf(
            TrackDto(id = "t1", bookId = "b9", filename = "01.mp3", title = "Dune - Chapter 01", trackIndex = 0, durationSec = 100.0),
            TrackDto(id = "t2", bookId = "b9", filename = "02.mp3", title = "Dune - Chapter 02", trackIndex = 1, durationSec = 100.0),
        )
        assertEquals(
            listOf("Chapter 1", "Chapter 2"),
            ChapterTimelineHelper.resolveFallbackTrackTitles(prefixedTitles),
        )
    }
}

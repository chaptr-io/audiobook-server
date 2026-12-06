package com.audiobookserver.app.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PlaybackHistoryStoreTest {

    @Test
    fun appendEntry_prependsNewestAndCapsAtMaxEntries() {
        var list = emptyList<PlaybackPositionHistoryEntryDto>()
        for (i in 0 until 60) {
            val res = PlaybackHistoryStore.appendEntry(
                existing = list,
                bookId = "book-1",
                trackId = "track-1",
                positionSec = i * 20.0,
                chapterTitle = "Chapter $i",
                reason = "seek",
                createdAt = "2026-01-01T00:${String.format("%02d", i % 60)}:00Z",
                idProvider = { "id-$i" },
            )
            assertFalse(res.deduplicated)
            list = res.list
        }

        assertEquals(PlaybackHistoryStore.MAX_ENTRIES, list.size)
        assertEquals("id-59", list.first().id)
        assertEquals("id-10", list.last().id)
    }

    @Test
    fun appendEntry_deduplicatesWithinPositionAndTimeWindowOnSameTrack() {
        val first = PlaybackHistoryStore.appendEntry(
            existing = emptyList(),
            bookId = "book-1",
            trackId = "track-1",
            positionSec = 100.0,
            chapterTitle = "Ch 1",
            reason = "seek",
            createdAt = "2026-01-01T10:00:00Z",
            idProvider = { "id-1" },
        )
        assertFalse(first.deduplicated)

        val duplicate = PlaybackHistoryStore.appendEntry(
            existing = first.list,
            bookId = "book-1",
            trackId = "track-1",
            positionSec = 102.0,
            chapterTitle = "Ch 1",
            reason = "skip",
            createdAt = "2026-01-01T10:00:05Z",
            idProvider = { "id-2" },
        )
        assertTrue(duplicate.deduplicated)
        assertEquals(1, duplicate.list.size)
        assertEquals("id-1", duplicate.entry.id)

        // Different track should NOT deduplicate
        val differentTrack = PlaybackHistoryStore.appendEntry(
            existing = first.list,
            bookId = "book-1",
            trackId = "track-2",
            positionSec = 101.0,
            chapterTitle = "Ch 2",
            reason = "chapter",
            createdAt = "2026-01-01T10:00:05Z",
            idProvider = { "id-3" },
        )
        assertFalse(differentTrack.deduplicated)
        assertEquals(2, differentTrack.list.size)
        assertEquals("id-3", differentTrack.list.first().id)
    }

    @Test
    fun mergeEntries_deduplicatesServerAndLocalAndSortsNewestFirst() {
        val server = listOf(
            PlaybackPositionHistoryEntryDto(
                id = "srv-1",
                bookId = "book-1",
                trackId = "track-1",
                positionSec = 120.2,
                chapterTitle = "Ch 1",
                reason = "seek",
                createdAt = "2026-01-01T10:00:02Z",
            ),
            PlaybackPositionHistoryEntryDto(
                id = "srv-2",
                bookId = "book-1",
                trackId = "track-1",
                positionSec = 60.0,
                chapterTitle = "Ch 1",
                reason = "chapter",
                createdAt = "2026-01-01T09:50:00Z",
            ),
        )
        val local = listOf(
            // Same bucket as srv-1 -> deduplicated
            PlaybackPositionHistoryEntryDto(
                id = "loc-1",
                bookId = "book-1",
                trackId = "track-1",
                positionSec = 120.0,
                chapterTitle = "Ch 1",
                reason = "seek",
                createdAt = "2026-01-01T10:00:03Z",
            ),
            // Newer offline entry -> kept and sorted first
            PlaybackPositionHistoryEntryDto(
                id = "loc-2",
                bookId = "book-1",
                trackId = "track-1",
                positionSec = 240.0,
                chapterTitle = "Ch 2",
                reason = "history_jump",
                createdAt = "2026-01-01T10:05:00Z",
            ),
        )

        val merged = PlaybackHistoryStore.mergeEntries(server, local)
        assertEquals(3, merged.size)
        assertEquals("loc-2", merged[0].id)
        assertEquals("srv-1", merged[1].id)
        assertEquals("srv-2", merged[2].id)
    }

    @Test
    fun reasonLabelAndRelativeTimeFormatting() {
        assertEquals("Seek", PlaybackHistoryStore.reasonLabel("seek"))
        assertEquals("Chapter", PlaybackHistoryStore.reasonLabel("chapter"))
        assertEquals("Skip", PlaybackHistoryStore.reasonLabel("skip"))
        assertEquals("Pause", PlaybackHistoryStore.reasonLabel("pause"))
        assertEquals("Resume", PlaybackHistoryStore.reasonLabel("resume"))
        assertEquals("Undo", PlaybackHistoryStore.reasonLabel("history_jump"))
        assertEquals("Seek", PlaybackHistoryStore.reasonLabel("unknown"))

        val nowMs = PlaybackHistoryStore.parseIsoMillis("2026-01-05T12:00:00Z")!!
        assertEquals("30s ago", PlaybackHistoryStore.formatRelativeTime("2026-01-05T11:59:30Z", nowMs))
        assertEquals("5m ago", PlaybackHistoryStore.formatRelativeTime("2026-01-05T11:55:00Z", nowMs))
        assertEquals("3h ago", PlaybackHistoryStore.formatRelativeTime("2026-01-05T09:00:00Z", nowMs))
        assertEquals("2d ago", PlaybackHistoryStore.formatRelativeTime("2026-01-03T12:00:00Z", nowMs))
    }
}

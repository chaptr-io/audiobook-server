package com.audiobookserver.app.ui

import com.audiobookserver.app.data.BookDownloadStateDto
import com.audiobookserver.app.data.DownloadTrackDigestDto
import com.audiobookserver.app.data.ProgressDto
import com.audiobookserver.app.data.ReadingProgressSummaryDto
import org.junit.Assert.assertEquals
import org.junit.Test

class OfflineLibraryScreenTest {

    @Test
    fun `computes overall progress across multi-track books`() {
        val item = BookDownloadStateDto(
            bookId = "book-1",
            title = "Death World",
            status = "downloaded",
            durationSec = 1000.0,
            tracks = listOf(
                DownloadTrackDigestDto(id = "t1", durationSec = 300.0),
                DownloadTrackDigestDto(id = "t2", durationSec = 400.0),
                DownloadTrackDigestDto(id = "t3", durationSec = 300.0),
            ),
            progress = ProgressDto(
                bookId = "book-1",
                trackId = "t3",
                positionSec = 100.0,
            ),
        )

        // Prior tracks (300 + 400) + 100 = 800 / 1000 = 0.8
        assertEquals(0.8f, computeOfflineBookProgress(item), 0.0001f)
    }

    @Test
    fun `falls back to sum of track durations when book duration is zero`() {
        val item = BookDownloadStateDto(
            bookId = "book-2",
            title = "Fallback Duration",
            status = "downloaded",
            durationSec = 0.0,
            tracks = listOf(
                DownloadTrackDigestDto(id = "t1", durationSec = 200.0),
                DownloadTrackDigestDto(id = "t2", durationSec = 200.0),
            ),
            progress = ProgressDto(
                bookId = "book-2",
                trackId = "t2",
                positionSec = 100.0,
            ),
        )

        assertEquals(0.75f, computeOfflineBookProgress(item), 0.0001f)
    }

    @Test
    fun `returns 1f when finished and 0f when no progress`() {
        val finished = BookDownloadStateDto(
            bookId = "book-3",
            title = "Done",
            status = "downloaded",
            durationSec = 500.0,
            progress = ProgressDto(bookId = "book-3", isFinished = true),
        )
        val unstarted = BookDownloadStateDto(
            bookId = "book-4",
            title = "New",
            status = "downloaded",
            durationSec = 500.0,
            progress = null,
        )

        assertEquals(1f, computeOfflineBookProgress(finished), 0.0001f)
        assertEquals(0f, computeOfflineBookProgress(unstarted), 0.0001f)
    }

    @Test
    fun `computes reading progress for ebook-only offline downloads`() {
        val ebookOnly = BookDownloadStateDto(
            bookId = "book-5",
            title = "Offline EPUB",
            status = "downloaded",
            durationSec = 0.0,
            hasAudio = false,
            hasEbook = true,
            ebookCount = 2,
            readingProgressSummary = ReadingProgressSummaryDto(
                ebookId = "ebk-1",
                fraction = 0.42,
            ),
        )

        assertEquals(0.42f, computeOfflineBookProgress(ebookOnly), 0.0001f)
    }

    @Test
    fun `computes offline ebook reading progress for combo books when audio progress is zero`() {
        val combo = BookDownloadStateDto(
            bookId = "book-6",
            title = "Combo Book",
            status = "downloaded",
            durationSec = 1000.0,
            hasAudio = true,
            hasEbook = true,
            ebookCount = 1,
            progress = null,
            readingProgressSummary = ReadingProgressSummaryDto(
                ebookId = "ebk-2",
                fraction = 0.65,
            ),
        )

        assertEquals(0.65f, computeOfflineBookProgress(combo), 0.0001f)
    }
}

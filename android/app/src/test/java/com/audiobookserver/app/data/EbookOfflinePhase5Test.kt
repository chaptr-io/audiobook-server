package com.audiobookserver.app.data

import com.audiobookserver.app.media.NextInSeriesResolver
import com.audiobookserver.app.media.SeriesBookCandidate
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class EbookOfflinePhase5Test {
    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun `DownloadStore treats ebook-only book with local epub as downloaded and updates reading progress`() {
        val store = DownloadStore(tempFolder.newFolder("downloads"))
        val bookId = "ebook-1"
        val ebookFile = store.ebookFileFor(bookId)
        ebookFile.parentFile?.mkdirs()
        ebookFile.writeBytes("PK\u0003\u0004dummy-epub-content".toByteArray())

        val detail = BookDetailDto(
            id = bookId,
            title = "Piranesi",
            author = "Susanna Clarke",
            hasAudio = false,
            hasEbook = true,
            tracks = emptyList(),
            ebook = BookEbookDto(
                bookId = bookId,
                filename = "Piranesi.epub",
                sizeBytes = ebookFile.length(),
                sha256 = "abc123",
            ),
        )
        store.saveDownloadedBook(
            DownloadedBookRecord(
                book = detail,
                downloadedAt = "2026-12-30T12:00:00Z",
                totalBytes = ebookFile.length(),
                trackFiles = emptyMap(),
                ebookFile = ebookFile.name,
            )
        )

        assertTrue(store.isBookDownloaded(bookId))
        assertNotNull(store.getLocalEbookFile(bookId))

        store.updateLocalReadingProgress(
            bookId = bookId,
            readingProgress = ReadingProgressDto(
                bookId = bookId,
                cfi = "epubcfi(/6/4)",
                fraction = 0.55,
                clientUpdatedAt = "2026-12-30T12:05:00Z",
                serverUpdatedAt = "2026-12-30T12:05:00Z",
            ),
        )
        val reloaded = store.getDownloadedBook(bookId)
        assertEquals(0.55, reloaded?.book?.readingProgress?.fraction ?: 0.0, 0.001)

        ebookFile.delete()
        assertFalse(store.isBookDownloaded(bookId))
        assertNull(store.getLocalEbookFile(bookId))
    }

    @Test
    fun `DownloadStore preserves non-EPUB extensions including compound fb2 zip`() {
        val store = DownloadStore(tempFolder.newFolder("downloads-multi"))
        assertEquals("book.pdf", store.ebookFileFor("b1", "Manual.PDF").name)
        assertEquals("book.azw3", store.ebookFileFor("b2", "Kindle.azw3").name)
        assertEquals("book.fb2.zip", store.ebookFileFor("b3", "Solaris.FB2.ZIP").name)
        assertEquals("book.cbz", store.ebookFileFor("b4", "Sandman.cbz").name)
        assertEquals("book.epub", store.ebookFileFor("b5", "unknown.bin").name)
    }

    @Test
    fun `OfflineSyncStore queues and reconciles reading progress by timestamp`() {
        val syncStore = OfflineSyncStore(tempFolder.newFolder("sync"))
        val bookId = "ebook-2"

        syncStore.queueReadingProgress(
            bookId = bookId,
            request = UpsertReadingProgressRequest(
                cfi = "epubcfi(/6/2)",
                fraction = 0.30,
                updatedAt = "2026-12-30T12:10:00Z",
            ),
        )
        assertEquals(1, syncStore.refreshPendingCount())

        // Older timestamp should not overwrite newer queued entry
        syncStore.queueReadingProgress(
            bookId = bookId,
            request = UpsertReadingProgressRequest(
                cfi = "epubcfi(/6/1)",
                fraction = 0.10,
                updatedAt = "2026-12-30T12:05:00Z",
            ),
        )
        assertEquals(1, syncStore.refreshPendingCount())

        // Removing with stale timestamp does nothing; exact timestamp removes it
        syncStore.removePendingReadingProgressIfUnchanged(bookId, "2026-12-30T12:05:00Z")
        assertEquals(1, syncStore.refreshPendingCount())

        syncStore.removePendingReadingProgressIfUnchanged(bookId, "2026-12-30T12:10:00Z")
        assertEquals(0, syncStore.refreshPendingCount())
    }

    @Test
    fun `NextInSeriesResolver skips ebook-only candidates`() {
        val next = NextInSeriesResolver.findNextConsecutiveSeriesBook(
            currentBookId = "b1",
            currentSequence = "1",
            candidates = listOf(
                SeriesBookCandidate(id = "b1", title = "Book 1", sequence = "1", hasAudio = true),
                SeriesBookCandidate(id = "b2-ebook", title = "Book 2 (EPUB)", sequence = "2", hasAudio = false),
                SeriesBookCandidate(id = "b2-audio", title = "Book 2 (Audio)", sequence = "2", hasAudio = true),
            ),
        )
        assertEquals("b2-audio", next?.id)

        val onlyEbookNext = NextInSeriesResolver.findNextConsecutiveSeriesBook(
            currentBookId = "b1",
            currentSequence = "1",
            candidates = listOf(
                SeriesBookCandidate(id = "b1", title = "Book 1", sequence = "1", hasAudio = true),
                SeriesBookCandidate(id = "b2-ebook", title = "Book 2 (EPUB)", sequence = "2", hasAudio = false),
            ),
        )
        assertNull(onlyEbookNext)
    }

    @Test
    fun `BookSummaryDto deserializes older server payloads with safe defaults`() {
        val json = Json { ignoreUnknownKeys = true }
        val legacy = json.decodeFromString<BookSummaryDto>(
            """{"id":"legacy-1","title":"Legacy Audio","durationSec":3600.0}"""
        )
        assertTrue(legacy.hasAudio)
        assertFalse(legacy.hasEbook)
        assertEquals(0, legacy.trackCount)
    }
}

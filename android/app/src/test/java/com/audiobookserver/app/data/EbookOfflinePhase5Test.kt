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
    fun `DownloadStore treats multi-ebook book with all local files as downloaded and updates per-ebook reading progress`() {
        val store = DownloadStore(tempFolder.newFolder("downloads"))
        val bookId = "ebook-1"
        val epubId = "ebk-epub"
        val pdfId = "ebk-pdf"
        val epubFile = store.ebookFileFor(bookId, epubId, "Piranesi.epub")
        val pdfFile = store.ebookFileFor(bookId, pdfId, "Piranesi-Maps.pdf")
        epubFile.parentFile?.mkdirs()
        epubFile.writeBytes("PK\u0003\u0004dummy-epub-content".toByteArray())
        pdfFile.writeBytes("%PDF-1.7 dummy-pdf".toByteArray())

        val detail = BookDetailDto(
            id = bookId,
            title = "Piranesi",
            author = "Susanna Clarke",
            hasAudio = false,
            hasEbook = true,
            ebookCount = 2,
            ebookFormats = listOf("epub", "pdf"),
            tracks = emptyList(),
            ebooks = listOf(
                BookEbookDto(
                    id = epubId,
                    bookId = bookId,
                    isPrimary = true,
                    format = "epub",
                    filename = "Piranesi.epub",
                    sizeBytes = epubFile.length(),
                    sha256 = "abc123",
                ),
                BookEbookDto(
                    id = pdfId,
                    bookId = bookId,
                    label = "Illustrated Maps",
                    isPrimary = false,
                    format = "pdf",
                    filename = "Piranesi-Maps.pdf",
                    mimeType = "application/pdf",
                    sizeBytes = pdfFile.length(),
                    sha256 = "def456",
                ),
            ),
        )
        store.saveDownloadedBook(
            DownloadedBookRecord(
                book = detail,
                downloadedAt = "2026-12-30T12:00:00Z",
                totalBytes = epubFile.length() + pdfFile.length(),
                trackFiles = emptyMap(),
                ebookFiles = mapOf(epubId to epubFile.name, pdfId to pdfFile.name),
            )
        )

        assertTrue(store.isBookDownloaded(bookId))
        assertEquals(epubFile.name, store.getLocalEbookFile(bookId)?.name)
        assertEquals(epubFile.name, store.getLocalEbookFile(bookId, epubId)?.name)
        assertEquals(pdfFile.name, store.getLocalEbookFile(bookId, pdfId)?.name)

        // Independent reading progress per ebook
        store.updateLocalReadingProgress(
            bookId = bookId,
            ebookId = epubId,
            readingProgress = ReadingProgressDto(
                bookId = bookId,
                ebookId = epubId,
                cfi = "epubcfi(/6/4)",
                fraction = 0.55,
                clientUpdatedAt = "2026-12-30T12:05:00Z",
                serverUpdatedAt = "2026-12-30T12:05:00Z",
            ),
        )
        store.updateLocalReadingProgress(
            bookId = bookId,
            ebookId = pdfId,
            readingProgress = ReadingProgressDto(
                bookId = bookId,
                ebookId = pdfId,
                cfi = "page:8",
                fraction = 0.20,
                clientUpdatedAt = "2026-12-30T12:08:00Z",
                serverUpdatedAt = "2026-12-30T12:08:00Z",
            ),
        )
        val reloaded = store.getDownloadedBook(bookId)
        assertEquals(0.55, reloaded?.book?.ebooks?.first { it.id == epubId }?.readingProgress?.fraction ?: 0.0, 0.001)
        assertEquals(0.20, reloaded?.book?.ebooks?.first { it.id == pdfId }?.readingProgress?.fraction ?: 0.0, 0.001)
        // Summary picks most recently updated ebook (pdf at 12:08)
        assertEquals(pdfId, reloaded?.book?.readingProgressSummary?.ebookId)
        assertEquals(0.20, reloaded?.book?.readingProgressSummary?.fraction ?: 0.0, 0.001)

        // Deleting one of the files marks book as not fully downloaded while preserving the other file
        pdfFile.delete()
        assertFalse(store.isBookDownloaded(bookId))
        assertNull(store.getLocalEbookFile(bookId, pdfId))
        assertNotNull(store.getLocalEbookFile(bookId, epubId))

        // Cleanup obsolete ebook & alignment files removes stale ones only
        val staleEbook = store.ebookFileFor(bookId, "stale-id", "Old.epub").apply { writeBytes(byteArrayOf(1)) }
        val staleAlign = store.alignmentFileFor(bookId, "stale-id").apply { writeBytes(byteArrayOf(2)) }
        val keepAlign = store.alignmentFileFor(bookId, epubId).apply { writeBytes(byteArrayOf(3)) }
        store.cleanupObsoleteEbookFiles(bookId, setOf(epubFile.name, keepAlign.name))
        assertFalse(staleEbook.exists())
        assertFalse(staleAlign.exists())
        assertTrue(epubFile.exists())
        assertTrue(keepAlign.exists())
    }

    @Test
    fun `DownloadStore preserves non-EPUB extensions including compound fb2 zip`() {
        val store = DownloadStore(tempFolder.newFolder("downloads-multi"))
        assertEquals("ebook_e1.pdf", store.ebookFileFor("b1", "e1", "Manual.PDF").name)
        assertEquals("ebook_e2.azw3", store.ebookFileFor("b2", "e2", "Kindle.azw3").name)
        assertEquals("ebook_e3.fb2.zip", store.ebookFileFor("b3", "e3", "Solaris.FB2.ZIP").name)
        assertEquals("ebook_e4.cbz", store.ebookFileFor("b4", "e4", "Sandman.cbz").name)
        assertEquals("ebook_e5.epub", store.ebookFileFor("b5", "e5", "unknown.bin").name)
    }

    @Test
    fun `OfflineSyncStore queues and reconciles per-ebook reading progress independently by timestamp`() {
        val syncStore = OfflineSyncStore(tempFolder.newFolder("sync"))
        val bookId = "ebook-2"

        syncStore.queueReadingProgress(
            bookId = bookId,
            ebookId = "ebk-a",
            request = UpsertReadingProgressRequest(
                cfi = "epubcfi(/6/2)",
                fraction = 0.30,
                updatedAt = "2026-12-30T12:10:00Z",
            ),
        )
        syncStore.queueReadingProgress(
            bookId = bookId,
            ebookId = "ebk-b",
            request = UpsertReadingProgressRequest(
                cfi = "page:4",
                fraction = 0.15,
                updatedAt = "2026-12-30T12:11:00Z",
            ),
        )
        assertEquals(2, syncStore.refreshPendingCount())

        // Older timestamp for ebk-a should not overwrite newer queued entry
        syncStore.queueReadingProgress(
            bookId = bookId,
            ebookId = "ebk-a",
            request = UpsertReadingProgressRequest(
                cfi = "epubcfi(/6/1)",
                fraction = 0.10,
                updatedAt = "2026-12-30T12:05:00Z",
            ),
        )
        assertEquals(2, syncStore.refreshPendingCount())

        // Removing ebk-a with stale timestamp does nothing; exact timestamp removes only ebk-a
        syncStore.removePendingReadingProgressIfUnchanged("ebk-a", "2026-12-30T12:05:00Z")
        assertEquals(2, syncStore.refreshPendingCount())

        syncStore.removePendingReadingProgressIfUnchanged("ebk-a", "2026-12-30T12:10:00Z")
        assertEquals(1, syncStore.refreshPendingCount())

        syncStore.removePendingReadingProgressIfUnchanged("ebk-b", "2026-12-30T12:11:00Z")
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

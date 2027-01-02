package com.audiobookserver.app.data

import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class OfflineSyncFlusherTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun `isPermanentSyncHttpStatus matches 400, 404, 410, and 422 only`() {
        assertTrue(isPermanentSyncHttpStatus(400))
        assertTrue(isPermanentSyncHttpStatus(404))
        assertTrue(isPermanentSyncHttpStatus(410))
        assertTrue(isPermanentSyncHttpStatus(422))
        assertFalse(isPermanentSyncHttpStatus(401))
        assertFalse(isPermanentSyncHttpStatus(408))
        assertFalse(isPermanentSyncHttpStatus(429))
        assertFalse(isPermanentSyncHttpStatus(500))
        assertFalse(isPermanentSyncHttpStatus(503))
    }

    @Test
    fun `aborts flush cleanly when active server changes mid-flight`() = runTest {
        val dir = tempFolder.newFolder("flusher_abort")
        var activeServer = "server-1"
        val store = OfflineSyncStore(dir, activeServerIdProvider = { activeServer })

        store.recordProgress(
            "book-1",
            UpsertProgressRequest(
                trackId = "t1",
                positionSec = 10.0,
                isFinished = false,
                updatedAt = "2026-12-25T10:00:00Z",
            ),
        )
        store.recordProgress(
            "book-2",
            UpsertProgressRequest(
                trackId = "t2",
                positionSec = 20.0,
                isFinished = false,
                updatedAt = "2026-12-25T10:01:00Z",
            ),
        )

        val api = mockk<ApiClient>()
        coEvery { api.upsertProgress("book-1", any()) } coAnswers {
            activeServer = "server-2"
            UpsertProgressResponse(
                applied = true,
                progress = ProgressDto(bookId = "book-1", trackId = "t1", positionSec = 10.0),
            )
        }

        val outcome = store.flushAllDetailed(api)
        assertFalse(outcome.authExpired)
        assertEquals(2, outcome.remaining)
        coVerify(exactly = 1) { api.upsertProgress("book-1", any()) }
        coVerify(exactly = 0) { api.upsertProgress("book-2", any()) }
    }

    @Test
    fun `drops orphaned local-bm update when create failed permanently`() = runTest {
        val queueFile = tempFolder.newFile("flusher_orphan_update.json")
        queueFile.writeText(
            """{"pendingProgress":{},"pendingSessions":[],"pendingBookmarks":[{"id":"op-c","bookId":"book-1","op":"create","bookmarkId":"local-bm-x","positionSec":15.0,"timeSec":15.0,"title":"A","createdAt":"2026-12-25T00:00:00Z"},{"id":"op-u","bookId":"book-1","op":"update","bookmarkId":"local-bm-x","title":"B","createdAt":"2026-12-25T00:00:01Z"}]}""",
        )
        val store = OfflineSyncStore(queueFile)
        val api = mockk<ApiClient>()
        coEvery { api.createBookmark(any(), any(), any(), any(), any()) } throws ApiHttpException(404, "Missing book")

        val outcome = store.flushAllDetailed(api)
        assertEquals(0, outcome.remaining)
        assertTrue(store.getPendingBookmarkOps("book-1").isEmpty())
    }

    @Test
    fun `clears reading progress on permanent 410 and keeps on transient 503`() = runTest {
        val queueFile = tempFolder.newFile("flusher_reading.json")
        val store = OfflineSyncStore(queueFile)
        store.queueReadingProgress(
            bookId = "book-1",
            ebookId = "eb-gone",
            request = UpsertReadingProgressRequest(
                cfi = "epubcfi(/6/2)",
                updatedAt = "2026-12-25T00:00:00Z",
            ),
        )
        store.queueReadingProgress(
            bookId = "book-2",
            ebookId = "eb-retry",
            request = UpsertReadingProgressRequest(
                cfi = "epubcfi(/6/4)",
                updatedAt = "2026-12-25T00:00:00Z",
            ),
        )

        val api = mockk<ApiClient>()
        coEvery { api.putReadingProgress("book-1", "eb-gone", any()) } throws ApiHttpException(410, "Gone")
        coEvery { api.putReadingProgress("book-2", "eb-retry", any()) } throws ApiHttpException(503, "Retry later")

        val outcome = store.flushAllDetailed(api)
        assertEquals(1, outcome.remaining)
        assertNull(store.readQueueSnapshot(null).pendingReadingProgress["eb-gone"])
        assertEquals(
            "epubcfi(/6/4)",
            store.readQueueSnapshot(null).pendingReadingProgress["eb-retry"]?.request?.cfi,
        )
    }
}

package com.audiobookserver.app

import com.audiobookserver.app.data.OfflineSyncStore
import com.audiobookserver.app.data.PendingBookmarkOp
import com.audiobookserver.app.data.UpsertProgressRequest
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class ScanFixesRegressionTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun offlineSyncStoreRemovePendingProgressDoesNotTriggerQueueChanged() {
        var notifyCount = 0
        val store = OfflineSyncStore(
            tempFolder.newFolder("offline-sync-store"),
            onQueueChanged = { notifyCount++ },
        )

        store.recordProgress(
            bookId = "book-1",
            request = UpsertProgressRequest(
                trackId = "track-1",
                positionSec = 10.0,
                isFinished = false,
                updatedAt = "2026-12-26T12:00:00Z",
            ),
            notifyQueueChanged = false,
        )
        store.recordBookmarkOp(
            PendingBookmarkOp(
                id = "op-1",
                bookId = "book-1",
                op = "create",
                bookmarkId = "local-bm-1",
                timeSec = 10.0,
                title = "Note",
                createdAt = "2026-12-26T12:00:01Z",
            )
        )
        val countAfterAdd = notifyCount

        store.removePendingProgress(setOf("book-1"))

        assertEquals(countAfterAdd, notifyCount)
        assertEquals(1, store.pendingCountFlow.value)
    }
}

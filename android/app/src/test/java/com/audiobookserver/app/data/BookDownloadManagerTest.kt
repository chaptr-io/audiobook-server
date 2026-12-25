package com.audiobookserver.app.data

import android.content.Context
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import io.mockk.spyk
import io.mockk.verify
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

@OptIn(ExperimentalCoroutinesApi::class)
class BookDownloadManagerTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    private fun sampleBook(id: String = "book-1"): BookDetailDto = BookDetailDto(
        id = id,
        libraryId = "lib-1",
        title = "Sample Book $id",
        author = "Author",
        durationSec = 300.0,
        tracks = listOf(
            TrackDto(
                id = "track-1",
                bookId = id,
                filename = "01.m4b",
                trackIndex = 0,
                durationSec = 300.0,
                sizeBytes = 64L,
            )
        ),
    )

    @Test
    fun `enqueueDownload deduplicates concurrent requests for the same book`() = runTest {
        val dispatcher = StandardTestDispatcher(testScheduler)
        val context = mockk<Context>(relaxed = true)
        val downloadStore = DownloadStore(tempFolder.newFolder("dl_dedup"))
        val syncStore = OfflineSyncStore(tempFolder.newFile("sync_dedup.json"))
        val apiClient = mockk<ApiClient>(relaxed = true)
        val gate = CompletableDeferred<Unit>()
        val book = sampleBook("book-1")

        coEvery { apiClient.getBook("book-1") } coAnswers {
            gate.await()
            book
        }
        coEvery { apiClient.downloadTrackToFile("track-1", any(), any(), any()) } coAnswers {
            val dest = secondArg<File>()
            dest.parentFile?.mkdirs()
            dest.writeBytes(ByteArray(64) { 1 })
            64L
        }

        val manager = BookDownloadManager(
            context = context,
            apiClient = apiClient,
            downloadStore = downloadStore,
            offlineSyncStore = syncStore,
            ioDispatcher = dispatcher,
        )
        advanceUntilIdle()

        manager.enqueueDownload("book-1")
        manager.enqueueDownload("book-1")
        testScheduler.runCurrent()

        gate.complete(Unit)
        advanceUntilIdle()

        coVerify(exactly = 1) { apiClient.getBook("book-1") }
        assertTrue(downloadStore.isBookDownloaded("book-1"))
    }

    @Test
    fun `redownload rollback on permanent error preserves existing download and cleans staged update_ files`() = runTest {
        val dispatcher = StandardTestDispatcher(testScheduler)
        val context = mockk<Context>(relaxed = true)
        val downloadStore = DownloadStore(tempFolder.newFolder("dl_rollback"))
        val syncStore = OfflineSyncStore(tempFolder.newFile("sync_rollback.json"))
        val apiClient = mockk<ApiClient>(relaxed = true)
        val book = sampleBook("book-1")

        // Pre-seed existing downloaded book
        val existingTrack = downloadStore.trackFileFor("book-1", 0, "track-1", "01.m4b")
        existingTrack.parentFile?.mkdirs()
        existingTrack.writeBytes(ByteArray(64) { 7 })
        downloadStore.saveDownloadedBook(
            DownloadedBookRecord(
                book = book,
                downloadedAt = "2026-12-01T00:00:00Z",
                totalBytes = 64L,
                trackFiles = mapOf("track-1" to existingTrack.name),
            )
        )

        coEvery { apiClient.getBook("book-1") } returns book
        coEvery { apiClient.downloadTrackToFile("track-1", any(), any(), any()) } coAnswers {
            val dest = secondArg<File>()
            dest.parentFile?.mkdirs()
            File(dest.parentFile, "${dest.name}.part").writeBytes(ByteArray(16) { 2 })
            throw ApiHttpException(404, "HTTP 404")
        }

        val manager = BookDownloadManager(
            context = context,
            apiClient = apiClient,
            downloadStore = downloadStore,
            offlineSyncStore = syncStore,
            ioDispatcher = dispatcher,
        )
        advanceUntilIdle()

        manager.redownloadBook("book-1")
        advanceUntilIdle()

        // Existing download must still be intact and staged update_* files cleaned up
        assertTrue(downloadStore.isBookDownloaded("book-1"))
        assertTrue(existingTrack.exists())
        val leftoverStaged = existingTrack.parentFile?.listFiles { f -> f.name.startsWith("update_") }.orEmpty()
        assertEquals(0, leftoverStaged.size)
    }

    @Test
    fun `cancelAllActiveDownloads cancels in-flight jobs on server switch and removes partial downloads`() = runTest {
        val dispatcher = StandardTestDispatcher(testScheduler)
        val context = mockk<Context>(relaxed = true)
        var activeServer = "srv-a"
        val downloadStore = DownloadStore(tempFolder.newFolder("dl_switch")) { activeServer }
        val syncStore = OfflineSyncStore(tempFolder.newFolder("sync_switch"), activeServerIdProvider = { activeServer })
        val apiClient = mockk<ApiClient>(relaxed = true)
        val started = CompletableDeferred<Unit>()
        val neverFinishes = CompletableDeferred<Unit>()

        coEvery { apiClient.getBook("book-1") } coAnswers {
            started.complete(Unit)
            neverFinishes.await()
            sampleBook("book-1")
        }

        val manager = BookDownloadManager(
            context = context,
            apiClient = apiClient,
            downloadStore = downloadStore,
            offlineSyncStore = syncStore,
            activeServerIdProvider = { activeServer },
            ioDispatcher = dispatcher,
        )
        advanceUntilIdle()

        manager.enqueueDownload("book-1")
        testScheduler.runCurrent()
        assertTrue(started.isCompleted)
        assertEquals(1, manager.getSnapshot().items.size)

        manager.cancelAllActiveDownloads()
        advanceUntilIdle()

        assertTrue(manager.getSnapshot().items.isEmpty())
        assertFalse(downloadStore.isBookDownloaded("book-1"))
    }

    @Test
    fun `onForegroundServiceTimeout pauses downloads without calling downloadStore_isBookDownloaded on caller thread`() = runTest {
        val dispatcher = StandardTestDispatcher(testScheduler)
        val context = mockk<Context>(relaxed = true)
        val downloadStore = spyk(DownloadStore(tempFolder.newFolder("dl_timeout")))
        val syncStore = OfflineSyncStore(tempFolder.newFile("sync_timeout.json"))
        val apiClient = mockk<ApiClient>(relaxed = true)
        val gate = CompletableDeferred<Unit>()

        coEvery { apiClient.getBook("book-1") } coAnswers {
            gate.await()
            sampleBook("book-1")
        }

        val manager = BookDownloadManager(
            context = context,
            apiClient = apiClient,
            downloadStore = downloadStore,
            offlineSyncStore = syncStore,
            ioDispatcher = dispatcher,
        )
        advanceUntilIdle()

        manager.enqueueDownload("book-1")
        testScheduler.runCurrent()

        // Clear invocations from enqueueDownload's IO coroutine before calling onForegroundServiceTimeout
        io.mockk.clearMocks(downloadStore, answers = false)

        manager.onForegroundServiceTimeout()

        verify(exactly = 0) { downloadStore.isBookDownloaded(any()) }
        val failedItem = manager.getSnapshot().items.firstOrNull { it.bookId == "book-1" }
        assertEquals("failed", failedItem?.status)
    }

    @Test
    fun `deleteDownload awaits in-flight job cancellation before deleting book directory`() = runTest {
        val dispatcher = StandardTestDispatcher(testScheduler)
        val context = mockk<Context>(relaxed = true)
        val downloadStore = DownloadStore(tempFolder.newFolder("dl_delete_race"))
        val syncStore = OfflineSyncStore(tempFolder.newFile("sync_delete_race.json"))
        val apiClient = mockk<ApiClient>(relaxed = true)
        val downloadStarted = CompletableDeferred<Unit>()
        val allowFinishCleanup = CompletableDeferred<Unit>()
        val book = sampleBook("book-1")

        coEvery { apiClient.getBook("book-1") } returns book
        coEvery { apiClient.downloadTrackToFile("track-1", any(), any(), any()) } coAnswers {
            val dest = secondArg<File>()
            dest.parentFile?.mkdirs()
            val part = File(dest.parentFile, "${dest.name}.part")
            part.writeBytes(ByteArray(32) { 5 })
            downloadStarted.complete(Unit)
            try {
                kotlinx.coroutines.awaitCancellation()
            } finally {
                // Simulate in-flight writer flushing a final chunk on cancellation before exiting
                kotlinx.coroutines.withContext(kotlinx.coroutines.NonCancellable) {
                    allowFinishCleanup.await()
                    File(dest.parentFile, "late_chunk.part").writeBytes(ByteArray(16) { 9 })
                }
            }
        }

        val manager = BookDownloadManager(
            context = context,
            apiClient = apiClient,
            downloadStore = downloadStore,
            offlineSyncStore = syncStore,
            ioDispatcher = dispatcher,
        )
        advanceUntilIdle()

        manager.enqueueDownload("book-1")
        testScheduler.runCurrent()
        assertTrue(downloadStarted.isCompleted)

        var deletedCallbackBookId: String? = null
        manager.onDownloadDeleted = { deletedCallbackBookId = it }

        manager.deleteDownload("book-1")
        testScheduler.runCurrent()

        // Deletion must still be waiting for the cancelled job to finish cleanup
        assertEquals(null, deletedCallbackBookId)

        allowFinishCleanup.complete(Unit)
        advanceUntilIdle()

        // Once the cancelled job exits, deleteBook runs AFTER it so no late files survive
        assertEquals("book-1", deletedCallbackBookId)
        assertFalse(downloadStore.bookDir("book-1").exists())
        assertFalse(downloadStore.isBookDownloaded("book-1"))
    }
}

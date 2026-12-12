package com.audiobookserver.app.data

import android.content.Context
import io.mockk.coEvery
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class DownloadForegroundServiceTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    private fun makeBookDetail(id: String): BookDetailDto = BookDetailDto(
        id = id,
        libraryId = "lib-1",
        title = "Test Book",
        author = "Author",
        durationSec = 600.0,
        tracks = listOf(
            TrackDto(
                id = "t1",
                bookId = id,
                trackIndex = 0,
                filename = "01.m4b",
                durationSec = 300.0,
                sizeBytes = 100L,
            ),
            TrackDto(
                id = "t2",
                bookId = id,
                trackIndex = 1,
                filename = "02.m4b",
                durationSec = 300.0,
                sizeBytes = 100L,
            ),
        ),
    )

    @Test
    fun `onForegroundServiceTimeout pauses active downloads as retryable without deleting partial tracks`() = runBlocking {
        val context = mockk<Context>(relaxed = true)
        val downloadRoot = tempFolder.newFolder("downloads")
        val downloadStore = DownloadStore(downloadRoot)
        val syncStore = OfflineSyncStore(tempFolder.newFolder("sync"))
        val apiClient = mockk<ApiClient>(relaxed = true)

        val secondTrackStarted = CompletableDeferred<Unit>()
        val blockSecondTrack = CompletableDeferred<Long>()

        coEvery { apiClient.getBook("book-1") } returns makeBookDetail("book-1")
        coEvery {
            apiClient.downloadTrackToFile(
                trackId = "t1",
                destFile = any(),
                expectedSizeBytes = any(),
                onProgress = any(),
            )
        } coAnswers {
            val dest = arg<File>(1)
            dest.parentFile?.mkdirs()
            dest.writeBytes(ByteArray(100))
            100L
        }
        coEvery {
            apiClient.downloadTrackToFile(
                trackId = "t2",
                destFile = any(),
                expectedSizeBytes = any(),
                onProgress = any(),
            )
        } coAnswers {
            secondTrackStarted.complete(Unit)
            blockSecondTrack.await()
        }

        val manager = BookDownloadManager(
            context = context,
            apiClient = apiClient,
            downloadStore = downloadStore,
            offlineSyncStore = syncStore,
        )

        manager.enqueueDownload("book-1")
        withTimeout(5_000L) { secondTrackStarted.await() }

        val track1File = downloadStore.trackFileFor("book-1", 0, "t1", "01.m4b")
        assertTrue(track1File.exists())

        manager.onForegroundServiceTimeout()
        delay(100)

        val item = manager.getSnapshot().items.firstOrNull { it.bookId == "book-1" }
        assertEquals("failed", item?.status)
        assertTrue("Partial track file should be preserved on FGS timeout", track1File.exists())

        // Retrying resumes cleanly instead of failing as permanently cancelled
        coEvery {
            apiClient.downloadTrackToFile(
                trackId = "t2",
                destFile = any(),
                expectedSizeBytes = any(),
                onProgress = any(),
            )
        } coAnswers {
            val dest = arg<File>(1)
            dest.parentFile?.mkdirs()
            dest.writeBytes(ByteArray(100))
            100L
        }
        manager.retryFailedDownloads()
        var completed = false
        for (i in 0 until 20) {
            if (downloadStore.isBookDownloaded("book-1")) {
                completed = true
                break
            }
            delay(50)
        }
        assertTrue("Retry after FGS timeout should complete download", completed)
        assertFalse(manager.getSnapshot().items.any { it.status == "failed" })
    }
}

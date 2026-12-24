package com.audiobookserver.app.data

import androidx.work.ListenableWorker
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.IOException

class OfflineSyncWorkerTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun `flushes active server and saved background servers and returns success`() = runTest {
        val syncDir = tempFolder.newFolder("worker_sync_ok")
        var activeServer = "srv-a"
        val syncStore = OfflineSyncStore(syncDir, activeServerIdProvider = { activeServer })

        syncStore.recordProgress(
            "book-a",
            UpsertProgressRequest(trackId = "ta", positionSec = 10.0, isFinished = false, updatedAt = "2026-12-24T00:00:00Z"),
            serverId = "srv-a",
        )
        syncStore.recordProgress(
            "book-b",
            UpsertProgressRequest(trackId = "tb", positionSec = 20.0, isFinished = false, updatedAt = "2026-12-24T00:00:00Z"),
            serverId = "srv-b",
        )

        val apiA = mockk<ApiClient>()
        coEvery { apiA.upsertProgress("book-a", any()) } returns UpsertProgressResponse(
            applied = true,
            progress = ProgressDto(bookId = "book-a", trackId = "ta", positionSec = 10.0),
        )
        val apiB = mockk<ApiClient>()
        coEvery { apiB.upsertProgress("book-b", any()) } returns UpsertProgressResponse(
            applied = true,
            progress = ProgressDto(bookId = "book-b", trackId = "tb", positionSec = 20.0),
        )

        val savedServers = listOf(
            SavedServer(id = "srv-a", url = "https://a.example.com"),
            SavedServer(id = "srv-b", url = "https://b.example.com"),
        )

        val result = OfflineSyncWorker.executeOfflineSync(
            offlineSyncStore = syncStore,
            downloadStore = null,
            activeServerId = activeServer,
            savedServers = savedServers,
            activeApiClient = apiA,
            scopedApiClientFactory = { server ->
                if (server.id == "srv-b") apiB else error("Unexpected server ${server.id}")
            },
        )

        assertEquals(ListenableWorker.Result.success(), result)
        assertEquals(0, syncStore.pendingCountForServer("srv-a"))
        assertEquals(0, syncStore.pendingCountForServer("srv-b"))
        coVerify(exactly = 1) { apiA.upsertProgress("book-a", any()) }
        coVerify(exactly = 1) { apiB.upsertProgress("book-b", any()) }
    }

    @Test
    fun `skips orphaned server queue without triggering infinite retry`() = runTest {
        val syncDir = tempFolder.newFolder("worker_sync_orphan")
        val syncStore = OfflineSyncStore(syncDir, activeServerIdProvider = { "srv-a" })

        // Queue item belongs to a deleted/unknown server not in savedServers
        syncStore.recordProgress(
            "book-orphan",
            UpsertProgressRequest(trackId = "to", positionSec = 30.0, isFinished = false, updatedAt = "2026-12-24T00:00:00Z"),
            serverId = "deleted-server",
        )

        val apiA = mockk<ApiClient>(relaxed = true)
        val result = OfflineSyncWorker.executeOfflineSync(
            offlineSyncStore = syncStore,
            downloadStore = null,
            activeServerId = "srv-a",
            savedServers = listOf(SavedServer(id = "srv-a", url = "https://a.example.com")),
            activeApiClient = apiA,
            scopedApiClientFactory = { error("Should not create client for orphaned server") },
        )

        assertEquals(ListenableWorker.Result.success(), result)
    }

    @Test
    fun `returns success instead of infinite retry when server fails with AuthExpiredException`() = runTest {
        val syncDir = tempFolder.newFolder("worker_sync_auth_expired")
        val syncStore = OfflineSyncStore(syncDir, activeServerIdProvider = { "srv-a" })

        syncStore.recordProgress(
            "book-a",
            UpsertProgressRequest(trackId = "ta", positionSec = 15.0, isFinished = false, updatedAt = "2026-12-24T00:00:00Z"),
            serverId = "srv-a",
        )
        syncStore.recordProgress(
            "book-b",
            UpsertProgressRequest(trackId = "tb", positionSec = 25.0, isFinished = false, updatedAt = "2026-12-24T00:00:00Z"),
            serverId = "srv-b",
        )

        val apiA = mockk<ApiClient>()
        coEvery { apiA.upsertProgress(any(), any()) } throws AuthExpiredException("Expired A")
        val apiB = mockk<ApiClient>()
        coEvery { apiB.upsertProgress(any(), any()) } throws AuthExpiredException("Expired B")

        val savedServers = listOf(
            SavedServer(id = "srv-a", url = "https://a.example.com"),
            SavedServer(id = "srv-b", url = "https://b.example.com"),
        )

        val result = OfflineSyncWorker.executeOfflineSync(
            offlineSyncStore = syncStore,
            downloadStore = null,
            activeServerId = "srv-a",
            savedServers = savedServers,
            activeApiClient = apiA,
            scopedApiClientFactory = { apiB },
        )

        assertEquals(ListenableWorker.Result.success(), result)
        // Pending items remain stored so they can flush after the user re-authenticates
        assertEquals(1, syncStore.pendingCountForServer("srv-a"))
        assertEquals(1, syncStore.pendingCountForServer("srv-b"))
    }

    @Test
    fun `returns retry on transient IOException`() = runTest {
        val syncDir = tempFolder.newFolder("worker_sync_transient")
        val syncStore = OfflineSyncStore(syncDir, activeServerIdProvider = { "srv-a" })

        syncStore.recordProgress(
            "book-a",
            UpsertProgressRequest(trackId = "ta", positionSec = 15.0, isFinished = false, updatedAt = "2026-12-24T00:00:00Z"),
            serverId = "srv-a",
        )

        val apiA = mockk<ApiClient>()
        coEvery { apiA.upsertProgress(any(), any()) } throws IOException("Connection reset")

        val result = OfflineSyncWorker.executeOfflineSync(
            offlineSyncStore = syncStore,
            downloadStore = null,
            activeServerId = "srv-a",
            savedServers = listOf(SavedServer(id = "srv-a", url = "https://a.example.com")),
            activeApiClient = apiA,
            scopedApiClientFactory = { error("Unused") },
        )

        assertEquals(ListenableWorker.Result.retry(), result)
    }
}

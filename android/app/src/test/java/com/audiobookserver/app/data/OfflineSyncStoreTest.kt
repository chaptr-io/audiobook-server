package com.audiobookserver.app.data

import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.just
import io.mockk.mockk
import io.mockk.runs
import java.io.IOException
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class OfflineSyncStoreTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun `queues progress and sessions offline and flushes when online`() = runTest {
        val queueFile = tempFolder.newFile("offline_sync_queue.json")
        val downloadStore = DownloadStore(tempFolder.newFolder("downloads"))
        val syncStore = OfflineSyncStore(queueFile)

        syncStore.recordProgress(
            "book-1",
            UpsertProgressRequest(
                trackId = "track-1",
                positionSec = 100.0,
                isFinished = false,
                updatedAt = "2026-11-25T10:00:00Z",
            ),
        )
        // Older timestamp should not overwrite newer one
        syncStore.recordProgress(
            "book-1",
            UpsertProgressRequest(
                trackId = "track-1",
                positionSec = 50.0,
                isFinished = false,
                updatedAt = "2026-11-25T09:55:00Z",
            ),
        )
        syncStore.recordSession(
            ListeningSessionRequest(
                id = "sess-1",
                bookId = "book-1",
                startedAt = "2026-11-25T09:50:00Z",
                endedAt = "2026-11-25T10:00:00Z",
                durationSec = 600.0,
                startPositionSec = 0.0,
                endPositionSec = 100.0,
            ),
        )

        assertEquals(2, syncStore.pendingCount())
        assertEquals(100.0, syncStore.getPendingProgress("book-1")?.request?.positionSec ?: 0.0, 0.01)

        val offlineApi = mockk<ApiClient>()
        coEvery { offlineApi.upsertProgress(any(), any()) } throws IOException("Offline")
        coEvery { offlineApi.putListeningSession(any()) } throws IOException("Offline")

        val remainingWhileOffline = syncStore.flushAll(offlineApi, downloadStore)
        assertEquals(2, remainingWhileOffline)

        val onlineApi = mockk<ApiClient>()
        coEvery { onlineApi.upsertProgress("book-1", any()) } returns UpsertProgressResponse(
            applied = true,
            progress = ProgressDto(
                bookId = "book-1",
                trackId = "track-1",
                positionSec = 100.0,
                isFinished = false,
                clientUpdatedAt = "2026-11-25T10:00:00Z",
                serverUpdatedAt = "2026-11-25T10:00:01Z",
            ),
        )
        coEvery { onlineApi.putListeningSession(any()) } just runs

        val remainingAfterOnline = syncStore.flushAll(onlineApi, downloadStore)
        assertEquals(0, remainingAfterOnline)
        assertNull(syncStore.getPendingProgress("book-1"))
    }

    @Test
    fun `queues player preferences offline and flushes when online`() = runTest {
        val queueFile = tempFolder.newFile("offline_sync_prefs.json")
        val syncStore = OfflineSyncStore(queueFile)

        val prefs = PlayerPreferencesDto(
            useChapterTrack = false,
            rewindSec = 30,
            forwardSec = 45,
            sleepTimerResetToneLoudness = 65,
        )
        syncStore.recordPreferences(prefs)
        assertEquals(1, syncStore.pendingCount())
        assertEquals(prefs, syncStore.getPendingPreferences())

        val offlineApi = mockk<ApiClient>()
        coEvery { offlineApi.updatePreferences(any()) } throws IOException("Offline")
        assertEquals(1, syncStore.flushAll(offlineApi))
        assertEquals(prefs, syncStore.getPendingPreferences())

        val onlineApi = mockk<ApiClient>()
        coEvery { onlineApi.updatePreferences(prefs) } returns prefs
        assertEquals(0, syncStore.flushAll(onlineApi))
        assertNull(syncStore.getPendingPreferences())
        coVerify(exactly = 1) { onlineApi.updatePreferences(prefs) }
    }

    @Test
    fun `UpsertListeningSessionBody serializes timeListeningSec and legacy ListeningSessionRequest deserializes cleanly`() {
        val json = Json {
            ignoreUnknownKeys = true
            encodeDefaults = true
        }
        val legacyJson = """
            {
              "id": "sess-1",
              "bookId": "book-1",
              "startedAt": "2026-11-25T09:50:00Z",
              "endedAt": "2026-11-25T10:00:00Z",
              "durationSec": 120.5,
              "startPositionSec": 0.0,
              "endPositionSec": 120.5
            }
        """.trimIndent()
        val parsed = json.decodeFromString<ListeningSessionRequest>(legacyJson)
        assertEquals(1.0f, parsed.playbackRate, 0.001f)

        val bodyJson = json.encodeToString(
            UpsertListeningSessionBody(
                bookId = parsed.bookId,
                startedAt = parsed.startedAt,
                endedAt = parsed.endedAt,
                timeListeningSec = parsed.durationSec,
                startPositionSec = parsed.startPositionSec,
                endPositionSec = parsed.endPositionSec,
                playbackRate = parsed.playbackRate,
            )
        )
        assertTrue(bodyJson.contains("\"timeListeningSec\":120.5"))
        assertTrue(!bodyJson.contains("\"durationSec\""))
    }

    @Test
    fun `flushAll invokes onProgressSynced with server progress when stale update is rejected`() = runTest {
        val queueFile = tempFolder.newFile("offline_sync_rejected.json")
        val downloadStore = DownloadStore(tempFolder.newFolder("downloads_rejected"))
        val syncStore = OfflineSyncStore(queueFile)

        syncStore.recordProgress(
            "book-1",
            UpsertProgressRequest(
                trackId = "track-1",
                positionSec = 100.0,
                isFinished = false,
                updatedAt = "2026-11-26T00:00:00Z",
            ),
        )

        val newerServerProgress = ProgressDto(
            bookId = "book-1",
            trackId = "track-2",
            positionSec = 450.0,
            isFinished = false,
            clientUpdatedAt = "2026-11-26T00:10:00Z",
            serverUpdatedAt = "2026-11-26T00:10:01Z",
        )
        val onlineApi = mockk<ApiClient>()
        coEvery { onlineApi.upsertProgress("book-1", any()) } returns UpsertProgressResponse(
            applied = false,
            progress = newerServerProgress,
        )

        val callbacks = mutableListOf<Pair<String, UpsertProgressResponse>>()
        val remaining = syncStore.flushAll(onlineApi, downloadStore) { bookId, res ->
            callbacks.add(bookId to res)
        }

        assertEquals(0, remaining)
        assertEquals(1, callbacks.size)
        assertEquals("book-1", callbacks.first().first)
        assertEquals(false, callbacks.first().second.applied)
        assertEquals(newerServerProgress, callbacks.first().second.progress)
    }

    @Test
    fun `flushAll discards permanent 404 items, retries 400 invalid trackId with null, and retains 500 errors`() = runTest {
        val queueFile = tempFolder.newFile("offline_sync_errors.json")
        val downloadStore = DownloadStore(tempFolder.newFolder("downloads_errors"))
        val syncStore = OfflineSyncStore(queueFile)

        syncStore.recordProgress(
            "pruned-book",
            UpsertProgressRequest(
                trackId = "t-pruned",
                positionSec = 20.0,
                isFinished = false,
                updatedAt = "2026-11-26T00:00:00Z",
            ),
        )
        syncStore.recordProgress(
            "replaced-track-book",
            UpsertProgressRequest(
                trackId = "t-old",
                positionSec = 55.0,
                isFinished = true,
                updatedAt = "2026-11-26T00:00:00Z",
            ),
        )
        syncStore.recordProgress(
            "server-error-book",
            UpsertProgressRequest(
                trackId = "t-ok",
                positionSec = 10.0,
                isFinished = false,
                updatedAt = "2026-11-26T00:00:00Z",
            ),
        )
        syncStore.recordSession(
            ListeningSessionRequest(
                id = "sess-404",
                bookId = "pruned-book",
                startedAt = "2026-11-26T00:00:00Z",
                endedAt = "2026-11-26T00:05:00Z",
                durationSec = 300.0,
                startPositionSec = 0.0,
                endPositionSec = 20.0,
            ),
        )
        syncStore.recordSession(
            ListeningSessionRequest(
                id = "sess-500",
                bookId = "server-error-book",
                startedAt = "2026-11-26T00:00:00Z",
                endedAt = "2026-11-26T00:05:00Z",
                durationSec = 300.0,
                startPositionSec = 0.0,
                endPositionSec = 10.0,
            ),
        )

        val api = mockk<ApiClient>()
        coEvery { api.upsertProgress("pruned-book", any()) } throws ApiHttpException(404, "HTTP 404")
        coEvery {
            api.upsertProgress("replaced-track-book", match { it.trackId == "t-old" })
        } throws ApiHttpException(400, "HTTP 400")
        coEvery {
            api.upsertProgress("replaced-track-book", match { it.trackId == null })
        } returns UpsertProgressResponse(
            applied = true,
            progress = ProgressDto(
                bookId = "replaced-track-book",
                trackId = null,
                positionSec = 55.0,
                isFinished = true,
                clientUpdatedAt = "2026-11-26T00:00:00Z",
                serverUpdatedAt = "2026-11-26T00:00:01Z",
            ),
        )
        coEvery { api.upsertProgress("server-error-book", any()) } throws ApiHttpException(500, "HTTP 500")
        coEvery { api.putListeningSession(match { it.id == "sess-404" }) } throws ApiHttpException(404, "HTTP 404")
        coEvery { api.putListeningSession(match { it.id == "sess-500" }) } throws ApiHttpException(500, "HTTP 500")

        val remaining = syncStore.flushAll(api, downloadStore)
        assertEquals(2, remaining)
        assertNull(syncStore.getPendingProgress("pruned-book"))
        assertNull(syncStore.getPendingProgress("replaced-track-book"))
        assertEquals(10.0, syncStore.getPendingProgress("server-error-book")?.request?.positionSec ?: 0.0, 0.01)
        coVerify(exactly = 1) {
            api.upsertProgress("replaced-track-book", match { it.trackId == null })
        }
    }

    @Test
    fun `isolates offline sync queues per server and deletes per server`() {
        val syncDir = tempFolder.newFolder("offline_sync")
        var activeServer = ServerConfigStore.DEFAULT_SERVER_ID
        val multiSyncStore = OfflineSyncStore(
            storagePath = syncDir,
            activeServerIdProvider = { activeServer },
        )
        multiSyncStore.recordProgress(
            "book-prod",
            UpsertProgressRequest(
                trackId = "t-1",
                positionSec = 42.0,
                isFinished = false,
                updatedAt = "2026-11-26T00:00:00Z",
            ),
        )

        assertEquals(1, multiSyncStore.refreshPendingCount())
        assertEquals(42.0, multiSyncStore.getPendingProgress("book-prod")?.request?.positionSec ?: 0.0, 0.01)

        // Switching to dev server isolates queue
        activeServer = "dev"
        assertEquals(0, multiSyncStore.refreshPendingCount())
        assertNull(multiSyncStore.getPendingProgress("book-prod"))

        multiSyncStore.recordProgress(
            "book-dev",
            UpsertProgressRequest(
                trackId = "t-2",
                positionSec = 15.0,
                isFinished = false,
                updatedAt = "2026-11-26T01:00:00Z",
            ),
        )
        assertEquals(1, multiSyncStore.pendingCount())

        // Removing dev queue leaves default queue intact
        multiSyncStore.deleteForServer("dev")
        assertEquals(0, multiSyncStore.pendingCount())

        activeServer = ServerConfigStore.DEFAULT_SERVER_ID
        assertEquals(1, multiSyncStore.refreshPendingCount())
        assertEquals(42.0, multiSyncStore.getPendingProgress("book-prod")?.request?.positionSec ?: 0.0, 0.01)
    }

    @Test
    fun `removePendingProgress clears only targeted books and preserves sessions and other books`() {
        val syncStore = OfflineSyncStore(tempFolder.newFile("remove_pending_queue.json"))
        syncStore.recordProgress(
            "book-1",
            UpsertProgressRequest(
                trackId = "t-1",
                positionSec = 120.0,
                isFinished = false,
                updatedAt = "2026-11-26T00:00:00Z",
            ),
        )
        syncStore.recordProgress(
            "book-2",
            UpsertProgressRequest(
                trackId = "t-2",
                positionSec = 45.0,
                isFinished = false,
                updatedAt = "2026-11-26T00:01:00Z",
            ),
        )
        syncStore.recordSession(
            ListeningSessionRequest(
                id = "sess-1",
                bookId = "book-1",
                startedAt = "2026-11-26T00:00:00Z",
                endedAt = "2026-11-26T00:02:00Z",
                durationSec = 120.0,
                startPositionSec = 0.0,
                endPositionSec = 120.0,
            ),
        )
        assertEquals(3, syncStore.pendingCount())

        syncStore.removePendingProgress(setOf("book-1"))

        assertNull(syncStore.getPendingProgress("book-1"))
        assertEquals(45.0, syncStore.getPendingProgress("book-2")?.request?.positionSec ?: 0.0, 0.01)
        assertEquals(2, syncStore.pendingCount())
    }

    @Test
    fun `in-memory snapshot cache serves reads without disk IO and invalidates on server switch or delete`() {
        val dir = tempFolder.newFolder("offline_sync_cache")
        var activeServer = "server-a"
        val syncStore = OfflineSyncStore(dir, activeServerIdProvider = { activeServer })

        val reqA = UpsertProgressRequest(
            trackId = "t-a",
            positionSec = 42.0,
            isFinished = false,
            updatedAt = "2026-12-08T10:00:00Z",
        )
        val prefsA = PlayerPreferencesDto(rewindSec = 20, forwardSec = 40)
        syncStore.recordProgress("book-a", reqA)
        syncStore.recordPreferences(prefsA)

        // Delete backing file to prove reads are served from in-memory cache rather than disk.
        val queueFileA = java.io.File(dir, "queue_server-a.json")
        assertTrue(queueFileA.delete())

        assertEquals(42.0, syncStore.getPendingProgress("book-a")?.request?.positionSec ?: 0.0, 0.01)
        assertEquals(prefsA, syncStore.getPendingPreferences())

        // Switching servers misses the cache and loads server-b's state.
        activeServer = "server-b"
        assertNull(syncStore.getPendingProgress("book-a"))
        assertNull(syncStore.getPendingPreferences())

        val reqB = UpsertProgressRequest(
            trackId = "t-b",
            positionSec = 99.0,
            isFinished = false,
            updatedAt = "2026-12-08T10:05:00Z",
        )
        syncStore.recordProgress("book-b", reqB)
        assertEquals(99.0, syncStore.getPendingProgress("book-b")?.request?.positionSec ?: 0.0, 0.01)

        // deleteForServer invalidates the cache for that server.
        syncStore.deleteForServer("server-b")
        assertNull(syncStore.getPendingProgress("book-b"))
        assertEquals(0, syncStore.pendingCount())
    }

    @Test
    fun `flushAll preserves newer fractional-second progress written concurrently while flushing whole-second timestamp`() = runTest {
        val syncStore = OfflineSyncStore(tempFolder.newFile("iso_race_queue.json"))
        syncStore.recordProgress(
            "book-race",
            UpsertProgressRequest(
                trackId = "t1",
                positionSec = 100.0,
                isFinished = false,
                updatedAt = "2026-12-01T10:00:00Z",
            ),
        )

        val apiClient = mockk<ApiClient>()
        coEvery { apiClient.upsertProgress("book-race", any()) } coAnswers {
            // Concurrent newer update arrives during flush; note '.' < 'Z' in ASCII!
            syncStore.recordProgress(
                "book-race",
                UpsertProgressRequest(
                    trackId = "t1",
                    positionSec = 250.0,
                    isFinished = false,
                    updatedAt = "2026-12-01T10:00:00.500Z",
                ),
            )
            UpsertProgressResponse(
                applied = true,
                progress = ProgressDto(
                    bookId = "book-race",
                    trackId = "t1",
                    positionSec = 100.0,
                    isFinished = false,
                    clientUpdatedAt = "2026-12-01T10:00:00Z",
                    serverUpdatedAt = "2026-12-01T10:00:00Z",
                ),
            )
        }

        val remaining = syncStore.flushAll(apiClient)
        assertEquals(1, remaining)
        assertEquals(250.0, syncStore.getPendingProgress("book-race")?.request?.positionSec ?: 0.0, 0.01)
    }

    @Test
    fun `isTimestampNewerOrEqual compares ISO instants across fractional precision and timezone offsets`() {
        assertFalse(
            OfflineSyncStore.isTimestampNewerOrEqual(
                candidate = "2026-12-01T10:00:00Z",
                existing = "2026-12-01T10:00:00.500Z",
            ),
        )
        assertTrue(
            OfflineSyncStore.isTimestampNewerOrEqual(
                candidate = "2026-12-01T10:00:00.000Z",
                existing = "2026-12-01T10:00:00Z",
            ),
        )
        assertTrue(
            OfflineSyncStore.isTimestampNewerOrEqual(
                candidate = "2026-12-01T12:00:00+02:00",
                existing = "2026-12-01T10:00:00Z",
            ),
        )
        assertFalse(
            OfflineSyncStore.isTimestampNewerOrEqual(
                candidate = "2026-12-01T11:59:59+02:00",
                existing = "2026-12-01T10:00:00Z",
            ),
        )
    }

    @Test
    fun `queues, coalesces, and flushes offline bookmark ops and persists refreshed bookmarks (M18_3)`() = runTest {
        val queueFile = tempFolder.newFile("offline_sync_bookmarks.json")
        val downloadStore = DownloadStore(tempFolder.newFolder("downloads_bookmarks"))
        downloadStore.saveDownloadedBook(
            DownloadedBookRecord(
                book = BookDetailDto(id = "book-bm", libraryId = "l1", title = "Bookmark Test"),
                downloadedAt = "2026-12-01T00:00:00Z",
                totalBytes = 100L,
            )
        )
        val syncStore = OfflineSyncStore(queueFile)

        // Create then rename local bookmark -> coalesces into single create with updated title
        syncStore.recordBookmarkOp(
            PendingBookmarkOp(
                id = "op-1",
                bookId = "book-bm",
                op = "create",
                bookmarkId = "local-bm-1",
                trackId = "t1",
                positionSec = 45.0,
                timeSec = 45.0,
                title = "Initial",
                createdAt = "2026-12-01T00:00:00Z",
            )
        )
        syncStore.recordBookmarkOp(
            PendingBookmarkOp(
                id = "op-2",
                bookId = "book-bm",
                op = "update",
                bookmarkId = "local-bm-1",
                title = "Renamed Offline",
                createdAt = "2026-12-01T00:01:00Z",
            )
        )
        // Create then delete another local bookmark -> cancels out completely
        syncStore.recordBookmarkOp(
            PendingBookmarkOp(
                id = "op-3",
                bookId = "book-bm",
                op = "create",
                bookmarkId = "local-bm-ephemeral",
                trackId = "t1",
                positionSec = 90.0,
                timeSec = 90.0,
                title = "Temp",
                createdAt = "2026-12-01T00:02:00Z",
            )
        )
        syncStore.recordBookmarkOp(
            PendingBookmarkOp(
                id = "op-4",
                bookId = "book-bm",
                op = "delete",
                bookmarkId = "local-bm-ephemeral",
                createdAt = "2026-12-01T00:03:00Z",
            )
        )

        val pending = syncStore.getPendingBookmarkOps("book-bm")
        assertEquals(1, pending.size)
        assertEquals("create", pending.single().op)
        assertEquals("Renamed Offline", pending.single().title)

        val serverBookmark = BookmarkDto(
            id = "srv-bm-1",
            bookId = "book-bm",
            trackId = "t1",
            positionSec = 45.0,
            timeSec = 45.0,
            title = "Renamed Offline",
        )
        val api = mockk<ApiClient>()
        coEvery { api.createBookmark("book-bm", "t1", 45.0, "Renamed Offline", 45.0) } returns serverBookmark
        coEvery { api.getBookmarks("book-bm") } returns listOf(serverBookmark)

        val remaining = syncStore.flushAll(api, downloadStore)
        assertEquals(0, remaining)
        assertEquals(listOf(serverBookmark), downloadStore.getDownloadedBook("book-bm")?.book?.bookmarks)
    }

    @Test
    fun `flushForServer flushes a background server queue on the singleton store without disturbing active server (M18_4)`() = runTest {
        val syncDir = tempFolder.newFolder("offline_sync_multi")
        var activeServer = "srv-a"
        val syncStore = OfflineSyncStore(
            storagePath = syncDir,
            activeServerIdProvider = { activeServer },
        )

        // Queue progress on srv-b
        activeServer = "srv-b"
        syncStore.recordProgress(
            "book-b",
            UpsertProgressRequest(
                trackId = "tb",
                positionSec = 77.0,
                isFinished = false,
                updatedAt = "2026-12-01T00:00:00Z",
            ),
        )
        // Switch active server back to srv-a and queue progress there too
        activeServer = "srv-a"
        syncStore.recordProgress(
            "book-a",
            UpsertProgressRequest(
                trackId = "ta",
                positionSec = 33.0,
                isFinished = false,
                updatedAt = "2026-12-01T00:00:00Z",
            ),
        )

        val apiB = mockk<ApiClient>()
        coEvery { apiB.upsertProgress("book-b", any()) } returns UpsertProgressResponse(
            applied = true,
            progress = ProgressDto(bookId = "book-b", trackId = "tb", positionSec = 77.0),
        )

        val outcomeB = syncStore.flushForServerDetailed("srv-b", apiB)
        assertEquals(0, outcomeB.remaining)
        // Active server srv-a queue is still intact
        assertEquals(1, syncStore.refreshPendingCount())
        assertEquals(33.0, syncStore.getPendingProgress("book-a")?.request?.positionSec ?: 0.0, 0.01)
    }

    @Test
    fun `explicit serverId on recordProgress and recordSession prevents cross-server contamination after switch`() {
        val syncDir = tempFolder.newFolder("offline_sync_cross_server")
        var activeServer = "srv-a"
        val syncStore = OfflineSyncStore(
            storagePath = syncDir,
            activeServerIdProvider = { activeServer },
        )

        // Simulate active server switching to srv-b before the IO write for srv-a executes
        val capturedServerId = activeServer
        activeServer = "srv-b"

        syncStore.recordProgress(
            bookId = "book-a",
            request = UpsertProgressRequest(
                trackId = "ta",
                positionSec = 123.0,
                isFinished = false,
                updatedAt = "2026-12-24T00:00:00Z",
            ),
            notifyQueueChanged = false,
            serverId = capturedServerId,
        )
        syncStore.recordSession(
            request = ListeningSessionRequest(
                id = "sess-a",
                bookId = "book-a",
                startedAt = "2026-12-24T00:00:00Z",
                endedAt = "2026-12-24T00:05:00Z",
                durationSec = 300.0,
                startPositionSec = 0.0,
                endPositionSec = 123.0,
            ),
            notifyQueueChanged = false,
            serverId = capturedServerId,
        )

        // Active server srv-b must have 0 pending items
        assertEquals(0, syncStore.refreshPendingCount())
        assertNull(syncStore.getPendingProgress("book-a"))

        // Originating server srv-a must hold both queued items
        assertEquals(2, syncStore.pendingCountForServer("srv-a"))
        assertEquals(123.0, syncStore.getPendingProgress("book-a", serverId = "srv-a")?.request?.positionSec ?: 0.0, 0.01)
    }

    @Test
    fun `flushAllDetailed stops early and reports authExpired when ApiClient throws AuthExpiredException`() = runTest {
        val queueFile = tempFolder.newFile("offline_sync_auth_expired.json")
        val syncStore = OfflineSyncStore(queueFile)

        syncStore.recordProgress(
            "book-1",
            UpsertProgressRequest(
                trackId = "t1",
                positionSec = 50.0,
                isFinished = false,
                updatedAt = "2026-12-24T00:00:00Z",
            ),
        )
        syncStore.recordProgress(
            "book-2",
            UpsertProgressRequest(
                trackId = "t2",
                positionSec = 80.0,
                isFinished = false,
                updatedAt = "2026-12-24T00:01:00Z",
            ),
        )

        val api = mockk<ApiClient>()
        coEvery { api.upsertProgress(any(), any()) } throws AuthExpiredException("Authentication expired")

        val outcome = syncStore.flushAllDetailed(api)
        assertTrue(outcome.authExpired)
        assertEquals(2, outcome.remaining)
        // Should stop after the first AuthExpiredException instead of hammering the server for book-2
        coVerify(exactly = 1) { api.upsertProgress(any(), any()) }
    }

    @Test
    fun `delete recorded while offline create is in flight is preserved and remapped to server ID`() = runTest {
        val queueFile = tempFolder.newFile("offline_sync_inflight_bm.json")
        val syncStore = OfflineSyncStore(queueFile)

        syncStore.recordBookmarkOp(
            PendingBookmarkOp(
                id = "op-create-1",
                bookId = "book-1",
                op = "create",
                bookmarkId = "local-bm-1",
                positionSec = 42.0,
                timeSec = 42.0,
                title = "Temp",
                createdAt = "2026-12-24T00:00:00Z",
            )
        )

        val api = mockk<ApiClient>()
        coEvery { api.createBookmark(any(), any(), any(), any(), any()) } coAnswers {
            // Simulate user deleting local-bm-1 while createBookmark HTTP call is in flight
            syncStore.recordBookmarkOp(
                PendingBookmarkOp(
                    id = "op-delete-1",
                    bookId = "book-1",
                    op = "delete",
                    bookmarkId = "local-bm-1",
                    createdAt = "2026-12-24T00:00:01Z",
                )
            )
            BookmarkDto(
                id = "srv-bm-99",
                bookId = "book-1",
                trackId = null,
                positionSec = 42.0,
                timeSec = 42.0,
                title = "Temp",
                createdAt = "2026-12-24T00:00:00Z",
                updatedAt = "2026-12-24T00:00:00Z",
            )
        }
        coEvery { api.getBookmarks("book-1") } returns emptyList()
        coEvery { api.deleteBookmark("book-1", "srv-bm-99") } returns Unit

        // First flush completes create and preserves the concurrent delete remapped to srv-bm-99
        val firstOutcome = syncStore.flushAllDetailed(api)
        assertEquals(1, firstOutcome.remaining)
        val remainingOps = syncStore.getPendingBookmarkOps("book-1")
        assertEquals(1, remainingOps.size)
        assertEquals("delete", remainingOps[0].op)
        assertEquals("srv-bm-99", remainingOps[0].bookmarkId)

        // Second flush executes the server delete cleanly
        val secondOutcome = syncStore.flushAllDetailed(api)
        assertEquals(0, secondOutcome.remaining)
        coVerify(exactly = 1) { api.deleteBookmark("book-1", "srv-bm-99") }
    }

    @Test
    fun `stale trackId 400 on bookmark create retries with null trackId and timeSec instead of deleting bookmark`() = runTest {
        val queueFile = tempFolder.newFile("offline_sync_stale_bm_track.json")
        val syncStore = OfflineSyncStore(queueFile)

        syncStore.recordBookmarkOp(
            PendingBookmarkOp(
                id = "op-create-stale",
                bookId = "book-1",
                op = "create",
                bookmarkId = "local-bm-stale",
                trackId = "old-converted-track-id",
                positionSec = 12.0,
                timeSec = 125.0,
                title = "Saved Offline",
                createdAt = "2026-12-25T00:00:00Z",
            )
        )

        val api = mockk<ApiClient>()
        coEvery {
            api.createBookmark("book-1", "old-converted-track-id", 12.0, "Saved Offline", 125.0)
        } throws ApiHttpException(400, "trackId does not belong to this book")
        coEvery {
            api.createBookmark("book-1", null, 12.0, "Saved Offline", 125.0)
        } returns BookmarkDto(
            id = "srv-bm-recovered",
            bookId = "book-1",
            trackId = "new-m4b-track-id",
            positionSec = 125.0,
            timeSec = 125.0,
            title = "Saved Offline",
            createdAt = "2026-12-25T00:00:00Z",
            updatedAt = "2026-12-25T00:00:00Z",
        )
        coEvery { api.getBookmarks("book-1") } returns emptyList()

        val outcome = syncStore.flushAllDetailed(api)
        assertEquals(0, outcome.remaining)
        coVerify(exactly = 1) {
            api.createBookmark("book-1", null, 12.0, "Saved Offline", 125.0)
        }
    }

    @Test
    fun `delete for local-bm is preserved when create transiently fails so bookmark does not resurrect`() = runTest {
        val queueFile = tempFolder.newFile("offline_sync_transient_create_del.json")
        queueFile.writeText(
            """{"pendingProgress":{},"pendingSessions":[],"pendingBookmarks":[{"id":"op-create-tr","bookId":"book-1","op":"create","bookmarkId":"local-bm-tr","positionSec":30.0,"timeSec":30.0,"title":"Do Not Resurrect","createdAt":"2026-12-25T00:00:00Z"},{"id":"op-delete-tr","bookId":"book-1","op":"delete","bookmarkId":"local-bm-tr","createdAt":"2026-12-25T00:00:02Z"}]}"""
        )
        val syncStore = OfflineSyncStore(queueFile)

        val api = mockk<ApiClient>()
        var attempts = 0
        coEvery { api.createBookmark(any(), any(), any(), any(), any()) } coAnswers {
            attempts++
            if (attempts == 1) {
                throw ApiHttpException(503, "Service Unavailable")
            }
            BookmarkDto(
                id = "srv-bm-tr",
                bookId = "book-1",
                trackId = null,
                positionSec = 30.0,
                timeSec = 30.0,
                title = "Do Not Resurrect",
                createdAt = "2026-12-25T00:00:00Z",
                updatedAt = "2026-12-25T00:00:00Z",
            )
        }
        coEvery { api.deleteBookmark("book-1", "srv-bm-tr") } returns Unit
        coEvery { api.getBookmarks("book-1") } returns emptyList()

        // First flush: create fails transiently (503) -> delete MUST remain queued (not discarded)
        val first = syncStore.flushAllDetailed(api)
        assertEquals(2, first.remaining)

        // Second flush: create succeeds and immediately runs the preserved delete against server ID
        val second = syncStore.flushAllDetailed(api)
        assertEquals(0, second.remaining)
        coVerify(exactly = 1) { api.deleteBookmark("book-1", "srv-bm-tr") }
    }
}

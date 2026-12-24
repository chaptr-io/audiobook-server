package com.audiobookserver.app.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class DownloadStoreTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun `saves, lists, updates progress, and deletes downloaded books`() {
        val store = DownloadStore(tempFolder.newFolder("downloads"))
        val book = BookDetailDto(
            id = "book-1",
            libraryId = "lib-1",
            title = "Test Audiobook",
            author = "Jane Doe",
            durationSec = 300.0,
            tracks = listOf(
                TrackDto(
                    id = "track-1",
                    bookId = "book-1",
                    filename = "01.m4b",
                    trackIndex = 0,
                    durationSec = 300.0,
                    sizeBytes = 128L,
                )
            ),
        )

        val trackFile = store.trackFileFor("book-1", 0, "track-1", "01.m4b")
        trackFile.parentFile?.mkdirs()
        trackFile.writeBytes(ByteArray(128) { 1 })

        store.saveDownloadedBook(
            DownloadedBookRecord(
                book = book,
                downloadedAt = "2026-11-25T10:00:00Z",
                totalBytes = 128L,
                trackFiles = mapOf("track-1" to trackFile.name),
            )
        )

        assertTrue(store.isBookDownloaded("book-1"))
        assertNotNull(store.getLocalTrackFile("book-1", "track-1"))
        assertEquals(128L, store.totalDownloadedBytes())
        assertEquals(1, store.listDownloadedBooks().size)

        store.updateLocalBookProgress(
            "book-1",
            ProgressDto(
                bookId = "book-1",
                trackId = "track-1",
                positionSec = 42.5,
                isFinished = false,
                clientUpdatedAt = "2026-11-25T10:05:00Z",
                serverUpdatedAt = "2026-11-25T10:05:00Z",
            ),
        )
        assertEquals(42.5, store.getDownloadedBook("book-1")?.book?.progress?.positionSec ?: 0.0, 0.01)

        store.deleteBook("book-1")
        assertFalse(store.isBookDownloaded("book-1"))
        assertNull(store.getLocalTrackFile("book-1", "track-1"))
        assertEquals(0L, store.totalDownloadedBytes())
    }

    @Test
    fun `tracksMatch, resolvePlaybackBook, and updateLocalBookMetadata handle edits, staleness, and admin soft-delete fallback`() {
        val store = DownloadStore(tempFolder.newFolder("downloads_sync"))
        val localTrack = TrackDto(
            id = "track-1",
            bookId = "book-1",
            filename = "01.m4b",
            trackIndex = 0,
            durationSec = 300.0,
            sizeBytes = 128L,
            fingerprint = "fp-1",
        )
        val localBook = BookDetailDto(
            id = "book-1",
            libraryId = "lib-1",
            title = "Original Title",
            author = "Jane Doe",
            durationSec = 300.0,
            tracks = listOf(localTrack),
            chapters = listOf(
                ChapterDto(
                    id = "ch-1",
                    bookId = "book-1",
                    trackId = "track-1",
                    chapterIndex = 0,
                    title = "Old Chapter",
                    startSec = 0.0,
                    endSec = 300.0,
                )
            ),
        )
        store.saveDownloadedBook(
            DownloadedBookRecord(
                book = localBook,
                downloadedAt = "2026-11-25T10:00:00Z",
                totalBytes = 128L,
                trackFiles = mapOf("track-1" to "track_0000_track-1.m4b"),
            )
        )

        // Matching server metadata update refreshes local metadata
        val renamedBook = localBook.copy(title = "Updated Title")
        assertTrue(DownloadSyncHelper.tracksMatch(localBook.tracks, renamedBook.tracks))
        assertTrue(store.updateLocalBookMetadata("book-1", renamedBook))
        assertEquals("Updated Title", store.getDownloadedBook("book-1")?.book?.title)

        // Fingerprint mismatch rejects metadata overwrite & protects local timeline
        val reencodedBook = renamedBook.copy(
            durationSec = 450.0,
            tracks = listOf(localTrack.copy(fingerprint = "fp-2", durationSec = 450.0)),
            chapters = listOf(
                ChapterDto(
                    id = "ch-2",
                    bookId = "book-1",
                    trackId = "track-1",
                    chapterIndex = 0,
                    title = "New Chapter",
                    startSec = 0.0,
                    endSec = 450.0,
                )
            ),
        )
        assertFalse(DownloadSyncHelper.tracksMatch(localBook.tracks, reencodedBook.tracks))
        assertFalse(store.updateLocalBookMetadata("book-1", reencodedBook))

        val (protectedBook, usingOfflineTimeline) = DownloadSyncHelper.resolvePlaybackBook(
            reencodedBook,
            store.getDownloadedBook("book-1")?.book,
        )
        assertTrue(usingOfflineTimeline)
        assertEquals(300.0, protectedBook?.durationSec ?: 0.0, 0.01)
        assertEquals("Old Chapter", protectedBook?.chapters?.first()?.title)

        // Admin soft-deleted server book (tracks = empty) falls back to local tracks
        val adminSoftDeleted = renamedBook.copy(missingAt = "2026-11-26T00:00:00Z", tracks = emptyList(), chapters = emptyList())
        val (fallbackBook, usedFallback) = DownloadSyncHelper.resolvePlaybackBook(
            adminSoftDeleted,
            store.getDownloadedBook("book-1")?.book,
        )
        assertTrue(usedFallback)
        assertEquals(1, fallbackBook?.tracks?.size)
    }

    @Test
    fun `cleanupStagedUpdateFiles removes only staged update files while preserving existing download`() {
        val store = DownloadStore(tempFolder.newFolder("downloads_staged_cleanup"))
        val book = BookDetailDto(
            id = "book-1",
            libraryId = "lib-1",
            title = "Test Audiobook",
            author = "Jane Doe",
            durationSec = 300.0,
            tracks = listOf(
                TrackDto(
                    id = "track-1",
                    bookId = "book-1",
                    filename = "01.m4b",
                    trackIndex = 0,
                    durationSec = 300.0,
                    sizeBytes = 128L,
                )
            ),
        )

        val trackFile = store.trackFileFor("book-1", 0, "track-1", "01.m4b")
        trackFile.parentFile?.mkdirs()
        trackFile.writeBytes(ByteArray(128) { 1 })

        val coverFile = store.coverFileFor("book-1")
        coverFile.writeBytes(ByteArray(64) { 2 })

        store.saveDownloadedBook(
            DownloadedBookRecord(
                book = book,
                downloadedAt = "2026-11-25T10:00:00Z",
                totalBytes = 128L,
                trackFiles = mapOf("track-1" to trackFile.name),
            )
        )

        val stagedFile = java.io.File(trackFile.parentFile, "update_${trackFile.name}")
        val stagedPartFile = java.io.File(trackFile.parentFile, "update_${trackFile.name}.part")
        stagedFile.writeBytes(ByteArray(32) { 3 })
        stagedPartFile.writeBytes(ByteArray(16) { 4 })

        store.cleanupStagedUpdateFiles("book-1")

        assertFalse(stagedFile.exists())
        assertFalse(stagedPartFile.exists())
        assertTrue(trackFile.exists())
        assertTrue(coverFile.exists())
        assertTrue(store.metadataFile("book-1").exists())
        assertTrue(store.isBookDownloaded("book-1"))
    }

    @Test
    fun `isolates downloads per server and deletes per server`() {
        val root = tempFolder.newFolder("multi_server_downloads")
        var activeServer = ServerConfigStore.DEFAULT_SERVER_ID
        val multiStore = DownloadStore(root) { activeServer }
        val defaultBook = BookDetailDto(
            id = "book-default",
            libraryId = "lib-1",
            title = "Default Book",
            author = "Author",
            durationSec = 100.0,
            tracks = listOf(
                TrackDto(
                    id = "t-1",
                    bookId = "book-default",
                    filename = "01.m4b",
                    trackIndex = 0,
                    durationSec = 100.0,
                    sizeBytes = 64L,
                )
            ),
        )
        val defaultTrack = multiStore.trackFileFor("book-default", 0, "t-1", "01.m4b")
        defaultTrack.parentFile?.mkdirs()
        defaultTrack.writeBytes(ByteArray(64) { 9 })
        multiStore.saveDownloadedBook(
            DownloadedBookRecord(
                book = defaultBook,
                downloadedAt = "2026-11-26T00:00:00Z",
                totalBytes = 64L,
                trackFiles = mapOf("t-1" to defaultTrack.name),
            )
        )

        assertTrue(multiStore.isBookDownloaded("book-default"))
        assertEquals(1, multiStore.listDownloadedBooks().size)
        assertEquals(1, multiStore.listDownloadedBookCountForServer("default"))

        // Switch to "dev" server -> empty initially
        activeServer = "dev"
        assertFalse(multiStore.isBookDownloaded("book-default"))
        assertEquals(0, multiStore.listDownloadedBooks().size)

        val devBook = defaultBook.copy(id = "book-dev", title = "Dev Book")
        val devTrack = multiStore.trackFileFor("book-dev", 0, "t-1", "01.m4b")
        devTrack.parentFile?.mkdirs()
        devTrack.writeBytes(ByteArray(32) { 5 })
        multiStore.saveDownloadedBook(
            DownloadedBookRecord(
                book = devBook,
                downloadedAt = "2026-11-26T01:00:00Z",
                totalBytes = 32L,
                trackFiles = mapOf("t-1" to devTrack.name),
            )
        )
        assertEquals(1, multiStore.listDownloadedBookCountForServer("dev"))

        // Deleting dev server preserves default server
        multiStore.deleteAllForServer("dev")
        assertEquals(0, multiStore.listDownloadedBookCountForServer("dev"))
        activeServer = "default"
        assertTrue(multiStore.isBookDownloaded("book-default"))
    }

    @Test
    fun `persists seriesList in BookDetailDto and serializes series fields on BookDownloadStateDto`() {
        val store = DownloadStore(tempFolder.newFolder("downloads_series"))
        val book = BookDetailDto(
            id = "book-series-1",
            libraryId = "lib-1",
            title = "The Way of Kings",
            author = "Brandon Sanderson",
            series = "The Stormlight Archive",
            seriesIndex = "1",
            seriesList = listOf(
                BookSeriesRefDto(id = "series-1", name = "The Stormlight Archive", sequence = "1")
            ),
            durationSec = 1000.0,
            tracks = listOf(
                TrackDto(
                    id = "t-1",
                    bookId = "book-series-1",
                    filename = "01.m4b",
                    trackIndex = 0,
                    durationSec = 1000.0,
                    sizeBytes = 64L,
                )
            ),
        )
        store.saveDownloadedBook(
            DownloadedBookRecord(
                book = book,
                downloadedAt = "2026-11-27T00:00:00Z",
                totalBytes = 64L,
                trackFiles = mapOf("t-1" to "track_0000_t-1.m4b"),
            )
        )

        val reloaded = store.getDownloadedBook("book-series-1")
        assertNotNull(reloaded)
        assertEquals("lib-1", reloaded?.book?.libraryId)
        assertEquals(1, reloaded?.book?.seriesList?.size)
        assertEquals("series-1", reloaded?.book?.seriesList?.firstOrNull()?.id)
        assertEquals("The Stormlight Archive", reloaded?.book?.seriesList?.firstOrNull()?.name)
        assertEquals("1", reloaded?.book?.seriesList?.firstOrNull()?.sequence)

        val stateDto = BookDownloadStateDto(
            bookId = book.id,
            title = book.title,
            author = book.author,
            status = "downloaded",
            libraryId = book.libraryId,
            series = book.seriesList.first().name,
            seriesId = book.seriesList.first().id,
            seriesIndex = book.seriesList.first().sequence,
        )
        val json = kotlinx.serialization.json.Json { encodeDefaults = true }
        val encoded = json.encodeToString(BookDownloadStateDto.serializer(), stateDto)
        val decoded = json.decodeFromString(BookDownloadStateDto.serializer(), encoded)
        assertEquals("lib-1", decoded.libraryId)
        assertEquals("The Stormlight Archive", decoded.series)
        assertEquals("series-1", decoded.seriesId)
        assertEquals("1", decoded.seriesIndex)
    }

    @Test
    fun `resolvePlaybackBook remaps single-file server progress onto multi-track local download`() {
        val serverBook = BookDetailDto(
            id = "b-dw",
            libraryId = "lib-1",
            title = "Death World",
            durationSec = 2646.17,
            tracks = listOf(
                TrackDto(id = "m4b-1", bookId = "b-dw", filename = "Death World.m4b", trackIndex = 0, durationSec = 2646.17),
            ),
            progress = ProgressDto(
                bookId = "b-dw",
                trackId = "m4b-1",
                positionSec = 2000.0,
                overallPositionSec = 2000.0,
                clientUpdatedAt = "2026-12-19T00:00:00.000Z",
                serverUpdatedAt = "2026-12-19T00:00:00.000Z",
            ),
        )
        val localBook = BookDetailDto(
            id = "b-dw",
            libraryId = "lib-1",
            title = "Death World",
            durationSec = 2646.17,
            tracks = listOf(
                TrackDto(id = "mp3-1", bookId = "b-dw", filename = "Part 01.mp3", trackIndex = 0, durationSec = 653.58),
                TrackDto(id = "mp3-2", bookId = "b-dw", filename = "Part 02.mp3", trackIndex = 1, durationSec = 1214.56),
                TrackDto(id = "mp3-3", bookId = "b-dw", filename = "Part 03.mp3", trackIndex = 2, durationSec = 778.03),
            ),
        )

        val (resolvedBook, usingOfflineTimeline) = DownloadSyncHelper.resolvePlaybackBook(serverBook, localBook)
        assertTrue(usingOfflineTimeline)
        assertNotNull(resolvedBook)
        assertEquals(listOf("mp3-1", "mp3-2", "mp3-3"), resolvedBook?.tracks?.map { it.id })
        assertEquals("mp3-3", resolvedBook?.progress?.trackId)
        assertEquals(2000.0 - (653.58 + 1214.56), resolvedBook?.progress?.positionSec ?: 0.0, 0.05)
    }

    @Test
    fun `mergeActiveBookMetadata preserves loaded multi-track timeline when server has a converted single-file version`() {
        val localTracks = listOf(
            TrackDto(id = "mp3-1", bookId = "b-dw", filename = "Part 01.mp3", trackIndex = 0, durationSec = 653.58),
            TrackDto(id = "mp3-2", bookId = "b-dw", filename = "Part 02.mp3", trackIndex = 1, durationSec = 1214.56),
        )
        val localChapters = listOf(
            ChapterDto(id = "ch-1", bookId = "b-dw", trackId = "mp3-1", chapterIndex = 1, title = "Opening Credits", startSec = 0.0, endSec = 653.58),
            ChapterDto(id = "ch-2", bookId = "b-dw", trackId = "mp3-2", chapterIndex = 1, title = "Chapter 1", startSec = 0.0, endSec = 1214.56),
        )
        val liveProgress = ProgressDto(
            bookId = "b-dw",
            trackId = "mp3-2",
            positionSec = 500.0,
            overallPositionSec = 1153.58,
        )
        val current = BookDetailDto(
            id = "b-dw",
            libraryId = "lib-1",
            title = "Death World",
            author = "Old Author",
            durationSec = 1868.14,
            tracks = localTracks,
            chapters = localChapters,
            progress = liveProgress,
        )
        val freshConverted = BookDetailDto(
            id = "b-dw",
            libraryId = "lib-1",
            title = "Death World (Updated)",
            author = "B. V. Larson",
            coverUrl = "/api/books/b-dw/cover?v=new",
            durationSec = 1865.0,
            tracks = listOf(
                TrackDto(id = "m4b-1", bookId = "b-dw", filename = "Death World.m4b", trackIndex = 0, durationSec = 1865.0),
            ),
            chapters = listOf(
                ChapterDto(id = "m4b-ch-1", bookId = "b-dw", trackId = "m4b-1", chapterIndex = 1, title = "Opening Credits", startSec = 0.0, endSec = 663.0),
            ),
            progress = ProgressDto(bookId = "b-dw", trackId = "m4b-1", positionSec = 10.0),
        )

        val merged = DownloadSyncHelper.mergeActiveBookMetadata(current, freshConverted)
        assertEquals("Death World (Updated)", merged.title)
        assertEquals("B. V. Larson", merged.author)
        assertEquals("/api/books/b-dw/cover?v=new", merged.coverUrl)
        assertEquals(localTracks, merged.tracks)
        assertEquals(localChapters, merged.chapters)
        assertEquals(1868.14, merged.durationSec, 0.01)
        assertEquals(liveProgress, merged.progress)
    }

    @Test
    fun `mergeActiveBookMetadata updates chapters when tracks match while preserving live progress`() {
        val sharedTracks = listOf(
            TrackDto(id = "m4b-1", bookId = "b-dw", filename = "Death World.m4b", trackIndex = 0, durationSec = 1865.0),
        )
        val liveProgress = ProgressDto(bookId = "b-dw", trackId = "m4b-1", positionSec = 900.0)
        val current = BookDetailDto(
            id = "b-dw",
            libraryId = "lib-1",
            title = "Death World",
            durationSec = 1865.0,
            tracks = sharedTracks,
            chapters = listOf(
                ChapterDto(id = "ch-1", bookId = "b-dw", trackId = "m4b-1", chapterIndex = 1, title = "Old Ch 1", startSec = 0.0, endSec = 1865.0),
            ),
            progress = liveProgress,
        )
        val updatedChapters = listOf(
            ChapterDto(id = "ch-1", bookId = "b-dw", trackId = "m4b-1", chapterIndex = 1, title = "Renamed Ch 1", startSec = 0.0, endSec = 1865.0),
        )
        val fresh = current.copy(
            chapters = updatedChapters,
            progress = ProgressDto(bookId = "b-dw", trackId = "m4b-1", positionSec = 50.0),
        )

        val merged = DownloadSyncHelper.mergeActiveBookMetadata(current, fresh)
        assertEquals(updatedChapters, merged.chapters)
        assertEquals(liveProgress, merged.progress)
    }

    @Test
    fun `cleanupOrphanedDownloads deletes stale update_ staged files inside downloaded book dirs`() {
        val store = DownloadStore(tempFolder.newFolder("downloads_orphan_update"))
        val book = BookDetailDto(
            id = "book-1",
            libraryId = "lib-1",
            title = "Downloaded Book",
            durationSec = 300.0,
            tracks = listOf(
                TrackDto(
                    id = "track-1",
                    bookId = "book-1",
                    filename = "01.m4b",
                    trackIndex = 0,
                    durationSec = 300.0,
                    sizeBytes = 128L,
                )
            ),
        )
        val trackFile = store.trackFileFor("book-1", 0, "track-1", "01.m4b")
        trackFile.parentFile?.mkdirs()
        trackFile.writeBytes(ByteArray(128) { 1 })
        store.saveDownloadedBook(
            DownloadedBookRecord(
                book = book,
                downloadedAt = "2026-11-25T10:00:00Z",
                totalBytes = 128L,
                trackFiles = mapOf("track-1" to trackFile.name),
            )
        )

        val staleStaged = java.io.File(trackFile.parentFile, "update_${trackFile.name}")
        val stalePart = java.io.File(trackFile.parentFile, "update_${trackFile.name}.part")
        val freshStaged = java.io.File(trackFile.parentFile, "update_fresh.m4b")
        staleStaged.writeBytes(ByteArray(32) { 2 })
        stalePart.writeBytes(ByteArray(16) { 3 })
        freshStaged.writeBytes(ByteArray(16) { 4 })

        val oldTime = System.currentTimeMillis() - 48L * 60L * 60L * 1000L
        staleStaged.setLastModified(oldTime)
        stalePart.setLastModified(oldTime)

        // When book-1 is active, nothing inside it is deleted
        store.cleanupOrphanedDownloads(activeBookIds = setOf("book-1"))
        assertTrue(staleStaged.exists())
        assertTrue(stalePart.exists())

        // When book-1 is not active, stale update_* files are removed, fresh staged and real track remain
        store.cleanupOrphanedDownloads(activeBookIds = emptySet())
        assertFalse(staleStaged.exists())
        assertFalse(stalePart.exists())
        assertTrue(freshStaged.exists())
        assertTrue(trackFile.exists())
        assertTrue(store.isBookDownloaded("book-1"))
    }
}

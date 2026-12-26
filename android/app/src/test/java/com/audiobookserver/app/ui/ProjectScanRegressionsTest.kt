package com.audiobookserver.app.ui

import com.audiobookserver.app.data.BookDetailDto
import com.audiobookserver.app.data.BookLoudnessDto
import com.audiobookserver.app.data.BookmarkDto
import com.audiobookserver.app.data.DownloadStore
import com.audiobookserver.app.data.DownloadSyncHelper
import com.audiobookserver.app.data.DownloadedBookRecord
import com.audiobookserver.app.data.LastPlayedSnapshot
import com.audiobookserver.app.data.NativePlayerStateSnapshot
import com.audiobookserver.app.data.TrackDto
import java.nio.file.Files
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ProjectScanRegressionsTest {

    private fun sampleBook(versionId: String, trackId: String): BookDetailDto =
        BookDetailDto(
            id = "book-1",
            title = "Multi-Version Book",
            durationSec = 3600.0,
            activeVersionId = versionId,
            tracks = listOf(
                TrackDto(
                    id = trackId,
                    bookId = "book-1",
                    trackIndex = 0,
                    filename = "$trackId.m4b",
                    durationSec = 3600.0,
                    sizeBytes = 1024L,
                    fingerprint = "fp-$trackId",
                ),
            ),
        )

    @Test
    fun alternateVersionPlaybackDoesNotFallBackToDownloadedVersionTracks() {
        val localDownloaded = sampleBook(versionId = "ver-downloaded", trackId = "track-local")
        val serverAlternate = sampleBook(versionId = "ver-alternate", trackId = "track-alt")

        val selectedForAlt = DownloadSyncHelper.selectLocalBookForVersionPlayback(
            localBook = localDownloaded,
            versionId = "ver-alternate",
        )
        assertNull(selectedForAlt)

        val (resolvedAlt, usingOfflineAlt) = DownloadSyncHelper.resolvePlaybackBook(
            serverBook = serverAlternate,
            localBook = selectedForAlt,
        )
        assertFalse(usingOfflineAlt)
        assertEquals("ver-alternate", resolvedAlt?.activeVersionId)
        assertEquals(listOf("track-alt"), resolvedAlt?.tracks?.map { it.id })

        val selectedForDefault = DownloadSyncHelper.selectLocalBookForVersionPlayback(
            localBook = localDownloaded,
            versionId = null,
        )
        assertEquals("ver-downloaded", selectedForDefault?.activeVersionId)

        val selectedForSame = DownloadSyncHelper.selectLocalBookForVersionPlayback(
            localBook = localDownloaded,
            versionId = "ver-downloaded",
        )
        assertEquals("ver-downloaded", selectedForSame?.activeVersionId)
    }

    @Test
    fun shouldApplyServerScopedResultRejectsStaleServerOrUrlAfterSwitch() {
        assertTrue(
            shouldApplyServerScopedResult(
                expectedServerId = "srv-a",
                currentServerId = "srv-a",
                expectedUrl = "https://a.example.com",
                currentUrl = "https://a.example.com",
            ),
        )
        assertFalse(
            shouldApplyServerScopedResult(
                expectedServerId = "srv-a",
                currentServerId = "srv-b",
                expectedUrl = "https://a.example.com",
                currentUrl = "https://a.example.com",
            ),
        )
        assertFalse(
            shouldApplyServerScopedResult(
                expectedServerId = "srv-a",
                currentServerId = "srv-a",
                expectedUrl = "https://a.example.com",
                currentUrl = "https://b.example.com",
            ),
        )
        assertFalse(
            shouldApplyServerScopedResult(
                expectedServerId = "srv-a",
                currentServerId = "srv-a",
                expectedUrl = "",
                currentUrl = "",
            ),
        )
    }

    @Test
    fun mergeActiveBookMetadataPreservesActiveVersionIdAndLoudnessWhenTracksDiffer() {
        val current = sampleBook(versionId = "ver-alt", trackId = "track-alt").copy(
            loudness = BookLoudnessDto(integratedLufs = -16.5, truePeakDb = -1.0, lra = 4.0),
        )
        val freshPrimary = sampleBook(versionId = "ver-primary", trackId = "track-primary").copy(
            title = "Updated Title",
            loudness = BookLoudnessDto(integratedLufs = -22.0, truePeakDb = -2.0, lra = 6.0),
        )

        val merged = DownloadSyncHelper.mergeActiveBookMetadata(current, freshPrimary)
        assertEquals("Updated Title", merged.title)
        assertEquals("ver-alt", merged.activeVersionId)
        assertEquals(-16.5, merged.loudness!!.integratedLufs!!, 0.001)
        assertEquals(listOf("track-alt"), merged.tracks.map { it.id })
    }

    @Test
    fun updateLocalBookMetadataPreservesOfflineBookmarksWhenRequested() {
        val tmpDir = Files.createTempDirectory("dl-bm-test").toFile()
        try {
            val store = DownloadStore(tmpDir) { "srv-1" }
            val localBookmark = BookmarkDto(
                id = "temp-bm-1",
                bookId = "book-1",
                trackId = "track-local",
                positionSec = 120.0,
                title = "Unsynced offline note",
                createdAt = "2026-12-26T00:00:00Z",
            )
            val localBook = sampleBook(versionId = "ver-1", trackId = "track-local").copy(
                bookmarks = listOf(localBookmark),
            )
            store.saveDownloadedBook(
                DownloadedBookRecord(
                    book = localBook,
                    downloadedAt = "2026-12-26T00:00:00Z",
                    totalBytes = 1024L,
                    trackFiles = mapOf("track-local" to "track_0.m4b"),
                ),
            )

            val freshFromServer = localBook.copy(title = "New Title", bookmarks = emptyList())
            assertTrue(
                store.updateLocalBookMetadata(
                    bookId = "book-1",
                    freshBook = freshFromServer,
                    preserveExistingBookmarks = true,
                ),
            )
            val preserved = store.getDownloadedBook("book-1")!!.book
            assertEquals("New Title", preserved.title)
            assertEquals(listOf("temp-bm-1"), preserved.bookmarks.map { it.id })

            assertTrue(
                store.updateLocalBookMetadata(
                    bookId = "book-1",
                    freshBook = freshFromServer,
                    preserveExistingBookmarks = false,
                ),
            )
            assertTrue(store.getDownloadedBook("book-1")!!.book.bookmarks.isEmpty())
        } finally {
            tmpDir.deleteRecursively()
        }
    }

    @Test
    fun snapshotsRoundTripActiveVersionId() {
        val json = Json { ignoreUnknownKeys = true }
        val last = LastPlayedSnapshot(
            bookId = "book-1",
            title = "Title",
            trackId = "track-alt",
            activeVersionId = "ver-alt",
        )
        val decodedLast = json.decodeFromString<LastPlayedSnapshot>(json.encodeToString(last))
        assertEquals("ver-alt", decodedLast.activeVersionId)

        val snap = NativePlayerStateSnapshot(
            bookId = "book-1",
            activeVersionId = "ver-alt",
        )
        val decodedSnap = json.decodeFromString<NativePlayerStateSnapshot>(json.encodeToString(snap))
        assertEquals("ver-alt", decodedSnap.activeVersionId)
    }
}

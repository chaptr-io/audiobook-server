package com.audiobookserver.app.ui

import com.audiobookserver.app.data.BookDetailDto
import com.audiobookserver.app.data.DownloadSyncHelper
import com.audiobookserver.app.data.TrackDto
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
}

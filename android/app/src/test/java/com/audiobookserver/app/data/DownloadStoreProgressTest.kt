package com.audiobookserver.app.data

import io.mockk.every
import io.mockk.mockk
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DownloadStoreProgressTest {

    @Test
    fun `selectNewerProgress keeps newer local progress when incoming server metadata is older`() {
        val newerLocal = ProgressDto(
            bookId = "book-1",
            trackId = "t-2",
            positionSec = 500.0,
            isFinished = false,
            clientUpdatedAt = "2026-06-01T12:10:00.000Z",
            serverUpdatedAt = "2026-06-01T12:10:00.000Z",
        )
        val olderServer = ProgressDto(
            bookId = "book-1",
            trackId = "t-1",
            positionSec = 120.0,
            isFinished = false,
            clientUpdatedAt = "2026-06-01T12:00:00.000Z",
            serverUpdatedAt = "2026-06-01T12:00:00.000Z",
        )

        assertEquals(newerLocal, DownloadStore.selectNewerProgress(newerLocal, olderServer))
        assertEquals(newerLocal, DownloadStore.selectNewerProgress(olderServer, newerLocal))
        assertEquals(newerLocal, DownloadStore.selectNewerProgress(newerLocal, null))
        assertEquals(olderServer, DownloadStore.selectNewerProgress(null, olderServer))
    }

    @Test
    fun `ApiClient isSameOriginAsServer restricts bearer token to configured server origin`() {
        val serverConfigStore = mockk<ServerConfigStore>(relaxed = true)
        every { serverConfigStore.serverUrl } returns "https://books.example.com:8443"
        val authStore = mockk<AuthTokenStore>(relaxed = true)
        val apiClient = ApiClient(
            serverConfigStore = serverConfigStore,
            authTokenStore = authStore,
        )

        assertTrue(apiClient.isSameOriginAsServer("https://books.example.com:8443/api/books/1/cover"))
        assertFalse(apiClient.isSameOriginAsServer("https://evil.example.com/api/books/1/cover"))
        assertFalse(apiClient.isSameOriginAsServer("http://books.example.com:8443/api/books/1/cover"))
        assertFalse(apiClient.isSameOriginAsServer("https://books.example.com/api/books/1/cover"))
        assertFalse(apiClient.isSameOriginAsServer("not-a-url"))
    }
}

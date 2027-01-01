package com.audiobookserver.app.media

import com.audiobookserver.app.data.ApiClient
import com.audiobookserver.app.data.BookDetailDto
import com.audiobookserver.app.data.BookSummaryDto
import com.audiobookserver.app.data.BooksPageResponse
import com.audiobookserver.app.data.DownloadStore
import com.audiobookserver.app.data.DownloadedBookRecord
import com.audiobookserver.app.data.LibrarySummaryDto
import com.audiobookserver.app.data.ProgressDto
import io.mockk.coEvery
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.IOException

class AutoBrowseTreeTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun `root returns 4 tabs including Browse and continue listening queries inProgress=true`() = runTest {
        val api = mockk<ApiClient>()
        coEvery {
            api.listBooks(
                inProgress = true,
                limit = 100,
                offset = 0,
                compact = true,
                includeOrgStatus = false,
                format = "audio",
            )
        } returns BooksPageResponse(
            items = listOf(
                BookSummaryDto(
                    id = "b-newer",
                    libraryId = "l1",
                    title = "Newer",
                    progress = ProgressDto(bookId = "b-newer", positionSec = 50.0, isFinished = false, serverUpdatedAt = "2026-01-02T00:00:00Z"),
                ),
                BookSummaryDto(
                    id = "b-older",
                    libraryId = "l1",
                    title = "Older",
                    progress = ProgressDto(bookId = "b-older", positionSec = 20.0, isFinished = false, serverUpdatedAt = "2026-01-01T00:00:00Z"),
                ),
            )
        )
        coEvery { api.listLibraries() } returns listOf(LibrarySummaryDto(id = "l1", name = "Fiction", bookCount = 10))
        coEvery {
            api.listBooks(
                search = "dune",
                limit = 25,
                compact = true,
                includeOrgStatus = false,
                format = "audio",
            )
        } returns BooksPageResponse(
            items = listOf(BookSummaryDto(id = "b-dune", libraryId = "l1", title = "Dune"))
        )

        val downloadStore = DownloadStore(tempFolder.newFolder("downloads"))
        downloadStore.saveDownloadedBook(
            DownloadedBookRecord(
                book = BookDetailDto(
                    id = "b-offline",
                    libraryId = "l1",
                    title = "Offline Book",
                    progress = ProgressDto(bookId = "b-offline", positionSec = 15.0, isFinished = false),
                ),
                downloadedAt = "2026-11-25T10:00:00Z",
                totalBytes = 1024L,
            )
        )

        val tree = AutoBrowseTree(api, downloadStore)
        val tabs = tree.getChildren(AutoBrowseTree.ROOT_ID)
        assertEquals(4, tabs.size)
        assertEquals(
            listOf(
                AutoBrowseTree.TAB_CONTINUE,
                AutoBrowseTree.TAB_DOWNLOADS,
                AutoBrowseTree.TAB_LIBRARIES,
                AutoBrowseTree.TAB_BROWSE,
            ),
            tabs.map { it.mediaId },
        )

        val browseSubTabs = tree.getChildren(AutoBrowseTree.TAB_BROWSE)
        assertEquals(
            listOf(AutoBrowseTree.TAB_SERIES, AutoBrowseTree.TAB_AUTHORS),
            browseSubTabs.map { it.mediaId },
        )

        val downloadItems = tree.getChildren(AutoBrowseTree.TAB_DOWNLOADS)
        assertEquals(listOf("BOOK:b-offline"), downloadItems.map { it.mediaId })

        val continueItems = tree.getChildren(AutoBrowseTree.TAB_CONTINUE)
        assertEquals(listOf("BOOK:b-newer", "BOOK:b-older"), continueItems.map { it.mediaId })

        val libItems = tree.getChildren(AutoBrowseTree.TAB_LIBRARIES)
        assertEquals("LIB:l1", libItems.single().mediaId)

        val searchResults = tree.search("dune")
        assertTrue(searchResults.single().mediaId == "BOOK:b-dune")

        val item = tree.getItem("BOOK:b-offline")
        assertEquals("BOOK:b-offline", item?.mediaId)
    }

    @Test
    fun `continue listening falls back to downloaded books when offline`() = runTest {
        val api = mockk<ApiClient>()
        coEvery {
            api.listBooks(
                inProgress = true,
                limit = 100,
                offset = 0,
                compact = true,
                includeOrgStatus = false,
                format = "audio",
            )
        } throws IOException("Offline")

        val downloadStore = DownloadStore(tempFolder.newFolder("downloads-offline"))
        downloadStore.saveDownloadedBook(
            DownloadedBookRecord(
                book = BookDetailDto(
                    id = "b-offline",
                    libraryId = "l1",
                    title = "Offline Book",
                    progress = ProgressDto(bookId = "b-offline", positionSec = 15.0, isFinished = false),
                ),
                downloadedAt = "2026-11-25T10:00:00Z",
                totalBytes = 1024L,
            )
        )

        val tree = AutoBrowseTree(api, downloadStore)
        val continueItems = tree.getChildren(AutoBrowseTree.TAB_CONTINUE)
        assertEquals(listOf("BOOK:b-offline"), continueItems.map { it.mediaId })
    }

    @Test
    fun `search falls back to downloaded books when offline (M19)`() = runTest {
        val api = mockk<ApiClient>()
        coEvery {
            api.listBooks(
                search = any(),
                limit = 25,
                compact = true,
                includeOrgStatus = false,
                format = "audio",
            )
        } throws IOException("Offline")

        val downloadStore = DownloadStore(tempFolder.newFolder("downloads-search-offline"))
        downloadStore.saveDownloadedBook(
            DownloadedBookRecord(
                book = BookDetailDto(
                    id = "b-hobbit",
                    libraryId = "l1",
                    title = "The Hobbit",
                    author = "J.R.R. Tolkien",
                    series = "Middle-earth",
                ),
                downloadedAt = "2026-12-01T00:00:00Z",
                totalBytes = 1024L,
            )
        )

        val tree = AutoBrowseTree(api, downloadStore)
        assertEquals(listOf("BOOK:b-hobbit"), tree.search("tolkien").map { it.mediaId })
        assertEquals(listOf("BOOK:b-hobbit"), tree.search("middle-earth").map { it.mediaId })
        assertTrue(tree.search("nonexistent").isEmpty())
    }
}

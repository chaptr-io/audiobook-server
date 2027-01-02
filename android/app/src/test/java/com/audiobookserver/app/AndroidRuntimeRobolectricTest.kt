package com.audiobookserver.app

import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.webkit.CookieManager
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import androidx.work.ListenableWorker
import androidx.work.NetworkType
import androidx.work.WorkInfo
import androidx.work.WorkManager
import androidx.work.testing.TestListenableWorkerBuilder
import androidx.work.testing.WorkManagerTestInitHelper
import com.audiobookserver.app.data.BookDownloadStateDto
import com.audiobookserver.app.data.CoverContentProvider
import com.audiobookserver.app.data.DownloadForegroundService
import com.audiobookserver.app.data.DownloadsSnapshotDto
import com.audiobookserver.app.data.NativePlayerStateSnapshot
import com.audiobookserver.app.data.OfflineSyncWorker
import com.audiobookserver.app.data.PlayerPreferencesDto
import com.audiobookserver.app.data.WebViewCookieSyncer
import com.audiobookserver.app.ui.OfflineCoverCache
import com.audiobookserver.app.ui.OfflineLibraryScreen
import com.audiobookserver.app.ui.OfflineNowPlayingSheet
import com.audiobookserver.app.ui.PlayerControlsCallbacks
import java.io.File
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = AudiobookApplication::class)
class AndroidRuntimeRobolectricTest {

    @get:Rule
    val composeRule = createComposeRule()

    @Test
    fun `WebViewCookieSyncer syncCookies and clearCookies target ab_saved_accounts on Path api_auth`() {
        val cm = CookieManager.getInstance()
        val syncer = WebViewCookieSyncer()
        val baseUrl = "https://books.example.com"

        // Pre-seed ab_saved_accounts on /api/auth to simulate a saved multi-account browser jar
        cm.setCookie("$baseUrl/api/auth", "ab_saved_accounts=jar-payload; Path=/api/auth; HttpOnly; SameSite=Lax; Secure")
        syncer.syncCookies(baseUrl, "at-123", "rt-456")

        val rootCookies = cm.getCookie("$baseUrl/") ?: ""
        val authCookies = cm.getCookie("$baseUrl/api/auth") ?: ""
        assertTrue("Expected access_token synced on root: $rootCookies", rootCookies.contains("access_token=at-123"))
        assertTrue("Expected refresh_token synced on /api/auth: $authCookies", authCookies.contains("refresh_token=rt-456"))
        assertTrue("Expected ab_saved_accounts present prior to clear: $authCookies", authCookies.contains("ab_saved_accounts=jar-payload"))

        syncer.clearCookies(baseUrl)

        val clearedAuthCookies = cm.getCookie("$baseUrl/api/auth") ?: ""
        assertFalse(
            "Expected ab_saved_accounts to be cleared on /api/auth (BUG-2 regression): $clearedAuthCookies",
            clearedAuthCookies.contains("ab_saved_accounts=jar-payload"),
        )
    }

    @Test
    fun `OfflineSyncWorker honors custom Configuration Provider, NetworkType CONNECTED constraint, and doWork`() = runTest {
        val app = ApplicationProvider.getApplicationContext<AudiobookApplication>()
        assertNotNull(app.workManagerConfiguration)
        WorkManagerTestInitHelper.initializeTestWorkManager(app, app.workManagerConfiguration)

        OfflineSyncWorker.enqueue(app)
        val wm = WorkManager.getInstance(app)
        val infos = wm.getWorkInfosForUniqueWork("offline_sync_flush").get()
        assertEquals(1, infos.size)
        val info = infos[0]
        assertTrue(info.state == WorkInfo.State.ENQUEUED || info.state == WorkInfo.State.RUNNING)
        assertEquals(NetworkType.CONNECTED, info.constraints.requiredNetworkType)

        // Direct TestListenableWorkerBuilder run with empty queue returns Result.success()
        val worker = TestListenableWorkerBuilder<OfflineSyncWorker>(app).build()
        val result = worker.doWork()
        assertEquals(ListenableWorker.Result.success(), result)
    }

    @Test
    fun `DownloadForegroundService handles start, stop race, and Android 15 onTimeout without crashing`() {
        val app = ApplicationProvider.getApplicationContext<AudiobookApplication>()
        val controller = Robolectric.buildService(DownloadForegroundService::class.java)
        val service = controller.create().get()

        val startIntent = Intent(app, DownloadForegroundService::class.java).apply {
            action = "com.audiobookserver.app.DOWNLOAD_UPDATE"
            putExtra("title", "Dune")
            putExtra("detail", "Downloading 1 of 2")
            putExtra("progressPct", 42)
        }
        val startResult = service.onStartCommand(startIntent, 0, 1)
        assertEquals(android.app.Service.START_NOT_STICKY, startResult)

        // Android 15 dataSync FGS timeout callback stops foreground cleanly
        service.onTimeout(1, android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        val shadowService = Shadows.shadowOf(service)
        assertTrue("Expected service to stop itself on timeout", shadowService.isStoppedBySelf)

        // Rapid stop-before-start race (pendingStopAfterStart): stop immediately after startForeground
        val controller2 = Robolectric.buildService(DownloadForegroundService::class.java)
        val service2 = controller2.create().get()
        val stopIntent = Intent(app, DownloadForegroundService::class.java).apply {
            action = "com.audiobookserver.app.DOWNLOAD_STOP"
        }
        service2.onStartCommand(stopIntent, 0, 2)
        assertTrue("Expected ACTION_STOP to stopSelf immediately", Shadows.shadowOf(service2).isStoppedBySelf)
    }

    @Test
    fun `CoverContentProvider enforces read-only mode, blocks traversal, and serves local cover PFD and MIME`() {
        val app = ApplicationProvider.getApplicationContext<AudiobookApplication>()
        val provider = Robolectric.setupContentProvider(CoverContentProvider::class.java, CoverContentProvider.AUTHORITY)

        val validUri = Uri.parse("content://${CoverContentProvider.AUTHORITY}/book/book-123")
        try {
            provider.openFile(validUri, "rw")
            fail("Expected SecurityException for non-read-only mode")
        } catch (_: SecurityException) {
            // Expected
        }

        val traversalUri = Uri.parse("content://${CoverContentProvider.AUTHORITY}/book/..%2Fetc%2Fpasswd")
        assertNull(provider.openFile(traversalUri, "r"))

        // Seed a cached PNG cover in app cacheDir under CoverContentProvider's cache path
        val activeServerId = app.serverConfigStore.activeServerId ?: "default"
        val pngHeader = byteArrayOf(
            0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
            0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
        )
        val cachedFile = CoverContentProvider.cacheFileFor(app.cacheDir, "book-123", 512, null, activeServerId)
        cachedFile.parentFile?.mkdirs()
        cachedFile.writeBytes(pngHeader)

        assertEquals("image/png", provider.getType(validUri))
        val pfd = provider.openFile(validUri, "r")
        assertNotNull("Expected readable ParcelFileDescriptor for cached cover", pfd)
        pfd?.close()
    }

    @Test
    fun `OfflineLibraryScreen renders downloaded books and triggers play and retry callbacks`() {
        var playedBookId: String? = null
        var retried = 0
        val snapshot = DownloadsSnapshotDto(
            items = listOf(
                BookDownloadStateDto(
                    bookId = "book-offline-1",
                    title = "Offline Storm",
                    author = "Brandon Author",
                    status = "downloaded",
                    bytesDownloaded = 1024,
                    totalBytes = 1024,
                    durationSec = 3600.0,
                ),
            ),
            totalBytes = 1024,
            availableBytes = 1_000_000,
            pendingSyncCount = 1,
        )

        composeRule.setContent {
            OfflineLibraryScreen(
                snapshot = snapshot,
                playerStateProvider = { NativePlayerStateSnapshot() },
                preferences = PlayerPreferencesDto(),
                coverFileProvider = { null },
                onPlayBook = { playedBookId = it },
                playerControls = PlayerControlsCallbacks(),
                onDeleteDownload = {},
                onRetryConnection = { retried++ },
                onChangeServer = {},
            )
        }

        composeRule.onNodeWithText("Offline Storm").assertIsDisplayed()
        composeRule.onNodeWithText("Offline Storm").performClick()
        assertEquals("book-offline-1", playedBookId)
        composeRule.onNodeWithText("Reconnect").performClick()
        assertEquals(1, retried)
    }

    @Test
    fun `OfflineNowPlayingSheet renders active book title and author in offline mode`() {
        composeRule.setContent {
            OfflineNowPlayingSheet(
                title = "Now Playing Offline",
                author = "Narrated Author",
                coverBitmap = null,
                bookDetail = null,
                playerState = NativePlayerStateSnapshot(
                    bookId = "book-offline-1",
                    currentTime = 120.0,
                    duration = 3600.0,
                    isPlaying = true,
                    isPlayingLocal = true,
                ),
                preferences = PlayerPreferencesDto(),
                isOnline = false,
                onCollapse = {},
                onClosePlayer = {},
                controls = PlayerControlsCallbacks(),
            )
        }

        composeRule.onNodeWithText("Now Playing Offline").assertIsDisplayed()
        composeRule.onNodeWithText("Narrated Author").assertIsDisplayed()
    }

    @Test
    fun `OfflineCoverCache invalidates cached bitmap when cover file lastModified changes or is removed`() {
        OfflineCoverCache.evictAll()
        val tempFile = File.createTempFile("offline-cover-test", ".png")
        try {
            val writePng: (Int, Long) -> Unit = { color, mtime ->
                val src = Bitmap.createBitmap(16, 16, Bitmap.Config.ARGB_8888)
                src.eraseColor(color)
                tempFile.outputStream().use { out ->
                    src.compress(Bitmap.CompressFormat.PNG, 100, out)
                }
                src.recycle()
                tempFile.setLastModified(mtime)
            }

            writePng(android.graphics.Color.RED, 1_700_000_000_000L)
            val first = OfflineCoverCache.load("book-cover-1", 64) { tempFile }
            assertNotNull(first)
            assertSame(first, OfflineCoverCache.getCached("book-cover-1", 64))
            assertSame(first, OfflineCoverCache.load("book-cover-1", 64) { tempFile })

            writePng(android.graphics.Color.BLUE, 1_700_000_060_000L)
            val updated = OfflineCoverCache.load("book-cover-1", 64) { tempFile }
            assertNotNull(updated)
            assertNotEquals(first, updated)
            assertSame(updated, OfflineCoverCache.getCached("book-cover-1", 64))

            assertNull(OfflineCoverCache.load("book-cover-1", 64) { null })
            assertNull(OfflineCoverCache.getCached("book-cover-1", 64))
        } finally {
            OfflineCoverCache.evictAll()
            tempFile.delete()
        }
    }

    @Test
    fun `WidgetActionReceiver is non-exported and widget action PendingIntents target it instead of exported receiver (F-24)`() {
        val app = ApplicationProvider.getApplicationContext<AudiobookApplication>()
        val pm = app.packageManager
        val widgetActionComponent = android.content.ComponentName(app, com.audiobookserver.app.widget.WidgetActionReceiver::class.java)
        val widgetActionInfo = pm.getReceiverInfo(widgetActionComponent, 0)
        assertFalse("WidgetActionReceiver must not be exported", widgetActionInfo.exported)

        val pi = com.audiobookserver.app.widget.NowPlayingWidget.createActionPendingIntent(
            app,
            com.audiobookserver.app.widget.NowPlayingWidgetReceiver.ACTION_REWIND,
            1,
        )
        val savedIntent = Shadows.shadowOf(pi).savedIntent
        assertEquals(
            com.audiobookserver.app.widget.WidgetActionReceiver::class.java.name,
            savedIntent.component?.className,
        )
        assertEquals(
            com.audiobookserver.app.widget.NowPlayingWidgetReceiver.ACTION_REWIND,
            savedIntent.action,
        )

        // Exported NowPlayingWidgetReceiver must ignore custom widget actions without starting async work
        val exportedReceiver = com.audiobookserver.app.widget.NowPlayingWidgetReceiver()
        exportedReceiver.onReceive(
            app,
            Intent(com.audiobookserver.app.widget.NowPlayingWidgetReceiver.ACTION_TOGGLE_PLAY),
        )
        assertTrue(Shadows.shadowOf(app).broadcastIntents.isEmpty())
    }
}

package com.audiobookserver.app.media

import android.content.SharedPreferences
import androidx.compose.ui.graphics.Color
import com.audiobookserver.app.data.BookAudioOverrideStore
import com.audiobookserver.app.data.PlaybackHistoryStore
import com.audiobookserver.app.data.PlayerPreferencesStore
import com.audiobookserver.app.ui.CoverAmbientPalette
import com.audiobookserver.app.ui.VisualThemeStyle
import com.audiobookserver.app.ui.VisualThemes
import com.audiobookserver.app.ui.WebCoverCache
import com.audiobookserver.app.ui.isSameOriginHttpDownload
import com.audiobookserver.app.widget.computeSampleSize
import io.mockk.every
import io.mockk.mockk
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidAuditWaveRegressionsTest {

    @Test
    fun `isRecoverableErrorCode fails fast on permanent HTTP 4xx and consumeNetworkRecovery clears waiting flag`() {
        assertFalse(isRecoverableErrorCode(2004, httpStatusCode = 401))
        assertFalse(isRecoverableErrorCode(2004, httpStatusCode = 403))
        assertFalse(isRecoverableErrorCode(2004, httpStatusCode = 404))
        assertFalse(isRecoverableErrorCode(2004, httpStatusCode = 410))
        assertTrue(isRecoverableErrorCode(2004, httpStatusCode = 429))
        assertTrue(isRecoverableErrorCode(2004, httpStatusCode = 503))

        val mgr = PlaybackRecoveryManager()
        mgr.onError(trackIndex = 1, positionMs = 5000L, shouldPlay = true, isRecoverable = true, hasNetwork = false)
        assertTrue(mgr.waitingForNetwork)
        val first = mgr.consumeNetworkRecovery()
        assertNotNull(first)
        assertFalse(mgr.waitingForNetwork)
        assertNull(mgr.consumeNetworkRecovery())
    }

    @Test
    fun `SleepTimerController syncActiveChapter prevents false EoC expiry on manual seek`() {
        val controller = SleepTimerController(nowMs = { 1_000L })
        controller.setEndOfChapter("ch-1")
        controller.syncActiveChapter("ch-2")
        assertFalse("Manual chapter jump should not expire EoC", controller.tick(isPlaying = true, currentChapterId = "ch-2"))
        assertTrue("Natural advance to ch-3 should still expire EoC", controller.tick(isPlaying = true, currentChapterId = "ch-3"))
    }

    @Test
    fun `BookAudioOverrideStore isolates servers and guards NaN playbackRate`() {
        val backing = mutableMapOf<String, String>()
        val editor = mockk<SharedPreferences.Editor>(relaxed = true)
        every { editor.putString(any(), any()) } answers {
            backing[firstArg()] = secondArg()
            editor
        }
        every { editor.remove(any()) } answers {
            backing.remove(firstArg())
            editor
        }
        val prefs = mockk<SharedPreferences>(relaxed = true)
        every { prefs.getString(any(), any()) } answers { backing[firstArg()] ?: secondArg() }
        every { prefs.edit() } returns editor

        var activeServer = "srv_a"
        val store = BookAudioOverrideStore(
            prefsProvider = { prefs },
            jsonProvider = {
                Json {
                    ignoreUnknownKeys = true
                    encodeDefaults = true
                }
            },
            activeServerIdProvider = { activeServer },
        )
        store.update("book-1") { it.copy(playbackRate = 1.75f, volumeBoostDb = 6) }
        assertEquals(1.75f, store.get("book-1").playbackRate)

        activeServer = "srv_b"
        assertNull("Account B should not see Account A overrides", store.get("book-1").playbackRate)

        store.update("book-1") { it.copy(playbackRate = Float.NaN) }
        val defaults = mockk<PlayerPreferencesStore>(relaxed = true)
        every { defaults.defaultPlaybackRate } returns 1.0f
        val resolved = store.resolve("book-1", defaults)
        assertEquals(1.0f, resolved.playbackRate, 0.001f)

        activeServer = "srv_a"
        store.clearForServer("srv_a")
        assertNull(store.get("book-1").playbackRate)
    }

    @Test
    fun `AutoBrowseTree slicePage and extractBookId handle pagination and track suffixes`() {
        val items = (0 until 25).toList()
        assertEquals((0 until 10).toList(), AutoBrowseTree.slicePage(items, 0, 10))
        assertEquals((10 until 20).toList(), AutoBrowseTree.slicePage(items, 1, 10))
        assertEquals((20 until 25).toList(), AutoBrowseTree.slicePage(items, 2, 10))
        assertTrue(AutoBrowseTree.slicePage(items, 3, 10).isEmpty())

        assertEquals("abc123", AutoBrowseTree.extractBookId("BOOK:abc123"))
        assertEquals("abc123", AutoBrowseTree.extractBookId("BOOK:abc123:track-9"))
    }

    @Test
    fun `VisualThemes keeps visible trackColor on minimal borders and avoids double-tinting custom Chameleon`() {
        val minimal = VisualThemes.applyStyle(VisualThemes.WarmStone, VisualThemeStyle(borders = "minimal"))
        assertEquals(Color.Transparent, minimal.border)
        assertNotEquals(Color.Transparent, minimal.trackColor)

        val palette = CoverAmbientPalette(
            primary = Color(0xFF112233),
            secondary = Color(0xFF445566),
            accent = Color(0xFF778899),
            glow = Color(0xFF334455),
        )
        val customBase = VisualThemes.WarmStone.copy(
            id = "custom",
            style = VisualThemeStyle(chameleonMode = "full"),
        )
        val notDoubleTinted = VisualThemes.applyChameleonTint(customBase, palette)
        assertEquals(customBase.bg, notDoubleTinted.bg)

        val builtInFull = VisualThemes.WarmStone.copy(style = VisualThemeStyle(chameleonMode = "full"))
        val tinted = VisualThemes.applyChameleonTint(builtInFull, palette)
        assertNotEquals(builtInFull.surfaceElevated, tinted.surfaceElevated)
    }

    @Test
    fun `computeSampleSize downsamples wide panoramic covers and HTTP to HTTPS upgrades are trusted`() {
        assertTrue(computeSampleSize(4000, 600, maxDimension = 768) > 1)
        assertTrue(isSameOriginHttpDownload("https://books.example.com/app.apk", "http://books.example.com"))
        assertEquals(
            "book-1",
            WebCoverCache.extractSameOriginCoverBookId(
                "https://books.example.com/api/books/book-1/cover?v=abc",
                "http://books.example.com",
            ),
        )
        assertEquals("Remote sync", PlaybackHistoryStore.reasonLabel("remote_sync"))
    }
}

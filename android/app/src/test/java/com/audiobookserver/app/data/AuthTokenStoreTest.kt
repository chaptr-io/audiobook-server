package com.audiobookserver.app.data

import android.content.Context
import android.content.SharedPreferences
import io.mockk.every
import io.mockk.mockk
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

class AuthTokenStoreTest {

    private fun createInMemoryPrefs(): SharedPreferences {
        val map = LinkedHashMap<String, Any?>()
        val editor = mockk<SharedPreferences.Editor>(relaxed = true)
        every { editor.putString(any(), any()) } answers {
            map[firstArg()] = secondArg<String?>()
            editor
        }
        every { editor.putBoolean(any(), any()) } answers {
            map[firstArg()] = secondArg<Boolean>()
            editor
        }
        every { editor.remove(any()) } answers {
            map.remove(firstArg())
            editor
        }
        every { editor.clear() } answers {
            map.clear()
            editor
        }
        val prefs = mockk<SharedPreferences>(relaxed = true)
        every { prefs.getString(any(), any()) } answers {
            (map[firstArg()] as? String) ?: secondArg()
        }
        every { prefs.getBoolean(any(), any()) } answers {
            (map[firstArg()] as? Boolean) ?: secondArg()
        }
        every { prefs.getFloat(any(), any()) } answers {
            (map[firstArg()] as? Float) ?: secondArg()
        }
        every { prefs.getInt(any(), any()) } answers {
            (map[firstArg()] as? Int) ?: secondArg()
        }
        every { prefs.getLong(any(), any()) } answers {
            (map[firstArg()] as? Long) ?: secondArg()
        }
        every { prefs.contains(any()) } answers { map.containsKey(firstArg()) }
        every { prefs.all } answers { LinkedHashMap(map) }
        every { prefs.edit() } returns editor
        return prefs
    }

    private fun createAesKey(): SecretKey =
        KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()

    @Test
    fun `AuthTokenStore isolates servers and honors explicit serverId parameter on saveTokens`() {
        val prefs = createInMemoryPrefs()
        val key = createAesKey()
        var activeServer = "srv-a"
        val store = AuthTokenStore(
            prefsProvider = { prefs },
            activeServerIdProvider = { activeServer },
            secretKeyProvider = { key },
            secretKeyResetter = {},
        )

        store.saveTokens(
            accessToken = "acc-a",
            refreshToken = "ref-a",
            sessionId = "sess-a",
            username = "alice",
            role = "admin",
            serverId = "srv-a",
        )

        // Switch active server to srv-b and verify srv-a tokens are not leaked to srv-b
        activeServer = "srv-b"
        assertNull(store.accessToken)
        assertNull(store.refreshToken)
        assertFalse(store.hasTokensForServer("srv-b"))
        assertTrue(store.hasTokensForServer("srv-a"))

        // Explicit serverId writes to srv-a even while srv-b is active
        store.saveTokens(
            accessToken = "acc-a-rotated",
            refreshToken = "ref-a-rotated",
            sessionId = "sess-a",
            username = "alice",
            role = "admin",
            serverId = "srv-a",
        )
        assertNull(store.accessToken)
        assertFalse(store.hasTokensForServer("srv-b"))

        // Save distinct tokens for srv-b
        store.saveTokens(
            accessToken = "acc-b",
            refreshToken = "ref-b",
            sessionId = "sess-b",
            username = "bob",
            role = "user",
            serverId = "srv-b",
        )
        assertEquals("acc-b", store.accessToken)
        assertEquals("bob", store.usernameForServer("srv-b"))
        assertEquals("alice", store.usernameForServer("srv-a"))

        // Clearing srv-b leaves srv-a intact
        store.clearForServer("srv-b")
        assertFalse(store.hasTokensForServer("srv-b"))
        assertNull(store.usernameForServer("srv-b"))

        activeServer = "srv-a"
        assertEquals("acc-a-rotated", store.accessToken)
        assertEquals("ref-a-rotated", store.refreshToken)
        assertEquals("alice", store.username)
        assertEquals("admin", store.roleForServer("srv-a"))
    }

    @Test
    fun `ServerConfigStore reconciles offline owner across logout and clears per-server data on user switch`() {
        val prefs = createInMemoryPrefs()
        val ctx = mockk<Context>(relaxed = true)
        every { ctx.applicationContext } returns ctx
        every { ctx.getSharedPreferences(any(), any()) } returns prefs

        val config = ServerConfigStore(ctx)
        val server = config.addOrUpdateServer("https://books.example.com", label = "Home", activate = true)

        // First sign-in records owner without flagging a cross-user wipe
        assertFalse(config.reconcileSignedInUsername(server.id, "alice"))
        assertEquals("alice", config.getLastSignedInUsername(server.id))

        // Seed per-book audio override and lastPlayed for alice
        config.updateBookAudioOverride("book-1") { it.copy(playbackRate = 1.6f) }
        config.lastPlayed = LastPlayedSnapshot(bookId = "book-1", title = "Book 1", trackId = "t1")
        config.miniPlayerOpen = true

        // Same user (even different casing) re-signing in after logout does NOT trigger wipe
        assertFalse(config.reconcileSignedInUsername(server.id, "Alice"))
        assertEquals(1.6f, config.resolveBookAudioSettings("book-1").playbackRate, 0.001f)

        // Different user signing in on same serverId triggers wipe and updates stored owner
        assertTrue(config.reconcileSignedInUsername(server.id, "bob"))
        assertEquals("bob", config.getLastSignedInUsername(server.id))

        config.clearBookAudioOverridesForServer(server.id)
        config.clearPlaybackStateForServer(server.id)
        assertEquals(1.0f, config.resolveBookAudioSettings("book-1").playbackRate, 0.001f)
        assertNull(config.lastPlayed)
        assertFalse(config.miniPlayerOpen)

        // Fallback previous username handles upgrade from older APKs where owner key was absent
        val server2 = config.addOrUpdateServer("https://other.example.com", label = "Work", activate = false)
        assertNull(config.getLastSignedInUsername(server2.id))
        assertTrue(
            config.reconcileSignedInUsername(
                serverId = server2.id,
                nextUsername = "charlie",
                fallbackPreviousUsername = "alice",
            )
        )
        assertEquals("charlie", config.getLastSignedInUsername(server2.id))

        // Removing server cleans up stored lastSignedInUsername
        config.removeServer(server2.id)
        assertNull(config.getLastSignedInUsername(server2.id))
    }
}

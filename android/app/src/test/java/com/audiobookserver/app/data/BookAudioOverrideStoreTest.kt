package com.audiobookserver.app.data

import android.content.SharedPreferences
import io.mockk.every
import io.mockk.mockk
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BookAudioOverrideStoreTest {

    private fun createInMemoryPrefs(): SharedPreferences {
        val backing = mutableMapOf<String, String?>()
        val editor = mockk<SharedPreferences.Editor>(relaxed = true)
        every { editor.putString(any(), any()) } answers {
            backing[firstArg()] = secondArg()
            editor
        }
        val prefs = mockk<SharedPreferences>(relaxed = true)
        every { prefs.getString(any(), any()) } answers {
            backing[firstArg()] ?: secondArg()
        }
        every { prefs.edit() } returns editor
        return prefs
    }

    @Test
    fun `update persists non-empty override, removes empty override, and resolves clamped values`() {
        val prefs = createInMemoryPrefs()
        val json = Json { ignoreUnknownKeys = true }
        val store = BookAudioOverrideStore({ prefs }, { json })

        store.update("book-1") {
            it.copy(playbackRate = 4.5f, volumeBoostDb = 20, eqPreset = "vocal_clarity")
        }
        assertEquals(4.5f, store.get("book-1").playbackRate)

        val defaults = mockk<PlayerPreferencesStore>(relaxed = true)
        every { defaults.defaultPlaybackRate } returns 1.0f
        every { defaults.defaultVolumeBoostDb } returns 0
        every { defaults.defaultAutoNormalizeEnabled } returns true
        every { defaults.defaultDrcEnabled } returns false
        every { defaults.defaultEqPreset } returns "off"
        every { defaults.defaultEqBandsJson } returns "[0,0,0,0,0]"

        val resolved = store.resolve("book-1", defaults)
        assertEquals(3.0f, resolved.playbackRate, 0.0001f)
        assertEquals(12, resolved.volumeBoostDb)
        assertEquals("vocal_clarity", resolved.eqPreset)
        assertEquals(true, resolved.autoNormalizeEnabled)

        // Clearing all fields removes the override entry
        store.update("book-1") { BookAudioOverride() }
        assertTrue(store.get("book-1").isEmpty())
        assertNull(store.get("book-1").playbackRate)
    }

    @Test
    fun `evicts oldest entries when exceeding 500 stored book overrides`() {
        val prefs = createInMemoryPrefs()
        val json = Json { ignoreUnknownKeys = true }
        val store = BookAudioOverrideStore({ prefs }, { json })

        for (i in 1..505) {
            store.update("book-$i") { it.copy(playbackRate = 1.25f) }
        }

        // Oldest 5 entries evicted
        assertTrue(store.get("book-1").isEmpty())
        assertTrue(store.get("book-5").isEmpty())
        // Entry 6 and newest 505 retained
        assertEquals(1.25f, store.get("book-6").playbackRate)
        assertEquals(1.25f, store.get("book-505").playbackRate)
    }

    @Test
    fun `explicit override matching current global default remains detectable for UI override badges`() {
        val prefs = createInMemoryPrefs()
        val json = Json { ignoreUnknownKeys = true }
        val store = BookAudioOverrideStore({ prefs }, { json })

        store.update("book-same-as-default") {
            it.copy(playbackRate = 1.0f, volumeBoostDb = 0, eqPreset = "off")
        }
        val stored = store.get("book-same-as-default")
        assertEquals(1.0f, stored.playbackRate)
        assertEquals(0, stored.volumeBoostDb)
        assertEquals("off", stored.eqPreset)

        val snap = NativePlayerStateSnapshot(
            playbackRate = 1.0f,
            defaultPlaybackRate = 1.0f,
            hasBookRateOverride = stored.playbackRate != null,
            hasBookBoostOverride = stored.volumeBoostDb != null,
            hasBookEqOverride = stored.eqPreset != null,
        )
        assertTrue(snap.hasBookRateOverride)
        assertTrue(snap.hasBookBoostOverride)
        assertTrue(snap.hasBookEqOverride)
    }
}

package com.audiobookserver.app.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PlaybackHistoryStoreTest {

    @Test
    fun appendEntry_prependsNewestAndCapsAtMaxEntries() {
        var list = emptyList<PlaybackPositionHistoryEntryDto>()
        for (i in 0 until 60) {
            val res = PlaybackHistoryStore.appendEntry(
                existing = list,
                bookId = "book-1",
                trackId = "track-1",
                positionSec = i * 20.0,
                chapterTitle = "Chapter $i",
                reason = "seek",
                createdAt = "2026-01-01T00:${String.format("%02d", i % 60)}:00Z",
                idProvider = { "id-$i" },
            )
            assertFalse(res.deduplicated)
            list = res.list
        }

        assertEquals(PlaybackHistoryStore.MAX_ENTRIES, list.size)
        assertEquals("id-59", list.first().id)
        assertEquals("id-10", list.last().id)
    }

    @Test
    fun appendEntry_deduplicatesWithinPositionAndTimeWindowOnSameTrack() {
        val first = PlaybackHistoryStore.appendEntry(
            existing = emptyList(),
            bookId = "book-1",
            trackId = "track-1",
            positionSec = 100.0,
            chapterTitle = "Ch 1",
            reason = "seek",
            createdAt = "2026-01-01T10:00:00Z",
            idProvider = { "id-1" },
        )
        assertFalse(first.deduplicated)

        val duplicate = PlaybackHistoryStore.appendEntry(
            existing = first.list,
            bookId = "book-1",
            trackId = "track-1",
            positionSec = 102.0,
            chapterTitle = "Ch 1",
            reason = "skip",
            createdAt = "2026-01-01T10:00:05Z",
            idProvider = { "id-2" },
        )
        assertTrue(duplicate.deduplicated)
        assertEquals(1, duplicate.list.size)
        assertEquals("id-1", duplicate.entry.id)

        // Different track should NOT deduplicate
        val differentTrack = PlaybackHistoryStore.appendEntry(
            existing = first.list,
            bookId = "book-1",
            trackId = "track-2",
            positionSec = 101.0,
            chapterTitle = "Ch 2",
            reason = "chapter",
            createdAt = "2026-01-01T10:00:05Z",
            idProvider = { "id-3" },
        )
        assertFalse(differentTrack.deduplicated)
        assertEquals(2, differentTrack.list.size)
        assertEquals("id-3", differentTrack.list.first().id)
        // Play/pause state flip within 3s/10s should NOT deduplicate
        val playEntry = PlaybackHistoryStore.appendEntry(
            existing = emptyList(),
            bookId = "book-1",
            trackId = "track-1",
            positionSec = 200.0,
            chapterTitle = "Ch 2",
            reason = "resume",
            createdAt = "2026-01-01T10:01:00Z",
            idProvider = { "id-play" },
        )
        assertFalse(playEntry.deduplicated)

        val pauseEntry = PlaybackHistoryStore.appendEntry(
            existing = playEntry.list,
            bookId = "book-1",
            trackId = "track-1",
            positionSec = 201.5,
            chapterTitle = "Ch 2",
            reason = "pause",
            createdAt = "2026-01-01T10:01:02Z",
            idProvider = { "id-pause" },
        )
        assertFalse(pauseEntry.deduplicated)
        assertEquals(2, pauseEntry.list.size)

        // Consecutive duplicate pause within 3s/10s DOES deduplicate
        val duplicatePause = PlaybackHistoryStore.appendEntry(
            existing = pauseEntry.list,
            bookId = "book-1",
            trackId = "track-1",
            positionSec = 201.5,
            chapterTitle = "Ch 2",
            reason = "pause",
            createdAt = "2026-01-01T10:01:04Z",
            idProvider = { "id-pause-2" },
        )
        assertTrue(duplicatePause.deduplicated)
        assertEquals(2, duplicatePause.list.size)
    }

    @Test
    fun mergeEntries_deduplicatesServerAndLocalAndSortsNewestFirst() {
        val server = listOf(
            PlaybackPositionHistoryEntryDto(
                id = "srv-1",
                bookId = "book-1",
                trackId = "track-1",
                positionSec = 120.2,
                chapterTitle = "Ch 1",
                reason = "seek",
                createdAt = "2026-01-01T10:00:02Z",
            ),
            PlaybackPositionHistoryEntryDto(
                id = "srv-2",
                bookId = "book-1",
                trackId = "track-1",
                positionSec = 60.0,
                chapterTitle = "Ch 1",
                reason = "chapter",
                createdAt = "2026-01-01T09:50:00Z",
            ),
        )
        val local = listOf(
            // Same bucket as srv-1 -> deduplicated
            PlaybackPositionHistoryEntryDto(
                id = "loc-1",
                bookId = "book-1",
                trackId = "track-1",
                positionSec = 120.0,
                chapterTitle = "Ch 1",
                reason = "seek",
                createdAt = "2026-01-01T10:00:03Z",
            ),
            // Same bucket & position but different reason (pause vs seek) -> kept
            PlaybackPositionHistoryEntryDto(
                id = "loc-pause",
                bookId = "book-1",
                trackId = "track-1",
                positionSec = 120.0,
                chapterTitle = "Ch 1",
                reason = "pause",
                createdAt = "2026-01-01T10:00:04Z",
            ),
            // Newer offline entry -> kept and sorted first
            PlaybackPositionHistoryEntryDto(
                id = "loc-2",
                bookId = "book-1",
                trackId = "track-1",
                positionSec = 240.0,
                chapterTitle = "Ch 2",
                reason = "history_jump",
                createdAt = "2026-01-01T10:05:00Z",
            ),
        )

        val merged = PlaybackHistoryStore.mergeEntries(server, local)
        assertEquals(4, merged.size)
        assertEquals("loc-2", merged[0].id)
        assertEquals("loc-pause", merged[1].id)
        assertEquals("srv-1", merged[2].id)
        assertEquals("srv-2", merged[3].id)
    }

    @Test
    fun reasonLabelAndRelativeTimeFormatting() {
        assertEquals("Seek", PlaybackHistoryStore.reasonLabel("seek"))
        assertEquals("Chapter", PlaybackHistoryStore.reasonLabel("chapter"))
        assertEquals("Skip", PlaybackHistoryStore.reasonLabel("skip"))
        assertEquals("Pause (App)", PlaybackHistoryStore.reasonLabel("pause"))
        assertEquals("Pause (Headset)", PlaybackHistoryStore.reasonLabel("pause_noisy"))
        assertEquals("Pause (Audio focus)", PlaybackHistoryStore.reasonLabel("pause_audio_focus"))
        assertEquals("Pause (Media button)", PlaybackHistoryStore.reasonLabel("pause_media_button"))
        assertEquals("Pause (Sleep timer)", PlaybackHistoryStore.reasonLabel("pause_sleep_timer"))
        assertEquals("Pause (Remote)", PlaybackHistoryStore.reasonLabel("pause_remote"))
        assertEquals("Pause (Keyboard)", PlaybackHistoryStore.reasonLabel("pause_keyboard"))
        assertEquals("Play (App)", PlaybackHistoryStore.reasonLabel("resume"))
        assertEquals("Play (Media button)", PlaybackHistoryStore.reasonLabel("resume_media_button"))
        assertEquals("Play (Audio focus)", PlaybackHistoryStore.reasonLabel("resume_audio_focus"))
        assertEquals("Play (Remote)", PlaybackHistoryStore.reasonLabel("resume_remote"))
        assertEquals("Play (Keyboard)", PlaybackHistoryStore.reasonLabel("resume_keyboard"))
        assertEquals("Sleep timer (Shake)", PlaybackHistoryStore.reasonLabel("sleep_timer_shake_reset"))
        assertEquals("Sleep timer (Warning)", PlaybackHistoryStore.reasonLabel("sleep_timer_warning"))
        assertEquals("Undo", PlaybackHistoryStore.reasonLabel("history_jump"))
        assertEquals("Seek", PlaybackHistoryStore.reasonLabel("unknown"))

        assertEquals("Chapter 13", PlaybackHistoryStore.formatChapterLabel("013"))
        assertEquals("Chapter 1", PlaybackHistoryStore.formatChapterLabel(" 001 "))
        assertEquals("Prologue", PlaybackHistoryStore.formatChapterLabel("Prologue"))
        assertEquals(null, PlaybackHistoryStore.formatChapterLabel("  "))

        val nowMs = PlaybackHistoryStore.parseIsoMillis("2026-01-05T12:00:00Z")!!
        assertEquals("30s ago", PlaybackHistoryStore.formatRelativeTime("2026-01-05T11:59:30Z", nowMs))
        assertEquals("5m ago", PlaybackHistoryStore.formatRelativeTime("2026-01-05T11:55:00Z", nowMs))
        assertEquals("3h ago", PlaybackHistoryStore.formatRelativeTime("2026-01-05T09:00:00Z", nowMs))
        assertEquals("2d ago", PlaybackHistoryStore.formatRelativeTime("2026-01-03T12:00:00Z", nowMs))
    }

    @Test
    fun appendDoesNotDeduplicateSpecificPauseAndResumeFlip() {
        val paused = PlaybackHistoryStore.appendEntry(
            existing = emptyList(),
            bookId = "book-1",
            trackId = "track-1",
            positionSec = 100.0,
            chapterTitle = "Ch 1",
            reason = "pause_noisy",
            createdAt = "2026-01-01T10:00:00Z",
            idProvider = { "id-1" },
        )
        val resumed = PlaybackHistoryStore.appendEntry(
            existing = paused.list,
            bookId = "book-1",
            trackId = "track-1",
            positionSec = 100.5,
            chapterTitle = "Ch 1",
            reason = "resume",
            createdAt = "2026-01-01T10:00:02Z",
            idProvider = { "id-2" },
        )
        assertEquals(false, resumed.deduplicated)
        assertEquals(2, resumed.list.size)
        assertEquals("resume", resumed.list[0].reason)
        assertEquals("pause_noisy", resumed.list[1].reason)
    }

    private class InMemorySharedPreferences : android.content.SharedPreferences {
        private val map = LinkedHashMap<String, Any?>()

        override fun getAll(): MutableMap<String, *> = LinkedHashMap(map)
        override fun getString(key: String?, defValue: String?): String? = (map[key] as? String) ?: defValue

        @Suppress("UNCHECKED_CAST")
        override fun getStringSet(key: String?, defValues: MutableSet<String>?): MutableSet<String>? = (map[key] as? MutableSet<String>) ?: defValues
        override fun getInt(key: String?, defValue: Int): Int = (map[key] as? Int) ?: defValue
        override fun getLong(key: String?, defValue: Long): Long = (map[key] as? Long) ?: defValue
        override fun getFloat(key: String?, defValue: Float): Float = (map[key] as? Float) ?: defValue
        override fun getBoolean(key: String?, defValue: Boolean): Boolean = (map[key] as? Boolean) ?: defValue
        override fun contains(key: String?): Boolean = map.containsKey(key)
        override fun registerOnSharedPreferenceChangeListener(listener: android.content.SharedPreferences.OnSharedPreferenceChangeListener?) = Unit
        override fun unregisterOnSharedPreferenceChangeListener(listener: android.content.SharedPreferences.OnSharedPreferenceChangeListener?) = Unit

        override fun edit(): android.content.SharedPreferences.Editor = object : android.content.SharedPreferences.Editor {
            private val pending = LinkedHashMap<String, Any?>()
            private val removals = HashSet<String>()
            private var clearAll = false

            override fun putString(key: String?, value: String?) = apply {
                if (key != null) {
                    removals.remove(key)
                    pending[key] = value
                }
            }
            override fun putStringSet(key: String?, values: MutableSet<String>?) = apply {
                if (key != null) {
                    removals.remove(key)
                    pending[key] = values
                }
            }
            override fun putInt(key: String?, value: Int) = apply {
                if (key != null) {
                    removals.remove(key)
                    pending[key] = value
                }
            }
            override fun putLong(key: String?, value: Long) = apply {
                if (key != null) {
                    removals.remove(key)
                    pending[key] = value
                }
            }
            override fun putFloat(key: String?, value: Float) = apply {
                if (key != null) {
                    removals.remove(key)
                    pending[key] = value
                }
            }
            override fun putBoolean(key: String?, value: Boolean) = apply {
                if (key != null) {
                    removals.remove(key)
                    pending[key] = value
                }
            }
            override fun remove(key: String?) = apply {
                if (key != null) {
                    pending.remove(key)
                    removals.add(key)
                }
            }
            override fun clear() = apply {
                clearAll = true
                pending.clear()
                removals.clear()
            }
            override fun commit(): Boolean {
                apply()
                return true
            }
            override fun apply() {
                if (clearAll) map.clear()
                for (k in removals) map.remove(k)
                for ((k, v) in pending) {
                    if (v == null) map.remove(k) else map[k] = v
                }
            }
        }
    }

    @Test
    fun `scopes playback history per server, supports legacy default fallback, and clears per server`() {
        val prefs = InMemorySharedPreferences()
        // Pre-seed legacy unscoped entry for default server
        prefs.edit().putString(
            "book:legacy-book",
            """[{"id":"leg-1","bookId":"legacy-book","trackId":"t1","positionSec":55.0,"reason":"seek","createdAt":"2026-01-01T10:00:00Z"}]""",
        ).apply()

        var activeServer = ServerConfigStore.DEFAULT_SERVER_ID
        val store = PlaybackHistoryStore(prefs = prefs, activeServerIdProvider = { activeServer })

        // Default server reads legacy entry
        assertEquals(1, store.read("legacy-book").size)
        assertEquals("leg-1", store.read("legacy-book").first().id)

        // Switching to server-b isolates history (does NOT see default's legacy entry)
        activeServer = "server-b"
        assertTrue(store.read("legacy-book").isEmpty())

        store.append("shared-book", "t-b", 120.0, "Ch B", "seek", "2026-01-02T10:00:00Z")
        assertEquals(1, store.read("shared-book").size)
        assertEquals(120.0, store.read("shared-book").first().positionSec, 0.01)

        // Default server writes its own entry for the same bookId
        activeServer = ServerConfigStore.DEFAULT_SERVER_ID
        assertTrue(store.read("shared-book").isEmpty())
        store.append("shared-book", "t-a", 45.0, "Ch A", "seek", "2026-01-02T11:00:00Z")
        assertEquals(45.0, store.read("shared-book").first().positionSec, 0.01)

        // Clearing server-b removes server-b's entries and preserves default server
        store.clearForServer("server-b")
        assertTrue(store.read("shared-book", serverId = "server-b").isEmpty())
        assertEquals(1, store.read("shared-book", serverId = ServerConfigStore.DEFAULT_SERVER_ID).size)
    }

    @Test
    fun `caps stored books with LRU eviction`() {
        val prefs = InMemorySharedPreferences()
        val store = PlaybackHistoryStore(prefs = prefs, activeServerIdProvider = { "srv-1" }, maxBooks = 3)

        store.append("book-1", "t1", 10.0, null, "seek", "2026-01-01T10:00:00Z")
        store.append("book-2", "t1", 20.0, null, "seek", "2026-01-01T10:01:00Z")
        store.append("book-3", "t1", 30.0, null, "seek", "2026-01-01T10:02:00Z")
        // Touch book-1 so book-2 becomes the LRU
        store.append("book-1", "t1", 50.0, null, "seek", "2026-01-01T10:03:00Z")
        // Writing book-4 should evict book-2
        store.append("book-4", "t1", 40.0, null, "seek", "2026-01-01T10:04:00Z")

        assertEquals(2, store.read("book-1").size)
        assertTrue("LRU book-2 should be evicted", store.read("book-2").isEmpty())
        assertEquals(1, store.read("book-3").size)
        assertEquals(1, store.read("book-4").size)
    }
}

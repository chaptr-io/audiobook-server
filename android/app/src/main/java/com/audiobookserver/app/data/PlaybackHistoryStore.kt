package com.audiobookserver.app.data

import android.content.Context
import android.content.SharedPreferences
import android.util.Log
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.time.Instant
import java.util.UUID
import kotlin.math.abs
import kotlin.math.roundToLong

data class AppendPlaybackHistoryResult(
    val entry: PlaybackPositionHistoryEntryDto,
    val deduplicated: Boolean,
    val list: List<PlaybackPositionHistoryEntryDto>,
)

/**
 * Local offline-first store for per-book playback position history, mirroring
 * web/src/lib/playback-history.ts (max 50 entries per book, 3s/10s deduplication).
 */
class PlaybackHistoryStore internal constructor(
    private val prefs: SharedPreferences,
    private val activeServerIdProvider: (() -> String)? = null,
    private val maxBooks: Int = MAX_BOOKS,
) {
    constructor(
        context: Context,
        activeServerIdProvider: (() -> String)? = null,
    ) : this(
        prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE),
        activeServerIdProvider = activeServerIdProvider,
    )

    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    @Synchronized
    fun read(bookId: String, serverId: String? = null): List<PlaybackPositionHistoryEntryDto> {
        val scopedKey = keyFor(bookId, serverId)
        val raw = (prefs.getString(scopedKey, null)
            ?: if (isDefaultServer(serverId)) prefs.getString(legacyKeyFor(bookId), null) else null)
            ?: return emptyList()
        return try {
            json.decodeFromString<List<PlaybackPositionHistoryEntryDto>>(raw)
                .take(MAX_ENTRIES)
        } catch (e: Exception) {
            Log.w("PlaybackHistoryStore", "Failed to read playback history for $bookId", e)
            emptyList()
        }
    }

    @Synchronized
    fun write(bookId: String, entries: List<PlaybackPositionHistoryEntryDto>, serverId: String? = null) {
        val trimmed = entries.take(MAX_ENTRIES)
        val scopedKey = keyFor(bookId, serverId)
        try {
            val order = readBookOrderLocked().toMutableList()
            order.remove(scopedKey)
            order.add(0, scopedKey)

            val editor = prefs.edit()
                .putString(scopedKey, json.encodeToString(trimmed))

            if (isDefaultServer(serverId)) {
                val legacyKey = legacyKeyFor(bookId)
                if (prefs.contains(legacyKey)) {
                    editor.remove(legacyKey)
                    order.remove(legacyKey)
                }
            }

            if (maxBooks > 0 && order.size > maxBooks) {
                val toEvict = order.subList(maxBooks, order.size).toList()
                for (evictedKey in toEvict) {
                    editor.remove(evictedKey)
                }
                order.subList(maxBooks, order.size).clear()
            }

            editor.putString(KEY_BOOK_ORDER, json.encodeToString(order))
            editor.apply()
        } catch (e: Exception) {
            Log.w("PlaybackHistoryStore", "Failed to write playback history for $bookId", e)
        }
    }

    @Synchronized
    fun append(
        bookId: String,
        trackId: String?,
        positionSec: Double,
        chapterTitle: String?,
        reason: String,
        createdAt: String = Instant.now().toString(),
        serverId: String? = null,
    ): AppendPlaybackHistoryResult {
        val existing = read(bookId, serverId)
        val result = appendEntry(
            existing = existing,
            bookId = bookId,
            trackId = trackId,
            positionSec = positionSec,
            chapterTitle = chapterTitle,
            reason = reason,
            createdAt = createdAt,
        )
        if (!result.deduplicated) {
            write(bookId, result.list, serverId)
        }
        return result
    }

    @Synchronized
    fun clear(bookId: String, serverId: String? = null) {
        val scopedKey = keyFor(bookId, serverId)
        val order = readBookOrderLocked().toMutableList()
        order.remove(scopedKey)
        val editor = prefs.edit().remove(scopedKey)
        if (isDefaultServer(serverId)) {
            val legacyKey = legacyKeyFor(bookId)
            editor.remove(legacyKey)
            order.remove(legacyKey)
        }
        editor.putString(KEY_BOOK_ORDER, json.encodeToString(order))
        editor.apply()
    }

    @Synchronized
    fun clearForServer(serverId: String) {
        val safeId = ServerRegistryHelper.sanitizeServerId(serverId)
        val prefix = "$SCOPED_KEY_PREFIX$safeId:"
        val clearLegacy = safeId == ServerRegistryHelper.sanitizeServerId(ServerConfigStore.DEFAULT_SERVER_ID)
        val keysToRemove = prefs.all.keys.filter { key ->
            key.startsWith(prefix) || (clearLegacy && key.startsWith(LEGACY_KEY_PREFIX))
        }
        if (keysToRemove.isEmpty()) return
        val removeSet = keysToRemove.toSet()
        val order = readBookOrderLocked().filterNot { it in removeSet }
        val editor = prefs.edit()
        for (key in keysToRemove) {
            editor.remove(key)
        }
        editor.putString(KEY_BOOK_ORDER, json.encodeToString(order))
        editor.apply()
    }

    private fun readBookOrderLocked(): List<String> {
        val raw = prefs.getString(KEY_BOOK_ORDER, null)
        if (raw != null) {
            val decoded = runCatching { json.decodeFromString<List<String>>(raw) }.getOrNull()
            if (decoded != null) return decoded
        }
        return prefs.all.keys.filter { it.startsWith(SCOPED_KEY_PREFIX) || it.startsWith(LEGACY_KEY_PREFIX) }
    }

    private fun resolvedServerId(serverId: String?): String {
        val raw = serverId ?: activeServerIdProvider?.invoke() ?: ServerConfigStore.DEFAULT_SERVER_ID
        return ServerRegistryHelper.sanitizeServerId(raw)
    }

    private fun isDefaultServer(serverId: String?): Boolean =
        resolvedServerId(serverId) == ServerRegistryHelper.sanitizeServerId(ServerConfigStore.DEFAULT_SERVER_ID)

    private fun keyFor(bookId: String, serverId: String? = null): String =
        "$SCOPED_KEY_PREFIX${resolvedServerId(serverId)}:$bookId"

    private fun legacyKeyFor(bookId: String): String = "$LEGACY_KEY_PREFIX$bookId"

    companion object {
        private const val PREFS_NAME = "audiobook_playback_history_v1"
        private const val LEGACY_KEY_PREFIX = "book:"
        private const val SCOPED_KEY_PREFIX = "srv:"
        private const val KEY_BOOK_ORDER = "__book_order__"
        const val MAX_ENTRIES = 50
        const val MAX_BOOKS = 200
        const val DEDUP_POSITION_DELTA_SEC = 3.0
        const val DEDUP_TIME_WINDOW_MS = 10_000L

        fun appendEntry(
            existing: List<PlaybackPositionHistoryEntryDto>,
            bookId: String,
            trackId: String?,
            positionSec: Double,
            chapterTitle: String?,
            reason: String,
            createdAt: String = Instant.now().toString(),
            idProvider: () -> String = { UUID.randomUUID().toString() },
        ): AppendPlaybackHistoryResult {
            val normalizedPos = positionSec.coerceAtLeast(0.0)
            val normalizedTrack = trackId?.takeIf { it.isNotBlank() }
            val normalizedChapter = chapterTitle?.trim()?.takeIf { it.isNotEmpty() }
            val latest = existing.firstOrNull()
            if (latest != null) {
                val posDelta = abs(latest.positionSec - normalizedPos)
                val latestMs = parseIsoMillis(latest.createdAt)
                val createdMs = parseIsoMillis(createdAt)
                val timeDelta = if (latestMs != null && createdMs != null) {
                    abs(createdMs - latestMs)
                } else {
                    Long.MAX_VALUE
                }
                val sameTrack = (latest.trackId?.takeIf { it.isNotBlank() }) == normalizedTrack
                val isPlayPauseFlip =
                    (isPauseReason(latest.reason) && isResumeReason(reason)) ||
                        (isResumeReason(latest.reason) && isPauseReason(reason)) ||
                        (reason == "sleep_timer_shake_reset" && latest.reason != "sleep_timer_shake_reset") ||
                        (reason == "sleep_timer_warning" && latest.reason != "sleep_timer_warning")
                if (!isPlayPauseFlip && sameTrack && posDelta < DEDUP_POSITION_DELTA_SEC && timeDelta < DEDUP_TIME_WINDOW_MS) {
                    return AppendPlaybackHistoryResult(
                        entry = latest,
                        deduplicated = true,
                        list = existing,
                    )
                }
            }

            val entry = PlaybackPositionHistoryEntryDto(
                id = idProvider(),
                bookId = bookId,
                trackId = normalizedTrack,
                positionSec = normalizedPos,
                chapterTitle = normalizedChapter,
                reason = reason,
                createdAt = createdAt,
            )
            val next = (listOf(entry) + existing).take(MAX_ENTRIES)
            return AppendPlaybackHistoryResult(
                entry = entry,
                deduplicated = false,
                list = next,
            )
        }

        fun mergeEntries(
            serverItems: List<PlaybackPositionHistoryEntryDto>,
            localItems: List<PlaybackPositionHistoryEntryDto>,
        ): List<PlaybackPositionHistoryEntryDto> {
            val byKey = LinkedHashMap<String, PlaybackPositionHistoryEntryDto>()
            for (item in serverItems + localItems) {
                val ms = parseIsoMillis(item.createdAt) ?: 0L
                val bucket = ms / 5000L
                val key = "${item.trackId.orEmpty()}:${item.reason}:${item.positionSec.roundToLong()}:$bucket"
                if (!byKey.containsKey(key)) {
                    byKey[key] = item
                }
            }
            return byKey.values
                .sortedByDescending { parseIsoMillis(it.createdAt) ?: 0L }
                .take(MAX_ENTRIES)
        }

        fun isPauseReason(reason: String): Boolean =
            reason == "pause" || reason.startsWith("pause_")

        fun isResumeReason(reason: String): Boolean =
            reason == "resume" || reason.startsWith("resume_")

        fun reasonLabel(reason: String): String = when (reason) {
            "seek" -> "Seek"
            "chapter" -> "Chapter"
            "skip" -> "Skip"
            "pause" -> "Pause (App)"
            "pause_noisy" -> "Pause (Headset)"
            "pause_audio_focus" -> "Pause (Audio focus)"
            "pause_media_button" -> "Pause (Media button)"
            "pause_sleep_timer" -> "Pause (Sleep timer)"
            "pause_remote" -> "Pause (Remote)"
            "pause_keyboard" -> "Pause (Keyboard)"
            "resume" -> "Play (App)"
            "resume_media_button" -> "Play (Media button)"
            "resume_audio_focus" -> "Play (Audio focus)"
            "resume_remote" -> "Play (Remote)"
            "resume_keyboard" -> "Play (Keyboard)"
            "sleep_timer_shake_reset" -> "Sleep timer (Shake)"
            "sleep_timer_warning" -> "Sleep timer (Warning)"
            "history_jump" -> "Undo"
            "remote_sync" -> "Remote sync"
            else -> "Seek"
        }

        fun formatChapterLabel(title: String?): String? {
            val trimmed = title?.trim()?.takeIf { it.isNotEmpty() } ?: return null
            return if (trimmed.all { it.isDigit() }) {
                "Chapter ${trimmed.toIntOrNull() ?: trimmed}"
            } else {
                trimmed
            }
        }

        fun formatRelativeTime(iso: String, nowMs: Long = System.currentTimeMillis()): String {
            val ms = parseIsoMillis(iso) ?: return ""
            val diffSec = ((nowMs - ms) / 1000.0).roundToLong().coerceAtLeast(0L)
            if (diffSec < 60L) return "${diffSec}s ago"
            val diffMin = (diffSec / 60.0).roundToLong()
            if (diffMin < 60L) return "${diffMin}m ago"
            val diffHr = (diffMin / 60.0).roundToLong()
            if (diffHr < 24L) return "${diffHr}h ago"
            val diffDays = (diffHr / 24.0).roundToLong()
            return "${diffDays}d ago"
        }

        fun parseIsoMillis(iso: String): Long? {
            if (iso.isBlank()) return null
            return try {
                Instant.parse(iso).toEpochMilli()
            } catch (_: Exception) {
                null
            }
        }
    }
}

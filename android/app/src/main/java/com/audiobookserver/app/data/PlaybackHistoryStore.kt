package com.audiobookserver.app.data

import android.util.Log

import android.content.Context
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
class PlaybackHistoryStore(context: Context) {
    private val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    @Synchronized
    fun read(bookId: String): List<PlaybackPositionHistoryEntryDto> {
        val raw = prefs.getString(keyFor(bookId), null) ?: return emptyList()
        return try {
            json.decodeFromString<List<PlaybackPositionHistoryEntryDto>>(raw)
                .take(MAX_ENTRIES)
        } catch (e: Exception) {
            Log.w("PlaybackHistoryStore", "Failed to read playback history for $bookId", e)
            emptyList()
        }
    }

    @Synchronized
    fun write(bookId: String, entries: List<PlaybackPositionHistoryEntryDto>) {
        val trimmed = entries.take(MAX_ENTRIES)
        try {
            prefs.edit()
                .putString(keyFor(bookId), json.encodeToString(trimmed))
                .apply()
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
    ): AppendPlaybackHistoryResult {
        val existing = read(bookId)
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
            write(bookId, result.list)
        }
        return result
    }

    @Synchronized
    fun clear(bookId: String) {
        prefs.edit().remove(keyFor(bookId)).apply()
    }

    private fun keyFor(bookId: String): String = "$KEY_PREFIX$bookId"

    companion object {
        private const val PREFS_NAME = "audiobook_playback_history_v1"
        private const val KEY_PREFIX = "book:"
        const val MAX_ENTRIES = 50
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
                    (latest.reason == "pause" && reason == "resume") ||
                        (latest.reason == "resume" && reason == "pause")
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

        fun reasonLabel(reason: String): String = when (reason) {
            "seek" -> "Seek"
            "chapter" -> "Chapter"
            "skip" -> "Skip"
            "pause" -> "Pause"
            "resume" -> "Play"
            "history_jump" -> "Undo"
            else -> "Seek"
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

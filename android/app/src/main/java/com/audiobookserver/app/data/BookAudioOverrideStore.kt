package com.audiobookserver.app.data

import android.content.SharedPreferences
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

@Serializable
data class BookAudioOverride(
    val playbackRate: Float? = null,
    val volumeBoostDb: Int? = null,
    val autoNormalizeEnabled: Boolean? = null,
    val drcEnabled: Boolean? = null,
    val eqPreset: String? = null,
    val eqBandsJson: String? = null,
) {
    fun isEmpty(): Boolean =
        playbackRate == null &&
            volumeBoostDb == null &&
            autoNormalizeEnabled == null &&
            drcEnabled == null &&
            eqPreset == null &&
            eqBandsJson == null
}

data class ResolvedBookAudioSettings(
    val playbackRate: Float,
    val volumeBoostDb: Int,
    val autoNormalizeEnabled: Boolean,
    val drcEnabled: Boolean,
    val eqPreset: String,
    val eqBandsJson: String,
)

class BookAudioOverrideStore(
    private val prefsProvider: () -> SharedPreferences,
    private val jsonProvider: () -> Json,
) {
    private val prefs: SharedPreferences
        get() = prefsProvider()

    private val json: Json
        get() = jsonProvider()

    private fun readAll(): MutableMap<String, BookAudioOverride> {
        val raw = prefs.getString(KEY_BOOK_AUDIO_OVERRIDES, null) ?: return linkedMapOf()
        return runCatching {
            json.decodeFromString<Map<String, BookAudioOverride>>(raw).toMutableMap()
        }.getOrElse { linkedMapOf() }
    }

    private fun writeAll(map: MutableMap<String, BookAudioOverride>) {
        while (map.size > MAX_STORED_BOOK_AUDIO_OVERRIDES) {
            val firstKey = map.keys.firstOrNull() ?: break
            map.remove(firstKey)
        }
        prefs.edit().putString(KEY_BOOK_AUDIO_OVERRIDES, json.encodeToString(map)).apply()
    }

    private val lock = Any()

    fun get(bookId: String): BookAudioOverride = synchronized(lock) {
        if (bookId.isBlank()) return BookAudioOverride()
        return readAll()[bookId] ?: BookAudioOverride()
    }

    fun update(
        bookId: String,
        transform: (BookAudioOverride) -> BookAudioOverride,
    ): BookAudioOverride = synchronized(lock) {
        if (bookId.isBlank()) return BookAudioOverride()
        val map = readAll()
        val current = map[bookId] ?: BookAudioOverride()
        val next = transform(current)
        if (next.isEmpty()) {
            map.remove(bookId)
        } else {
            map[bookId] = next
        }
        writeAll(map)
        return next
    }

    fun resolve(
        bookId: String,
        defaults: PlayerPreferencesStore,
    ): ResolvedBookAudioSettings {
        val override = get(bookId)
        return ResolvedBookAudioSettings(
            playbackRate = (override.playbackRate ?: defaults.defaultPlaybackRate).coerceIn(0.5f, 3.0f),
            volumeBoostDb = (override.volumeBoostDb ?: defaults.defaultVolumeBoostDb).coerceIn(0, 12),
            autoNormalizeEnabled = override.autoNormalizeEnabled ?: defaults.defaultAutoNormalizeEnabled,
            drcEnabled = override.drcEnabled ?: defaults.defaultDrcEnabled,
            eqPreset = override.eqPreset ?: defaults.defaultEqPreset,
            eqBandsJson = override.eqBandsJson ?: defaults.defaultEqBandsJson,
        )
    }

    companion object {
        private const val KEY_BOOK_AUDIO_OVERRIDES = "book_audio_overrides_v1"
        private const val MAX_STORED_BOOK_AUDIO_OVERRIDES = 500
    }
}

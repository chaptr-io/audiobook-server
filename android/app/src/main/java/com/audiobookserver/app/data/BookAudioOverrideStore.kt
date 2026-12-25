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
    private val activeServerIdProvider: () -> String = { ServerConfigStore.DEFAULT_SERVER_ID },
) {
    private val prefs: SharedPreferences
        get() = prefsProvider()

    private val json: Json
        get() = jsonProvider()

    private val lock = Any()
    private var cachedKey: String? = null
    private var cachedRaw: String? = null
    private var cachedMap: MutableMap<String, BookAudioOverride>? = null

    private fun keyForServer(serverId: String): String {
        val safeId = ServerRegistryHelper.sanitizeServerId(serverId)
        return "srv_${safeId}_$KEY_BOOK_AUDIO_OVERRIDES"
    }

    private fun currentServerId(): String =
        ServerRegistryHelper.sanitizeServerId(activeServerIdProvider())

    private fun readAllForServer(serverId: String): MutableMap<String, BookAudioOverride> {
        val scopedKey = keyForServer(serverId)
        val raw = prefs.getString(scopedKey, null)
            ?: if (serverId == ServerConfigStore.DEFAULT_SERVER_ID) {
                prefs.getString(KEY_BOOK_AUDIO_OVERRIDES, null)
            } else {
                null
            }
        if (scopedKey == cachedKey && raw == cachedRaw && cachedMap != null) {
            return cachedMap!!
        }
        val decoded = if (raw == null) {
            linkedMapOf()
        } else {
            runCatching {
                json.decodeFromString<Map<String, BookAudioOverride>>(raw).toMutableMap()
            }.getOrElse { linkedMapOf() }
        }
        cachedKey = scopedKey
        cachedRaw = raw
        cachedMap = decoded
        return decoded
    }

    private fun writeAllForServer(serverId: String, map: MutableMap<String, BookAudioOverride>) {
        while (map.size > MAX_STORED_BOOK_AUDIO_OVERRIDES) {
            val firstKey = map.keys.firstOrNull() ?: break
            map.remove(firstKey)
        }
        val scopedKey = keyForServer(serverId)
        val encoded = json.encodeToString(map)
        cachedKey = scopedKey
        cachedRaw = encoded
        cachedMap = map
        prefs.edit().putString(scopedKey, encoded).apply()
    }

    fun get(bookId: String): BookAudioOverride = synchronized(lock) {
        if (bookId.isBlank()) return BookAudioOverride()
        return readAllForServer(currentServerId())[bookId] ?: BookAudioOverride()
    }

    fun update(
        bookId: String,
        transform: (BookAudioOverride) -> BookAudioOverride,
    ): BookAudioOverride = synchronized(lock) {
        if (bookId.isBlank()) return BookAudioOverride()
        val serverId = currentServerId()
        val map = readAllForServer(serverId)
        val current = map[bookId] ?: BookAudioOverride()
        val rawNext = transform(current)
        val next = rawNext.copy(
            playbackRate = rawNext.playbackRate?.takeIf { it.isFinite() },
        )
        if (next.isEmpty()) {
            map.remove(bookId)
        } else {
            map[bookId] = next
        }
        writeAllForServer(serverId, map)
        return next
    }

    fun clearForServer(serverId: String) = synchronized(lock) {
        val safeId = ServerRegistryHelper.sanitizeServerId(serverId)
        val scopedKey = keyForServer(safeId)
        if (cachedKey == scopedKey) {
            cachedKey = null
            cachedRaw = null
            cachedMap = null
        }
        prefs.edit().apply {
            remove(scopedKey)
            if (safeId == ServerConfigStore.DEFAULT_SERVER_ID) {
                remove(KEY_BOOK_AUDIO_OVERRIDES)
            }
        }.apply()
    }

    fun resolve(
        bookId: String,
        defaults: PlayerPreferencesStore,
    ): ResolvedBookAudioSettings {
        val override = get(bookId)
        val rawRate = override.playbackRate ?: defaults.defaultPlaybackRate
        val safeRate = if (rawRate.isFinite()) rawRate.coerceIn(0.5f, 3.0f) else 1.0f
        return ResolvedBookAudioSettings(
            playbackRate = safeRate,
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

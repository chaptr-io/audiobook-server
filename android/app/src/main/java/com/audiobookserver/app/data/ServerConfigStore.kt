package com.audiobookserver.app.data

import com.audiobookserver.app.media.ShakeIntensity

import com.audiobookserver.app.media.parseEqBands

import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.net.URI
import java.util.UUID

@Serializable
data class SavedServer(
    val id: String,
    val url: String,
    val label: String = "",
    val addedAt: Long = System.currentTimeMillis(),
    val lastUsedAt: Long = System.currentTimeMillis(),
)

object ServerRegistryHelper {
    fun sanitizeServerId(id: String): String =
        id.trim().replace(Regex("[^a-zA-Z0-9._-]"), "_").ifBlank { ServerConfigStore.DEFAULT_SERVER_ID }

    fun canonicalUrlKey(rawUrl: String): String {
        val normalized = ServerConfigStore.normalizeUrl(rawUrl)
        if (normalized.isEmpty()) return ""
        val parsed = runCatching { URI(normalized) }.getOrNull() ?: return normalized.lowercase()
        val scheme = parsed.scheme?.lowercase() ?: return normalized.lowercase()
        val host = parsed.host?.lowercase() ?: return normalized.lowercase()
        val port = parsed.port
        val defaultPort = (scheme == "http" && port == 80) || (scheme == "https" && port == 443)
        val portPart = if (port > 0 && !defaultPort) ":$port" else ""
        val path = parsed.rawPath?.trimEnd('/').orEmpty()
        return "$scheme://$host$portPart$path"
    }

    fun addOrUpdate(
        servers: List<SavedServer>,
        rawUrl: String,
        label: String = "",
        nowMs: Long = System.currentTimeMillis(),
        allowDuplicateUrl: Boolean = false,
        idGenerator: () -> String = { "srv_${UUID.randomUUID().toString().replace("-", "").take(12)}" },
    ): Pair<List<SavedServer>, SavedServer> {
        val normalized = ServerConfigStore.normalizeUrl(rawUrl)
        val targetKey = canonicalUrlKey(normalized)
        val trimmedLabel = label.trim()
        val existingIdx = if (allowDuplicateUrl) {
            -1
        } else {
            servers.indexOfFirst { canonicalUrlKey(it.url) == targetKey }
        }
        if (existingIdx >= 0) {
            val existing = servers[existingIdx]
            val updated = existing.copy(
                url = normalized,
                label = if (trimmedLabel.isNotEmpty()) trimmedLabel else existing.label,
                lastUsedAt = nowMs,
            )
            val next = servers.toMutableList()
            next[existingIdx] = updated
            return next to updated
        }
        val existingIds = servers.mapTo(HashSet()) { it.id }
        var newId = sanitizeServerId(idGenerator())
        while (existingIds.contains(newId)) {
            newId = sanitizeServerId("srv_${UUID.randomUUID().toString().replace("-", "").take(12)}")
        }
        val created = SavedServer(
            id = newId,
            url = normalized,
            label = trimmedLabel,
            addedAt = nowMs,
            lastUsedAt = nowMs,
        )
        return (servers + created) to created
    }

    fun rename(
        servers: List<SavedServer>,
        serverId: String,
        label: String,
    ): List<SavedServer> {
        val trimmed = label.trim()
        return servers.map { server ->
            if (server.id == serverId) server.copy(label = trimmed) else server
        }
    }

    fun remove(
        servers: List<SavedServer>,
        activeServerId: String?,
        removeServerId: String,
    ): Pair<List<SavedServer>, String?> {
        val remaining = servers.filterNot { it.id == removeServerId }
        if (remaining.isEmpty()) return emptyList<SavedServer>() to null
        val nextActive = if (activeServerId == removeServerId) {
            remaining.maxByOrNull { it.lastUsedAt }?.id
        } else {
            activeServerId?.takeIf { id -> remaining.any { it.id == id } }
                ?: remaining.maxByOrNull { it.lastUsedAt }?.id
        }
        return remaining to nextActive
    }

    fun displayTitle(server: SavedServer): String {
        val custom = server.label.trim()
        if (custom.isNotEmpty()) return custom
        val parsed = runCatching { URI(server.url) }.getOrNull()
        val host = parsed?.host?.takeIf { it.isNotBlank() }
        if (host != null) {
            val port = parsed.port
            val scheme = parsed.scheme?.lowercase()
            val defaultPort = (scheme == "http" && port == 80) || (scheme == "https" && port == 443)
            return if (port > 0 && !defaultPort) "$host:$port" else host
        }
        return server.url
    }

    fun findAbandonedEmptyProfileIds(
        servers: List<SavedServer>,
        keepServerId: String?,
        isEmptyProfile: (SavedServer) -> Boolean,
    ): List<String> {
        val toRemove = ArrayList<String>()
        val grouped = servers.groupBy { canonicalUrlKey(it.url) }
        for ((_, group) in grouped) {
            if (group.size <= 1) continue
            var remaining = group.size
            for (server in group) {
                if (remaining <= 1) break
                if (server.id != keepServerId && isEmptyProfile(server)) {
                    toRemove.add(server.id)
                    remaining--
                }
            }
        }
        return toRemove
    }
}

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

class ServerConfigStore(context: Context) {
    private val appContext = context.applicationContext
        ?.takeIf { it === context || it is android.app.Application }
        ?: context
    private val prefs: SharedPreferences by lazy {
        appContext.getSharedPreferences("audiobook_server_config", Context.MODE_PRIVATE)
    }
    private val json by lazy { Json { ignoreUnknownKeys = true; encodeDefaults = true } }
    private val registryLock = Any()
    @Volatile
    private var loaded = false
    private var cachedServers: List<SavedServer> = emptyList()
    private var cachedActiveServerId: String? = null

    private fun ensureLoaded() {
        if (loaded) return
        synchronized(registryLock) {
            if (loaded) return
            val raw = prefs.getString(KEY_SAVED_SERVERS, null)
            cachedServers = if (raw.isNullOrBlank()) {
                emptyList()
            } else {
                runCatching { json.decodeFromString<List<SavedServer>>(raw) }.getOrElse { emptyList() }
            }
            val storedId = prefs.getString(KEY_ACTIVE_SERVER_ID, null)?.takeIf { it.isNotBlank() }
            cachedActiveServerId = if (storedId != null && cachedServers.any { it.id == storedId }) {
                storedId
            } else {
                cachedServers.firstOrNull()?.id
            }
            loaded = true
        }
    }

    private fun lastPlayedKeyFor(serverId: String): String =
        "$KEY_LAST_PLAYED_PREFIX${ServerRegistryHelper.sanitizeServerId(serverId)}"

    private fun miniPlayerOpenKeyFor(serverId: String): String =
        "$KEY_MINI_PLAYER_OPEN_PREFIX${ServerRegistryHelper.sanitizeServerId(serverId)}"

    private fun readSavedServersLocked(): List<SavedServer> {
        ensureLoaded()
        return cachedServers
    }

    private fun readActiveServerIdLocked(servers: List<SavedServer>): String? {
        ensureLoaded()
        val storedId = cachedActiveServerId?.takeIf { it.isNotBlank() }
        if (storedId != null && servers.any { it.id == storedId }) {
            return storedId
        }
        return servers.firstOrNull()?.id
    }

    private fun readRewindSec(): Int = prefs.getInt(KEY_REWIND_SEC, 15).coerceIn(1, 300)

    private fun readLastPlayed(serverId: String? = activeServerId): LastPlayedSnapshot? {
        ensureLoaded()
        val resolvedId = serverId ?: DEFAULT_SERVER_ID
        val raw = prefs.getString(lastPlayedKeyFor(resolvedId), null) ?: return null
        return runCatching { json.decodeFromString<LastPlayedSnapshot>(raw) }.getOrNull()
    }

    private val rewindSecFlowLazy = lazy { MutableStateFlow(readRewindSec()) }
    val rewindSecFlow: StateFlow<Int>
        get() = rewindSecFlowLazy.value.asStateFlow()

    private val savedServersFlowLazy = lazy { MutableStateFlow(savedServers) }
    val savedServersFlow: StateFlow<List<SavedServer>>
        get() = savedServersFlowLazy.value.asStateFlow()

    private val activeServerIdFlowLazy = lazy { MutableStateFlow(activeServerId) }
    val activeServerIdFlow: StateFlow<String?>
        get() = activeServerIdFlowLazy.value.asStateFlow()

    private val lastPlayedFlowLazy = lazy { MutableStateFlow(readLastPlayed()) }
    val lastPlayedFlow: StateFlow<LastPlayedSnapshot?>
        get() = lastPlayedFlowLazy.value.asStateFlow()

    private fun publishRegistryFlows(servers: List<SavedServer>, activeId: String?) {
        if (savedServersFlowLazy.isInitialized()) {
            savedServersFlowLazy.value.value = servers
        }
        if (activeServerIdFlowLazy.isInitialized()) {
            activeServerIdFlowLazy.value.value = activeId
        }
        if (lastPlayedFlowLazy.isInitialized()) {
            lastPlayedFlowLazy.value.value = if (activeId != null) readLastPlayed(activeId) else null
        }
    }

    val savedServers: List<SavedServer>
        get() = synchronized(registryLock) { readSavedServersLocked() }

    val activeServerId: String?
        get() = synchronized(registryLock) {
            val servers = readSavedServersLocked()
            readActiveServerIdLocked(servers)
        }

    val activeServer: SavedServer?
        get() = synchronized(registryLock) {
            val servers = readSavedServersLocked()
            val id = readActiveServerIdLocked(servers) ?: return@synchronized null
            servers.firstOrNull { it.id == id }
        }

    var serverUrl: String?
        get() = activeServer?.url
        set(value) {
            if (value.isNullOrBlank()) {
                synchronized(registryLock) {
                    ensureLoaded()
                    val servers = readSavedServersLocked()
                    cachedActiveServerId = null
                    prefs.edit()
                        .remove(KEY_ACTIVE_SERVER_ID)
                        .apply()
                    publishRegistryFlows(servers, null)
                }
            } else {
                addOrUpdateServer(value, activate = true)
            }
        }

    fun addOrUpdateServer(
        rawUrl: String,
        label: String = "",
        activate: Boolean = true,
        allowDuplicateUrl: Boolean = false,
    ): SavedServer {
        synchronized(registryLock) {
            val currentServers = readSavedServersLocked()
            val (nextServers, saved) = ServerRegistryHelper.addOrUpdate(
                servers = currentServers,
                rawUrl = rawUrl,
                label = label,
                allowDuplicateUrl = allowDuplicateUrl,
            )
            val nextActiveId = if (activate) saved.id else readActiveServerIdLocked(nextServers)
            cachedServers = nextServers
            cachedActiveServerId = nextActiveId
            prefs.edit().apply {
                putString(KEY_SAVED_SERVERS, json.encodeToString(nextServers))
                if (nextActiveId != null) {
                    putString(KEY_ACTIVE_SERVER_ID, nextActiveId)
                } else {
                    remove(KEY_ACTIVE_SERVER_ID)
                }
            }.apply()
            publishRegistryFlows(nextServers, nextActiveId)
            return saved
        }
    }

    fun renameServer(serverId: String, label: String): Boolean {
        synchronized(registryLock) {
            val currentServers = readSavedServersLocked()
            if (currentServers.none { it.id == serverId }) return false
            val nextServers = ServerRegistryHelper.rename(currentServers, serverId, label)
            val activeId = readActiveServerIdLocked(nextServers)
            cachedServers = nextServers
            prefs.edit()
                .putString(KEY_SAVED_SERVERS, json.encodeToString(nextServers))
                .apply()
            publishRegistryFlows(nextServers, activeId)
            return true
        }
    }

    fun setActiveServer(serverId: String): SavedServer? {
        synchronized(registryLock) {
            val currentServers = readSavedServersLocked()
            val idx = currentServers.indexOfFirst { it.id == serverId }
            if (idx < 0) return null
            val now = System.currentTimeMillis()
            val updated = currentServers[idx].copy(lastUsedAt = now)
            val nextServers = currentServers.toMutableList().apply { set(idx, updated) }
            cachedServers = nextServers
            cachedActiveServerId = updated.id
            prefs.edit()
                .putString(KEY_SAVED_SERVERS, json.encodeToString(nextServers))
                .putString(KEY_ACTIVE_SERVER_ID, updated.id)
                .apply()
            publishRegistryFlows(nextServers, updated.id)
            return updated
        }
    }

    fun removeServer(serverId: String): SavedServer? {
        synchronized(registryLock) {
            val currentServers = readSavedServersLocked()
            val currentActive = readActiveServerIdLocked(currentServers)
            val (nextServers, nextActiveId) = ServerRegistryHelper.remove(
                servers = currentServers,
                activeServerId = currentActive,
                removeServerId = serverId,
            )
            val nextActive = nextServers.firstOrNull { it.id == nextActiveId }
            cachedServers = nextServers
            cachedActiveServerId = nextActive?.id
            prefs.edit().apply {
                putString(KEY_SAVED_SERVERS, json.encodeToString(nextServers))
                remove(lastPlayedKeyFor(serverId))
                remove(miniPlayerOpenKeyFor(serverId))
                if (nextActive != null) {
                    putString(KEY_ACTIVE_SERVER_ID, nextActive.id)
                } else {
                    remove(KEY_ACTIVE_SERVER_ID)
                }
            }.apply()
            publishRegistryFlows(nextServers, nextActive?.id)
            return nextActive
        }
    }

    var rewindSec: Int
        get() = readRewindSec()
        set(value) {
            val clamped = value.coerceIn(1, 300)
            prefs.edit().putInt(KEY_REWIND_SEC, clamped).apply()
            if (rewindSecFlowLazy.isInitialized()) {
                rewindSecFlowLazy.value.value = clamped
            }
        }

    var forwardSec: Int
        get() = prefs.getInt(KEY_FORWARD_SEC, 15).coerceIn(1, 300)
        set(value) = prefs.edit().putInt(KEY_FORWARD_SEC, value.coerceIn(1, 300)).apply()

    var smartRewindEnabled: Boolean
        get() = prefs.getBoolean("smart_rewind_enabled", false)
        set(value) = prefs.edit().putBoolean("smart_rewind_enabled", value).apply()

    var smartRewindMaxSec: Int
        get() = prefs.getInt("smart_rewind_max_sec", 30).coerceIn(5, 120)
        set(value) = prefs.edit().putInt("smart_rewind_max_sec", value.coerceIn(5, 120)).apply()

    var useChapterTrack: Boolean
        get() = prefs.getBoolean(KEY_USE_CHAPTER_TRACK, true)
        set(value) = prefs.edit().putBoolean(KEY_USE_CHAPTER_TRACK, value).apply()

    var showChapterSkipButtons: Boolean
        get() = prefs.getBoolean("show_chapter_skip_buttons", false)
        set(value) = prefs.edit().putBoolean("show_chapter_skip_buttons", value).apply()

    var sleepTimerKind: String
        get() = when (prefs.getString(KEY_SLEEP_TIMER_KIND, "off")) {
            "minutes", "end_of_chapter" -> prefs.getString(KEY_SLEEP_TIMER_KIND, "off")!!
            else -> "off"
        }
        set(value) {
            val normalized = if (value == "minutes" || value == "end_of_chapter") value else "off"
            prefs.edit().putString(KEY_SLEEP_TIMER_KIND, normalized).apply()
        }

    var sleepTimerMinutes: Int?
        get() {
            val stored = prefs.getInt(KEY_SLEEP_TIMER_MINUTES, -1)
            return if (stored in 1..720) stored else null
        }
        set(value) {
            if (value == null || value <= 0) {
                prefs.edit().remove(KEY_SLEEP_TIMER_MINUTES).apply()
            } else {
                prefs.edit().putInt(KEY_SLEEP_TIMER_MINUTES, value.coerceIn(1, 720)).apply()
            }
        }

    var sleepTimerDurationSec: Int?
        get() {
            val stored = prefs.getInt(KEY_SLEEP_TIMER_DURATION_SEC, -1)
            return if (stored in 1..(720 * 60)) stored else null
        }
        set(value) {
            if (value == null || value <= 0) {
                prefs.edit().remove(KEY_SLEEP_TIMER_DURATION_SEC).apply()
            } else {
                prefs.edit().putInt(KEY_SLEEP_TIMER_DURATION_SEC, value.coerceIn(1, 720 * 60)).apply()
            }
        }

    var shakeToResetSleepTimer: Boolean
        get() = prefs.getBoolean(KEY_SHAKE_TO_RESET_SLEEP_TIMER, false)
        set(value) = prefs.edit().putBoolean(KEY_SHAKE_TO_RESET_SLEEP_TIMER, value).apply()

    var shakeToResetIntensity: Int
        get() = runCatching {
            prefs.getInt(KEY_SHAKE_TO_RESET_INTENSITY, ShakeIntensity.DEFAULT_VALUE)
        }.getOrElse {
            prefs.getString(KEY_SHAKE_TO_RESET_INTENSITY, null)?.toIntOrNull()
                ?: ShakeIntensity.DEFAULT_VALUE
        }.coerceIn(0, 100)
        set(value) {
            prefs.edit().putInt(KEY_SHAKE_TO_RESET_INTENSITY, value.coerceIn(0, 100)).apply()
        }

    var shakeToResetWindowSec: Int
        get() {
            val stored = prefs.getInt(KEY_SHAKE_TO_RESET_WINDOW_SEC, 0)
            return if (stored <= 0) 0 else stored.coerceIn(5, 3600)
        }
        set(value) {
            val normalized = if (value <= 0) 0 else value.coerceIn(5, 3600)
            prefs.edit().putInt(KEY_SHAKE_TO_RESET_WINDOW_SEC, normalized).apply()
        }

    var sleepTimerResetToneEnabled: Boolean
        get() = prefs.getBoolean(KEY_SLEEP_TIMER_RESET_TONE_ENABLED, true)
        set(value) = prefs.edit().putBoolean(KEY_SLEEP_TIMER_RESET_TONE_ENABLED, value).apply()

    var sleepTimerResetTonePreset: String
        get() = normalizeTonePreset(prefs.getString(KEY_SLEEP_TIMER_RESET_TONE_PRESET, "soft_chime"))
        set(value) = prefs.edit().putString(KEY_SLEEP_TIMER_RESET_TONE_PRESET, normalizeTonePreset(value)).apply()

    var sleepTimerResetToneLoudness: Int?
        get() {
            val stored = prefs.getInt(KEY_SLEEP_TIMER_RESET_TONE_LOUDNESS, -1)
            return if (stored in 0..100) stored else null
        }
        set(value) {
            if (value == null) {
                prefs.edit().remove(KEY_SLEEP_TIMER_RESET_TONE_LOUDNESS).apply()
            } else {
                prefs.edit().putInt(KEY_SLEEP_TIMER_RESET_TONE_LOUDNESS, value.coerceIn(0, 100)).apply()
            }
        }

    var sleepTimerWarningToneEnabled: Boolean
        get() = prefs.getBoolean(KEY_SLEEP_TIMER_WARNING_TONE_ENABLED, false)
        set(value) = prefs.edit().putBoolean(KEY_SLEEP_TIMER_WARNING_TONE_ENABLED, value).apply()

    var sleepTimerWarningLeadSec: Int
        get() = prefs.getInt(KEY_SLEEP_TIMER_WARNING_LEAD_SEC, 30).coerceIn(5, 3600)
        set(value) = prefs.edit().putInt(KEY_SLEEP_TIMER_WARNING_LEAD_SEC, value.coerceIn(5, 3600)).apply()

    var sleepTimerWarningTonePreset: String
        get() = normalizeTonePreset(prefs.getString(KEY_SLEEP_TIMER_WARNING_TONE_PRESET, "soft_chime"))
        set(value) = prefs.edit().putString(KEY_SLEEP_TIMER_WARNING_TONE_PRESET, normalizeTonePreset(value)).apply()

    var sleepTimerWarningToneLoudness: Int?
        get() {
            val stored = prefs.getInt(KEY_SLEEP_TIMER_WARNING_TONE_LOUDNESS, -1)
            return if (stored in 0..100) stored else null
        }
        set(value) {
            if (value == null) {
                prefs.edit().remove(KEY_SLEEP_TIMER_WARNING_TONE_LOUDNESS).apply()
            } else {
                prefs.edit().putInt(KEY_SLEEP_TIMER_WARNING_TONE_LOUDNESS, value.coerceIn(0, 100)).apply()
            }
        }

    var headsetRewindToneEnabled: Boolean
        get() = prefs.getBoolean(KEY_HEADSET_REWIND_TONE_ENABLED, false)
        set(value) = prefs.edit().putBoolean(KEY_HEADSET_REWIND_TONE_ENABLED, value).apply()

    var headsetRewindTonePreset: String
        get() = normalizeSingleTonePreset(prefs.getString(KEY_HEADSET_REWIND_TONE_PRESET, "soft_ping"))
        set(value) = prefs.edit().putString(KEY_HEADSET_REWIND_TONE_PRESET, normalizeSingleTonePreset(value)).apply()

    var headsetRewindToneLoudness: Int?
        get() {
            val stored = prefs.getInt(KEY_HEADSET_REWIND_TONE_LOUDNESS, -1)
            return if (stored in 0..100) stored else null
        }
        set(value) {
            if (value == null) {
                prefs.edit().remove(KEY_HEADSET_REWIND_TONE_LOUDNESS).apply()
            } else {
                prefs.edit().putInt(KEY_HEADSET_REWIND_TONE_LOUDNESS, value.coerceIn(0, 100)).apply()
            }
        }

    private fun normalizeTonePreset(raw: String?): String = when (raw) {
        "warm_bell",
        "gentle_pulse",
        "crystal_harp",
        "wood_marimba",
        "music_box",
        "deep_gong",
        "soft_triple",
        -> raw
        else -> "soft_chime"
    }

    private fun normalizeSingleTonePreset(raw: String?): String = when (raw) {
        "warm_bell",
        "wood_tap",
        "crisp_blip",
        "gentle_pulse",
        "crystal_tick",
        "music_box",
        "deep_bowl",
        -> raw
        else -> "soft_ping"
    }

    var playbackRate: Float
        get() = prefs.getFloat(KEY_PLAYBACK_RATE, 1.0f).coerceIn(0.5f, 3.0f)
        set(value) = prefs.edit().putFloat(KEY_PLAYBACK_RATE, value.coerceIn(0.5f, 3.0f)).apply()

    var defaultPlaybackRate: Float
        get() = prefs.getFloat(KEY_DEFAULT_PLAYBACK_RATE, 1.0f).coerceIn(0.5f, 3.0f)
        set(value) = prefs.edit().putFloat(KEY_DEFAULT_PLAYBACK_RATE, value.coerceIn(0.5f, 3.0f)).apply()

    var volumeBoostDb: Int
        get() = prefs.getInt(KEY_VOLUME_BOOST_DB, 0).coerceIn(0, 12)
        set(value) = prefs.edit().putInt(KEY_VOLUME_BOOST_DB, value.coerceIn(0, 12)).apply()

    var defaultVolumeBoostDb: Int
        get() = prefs.getInt(KEY_DEFAULT_VOLUME_BOOST_DB, 0).coerceIn(0, 12)
        set(value) = prefs.edit().putInt(KEY_DEFAULT_VOLUME_BOOST_DB, value.coerceIn(0, 12)).apply()

    var autoNormalizeEnabled: Boolean
        get() = prefs.getBoolean(KEY_AUTO_NORMALIZE_ENABLED, true)
        set(value) = prefs.edit().putBoolean(KEY_AUTO_NORMALIZE_ENABLED, value).apply()

    var defaultAutoNormalizeEnabled: Boolean
        get() = prefs.getBoolean(KEY_DEFAULT_AUTO_NORMALIZE_ENABLED, autoNormalizeEnabled)
        set(value) = prefs.edit().putBoolean(KEY_DEFAULT_AUTO_NORMALIZE_ENABLED, value).apply()

    var drcEnabled: Boolean
        get() = prefs.getBoolean(KEY_DRC_ENABLED, false)
        set(value) = prefs.edit().putBoolean(KEY_DRC_ENABLED, value).apply()

    var defaultDrcEnabled: Boolean
        get() = prefs.getBoolean(KEY_DEFAULT_DRC_ENABLED, drcEnabled)
        set(value) = prefs.edit().putBoolean(KEY_DEFAULT_DRC_ENABLED, value).apply()

    private fun readAllBookAudioOverrides(): MutableMap<String, BookAudioOverride> {
        val raw = prefs.getString(KEY_BOOK_AUDIO_OVERRIDES, null) ?: return linkedMapOf()
        return runCatching {
            json.decodeFromString<Map<String, BookAudioOverride>>(raw).toMutableMap()
        }.getOrElse { linkedMapOf() }
    }

    private fun writeAllBookAudioOverrides(map: MutableMap<String, BookAudioOverride>) {
        while (map.size > MAX_STORED_BOOK_AUDIO_OVERRIDES) {
            val firstKey = map.keys.firstOrNull() ?: break
            map.remove(firstKey)
        }
        prefs.edit().putString(KEY_BOOK_AUDIO_OVERRIDES, json.encodeToString(map)).apply()
    }

    fun getBookAudioOverride(bookId: String): BookAudioOverride {
        if (bookId.isBlank()) return BookAudioOverride()
        return readAllBookAudioOverrides()[bookId] ?: BookAudioOverride()
    }

    fun updateBookAudioOverride(
        bookId: String,
        transform: (BookAudioOverride) -> BookAudioOverride,
    ): BookAudioOverride {
        if (bookId.isBlank()) return BookAudioOverride()
        val map = readAllBookAudioOverrides()
        val current = map[bookId] ?: BookAudioOverride()
        val next = transform(current)
        if (next.isEmpty()) {
            map.remove(bookId)
        } else {
            map[bookId] = next
        }
        writeAllBookAudioOverrides(map)
        return next
    }

    fun resolveBookAudioSettings(bookId: String): ResolvedBookAudioSettings {
        val override = getBookAudioOverride(bookId)
        return ResolvedBookAudioSettings(
            playbackRate = (override.playbackRate ?: defaultPlaybackRate).coerceIn(0.5f, 3.0f),
            volumeBoostDb = (override.volumeBoostDb ?: defaultVolumeBoostDb).coerceIn(0, 12),
            autoNormalizeEnabled = override.autoNormalizeEnabled ?: defaultAutoNormalizeEnabled,
            drcEnabled = override.drcEnabled ?: defaultDrcEnabled,
            eqPreset = override.eqPreset ?: defaultEqPreset,
            eqBandsJson = override.eqBandsJson ?: defaultEqBandsJson,
        )
    }

    var eqPreset: String
        get() = prefs.getString(KEY_EQ_PRESET, "off") ?: "off"
        set(value) = prefs.edit().putString(KEY_EQ_PRESET, value).apply()

    var defaultEqPreset: String
        get() = prefs.getString(KEY_DEFAULT_EQ_PRESET, "off") ?: "off"
        set(value) = prefs.edit().putString(KEY_DEFAULT_EQ_PRESET, value).apply()

    private val visualThemeIdFlowLazy = lazy {
        MutableStateFlow(prefs.getString(KEY_VISUAL_THEME_ID, DEFAULT_VISUAL_THEME_ID) ?: DEFAULT_VISUAL_THEME_ID)
    }
    val visualThemeIdFlow: StateFlow<String>
        get() = visualThemeIdFlowLazy.value.asStateFlow()

    var visualThemeId: String
        get() = prefs.getString(KEY_VISUAL_THEME_ID, DEFAULT_VISUAL_THEME_ID) ?: DEFAULT_VISUAL_THEME_ID
        set(value) {
            val normalized = value.trim().ifEmpty { DEFAULT_VISUAL_THEME_ID }
            prefs.edit().putString(KEY_VISUAL_THEME_ID, normalized).apply()
            if (visualThemeIdFlowLazy.isInitialized()) {
                visualThemeIdFlowLazy.value.value = normalized
            }
        }

    private val customVisualThemeJsonFlowLazy = lazy {
        MutableStateFlow(prefs.getString(KEY_CUSTOM_VISUAL_THEME_JSON, null))
    }
    val customVisualThemeJsonFlow: StateFlow<String?>
        get() = customVisualThemeJsonFlowLazy.value.asStateFlow()

    var customVisualThemeJson: String?
        get() = prefs.getString(KEY_CUSTOM_VISUAL_THEME_JSON, null)
        set(value) {
            val normalized = value?.trim()?.takeIf { it.isNotEmpty() }
            if (normalized == null) {
                prefs.edit().remove(KEY_CUSTOM_VISUAL_THEME_JSON).apply()
            } else {
                prefs.edit().putString(KEY_CUSTOM_VISUAL_THEME_JSON, normalized).apply()
            }
            if (customVisualThemeJsonFlowLazy.isInitialized()) {
                customVisualThemeJsonFlowLazy.value.value = normalized
            }
        }

    var eqBandsJson: String
        get() = prefs.getString(KEY_EQ_BANDS_JSON, "[0,0,0,0,0]") ?: "[0,0,0,0,0]"
        set(value) = prefs.edit().putString(KEY_EQ_BANDS_JSON, value).apply()

    var defaultEqBandsJson: String
        get() = prefs.getString(KEY_DEFAULT_EQ_BANDS_JSON, "[0,0,0,0,0]") ?: "[0,0,0,0,0]"
        set(value) = prefs.edit().putString(KEY_DEFAULT_EQ_BANDS_JSON, value).apply()

    var lastPlayed: LastPlayedSnapshot?
        get() = readLastPlayed()
        set(value) {
            ensureLoaded()
            val resolvedId = activeServerId ?: DEFAULT_SERVER_ID
            val key = lastPlayedKeyFor(resolvedId)
            if (value == null) {
                prefs.edit().remove(key).apply()
            } else {
                prefs.edit().putString(key, json.encodeToString(value)).apply()
            }
            if (lastPlayedFlowLazy.isInitialized()) {
                lastPlayedFlowLazy.value.value = value
            }
        }

    var miniPlayerOpen: Boolean
        get() {
            ensureLoaded()
            val resolvedId = activeServerId ?: DEFAULT_SERVER_ID
            return prefs.getBoolean(miniPlayerOpenKeyFor(resolvedId), false)
        }
        set(value) {
            ensureLoaded()
            val resolvedId = activeServerId ?: DEFAULT_SERVER_ID
            prefs.edit().putBoolean(miniPlayerOpenKeyFor(resolvedId), value).apply()
        }

    fun writeSyncedPlayerPreferences(prefsDto: PlayerPreferencesDto) {
        rewindSec = prefsDto.rewindSec.coerceIn(1, 300)
        forwardSec = prefsDto.forwardSec.coerceIn(1, 300)
        smartRewindEnabled = prefsDto.smartRewindEnabled
        smartRewindMaxSec = prefsDto.smartRewindMaxSec.coerceIn(5, 120)
        useChapterTrack = prefsDto.useChapterTrack
        showChapterSkipButtons = prefsDto.showChapterSkipButtons
        shakeToResetSleepTimer = prefsDto.shakeToResetSleepTimer
        shakeToResetIntensity = prefsDto.shakeToResetIntensity.coerceIn(0, 100)
        shakeToResetWindowSec = prefsDto.shakeToResetWindowSec
        sleepTimerResetToneEnabled = prefsDto.sleepTimerResetToneEnabled
        sleepTimerResetTonePreset = prefsDto.sleepTimerResetTonePreset
        sleepTimerResetToneLoudness = prefsDto.sleepTimerResetToneLoudness
        sleepTimerWarningToneEnabled = prefsDto.sleepTimerWarningToneEnabled
        sleepTimerWarningLeadSec = prefsDto.sleepTimerWarningLeadSec
        sleepTimerWarningTonePreset = prefsDto.sleepTimerWarningTonePreset
        sleepTimerWarningToneLoudness = prefsDto.sleepTimerWarningToneLoudness
        headsetRewindToneEnabled = prefsDto.headsetRewindToneEnabled
        headsetRewindTonePreset = prefsDto.headsetRewindTonePreset
        headsetRewindToneLoudness = prefsDto.headsetRewindToneLoudness
        defaultAutoNormalizeEnabled = prefsDto.autoNormalizeEnabled
        defaultDrcEnabled = prefsDto.drcEnabled
        defaultEqPreset = prefsDto.eqPreset
        if (prefsDto.eqBands.size == 5) {
            defaultEqBandsJson = prefsDto.eqBands.joinToString(prefix = "[", postfix = "]") { it.toString() }
        }
        defaultPlaybackRate = prefsDto.defaultPlaybackRate
        defaultVolumeBoostDb = prefsDto.defaultVolumeBoostDb
    }

    fun readPlayerPreferencesDto(): PlayerPreferencesDto = PlayerPreferencesDto(
        useChapterTrack = useChapterTrack,
        showChapterSkipButtons = showChapterSkipButtons,
        rewindSec = rewindSec,
        forwardSec = forwardSec,
        smartRewindEnabled = smartRewindEnabled,
        smartRewindMaxSec = smartRewindMaxSec,
        autoNormalizeEnabled = defaultAutoNormalizeEnabled,
        drcEnabled = defaultDrcEnabled,
        sleepTimerKind = sleepTimerKind,
        sleepTimerMinutes = sleepTimerMinutes,
        shakeToResetSleepTimer = shakeToResetSleepTimer,
        shakeToResetIntensity = shakeToResetIntensity,
        shakeToResetWindowSec = shakeToResetWindowSec,
        sleepTimerResetToneEnabled = sleepTimerResetToneEnabled,
        sleepTimerResetTonePreset = sleepTimerResetTonePreset,
        sleepTimerResetToneLoudness = sleepTimerResetToneLoudness,
        sleepTimerWarningToneEnabled = sleepTimerWarningToneEnabled,
        sleepTimerWarningLeadSec = sleepTimerWarningLeadSec,
        sleepTimerWarningTonePreset = sleepTimerWarningTonePreset,
        sleepTimerWarningToneLoudness = sleepTimerWarningToneLoudness,
        headsetRewindToneEnabled = headsetRewindToneEnabled,
        headsetRewindTonePreset = headsetRewindTonePreset,
        headsetRewindToneLoudness = headsetRewindToneLoudness,
        eqPreset = defaultEqPreset,
        eqBands = parseEqBands(defaultEqBandsJson),
        defaultPlaybackRate = defaultPlaybackRate,
        defaultVolumeBoostDb = defaultVolumeBoostDb,
    )

    companion object {
        const val DEFAULT_SERVER_ID = "default"
        private const val KEY_SAVED_SERVERS = "saved_servers"
        private const val KEY_ACTIVE_SERVER_ID = "active_server_id"
        private const val KEY_REWIND_SEC = "rewind_sec"
        private const val KEY_FORWARD_SEC = "forward_sec"
        private const val KEY_USE_CHAPTER_TRACK = "use_chapter_track"
        private const val KEY_SLEEP_TIMER_KIND = "sleep_timer_kind"
        private const val KEY_SLEEP_TIMER_MINUTES = "sleep_timer_minutes"
        private const val KEY_SLEEP_TIMER_DURATION_SEC = "sleep_timer_duration_sec"
        private const val KEY_SHAKE_TO_RESET_SLEEP_TIMER = "shake_to_reset_sleep_timer"
        private const val KEY_SHAKE_TO_RESET_INTENSITY = "shake_to_reset_intensity"
        private const val KEY_SHAKE_TO_RESET_WINDOW_SEC = "shake_to_reset_window_sec"
        private const val KEY_SLEEP_TIMER_RESET_TONE_ENABLED = "sleep_timer_reset_tone_enabled"
        private const val KEY_SLEEP_TIMER_RESET_TONE_PRESET = "sleep_timer_reset_tone_preset"
        private const val KEY_SLEEP_TIMER_RESET_TONE_LOUDNESS = "sleep_timer_reset_tone_loudness"
        private const val KEY_SLEEP_TIMER_WARNING_TONE_ENABLED = "sleep_timer_warning_tone_enabled"
        private const val KEY_SLEEP_TIMER_WARNING_LEAD_SEC = "sleep_timer_warning_lead_sec"
        private const val KEY_SLEEP_TIMER_WARNING_TONE_PRESET = "sleep_timer_warning_tone_preset"
        private const val KEY_SLEEP_TIMER_WARNING_TONE_LOUDNESS = "sleep_timer_warning_tone_loudness"
        private const val KEY_HEADSET_REWIND_TONE_ENABLED = "headset_rewind_tone_enabled"
        private const val KEY_HEADSET_REWIND_TONE_PRESET = "headset_rewind_tone_preset"
        private const val KEY_HEADSET_REWIND_TONE_LOUDNESS = "headset_rewind_tone_loudness"
        private const val KEY_PLAYBACK_RATE = "playback_rate"
        private const val KEY_DEFAULT_PLAYBACK_RATE = "default_playback_rate"
        private const val KEY_VOLUME_BOOST_DB = "volume_boost_db"
        private const val KEY_DEFAULT_VOLUME_BOOST_DB = "default_volume_boost_db"
        private const val KEY_AUTO_NORMALIZE_ENABLED = "auto_normalize_enabled"
        private const val KEY_DEFAULT_AUTO_NORMALIZE_ENABLED = "default_auto_normalize_enabled"
        private const val KEY_DRC_ENABLED = "drc_enabled"
        private const val KEY_DEFAULT_DRC_ENABLED = "default_drc_enabled"
        private const val KEY_BOOK_AUDIO_OVERRIDES = "book_audio_overrides_v1"
        private const val MAX_STORED_BOOK_AUDIO_OVERRIDES = 500
        private const val KEY_EQ_PRESET = "eq_preset"
        private const val KEY_EQ_BANDS_JSON = "eq_bands_json"
        private const val KEY_DEFAULT_EQ_PRESET = "default_eq_preset"
        private const val KEY_DEFAULT_EQ_BANDS_JSON = "default_eq_bands_json"
        private const val KEY_VISUAL_THEME_ID = "visual_theme_id"
        private const val KEY_CUSTOM_VISUAL_THEME_JSON = "custom_visual_theme_json"
        const val DEFAULT_VISUAL_THEME_ID = "oled-black"
        private const val KEY_LAST_PLAYED_PREFIX = "last_played_"
        private const val KEY_MINI_PLAYER_OPEN_PREFIX = "mini_player_open_"

        fun normalizeUrl(raw: String): String {
            val trimmed = raw.trim().trimEnd('/')
            if (trimmed.isEmpty()) return ""
            return if (trimmed.startsWith("http://", ignoreCase = true) ||
                trimmed.startsWith("https://", ignoreCase = true)
            ) {
                trimmed
            } else {
                "https://$trimmed"
            }
        }
    }
}

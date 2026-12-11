package com.audiobookserver.app.data

import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

class ServerConfigStore(context: Context) {
    private val appContext = context.applicationContext
        ?.takeIf { it === context || it is android.app.Application }
        ?: context
    private val prefs: SharedPreferences by lazy {
        appContext.getSharedPreferences("audiobook_server_config", Context.MODE_PRIVATE)
    }
    private val json by lazy { Json { ignoreUnknownKeys = true; encodeDefaults = true } }
    private val playerPrefs = PlayerPreferencesStore { prefs }
    private val bookAudioOverrides = BookAudioOverrideStore({ prefs }, { json })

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

    private fun readLastPlayed(serverId: String? = activeServerId): LastPlayedSnapshot? {
        ensureLoaded()
        val resolvedId = serverId ?: DEFAULT_SERVER_ID
        val raw = prefs.getString(lastPlayedKeyFor(resolvedId), null) ?: return null
        return runCatching { json.decodeFromString<LastPlayedSnapshot>(raw) }.getOrNull()
    }

    val rewindSecFlow: StateFlow<Int>
        get() = playerPrefs.rewindSecFlow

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

    // Delegated player / sleep / tone / audio-default preferences
    var rewindSec: Int by playerPrefs::rewindSec
    var forwardSec: Int by playerPrefs::forwardSec
    var longRewindSec: Int by playerPrefs::longRewindSec
    var longForwardSec: Int by playerPrefs::longForwardSec
    var smartRewindEnabled: Boolean by playerPrefs::smartRewindEnabled
    var smartRewindMaxSec: Int by playerPrefs::smartRewindMaxSec
    var useChapterTrack: Boolean by playerPrefs::useChapterTrack
    var showChapterSkipButtons: Boolean by playerPrefs::showChapterSkipButtons
    var sleepTimerKind: String by playerPrefs::sleepTimerKind
    var sleepTimerMinutes: Int? by playerPrefs::sleepTimerMinutes
    var sleepTimerDurationSec: Int? by playerPrefs::sleepTimerDurationSec
    var shakeToResetSleepTimer: Boolean by playerPrefs::shakeToResetSleepTimer
    var shakeToResetIntensity: Int by playerPrefs::shakeToResetIntensity
    var shakeToResetWindowSec: Int by playerPrefs::shakeToResetWindowSec
    var sleepTimerResetToneEnabled: Boolean by playerPrefs::sleepTimerResetToneEnabled
    var sleepTimerResetTonePreset: String by playerPrefs::sleepTimerResetTonePreset
    var sleepTimerResetToneLoudness: Int? by playerPrefs::sleepTimerResetToneLoudness
    var sleepTimerResetToneDuckPercent: Int by playerPrefs::sleepTimerResetToneDuckPercent
    var sleepTimerWarningToneEnabled: Boolean by playerPrefs::sleepTimerWarningToneEnabled
    var sleepTimerWarningLeadSec: Int by playerPrefs::sleepTimerWarningLeadSec
    var sleepTimerWarningTonePreset: String by playerPrefs::sleepTimerWarningTonePreset
    var sleepTimerWarningToneLoudness: Int? by playerPrefs::sleepTimerWarningToneLoudness
    var sleepTimerWarningToneDuckPercent: Int by playerPrefs::sleepTimerWarningToneDuckPercent
    var sleepTimerFadeOutEnabled: Boolean by playerPrefs::sleepTimerFadeOutEnabled
    var sleepTimerFadeOutSec: Int by playerPrefs::sleepTimerFadeOutSec
    var headsetRewindToneEnabled: Boolean by playerPrefs::headsetRewindToneEnabled
    var headsetRewindTonePreset: String by playerPrefs::headsetRewindTonePreset
    var headsetRewindToneLoudness: Int? by playerPrefs::headsetRewindToneLoudness
    var headsetRewindToneDuckPercent: Int by playerPrefs::headsetRewindToneDuckPercent
    var playbackRate: Float by playerPrefs::playbackRate
    var defaultPlaybackRate: Float by playerPrefs::defaultPlaybackRate
    var volumeBoostDb: Int by playerPrefs::volumeBoostDb
    var defaultVolumeBoostDb: Int by playerPrefs::defaultVolumeBoostDb
    var autoNormalizeEnabled: Boolean by playerPrefs::autoNormalizeEnabled
    var defaultAutoNormalizeEnabled: Boolean by playerPrefs::defaultAutoNormalizeEnabled
    var drcEnabled: Boolean by playerPrefs::drcEnabled
    var defaultDrcEnabled: Boolean by playerPrefs::defaultDrcEnabled
    var eqPreset: String by playerPrefs::eqPreset
    var defaultEqPreset: String by playerPrefs::defaultEqPreset
    var eqBandsJson: String by playerPrefs::eqBandsJson
    var defaultEqBandsJson: String by playerPrefs::defaultEqBandsJson

    // Delegated per-book audio overrides
    fun getBookAudioOverride(bookId: String): BookAudioOverride =
        bookAudioOverrides.get(bookId)

    fun updateBookAudioOverride(
        bookId: String,
        transform: (BookAudioOverride) -> BookAudioOverride,
    ): BookAudioOverride = bookAudioOverrides.update(bookId, transform)

    fun resolveBookAudioSettings(bookId: String): ResolvedBookAudioSettings =
        bookAudioOverrides.resolve(bookId, playerPrefs)

    fun writeSyncedPlayerPreferences(prefsDto: PlayerPreferencesDto) =
        playerPrefs.writeSyncedPlayerPreferences(prefsDto)

    fun readPlayerPreferencesDto(): PlayerPreferencesDto =
        playerPrefs.readPlayerPreferencesDto()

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

    var appIconId: String
        get() = prefs.getString(KEY_APP_ICON_ID, DEFAULT_APP_ICON_ID) ?: DEFAULT_APP_ICON_ID
        set(value) {
            val normalized = value.trim().lowercase().ifEmpty { DEFAULT_APP_ICON_ID }
            prefs.edit().putString(KEY_APP_ICON_ID, normalized).apply()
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

    private val visualThemeStyleJsonFlowLazy = lazy {
        MutableStateFlow(prefs.getString(KEY_VISUAL_THEME_STYLE_JSON, null))
    }
    val visualThemeStyleJsonFlow: StateFlow<String?>
        get() = visualThemeStyleJsonFlowLazy.value.asStateFlow()

    var visualThemeStyleJson: String?
        get() = prefs.getString(KEY_VISUAL_THEME_STYLE_JSON, null)
        set(value) {
            val normalized = value?.trim()?.takeIf { it.isNotEmpty() }
            if (normalized == null) {
                prefs.edit().remove(KEY_VISUAL_THEME_STYLE_JSON).apply()
            } else {
                prefs.edit().putString(KEY_VISUAL_THEME_STYLE_JSON, normalized).apply()
            }
            if (visualThemeStyleJsonFlowLazy.isInitialized()) {
                visualThemeStyleJsonFlowLazy.value.value = normalized
            }
        }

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

    companion object {
        const val DEFAULT_SERVER_ID = "default"
        const val DEFAULT_VISUAL_THEME_ID = "oled-black"
        const val DEFAULT_APP_ICON_ID = "default"
        private const val KEY_SAVED_SERVERS = "saved_servers"
        private const val KEY_ACTIVE_SERVER_ID = "active_server_id"
        private const val KEY_VISUAL_THEME_ID = "visual_theme_id"
        private const val KEY_APP_ICON_ID = "app_icon_id"
        private const val KEY_CUSTOM_VISUAL_THEME_JSON = "custom_visual_theme_json"
        private const val KEY_VISUAL_THEME_STYLE_JSON = "visual_theme_style_json"
        private const val KEY_LAST_PLAYED_PREFIX = "last_played_"
        private const val KEY_MINI_PLAYER_OPEN_PREFIX = "mini_player_open_"

        fun normalizeUrl(raw: String): String = com.audiobookserver.app.data.normalizeUrl(raw)
    }
}

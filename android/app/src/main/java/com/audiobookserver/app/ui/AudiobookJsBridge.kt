package com.audiobookserver.app.ui

import com.audiobookserver.app.media.ShakeIntensity
import kotlinx.serialization.json.JsonPrimitive

import android.os.Build
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.media3.session.MediaController
import androidx.media3.session.SessionCommand
import com.audiobookserver.app.BuildConfig
import com.audiobookserver.app.data.ApiClient
import com.audiobookserver.app.data.AuthTokenStore
import com.audiobookserver.app.data.BookDownloadManager
import com.audiobookserver.app.data.DownloadStore
import com.audiobookserver.app.data.DownloadsSnapshotDto
import com.audiobookserver.app.data.NativePlayerStateSnapshot
import com.audiobookserver.app.data.OfflineSyncStore
import com.audiobookserver.app.data.ServerConfigStore
import com.audiobookserver.app.data.TokenRefreshResult
import com.audiobookserver.app.media.AudiobookMediaService
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

@Serializable
private data class AuthPayload(
    val accessToken: String,
    val refreshToken: String,
    val sessionId: String? = null,
    val username: String? = null,
    val role: String? = null,
)

@Serializable
data class NativeServerAccountDto(
    val id: String,
    val username: String,
    val role: String? = null,
    val isActive: Boolean,
)

@Serializable
private data class PreferencesPayload(
    val useChapterTrack: Boolean? = null,
    val showChapterSkipButtons: Boolean? = null,
    val rewindSec: Int? = null,
    val forwardSec: Int? = null,
    val smartRewindEnabled: Boolean? = null,
    val smartRewindMaxSec: Int? = null,
    val shakeToResetSleepTimer: Boolean? = null,
    val shakeToResetIntensity: Int? = null,
    val shakeToResetWindowSec: Int? = null,
    val sleepTimerResetToneEnabled: Boolean? = null,
    val sleepTimerResetTonePreset: String? = null,
    val sleepTimerResetToneLoudness: Int? = null,
    val sleepTimerResetToneDuckPercent: Int? = null,
    val sleepTimerWarningToneEnabled: Boolean? = null,
    val sleepTimerWarningLeadSec: Int? = null,
    val sleepTimerWarningTonePreset: String? = null,
    val sleepTimerWarningToneLoudness: Int? = null,
    val sleepTimerWarningToneDuckPercent: Int? = null,
    val headsetRewindToneEnabled: Boolean? = null,
    val headsetRewindTonePreset: String? = null,
    val headsetRewindToneLoudness: Int? = null,
    val headsetRewindToneDuckPercent: Int? = null,
    val eqPreset: String? = null,
    val eqBands: List<Float>? = null,
    val autoNormalizeEnabled: Boolean? = null,
    val drcEnabled: Boolean? = null,
    val defaultPlaybackRate: Float? = null,
    val defaultVolumeBoostDb: Int? = null,
)

@Serializable
data class PendingExpandPlayerRequest(
    val bookId: String? = null,
)

@Serializable
data class ReloadDiagnosticDto(
    val cause: String,
    val detail: String? = null,
    val source: String = "android",
    val timestampMs: Long = System.currentTimeMillis(),
)

class AudiobookJsBridge(
    private val scope: CoroutineScope,
    private val webViewProvider: () -> WebView?,
    private val controllerProvider: () -> MediaController?,
    private val authTokenStoreProvider: () -> AuthTokenStore,
    private val apiClientProvider: () -> ApiClient,
    private val downloadManagerProvider: () -> BookDownloadManager,
    private val downloadStoreProvider: () -> DownloadStore,
    private val offlineSyncStoreProvider: () -> OfflineSyncStore,
    private val onOpenServerSettings: () -> Unit,
    private val onRequestStateSync: () -> Unit,
    private val onConsumePendingExpandPlayer: () -> PendingExpandPlayerRequest?,
    private val activeServerIdProvider: () -> String = { ServerConfigStore.DEFAULT_SERVER_ID },
    private val currentServerAccountsProvider: () -> List<NativeServerAccountDto> = { emptyList() },
    private val onSwitchServerProfile: (String) -> Unit = {},
    private val onAddAccountForCurrentServer: () -> Unit = {},
    private val onRemoveServerProfile: (String) -> Unit = {},
    private val onStartSsoLogin: (String) -> Unit = {},
    private val onAuthTokensSaved: () -> Unit = {},
    private val onSyncNavState: (String) -> Unit = {},
    private val onSetVisualTheme: (String) -> Unit = {},
    private val onSetCustomVisualTheme: (String) -> Unit = {},
    private val onSetVisualThemeStyle: (String) -> Unit = {},
    private val onOpenNativePlayer: () -> Unit = {},
    private val onOpenImageExternally: (String, String?) -> Unit = { _, _ -> },
    private val onPreferencesUpdated: () -> Unit = {},
    private val onConsumePendingReloadDiagnostic: () -> ReloadDiagnosticDto? = { null },
    private val insetsJsonProvider: () -> String = { formatNativeInsetsJson(0, 0, 0) },
    private val serverConfigStoreProvider: (() -> ServerConfigStore)? = null,
) {
    private val authTokenStore: AuthTokenStore get() = authTokenStoreProvider()
    private val apiClient: ApiClient get() = apiClientProvider()
    private val downloadManager: BookDownloadManager get() = downloadManagerProvider()
    private val downloadStore: DownloadStore get() = downloadStoreProvider()
    private val offlineSyncStore: OfflineSyncStore get() = offlineSyncStoreProvider()
    private val json by lazy {
        Json {
            ignoreUnknownKeys = true
            encodeDefaults = true
        }
    }

    @JavascriptInterface
    fun isAndroid(): Boolean = true

    @JavascriptInterface
    fun setVisualTheme(themeId: String) {
        scope.launch(Dispatchers.Main) {
            onSetVisualTheme(themeId)
        }
    }

    @JavascriptInterface
    fun setCustomVisualTheme(customThemeJson: String) {
        scope.launch(Dispatchers.Main) {
            onSetCustomVisualTheme(customThemeJson)
        }
    }

    @JavascriptInterface
    fun setVisualThemeStyle(themeStyleJson: String) {
        scope.launch(Dispatchers.Main) {
            onSetVisualThemeStyle(themeStyleJson)
        }
    }

    @JavascriptInterface
    fun getDeviceName(): String {
        val model = Build.MODEL?.trim().orEmpty()
        return if (model.isNotEmpty()) "$model (Android)" else "Android"
    }

    @JavascriptInterface
    fun getAppVersion(): String = BuildConfig.VERSION_NAME

    @JavascriptInterface
    fun getActiveServerId(): String = activeServerIdProvider()

    @JavascriptInterface
    fun getActiveUsername(): String? = authTokenStore.username

    @JavascriptInterface
    fun getCurrentServerAccountsJson(): String =
        runCatching { json.encodeToString(currentServerAccountsProvider()) }.getOrDefault("[]")

    @JavascriptInterface
    fun switchServerProfile(profileId: String) {
        scope.launch(Dispatchers.Main) {
            onSwitchServerProfile(profileId)
        }
    }

    @JavascriptInterface
    fun addAccountForCurrentServer() {
        scope.launch(Dispatchers.Main) {
            onAddAccountForCurrentServer()
        }
    }

    @JavascriptInterface
    fun removeServerProfile(profileId: String) {
        scope.launch(Dispatchers.Main) {
            onRemoveServerProfile(profileId)
        }
    }

    @JavascriptInterface
    fun startSsoLogin(slug: String) {
        scope.launch(Dispatchers.Main) {
            onStartSsoLogin(slug)
        }
    }

    @JavascriptInterface
    fun setAuthTokens(payloadJson: String) {
        runCatching {
            val payload = json.decodeFromString<AuthPayload>(payloadJson)
            authTokenStore.saveTokens(
                accessToken = payload.accessToken,
                refreshToken = payload.refreshToken,
                sessionId = payload.sessionId,
                username = payload.username,
                role = payload.role,
            )
            scope.launch(Dispatchers.Main) {
                onAuthTokensSaved()
            }
        }
    }

    @JavascriptInterface
    fun clearAuth() {
        authTokenStore.clear()
    }

    @JavascriptInterface
    fun refreshAuth(requestId: String) {
        scope.launch {
            val result = apiClient.refreshTokensDetailed(force = false)
            val ok = result == TokenRefreshResult.OK
            val statusStr = when (result) {
                TokenRefreshResult.OK -> "ok"
                TokenRefreshResult.UNAUTHORIZED -> "unauthorized"
                TokenRefreshResult.TRANSIENT_ERROR -> "transient_error"
            }
            scope.launch(Dispatchers.Main) {
                val safeId = Json.encodeToString(requestId)
                val safeStatus = Json.encodeToString(statusStr)
                webViewProvider()?.evaluateJavascript(
                    "window.__onAudiobookNativeRefreshResult && window.__onAudiobookNativeRefreshResult($safeId, $ok, $safeStatus);",
                    null,
                )
                if (result == TokenRefreshResult.UNAUTHORIZED) {
                    webViewProvider()?.evaluateJavascript(
                        "window.__onAudiobookNativeAuthExpired && window.__onAudiobookNativeAuthExpired();",
                        null,
                    )
                }
            }
        }
    }

    @JavascriptInterface
    fun openServerSettings() {
        scope.launch(Dispatchers.Main) {
            onOpenServerSettings()
        }
    }

    @JavascriptInterface
    fun playBook(bookId: String, trackId: String, positionSec: Double, autoplay: Boolean) {
        sendCommand(
            AudiobookMediaService.CMD_PLAY_BOOK,
            AudiobookMediaService.playBookBundle(bookId, trackId, positionSec, autoplay),
        )
    }

    @JavascriptInterface
    fun togglePlay() {
        sendCommand(AudiobookMediaService.CMD_TOGGLE_PLAY, Bundle.EMPTY)
    }

    @JavascriptInterface
    fun seek(trackPositionSec: Double) {
        sendCommand(
            AudiobookMediaService.CMD_SEEK_TRACK,
            Bundle().apply { putDouble(AudiobookMediaService.ARG_POSITION_SEC, trackPositionSec) },
        )
    }

    @JavascriptInterface
    fun seekOverall(overallSec: Double) {
        sendCommand(
            AudiobookMediaService.CMD_SEEK_OVERALL,
            Bundle().apply { putDouble(AudiobookMediaService.ARG_POSITION_SEC, overallSec) },
        )
    }

    @JavascriptInterface
    fun skip(deltaSec: Double) {
        sendCommand(
            AudiobookMediaService.CMD_SKIP,
            Bundle().apply { putDouble(AudiobookMediaService.ARG_DELTA_SEC, deltaSec) },
        )
    }

    @JavascriptInterface
    fun selectTrack(trackIndex: Int, startSec: Double, autoplay: Boolean) {
        sendCommand(
            AudiobookMediaService.CMD_SELECT_TRACK,
            Bundle().apply {
                putInt(AudiobookMediaService.ARG_TRACK_INDEX, trackIndex)
                putDouble(AudiobookMediaService.ARG_POSITION_SEC, startSec)
                putBoolean(AudiobookMediaService.ARG_AUTOPLAY, autoplay)
            },
        )
    }

    @JavascriptInterface
    fun selectChapter(chapterId: String, autoplay: Boolean) {
        sendCommand(
            AudiobookMediaService.CMD_SELECT_CHAPTER,
            Bundle().apply {
                putString(AudiobookMediaService.ARG_CHAPTER_ID, chapterId)
                putBoolean(AudiobookMediaService.ARG_AUTOPLAY, autoplay)
            },
        )
    }

    fun jumpToHistoryEntry(trackId: String?, positionSec: Double) {
        sendCommand(
            AudiobookMediaService.CMD_JUMP_HISTORY_ENTRY,
            Bundle().apply {
                putString(AudiobookMediaService.ARG_TRACK_ID, trackId ?: "")
                putDouble(AudiobookMediaService.ARG_POSITION_SEC, positionSec)
            },
        )
    }

    @JavascriptInterface
    fun jumpToBookmark(trackIndex: Int, positionSec: Double, bookmarkTitle: String, autoplay: Boolean) {
        sendCommand(
            AudiobookMediaService.CMD_JUMP_TO_BOOKMARK,
            Bundle().apply {
                putInt(AudiobookMediaService.ARG_TRACK_INDEX, trackIndex)
                putDouble(AudiobookMediaService.ARG_POSITION_SEC, positionSec)
                putString(AudiobookMediaService.ARG_BOOKMARK_TITLE, bookmarkTitle)
                putBoolean(AudiobookMediaService.ARG_AUTOPLAY, autoplay)
            },
        )
    }

    @JavascriptInterface
    fun returnFromBookmark() {
        sendCommand(AudiobookMediaService.CMD_RETURN_FROM_BOOKMARK, android.os.Bundle.EMPTY)
    }

    @JavascriptInterface
    fun stayAtBookmarkPosition() {
        sendCommand(AudiobookMediaService.CMD_STAY_AT_BOOKMARK, android.os.Bundle.EMPTY)
    }

    @JavascriptInterface
    fun nextTrack() {
        scope.launch(Dispatchers.Main) {
            controllerProvider()?.seekToNextMediaItem()
        }
    }

    @JavascriptInterface
    fun prevTrack() {
        scope.launch(Dispatchers.Main) {
            controllerProvider()?.seekToPreviousMediaItem()
        }
    }

    @JavascriptInterface
    fun nextChapter() {
        sendCommand(AudiobookMediaService.CMD_NEXT_CHAPTER, Bundle.EMPTY)
    }

    @JavascriptInterface
    fun prevChapter() {
        sendCommand(AudiobookMediaService.CMD_PREV_CHAPTER, Bundle.EMPTY)
    }

    @JavascriptInterface
    fun setPlaybackRate(rate: Double) {
        sendCommand(
            AudiobookMediaService.CMD_SET_SPEED,
            Bundle().apply { putFloat(AudiobookMediaService.ARG_SPEED, rate.toFloat()) },
        )
    }

    @JavascriptInterface
    fun setVolumeBoost(db: Int) {
        serverConfigStoreProvider?.invoke()?.volumeBoostDb = db.coerceIn(0, 12)
        sendCommand(
            AudiobookMediaService.CMD_SET_VOLUME_BOOST,
            Bundle().apply { putInt(AudiobookMediaService.ARG_VOLUME_BOOST_DB, db) },
        )
    }

    @JavascriptInterface
    fun setAudioLeveling(
        autoNormalizeEnabled: Boolean,
        bookLoudnessLufs: Double,
        bookTruePeakDb: Double,
    ) {
        serverConfigStoreProvider?.invoke()?.let { store ->
            store.autoNormalizeEnabled = autoNormalizeEnabled
        }
        sendCommand(
            AudiobookMediaService.CMD_SET_AUDIO_LEVELING,
            Bundle().apply {
                putBoolean(AudiobookMediaService.ARG_AUTO_NORMALIZE, autoNormalizeEnabled)
                putDouble(
                    AudiobookMediaService.ARG_BOOK_LOUDNESS_LUFS,
                    if (bookLoudnessLufs.isFinite()) bookLoudnessLufs else Double.NaN,
                )
            },
        )
    }

    @JavascriptInterface
    fun setDrcEnabled(enabled: Boolean) {
        serverConfigStoreProvider?.invoke()?.let { store ->
            store.drcEnabled = enabled
        }
        sendCommand(
            AudiobookMediaService.CMD_SET_DRC_ENABLED,
            Bundle().apply { putBoolean(AudiobookMediaService.ARG_DRC_ENABLED, enabled) },
        )
    }

    @JavascriptInterface
    fun setAudioEq(preset: String, bandsJson: String) {
        serverConfigStoreProvider?.invoke()?.let { store ->
            store.eqPreset = preset
            store.eqBandsJson = bandsJson
        }
        sendCommand(
            AudiobookMediaService.CMD_SET_AUDIO_EQ,
            Bundle().apply {
                putString(AudiobookMediaService.ARG_EQ_PRESET, preset)
                putString(AudiobookMediaService.ARG_EQ_BANDS_JSON, bandsJson)
            },
        )
    }

    @JavascriptInterface
    fun setSleepMinutes(minutes: Int) {
        sendCommand(
            AudiobookMediaService.CMD_SET_SLEEP_MINUTES,
            Bundle().apply { putInt(AudiobookMediaService.ARG_MINUTES, minutes) },
        )
    }

    @JavascriptInterface
    fun setSleepSeconds(seconds: Int) {
        sendCommand(
            AudiobookMediaService.CMD_SET_SLEEP_SECONDS,
            Bundle().apply { putInt(AudiobookMediaService.ARG_SECONDS, seconds) },
        )
    }

    @JavascriptInterface
    fun setSleepEndOfChapter() {
        sendCommand(AudiobookMediaService.CMD_SET_SLEEP_EOC, Bundle.EMPTY)
    }

    @JavascriptInterface
    fun updatePreferences(payloadJson: String) {
        runCatching {
            // Do not let stale WebView server-sync payloads clobber unsynced native preference edits.
            if (offlineSyncStore.getPendingPreferences() != null) return
            val prefs = json.decodeFromString<PreferencesPayload>(payloadJson)
            val rawObj = runCatching { json.parseToJsonElement(payloadJson).jsonObject }.getOrNull()
            val store = serverConfigStoreProvider?.invoke()
            if (store != null) {
                prefs.useChapterTrack?.let { store.useChapterTrack = it }
                prefs.eqPreset?.let { store.defaultEqPreset = it }
                prefs.eqBands?.takeIf { it.size == 5 }?.let { bands ->
                    store.defaultEqBandsJson = bands.joinToString(prefix = "[", postfix = "]") { it.toString() }
                }
                prefs.autoNormalizeEnabled?.let { store.defaultAutoNormalizeEnabled = it }
                prefs.drcEnabled?.let { store.defaultDrcEnabled = it }
                prefs.defaultPlaybackRate?.let { store.defaultPlaybackRate = it }
                prefs.defaultVolumeBoostDb?.let { store.defaultVolumeBoostDb = it }
                prefs.showChapterSkipButtons?.let { store.showChapterSkipButtons = it }
                prefs.rewindSec?.let { store.rewindSec = it }
                prefs.forwardSec?.let { store.forwardSec = it }
                prefs.smartRewindEnabled?.let { store.smartRewindEnabled = it }
                prefs.smartRewindMaxSec?.let { store.smartRewindMaxSec = it }
                prefs.shakeToResetSleepTimer?.let { store.shakeToResetSleepTimer = it }
                prefs.shakeToResetIntensity?.let { store.shakeToResetIntensity = ShakeIntensity.normalize(it) }
                prefs.shakeToResetWindowSec?.let { store.shakeToResetWindowSec = it }
                prefs.sleepTimerResetToneEnabled?.let { store.sleepTimerResetToneEnabled = it }
                prefs.sleepTimerResetTonePreset?.let { store.sleepTimerResetTonePreset = it }
                if (rawObj != null && rawObj.containsKey("sleepTimerResetToneLoudness")) {
                    val v = rawObj["sleepTimerResetToneLoudness"]?.jsonPrimitive?.intOrNull ?: -1
                    store.sleepTimerResetToneLoudness = if (v in 0..100) v else null
                } else {
                    prefs.sleepTimerResetToneLoudness?.let { store.sleepTimerResetToneLoudness = it }
                }
                prefs.sleepTimerResetToneDuckPercent?.let { store.sleepTimerResetToneDuckPercent = it }
                prefs.sleepTimerWarningToneEnabled?.let { store.sleepTimerWarningToneEnabled = it }
                prefs.sleepTimerWarningLeadSec?.let { store.sleepTimerWarningLeadSec = it }
                prefs.sleepTimerWarningTonePreset?.let { store.sleepTimerWarningTonePreset = it }
                if (rawObj != null && rawObj.containsKey("sleepTimerWarningToneLoudness")) {
                    val v = rawObj["sleepTimerWarningToneLoudness"]?.jsonPrimitive?.intOrNull ?: -1
                    store.sleepTimerWarningToneLoudness = if (v in 0..100) v else null
                } else {
                    prefs.sleepTimerWarningToneLoudness?.let { store.sleepTimerWarningToneLoudness = it }
                }
                prefs.sleepTimerWarningToneDuckPercent?.let { store.sleepTimerWarningToneDuckPercent = it }
                prefs.headsetRewindToneEnabled?.let { store.headsetRewindToneEnabled = it }
                prefs.headsetRewindTonePreset?.let { store.headsetRewindTonePreset = it }
                if (rawObj != null && rawObj.containsKey("headsetRewindToneLoudness")) {
                    val v = rawObj["headsetRewindToneLoudness"]?.jsonPrimitive?.intOrNull ?: -1
                    store.headsetRewindToneLoudness = if (v in 0..100) v else null
                } else {
                    prefs.headsetRewindToneLoudness?.let { store.headsetRewindToneLoudness = it }
                }
                prefs.headsetRewindToneDuckPercent?.let { store.headsetRewindToneDuckPercent = it }
            }
            sendCommand(AudiobookMediaService.CMD_UPDATE_PREFS, Bundle.EMPTY)
            onPreferencesUpdated()
        }
    }

    @JavascriptInterface
    fun playTonePreview(event: String, preset: String, loudnessPercent: Int) {
        playTonePreviewWithDucking(event, preset, loudnessPercent, 0)
    }

    @JavascriptInterface
    fun playTonePreviewWithDucking(event: String, preset: String, loudnessPercent: Int, duckPercent: Int) {
        sendCommand(
            AudiobookMediaService.CMD_PLAY_TONE_PREVIEW,
            Bundle().apply {
                putString(AudiobookMediaService.ARG_TONE_EVENT, event)
                putString(AudiobookMediaService.ARG_TONE_PRESET, preset)
                putInt(AudiobookMediaService.ARG_TONE_PREVIEW_LOUDNESS, loudnessPercent)
                putInt(AudiobookMediaService.ARG_TONE_PREVIEW_DUCK_PERCENT, duckPercent.coerceIn(0, 100))
            },
        )
    }

    @JavascriptInterface
    fun closePlayer() {
        sendCommand(AudiobookMediaService.CMD_CLOSE_PLAYER, Bundle.EMPTY)
    }

    @JavascriptInterface
    fun dismissBooksWithoutSync(bookIdsJson: String) {
        sendCommand(
            AudiobookMediaService.CMD_DISMISS_BOOKS_WITHOUT_SYNC,
            Bundle().apply { putString(AudiobookMediaService.ARG_BOOK_IDS_JSON, bookIdsJson) },
        )
    }

    @JavascriptInterface
    fun requestStateSync() {
        scope.launch(Dispatchers.Main) {
            onRequestStateSync()
        }
    }

    @JavascriptInterface
    fun consumePendingExpandPlayer(): String {
        val pending = onConsumePendingExpandPlayer() ?: return ""
        return json.encodeToString(pending)
    }

    @JavascriptInterface
    fun consumePendingReloadDiagnostic(): String {
        val pending = onConsumePendingReloadDiagnostic() ?: return ""
        return json.encodeToString(pending)
    }

    @JavascriptInterface
    fun getInsetsJson(): String = insetsJsonProvider()

    @JavascriptInterface
    fun syncNavState(navJson: String) {
        scope.launch(Dispatchers.Main) {
            onSyncNavState(navJson)
        }
    }

    @JavascriptInterface
    fun openNativePlayer() {
        scope.launch(Dispatchers.Main) {
            onOpenNativePlayer()
        }
    }

    @JavascriptInterface
    fun openImageExternally(imageUrl: String, title: String? = null) {
        if (imageUrl.isBlank()) return
        scope.launch(Dispatchers.Main) {
            onOpenImageExternally(imageUrl, title)
        }
    }

    @JavascriptInterface
    fun getDownloadsJson(): String {
        return json.encodeToString(downloadManager.getSnapshot())
    }

    @JavascriptInterface
    fun getDownloadedBookJson(bookId: String): String {
        if (bookId.isBlank()) return ""
        val book = downloadStore.getDownloadedBook(bookId)?.book ?: return ""
        return runCatching { json.encodeToString(book) }.getOrDefault("")
    }

    @JavascriptInterface
    fun downloadBook(bookId: String) {
        downloadManager.enqueueDownload(bookId)
    }

    @JavascriptInterface
    fun redownloadBook(bookId: String) {
        if (bookId.isBlank()) return
        downloadManager.redownloadBook(bookId)
    }

    @JavascriptInterface
    fun refreshDownloadedMetadata(bookId: String) {
        if (bookId.isBlank()) return
        downloadManager.refreshDownloadedMetadata(bookId)
    }

    @JavascriptInterface
    fun cancelDownload(bookId: String) {
        downloadManager.cancelDownload(bookId)
    }

    @JavascriptInterface
    fun deleteDownload(bookId: String) {
        downloadManager.deleteDownload(bookId)
    }

    @JavascriptInterface
    fun syncOfflineProgress() {
        scope.launch(Dispatchers.IO) {
            offlineSyncStore.flushAll(apiClient, downloadStore)
            downloadManager.refreshSnapshot()
        }
    }

    @JavascriptInterface
    fun syncRemoteProgress() {
        sendCommand(AudiobookMediaService.CMD_SYNC_REMOTE_PROGRESS, Bundle.EMPTY)
    }

    @JavascriptInterface
    fun applyRemoteProgress(progressJson: String) {
        if (progressJson.isBlank()) return
        sendCommand(
            AudiobookMediaService.CMD_APPLY_REMOTE_PROGRESS,
            Bundle().apply { putString(AudiobookMediaService.ARG_PROGRESS_JSON, progressJson) },
        )
    }

    @JavascriptInterface
    fun notifyBookMetadataUpdated(bookId: String, coverChanged: Boolean) {
        if (bookId.isBlank()) return
        sendCommand(
            AudiobookMediaService.CMD_REFRESH_BOOK_METADATA,
            Bundle().apply {
                putString(AudiobookMediaService.ARG_BOOK_ID, bookId)
                putBoolean(AudiobookMediaService.ARG_COVER_CHANGED, coverChanged)
            },
        )
    }

    private fun sendCommand(action: String, args: Bundle) {
        scope.launch(Dispatchers.Main) {
            controllerProvider()?.sendCustomCommand(SessionCommand(action, Bundle.EMPTY), args)
        }
    }

    fun pushState(snapshot: NativePlayerStateSnapshot) {
        val wv = webViewProvider() ?: return
        val payload = json.encodeToString(snapshot)
        wv.evaluateJavascript(
            "window.__onAudiobookNativeState && window.__onAudiobookNativeState($payload);",
            null,
        )
    }

    fun pushDownloads(snapshot: DownloadsSnapshotDto) {
        val wv = webViewProvider() ?: return
        val payload = json.encodeToString(snapshot)
        wv.evaluateJavascript(
            "window.__onAudiobookNativeDownloads && window.__onAudiobookNativeDownloads($payload);",
            null,
        )
    }

    fun pushOpenExpandedPlayer(bookId: String?) {
        val wv = webViewProvider() ?: return
        val payload = json.encodeToString(PendingExpandPlayerRequest(bookId = bookId))
        wv.post {
            wv.evaluateJavascript(
                "window.__onAudiobookNativeExpandPlayer && window.__onAudiobookNativeExpandPlayer($payload);",
                null,
            )
        }
    }

    fun pushNavigate(path: String) {
        val wv = webViewProvider() ?: return
        val safePath = Json.encodeToString(path)
        wv.post {
            wv.evaluateJavascript(
                "window.__onAudiobookNativeNavigate && window.__onAudiobookNativeNavigate($safePath);",
                null,
            )
        }
    }

    fun pushReloadDiagnostic(diagnostic: ReloadDiagnosticDto) {
        val wv = webViewProvider() ?: return
        val payload = json.encodeToString(diagnostic)
        wv.post {
            wv.evaluateJavascript(
                "window.__onAudiobookNativeReloadDiagnostic && window.__onAudiobookNativeReloadDiagnostic($payload);",
                null,
            )
        }
    }
}

@file:androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)

package com.audiobookserver.app.ui

import android.util.Log

import com.audiobookserver.app.media.ShakeIntensity

import android.app.LocaleManager
import android.os.Build
import android.os.Bundle
import android.os.LocaleList
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.media3.session.MediaController
import androidx.media3.session.SessionCommand
import com.audiobookserver.app.BuildConfig
import com.audiobookserver.app.data.ApiClient
import com.audiobookserver.app.data.AuthTokenStore
import com.audiobookserver.app.data.BookDetailDto
import com.audiobookserver.app.data.BookDownloadManager
import com.audiobookserver.app.data.DownloadStore
import com.audiobookserver.app.data.DownloadsSnapshotDto
import com.audiobookserver.app.data.NativePlayerStateSnapshot
import com.audiobookserver.app.data.OfflineSyncStore
import com.audiobookserver.app.data.ReadingProgressDto
import com.audiobookserver.app.data.ServerConfigStore
import com.audiobookserver.app.data.TokenRefreshResult
import com.audiobookserver.app.data.UpsertReadingProgressRequest
import com.audiobookserver.app.media.AudiobookMediaService
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import com.audiobookserver.app.data.AppJson
import kotlinx.coroutines.launch
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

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
    private val onDownloadAndInstallApk: () -> Unit = {},
    private val onAuthTokensSaved: () -> Unit = {},
    private val onBeforeCrossUserTokenSave: (String) -> Unit = {},
    private val onCrossUserSignIn: (String) -> Unit = {},
    private val onAuthCleared: () -> Unit = {},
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
    private val currentPageUrlProvider: (() -> String?)? = null,
    private val expectedServerUrlProvider: (() -> String?)? = null,
) {
    private val authTokenStore: AuthTokenStore get() = authTokenStoreProvider()
    private val apiClient: ApiClient get() = apiClientProvider()
    private val downloadManager: BookDownloadManager get() = downloadManagerProvider()
    private val downloadStore: DownloadStore get() = downloadStoreProvider()
    private val offlineSyncStore: OfflineSyncStore get() = offlineSyncStoreProvider()
    private val json get() = AppJson.instance

    internal fun isCurrentOriginTrusted(): Boolean {
        val expectedUrl = expectedServerUrlProvider?.invoke()?.takeIf { it.isNotBlank() } ?: return false
        val pageUrl = currentPageUrlProvider?.invoke()?.takeIf { it.isNotBlank() } ?: return false
        return isTrustedServerOrigin(pageUrl, expectedUrl)
    }

    private fun requireTrustedOrigin(methodName: String): Boolean {
        if (isCurrentOriginTrusted()) return true
        Log.w("AudiobookJsBridge", "Blocked bridge call $methodName from untrusted WebView origin")
        return false
    }

    @JavascriptInterface
    fun isAndroid(): Boolean = true

    @JavascriptInterface
    fun downloadAndInstallApk() {
        if (!requireTrustedOrigin("downloadAndInstallApk")) return
        scope.launch(Dispatchers.Main) {
            onDownloadAndInstallApk()
        }
    }

    @JavascriptInterface
    fun setVisualTheme(themeId: String) {
        if (!requireTrustedOrigin("setVisualTheme")) return
        scope.launch(Dispatchers.Main) {
            onSetVisualTheme(themeId)
        }
    }

    @JavascriptInterface
    fun setCustomVisualTheme(customThemeJson: String) {
        if (!requireTrustedOrigin("setCustomVisualTheme")) return
        scope.launch(Dispatchers.Main) {
            onSetCustomVisualTheme(customThemeJson)
        }
    }

    @JavascriptInterface
    fun setVisualThemeStyle(themeStyleJson: String) {
        if (!requireTrustedOrigin("setVisualThemeStyle")) return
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
    fun getLocalBookDetailJson(bookId: String): String? {
        if (!requireTrustedOrigin("getLocalBookDetailJson")) return null
        if (bookId.isBlank()) return null
        val local = downloadStore.getDownloadedBook(bookId)?.book ?: return null
        return runCatching { json.encodeToString(BookDetailDto.serializer(), local) }.getOrNull()
    }

    @JavascriptInterface
    fun saveOfflineReadingProgress(bookId: String, ebookId: String, payloadJson: String) {
        if (!requireTrustedOrigin("saveOfflineReadingProgress")) return
        if (bookId.isBlank() || ebookId.isBlank() || payloadJson.isBlank()) return
        val req = runCatching {
            json.decodeFromString<UpsertReadingProgressRequest>(payloadJson)
        }.getOrNull() ?: return
        val nowIso = req.updatedAt?.takeIf { it.isNotBlank() } ?: java.time.Instant.now().toString()
        val normalizedReq = req.copy(updatedAt = nowIso)
        offlineSyncStore.queueReadingProgress(bookId, ebookId, normalizedReq)
        downloadStore.updateLocalReadingProgress(
            bookId = bookId,
            ebookId = ebookId,
            readingProgress = ReadingProgressDto(
                bookId = bookId,
                ebookId = ebookId,
                cfi = normalizedReq.cfi,
                fraction = normalizedReq.fraction,
                chapterIndex = normalizedReq.chapterIndex,
                chapterTitle = normalizedReq.chapterTitle,
                chapterFraction = normalizedReq.chapterFraction,
                ebookSha256 = normalizedReq.ebookSha256,
                clientUpdatedAt = nowIso,
                serverUpdatedAt = nowIso,
            ),
        )
        downloadManager.refreshSnapshot()
    }

    @JavascriptInterface
    fun getActiveUsername(): String? {
        if (!requireTrustedOrigin("getActiveUsername")) return null
        return authTokenStore.username
    }

    @JavascriptInterface
    fun getCurrentServerAccountsJson(): String {
        if (!requireTrustedOrigin("getCurrentServerAccountsJson")) return "[]"
        return runCatching { json.encodeToString(currentServerAccountsProvider()) }.getOrDefault("[]")
    }

    @JavascriptInterface
    fun switchServerProfile(profileId: String) {
        if (!requireTrustedOrigin("switchServerProfile")) return
        scope.launch(Dispatchers.Main) {
            onSwitchServerProfile(profileId)
        }
    }

    @JavascriptInterface
    fun addAccountForCurrentServer() {
        if (!requireTrustedOrigin("addAccountForCurrentServer")) return
        scope.launch(Dispatchers.Main) {
            onAddAccountForCurrentServer()
        }
    }

    @JavascriptInterface
    fun removeServerProfile(profileId: String) {
        if (!requireTrustedOrigin("removeServerProfile")) return
        scope.launch(Dispatchers.Main) {
            onRemoveServerProfile(profileId)
        }
    }

    @JavascriptInterface
    fun startSsoLogin(slug: String) {
        if (!requireTrustedOrigin("startSsoLogin")) return
        scope.launch(Dispatchers.Main) {
            onStartSsoLogin(slug)
        }
    }

    @JavascriptInterface
    fun setAuthTokens(payloadJson: String) {
        if (!requireTrustedOrigin("setAuthTokens")) return
        runCatching {
            val payload = json.decodeFromString<AuthPayload>(payloadJson)
            val targetServerId = activeServerIdProvider()
            val priorAuthUsername = authTokenStore.usernameForServer(targetServerId)
            val store = serverConfigStoreProvider?.invoke()
            val userChanged = store?.reconcileSignedInUsername(
                serverId = targetServerId,
                nextUsername = payload.username,
                fallbackPreviousUsername = priorAuthUsername,
            ) == true
            if (userChanged) {
                // Wipe queued offline mutations, downloads, caches, & per-book audio overrides
                // synchronously BEFORE saving the new user's tokens so neither background sync
                // nor immediate post-login snapshots can leak or wipe the new user's data.
                offlineSyncStore.deleteForServer(targetServerId)
                store.clearBookAudioOverridesForServer(targetServerId)
                store.clearPlaybackStateForServer(targetServerId)
                onBeforeCrossUserTokenSave(targetServerId)
            }
            authTokenStore.saveTokens(
                accessToken = payload.accessToken,
                refreshToken = payload.refreshToken,
                sessionId = payload.sessionId,
                username = payload.username,
                role = payload.role,
                serverId = targetServerId,
            )
            scope.launch(Dispatchers.Main) {
                if (userChanged) {
                    onCrossUserSignIn(targetServerId)
                }
                onAuthTokensSaved()
            }
        }.onFailure { err ->
            Log.w("AudiobookJsBridge", "Failed to parse/save auth tokens from WebView", err)
        }
    }

    @JavascriptInterface
    fun clearAuth() {
        if (!requireTrustedOrigin("clearAuth")) return
        val targetServerId = activeServerIdProvider()
        val currentUsername = authTokenStore.usernameForServer(targetServerId)
        serverConfigStoreProvider?.invoke()?.let { store ->
            if (!currentUsername.isNullOrBlank() && store.getLastSignedInUsername(targetServerId) == null) {
                store.setLastSignedInUsername(targetServerId, currentUsername)
            }
        }
        downloadManager.cancelAllActiveDownloads()
        authTokenStore.clear()
        scope.launch(Dispatchers.Main) {
            onAuthCleared()
        }
    }

    @JavascriptInterface
    fun refreshAuth(requestId: String) {
        if (!requireTrustedOrigin("refreshAuth")) return
        val originServerId = activeServerIdProvider()
        val originWebView = webViewProvider()
        scope.launch {
            val result = apiClient.refreshTokensDetailed(force = false)
            val ok = result == TokenRefreshResult.OK
            val statusStr = when (result) {
                TokenRefreshResult.OK -> "ok"
                TokenRefreshResult.UNAUTHORIZED -> "unauthorized"
                TokenRefreshResult.TRANSIENT_ERROR -> "transient_error"
            }
            scope.launch(Dispatchers.Main) {
                val currentWebView = webViewProvider()
                if (
                    activeServerIdProvider() != originServerId ||
                    (originWebView != null && currentWebView !== originWebView) ||
                    !isCurrentOriginTrusted()
                ) {
                    return@launch
                }
                val safeId = Json.encodeToString(requestId)
                val safeStatus = Json.encodeToString(statusStr)
                currentWebView?.evaluateJavascript(
                    "window.__onAudiobookNativeRefreshResult && window.__onAudiobookNativeRefreshResult($safeId, $ok, $safeStatus);",
                    null,
                )
                if (result == TokenRefreshResult.UNAUTHORIZED) {
                    currentWebView?.evaluateJavascript(
                        "window.__onAudiobookNativeAuthExpired && window.__onAudiobookNativeAuthExpired();",
                        null,
                    )
                }
            }
        }
    }

    @JavascriptInterface
    fun openServerSettings() {
        if (!requireTrustedOrigin("openServerSettings")) return
        scope.launch(Dispatchers.Main) {
            onOpenServerSettings()
        }
    }

    @JavascriptInterface
    fun playBook(bookId: String, trackId: String, positionSec: Double, autoplay: Boolean) {
        if (!requireTrustedOrigin("playBook")) return
        sendCommand(
            AudiobookMediaService.CMD_PLAY_BOOK,
            AudiobookMediaService.playBookBundle(bookId, trackId, positionSec, autoplay),
        )
    }

    @JavascriptInterface
    fun playBookWithVersion(
        bookId: String,
        trackId: String,
        positionSec: Double,
        autoplay: Boolean,
        versionId: String,
    ) {
        if (!requireTrustedOrigin("playBookWithVersion")) return
        sendCommand(
            AudiobookMediaService.CMD_PLAY_BOOK,
            AudiobookMediaService.playBookBundle(
                bookId = bookId,
                trackId = trackId,
                positionSec = positionSec,
                autoplay = autoplay,
                versionId = versionId.takeIf { it.isNotBlank() },
            ),
        )
    }

    internal fun togglePlayNative() {
        sendCommand(AudiobookMediaService.CMD_TOGGLE_PLAY, emptyBundle())
    }

    @JavascriptInterface
    fun togglePlay() {
        if (!requireTrustedOrigin("togglePlay")) return
        togglePlayNative()
    }

    internal fun seekNative(trackPositionSec: Double) {
        sendCommand(
            AudiobookMediaService.CMD_SEEK_TRACK,
            Bundle().apply { putDouble(AudiobookMediaService.ARG_POSITION_SEC, trackPositionSec) },
        )
    }

    @JavascriptInterface
    fun seek(trackPositionSec: Double) {
        if (!requireTrustedOrigin("seek")) return
        seekNative(trackPositionSec)
    }

    internal fun seekOverallNative(overallSec: Double) {
        sendCommand(
            AudiobookMediaService.CMD_SEEK_OVERALL,
            Bundle().apply { putDouble(AudiobookMediaService.ARG_POSITION_SEC, overallSec) },
        )
    }

    @JavascriptInterface
    fun seekOverall(overallSec: Double) {
        if (!requireTrustedOrigin("seekOverall")) return
        seekOverallNative(overallSec)
    }

    internal fun skipNative(deltaSec: Double) {
        sendCommand(
            AudiobookMediaService.CMD_SKIP,
            Bundle().apply { putDouble(AudiobookMediaService.ARG_DELTA_SEC, deltaSec) },
        )
    }

    @JavascriptInterface
    fun skip(deltaSec: Double) {
        if (!requireTrustedOrigin("skip")) return
        skipNative(deltaSec)
    }

    internal fun selectTrackNative(trackIndex: Int, startSec: Double, autoplay: Boolean) {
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
    fun selectTrack(trackIndex: Int, startSec: Double, autoplay: Boolean) {
        if (!requireTrustedOrigin("selectTrack")) return
        selectTrackNative(trackIndex, startSec, autoplay)
    }

    internal fun selectChapterNative(chapterId: String, autoplay: Boolean) {
        sendCommand(
            AudiobookMediaService.CMD_SELECT_CHAPTER,
            Bundle().apply {
                putString(AudiobookMediaService.ARG_CHAPTER_ID, chapterId)
                putBoolean(AudiobookMediaService.ARG_AUTOPLAY, autoplay)
            },
        )
    }

    @JavascriptInterface
    fun selectChapter(chapterId: String, autoplay: Boolean) {
        if (!requireTrustedOrigin("selectChapter")) return
        selectChapterNative(chapterId, autoplay)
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

    internal fun jumpToBookmarkNative(
        trackIndex: Int,
        positionSec: Double,
        bookmarkTitle: String,
        autoplay: Boolean,
    ) {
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
    fun jumpToBookmark(trackIndex: Int, positionSec: Double, bookmarkTitle: String, autoplay: Boolean) {
        if (!requireTrustedOrigin("jumpToBookmark")) return
        jumpToBookmarkNative(trackIndex, positionSec, bookmarkTitle, autoplay)
    }

    internal fun returnFromBookmarkNative() {
        sendCommand(AudiobookMediaService.CMD_RETURN_FROM_BOOKMARK, emptyBundle())
    }

    @JavascriptInterface
    fun returnFromBookmark() {
        if (!requireTrustedOrigin("returnFromBookmark")) return
        returnFromBookmarkNative()
    }

    internal fun stayAtBookmarkPositionNative() {
        sendCommand(AudiobookMediaService.CMD_STAY_AT_BOOKMARK, emptyBundle())
    }

    @JavascriptInterface
    fun stayAtBookmarkPosition() {
        if (!requireTrustedOrigin("stayAtBookmarkPosition")) return
        stayAtBookmarkPositionNative()
    }

    internal fun nextTrackNative() {
        sendCommand(AudiobookMediaService.CMD_NEXT_TRACK, emptyBundle())
    }

    @JavascriptInterface
    fun nextTrack() {
        if (!requireTrustedOrigin("nextTrack")) return
        nextTrackNative()
    }

    internal fun prevTrackNative() {
        sendCommand(AudiobookMediaService.CMD_PREV_TRACK, emptyBundle())
    }

    @JavascriptInterface
    fun prevTrack() {
        if (!requireTrustedOrigin("prevTrack")) return
        prevTrackNative()
    }

    @JavascriptInterface
    fun queueOfflineBookmarkCreate(bookId: String, tempBookmarkId: String, timeSec: Double, title: String) {
        if (!requireTrustedOrigin("queueOfflineBookmarkCreate")) return
        if (bookId.isBlank() || tempBookmarkId.isBlank() || !timeSec.isFinite()) return
        offlineSyncStoreProvider().recordBookmarkOp(
            com.audiobookserver.app.data.PendingBookmarkOp(
                id = "op-${System.currentTimeMillis()}-${java.util.UUID.randomUUID()}",
                bookId = bookId,
                op = "create",
                bookmarkId = tempBookmarkId,
                timeSec = timeSec.coerceAtLeast(0.0),
                title = title.ifBlank { "Bookmark" },
                createdAt = java.time.Instant.now().toString(),
            )
        )
    }

    @JavascriptInterface
    fun queueOfflineBookmarkUpdate(bookId: String, bookmarkId: String, title: String) {
        if (!requireTrustedOrigin("queueOfflineBookmarkUpdate")) return
        if (bookId.isBlank() || bookmarkId.isBlank() || title.isBlank()) return
        offlineSyncStoreProvider().recordBookmarkOp(
            com.audiobookserver.app.data.PendingBookmarkOp(
                id = "op-${System.currentTimeMillis()}-${java.util.UUID.randomUUID()}",
                bookId = bookId,
                op = "update",
                bookmarkId = bookmarkId,
                title = title,
                createdAt = java.time.Instant.now().toString(),
            )
        )
    }

    @JavascriptInterface
    fun queueOfflineBookmarkDelete(bookId: String, bookmarkId: String) {
        if (!requireTrustedOrigin("queueOfflineBookmarkDelete")) return
        if (bookId.isBlank() || bookmarkId.isBlank()) return
        offlineSyncStoreProvider().recordBookmarkOp(
            com.audiobookserver.app.data.PendingBookmarkOp(
                id = "op-${System.currentTimeMillis()}-${java.util.UUID.randomUUID()}",
                bookId = bookId,
                op = "delete",
                bookmarkId = bookmarkId,
                createdAt = java.time.Instant.now().toString(),
            )
        )
    }

    internal fun nextChapterNative() {
        sendCommand(AudiobookMediaService.CMD_NEXT_CHAPTER, emptyBundle())
    }

    @JavascriptInterface
    fun nextChapter() {
        if (!requireTrustedOrigin("nextChapter")) return
        nextChapterNative()
    }

    internal fun prevChapterNative() {
        sendCommand(AudiobookMediaService.CMD_PREV_CHAPTER, emptyBundle())
    }

    @JavascriptInterface
    fun prevChapter() {
        if (!requireTrustedOrigin("prevChapter")) return
        prevChapterNative()
    }

    internal fun setPlaybackRateNative(rate: Double) {
        sendCommand(
            AudiobookMediaService.CMD_SET_SPEED,
            Bundle().apply { putFloat(AudiobookMediaService.ARG_SPEED, rate.toFloat()) },
        )
    }

    @JavascriptInterface
    fun setPlaybackRate(rate: Double) {
        if (!requireTrustedOrigin("setPlaybackRate")) return
        setPlaybackRateNative(rate)
    }

    internal fun setVolumeBoostNative(db: Int) {
        serverConfigStoreProvider?.invoke()?.volumeBoostDb = db.coerceIn(0, 12)
        sendCommand(
            AudiobookMediaService.CMD_SET_VOLUME_BOOST,
            Bundle().apply { putInt(AudiobookMediaService.ARG_VOLUME_BOOST_DB, db) },
        )
    }

    @JavascriptInterface
    fun setVolumeBoost(db: Int) {
        if (!requireTrustedOrigin("setVolumeBoost")) return
        setVolumeBoostNative(db)
    }

    internal fun setAudioLevelingNative(
        autoNormalizeEnabled: Boolean,
        bookLoudnessLufs: Double,
        @Suppress("UNUSED_PARAMETER") bookTruePeakDb: Double,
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
                    com.audiobookserver.app.media.SpeechAudioProcessor.sanitizeBookLoudnessLufs(bookLoudnessLufs),
                )
            },
        )
    }

    @JavascriptInterface
    fun setAudioLeveling(
        autoNormalizeEnabled: Boolean,
        bookLoudnessLufs: Double,
        bookTruePeakDb: Double,
    ) {
        if (!requireTrustedOrigin("setAudioLeveling")) return
        setAudioLevelingNative(autoNormalizeEnabled, bookLoudnessLufs, bookTruePeakDb)
    }

    internal fun setDrcEnabledNative(enabled: Boolean) {
        serverConfigStoreProvider?.invoke()?.let { store ->
            store.drcEnabled = enabled
        }
        sendCommand(
            AudiobookMediaService.CMD_SET_DRC_ENABLED,
            Bundle().apply { putBoolean(AudiobookMediaService.ARG_DRC_ENABLED, enabled) },
        )
    }

    internal fun resetBookAudioOverrideNative(field: String) {
        sendCommand(
            AudiobookMediaService.CMD_RESET_BOOK_AUDIO_OVERRIDE,
            Bundle().apply { putString(AudiobookMediaService.ARG_OVERRIDE_FIELD, field) },
        )
    }

    @JavascriptInterface
    fun resetBookAudioOverride(field: String) {
        if (!requireTrustedOrigin("resetBookAudioOverride")) return
        resetBookAudioOverrideNative(field)
    }

    @JavascriptInterface
    fun setDrcEnabled(enabled: Boolean) {
        if (!requireTrustedOrigin("setDrcEnabled")) return
        setDrcEnabledNative(enabled)
    }

    internal fun setAudioEqNative(preset: String, bandsJson: String) {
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
    fun setAudioEq(preset: String, bandsJson: String) {
        if (!requireTrustedOrigin("setAudioEq")) return
        setAudioEqNative(preset, bandsJson)
    }

    internal fun setSleepMinutesNative(minutes: Int) {
        sendCommand(
            AudiobookMediaService.CMD_SET_SLEEP_MINUTES,
            Bundle().apply { putInt(AudiobookMediaService.ARG_MINUTES, minutes) },
        )
    }

    @JavascriptInterface
    fun setSleepMinutes(minutes: Int) {
        if (!requireTrustedOrigin("setSleepMinutes")) return
        setSleepMinutesNative(minutes)
    }

    internal fun setSleepSecondsNative(seconds: Int) {
        sendCommand(
            AudiobookMediaService.CMD_SET_SLEEP_SECONDS,
            Bundle().apply { putInt(AudiobookMediaService.ARG_SECONDS, seconds) },
        )
    }

    @JavascriptInterface
    fun setSleepSeconds(seconds: Int) {
        if (!requireTrustedOrigin("setSleepSeconds")) return
        setSleepSecondsNative(seconds)
    }

    internal fun setSleepEndOfChapterNative() {
        sendCommand(AudiobookMediaService.CMD_SET_SLEEP_EOC, emptyBundle())
    }

    @JavascriptInterface
    fun setSleepEndOfChapter() {
        if (!requireTrustedOrigin("setSleepEndOfChapter")) return
        setSleepEndOfChapterNative()
    }

    @JavascriptInterface
    fun updatePreferences(payloadJson: String) {
        if (!requireTrustedOrigin("updatePreferences")) return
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
                prefs.longRewindSec?.let { store.longRewindSec = it }
                prefs.longForwardSec?.let { store.longForwardSec = it }
                prefs.smartRewindEnabled?.let { store.smartRewindEnabled = it }
                prefs.smartRewindMaxSec?.let { store.smartRewindMaxSec = it }
                prefs.autoPlayNextInSeries?.let { store.autoPlayNextInSeries = it }
                prefs.autoPlayNextIncludeDecimals?.let { store.autoPlayNextIncludeDecimals = it }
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
                prefs.sleepTimerFadeOutEnabled?.let { store.sleepTimerFadeOutEnabled = it }
                prefs.sleepTimerFadeOutSec?.let { store.sleepTimerFadeOutSec = it }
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
            sendCommand(AudiobookMediaService.CMD_UPDATE_PREFS, emptyBundle())
            onPreferencesUpdated()
        }.onFailure { err ->
            Log.w("AudiobookJsBridge", "Failed to parse/apply preferences from WebView", err)
        }
    }

    @JavascriptInterface
    fun setUiLocale(locale: String) {
        if (!requireTrustedOrigin("setUiLocale")) return
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        val normalized = locale.trim().lowercase()
        val ctx = webViewProvider()?.context?.applicationContext ?: return
        scope.launch(Dispatchers.Main) {
            runCatching {
                val localeManager = ctx.getSystemService(LocaleManager::class.java) ?: return@runCatching
                localeManager.applicationLocales =
                    if (normalized.isEmpty() || normalized == "auto" || normalized == "pseudo") {
                        LocaleList.getEmptyLocaleList()
                    } else {
                        LocaleList.forLanguageTags(normalized)
                    }
            }.onFailure { err ->
                Log.w("AudiobookJsBridge", "Failed to apply UI locale '$normalized'", err)
            }
        }
    }

    internal fun playTonePreviewWithDuckingNative(
        event: String,
        preset: String,
        loudnessPercent: Int,
        duckPercent: Int,
    ) {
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
    fun playTonePreview(event: String, preset: String, loudnessPercent: Int) {
        if (!requireTrustedOrigin("playTonePreview")) return
        playTonePreviewWithDuckingNative(event, preset, loudnessPercent, 0)
    }

    @JavascriptInterface
    fun playTonePreviewWithDucking(event: String, preset: String, loudnessPercent: Int, duckPercent: Int) {
        if (!requireTrustedOrigin("playTonePreviewWithDucking")) return
        playTonePreviewWithDuckingNative(event, preset, loudnessPercent, duckPercent)
    }

    internal fun closePlayerNative(skipSync: Boolean = false) {
        val args = if (skipSync) {
            Bundle().apply { putBoolean(AudiobookMediaService.ARG_SKIP_SYNC, true) }
        } else {
            emptyBundle()
        }
        sendCommand(AudiobookMediaService.CMD_CLOSE_PLAYER, args)
    }

    @JavascriptInterface
    fun closePlayer() {
        if (!requireTrustedOrigin("closePlayer")) return
        closePlayerNative()
    }

    @JavascriptInterface
    fun dismissBooksWithoutSync(bookIdsJson: String) {
        if (!requireTrustedOrigin("dismissBooksWithoutSync")) return
        sendCommand(
            AudiobookMediaService.CMD_DISMISS_BOOKS_WITHOUT_SYNC,
            Bundle().apply { putString(AudiobookMediaService.ARG_BOOK_IDS_JSON, bookIdsJson) },
        )
    }

    @JavascriptInterface
    fun requestStateSync() {
        if (!requireTrustedOrigin("requestStateSync")) return
        scope.launch(Dispatchers.Main) {
            onRequestStateSync()
        }
    }

    @JavascriptInterface
    fun consumePendingExpandPlayer(): String {
        if (!requireTrustedOrigin("consumePendingExpandPlayer")) return ""
        val pending = onConsumePendingExpandPlayer() ?: return ""
        return json.encodeToString(pending)
    }

    @JavascriptInterface
    fun consumePendingReloadDiagnostic(): String {
        if (!requireTrustedOrigin("consumePendingReloadDiagnostic")) return ""
        val pending = onConsumePendingReloadDiagnostic() ?: return ""
        return json.encodeToString(pending)
    }

    @JavascriptInterface
    fun getInsetsJson(): String = insetsJsonProvider()

    @JavascriptInterface
    fun syncNavState(navJson: String) {
        if (!requireTrustedOrigin("syncNavState")) return
        scope.launch(Dispatchers.Main) {
            onSyncNavState(navJson)
        }
    }

    @JavascriptInterface
    fun openNativePlayer() {
        if (!requireTrustedOrigin("openNativePlayer")) return
        scope.launch(Dispatchers.Main) {
            onOpenNativePlayer()
        }
    }

    @JvmOverloads
    @JavascriptInterface
    fun openImageExternally(imageUrl: String, title: String? = null) {
        if (!requireTrustedOrigin("openImageExternally")) return
        if (imageUrl.isBlank()) return
        scope.launch(Dispatchers.Main) {
            onOpenImageExternally(imageUrl, title)
        }
    }

    @JavascriptInterface
    fun getDownloadsJson(): String {
        if (!requireTrustedOrigin("getDownloadsJson")) return ""
        return json.encodeToString(downloadManager.getSnapshot())
    }

    @JavascriptInterface
    fun getDownloadedBookJson(bookId: String): String {
        if (!requireTrustedOrigin("getDownloadedBookJson")) return ""
        if (bookId.isBlank()) return ""
        val book = downloadStore.getDownloadedBook(bookId)?.book ?: return ""
        return runCatching { json.encodeToString(book) }.getOrDefault("")
    }

    @JavascriptInterface
    fun downloadBook(bookId: String) {
        if (!requireTrustedOrigin("downloadBook")) return
        downloadManager.enqueueDownload(bookId)
    }

    @JavascriptInterface
    fun redownloadBook(bookId: String) {
        if (!requireTrustedOrigin("redownloadBook")) return
        if (bookId.isBlank()) return
        downloadManager.redownloadBook(bookId)
    }

    @JavascriptInterface
    fun refreshDownloadedMetadata(bookId: String) {
        if (!requireTrustedOrigin("refreshDownloadedMetadata")) return
        if (bookId.isBlank()) return
        downloadManager.refreshDownloadedMetadata(bookId)
    }

    @JavascriptInterface
    fun cancelDownload(bookId: String) {
        if (!requireTrustedOrigin("cancelDownload")) return
        downloadManager.cancelDownload(bookId)
    }

    @JavascriptInterface
    fun deleteDownload(bookId: String) {
        if (!requireTrustedOrigin("deleteDownload")) return
        downloadManager.deleteDownload(bookId)
    }

    @JavascriptInterface
    fun syncOfflineProgress() {
        if (!requireTrustedOrigin("syncOfflineProgress")) return
        scope.launch(Dispatchers.IO) {
            offlineSyncStore.flushAll(apiClient, downloadStore)
            downloadManager.refreshSnapshot()
        }
    }

    @JavascriptInterface
    fun syncRemoteProgress() {
        if (!requireTrustedOrigin("syncRemoteProgress")) return
        sendCommand(AudiobookMediaService.CMD_SYNC_REMOTE_PROGRESS, emptyBundle())
    }

    @JavascriptInterface
    fun applyRemoteProgress(progressJson: String) {
        if (!requireTrustedOrigin("applyRemoteProgress")) return
        if (progressJson.isBlank()) return
        sendCommand(
            AudiobookMediaService.CMD_APPLY_REMOTE_PROGRESS,
            Bundle().apply { putString(AudiobookMediaService.ARG_PROGRESS_JSON, progressJson) },
        )
    }

    @JavascriptInterface
    fun notifyBookMetadataUpdated(bookId: String, coverChanged: Boolean) {
        if (!requireTrustedOrigin("notifyBookMetadataUpdated")) return
        if (bookId.isBlank()) return
        sendCommand(
            AudiobookMediaService.CMD_REFRESH_BOOK_METADATA,
            Bundle().apply {
                putString(AudiobookMediaService.ARG_BOOK_ID, bookId)
                putBoolean(AudiobookMediaService.ARG_COVER_CHANGED, coverChanged)
            },
        )
    }

    private fun emptyBundle(): Bundle = Bundle.EMPTY ?: Bundle()

    private fun sendCommand(action: String, args: Bundle) {
        scope.launch(Dispatchers.Main) {
            controllerProvider()?.sendCustomCommand(SessionCommand(action, emptyBundle()), args)
        }
    }

    fun pushState(snapshot: NativePlayerStateSnapshot) {
        if (!isCurrentOriginTrusted()) return
        val wv = webViewProvider() ?: return
        val payload = json.encodeToString(snapshot)
        wv.post {
            if (!isCurrentOriginTrusted()) return@post
            wv.evaluateJavascript(
                "window.__onAudiobookNativeState && window.__onAudiobookNativeState($payload);",
                null,
            )
        }
    }

    fun pushDownloads(snapshot: DownloadsSnapshotDto) {
        if (!isCurrentOriginTrusted()) return
        val wv = webViewProvider() ?: return
        val payload = json.encodeToString(snapshot)
        wv.post {
            if (!isCurrentOriginTrusted()) return@post
            wv.evaluateJavascript(
                "window.__onAudiobookNativeDownloads && window.__onAudiobookNativeDownloads($payload);",
                null,
            )
        }
    }

    fun pushDownloadProgress(
        update: com.audiobookserver.app.data.DownloadProgressUpdateDto,
        onUnsupportedFallback: (() -> Unit)? = null,
    ) {
        if (!isCurrentOriginTrusted()) return
        val wv = webViewProvider() ?: return
        val payload = json.encodeToString(update)
        wv.post {
            if (!isCurrentOriginTrusted()) return@post
            wv.evaluateJavascript(
                "(typeof window.__onAudiobookNativeDownloadProgress==='function'&&(window.__onAudiobookNativeDownloadProgress($payload),true))",
            ) { result ->
                if (result != "true") {
                    onUnsupportedFallback?.invoke()
                }
            }
        }
    }

    fun pushOpenExpandedPlayer(bookId: String?) {
        if (!isCurrentOriginTrusted()) return
        val wv = webViewProvider() ?: return
        val payload = json.encodeToString(PendingExpandPlayerRequest(bookId = bookId))
        wv.post {
            if (!isCurrentOriginTrusted()) return@post
            wv.evaluateJavascript(
                "window.__onAudiobookNativeExpandPlayer && window.__onAudiobookNativeExpandPlayer($payload);",
                null,
            )
        }
    }

    fun pushNavigate(path: String) {
        if (!isCurrentOriginTrusted()) return
        val wv = webViewProvider() ?: return
        val safePath = Json.encodeToString(path)
        wv.post {
            if (!isCurrentOriginTrusted()) return@post
            wv.evaluateJavascript(
                "window.__onAudiobookNativeNavigate && window.__onAudiobookNativeNavigate($safePath);",
                null,
            )
        }
    }

    fun pushReloadDiagnostic(diagnostic: ReloadDiagnosticDto) {
        if (!isCurrentOriginTrusted()) return
        val wv = webViewProvider() ?: return
        val payload = json.encodeToString(diagnostic)
        wv.post {
            if (!isCurrentOriginTrusted()) return@post
            wv.evaluateJavascript(
                "window.__onAudiobookNativeReloadDiagnostic && window.__onAudiobookNativeReloadDiagnostic($payload);",
                null,
            )
        }
    }
}

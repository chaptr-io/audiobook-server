@file:androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)

package com.audiobookserver.app.ui

import android.os.Build
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.media3.session.SessionCommand
import com.audiobookserver.app.BuildConfig
import com.audiobookserver.app.data.AppJson
import com.audiobookserver.app.data.BookDetailDto
import com.audiobookserver.app.data.DownloadProgressUpdateDto
import com.audiobookserver.app.data.DownloadsSnapshotDto
import com.audiobookserver.app.data.NativePlayerStateSnapshot
import com.audiobookserver.app.data.PendingBookmarkOp
import com.audiobookserver.app.data.ReadingProgressDto
import com.audiobookserver.app.data.UpsertReadingProgressRequest
import com.audiobookserver.app.media.AudiobookMediaService
import com.audiobookserver.app.media.SpeechAudioProcessor
import java.time.Instant
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.serialization.encodeToString

class AudiobookJsBridge(
    private val scope: CoroutineScope,
    private val webViewProvider: () -> WebView?,
    private val authDeps: BridgeAuthDeps,
    private val playbackDeps: BridgePlaybackDeps,
    private val serverDeps: BridgeServerDeps = BridgeServerDeps(),
    private val chromeDeps: BridgeChromeDeps = BridgeChromeDeps(),
) {
    private val authTokenStore get() = authDeps.authTokenStoreProvider()
    private val apiClient get() = authDeps.apiClientProvider()
    private val downloadManager get() = playbackDeps.downloadManagerProvider()
    private val downloadStore get() = playbackDeps.downloadStoreProvider()
    private val offlineSyncStore get() = playbackDeps.offlineSyncStoreProvider()
    private val json get() = AppJson.instance

    private val authDelegate = BridgeAuthDelegate(
        scope = scope,
        webViewProvider = webViewProvider,
        authDeps = authDeps,
        serverDeps = serverDeps,
        playbackDeps = playbackDeps,
    )

    private val preferencesDelegate = BridgePreferencesDelegate(
        scope = scope,
        webViewProvider = webViewProvider,
        offlineSyncStoreProvider = playbackDeps.offlineSyncStoreProvider,
        serverConfigStoreProvider = serverDeps.serverConfigStoreProvider,
        onPreferencesUpdated = playbackDeps.onPreferencesUpdated,
        sendCommand = ::sendCommand,
    )

    private val eventPusher = BridgeEventPusher(
        webViewProvider = webViewProvider,
        isCurrentOriginTrusted = ::isCurrentOriginTrusted,
    )

    internal fun isCurrentOriginTrusted(): Boolean = authDelegate.isCurrentOriginTrusted()

    private fun requireTrustedOrigin(methodName: String): Boolean = authDelegate.requireTrustedOrigin(methodName)

    @JavascriptInterface
    fun isAndroid(): Boolean = true

    @JavascriptInterface
    fun downloadAndInstallApk() {
        if (!requireTrustedOrigin("downloadAndInstallApk")) return
        scope.launch(Dispatchers.Main) {
            serverDeps.onDownloadAndInstallApk()
        }
    }

    @JavascriptInterface
    fun setVisualTheme(themeId: String) {
        if (!requireTrustedOrigin("setVisualTheme")) return
        scope.launch(Dispatchers.Main) {
            chromeDeps.onSetVisualTheme(themeId)
        }
    }

    @JavascriptInterface
    fun setCustomVisualTheme(customThemeJson: String) {
        if (!requireTrustedOrigin("setCustomVisualTheme")) return
        scope.launch(Dispatchers.Main) {
            chromeDeps.onSetCustomVisualTheme(customThemeJson)
        }
    }

    @JavascriptInterface
    fun setVisualThemeStyle(themeStyleJson: String) {
        if (!requireTrustedOrigin("setVisualThemeStyle")) return
        scope.launch(Dispatchers.Main) {
            chromeDeps.onSetVisualThemeStyle(themeStyleJson)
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
    fun getActiveServerId(): String = serverDeps.activeServerIdProvider()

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
        val nowIso = req.updatedAt?.takeIf { it.isNotBlank() } ?: Instant.now().toString()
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
        return runCatching { json.encodeToString(serverDeps.currentServerAccountsProvider()) }.getOrDefault("[]")
    }

    @JavascriptInterface
    fun switchServerProfile(profileId: String) {
        if (!requireTrustedOrigin("switchServerProfile")) return
        scope.launch(Dispatchers.Main) {
            serverDeps.onSwitchServerProfile(profileId)
        }
    }

    @JavascriptInterface
    fun addAccountForCurrentServer() {
        if (!requireTrustedOrigin("addAccountForCurrentServer")) return
        scope.launch(Dispatchers.Main) {
            serverDeps.onAddAccountForCurrentServer()
        }
    }

    @JavascriptInterface
    fun removeServerProfile(profileId: String) {
        if (!requireTrustedOrigin("removeServerProfile")) return
        scope.launch(Dispatchers.Main) {
            serverDeps.onRemoveServerProfile(profileId)
        }
    }

    @JavascriptInterface
    fun startSsoLogin(slug: String) {
        if (!requireTrustedOrigin("startSsoLogin")) return
        scope.launch(Dispatchers.Main) {
            authDeps.onStartSsoLogin(slug)
        }
    }

    @JavascriptInterface
    fun setAuthTokens(payloadJson: String) {
        if (!requireTrustedOrigin("setAuthTokens")) return
        authDelegate.setAuthTokens(payloadJson)
    }

    @JavascriptInterface
    fun clearAuth() {
        if (!requireTrustedOrigin("clearAuth")) return
        authDelegate.clearAuth()
    }

    @JavascriptInterface
    fun clearAuthAndOfflineData() {
        if (!requireTrustedOrigin("clearAuthAndOfflineData")) return
        authDelegate.clearAuthAndOfflineData()
    }

    @JavascriptInterface
    fun refreshAuth(requestId: String) {
        if (!requireTrustedOrigin("refreshAuth")) return
        authDelegate.refreshAuth(requestId)
    }

    @JavascriptInterface
    fun openServerSettings() {
        if (!requireTrustedOrigin("openServerSettings")) return
        scope.launch(Dispatchers.Main) {
            serverDeps.onOpenServerSettings()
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
        offlineSyncStore.recordBookmarkOp(
            PendingBookmarkOp(
                id = "op-${System.currentTimeMillis()}-${UUID.randomUUID()}",
                bookId = bookId,
                op = "create",
                bookmarkId = tempBookmarkId,
                timeSec = timeSec.coerceAtLeast(0.0),
                title = title.ifBlank { "Bookmark" },
                createdAt = Instant.now().toString(),
            ),
        )
    }

    @JavascriptInterface
    fun queueOfflineBookmarkUpdate(bookId: String, bookmarkId: String, title: String) {
        if (!requireTrustedOrigin("queueOfflineBookmarkUpdate")) return
        if (bookId.isBlank() || bookmarkId.isBlank() || title.isBlank()) return
        offlineSyncStore.recordBookmarkOp(
            PendingBookmarkOp(
                id = "op-${System.currentTimeMillis()}-${UUID.randomUUID()}",
                bookId = bookId,
                op = "update",
                bookmarkId = bookmarkId,
                title = title,
                createdAt = Instant.now().toString(),
            ),
        )
    }

    @JavascriptInterface
    fun queueOfflineBookmarkDelete(bookId: String, bookmarkId: String) {
        if (!requireTrustedOrigin("queueOfflineBookmarkDelete")) return
        if (bookId.isBlank() || bookmarkId.isBlank()) return
        offlineSyncStore.recordBookmarkOp(
            PendingBookmarkOp(
                id = "op-${System.currentTimeMillis()}-${UUID.randomUUID()}",
                bookId = bookId,
                op = "delete",
                bookmarkId = bookmarkId,
                createdAt = Instant.now().toString(),
            ),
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
        serverDeps.serverConfigStoreProvider?.invoke()?.volumeBoostDb = db.coerceIn(0, 12)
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
        serverDeps.serverConfigStoreProvider?.invoke()?.let { store ->
            store.autoNormalizeEnabled = autoNormalizeEnabled
        }
        sendCommand(
            AudiobookMediaService.CMD_SET_AUDIO_LEVELING,
            Bundle().apply {
                putBoolean(AudiobookMediaService.ARG_AUTO_NORMALIZE, autoNormalizeEnabled)
                putDouble(
                    AudiobookMediaService.ARG_BOOK_LOUDNESS_LUFS,
                    SpeechAudioProcessor.sanitizeBookLoudnessLufs(bookLoudnessLufs),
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
        serverDeps.serverConfigStoreProvider?.invoke()?.let { store ->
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
        serverDeps.serverConfigStoreProvider?.invoke()?.let { store ->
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
        preferencesDelegate.updatePreferences(payloadJson)
    }

    @JavascriptInterface
    fun setUiLocale(locale: String) {
        if (!requireTrustedOrigin("setUiLocale")) return
        preferencesDelegate.setUiLocale(locale)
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
            playbackDeps.onRequestStateSync()
        }
    }

    @JavascriptInterface
    fun consumePendingExpandPlayer(): String {
        if (!requireTrustedOrigin("consumePendingExpandPlayer")) return ""
        val pending = chromeDeps.onConsumePendingExpandPlayer() ?: return ""
        return json.encodeToString(pending)
    }

    @JavascriptInterface
    fun consumePendingReloadDiagnostic(): String {
        if (!requireTrustedOrigin("consumePendingReloadDiagnostic")) return ""
        val pending = chromeDeps.onConsumePendingReloadDiagnostic() ?: return ""
        return json.encodeToString(pending)
    }

    @JavascriptInterface
    fun getInsetsJson(): String = chromeDeps.insetsJsonProvider()

    @JavascriptInterface
    fun syncNavState(navJson: String) {
        if (!requireTrustedOrigin("syncNavState")) return
        scope.launch(Dispatchers.Main) {
            chromeDeps.onSyncNavState(navJson)
        }
    }

    @JavascriptInterface
    fun openNativePlayer() {
        if (!requireTrustedOrigin("openNativePlayer")) return
        scope.launch(Dispatchers.Main) {
            chromeDeps.onOpenNativePlayer()
        }
    }

    @JvmOverloads
    @JavascriptInterface
    fun openImageExternally(imageUrl: String, title: String? = null) {
        if (!requireTrustedOrigin("openImageExternally")) return
        if (imageUrl.isBlank()) return
        scope.launch(Dispatchers.Main) {
            chromeDeps.onOpenImageExternally(imageUrl, title)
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
            playbackDeps.controllerProvider()?.sendCustomCommand(SessionCommand(action, emptyBundle()), args)
        }
    }

    fun pushState(snapshot: NativePlayerStateSnapshot) = eventPusher.pushState(snapshot)

    fun pushDownloads(snapshot: DownloadsSnapshotDto) = eventPusher.pushDownloads(snapshot)

    fun pushDownloadProgress(
        update: DownloadProgressUpdateDto,
        onUnsupportedFallback: (() -> Unit)? = null,
    ) = eventPusher.pushDownloadProgress(update, onUnsupportedFallback)

    fun pushOpenExpandedPlayer(bookId: String?) = eventPusher.pushOpenExpandedPlayer(bookId)

    fun pushNavigate(path: String) = eventPusher.pushNavigate(path)

    fun pushReloadDiagnostic(diagnostic: ReloadDiagnosticDto) = eventPusher.pushReloadDiagnostic(diagnostic)
}

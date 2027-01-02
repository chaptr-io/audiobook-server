@file:androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)

package com.audiobookserver.app.media

import android.content.Intent
import android.content.pm.ApplicationInfo
import android.os.Bundle
import android.os.Process
import android.os.SystemClock
import android.view.KeyEvent
import androidx.core.content.IntentCompat
import androidx.core.os.BundleCompat
import androidx.media3.common.MediaItem
import androidx.media3.session.LibraryResult
import androidx.media3.session.MediaLibraryService.LibraryParams
import androidx.media3.session.MediaLibraryService.MediaLibrarySession
import androidx.media3.session.MediaSession
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionError
import androidx.media3.session.SessionResult
import com.audiobookserver.app.data.AuthExpiredException
import com.audiobookserver.app.data.ProgressDto
import com.audiobookserver.app.data.ServerConfigStore
import com.audiobookserver.app.data.suspendRunCatching
import com.audiobookserver.app.widget.WidgetUpdater
import com.google.common.collect.ImmutableList
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import kotlin.math.min
import kotlinx.coroutines.guava.future
import kotlinx.coroutines.launch

internal fun AudiobookMediaService.handleMediaKeyEvent(keyEvent: KeyEvent): Boolean {
    val action = AudiobookMediaService.resolveMediaKeyAction(keyEvent.keyCode) ?: return false
    if (activeBook == null) {
        if (action == AudiobookMediaService.MediaKeyAction.PLAY ||
            action == AudiobookMediaService.MediaKeyAction.PLAY_PAUSE ||
            action == AudiobookMediaService.MediaKeyAction.REWIND
        ) {
            if (keyEvent.action == KeyEvent.ACTION_UP) return true
            if (keyEvent.action != KeyEvent.ACTION_DOWN || keyEvent.repeatCount > 0) return true
            val last = app.serverConfigStore.lastPlayed ?: return false
            serviceScope.launch {
                loadAndPlayBook(
                    bookId = last.bookId,
                    autoplay = true,
                    fallbackTrackId = last.trackId,
                    fallbackPositionSec = last.positionSec,
                    versionId = last.activeVersionId,
                )
            }
            return true
        }
        return false
    }
    if (keyEvent.action == KeyEvent.ACTION_UP) {
        return true
    }
    if (keyEvent.action != KeyEvent.ACTION_DOWN || keyEvent.repeatCount > 0) {
        return true
    }

    when (action) {
        AudiobookMediaService.MediaKeyAction.PLAY_PAUSE -> {
            when (mediaButtonDetector.onPlayPauseTap(SystemClock.elapsedRealtime(), player.isPlaying)) {
                MediaButtonAction.TOGGLE_PLAY_PAUSE -> {
                    if (shouldPauseOnTogglePlay(true, isResuming, player.isPlaying, player.playWhenReady, player.playbackState)) {
                        pausePlayback("pause_media_button")
                    } else {
                        resumePlayback(historyReason = "resume_media_button")
                    }
                }

                MediaButtonAction.RESUME_AND_REWIND -> {
                    skipBy(-app.serverConfigStore.rewindSec.toDouble())
                    resumePlayback(skipRemoteSync = true, historyReason = "resume_media_button")
                    val store = app.serverConfigStore
                    if (store.headsetRewindToneEnabled) {
                        val loudness = store.headsetRewindToneLoudness ?: 80
                        playToneWithDucking(
                            event = ToneEvent.HEADSET_REWIND,
                            presetKey = store.headsetRewindTonePreset,
                            loudnessPercent = loudness,
                            duckPercent = store.headsetRewindToneDuckPercent,
                        )
                    }
                }
            }
        }

        AudiobookMediaService.MediaKeyAction.PLAY -> {
            mediaButtonDetector.reset()
            if (!shouldPauseOnTogglePlay(true, isResuming, player.isPlaying, player.playWhenReady, player.playbackState)) {
                resumePlayback(historyReason = "resume_media_button")
            }
        }

        AudiobookMediaService.MediaKeyAction.PAUSE -> {
            mediaButtonDetector.reset()
            if (shouldPauseOnTogglePlay(true, isResuming, player.isPlaying, player.playWhenReady, player.playbackState)) {
                pausePlayback("pause_media_button")
            }
        }

        AudiobookMediaService.MediaKeyAction.NEXT_CHAPTER -> {
            if (!nextChapter()) {
                skipBy(app.serverConfigStore.forwardSec.toDouble())
            }
        }

        AudiobookMediaService.MediaKeyAction.FORWARD -> skipBy(app.serverConfigStore.forwardSec.toDouble())

        AudiobookMediaService.MediaKeyAction.REWIND -> skipBy(-app.serverConfigStore.rewindSec.toDouble())

        AudiobookMediaService.MediaKeyAction.STOP -> {
            mediaButtonDetector.reset()
            pausePlayback("pause_media_button")
        }
    }
    return true
}

internal val EXTERNAL_ALLOWED_CUSTOM_COMMANDS: Set<String> = setOf(
    AudiobookMediaService.CMD_REWIND,
    AudiobookMediaService.CMD_FORWARD,
    AudiobookMediaService.CMD_PREV_CHAPTER,
    AudiobookMediaService.CMD_NEXT_CHAPTER,
    AudiobookMediaService.CMD_CYCLE_SPEED,
)

internal fun isCustomCommandAllowedForController(
    action: String,
    isInternalController: Boolean,
): Boolean {
    if (isInternalController) return true
    return action in EXTERNAL_ALLOWED_CUSTOM_COMMANDS
}

internal val TRUSTED_EXTERNAL_MEDIA_PACKAGES: Set<String> = setOf(
    "com.google.android.projection.gearhead",
    "com.google.android.googlequicksearchbox",
    "com.google.android.gms",
    "com.google.android.wearable.app",
    "com.google.android.wearable.sysui",
    "com.android.systemui",
    "com.android.bluetooth",
    "com.google.android.bluetooth",
    "com.android.car.media",
    "com.android.settings",
)

internal fun isInternalMediaController(
    controllerPackage: String,
    controllerUid: Int,
    appPackage: String,
    appUid: Int,
): Boolean = controllerPackage == appPackage && controllerUid == appUid

internal fun isAllowedMediaController(
    controllerPackage: String,
    controllerUid: Int,
    appPackage: String,
    appUid: Int,
    isSystemApp: Boolean,
    uidMatchesPackage: Boolean,
): Boolean {
    if (isInternalMediaController(controllerPackage, controllerUid, appPackage, appUid)) {
        return true
    }
    if (controllerUid <= 0) return false
    if (controllerUid in Process.SYSTEM_UID until Process.FIRST_APPLICATION_UID) {
        return true
    }
    if (!uidMatchesPackage) return false
    if (isSystemApp) return true
    return controllerPackage in TRUSTED_EXTERNAL_MEDIA_PACKAGES
}

private fun AudiobookMediaService.isControllerAllowed(
    controller: MediaSession.ControllerInfo,
): Boolean {
    val appUid = Process.myUid()
    if (isInternalMediaController(controller.packageName, controller.uid, packageName, appUid)) {
        return true
    }
    val appInfo = runCatching {
        packageManager.getApplicationInfo(controller.packageName, 0)
    }.getOrNull()
    val uidMatchesPackage = appInfo?.uid == controller.uid
    val isSystemApp = uidMatchesPackage &&
        ((appInfo.flags and (ApplicationInfo.FLAG_SYSTEM or ApplicationInfo.FLAG_UPDATED_SYSTEM_APP)) != 0)
    return isAllowedMediaController(
        controllerPackage = controller.packageName,
        controllerUid = controller.uid,
        appPackage = packageName,
        appUid = appUid,
        isSystemApp = isSystemApp,
        uidMatchesPackage = uidMatchesPackage,
    )
}

private fun AudiobookMediaService.buildConnectionResult(
    session: MediaSession,
    controller: MediaSession.ControllerInfo,
): MediaSession.ConnectionResult {
    if (!isControllerAllowed(controller)) {
        return MediaSession.ConnectionResult.reject()
    }
    val isInternalController = isInternalMediaController(
        controllerPackage = controller.packageName,
        controllerUid = controller.uid,
        appPackage = packageName,
        appUid = Process.myUid(),
    )
    val sessionCommandsBuilder = MediaSession.ConnectionResult.DEFAULT_SESSION_AND_LIBRARY_COMMANDS
        .buildUpon()
        .add(SessionCommand(AudiobookMediaService.CMD_REWIND, Bundle.EMPTY))
        .add(SessionCommand(AudiobookMediaService.CMD_FORWARD, Bundle.EMPTY))
        .add(SessionCommand(AudiobookMediaService.CMD_PREV_CHAPTER, Bundle.EMPTY))
        .add(SessionCommand(AudiobookMediaService.CMD_NEXT_CHAPTER, Bundle.EMPTY))
        .add(SessionCommand(AudiobookMediaService.CMD_CYCLE_SPEED, Bundle.EMPTY))

    if (isInternalController) {
        sessionCommandsBuilder
            .add(SessionCommand(AudiobookMediaService.CMD_PLAY_BOOK, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_PREV_TRACK, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_NEXT_TRACK, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_SEEK_OVERALL, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_SEEK_TRACK, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_SELECT_TRACK, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_SELECT_CHAPTER, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_JUMP_TO_BOOKMARK, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_RETURN_FROM_BOOKMARK, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_STAY_AT_BOOKMARK, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_JUMP_HISTORY_ENTRY, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_SKIP, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_SET_SPEED, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_SET_VOLUME_BOOST, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_SET_AUDIO_LEVELING, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_SET_DRC_ENABLED, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_SET_AUDIO_EQ, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_RESET_BOOK_AUDIO_OVERRIDE, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_SET_SLEEP_MINUTES, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_SET_SLEEP_SECONDS, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_SET_SLEEP_EOC, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_UPDATE_PREFS, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_PLAY_TONE_PREVIEW, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_CLOSE_PLAYER, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_DISMISS_BOOKS_WITHOUT_SYNC, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_RESTORE_MINI_PLAYER, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_RESUME_LAST, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_MEDIA_KEY, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_REFRESH_BOOK_METADATA, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_TOGGLE_PLAY, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_SYNC_REMOTE_PROGRESS, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_APPLY_REMOTE_PROGRESS, Bundle.EMPTY))
    }

    return MediaSession.ConnectionResult.AcceptedResultBuilder(session, controller)
        .setAvailablePlayerCommands(AudiobookMediaService.buildAvailablePlayerCommands(isInternalController))
        .setAvailableSessionCommands(sessionCommandsBuilder.build())
        .setMediaButtonPreferences(buildMediaButtonPreferences())
        .build()
}

internal fun AudiobookMediaService.createSessionCallback(): MediaLibrarySession.Callback {
    val service = this
    return object : MediaLibrarySession.Callback {

        override fun onConnect(
            session: MediaSession,
            controller: MediaSession.ControllerInfo,
        ): MediaSession.ConnectionResult = service.buildConnectionResult(session, controller)

        override fun onCustomCommand(
            session: MediaSession,
            controller: MediaSession.ControllerInfo,
            customCommand: SessionCommand,
            args: Bundle,
        ): ListenableFuture<SessionResult> {
            val isInternalController = isInternalMediaController(
                controllerPackage = controller.packageName,
                controllerUid = controller.uid,
                appPackage = packageName,
                appUid = android.os.Process.myUid(),
            )
            if (!isCustomCommandAllowedForController(customCommand.customAction, isInternalController)) {
                return Futures.immediateFuture(SessionResult(SessionError.ERROR_PERMISSION_DENIED))
            }
            when (customCommand.customAction) {
                AudiobookMediaService.CMD_REWIND -> {
                    val rewindSec = app.serverConfigStore.rewindSec.toDouble()
                    if (activeBook != null) {
                        skipBy(-rewindSec)
                        WidgetUpdater.requestUpdate(service)
                    } else {
                        val last = app.serverConfigStore.lastPlayed
                        if (last != null) {
                            return serviceScope.future {
                                loadAndPlayBook(
                                    bookId = last.bookId,
                                    autoplay = false,
                                    fallbackTrackId = last.trackId,
                                    fallbackPositionSec = last.positionSec,
                                    versionId = last.activeVersionId,
                                )
                                skipBy(-rewindSec)
                                WidgetUpdater.requestUpdate(service)
                                SessionResult(SessionResult.RESULT_SUCCESS)
                            }
                        }
                    }
                }

                AudiobookMediaService.CMD_FORWARD -> skipBy(app.serverConfigStore.forwardSec.toDouble())

                AudiobookMediaService.CMD_PREV_CHAPTER -> prevChapter()

                AudiobookMediaService.CMD_NEXT_CHAPTER -> nextChapter()

                AudiobookMediaService.CMD_PREV_TRACK -> prevTrack()

                AudiobookMediaService.CMD_NEXT_TRACK -> nextTrack()

                AudiobookMediaService.CMD_CYCLE_SPEED -> cycleSpeed()

                AudiobookMediaService.CMD_SKIP -> skipBy(args.getDouble(AudiobookMediaService.ARG_DELTA_SEC, 0.0))

                AudiobookMediaService.CMD_SEEK_TRACK -> {
                    recordPositionHistory("seek")
                    seekToTrackAndPosition(player.currentMediaItemIndex, args.getDouble(AudiobookMediaService.ARG_POSITION_SEC, 0.0))
                }

                AudiobookMediaService.CMD_SEEK_OVERALL -> seekOverall(args.getDouble(AudiobookMediaService.ARG_POSITION_SEC, 0.0))

                AudiobookMediaService.CMD_SELECT_TRACK -> {
                    val idx = args.getInt(AudiobookMediaService.ARG_TRACK_INDEX, 0)
                    val startSec = args.getDouble(AudiobookMediaService.ARG_POSITION_SEC, 0.0)
                    val autoplay = args.getBoolean(AudiobookMediaService.ARG_AUTOPLAY, true)
                    recordPositionHistory("chapter")
                    seekToTrackAndPosition(idx, startSec, autoplay)
                }

                AudiobookMediaService.CMD_SELECT_CHAPTER -> {
                    val chId = args.getString(AudiobookMediaService.ARG_CHAPTER_ID)
                    val autoplay = args.getBoolean(AudiobookMediaService.ARG_AUTOPLAY, true)
                    val ch = timeline.chapters.firstOrNull { it.id == chId }
                    if (ch != null) {
                        recordPositionHistory("chapter")
                        seekToTrackAndPosition(ch.trackIndex, ch.trackStartSec, autoplay)
                    }
                }

                AudiobookMediaService.CMD_JUMP_HISTORY_ENTRY -> {
                    val trackId = args.getString(AudiobookMediaService.ARG_TRACK_ID)?.takeIf { it.isNotBlank() }
                    val posSec = args.getDouble(AudiobookMediaService.ARG_POSITION_SEC, 0.0)
                    jumpToHistoryEntry(trackId, posSec)
                }

                AudiobookMediaService.CMD_JUMP_TO_BOOKMARK -> {
                    val idx = args.getInt(AudiobookMediaService.ARG_TRACK_INDEX, 0)
                    val posSec = args.getDouble(AudiobookMediaService.ARG_POSITION_SEC, 0.0)
                    val title = args.getString(AudiobookMediaService.ARG_BOOKMARK_TITLE)?.takeIf { it.isNotBlank() }
                    val autoplay = args.getBoolean(AudiobookMediaService.ARG_AUTOPLAY, true)
                    jumpToBookmark(idx, posSec, title, autoplay)
                }

                AudiobookMediaService.CMD_RETURN_FROM_BOOKMARK -> returnFromBookmark()

                AudiobookMediaService.CMD_STAY_AT_BOOKMARK -> stayAtBookmarkPosition()

                AudiobookMediaService.CMD_SET_SPEED -> setPlaybackRate(args.getFloat(AudiobookMediaService.ARG_SPEED, 1.0f))

                AudiobookMediaService.CMD_SET_VOLUME_BOOST -> setVolumeBoostDb(args.getInt(AudiobookMediaService.ARG_VOLUME_BOOST_DB, 0))

                AudiobookMediaService.CMD_SET_AUDIO_LEVELING -> {
                    val lufs = args.getDouble(AudiobookMediaService.ARG_BOOK_LOUDNESS_LUFS, Double.NaN)
                    setAudioLeveling(
                        autoNormalizeEnabled = args.getBoolean(AudiobookMediaService.ARG_AUTO_NORMALIZE, true),
                        bookLoudnessLufs = if (lufs.isFinite()) lufs else null,
                    )
                }

                AudiobookMediaService.CMD_SET_DRC_ENABLED -> setDrcEnabled(args.getBoolean(AudiobookMediaService.ARG_DRC_ENABLED, false))

                AudiobookMediaService.CMD_SET_AUDIO_EQ -> setAudioEq(
                    args.getString(AudiobookMediaService.ARG_EQ_PRESET, "off") ?: "off",
                    args.getString(AudiobookMediaService.ARG_EQ_BANDS_JSON, "[0,0,0,0,0]") ?: "[0,0,0,0,0]",
                )

                AudiobookMediaService.CMD_RESET_BOOK_AUDIO_OVERRIDE -> {
                    val field = args.getString(AudiobookMediaService.ARG_OVERRIDE_FIELD)?.takeIf { it.isNotBlank() }
                    if (field != null) {
                        resetBookAudioOverride(field)
                    }
                }

                AudiobookMediaService.CMD_SET_SLEEP_MINUTES -> {
                    val mins = args.getInt(AudiobookMediaService.ARG_MINUTES, 0)
                    if (mins > 0) {
                        val clamped = mins.coerceIn(1, 720)
                        app.serverConfigStore.sleepTimerKind = "minutes"
                        app.serverConfigStore.sleepTimerMinutes = clamped
                        app.serverConfigStore.sleepTimerDurationSec = clamped * 60
                        sleepTimer.setMinutes(clamped, player.isPlaying)
                        reportPlaybackEvent("sleep_timer_set", sleepTimerLabel = "$clamped min")
                    } else {
                        app.serverConfigStore.sleepTimerKind = "off"
                        app.serverConfigStore.sleepTimerMinutes = null
                        app.serverConfigStore.sleepTimerDurationSec = null
                        sleepTimer.setOff()
                        reportPlaybackEvent("sleep_timer_cancelled")
                    }
                    if (sleepFadeMultiplier != 1.0f) {
                        sleepFadeMultiplier = 1.0f
                        applyEffectivePlayerVolume()
                    }
                    updateShakeDetectorState()
                    emitSnapshot()
                }

                AudiobookMediaService.CMD_SET_SLEEP_SECONDS -> {
                    val secs = args.getInt(AudiobookMediaService.ARG_SECONDS, 0)
                    if (secs > 0) {
                        val clamped = secs.coerceIn(1, 720 * 60)
                        app.serverConfigStore.sleepTimerKind = "minutes"
                        app.serverConfigStore.sleepTimerMinutes = ((clamped + 30) / 60).coerceIn(1, 720)
                        app.serverConfigStore.sleepTimerDurationSec = clamped
                        sleepTimer.setSeconds(clamped, player.isPlaying)
                        reportPlaybackEvent(
                            "sleep_timer_set",
                            sleepTimerLabel = formatSleepDurationShort(clamped),
                        )
                    } else {
                        app.serverConfigStore.sleepTimerKind = "off"
                        app.serverConfigStore.sleepTimerMinutes = null
                        app.serverConfigStore.sleepTimerDurationSec = null
                        sleepTimer.setOff()
                        reportPlaybackEvent("sleep_timer_cancelled")
                    }
                    if (sleepFadeMultiplier != 1.0f) {
                        sleepFadeMultiplier = 1.0f
                        applyEffectivePlayerVolume()
                    }
                    updateShakeDetectorState()
                    emitSnapshot()
                }

                AudiobookMediaService.CMD_SET_SLEEP_EOC -> {
                    app.serverConfigStore.sleepTimerKind = "end_of_chapter"
                    app.serverConfigStore.sleepTimerMinutes = null
                    app.serverConfigStore.sleepTimerDurationSec = null
                    sleepTimer.setEndOfChapter(currentActiveChapterId())
                    reportPlaybackEvent("sleep_timer_set", sleepTimerLabel = "End of chapter")
                    if (sleepFadeMultiplier != 1.0f) {
                        sleepFadeMultiplier = 1.0f
                        applyEffectivePlayerVolume()
                    }
                    updateShakeDetectorState()
                    emitSnapshot()
                }

                AudiobookMediaService.CMD_UPDATE_PREFS -> {
                    activeBook?.id?.let { applyResolvedBookAudioSettings(it) }
                    if (!app.serverConfigStore.sleepTimerFadeOutEnabled && sleepFadeMultiplier != 1.0f) {
                        sleepFadeMultiplier = 1.0f
                        applyEffectivePlayerVolume()
                    }
                    shakeDetector.setIntensity(app.serverConfigStore.shakeToResetIntensity)
                    updateShakeDetectorState()
                    session.setMediaButtonPreferences(buildMediaButtonPreferences())
                    emitSnapshot()
                    notifyBrowseTreeChanged()
                    WidgetUpdater.requestUpdate(service)
                }

                AudiobookMediaService.CMD_PLAY_TONE_PREVIEW -> {
                    val event = ToneEvent.fromKey(args.getString(AudiobookMediaService.ARG_TONE_EVENT))
                    val presetKey = args.getString(AudiobookMediaService.ARG_TONE_PRESET)
                    val loudness = args.getInt(AudiobookMediaService.ARG_TONE_PREVIEW_LOUDNESS, 80)
                    val duckPercent = args.getInt(AudiobookMediaService.ARG_TONE_PREVIEW_DUCK_PERCENT, 0)
                    playToneWithDucking(
                        event = event,
                        presetKey = presetKey,
                        loudnessPercent = loudness,
                        duckPercent = duckPercent,
                    )
                }

                AudiobookMediaService.CMD_CLOSE_PLAYER -> {
                    val preserveMiniPlayerState = args.getBoolean(AudiobookMediaService.ARG_PRESERVE_MINI_PLAYER_STATE, false)
                    val skipSync = args.getBoolean(AudiobookMediaService.ARG_SKIP_SYNC, false)
                    if (!preserveMiniPlayerState) {
                        app.serverConfigStore.miniPlayerOpen = false
                    }
                    loadBookGeneration.incrementAndGet()
                    cancelPendingSyncAndResume()
                    cancelRecovery()
                    if (skipSync) {
                        progressSync.discardSession()
                    } else {
                        flushProgressAndSession(forceSession = true, clearSession = true, requireActiveOrDirty = true)
                    }
                    searchCache.clear()
                    bookmarkReturnState = null
                    activeBook = null
                    timeline = BookTimeline(emptyList(), emptyList(), 0.0, emptyList())
                    lastValidTrackIndex = null
                    lastValidPositionSec = null
                    localProgressUpdatedAtMs = null
                    hasUnsyncedLocalChange = false
                    lastPausedAtMs = null
                    manualSeekSincePause = false
                    player.stop()
                    player.clearMediaItems()
                    sleepTimer.syncActiveChapter(null)
                    sleepTimer.onPlayStateChanged(false)
                    sleepFadeMultiplier = 1.0f
                    applyEffectivePlayerVolume()
                    updateShakeDetectorState()
                    emitSnapshot()
                    notifyBrowseTreeChanged()
                    WidgetUpdater.requestUpdate(service)
                }

                AudiobookMediaService.CMD_DISMISS_BOOKS_WITHOUT_SYNC -> {
                    val rawJson = args.getString(AudiobookMediaService.ARG_BOOK_IDS_JSON)
                    if (!rawJson.isNullOrBlank()) {
                        val bookIds = runCatching {
                            json.decodeFromString<List<String>>(rawJson)
                        }.getOrNull()
                            ?.map { it.trim() }
                            ?.filter { it.isNotEmpty() }
                            ?.toSet()
                            .orEmpty()
                        if (bookIds.isNotEmpty()) {
                            dismissBooksWithoutSync(bookIds)
                        }
                    }
                }

                AudiobookMediaService.CMD_RESTORE_MINI_PLAYER -> {
                    if (activeBook == null && app.serverConfigStore.miniPlayerOpen) {
                        val last = app.serverConfigStore.lastPlayed
                        if (last != null) {
                            serviceScope.launch {
                                loadAndPlayBook(
                                    bookId = last.bookId,
                                    autoplay = false,
                                    fallbackTrackId = last.trackId,
                                    fallbackPositionSec = last.positionSec,
                                    onlyIfIdle = true,
                                    versionId = last.activeVersionId,
                                )
                            }
                        }
                    }
                }

                AudiobookMediaService.CMD_TOGGLE_PLAY -> {
                    if (shouldPauseOnTogglePlay(activeBook != null, isResuming, player.isPlaying, player.playWhenReady, player.playbackState)) {
                        pausePlayback()
                    } else {
                        resumePlayback()
                    }
                }

                AudiobookMediaService.CMD_SYNC_REMOTE_PROGRESS -> syncActiveBookFromServer()

                AudiobookMediaService.CMD_APPLY_REMOTE_PROGRESS -> {
                    val rawJson = args.getString(AudiobookMediaService.ARG_PROGRESS_JSON)
                    if (!rawJson.isNullOrBlank()) {
                        runCatching { json.decodeFromString<ProgressDto>(rawJson) }.getOrNull()?.let {
                            applyRemoteProgressToPausedPlayer(it)
                        }
                    }
                }

                AudiobookMediaService.CMD_PLAY_BOOK -> {
                    val bookId = args.getString(AudiobookMediaService.ARG_BOOK_ID)
                    val trackId = args.getString(AudiobookMediaService.ARG_TRACK_ID)
                    val pos = if (args.containsKey(AudiobookMediaService.ARG_POSITION_SEC)) args.getDouble(AudiobookMediaService.ARG_POSITION_SEC) else null
                    val autoplay = args.getBoolean(AudiobookMediaService.ARG_AUTOPLAY, true)
                    val versionId = args.getString(AudiobookMediaService.ARG_VERSION_ID)?.takeIf { it.isNotBlank() }
                    if (!bookId.isNullOrBlank()) {
                        serviceScope.launch { loadAndPlayBook(bookId, trackId, pos, autoplay, versionId = versionId) }
                    }
                }

                AudiobookMediaService.CMD_RESUME_LAST -> {
                    if (activeBook != null) {
                        if (isResuming || computeWidgetIsPlaying(true, player.isPlaying, player.playWhenReady, player.playbackState)) {
                            pausePlayback()
                        } else {
                            return serviceScope.future {
                                resumePlayback()
                                resumeJob?.join()
                                SessionResult(SessionResult.RESULT_SUCCESS)
                            }
                        }
                    } else {
                        val last = app.serverConfigStore.lastPlayed
                        if (last != null) {
                            return serviceScope.future {
                                loadAndPlayBook(
                                    bookId = last.bookId,
                                    autoplay = true,
                                    fallbackTrackId = last.trackId,
                                    fallbackPositionSec = last.positionSec,
                                    versionId = last.activeVersionId,
                                )
                                SessionResult(SessionResult.RESULT_SUCCESS)
                            }
                        }
                    }
                }

                AudiobookMediaService.CMD_MEDIA_KEY -> {
                    val keyEvent = BundleCompat.getParcelable(args, AudiobookMediaService.ARG_KEY_EVENT, KeyEvent::class.java)
                    if (keyEvent != null) {
                        handleMediaKeyEvent(keyEvent)
                    }
                }

                AudiobookMediaService.CMD_REFRESH_BOOK_METADATA -> {
                    val bookId = args.getString(AudiobookMediaService.ARG_BOOK_ID)?.takeIf { it.isNotBlank() }
                    val coverChanged = args.getBoolean(AudiobookMediaService.ARG_COVER_CHANGED, false)
                    if (bookId != null) {
                        refreshBookMetadata(bookId, coverChanged)
                    }
                }
            }
            return Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
        }

        override fun onMediaButtonEvent(
            session: MediaSession,
            controllerInfo: MediaSession.ControllerInfo,
            intent: Intent,
        ): Boolean {
            val keyEvent = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_KEY_EVENT, KeyEvent::class.java)
                ?: return super.onMediaButtonEvent(session, controllerInfo, intent)

            if (handleMediaKeyEvent(keyEvent)) {
                return true
            }
            return super.onMediaButtonEvent(session, controllerInfo, intent)
        }

        private fun grantCoverPermissions(
            controller: MediaSession.ControllerInfo,
            items: List<MediaItem>,
        ) {
            val targetPackage = controller.packageName
            if (targetPackage.isBlank() || targetPackage == packageName) return
            for (item in items) {
                val uri = item.mediaMetadata.artworkUri ?: continue
                if (uri.scheme == "content") {
                    runCatching {
                        grantUriPermission(targetPackage, uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    }
                }
            }
        }

        private fun scopedSearchKey(query: String): String {
            val serverId = app.serverConfigStore.activeServerId ?: ServerConfigStore.DEFAULT_SERVER_ID
            return "$serverId|$query"
        }

        override fun onGetLibraryRoot(
            session: MediaLibrarySession,
            browser: MediaSession.ControllerInfo,
            params: LibraryParams?,
        ): ListenableFuture<LibraryResult<MediaItem>> {
            val mergedParams = LibraryParams.Builder()
                .setOffline(params?.isOffline == true)
                .setRecent(params?.isRecent == true)
                .setSuggested(params?.isSuggested == true)
                .setExtras(browseTree.buildRootExtras(params?.extras))
                .build()
            return Futures.immediateFuture(LibraryResult.ofItem(browseTree.getRootItem(), mergedParams))
        }

        override fun onGetItem(
            session: MediaLibrarySession,
            browser: MediaSession.ControllerInfo,
            mediaId: String,
        ): ListenableFuture<LibraryResult<MediaItem>> = serviceScope.future {
            val item = suspendRunCatching { browseTree.getItem(mediaId) }.getOrNull()
            if (item != null) {
                grantCoverPermissions(browser, listOf(item))
                LibraryResult.ofItem(item, null)
            } else {
                LibraryResult.ofError(SessionError.ERROR_BAD_VALUE)
            }
        }

        override fun onGetChildren(
            session: MediaLibrarySession,
            browser: MediaSession.ControllerInfo,
            parentId: String,
            page: Int,
            pageSize: Int,
            params: LibraryParams?,
        ): ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> = serviceScope.future {
            val result = suspendRunCatching { browseTree.getChildren(parentId, page, pageSize) }
            result.fold(
                onSuccess = { items ->
                    grantCoverPermissions(browser, items)
                    LibraryResult.ofItemList(ImmutableList.copyOf(items), params)
                },
                onFailure = { err ->
                    val code = if (err is AuthExpiredException) {
                        SessionError.ERROR_SESSION_AUTHENTICATION_EXPIRED
                    } else {
                        SessionError.ERROR_IO
                    }
                    LibraryResult.ofError(code)
                },
            )
        }

        override fun onSearch(
            session: MediaLibrarySession,
            browser: MediaSession.ControllerInfo,
            query: String,
            params: LibraryParams?,
        ): ListenableFuture<LibraryResult<Void>> {
            val normalizedQuery = query.trim().lowercase()
            return serviceScope.future {
                suspendRunCatching { browseTree.search(query) }.fold(
                    onSuccess = { results ->
                        searchCache[scopedSearchKey(normalizedQuery)] = results
                        session.notifySearchResultChanged(browser, query, results.size, params)
                        LibraryResult.ofVoid()
                    },
                    onFailure = { err ->
                        if (err is AuthExpiredException) {
                            LibraryResult.ofError(SessionError.ERROR_SESSION_AUTHENTICATION_EXPIRED)
                        } else {
                            searchCache[scopedSearchKey(normalizedQuery)] = emptyList()
                            session.notifySearchResultChanged(browser, query, 0, params)
                            LibraryResult.ofVoid()
                        }
                    },
                )
            }
        }

        override fun onGetSearchResult(
            session: MediaLibrarySession,
            browser: MediaSession.ControllerInfo,
            query: String,
            page: Int,
            pageSize: Int,
            params: LibraryParams?,
        ): ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> {
            val cacheKey = scopedSearchKey(query.trim().lowercase())
            val cached = searchCache[cacheKey]
            if (cached != null) {
                val paged = AutoBrowseTree.slicePage(cached, page, pageSize)
                grantCoverPermissions(browser, paged)
                return Futures.immediateFuture(LibraryResult.ofItemList(ImmutableList.copyOf(paged), params))
            }
            return serviceScope.future {
                suspendRunCatching { browseTree.search(query) }.fold(
                    onSuccess = { results ->
                        searchCache[cacheKey] = results
                        val paged = AutoBrowseTree.slicePage(results, page, pageSize)
                        grantCoverPermissions(browser, paged)
                        LibraryResult.ofItemList(ImmutableList.copyOf(paged), params)
                    },
                    onFailure = { err ->
                        if (err is AuthExpiredException) {
                            LibraryResult.ofError(SessionError.ERROR_SESSION_AUTHENTICATION_EXPIRED)
                        } else {
                            LibraryResult.ofItemList(ImmutableList.of(), params)
                        }
                    },
                )
            }
        }

        override fun onSetMediaItems(
            mediaSession: MediaSession,
            controller: MediaSession.ControllerInfo,
            mediaItems: MutableList<MediaItem>,
            startIndex: Int,
            startPositionMs: Long,
        ): ListenableFuture<MediaSession.MediaItemsWithStartPosition> {
            val first = mediaItems.firstOrNull() ?: return super.onSetMediaItems(
                mediaSession,
                controller,
                mediaItems,
                startIndex,
                startPositionMs
            )
            return serviceScope.future {
                val rawId = first.mediaId
                val bookId = if (rawId.isNotBlank()) {
                    AutoBrowseTree.extractBookId(rawId)
                } else {
                    val voiceQuery = first.requestMetadata.searchQuery?.trim().orEmpty()
                    if (voiceQuery.isNotEmpty()) {
                        val match = suspendRunCatching { browseTree.search(voiceQuery).firstOrNull() }.getOrNull()
                        match?.mediaId?.let { AutoBrowseTree.extractBookId(it) }.orEmpty()
                    } else {
                        ""
                    }
                }
                if (bookId.isBlank()) {
                    throw IllegalStateException("Unable to resolve audiobook for request")
                }
                if (!AutoBrowseTree.isValidStrictEntityId(bookId)) {
                    throw IllegalArgumentException("Invalid book ID")
                }
                val plan = prepareAndLoadBook(bookId, autoplay = true, applyToPlayer = false)
                    ?: throw IllegalStateException("Unable to load audiobook $bookId")
                grantCoverPermissions(controller, plan.mediaItems)
                MediaSession.MediaItemsWithStartPosition(
                    plan.mediaItems,
                    plan.startIndex,
                    plan.startPositionMs,
                )
            }
        }

        override fun onPlaybackResumption(
            mediaSession: MediaSession,
            controller: MediaSession.ControllerInfo,
            isForPlayback: Boolean,
        ): ListenableFuture<MediaSession.MediaItemsWithStartPosition> {
            val last = app.serverConfigStore.lastPlayed
                ?: return Futures.immediateFailedFuture(IllegalStateException("No last played book"))
            return serviceScope.future {
                val plan = if (isForPlayback) {
                    prepareAndLoadBook(
                        bookId = last.bookId,
                        autoplay = true,
                        fallbackTrackId = last.trackId,
                        fallbackPositionSec = last.positionSec,
                        applyToPlayer = false,
                        versionId = last.activeVersionId,
                    )
                } else {
                    buildResumptionPreviewPlan(
                        bookId = last.bookId,
                        fallbackTrackId = last.trackId,
                        fallbackPositionSec = last.positionSec,
                        versionId = last.activeVersionId,
                    )
                } ?: throw IllegalStateException("Unable to resume audiobook ${last.bookId}")
                grantCoverPermissions(controller, plan.mediaItems)
                MediaSession.MediaItemsWithStartPosition(
                    plan.mediaItems,
                    plan.startIndex,
                    plan.startPositionMs,
                )
            }
        }
    }
}

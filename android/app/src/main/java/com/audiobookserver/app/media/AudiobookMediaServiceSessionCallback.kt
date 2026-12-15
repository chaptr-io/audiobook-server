package com.audiobookserver.app.media

import com.audiobookserver.app.data.suspendRunCatching

import android.app.PendingIntent
import android.media.audiofx.Equalizer
import android.media.audiofx.LoudnessEnhancer
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import android.util.Log
import android.view.KeyEvent
import androidx.annotation.OptIn
import androidx.core.content.IntentCompat
import androidx.core.os.BundleCompat
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.ForwardingPlayer
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy
import androidx.media3.session.CommandButton
import androidx.media3.session.LibraryResult
import androidx.media3.session.MediaLibraryService
import androidx.media3.session.MediaSession
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionResult
import com.audiobookserver.app.AudiobookApplication
import com.audiobookserver.app.R
import com.audiobookserver.app.data.ApiHttpException
import com.audiobookserver.app.data.BookDetailDto
import com.audiobookserver.app.data.CoverContentProvider
import com.audiobookserver.app.data.DownloadSyncHelper
import com.audiobookserver.app.data.LastPlayedSnapshot
import com.audiobookserver.app.data.NativePlayerStateSnapshot
import com.audiobookserver.app.data.OfflineSyncStore
import com.audiobookserver.app.data.ProgressDto
import com.audiobookserver.app.data.UpsertProgressRequest
import com.audiobookserver.app.data.UpsertProgressResponse
import com.audiobookserver.app.ui.MainActivity
import com.audiobookserver.app.widget.WidgetUpdater
import com.google.common.collect.ImmutableList
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.guava.future
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import java.io.File
import java.io.IOException
import java.time.Instant
import kotlin.math.max
import kotlin.math.min
import androidx.media3.session.MediaLibraryService.LibraryParams
import androidx.media3.session.MediaLibraryService.MediaLibrarySession

internal fun AudiobookMediaService.handleMediaKeyEvent(keyEvent: KeyEvent): Boolean {
    val action = AudiobookMediaService.resolveMediaKeyAction(keyEvent.keyCode)
    if (action == null || activeBook == null) {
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
        AudiobookMediaService.MediaKeyAction.NEXT_CHAPTER -> nextChapter()
        AudiobookMediaService.MediaKeyAction.FORWARD -> skipBy(app.serverConfigStore.forwardSec.toDouble())
        AudiobookMediaService.MediaKeyAction.REWIND -> skipBy(-app.serverConfigStore.rewindSec.toDouble())
        AudiobookMediaService.MediaKeyAction.STOP -> pausePlayback("pause_media_button")
    }
    return true
}


internal fun AudiobookMediaService.createSessionCallback(): MediaLibrarySession.Callback {
    val service = this
    return object : MediaLibrarySession.Callback {

    override fun onConnect(
        session: MediaSession,
        controller: MediaSession.ControllerInfo,
    ): MediaSession.ConnectionResult {
        val sessionCommands = MediaSession.ConnectionResult.DEFAULT_SESSION_AND_LIBRARY_COMMANDS
            .buildUpon()
            .add(SessionCommand(AudiobookMediaService.CMD_REWIND, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_FORWARD, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_PREV_CHAPTER, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_NEXT_CHAPTER, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_CYCLE_SPEED, Bundle.EMPTY))
            .add(SessionCommand(AudiobookMediaService.CMD_PLAY_BOOK, Bundle.EMPTY))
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
            .build()

        val isInternalController = controller.packageName == packageName
        return MediaSession.ConnectionResult.AcceptedResultBuilder(session, controller)
            .setAvailablePlayerCommands(AudiobookMediaService.buildAvailablePlayerCommands(isInternalController))
            .setAvailableSessionCommands(sessionCommands)
            .setMediaButtonPreferences(buildMediaButtonPreferences())
            .build()
    }

    override fun onCustomCommand(
        session: MediaSession,
        controller: MediaSession.ControllerInfo,
        customCommand: SessionCommand,
        args: Bundle,
    ): ListenableFuture<SessionResult> {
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
                updateShakeDetectorState()
                emitSnapshot()
            }
            AudiobookMediaService.CMD_SET_SLEEP_EOC -> {
                app.serverConfigStore.sleepTimerKind = "end_of_chapter"
                app.serverConfigStore.sleepTimerMinutes = null
                app.serverConfigStore.sleepTimerDurationSec = null
                sleepTimer.setEndOfChapter(currentActiveChapterId())
                reportPlaybackEvent("sleep_timer_set", sleepTimerLabel = "End of chapter")
                updateShakeDetectorState()
                emitSnapshot()
            }
            AudiobookMediaService.CMD_UPDATE_PREFS -> {
                shakeDetector.setIntensity(app.serverConfigStore.shakeToResetIntensity)
                updateShakeDetectorState()
                session.setMediaButtonPreferences(buildMediaButtonPreferences())
                emitSnapshot()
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
                if (!preserveMiniPlayerState) {
                    app.serverConfigStore.miniPlayerOpen = false
                }
                cancelPendingSyncAndResume()
                cancelRecovery()
                flushProgressAndSession(forceSession = true, clearSession = true, requireActiveOrDirty = true)
                searchCache.clear()
                activeBook = null
                timeline = BookTimeline(emptyList(), emptyList(), 0.0, emptyList())
                lastValidTrackIndex = null
                lastValidPositionSec = null
                localProgressUpdatedAtMs = null
                hasUnsyncedLocalChange = false
                player.stop()
                player.clearMediaItems()
                sleepTimer.onPlayStateChanged(false)
                sleepFadeMultiplier = 1.0f
                applyEffectivePlayerVolume()
                updateShakeDetectorState()
                emitSnapshot()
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
                if (!bookId.isNullOrBlank()) {
                    serviceScope.launch { loadAndPlayBook(bookId, trackId, pos, autoplay) }
                }
            }
            AudiobookMediaService.CMD_RESUME_LAST -> {
                if (activeBook != null) {
                    if (isResuming || computeWidgetIsPlaying(true, player.isPlaying, player.playWhenReady, player.playbackState)) {
                        pausePlayback()
                    } else {
                        resumePlayback()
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

    override fun onGetLibraryRoot(
        session: MediaLibrarySession,
        browser: MediaSession.ControllerInfo,
        params: LibraryParams?,
    ): ListenableFuture<LibraryResult<MediaItem>> {
        return Futures.immediateFuture(LibraryResult.ofItem(browseTree.getRootItem(), params))
    }

    override fun onGetChildren(
        session: MediaLibrarySession,
        browser: MediaSession.ControllerInfo,
        parentId: String,
        page: Int,
        pageSize: Int,
        params: LibraryParams?,
    ): ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> {
        return serviceScope.future {
            val items = suspendRunCatching { browseTree.getChildren(parentId) }.getOrDefault(emptyList())
            LibraryResult.ofItemList(ImmutableList.copyOf(items), params)
        }
    }

    override fun onSearch(
        session: MediaLibrarySession,
        browser: MediaSession.ControllerInfo,
        query: String,
        params: LibraryParams?,
    ): ListenableFuture<LibraryResult<Void>> {
        return serviceScope.future {
            val results = suspendRunCatching { browseTree.search(query) }.getOrDefault(emptyList())
            searchCache[query] = results
            session.notifySearchResultChanged(browser, query, results.size, params)
            LibraryResult.ofVoid()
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
        val cached = searchCache[query]
        if (cached != null) {
            return Futures.immediateFuture(LibraryResult.ofItemList(ImmutableList.copyOf(cached), params))
        }
        return serviceScope.future {
            val results = suspendRunCatching { browseTree.search(query) }.getOrDefault(emptyList())
            LibraryResult.ofItemList(ImmutableList.copyOf(results), params)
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
            mediaSession, controller, mediaItems, startIndex, startPositionMs
        )
        val bookId = AutoBrowseTree.extractBookId(first.mediaId)
        return serviceScope.future {
            loadAndPlayBook(bookId, autoplay = true)
            MediaSession.MediaItemsWithStartPosition(
                List(player.mediaItemCount) { idx -> player.getMediaItemAt(idx) },
                player.currentMediaItemIndex,
                player.currentPosition,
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
            loadAndPlayBook(
                bookId = last.bookId,
                autoplay = isForPlayback,
                fallbackTrackId = last.trackId,
                fallbackPositionSec = last.positionSec,
            )
            MediaSession.MediaItemsWithStartPosition(
                player.currentTimeline.let {
                    List(player.mediaItemCount) { idx -> player.getMediaItemAt(idx) }
                },
                player.currentMediaItemIndex,
                player.currentPosition,
            )
        }
    }
}
}

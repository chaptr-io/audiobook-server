package com.audiobookserver.app.media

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

data class WidgetPlaybackState(
    val bookId: String? = null,
    val isPlaying: Boolean = false,
)

fun computeEffectiveIsPlaying(
    hasActiveBook: Boolean,
    isPlaying: Boolean,
    playWhenReady: Boolean,
    playbackState: Int,
): Boolean {
    if (!hasActiveBook) return false
    return isPlaying || (playWhenReady && playbackState == Player.STATE_BUFFERING)
}

fun computeWidgetIsPlaying(
    hasActiveBook: Boolean,
    isPlaying: Boolean,
    playWhenReady: Boolean,
    playbackState: Int,
): Boolean = computeEffectiveIsPlaying(hasActiveBook, isPlaying, playWhenReady, playbackState)

fun shouldPauseOnTogglePlay(
    hasActiveBook: Boolean,
    isResuming: Boolean,
    isPlaying: Boolean,
    playWhenReady: Boolean,
    playbackState: Int,
): Boolean = isResuming || computeEffectiveIsPlaying(hasActiveBook, isPlaying, playWhenReady, playbackState)

@OptIn(UnstableApi::class)
class AudiobookMediaService : MediaLibraryService() {

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    private lateinit var app: AudiobookApplication
    private lateinit var player: ExoPlayer
    private lateinit var session: MediaLibrarySession
    private lateinit var browseTree: AutoBrowseTree

    private val sleepTimer = SleepTimerController()
    private val progressSync = ProgressSyncManager()
    private val mediaButtonDetector = MediaButtonDoubleTapDetector()
    private val recoveryManager = PlaybackRecoveryManager()
    private lateinit var shakeDetector: AndroidShakeDetector
    private val tonePlayer = SleepTimerTonePlayer()
    private var toneDuckCount: Int = 0
    private val speechAudioProcessor = SpeechAudioProcessor()
    private var activeBookLoudnessLufs: Double? = null
    private var loudnessEnhancer: LoudnessEnhancer? = null
    private var loudnessEnhancerSessionId: Int = C.AUDIO_SESSION_ID_UNSET
    private var audioEqualizer: Equalizer? = null
    private var audioEqualizerSessionId: Int = C.AUDIO_SESSION_ID_UNSET
    private val json = Json { ignoreUnknownKeys = true }

    private data class BookmarkReturnState(
        val bookId: String,
        val trackIndex: Int,
        val positionSec: Double,
        val overallTimeSec: Double,
        val bookmarkTitle: String?,
    )

    private var bookmarkReturnState: BookmarkReturnState? = null
    private var activeBook: BookDetailDto? = null
        set(value) {
            field = value
            _sharedActiveBookFlow.value = value
        }
    private var timeline: BookTimeline = BookTimeline(emptyList(), emptyList(), 0.0, emptyList())
    private var lastValidTrackIndex: Int? = null
    private var lastValidPositionSec: Double? = null
    private var localProgressUpdatedAtMs: Long? = null
    private var hasUnsyncedLocalChange: Boolean = false
    private var isApplyingRemoteProgress: Boolean = false
    private var isResuming: Boolean = false
    private var playbackGeneration: Long = 0L
    private var tickerJob: Job? = null
    private var recoveryJob: Job? = null
    private var remoteSyncJob: Job? = null
    private var resumeJob: Job? = null
    private var connectivityManager: ConnectivityManager? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var networkRecoveryJob: Job? = null
    private var lastServerSyncMs: Long = 0L
    private var lastRemoteSyncCompletedMs: Long = 0L
    @Volatile
    private var lastServerUnreachableMs: Long = 0L

    private val searchCache = HashMap<String, List<MediaItem>>()

    override fun onCreate() {
        super.onCreate()
        app = application as AudiobookApplication
        browseTree = AutoBrowseTree(app.apiClient, app.downloadStore)
        connectivityManager = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager

        app.downloadManager.onDownloadDeleted = { deletedBookId ->
            serviceScope.launch(Dispatchers.Main.immediate) {
                switchActiveBookToStreaming(deletedBookId)
            }
        }
        app.downloadManager.onDownloadCompleted = { downloadedBookId ->
            serviceScope.launch(Dispatchers.Main.immediate) {
                switchActiveBookToLocal(downloadedBookId)
            }
        }

        val audioAttributes = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_SPEECH)
            .build()

        val loadControl = DefaultLoadControl.Builder()
            .setBufferDurationsMs(
                /* minBufferMs = */ 60_000,
                /* maxBufferMs = */ 150_000,
                /* bufferForPlaybackMs = */ 2_500,
                /* bufferForPlaybackAfterRebufferMs = */ 5_000,
            )
            .build()

        val renderersFactory = object : DefaultRenderersFactory(this) {
            override fun buildAudioSink(
                context: android.content.Context,
                enableFloatOutput: Boolean,
                enableAudioTrackPlaybackParams: Boolean,
            ): AudioSink {
                return DefaultAudioSink.Builder(context)
                    .setEnableFloatOutput(enableFloatOutput)
                    .setEnableAudioOutputPlaybackParameters(enableAudioTrackPlaybackParams)
                    .setAudioProcessors(arrayOf(speechAudioProcessor))
                    .build()
            }
        }

        player = ExoPlayer.Builder(this, renderersFactory)
            .setAudioAttributes(audioAttributes, true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .setLoadControl(loadControl)
            .setMediaSourceFactory(
                DefaultMediaSourceFactory(
                    DefaultDataSource.Factory(this, AuthenticatedDataSourceFactory(app.apiClient))
                ).setLoadErrorHandlingPolicy(DefaultLoadErrorHandlingPolicy(6))
            )
            .build()

        registerNetworkRecoveryCallback()

        shakeDetector = AndroidShakeDetector(this) {
            serviceScope.launch(Dispatchers.Main.immediate) {
                onShakeDetected()
            }
        }
        shakeDetector.setIntensity(app.serverConfigStore.shakeToResetIntensity)
        sleepTimer.restoreFromPreferences(
            kind = app.serverConfigStore.sleepTimerKind,
            minutes = app.serverConfigStore.sleepTimerMinutes,
            isCurrentlyPlaying = false,
            currentChapterId = null,
        )

        player.setPlaybackSpeed(app.serverConfigStore.playbackRate)
        applyVolumeBoost(app.serverConfigStore.volumeBoostDb)
        applyAudioEq(app.serverConfigStore.eqPreset, app.serverConfigStore.eqBandsJson)

        val launchIntent = MainActivity.createOpenExpandedPlayerIntent(this, bookId = null)
        val pendingIntent = PendingIntent.getActivity(
            this,
            0,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val sessionPlayer = object : ForwardingPlayer(player) {
            override fun play() {
                if (activeBook != null && !computeEffectiveIsPlaying(true, player.isPlaying, player.playWhenReady, player.playbackState)) {
                    resumePlayback()
                } else {
                    super.play()
                }
            }

            override fun setPlayWhenReady(playWhenReady: Boolean) {
                if (playWhenReady && activeBook != null && !computeEffectiveIsPlaying(true, player.isPlaying, player.playWhenReady, player.playbackState)) {
                    resumePlayback()
                } else if (!playWhenReady) {
                    pausePlayback()
                } else {
                    super.setPlayWhenReady(playWhenReady)
                }
            }

            override fun pause() {
                pausePlayback()
            }

            override fun getSeekBackIncrement(): Long = app.serverConfigStore.rewindSec * 1000L

            override fun getSeekForwardIncrement(): Long = app.serverConfigStore.forwardSec * 1000L

            override fun seekBack() {
                skipBy(-app.serverConfigStore.rewindSec.toDouble())
            }

            override fun seekForward() {
                skipBy(app.serverConfigStore.forwardSec.toDouble())
            }

            override fun seekToPrevious() {
                skipBy(-app.serverConfigStore.rewindSec.toDouble())
            }
        }

        session = MediaLibrarySession.Builder(this, sessionPlayer, SessionCallback())
            .setSessionActivity(pendingIntent)
            .setMediaButtonPreferences(buildMediaButtonPreferences())
            .build()

        player.addListener(PlayerListener())
        startTicker()
        refreshPreferencesFromServer()
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaLibrarySession = session

    override fun onDestroy() {
        app.downloadManager.onDownloadDeleted = null
        app.downloadManager.onDownloadCompleted = null
        shakeDetector.stop()
        cancelPendingSyncAndResume()
        tickerJob?.cancel()
        recoveryJob?.cancel()
        networkRecoveryJob?.cancel()
        networkRecoveryJob = null
        networkCallback?.let { cb ->
            runCatching { connectivityManager?.unregisterNetworkCallback(cb) }
        }
        networkCallback = null
        flushProgressAndSession(forceSession = true, clearSession = true, requireActiveOrDirty = true)
        activeBook = null
        timeline = BookTimeline(emptyList(), emptyList(), 0.0, emptyList())
        lastValidTrackIndex = null
        lastValidPositionSec = null
        localProgressUpdatedAtMs = null
        hasUnsyncedLocalChange = false
        releaseLoudnessEnhancer()
        releaseAudioEqualizer()
        session.release()
        player.release()
        _sharedStateFlow.value = NativePlayerStateSnapshot()
        _widgetPlaybackStateFlow.value = WidgetPlaybackState()
        WidgetUpdater.requestUpdate(this)
        serviceScope.cancel()
        super.onDestroy()
    }

    private fun recordValidPlaybackPosition(trackIndex: Int, positionSec: Double) {
        val book = activeBook ?: return
        if (book.tracks.isEmpty()) return
        lastValidTrackIndex = trackIndex.coerceIn(0, book.tracks.lastIndex)
        lastValidPositionSec = max(0.0, positionSec)
    }

    private fun scheduleNetworkRecovery(fromValidated: Boolean) {
        networkRecoveryJob?.cancel()
        networkRecoveryJob = serviceScope.launch {
            lastServerUnreachableMs = 0L
            delay(if (fromValidated) 400L else 900L)

            val remaining = withContext(Dispatchers.IO) {
                val rem = app.offlineSyncStore.flushAll(app.apiClient, app.downloadStore) { syncedBookId, response ->
                    serviceScope.launch(Dispatchers.Main.immediate) {
                        onServerProgressSynced(syncedBookId, response)
                    }
                }
                app.downloadManager.refreshSnapshot()
                app.downloadManager.retryFailedDownloads()
                rem
            }

            if (remaining > 0) {
                delay(3_000L)
                withContext(Dispatchers.IO) {
                    app.offlineSyncStore.flushAll(app.apiClient, app.downloadStore) { syncedBookId, response ->
                        serviceScope.launch(Dispatchers.Main.immediate) {
                            onServerProgressSynced(syncedBookId, response)
                        }
                    }
                    app.downloadManager.refreshSnapshot()
                }
            }

            if (activeBook != null && (player.playbackState == Player.STATE_IDLE || player.playbackState == Player.STATE_BUFFERING)) {
                val target = recoveryManager.consumeNetworkRecovery()
                if (target != null) {
                    recoveryJob?.cancel()
                    recoveryJob = null
                    Log.i(TAG, "Network available; attempting playback recovery")
                    executeRecovery(target)
                }
            } else if (activeBook != null && !player.isPlaying && !isResuming) {
                syncActiveBookFromServer()
            }
        }
    }

    private fun registerNetworkRecoveryCallback() {
        val cm = connectivityManager ?: return
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                scheduleNetworkRecovery(fromValidated = false)
            }

            override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
                if (networkCapabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) {
                    scheduleNetworkRecovery(fromValidated = true)
                }
            }
        }
        runCatching {
            cm.registerDefaultNetworkCallback(callback)
            networkCallback = callback
        }.onFailure { err ->
            Log.w(TAG, "Failed to register network recovery callback: ${err.message}")
        }
    }

    private fun cancelRecovery() {
        recoveryJob?.cancel()
        recoveryJob = null
        recoveryManager.reset()
    }

    private fun executeRecovery(target: RecoveryTarget) {
        if (activeBook == null || player.mediaItemCount == 0) return
        val clampedIdx = target.trackIndex.coerceIn(0, max(0, player.mediaItemCount - 1))
        Log.i(TAG, "Recovering playback at track=$clampedIdx posMs=${target.positionMs} shouldPlay=${target.shouldPlay}")
        player.seekTo(clampedIdx, target.positionMs)
        player.prepare()
        if (target.shouldPlay) {
            player.play()
        }
    }

    private fun hasActiveNetwork(): Boolean {
        val cm = connectivityManager ?: return true
        return runCatching { cm.activeNetwork != null }.getOrDefault(true)
    }

    private fun cancelPendingSyncAndResume() {
        playbackGeneration++
        remoteSyncJob?.cancel()
        remoteSyncJob = null
        resumeJob?.cancel()
        resumeJob = null
        isResuming = false
    }

    private var lastPausedAtMs: Long? = null
    private var manualSeekSincePause: Boolean = false

    private fun startPlayerPlayback() {
        cancelRecovery()
        if (player.playbackState == Player.STATE_ENDED && player.mediaItemCount > 0) {
            player.seekTo(0, 0L)
        } else if (player.playbackState == Player.STATE_IDLE && player.mediaItemCount > 0) {
            player.prepare()
        }
        val refMs = lastPausedAtMs
        val shouldApplySmartRewind =
            app.serverConfigStore.smartRewindEnabled &&
                !manualSeekSincePause &&
                refMs != null
        lastPausedAtMs = null
        manualSeekSincePause = false
        if (shouldApplySmartRewind) {
            val currentPosSec = max(0.0, player.currentPosition / 1000.0)
            if (currentPosSec > 0.0) {
                val track = activeBook?.tracks?.getOrNull(player.currentMediaItemIndex)
                val chapterStartSec = if (track != null) {
                    activeBook?.chapters
                        ?.filter { it.trackId == track.id && it.startSec <= currentPosSec }
                        ?.maxByOrNull { it.startSec }
                        ?.startSec
                } else {
                    null
                }
                val rewound = SmartRewindCalculator.compute(
                    elapsedMs = System.currentTimeMillis() - refMs,
                    maxRewindSec = app.serverConfigStore.smartRewindMaxSec,
                    currentPositionSec = currentPosSec,
                    chapterStartSec = chapterStartSec,
                )
                if (rewound.rewindSec > 0.0) {
                    player.seekTo((rewound.targetPositionSec * 1000.0).toLong())
                }
            }
        }
        player.play()
    }

    private fun pausePlayback() {
        cancelPendingSyncAndResume()
        cancelRecovery()
        lastPausedAtMs = System.currentTimeMillis()
        manualSeekSincePause = false
        player.pause()
        emitSnapshot()
    }

    private fun resumePlayback(skipRemoteSync: Boolean = false) {
        val book = activeBook ?: return
        if (player.isPlaying || isResuming) return
        cancelRecovery()
        val recentlyUnreachable =
            lastServerUnreachableMs > 0L &&
                (SystemClock.elapsedRealtime() - lastServerUnreachableMs) < UNREACHABLE_SKIP_WINDOW_MS
        val isLocalPlayback =
            player.currentMediaItem?.localConfiguration?.uri?.scheme == "file" ||
                app.downloadStore.isBookDownloaded(book.id)
        val strategy = resolveResumePlayStrategy(
            isLocalPlayback = isLocalPlayback,
            skipRemoteSync = skipRemoteSync,
            hasActiveNetwork = hasActiveNetwork(),
            recentlyUnreachable = recentlyUnreachable,
        )
        if (strategy == ResumePlayStrategy.PLAY_IMMEDIATELY_NO_SYNC) {
            startPlayerPlayback()
            return
        }

        val gen = ++playbackGeneration
        remoteSyncJob?.cancel()
        remoteSyncJob = null
        val targetBookId = book.id

        if (strategy == ResumePlayStrategy.PLAY_IMMEDIATELY_AND_SYNC_IN_BACKGROUND) {
            val prePlaySafePos = currentLocalPositionForBook(book)
            val prePlayTrackId = prePlaySafePos?.let { book.tracks.getOrNull(it.trackIndex)?.id }
                ?: book.tracks.getOrNull(
                    player.currentMediaItemIndex.coerceIn(0, max(0, book.tracks.lastIndex))
                )?.id
            val prePlayPosSec = prePlaySafePos?.positionSec ?: max(0.0, player.currentPosition / 1000.0)
            val prePlayWasFinished = book.progress?.isFinished == true
            val prePlayHasUnsyncedLocalChange =
                hasUnsyncedLocalChange || app.offlineSyncStore.getPendingProgress(book.id) != null
            val prePlayLocalUpdatedAtMs = localProgressUpdatedAtMs

            startPlayerPlayback()

            resumeJob = serviceScope.launch {
                try {
                    val fresh = withTimeoutOrNull(RESUME_SYNC_TIMEOUT_MS) {
                        fetchAndReconcileServerProgress(book)
                    }
                    if (fresh == null && hasActiveNetwork()) {
                        lastServerUnreachableMs = SystemClock.elapsedRealtime()
                    }
                    if (gen != playbackGeneration || activeBook?.id != targetBookId) return@launch

                    if (fresh != null) {
                        lastRemoteSyncCompletedMs = SystemClock.elapsedRealtime()
                        val currentBook = activeBook ?: return@launch
                        val decision = resolveRemoteProgressDecision(
                            mode = RemoteProgressMode.RESUME_PLAYBACK,
                            localTrackId = prePlayTrackId,
                            localPositionSec = prePlayPosSec,
                            localWasFinished = prePlayWasFinished,
                            hasUnsyncedLocalChange = prePlayHasUnsyncedLocalChange,
                            localUpdatedAtMs = prePlayLocalUpdatedAtMs,
                            remoteProgress = fresh.progress,
                        )
                        if (decision is RemoteProgressDecision.SeekTo) {
                            applyRemoteSeek(
                                book = currentBook,
                                targetTrackId = decision.trackId,
                                targetPositionSec = decision.positionSec,
                                remoteProgress = fresh.progress,
                                freshBook = fresh,
                            )
                        }
                    }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Throwable) {
                    Log.w(TAG, "Background remote sync after local play start failed", e)
                } finally {
                    if (gen == playbackGeneration) {
                        resumeJob = null
                    }
                }
            }
            return
        }

        isResuming = true
        emitSnapshot()

        resumeJob = serviceScope.launch {
            try {
                try {
                    val fresh = withTimeoutOrNull(RESUME_SYNC_TIMEOUT_MS) {
                        fetchAndReconcileServerProgress(book)
                    }
                    if (fresh == null && hasActiveNetwork()) {
                        lastServerUnreachableMs = SystemClock.elapsedRealtime()
                    }
                    if (gen != playbackGeneration || activeBook?.id != targetBookId) return@launch

                    if (fresh != null) {
                        lastRemoteSyncCompletedMs = SystemClock.elapsedRealtime()
                        val currentBook = activeBook ?: return@launch
                        val safePos = currentLocalPositionForBook(currentBook)
                        val localTrackId = safePos?.let { currentBook.tracks.getOrNull(it.trackIndex)?.id }
                            ?: currentBook.tracks.getOrNull(
                                player.currentMediaItemIndex.coerceIn(0, max(0, currentBook.tracks.lastIndex))
                            )?.id
                        val localPosSec = safePos?.positionSec ?: max(0.0, player.currentPosition / 1000.0)
                        val hasPending = app.offlineSyncStore.getPendingProgress(currentBook.id) != null

                        val decision = resolveRemoteProgressDecision(
                            mode = RemoteProgressMode.RESUME_PLAYBACK,
                            localTrackId = localTrackId,
                            localPositionSec = localPosSec,
                            localWasFinished = currentBook.progress?.isFinished == true,
                            hasUnsyncedLocalChange = hasUnsyncedLocalChange || hasPending,
                            localUpdatedAtMs = localProgressUpdatedAtMs,
                            remoteProgress = fresh.progress,
                        )
                        if (decision is RemoteProgressDecision.SeekTo) {
                            applyRemoteSeek(
                                book = currentBook,
                                targetTrackId = decision.trackId,
                                targetPositionSec = decision.positionSec,
                                remoteProgress = fresh.progress,
                                freshBook = fresh,
                            )
                        }
                    }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Throwable) {
                    Log.w(TAG, "Pre-play remote sync failed; starting local playback anyway", e)
                }

                if (gen == playbackGeneration && activeBook?.id == targetBookId) {
                    isResuming = false
                    startPlayerPlayback()
                }
            } finally {
                if (gen == playbackGeneration) {
                    resumeJob = null
                }
                if (isResuming && gen == playbackGeneration) {
                    isResuming = false
                    emitSnapshot()
                }
            }
        }
    }

    private fun currentLocalPositionForBook(book: BookDetailDto): SafeSyncPosition? {
        return resolveSafeSyncPosition(
            mediaItemCount = player.mediaItemCount,
            isPlayerIdle = player.playbackState == Player.STATE_IDLE,
            reportedTrackIndex = player.currentMediaItemIndex,
            reportedPositionSec = player.currentPosition / 1000.0,
            lastValidTrackIndex = lastValidTrackIndex,
            lastValidPositionSec = lastValidPositionSec,
            trackCount = book.tracks.size,
        )
    }

    private suspend fun fetchAndReconcileServerProgress(book: BookDetailDto): BookDetailDto? {
        if (!hasActiveNetwork()) return null
        return withContext(Dispatchers.IO) {
            try {
                app.offlineSyncStore.flushAll(app.apiClient, app.downloadStore)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Throwable) {
                Log.w(TAG, "Offline sync flush failed during resume", e)
            }
            val fresh = try {
                app.apiClient.getBook(book.id).also {
                    lastServerUnreachableMs = 0L
                }
            } catch (e: ApiHttpException) {
                if (e.statusCode >= 500) {
                    lastServerUnreachableMs = SystemClock.elapsedRealtime()
                }
                return@withContext null
            } catch (_: IOException) {
                lastServerUnreachableMs = SystemClock.elapsedRealtime()
                return@withContext null
            } catch (_: Throwable) {
                return@withContext null
            }
            val pendingProg = app.offlineSyncStore.getPendingProgress(book.id)
            val reconciled = OfflineSyncStore.reconcileProgress(fresh.progress, pendingProg)
            if (reconciled != fresh.progress) {
                fresh.copy(progress = reconciled)
            } else {
                fresh
            }
        }
    }

    private fun applyRemoteSeek(
        book: BookDetailDto,
        targetTrackId: String?,
        targetPositionSec: Double,
        remoteProgress: ProgressDto?,
        freshBook: BookDetailDto? = null,
    ) {
        if (book.tracks.isEmpty() || player.mediaItemCount == 0) return
        val maxIdx = min(book.tracks.lastIndex, player.mediaItemCount - 1)
        val currentIdx = player.currentMediaItemIndex.coerceIn(0, maxIdx)
        val targetIdx = when {
            !targetTrackId.isNullOrBlank() -> {
                val found = book.tracks.indexOfFirst { it.id == targetTrackId }
                if (found in 0..maxIdx) found else currentIdx
            }
            targetPositionSec <= 0.0 -> 0
            else -> currentIdx
        }
        val track = book.tracks[targetIdx]
        val clampedSec = targetPositionSec.coerceIn(0.0, max(0.0, track.durationSec))
        val clampedPosMs = (clampedSec * 1000.0).toLong()

        val updatedBook = when {
            freshBook != null && freshBook.id == book.id &&
                freshBook.tracks.map { it.id } == book.tracks.map { it.id } -> {
                timeline = ChapterTimelineHelper.buildBookTimeline(freshBook)
                freshBook
            }
            remoteProgress != null -> book.copy(progress = remoteProgress)
            else -> book
        }
        activeBook = updatedBook

        cancelRecovery()
        isApplyingRemoteProgress = true
        try {
            if (targetIdx != player.currentMediaItemIndex) {
                player.seekTo(targetIdx, clampedPosMs)
            } else {
                player.seekTo(clampedPosMs)
            }
        } finally {
            isApplyingRemoteProgress = false
        }

        val isActivelyPlaying = player.isPlaying || player.playWhenReady
        recordValidPlaybackPosition(targetIdx, clampedSec)
        val remoteMs = remoteProgress?.let {
            parseIsoEpochMs(it.clientUpdatedAt.ifBlank { it.serverUpdatedAt })
        }
        if (isActivelyPlaying) {
            localProgressUpdatedAtMs = System.currentTimeMillis()
            hasUnsyncedLocalChange = true
        } else {
            if (remoteMs != null) {
                localProgressUpdatedAtMs = remoteMs
            }
            hasUnsyncedLocalChange = false
        }
        if (remoteProgress != null) {
            app.downloadStore.updateLocalBookProgress(updatedBook.id, remoteProgress)
        }
        persistLastPlayedSnapshot(overrideTrackIndex = targetIdx, overridePositionSec = clampedSec)
        emitSnapshot(overrideProgress = remoteProgress)
        WidgetUpdater.requestUpdate(this)
    }

    private fun clearPausedPlayerWithoutSync(remoteProgress: ProgressDto) {
        val book = activeBook ?: return
        cancelPendingSyncAndResume()
        cancelRecovery()
        if (bookmarkReturnState?.bookId == book.id) {
            bookmarkReturnState = null
        }
        if (app.serverConfigStore.lastPlayed?.bookId == book.id) {
            app.serverConfigStore.lastPlayed = null
        }
        val bookIdToClean = book.id
        app.applicationScope.launch(Dispatchers.IO) {
            app.offlineSyncStore.removePendingProgress(setOf(bookIdToClean))
        }
        app.downloadStore.updateLocalBookProgress(book.id, remoteProgress)
        progressSync.onPaused()
        app.serverConfigStore.miniPlayerOpen = false
        activeBook = null
        timeline = BookTimeline(emptyList(), emptyList(), 0.0, emptyList())
        lastValidTrackIndex = null
        lastValidPositionSec = null
        localProgressUpdatedAtMs = null
        hasUnsyncedLocalChange = false
        player.stop()
        player.clearMediaItems()
        sleepTimer.onPlayStateChanged(false)
        updateShakeDetectorState()
        emitSnapshot()
        WidgetUpdater.requestUpdate(this)
    }

    private fun dismissBooksWithoutSync(bookIds: Set<String>) {
        if (bookIds.isEmpty()) return
        val clearedLastPlayed = app.serverConfigStore.lastPlayed?.bookId in bookIds
        if (clearedLastPlayed) {
            app.serverConfigStore.lastPlayed = null
        }
        if (bookmarkReturnState?.bookId in bookIds) {
            bookmarkReturnState = null
        }
        val book = activeBook
        if (book == null || book.id !in bookIds) {
            app.applicationScope.launch(Dispatchers.IO) {
                app.offlineSyncStore.removePendingProgress(bookIds)
            }
            if (clearedLastPlayed) {
                WidgetUpdater.requestUpdate(this)
            }
            return
        }

        val safePos = currentLocalPositionForBook(book)
        val sessionPayload = if (safePos != null) {
            val overallPos = ChapterTimelineHelper.computeOverallPosition(
                book.tracks,
                safePos.trackIndex,
                safePos.positionSec,
            )
            progressSync.buildFlushPayload(
                endPositionSec = overallPos,
                force = true,
                clearAfter = true,
                playbackRate = player.playbackParameters.speed,
            )
        } else {
            progressSync.onPaused()
            null
        }

        cancelPendingSyncAndResume()
        cancelRecovery()
        searchCache.clear()
        app.serverConfigStore.miniPlayerOpen = false
        activeBook = null
        timeline = BookTimeline(emptyList(), emptyList(), 0.0, emptyList())
        lastValidTrackIndex = null
        lastValidPositionSec = null
        localProgressUpdatedAtMs = null
        hasUnsyncedLocalChange = false
        player.stop()
        player.clearMediaItems()
        sleepTimer.onPlayStateChanged(false)
        updateShakeDetectorState()
        emitSnapshot()
        WidgetUpdater.requestUpdate(this)

        app.applicationScope.launch(Dispatchers.IO) {
            app.offlineSyncStore.removePendingProgress(bookIds)
            if (sessionPayload != null) {
                app.offlineSyncStore.recordSession(sessionPayload)
                app.offlineSyncStore.flushAll(app.apiClient, app.downloadStore)
            }
        }
    }

    private fun applyRemoteProgressToPausedPlayer(
        remote: ProgressDto,
        freshBook: BookDetailDto? = null,
    ) {
        val book = activeBook ?: return
        if (book.id != remote.bookId) return
        if (player.isPlaying || player.playWhenReady || isResuming) return

        val safePos = currentLocalPositionForBook(book)
        val localTrackId = safePos?.let { book.tracks.getOrNull(it.trackIndex)?.id }
            ?: book.tracks.getOrNull(player.currentMediaItemIndex.coerceIn(0, max(0, book.tracks.lastIndex)))?.id
        val localPosSec = safePos?.positionSec ?: max(0.0, player.currentPosition / 1000.0)
        val hasPending = app.offlineSyncStore.getPendingProgress(book.id) != null

        when (
            val decision = resolveRemoteProgressDecision(
                mode = RemoteProgressMode.PASSIVE_SYNC,
                localTrackId = localTrackId,
                localPositionSec = localPosSec,
                localWasFinished = book.progress?.isFinished == true,
                hasUnsyncedLocalChange = hasUnsyncedLocalChange || hasPending,
                localUpdatedAtMs = localProgressUpdatedAtMs,
                remoteProgress = remote,
            )
        ) {
            is RemoteProgressDecision.SeekTo -> {
                applyRemoteSeek(
                    book = book,
                    targetTrackId = decision.trackId,
                    targetPositionSec = decision.positionSec,
                    remoteProgress = remote,
                    freshBook = freshBook,
                )
            }
            is RemoteProgressDecision.ClearPausedPlayer -> {
                clearPausedPlayerWithoutSync(remote)
            }
            is RemoteProgressDecision.KeepLocal -> {
                val remoteMs = parseIsoEpochMs(remote.clientUpdatedAt.ifBlank { remote.serverUpdatedAt })
                val localMs = localProgressUpdatedAtMs
                if (remoteMs != null && (localMs == null || remoteMs >= localMs)) {
                    val updatedBook = if (
                        freshBook != null && freshBook.id == book.id &&
                            freshBook.tracks.map { it.id } == book.tracks.map { it.id }
                    ) {
                        timeline = ChapterTimelineHelper.buildBookTimeline(freshBook)
                        freshBook
                    } else {
                        book.copy(progress = remote)
                    }
                    activeBook = updatedBook
                    localProgressUpdatedAtMs = remoteMs
                    app.downloadStore.updateLocalBookProgress(updatedBook.id, remote)
                }
            }
        }
    }

    private fun syncActiveBookFromServer() {
        val book = activeBook ?: return
        if (player.isPlaying || player.playWhenReady || isResuming) return
        if (remoteSyncJob?.isActive == true) return
        val elapsed = SystemClock.elapsedRealtime() - lastRemoteSyncCompletedMs
        if (elapsed in 0 until PASSIVE_SYNC_DEBOUNCE_MS) return
        if (!hasActiveNetwork()) return

        val gen = playbackGeneration
        val targetBookId = book.id
        remoteSyncJob = serviceScope.launch {
            try {
                val fresh = fetchAndReconcileServerProgress(book) ?: return@launch
                if (gen != playbackGeneration || activeBook?.id != targetBookId) return@launch
                if (player.isPlaying || player.playWhenReady || isResuming) return@launch
                lastRemoteSyncCompletedMs = SystemClock.elapsedRealtime()
                val remote = fresh.progress
                if (remote != null) {
                    applyRemoteProgressToPausedPlayer(remote, freshBook = fresh)
                }
            } finally {
                if (gen == playbackGeneration) {
                    remoteSyncJob = null
                }
            }
        }
    }

    private fun onServerProgressSynced(bookId: String, response: UpsertProgressResponse) {
        if (activeBook?.id != bookId) return
        val serverMs = parseIsoEpochMs(
            response.progress.clientUpdatedAt.ifBlank { response.progress.serverUpdatedAt }
        )
        if (response.applied) {
            if (serverMs != null) {
                localProgressUpdatedAtMs = maxOf(localProgressUpdatedAtMs ?: serverMs, serverMs)
            }
            if (!player.isPlaying && app.offlineSyncStore.getPendingProgress(bookId) == null) {
                hasUnsyncedLocalChange = false
            }
        } else if (!player.isPlaying && !player.playWhenReady && !isResuming) {
            applyRemoteProgressToPausedPlayer(response.progress)
        }
    }

    private fun currentActiveChapterId(): String? {
        val book = activeBook ?: return null
        val trackIdx = player.currentMediaItemIndex.coerceIn(0, max(0, book.tracks.lastIndex))
        val track = book.tracks.getOrNull(trackIdx)
        val activeIdx = ChapterTimelineHelper.findActiveChapterIndex(
            timeline,
            track?.id,
            player.currentPosition / 1000.0,
        )
        return timeline.chapters.getOrNull(activeIdx)?.id
    }

    private fun updateShakeDetectorState() {
        val shouldListen = app.serverConfigStore.shakeToResetSleepTimer &&
            player.isPlaying &&
            sleepTimer.isWithinShakeWindow(app.serverConfigStore.shakeToResetWindowSec)
        if (shouldListen) {
            shakeDetector.start()
        } else {
            shakeDetector.stop()
        }
    }

    private var sleepTimerExpiredJustNow = false

    private fun reportPlaybackEvent(
        event: String,
        sleepTimerLabel: String? = null,
        remainingSecBeforeReset: Int? = null,
    ) {
        val book = activeBook ?: return
        val trackIdx = player.currentMediaItemIndex
        val track = book.tracks.getOrNull(trackIdx)
        val posSec = (player.currentPosition / 1000.0).coerceAtLeast(0.0)
        val overallPos = ChapterTimelineHelper.computeOverallPosition(book.tracks, trackIdx, posSec)
        val chapterTitle = book.chapters.firstOrNull { ch ->
            overallPos >= ch.startSec && overallPos < ch.endSec
        }?.title
        val occurredAt = java.time.Instant.now().toString()
        val req = com.audiobookserver.app.data.PlaybackActivityEventRequest(
            event = event,
            bookId = book.id,
            bookTitle = book.title,
            trackId = track?.id,
            positionSec = kotlin.math.floor(posSec),
            overallPositionSec = kotlin.math.floor(overallPos),
            chapterTitle = chapterTitle,
            sleepTimerLabel = sleepTimerLabel,
            remainingSecBeforeReset = remainingSecBeforeReset,
            device = "android",
            occurredAt = occurredAt,
        )
        serviceScope.launch {
            runCatching { app.apiClient.reportPlaybackEvent(req) }
        }
    }

    private fun onShakeDetected() {
        val store = app.serverConfigStore
        if (!store.shakeToResetSleepTimer || !player.isPlaying) return
        if (!sleepTimer.isWithinShakeWindow(store.shakeToResetWindowSec)) return
        val remBefore = sleepTimer.remainingSeconds()
        if (sleepTimer.resetCountdown()) {
            reportPlaybackEvent("sleep_timer_shake_reset", remainingSecBeforeReset = remBefore)
            updateShakeDetectorState()
            if (store.sleepTimerResetToneEnabled) {
                val loudness = store.sleepTimerResetToneLoudness ?: 80
                playToneWithDucking(
                    event = ToneEvent.SLEEP_TIMER_RESET,
                    preset = TonePreset.fromKey(store.sleepTimerResetTonePreset),
                    loudnessPercent = loudness,
                )
            }
            emitSnapshot()
        }
    }

    private fun playToneWithDucking(
        event: ToneEvent,
        preset: TonePreset,
        loudnessPercent: Int,
    ) {
        playToneWithDucking(
            event = event,
            presetKey = preset.key,
            loudnessPercent = loudnessPercent,
        )
    }

    private fun playToneWithDucking(
        event: ToneEvent,
        presetKey: String?,
        loudnessPercent: Int,
    ) {
        tonePlayer.playWithKey(
            scope = serviceScope,
            event = event,
            presetKey = presetKey,
            loudnessPercent = loudnessPercent,
            onBeforePlay = { beginToneDuck() },
            onAfterPlay = { endToneDuck() },
        )
    }

    private suspend fun beginToneDuck() {
        withContext(Dispatchers.Main) {
            toneDuckCount += 1
            if (toneDuckCount != 1) return@withContext
            val startVol = player.volume
            val targetVol = TONE_DUCK_VOLUME
            if (startVol <= targetVol) {
                player.volume = targetVol
                return@withContext
            }
            val steps = 4
            for (i in 1..steps) {
                val fraction = i.toFloat() / steps
                player.volume = startVol + (targetVol - startVol) * fraction
                delay(15L)
            }
        }
    }

    private suspend fun endToneDuck() {
        withContext(Dispatchers.Main) {
            toneDuckCount = (toneDuckCount - 1).coerceAtLeast(0)
            if (toneDuckCount != 0) return@withContext
            val startVol = player.volume
            val targetVol = 1.0f
            if (startVol >= targetVol) {
                player.volume = targetVol
                return@withContext
            }
            val steps = 6
            for (i in 1..steps) {
                if (toneDuckCount > 0) return@withContext
                val fraction = i.toFloat() / steps
                player.volume = startVol + (targetVol - startVol) * fraction
                delay(20L)
            }
            if (toneDuckCount == 0) {
                player.volume = targetVol
            }
        }
    }

    private fun refreshPreferencesFromServer() {
        serviceScope.launch {
            runCatching { app.apiClient.getPreferences() }.onSuccess { prefs ->
                app.serverConfigStore.rewindSec = prefs.rewindSec.coerceIn(1, 300)
                app.serverConfigStore.forwardSec = prefs.forwardSec.coerceIn(1, 300)
                app.serverConfigStore.smartRewindEnabled = prefs.smartRewindEnabled
                app.serverConfigStore.smartRewindMaxSec = prefs.smartRewindMaxSec.coerceIn(5, 120)
                app.serverConfigStore.useChapterTrack = prefs.useChapterTrack
                app.serverConfigStore.showChapterSkipButtons = prefs.showChapterSkipButtons
                app.serverConfigStore.sleepTimerKind = prefs.sleepTimerKind
                app.serverConfigStore.sleepTimerMinutes = prefs.sleepTimerMinutes
                app.serverConfigStore.shakeToResetSleepTimer = prefs.shakeToResetSleepTimer
                app.serverConfigStore.shakeToResetIntensity = prefs.shakeToResetIntensity
                app.serverConfigStore.shakeToResetWindowSec = prefs.shakeToResetWindowSec
                app.serverConfigStore.sleepTimerResetToneEnabled = prefs.sleepTimerResetToneEnabled
                app.serverConfigStore.sleepTimerResetTonePreset = prefs.sleepTimerResetTonePreset
                app.serverConfigStore.sleepTimerResetToneLoudness = prefs.sleepTimerResetToneLoudness
                app.serverConfigStore.sleepTimerWarningToneEnabled = prefs.sleepTimerWarningToneEnabled
                app.serverConfigStore.sleepTimerWarningLeadSec = prefs.sleepTimerWarningLeadSec
                app.serverConfigStore.sleepTimerWarningTonePreset = prefs.sleepTimerWarningTonePreset
                app.serverConfigStore.sleepTimerWarningToneLoudness = prefs.sleepTimerWarningToneLoudness
                app.serverConfigStore.headsetRewindToneEnabled = prefs.headsetRewindToneEnabled
                app.serverConfigStore.headsetRewindTonePreset = prefs.headsetRewindTonePreset
                app.serverConfigStore.headsetRewindToneLoudness = prefs.headsetRewindToneLoudness
                app.serverConfigStore.defaultAutoNormalizeEnabled = prefs.autoNormalizeEnabled
                app.serverConfigStore.defaultDrcEnabled = prefs.drcEnabled
                app.serverConfigStore.defaultEqPreset = prefs.eqPreset
                if (prefs.eqBands.size == 5) {
                    val bandsJson = prefs.eqBands.joinToString(prefix = "[", postfix = "]") { it.toString() }
                    app.serverConfigStore.defaultEqBandsJson = bandsJson
                }
                activeBook?.id?.let { applyResolvedBookAudioSettings(it) }
                shakeDetector.setIntensity(app.serverConfigStore.shakeToResetIntensity)
                sleepTimer.restoreFromPreferences(
                    kind = app.serverConfigStore.sleepTimerKind,
                    minutes = app.serverConfigStore.sleepTimerMinutes,
                    isCurrentlyPlaying = player.isPlaying,
                    currentChapterId = currentActiveChapterId(),
                )
                updateShakeDetectorState()
                session.setMediaButtonPreferences(buildMediaButtonPreferences())
                emitSnapshot()
                WidgetUpdater.requestUpdate(this@AudiobookMediaService)
            }
        }
    }

    private fun buildMediaButtonPreferences(): ImmutableList<CommandButton> =
        buildMediaButtonPreferences(
            rewindSec = app.serverConfigStore.rewindSec,
            forwardSec = app.serverConfigStore.forwardSec,
        )

    private fun startTicker() {
        tickerJob?.cancel()
        tickerJob = serviceScope.launch {
            while (isActive) {
                delay(500L)
                val book = activeBook
                if (book != null) {
                    val trackIdx = player.currentMediaItemIndex.coerceIn(0, max(0, book.tracks.lastIndex))
                    val track = book.tracks.getOrNull(trackIdx)
                    val posSec = player.currentPosition / 1000.0
                    if (player.playbackState == Player.STATE_READY && player.mediaItemCount > 0) {
                        recordValidPlaybackPosition(trackIdx, posSec)
                    }
                    val activeChapIdx = ChapterTimelineHelper.findActiveChapterIndex(timeline, track?.id, posSec)
                    val activeChap = timeline.chapters.getOrNull(activeChapIdx)
                    val activeChapId = activeChap?.id

                    if (player.isPlaying && sleepTimer.state is SleepTimerState.Minutes) {
                        updateShakeDetectorState()
                    }

                    val store = app.serverConfigStore
                    if (store.sleepTimerWarningToneEnabled && player.isPlaying) {
                        val speed = player.playbackParameters.speed.coerceAtLeast(0.5f).toDouble()
                        val chapterRemRealSec: Int? = if (sleepTimer.state is SleepTimerState.EndOfChapter) {
                            val remAudioSec = when {
                                activeChap != null -> max(0.0, activeChap.trackEndSec - posSec)
                                track != null && track.durationSec > 0.0 -> max(0.0, track.durationSec - posSec)
                                player.duration > 0L -> max(0.0, (player.duration / 1000.0) - posSec)
                                else -> null
                            }
                            remAudioSec?.let { kotlin.math.ceil(it / speed).toInt() }
                        } else null

                        val fallbackKey = track?.id?.let { "track:$it" }
                        if (sleepTimer.checkWarningTrigger(
                                isPlaying = true,
                                leadSec = store.sleepTimerWarningLeadSec,
                                chapterRemainingRealSec = chapterRemRealSec,
                                fallbackChapterKey = fallbackKey,
                            )
                        ) {
                            val loudness = store.sleepTimerWarningToneLoudness ?: 80
                            playToneWithDucking(
                                event = ToneEvent.SLEEP_TIMER_WARNING,
                                preset = TonePreset.fromKey(store.sleepTimerWarningTonePreset),
                                loudnessPercent = loudness,
                            )
                        }
                    }

                    if (sleepTimer.tick(player.isPlaying, activeChapId)) {
                        sleepTimerExpiredJustNow = true
                        reportPlaybackEvent("sleep_timer_expired")
                        player.pause()
                    }

                    val now = System.currentTimeMillis()
                    if (player.isPlaying) {
                        hasUnsyncedLocalChange = true
                        localProgressUpdatedAtMs = now
                    }
                    if (player.isPlaying && now - lastServerSyncMs >= 15_000L) {
                        lastServerSyncMs = now
                        flushProgressAndSession(forceSession = false, clearSession = false)
                    }

                    if (player.isPlaying) {
                        emitSnapshot()
                    }
                }
            }
        }
    }

    suspend fun loadAndPlayBook(
        bookId: String,
        trackId: String? = null,
        positionSec: Double? = null,
        autoplay: Boolean = true,
        fallbackTrackId: String? = null,
        fallbackPositionSec: Double? = null,
        onlyIfIdle: Boolean = false,
    ) {
        val currentBook = activeBook
        if (currentBook != null && currentBook.id != bookId) {
            flushProgressAndSession(forceSession = true, clearSession = true, requireActiveOrDirty = true)
        }

        val base = app.apiClient.baseUrl()
        val localRecord = app.downloadStore.getDownloadedBook(bookId)
        val hasLocalTracks = localRecord != null && localRecord.book.tracks.isNotEmpty()
        val fetchedBook = if (hasLocalTracks) {
            // Start playback immediately from local metadata; refresh metadata/cover in background.
            serviceScope.launch(Dispatchers.IO) {
                val fresh = runCatching { app.apiClient.getBook(bookId) }.getOrNull() ?: return@launch
                val (_, freshOfflineTimeline) = DownloadSyncHelper.resolvePlaybackBook(fresh, localRecord.book)
                if (!freshOfflineTimeline) {
                    if (fresh.coverUrl != localRecord.book.coverUrl && fresh.coverUrl != null) {
                        CoverContentProvider.invalidateCacheForBook(cacheDir, bookId)
                        runCatching {
                            val bytes = app.apiClient.fetchCoverBytes(bookId, 512)
                            if (bytes != null && bytes.isNotEmpty()) {
                                val coverFile = app.downloadStore.coverFileFor(bookId)
                                coverFile.parentFile?.mkdirs()
                                val tmp = File(coverFile.parentFile, "${coverFile.name}.tmp")
                                tmp.writeBytes(bytes)
                                if (!tmp.renameTo(coverFile)) {
                                    tmp.copyTo(coverFile, overwrite = true)
                                    tmp.delete()
                                }
                            }
                        }
                    }
                    if (app.downloadStore.updateLocalBookMetadata(bookId, fresh)) {
                        app.downloadManager.refreshSnapshot()
                    }
                }
            }
            null
        } else {
            runCatching { app.apiClient.getBook(bookId) }.getOrNull()
        }
        val (rawBook, usingOfflineTimeline) = DownloadSyncHelper.resolvePlaybackBook(
            fetchedBook,
            localRecord?.book,
        )
        if (rawBook == null || rawBook.tracks.isEmpty()) return

        val pendingProg = app.offlineSyncStore.getPendingProgress(bookId)
        val reconciledProgress = OfflineSyncStore.reconcileProgress(rawBook.progress, pendingProg)
        val book = if (reconciledProgress != rawBook.progress) {
            rawBook.copy(progress = reconciledProgress)
        } else rawBook

        withContext(Dispatchers.Main.immediate) {
            if (onlyIfIdle && (activeBook != null || !app.serverConfigStore.miniPlayerOpen)) {
                return@withContext
            }
            if (onlyIfIdle && shouldSkipMiniPlayerRestore(book.progress, fetchedBook != null)) {
                app.serverConfigStore.miniPlayerOpen = false
                _playerClearedEvents.tryEmit(Unit)
                return@withContext
            }
            cancelPendingSyncAndResume()
            cancelRecovery()
            activeBook = book
            activeBookLoudnessLufs = book.loudness?.integratedLufs?.takeIf { it.isFinite() }
            applyResolvedBookAudioSettings(book.id)
            timeline = ChapterTimelineHelper.buildBookTimeline(book)
            lastRemoteSyncCompletedMs = if (fetchedBook != null) SystemClock.elapsedRealtime() else 0L
            if (!trackId.isNullOrBlank()) {
                hasUnsyncedLocalChange = true
                localProgressUpdatedAtMs = System.currentTimeMillis()
            } else if (book.progress != null) {
                hasUnsyncedLocalChange = pendingProg != null
                localProgressUpdatedAtMs = parseIsoEpochMs(
                    book.progress.clientUpdatedAt.ifBlank { book.progress.serverUpdatedAt }
                )
            } else {
                hasUnsyncedLocalChange = false
                localProgressUpdatedAtMs = null
            }

            var targetIdx = 0
            var startSec = 0.0
            if (!trackId.isNullOrBlank()) {
                val idx = book.tracks.indexOfFirst { it.id == trackId }
                if (idx >= 0) targetIdx = idx
                startSec = positionSec ?: 0.0
            } else if (book.progress != null && !book.progress.isFinished) {
                val pTrack = book.progress.trackId
                if (!pTrack.isNullOrBlank()) {
                    val idx = book.tracks.indexOfFirst { it.id == pTrack }
                    if (idx >= 0) targetIdx = idx
                }
                startSec = book.progress.positionSec
            } else if (book.progress == null && !fallbackTrackId.isNullOrBlank()) {
                val idx = book.tracks.indexOfFirst { it.id == fallbackTrackId }
                if (idx >= 0) targetIdx = idx
                startSec = fallbackPositionSec ?: 0.0
            }

            val mediaItems = buildMediaItemsForBook(book, base)
            if (mediaItems.isEmpty()) return@withContext

            val safeStartSec = max(0.0, startSec)
            recordValidPlaybackPosition(targetIdx, safeStartSec)
            player.setMediaItems(mediaItems, targetIdx, (safeStartSec * 1000.0).toLong())
            player.prepare()
            if (autoplay) {
                player.play()
            } else {
                player.pause()
            }
            persistLastPlayedSnapshot(overrideTrackIndex = targetIdx, overridePositionSec = safeStartSec)
            app.serverConfigStore.miniPlayerOpen = true
            emitSnapshot()
            WidgetUpdater.requestUpdate(this@AudiobookMediaService)
        }
    }

    private fun buildMediaItemsForBook(book: BookDetailDto, baseUrl: String?): List<MediaItem> {
        val authorText = book.author?.takeIf { it.isNotBlank() }
            ?: book.authors.joinToString(", ") { it.name }.ifBlank { "Unknown Author" }
        val coverVersion = CoverContentProvider.extractCoverVersionToken(book.coverUrl)
        val coverUri = if (book.coverUrl != null || app.downloadStore.getLocalCoverFile(book.id) != null) {
            CoverContentProvider.uriForBook(book.id, version = coverVersion)
        } else null

        return book.tracks.mapIndexedNotNull { idx, track ->
            val localFile = app.downloadStore.getLocalTrackFile(book.id, track.id)
            val uri = when {
                localFile != null -> Uri.fromFile(localFile)
                baseUrl != null -> Uri.parse("$baseUrl/api/tracks/${track.id}/stream")
                else -> return@mapIndexedNotNull null
            }
            val title = book.title.takeIf { it.isNotBlank() } ?: track.title
            MediaItem.Builder()
                .setMediaId("${book.id}:${track.id}")
                .setUri(uri)
                .setMediaMetadata(
                    MediaMetadata.Builder()
                        .setTitle(title)
                        .setAlbumTitle(book.title)
                        .setArtist(authorText)
                        .setArtworkUri(coverUri)
                        .setTrackNumber(idx + 1)
                        .setIsPlayable(true)
                        .setIsBrowsable(false)
                        .build()
                )
                .build()
        }
    }

    private fun switchActiveBookToStreaming(bookId: String) {
        val book = activeBook ?: return
        if (book.id != bookId) return
        val base = app.apiClient.baseUrl() ?: return
        val currentIdx = player.currentMediaItemIndex.coerceIn(0, max(0, book.tracks.lastIndex))
        val currentPosMs = player.currentPosition.coerceAtLeast(0L)
        val wasPlaying = player.isPlaying || player.playWhenReady

        val streamingItems = buildMediaItemsForBook(book, base)
        if (streamingItems.isEmpty()) return

        player.setMediaItems(streamingItems, currentIdx, currentPosMs)
        player.prepare()
        if (wasPlaying) {
            player.play()
        } else {
            player.pause()
        }
        emitSnapshot()
    }

    private fun switchActiveBookToLocal(bookId: String) {
        val book = activeBook ?: return
        if (book.id != bookId) return
        val currentIdx = player.currentMediaItemIndex.coerceIn(0, max(0, book.tracks.lastIndex))
        val currentPosMs = player.currentPosition.coerceAtLeast(0L)
        val wasPlaying = player.isPlaying || player.playWhenReady

        val localItems = buildMediaItemsForBook(book, app.apiClient.baseUrl())
        if (localItems.isEmpty()) return

        player.setMediaItems(localItems, currentIdx, currentPosMs)
        player.prepare()
        if (wasPlaying) {
            player.play()
        } else {
            player.pause()
        }
        emitSnapshot()
    }

    private fun recordPositionHistory(reason: String) {
        val book = activeBook ?: return
        val trackIdx = player.currentMediaItemIndex.coerceIn(0, max(0, book.tracks.lastIndex))
        val track = book.tracks.getOrNull(trackIdx)
        val posSec = (player.currentPosition / 1000.0).coerceAtLeast(0.0)
        val activeChapterIdx = ChapterTimelineHelper.findActiveChapterIndex(timeline, track?.id, posSec)
        val chapterTitle = timeline.chapters.getOrNull(activeChapterIdx)?.title
        val result = app.playbackHistoryStore.append(
            bookId = book.id,
            trackId = track?.id,
            positionSec = posSec,
            chapterTitle = chapterTitle,
            reason = reason,
        )
        if (!result.deduplicated) {
            serviceScope.launch(Dispatchers.IO) {
                runCatching {
                    app.apiClient.recordPlaybackHistory(
                        bookId = book.id,
                        trackId = result.entry.trackId,
                        positionSec = result.entry.positionSec,
                        chapterTitle = result.entry.chapterTitle,
                        reason = result.entry.reason,
                        createdAt = result.entry.createdAt,
                    )
                }
            }
        }
    }

    private fun seekToTrackAndPosition(trackIndex: Int, positionSec: Double, autoplay: Boolean? = null) {
        if (!player.isPlaying) {
            manualSeekSincePause = true
        }
        val book = activeBook ?: return
        val clampedIdx = trackIndex.coerceIn(0, book.tracks.lastIndex)
        val track = book.tracks[clampedIdx]
        val clampedSec = positionSec.coerceIn(0.0, max(0.0, track.durationSec))
        val clampedPosMs = (clampedSec * 1000.0).toLong()

        cancelPendingSyncAndResume()
        hasUnsyncedLocalChange = true
        localProgressUpdatedAtMs = System.currentTimeMillis()
        recordValidPlaybackPosition(clampedIdx, clampedSec)
        if (clampedIdx != player.currentMediaItemIndex) {
            player.seekTo(clampedIdx, clampedPosMs)
        } else {
            player.seekTo(clampedPosMs)
        }
        if (autoplay == true) player.play() else if (autoplay == false) player.pause()
        flushProgressAndSession(
            forceSession = false,
            clearSession = false,
            overrideTrackIndex = clampedIdx,
            overridePositionSec = clampedSec,
        )
        emitSnapshot()
    }

    private fun seekOverall(overallSec: Double, recordHistory: Boolean = true) {
        val book = activeBook ?: return
        if (recordHistory) {
            recordPositionHistory("seek")
        }
        val resolved = ChapterTimelineHelper.resolveBookPosition(book.tracks, overallSec, book.durationSec) ?: return
        seekToTrackAndPosition(resolved.trackIndex, resolved.trackPositionSec)
    }

    private fun skipBy(deltaSec: Double) {
        val book = activeBook ?: return
        recordPositionHistory("skip")
        if (book.tracks.size > 1) {
            val currentOverall = ChapterTimelineHelper.computeOverallPosition(
                book.tracks,
                player.currentMediaItemIndex,
                player.currentPosition / 1000.0,
            )
            seekOverall(currentOverall + deltaSec, recordHistory = false)
        } else {
            val currentPos = player.currentPosition / 1000.0
            seekToTrackAndPosition(player.currentMediaItemIndex, currentPos + deltaSec)
        }
    }

    private fun nextChapter() {
        val book = activeBook ?: return
        val trackIdx = player.currentMediaItemIndex.coerceIn(0, max(0, book.tracks.lastIndex))
        val track = book.tracks.getOrNull(trackIdx)
        val activeIdx = ChapterTimelineHelper.findActiveChapterIndex(
            timeline,
            track?.id,
            player.currentPosition / 1000.0,
        )
        val target = ChapterTimelineHelper.getNextChapterTarget(timeline, activeIdx) ?: return
        recordPositionHistory("chapter")
        seekToTrackAndPosition(target.trackIndex, target.trackStartSec)
    }

    private fun prevChapter() {
        val book = activeBook ?: return
        if (timeline.chapters.isEmpty()) {
            recordPositionHistory("chapter")
            seekToTrackAndPosition(player.currentMediaItemIndex, 0.0)
            return
        }
        val trackIdx = player.currentMediaItemIndex.coerceIn(0, max(0, book.tracks.lastIndex))
        val track = book.tracks.getOrNull(trackIdx)
        val posSec = player.currentPosition / 1000.0
        val activeIdx = ChapterTimelineHelper.findActiveChapterIndex(timeline, track?.id, posSec)
        val overall = ChapterTimelineHelper.computeOverallPosition(book.tracks, trackIdx, posSec)
        val target = ChapterTimelineHelper.getPrevChapterTarget(timeline, activeIdx, overall) ?: return
        recordPositionHistory("chapter")
        seekToTrackAndPosition(target.chapter.trackIndex, target.chapter.trackStartSec)
    }

    private fun jumpToHistoryEntry(trackId: String?, positionSec: Double) {
        val book = activeBook ?: return
        recordPositionHistory("history_jump")
        val targetTrackIdx = if (!trackId.isNullOrBlank()) {
            book.tracks.indexOfFirst { it.id == trackId }.takeIf { it >= 0 }
                ?: player.currentMediaItemIndex.coerceIn(0, max(0, book.tracks.lastIndex))
        } else {
            player.currentMediaItemIndex.coerceIn(0, max(0, book.tracks.lastIndex))
        }
        seekToTrackAndPosition(targetTrackIdx, positionSec, player.isPlaying)
    }

    private fun cycleSpeed() {
        val speeds = listOf(1.0f, 1.25f, 1.5f, 1.75f, 2.0f)
        val cur = player.playbackParameters.speed
        val next = speeds.firstOrNull { it > cur + 0.05f } ?: speeds.first()
        setPlaybackRate(next)
    }

    private fun applyResolvedBookAudioSettings(bookId: String) {
        val resolved = app.serverConfigStore.resolveBookAudioSettings(bookId)
        app.serverConfigStore.playbackRate = resolved.playbackRate
        app.serverConfigStore.volumeBoostDb = resolved.volumeBoostDb
        app.serverConfigStore.autoNormalizeEnabled = resolved.autoNormalizeEnabled
        app.serverConfigStore.drcEnabled = resolved.drcEnabled
        app.serverConfigStore.eqPreset = resolved.eqPreset
        app.serverConfigStore.eqBandsJson = resolved.eqBandsJson
        player.setPlaybackSpeed(resolved.playbackRate)
        applyVolumeBoost(resolved.volumeBoostDb)
        applyAudioEq(resolved.eqPreset, resolved.eqBandsJson)
    }

    private fun setPlaybackRate(rate: Float) {
        val clamped = rate.coerceIn(0.5f, 3.0f)
        player.setPlaybackSpeed(clamped)
        app.serverConfigStore.playbackRate = clamped
        activeBook?.id?.let { bookId ->
            app.serverConfigStore.updateBookAudioOverride(bookId) { it.copy(playbackRate = clamped) }
        }
        emitSnapshot()
    }

    private fun setVolumeBoostDb(db: Int) {
        val clamped = db.coerceIn(0, 12)
        app.serverConfigStore.volumeBoostDb = clamped
        activeBook?.id?.let { bookId ->
            app.serverConfigStore.updateBookAudioOverride(bookId) { it.copy(volumeBoostDb = clamped) }
        }
        applyVolumeBoost(clamped)
        emitSnapshot()
    }

    private fun applyVolumeBoost(db: Int) {
        val clamped = db.coerceIn(0, 12)
        speechAudioProcessor.configureLeveling(
            manualBoostDb = clamped,
            autoNormalizeEnabled = app.serverConfigStore.autoNormalizeEnabled,
            bookLoudnessLufs = activeBookLoudnessLufs,
            drcEnabled = app.serverConfigStore.drcEnabled,
        )
    }

    private fun setAudioLeveling(
        autoNormalizeEnabled: Boolean,
        bookLoudnessLufs: Double?,
    ) {
        app.serverConfigStore.autoNormalizeEnabled = autoNormalizeEnabled
        activeBookLoudnessLufs = bookLoudnessLufs?.takeIf { it.isFinite() }
        activeBook?.id?.let { bookId ->
            app.serverConfigStore.updateBookAudioOverride(bookId) {
                it.copy(autoNormalizeEnabled = autoNormalizeEnabled)
            }
        }
        applyVolumeBoost(app.serverConfigStore.volumeBoostDb)
        emitSnapshot()
    }

    private fun setDrcEnabled(enabled: Boolean) {
        app.serverConfigStore.drcEnabled = enabled
        activeBook?.id?.let { bookId ->
            app.serverConfigStore.updateBookAudioOverride(bookId) { it.copy(drcEnabled = enabled) }
        }
        applyVolumeBoost(app.serverConfigStore.volumeBoostDb)
        emitSnapshot()
    }

    private fun releaseLoudnessEnhancer() {
        runCatching { loudnessEnhancer?.release() }
        loudnessEnhancer = null
        loudnessEnhancerSessionId = C.AUDIO_SESSION_ID_UNSET
    }

    private fun setAudioEq(preset: String, bandsJson: String) {
        app.serverConfigStore.eqPreset = preset
        app.serverConfigStore.eqBandsJson = bandsJson
        activeBook?.id?.let { bookId ->
            app.serverConfigStore.updateBookAudioOverride(bookId) {
                it.copy(eqPreset = preset, eqBandsJson = bandsJson)
            }
        }
        applyAudioEq(preset, bandsJson)
        emitSnapshot()
    }

    private fun applyAudioEq(preset: String, bandsJson: String) {
        val bandsDb = parseEqBands(bandsJson)
        val active = preset != "off" && bandsDb.any { kotlin.math.abs(it) > 0.01f }
        val sessionId = player.audioSessionId
        if (sessionId == C.AUDIO_SESSION_ID_UNSET || sessionId == 0) {
            if (!active) releaseAudioEqualizer()
            return
        }
        if (!active) {
            runCatching {
                audioEqualizer?.enabled = false
            }
            return
        }
        runCatching {
            if (audioEqualizer == null || audioEqualizerSessionId != sessionId) {
                releaseAudioEqualizer()
                audioEqualizer = Equalizer(0, sessionId)
                audioEqualizerSessionId = sessionId
            }
            val eq = audioEqualizer ?: return
            val targetFreqsHz = floatArrayOf(60f, 230f, 910f, 3600f, 14000f)
            val range = eq.bandLevelRange
            val minMb = range[0].toInt()
            val maxMb = range[1].toInt()
            val numBands = eq.numberOfBands.toInt()
            for (b in 0 until numBands) {
                val centerHz = eq.getCenterFreq(b.toShort()) / 1000f
                var nearestIdx = 0
                var bestDist = Float.MAX_VALUE
                for (i in targetFreqsHz.indices) {
                    val dist = kotlin.math.abs(kotlin.math.ln(centerHz.coerceAtLeast(20f)) - kotlin.math.ln(targetFreqsHz[i]))
                    if (dist < bestDist) {
                        bestDist = dist
                        nearestIdx = i
                    }
                }
                val levelMb = (bandsDb[nearestIdx] * 100f).toInt().coerceIn(minMb, maxMb)
                eq.setBandLevel(b.toShort(), levelMb.toShort())
            }
            eq.enabled = true
        }.onFailure {
            releaseAudioEqualizer()
        }
    }

    private fun releaseAudioEqualizer() {
        runCatching { audioEqualizer?.release() }
        audioEqualizer = null
        audioEqualizerSessionId = C.AUDIO_SESSION_ID_UNSET
    }

    private fun jumpToBookmark(
        targetTrackIndex: Int,
        targetPositionSec: Double,
        bookmarkTitle: String?,
        autoplay: Boolean,
    ) {
        val book = activeBook ?: return
        val existing = bookmarkReturnState
        if (existing != null && existing.bookId == book.id) {
            bookmarkReturnState = existing.copy(
                bookmarkTitle = bookmarkTitle ?: existing.bookmarkTitle,
            )
        } else {
            val curTrackIdx = player.currentMediaItemIndex.coerceIn(0, (book.tracks.size - 1).coerceAtLeast(0))
            val curPosSec = (player.currentPosition / 1000.0).coerceAtLeast(0.0)
            val curOverallSec = ChapterTimelineHelper.computeOverallPosition(book.tracks, curTrackIdx, curPosSec)
            bookmarkReturnState = BookmarkReturnState(
                bookId = book.id,
                trackIndex = curTrackIdx,
                positionSec = curPosSec,
                overallTimeSec = curOverallSec,
                bookmarkTitle = bookmarkTitle,
            )
        }
        seekToTrackAndPosition(targetTrackIndex, targetPositionSec, autoplay)
        emitSnapshot()
    }

    private fun returnFromBookmark() {
        val saved = bookmarkReturnState
        val book = activeBook
        bookmarkReturnState = null
        if (saved != null && book != null && saved.bookId == book.id) {
            seekToTrackAndPosition(saved.trackIndex, saved.positionSec, player.playWhenReady)
        }
        emitSnapshot()
    }

    private fun stayAtBookmarkPosition() {
        bookmarkReturnState = null
        emitSnapshot()
        persistLastPlayedSnapshot()
        flushProgressAndSession(forceSession = false, clearSession = false)
    }

    private fun flushProgressAndSession(
        forceSession: Boolean,
        clearSession: Boolean,
        isFinished: Boolean = false,
        overrideTrackIndex: Int? = null,
        overridePositionSec: Double? = null,
        requireActiveOrDirty: Boolean = false,
    ) {
        val book = activeBook ?: return
        if (bookmarkReturnState?.bookId == book.id) return
        val safePos = resolveSafeSyncPosition(
            mediaItemCount = player.mediaItemCount,
            isPlayerIdle = player.playbackState == Player.STATE_IDLE,
            reportedTrackIndex = player.currentMediaItemIndex,
            reportedPositionSec = player.currentPosition / 1000.0,
            lastValidTrackIndex = lastValidTrackIndex,
            lastValidPositionSec = lastValidPositionSec,
            trackCount = book.tracks.size,
            overrideTrackIndex = overrideTrackIndex,
            overridePositionSec = overridePositionSec,
        ) ?: return
        val trackIdx = safePos.trackIndex
        val track = book.tracks.getOrNull(trackIdx) ?: return
        val posSec = safePos.positionSec
        val overallPos = ChapterTimelineHelper.computeOverallPosition(book.tracks, trackIdx, posSec)

        val sessionPayload = progressSync.buildFlushPayload(
            endPositionSec = overallPos,
            force = forceSession,
            clearAfter = clearSession,
            playbackRate = player.playbackParameters.speed,
        )

        val shouldSyncProgress =
            !requireActiveOrDirty ||
                player.isPlaying ||
                hasUnsyncedLocalChange ||
                overridePositionSec != null ||
                isFinished

        if (shouldSyncProgress) {
            val nowMs = System.currentTimeMillis()
            val nowIso = Instant.ofEpochMilli(nowMs).toString()
            localProgressUpdatedAtMs = nowMs
            if (!player.isPlaying) {
                hasUnsyncedLocalChange = false
            }

            persistLastPlayedSnapshot(overrideTrackIndex = trackIdx, overridePositionSec = posSec)

            val progressReq = UpsertProgressRequest(
                trackId = track.id,
                positionSec = posSec,
                isFinished = isFinished,
                updatedAt = nowIso,
            )
            val localProgressDto = ProgressDto(
                bookId = book.id,
                trackId = track.id,
                positionSec = posSec,
                isFinished = isFinished,
                finishedAt = if (isFinished) nowIso else null,
                clientUpdatedAt = nowIso,
                serverUpdatedAt = nowIso,
            )
            val bookIdToRecord = book.id
            app.applicationScope.launch(Dispatchers.IO) {
                app.offlineSyncStore.recordProgress(bookIdToRecord, progressReq)
                app.downloadStore.updateLocalBookProgress(bookIdToRecord, localProgressDto)
            }
        }

        if (sessionPayload != null) {
            val payloadToRecord = sessionPayload
            app.applicationScope.launch(Dispatchers.IO) {
                app.offlineSyncStore.recordSession(payloadToRecord)
            }
        }

        if (shouldSyncProgress || sessionPayload != null) {
            app.applicationScope.launch(Dispatchers.IO) {
                app.offlineSyncStore.flushAll(app.apiClient, app.downloadStore) { syncedBookId, response ->
                    serviceScope.launch(Dispatchers.Main.immediate) {
                        onServerProgressSynced(syncedBookId, response)
                    }
                }
                app.downloadManager.refreshSnapshot()
            }
        }
    }

    private fun persistLastPlayedSnapshot(
        overrideTrackIndex: Int? = null,
        overridePositionSec: Double? = null,
    ) {
        val book = activeBook ?: return
        if (bookmarkReturnState?.bookId == book.id) return
        val safePos = resolveSafeSyncPosition(
            mediaItemCount = player.mediaItemCount,
            isPlayerIdle = player.playbackState == Player.STATE_IDLE,
            reportedTrackIndex = player.currentMediaItemIndex,
            reportedPositionSec = player.currentPosition / 1000.0,
            lastValidTrackIndex = lastValidTrackIndex,
            lastValidPositionSec = lastValidPositionSec,
            trackCount = book.tracks.size,
            overrideTrackIndex = overrideTrackIndex,
            overridePositionSec = overridePositionSec,
        ) ?: return
        val trackIdx = safePos.trackIndex
        val track = book.tracks.getOrNull(trackIdx) ?: return
        val posSec = safePos.positionSec
        val durSec = if (player.duration > 0) player.duration / 1000.0 else track.durationSec
        val activeIdx = ChapterTimelineHelper.findActiveChapterIndex(timeline, track.id, posSec)
        val chapterTitle = timeline.chapters.getOrNull(activeIdx)?.title
        val overallPos = ChapterTimelineHelper.computeOverallPosition(book.tracks, trackIdx, posSec)
        val overallDur = timeline.totalDurationSec.takeIf { it > 0 } ?: book.durationSec
        val authorText = book.author?.takeIf { it.isNotBlank() }
            ?: book.authors.joinToString(", ") { it.name }

        app.serverConfigStore.lastPlayed = LastPlayedSnapshot(
            bookId = book.id,
            title = book.title,
            author = authorText,
            trackId = track.id,
            trackIndex = trackIdx,
            positionSec = posSec,
            durationSec = durSec,
            chapterTitle = chapterTitle,
            overallPositionSec = overallPos,
            overallDurationSec = overallDur,
            isPlaying = computeEffectiveIsPlaying(
                hasActiveBook = true,
                isPlaying = player.isPlaying,
                playWhenReady = player.playWhenReady || isResuming,
                playbackState = if (isResuming) Player.STATE_BUFFERING else player.playbackState,
            ),
            coverVersion = CoverContentProvider.extractCoverVersionToken(book.coverUrl),
        )
    }

    private fun refreshBookMetadata(bookId: String, coverChanged: Boolean) {
        serviceScope.launch {
            if (coverChanged) {
                withContext(Dispatchers.IO) {
                    CoverContentProvider.invalidateCacheForBook(cacheDir, bookId)
                    if (app.downloadStore.getLocalCoverFile(bookId) != null) {
                        val bytes = runCatching { app.apiClient.fetchCoverBytes(bookId, 512) }.getOrNull()
                        if (bytes != null && bytes.isNotEmpty()) {
                            runCatching {
                                val coverFile = app.downloadStore.coverFileFor(bookId)
                                coverFile.parentFile?.mkdirs()
                                val tmp = File(coverFile.parentFile, "${coverFile.name}.tmp")
                                tmp.writeBytes(bytes)
                                tmp.renameTo(coverFile)
                            }
                        }
                    }
                }
            }

            val fresh = runCatching { app.apiClient.getBook(bookId) }.getOrNull() ?: return@launch

            if (app.downloadStore.updateLocalBookMetadata(bookId, fresh)) {
                app.downloadManager.refreshSnapshot()
            }

            if (activeBook?.id == bookId) {
                activeBook = fresh
                activeBookLoudnessLufs = fresh.loudness?.integratedLufs?.takeIf { it.isFinite() }
                applyVolumeBoost(app.serverConfigStore.volumeBoostDb)
                timeline = ChapterTimelineHelper.buildBookTimeline(fresh)
                val authorText = fresh.author?.takeIf { it.isNotBlank() }
                    ?: fresh.authors.joinToString(", ") { it.name }.ifBlank { "Unknown Author" }
                val coverVersion = CoverContentProvider.extractCoverVersionToken(fresh.coverUrl)
                val coverUri = if (fresh.coverUrl != null || app.downloadStore.getLocalCoverFile(fresh.id) != null) {
                    CoverContentProvider.uriForBook(fresh.id, version = coverVersion)
                } else null

                val itemCount = min(player.mediaItemCount, fresh.tracks.size)
                for (idx in 0 until itemCount) {
                    val existing = player.getMediaItemAt(idx)
                    val track = fresh.tracks[idx]
                    val title = fresh.title.takeIf { it.isNotBlank() } ?: track.title
                    val updatedItem = existing.buildUpon()
                        .setMediaMetadata(
                            MediaMetadata.Builder()
                                .setTitle(title)
                                .setAlbumTitle(fresh.title)
                                .setArtist(authorText)
                                .setArtworkUri(coverUri)
                                .setTrackNumber(idx + 1)
                                .setIsPlayable(true)
                                .setIsBrowsable(false)
                                .build()
                        )
                        .build()
                    player.replaceMediaItem(idx, updatedItem)
                }

                persistLastPlayedSnapshot()
                emitSnapshot()
                WidgetUpdater.requestUpdate(this@AudiobookMediaService)
            } else {
                val last = app.serverConfigStore.lastPlayed
                if (last?.bookId == bookId) {
                    val authorText = fresh.author?.takeIf { it.isNotBlank() }
                        ?: fresh.authors.joinToString(", ") { it.name }
                    app.serverConfigStore.lastPlayed = last.copy(
                        title = fresh.title,
                        author = authorText,
                        coverVersion = CoverContentProvider.extractCoverVersionToken(fresh.coverUrl),
                    )
                    WidgetUpdater.requestUpdate(this@AudiobookMediaService)
                }
            }
        }
    }

    private fun emitSnapshot(includeProgress: Boolean = false, overrideProgress: ProgressDto? = null) {
        val book = activeBook
        val trackIdx = if (book != null && book.tracks.isNotEmpty()) {
            player.currentMediaItemIndex.coerceIn(0, book.tracks.lastIndex)
        } else 0
        val track = book?.tracks?.getOrNull(trackIdx)
        val posSec = if (book != null) max(0.0, player.currentPosition / 1000.0) else 0.0
        val durSec = if (book != null) {
            if (player.duration > 0) player.duration / 1000.0 else (track?.durationSec ?: 0.0)
        } else 0.0

        val progressDto = overrideProgress ?: if (includeProgress && book != null && track != null) {
            val nowIso = Instant.now().toString()
            ProgressDto(
                bookId = book.id,
                trackId = track.id,
                positionSec = posSec,
                isFinished = false,
                clientUpdatedAt = nowIso,
                serverUpdatedAt = nowIso,
            )
        } else null

        val effectiveIsPlaying = computeEffectiveIsPlaying(
            hasActiveBook = book != null,
            isPlaying = player.isPlaying,
            playWhenReady = player.playWhenReady || isResuming,
            playbackState = if (isResuming) Player.STATE_BUFFERING else player.playbackState,
        )

        val snap = NativePlayerStateSnapshot(
            bookId = book?.id,
            trackIndex = trackIdx,
            trackId = track?.id,
            currentTime = posSec,
            duration = durSec,
            isPlaying = effectiveIsPlaying,
            isBuffering = isResuming || player.playbackState == Player.STATE_BUFFERING,
            playbackRate = player.playbackParameters.speed,
            volumeBoostDb = app.serverConfigStore.volumeBoostDb,
            autoNormalizeEnabled = app.serverConfigStore.autoNormalizeEnabled,
            drcEnabled = app.serverConfigStore.drcEnabled,
            bookLoudnessLufs = activeBookLoudnessLufs,
            eqPreset = app.serverConfigStore.eqPreset,
            eqBands = parseEqBands(app.serverConfigStore.eqBandsJson),
            defaultEqPreset = app.serverConfigStore.defaultEqPreset,
            defaultEqBands = parseEqBands(app.serverConfigStore.defaultEqBandsJson),
            sleepTimerKind = sleepTimer.kindName(),
            sleepRemainingSec = sleepTimer.remainingSeconds(),
            sleepDurationSec = sleepTimer.configuredDurationSeconds(),
            rewindSec = app.serverConfigStore.rewindSec,
            forwardSec = app.serverConfigStore.forwardSec,
            useChapterTrack = app.serverConfigStore.useChapterTrack,
            progress = progressDto,
            isPlayingLocal = player.currentMediaItem?.localConfiguration?.uri?.scheme == "file",
            bookmarkReturnOverallSec = bookmarkReturnState?.takeIf { it.bookId == book?.id }?.overallTimeSec,
            bookmarkReturnTitle = bookmarkReturnState?.takeIf { it.bookId == book?.id }?.bookmarkTitle,
        )
        _sharedStateFlow.value = snap

        val nextWidgetState = WidgetPlaybackState(
            bookId = book?.id,
            isPlaying = effectiveIsPlaying,
        )
        if (_widgetPlaybackStateFlow.value != nextWidgetState) {
            _widgetPlaybackStateFlow.value = nextWidgetState
            WidgetUpdater.requestUpdate(this)
        }
    }

    private inner class PlayerListener : Player.Listener {
        override fun onAudioSessionIdChanged(audioSessionId: Int) {
            applyVolumeBoost(app.serverConfigStore.volumeBoostDb)
            applyAudioEq(app.serverConfigStore.eqPreset, app.serverConfigStore.eqBandsJson)
        }

        override fun onIsPlayingChanged(isPlaying: Boolean) {
            val book = activeBook
            val trackIdx = player.currentMediaItemIndex
            val posSec = player.currentPosition / 1000.0
            if (book != null && player.playbackState == Player.STATE_READY && player.mediaItemCount > 0) {
                recordValidPlaybackPosition(trackIdx, posSec)
            }
            val overallPos = if (book != null) {
                ChapterTimelineHelper.computeOverallPosition(
                    book.tracks,
                    trackIdx,
                    posSec,
                )
            } else 0.0

            if (isPlaying && book != null) {
                hasUnsyncedLocalChange = true
                localProgressUpdatedAtMs = System.currentTimeMillis()
                progressSync.onPlayStarted(book.id, overallPos)
                reportPlaybackEvent("play_started")
            } else {
                progressSync.onPaused()
                if (book != null) {
                    if (sleepTimerExpiredJustNow) {
                        sleepTimerExpiredJustNow = false
                    } else {
                        reportPlaybackEvent("play_paused")
                    }
                }
                flushProgressAndSession(forceSession = false, clearSession = false, requireActiveOrDirty = true)
            }
            sleepTimer.onPlayStateChanged(isPlaying)
            updateShakeDetectorState()
            persistLastPlayedSnapshot()
            emitSnapshot(includeProgress = true)
            WidgetUpdater.requestUpdate(this@AudiobookMediaService)
        }

        override fun onPositionDiscontinuity(
            oldPosition: Player.PositionInfo,
            newPosition: Player.PositionInfo,
            reason: Int,
        ) {
            if (reason == Player.DISCONTINUITY_REASON_SEEK && !isApplyingRemoteProgress && activeBook != null) {
                hasUnsyncedLocalChange = true
                localProgressUpdatedAtMs = System.currentTimeMillis()
                recordValidPlaybackPosition(newPosition.mediaItemIndex, newPosition.positionMs / 1000.0)
            }
        }

        override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
            Log.i(TAG, "onPlayWhenReadyChanged playWhenReady=$playWhenReady reason=$reason")
            if (!playWhenReady && reason == Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST) {
                cancelRecovery()
            }
            emitSnapshot()
        }

        override fun onPlayerError(error: PlaybackException) {
            Log.w(TAG, "Player error code=${error.errorCodeName} (${error.errorCode}): ${error.message}", error)
            val trackIdx = player.currentMediaItemIndex.coerceAtLeast(0)
            val posMs = player.currentPosition.coerceAtLeast(0L)
            val shouldPlay = player.playWhenReady

            val delayMs = recoveryManager.onError(
                trackIndex = trackIdx,
                positionMs = posMs,
                shouldPlay = shouldPlay,
                isRecoverable = isRecoverableErrorCode(error.errorCode),
            )
            val savedTarget = recoveryManager.savedTarget
            if (savedTarget != null && (savedTarget.positionMs > 0L || savedTarget.trackIndex > 0)) {
                recordValidPlaybackPosition(savedTarget.trackIndex, savedTarget.positionMs / 1000.0)
            }
            flushProgressAndSession(forceSession = false, clearSession = false, requireActiveOrDirty = true)

            if (delayMs != null) {
                recoveryJob?.cancel()
                recoveryJob = serviceScope.launch {
                    Log.i(TAG, "Scheduling playback recovery in ${delayMs}ms (attempt ${recoveryManager.attemptCount})")
                    delay(delayMs)
                    if (activeBook != null && player.playbackState == Player.STATE_IDLE) {
                        recoveryManager.savedTarget?.let { executeRecovery(it) }
                    }
                }
            }
            emitSnapshot()
        }

        override fun onPlaybackStateChanged(playbackState: Int) {
            Log.i(TAG, "onPlaybackStateChanged state=$playbackState")
            if (playbackState == Player.STATE_READY) {
                cancelRecovery()
            }
            if (playbackState == Player.STATE_ENDED && activeBook != null) {
                val book = activeBook!!
                val lastIdx = book.tracks.lastIndex
                val lastTrack = book.tracks.getOrNull(lastIdx)
                if (lastTrack != null) {
                    val endPos = if (player.duration > 0) player.duration / 1000.0 else lastTrack.durationSec
                    flushProgressAndSession(
                        forceSession = true,
                        clearSession = true,
                        isFinished = true,
                        overrideTrackIndex = lastIdx,
                        overridePositionSec = endPos,
                    )
                } else {
                    flushProgressAndSession(forceSession = true, clearSession = true)
                }
            }
            emitSnapshot()
        }

        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
            val book = activeBook
            if (book != null && player.mediaItemCount > 0 && player.playbackState != Player.STATE_IDLE) {
                recordValidPlaybackPosition(player.currentMediaItemIndex, player.currentPosition / 1000.0)
            }
            persistLastPlayedSnapshot()
            emitSnapshot(includeProgress = true)
            WidgetUpdater.requestUpdate(this@AudiobookMediaService)
        }
    }

    private fun handleMediaKeyEvent(keyEvent: KeyEvent): Boolean {
        val action = resolveMediaKeyAction(keyEvent.keyCode)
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
            MediaKeyAction.PLAY_PAUSE -> {
                when (mediaButtonDetector.onPlayPauseTap(SystemClock.elapsedRealtime(), player.isPlaying)) {
                    MediaButtonAction.TOGGLE_PLAY_PAUSE -> {
                        if (shouldPauseOnTogglePlay(true, isResuming, player.isPlaying, player.playWhenReady, player.playbackState)) pausePlayback() else resumePlayback()
                    }
                    MediaButtonAction.RESUME_AND_REWIND -> {
                        skipBy(-app.serverConfigStore.rewindSec.toDouble())
                        resumePlayback(skipRemoteSync = true)
                        val store = app.serverConfigStore
                        if (store.headsetRewindToneEnabled) {
                            val loudness = store.headsetRewindToneLoudness ?: 80
                            playToneWithDucking(
                                event = ToneEvent.HEADSET_REWIND,
                                presetKey = store.headsetRewindTonePreset,
                                loudnessPercent = loudness,
                            )
                        }
                    }
                }
            }
            MediaKeyAction.NEXT_CHAPTER -> nextChapter()
            MediaKeyAction.FORWARD -> skipBy(app.serverConfigStore.forwardSec.toDouble())
            MediaKeyAction.REWIND -> skipBy(-app.serverConfigStore.rewindSec.toDouble())
            MediaKeyAction.STOP -> pausePlayback()
        }
        return true
    }

    private inner class SessionCallback : MediaLibrarySession.Callback {

        override fun onConnect(
            session: MediaSession,
            controller: MediaSession.ControllerInfo,
        ): MediaSession.ConnectionResult {
            val sessionCommands = MediaSession.ConnectionResult.DEFAULT_SESSION_AND_LIBRARY_COMMANDS
                .buildUpon()
                .add(SessionCommand(CMD_REWIND, Bundle.EMPTY))
                .add(SessionCommand(CMD_FORWARD, Bundle.EMPTY))
                .add(SessionCommand(CMD_PREV_CHAPTER, Bundle.EMPTY))
                .add(SessionCommand(CMD_NEXT_CHAPTER, Bundle.EMPTY))
                .add(SessionCommand(CMD_CYCLE_SPEED, Bundle.EMPTY))
                .add(SessionCommand(CMD_PLAY_BOOK, Bundle.EMPTY))
                .add(SessionCommand(CMD_SEEK_OVERALL, Bundle.EMPTY))
                .add(SessionCommand(CMD_SEEK_TRACK, Bundle.EMPTY))
                .add(SessionCommand(CMD_SELECT_TRACK, Bundle.EMPTY))
                .add(SessionCommand(CMD_SELECT_CHAPTER, Bundle.EMPTY))
                .add(SessionCommand(CMD_JUMP_TO_BOOKMARK, Bundle.EMPTY))
                .add(SessionCommand(CMD_RETURN_FROM_BOOKMARK, Bundle.EMPTY))
                .add(SessionCommand(CMD_STAY_AT_BOOKMARK, Bundle.EMPTY))
                .add(SessionCommand(CMD_JUMP_HISTORY_ENTRY, Bundle.EMPTY))
                .add(SessionCommand(CMD_SKIP, Bundle.EMPTY))
                .add(SessionCommand(CMD_SET_SPEED, Bundle.EMPTY))
                .add(SessionCommand(CMD_SET_VOLUME_BOOST, Bundle.EMPTY))
                .add(SessionCommand(CMD_SET_AUDIO_LEVELING, Bundle.EMPTY))
                .add(SessionCommand(CMD_SET_DRC_ENABLED, Bundle.EMPTY))
                .add(SessionCommand(CMD_SET_AUDIO_EQ, Bundle.EMPTY))
                .add(SessionCommand(CMD_SET_SLEEP_MINUTES, Bundle.EMPTY))
                .add(SessionCommand(CMD_SET_SLEEP_SECONDS, Bundle.EMPTY))
                .add(SessionCommand(CMD_SET_SLEEP_EOC, Bundle.EMPTY))
                .add(SessionCommand(CMD_UPDATE_PREFS, Bundle.EMPTY))
                .add(SessionCommand(CMD_PLAY_TONE_PREVIEW, Bundle.EMPTY))
                .add(SessionCommand(CMD_CLOSE_PLAYER, Bundle.EMPTY))
                .add(SessionCommand(CMD_DISMISS_BOOKS_WITHOUT_SYNC, Bundle.EMPTY))
                .add(SessionCommand(CMD_RESTORE_MINI_PLAYER, Bundle.EMPTY))
                .add(SessionCommand(CMD_RESUME_LAST, Bundle.EMPTY))
                .add(SessionCommand(CMD_MEDIA_KEY, Bundle.EMPTY))
                .add(SessionCommand(CMD_REFRESH_BOOK_METADATA, Bundle.EMPTY))
                .add(SessionCommand(CMD_TOGGLE_PLAY, Bundle.EMPTY))
                .add(SessionCommand(CMD_SYNC_REMOTE_PROGRESS, Bundle.EMPTY))
                .add(SessionCommand(CMD_APPLY_REMOTE_PROGRESS, Bundle.EMPTY))
                .build()

            val isInternalController = controller.packageName == packageName
            return MediaSession.ConnectionResult.AcceptedResultBuilder(session, controller)
                .setAvailablePlayerCommands(buildAvailablePlayerCommands(isInternalController))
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
                CMD_REWIND -> {
                    val rewindSec = app.serverConfigStore.rewindSec.toDouble()
                    if (activeBook != null) {
                        skipBy(-rewindSec)
                        WidgetUpdater.requestUpdate(this@AudiobookMediaService)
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
                                WidgetUpdater.requestUpdate(this@AudiobookMediaService)
                                SessionResult(SessionResult.RESULT_SUCCESS)
                            }
                        }
                    }
                }
                CMD_FORWARD -> skipBy(app.serverConfigStore.forwardSec.toDouble())
                CMD_PREV_CHAPTER -> prevChapter()
                CMD_NEXT_CHAPTER -> nextChapter()
                CMD_CYCLE_SPEED -> cycleSpeed()
                CMD_SKIP -> skipBy(args.getDouble(ARG_DELTA_SEC, 0.0))
                CMD_SEEK_TRACK -> {
                    recordPositionHistory("seek")
                    seekToTrackAndPosition(player.currentMediaItemIndex, args.getDouble(ARG_POSITION_SEC, 0.0))
                }
                CMD_SEEK_OVERALL -> seekOverall(args.getDouble(ARG_POSITION_SEC, 0.0))
                CMD_SELECT_TRACK -> {
                    val idx = args.getInt(ARG_TRACK_INDEX, 0)
                    val startSec = args.getDouble(ARG_POSITION_SEC, 0.0)
                    val autoplay = args.getBoolean(ARG_AUTOPLAY, true)
                    recordPositionHistory("chapter")
                    seekToTrackAndPosition(idx, startSec, autoplay)
                }
                CMD_SELECT_CHAPTER -> {
                    val chId = args.getString(ARG_CHAPTER_ID)
                    val autoplay = args.getBoolean(ARG_AUTOPLAY, true)
                    val ch = timeline.chapters.firstOrNull { it.id == chId }
                    if (ch != null) {
                        recordPositionHistory("chapter")
                        seekToTrackAndPosition(ch.trackIndex, ch.trackStartSec, autoplay)
                    }
                }
                CMD_JUMP_HISTORY_ENTRY -> {
                    val trackId = args.getString(ARG_TRACK_ID)?.takeIf { it.isNotBlank() }
                    val posSec = args.getDouble(ARG_POSITION_SEC, 0.0)
                    jumpToHistoryEntry(trackId, posSec)
                }
                CMD_JUMP_TO_BOOKMARK -> {
                    val idx = args.getInt(ARG_TRACK_INDEX, 0)
                    val posSec = args.getDouble(ARG_POSITION_SEC, 0.0)
                    val title = args.getString(ARG_BOOKMARK_TITLE)?.takeIf { it.isNotBlank() }
                    val autoplay = args.getBoolean(ARG_AUTOPLAY, true)
                    jumpToBookmark(idx, posSec, title, autoplay)
                }
                CMD_RETURN_FROM_BOOKMARK -> returnFromBookmark()
                CMD_STAY_AT_BOOKMARK -> stayAtBookmarkPosition()
                CMD_SET_SPEED -> setPlaybackRate(args.getFloat(ARG_SPEED, 1.0f))
                CMD_SET_VOLUME_BOOST -> setVolumeBoostDb(args.getInt(ARG_VOLUME_BOOST_DB, 0))
                CMD_SET_AUDIO_LEVELING -> {
                    val lufs = args.getDouble(ARG_BOOK_LOUDNESS_LUFS, Double.NaN)
                    setAudioLeveling(
                        autoNormalizeEnabled = args.getBoolean(ARG_AUTO_NORMALIZE, true),
                        bookLoudnessLufs = if (lufs.isFinite()) lufs else null,
                    )
                }
                CMD_SET_DRC_ENABLED -> setDrcEnabled(args.getBoolean(ARG_DRC_ENABLED, false))
                CMD_SET_AUDIO_EQ -> setAudioEq(
                    args.getString(ARG_EQ_PRESET, "off") ?: "off",
                    args.getString(ARG_EQ_BANDS_JSON, "[0,0,0,0,0]") ?: "[0,0,0,0,0]",
                )
                CMD_SET_SLEEP_MINUTES -> {
                    val mins = args.getInt(ARG_MINUTES, 0)
                    if (mins > 0) {
                        val clamped = mins.coerceIn(1, 720)
                        app.serverConfigStore.sleepTimerKind = "minutes"
                        app.serverConfigStore.sleepTimerMinutes = clamped
                        sleepTimer.setMinutes(clamped, player.isPlaying)
                        reportPlaybackEvent("sleep_timer_set", sleepTimerLabel = "$clamped min")
                    } else {
                        app.serverConfigStore.sleepTimerKind = "off"
                        app.serverConfigStore.sleepTimerMinutes = null
                        sleepTimer.setOff()
                        reportPlaybackEvent("sleep_timer_cancelled")
                    }
                    updateShakeDetectorState()
                    emitSnapshot()
                }
                CMD_SET_SLEEP_SECONDS -> {
                    val secs = args.getInt(ARG_SECONDS, 0)
                    if (secs > 0) {
                        val clamped = secs.coerceIn(1, 720 * 60)
                        app.serverConfigStore.sleepTimerKind = "minutes"
                        app.serverConfigStore.sleepTimerMinutes = ((clamped + 30) / 60).coerceIn(1, 720)
                        sleepTimer.setSeconds(clamped, player.isPlaying)
                        reportPlaybackEvent(
                            "sleep_timer_set",
                            sleepTimerLabel = formatSleepDurationShort(clamped),
                        )
                    } else {
                        app.serverConfigStore.sleepTimerKind = "off"
                        app.serverConfigStore.sleepTimerMinutes = null
                        sleepTimer.setOff()
                        reportPlaybackEvent("sleep_timer_cancelled")
                    }
                    updateShakeDetectorState()
                    emitSnapshot()
                }
                CMD_SET_SLEEP_EOC -> {
                    app.serverConfigStore.sleepTimerKind = "end_of_chapter"
                    app.serverConfigStore.sleepTimerMinutes = null
                    sleepTimer.setEndOfChapter(currentActiveChapterId())
                    reportPlaybackEvent("sleep_timer_set", sleepTimerLabel = "End of chapter")
                    updateShakeDetectorState()
                    emitSnapshot()
                }
                CMD_UPDATE_PREFS -> {
                    if (args.containsKey(ARG_REWIND_SEC)) {
                        app.serverConfigStore.rewindSec = args.getInt(ARG_REWIND_SEC, 15)
                    }
                    if (args.containsKey(ARG_FORWARD_SEC)) {
                        app.serverConfigStore.forwardSec = args.getInt(ARG_FORWARD_SEC, 15)
                    }
                    if (args.containsKey(ARG_SMART_REWIND_ENABLED)) {
                        app.serverConfigStore.smartRewindEnabled =
                            args.getBoolean(ARG_SMART_REWIND_ENABLED, false)
                    }
                    if (args.containsKey(ARG_SMART_REWIND_MAX_SEC)) {
                        app.serverConfigStore.smartRewindMaxSec =
                            args.getInt(ARG_SMART_REWIND_MAX_SEC, 30)
                    }
                    if (args.containsKey(ARG_USE_CHAPTER_TRACK)) {
                        app.serverConfigStore.useChapterTrack = args.getBoolean(ARG_USE_CHAPTER_TRACK, true)
                    }
                    if (args.containsKey(ARG_SHOW_CHAPTER_SKIP_BUTTONS)) {
                        app.serverConfigStore.showChapterSkipButtons =
                            args.getBoolean(ARG_SHOW_CHAPTER_SKIP_BUTTONS, false)
                    }
                    if (args.containsKey(ARG_SHAKE_TO_RESET)) {
                        app.serverConfigStore.shakeToResetSleepTimer =
                            args.getBoolean(ARG_SHAKE_TO_RESET, false)
                    }
                    if (args.containsKey(ARG_SHAKE_INTENSITY)) {
                        val intensity = args.getInt(ARG_SHAKE_INTENSITY, ShakeIntensity.DEFAULT_VALUE)
                        app.serverConfigStore.shakeToResetIntensity = intensity.coerceIn(0, 100)
                        shakeDetector.setIntensity(app.serverConfigStore.shakeToResetIntensity)
                    }
                    if (args.containsKey(ARG_SHAKE_WINDOW_SEC)) {
                        app.serverConfigStore.shakeToResetWindowSec = args.getInt(ARG_SHAKE_WINDOW_SEC, 0)
                    }
                    if (args.containsKey(ARG_RESET_TONE_ENABLED)) {
                        app.serverConfigStore.sleepTimerResetToneEnabled =
                            args.getBoolean(ARG_RESET_TONE_ENABLED, true)
                    }
                    if (args.containsKey(ARG_RESET_TONE_PRESET)) {
                        app.serverConfigStore.sleepTimerResetTonePreset =
                            args.getString(ARG_RESET_TONE_PRESET) ?: "soft_chime"
                    }
                    if (args.containsKey(ARG_RESET_TONE_LOUDNESS)) {
                        val v = args.getInt(ARG_RESET_TONE_LOUDNESS, -1)
                        app.serverConfigStore.sleepTimerResetToneLoudness = if (v in 0..100) v else null
                    }
                    if (args.containsKey(ARG_WARNING_TONE_ENABLED)) {
                        app.serverConfigStore.sleepTimerWarningToneEnabled =
                            args.getBoolean(ARG_WARNING_TONE_ENABLED, false)
                    }
                    if (args.containsKey(ARG_WARNING_LEAD_SEC)) {
                        app.serverConfigStore.sleepTimerWarningLeadSec = args.getInt(ARG_WARNING_LEAD_SEC, 30)
                    }
                    if (args.containsKey(ARG_DEFAULT_EQ_PRESET)) {
                        app.serverConfigStore.defaultEqPreset =
                            args.getString(ARG_DEFAULT_EQ_PRESET, "off") ?: "off"
                    }
                    if (args.containsKey(ARG_DEFAULT_EQ_BANDS_JSON)) {
                        app.serverConfigStore.defaultEqBandsJson =
                            args.getString(ARG_DEFAULT_EQ_BANDS_JSON, "[0,0,0,0,0]") ?: "[0,0,0,0,0]"
                    }
                    if (args.containsKey(ARG_WARNING_TONE_PRESET)) {
                        app.serverConfigStore.sleepTimerWarningTonePreset =
                            args.getString(ARG_WARNING_TONE_PRESET) ?: "soft_chime"
                    }
                    if (args.containsKey(ARG_WARNING_TONE_LOUDNESS)) {
                        val v = args.getInt(ARG_WARNING_TONE_LOUDNESS, -1)
                        app.serverConfigStore.sleepTimerWarningToneLoudness = if (v in 0..100) v else null
                    }
                    if (args.containsKey(ARG_HEADSET_REWIND_TONE_ENABLED)) {
                        app.serverConfigStore.headsetRewindToneEnabled =
                            args.getBoolean(ARG_HEADSET_REWIND_TONE_ENABLED, false)
                    }
                    if (args.containsKey(ARG_HEADSET_REWIND_TONE_PRESET)) {
                        app.serverConfigStore.headsetRewindTonePreset =
                            args.getString(ARG_HEADSET_REWIND_TONE_PRESET) ?: "soft_ping"
                    }
                    if (args.containsKey(ARG_HEADSET_REWIND_TONE_LOUDNESS)) {
                        val v = args.getInt(ARG_HEADSET_REWIND_TONE_LOUDNESS, -1)
                        app.serverConfigStore.headsetRewindToneLoudness = if (v in 0..100) v else null
                    }
                    if (args.containsKey(ARG_SLEEP_TIMER_KIND)) {
                        val kind = args.getString(ARG_SLEEP_TIMER_KIND) ?: "off"
                        val mins = if (args.containsKey(ARG_SLEEP_TIMER_MINUTES)) {
                            args.getInt(ARG_SLEEP_TIMER_MINUTES, 0).takeIf { it > 0 }
                        } else {
                            app.serverConfigStore.sleepTimerMinutes
                        }
                        app.serverConfigStore.sleepTimerKind = kind
                        app.serverConfigStore.sleepTimerMinutes = if (kind == "minutes") mins else null
                        sleepTimer.restoreFromPreferences(
                            kind = app.serverConfigStore.sleepTimerKind,
                            minutes = app.serverConfigStore.sleepTimerMinutes,
                            isCurrentlyPlaying = player.isPlaying,
                            currentChapterId = currentActiveChapterId(),
                        )
                    }
                    updateShakeDetectorState()
                    session.setMediaButtonPreferences(buildMediaButtonPreferences())
                    emitSnapshot()
                    WidgetUpdater.requestUpdate(this@AudiobookMediaService)
                }
                CMD_PLAY_TONE_PREVIEW -> {
                    val event = ToneEvent.fromKey(args.getString(ARG_TONE_EVENT))
                    val presetKey = args.getString(ARG_TONE_PRESET)
                    val loudness = args.getInt(ARG_TONE_PREVIEW_LOUDNESS, 80)
                    playToneWithDucking(
                        event = event,
                        presetKey = presetKey,
                        loudnessPercent = loudness,
                    )
                }
                CMD_CLOSE_PLAYER -> {
                    val preserveMiniPlayerState = args.getBoolean(ARG_PRESERVE_MINI_PLAYER_STATE, false)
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
                    updateShakeDetectorState()
                    emitSnapshot()
                    WidgetUpdater.requestUpdate(this@AudiobookMediaService)
                }
                CMD_DISMISS_BOOKS_WITHOUT_SYNC -> {
                    val rawJson = args.getString(ARG_BOOK_IDS_JSON)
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
                CMD_RESTORE_MINI_PLAYER -> {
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
                CMD_TOGGLE_PLAY -> {
                    if (shouldPauseOnTogglePlay(activeBook != null, isResuming, player.isPlaying, player.playWhenReady, player.playbackState)) {
                        pausePlayback()
                    } else {
                        resumePlayback()
                    }
                }
                CMD_SYNC_REMOTE_PROGRESS -> syncActiveBookFromServer()
                CMD_APPLY_REMOTE_PROGRESS -> {
                    val rawJson = args.getString(ARG_PROGRESS_JSON)
                    if (!rawJson.isNullOrBlank()) {
                        runCatching { json.decodeFromString<ProgressDto>(rawJson) }.getOrNull()?.let {
                            applyRemoteProgressToPausedPlayer(it)
                        }
                    }
                }
                CMD_PLAY_BOOK -> {
                    val bookId = args.getString(ARG_BOOK_ID)
                    val trackId = args.getString(ARG_TRACK_ID)
                    val pos = if (args.containsKey(ARG_POSITION_SEC)) args.getDouble(ARG_POSITION_SEC) else null
                    val autoplay = args.getBoolean(ARG_AUTOPLAY, true)
                    if (!bookId.isNullOrBlank()) {
                        serviceScope.launch { loadAndPlayBook(bookId, trackId, pos, autoplay) }
                    }
                }
                CMD_RESUME_LAST -> {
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
                CMD_MEDIA_KEY -> {
                    val keyEvent = BundleCompat.getParcelable(args, ARG_KEY_EVENT, KeyEvent::class.java)
                    if (keyEvent != null) {
                        handleMediaKeyEvent(keyEvent)
                    }
                }
                CMD_REFRESH_BOOK_METADATA -> {
                    val bookId = args.getString(ARG_BOOK_ID)?.takeIf { it.isNotBlank() }
                    val coverChanged = args.getBoolean(ARG_COVER_CHANGED, false)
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
                val items = runCatching { browseTree.getChildren(parentId) }.getOrDefault(emptyList())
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
                val results = runCatching { browseTree.search(query) }.getOrDefault(emptyList())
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
                val results = runCatching { browseTree.search(query) }.getOrDefault(emptyList())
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
            serviceScope.launch {
                loadAndPlayBook(bookId, autoplay = true)
            }
            return Futures.immediateFuture(
                MediaSession.MediaItemsWithStartPosition(emptyList(), C.INDEX_UNSET, C.TIME_UNSET)
            )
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

    enum class MediaKeyAction {
        PLAY_PAUSE,
        NEXT_CHAPTER,
        FORWARD,
        REWIND,
        STOP,
    }

    companion object {
        private const val TAG = "AudiobookMediaService"
        private val _sharedStateFlow = MutableStateFlow(NativePlayerStateSnapshot())
        val sharedStateFlow: StateFlow<NativePlayerStateSnapshot> = _sharedStateFlow.asStateFlow()
        private val _sharedActiveBookFlow = MutableStateFlow<BookDetailDto?>(null)
        val sharedActiveBookFlow: StateFlow<BookDetailDto?> = _sharedActiveBookFlow.asStateFlow()
        private val _widgetPlaybackStateFlow = MutableStateFlow(WidgetPlaybackState())
        val widgetPlaybackStateFlow: StateFlow<WidgetPlaybackState> = _widgetPlaybackStateFlow.asStateFlow()
        private val _playerClearedEvents = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
        val playerClearedEvents: SharedFlow<Unit> = _playerClearedEvents.asSharedFlow()

        const val CMD_REWIND = "com.audiobookserver.app.CMD_REWIND"
        const val CMD_FORWARD = "com.audiobookserver.app.CMD_FORWARD"
        const val CMD_PREV_CHAPTER = "com.audiobookserver.app.CMD_PREV_CHAPTER"
        const val CMD_NEXT_CHAPTER = "com.audiobookserver.app.CMD_NEXT_CHAPTER"
        const val CMD_CYCLE_SPEED = "com.audiobookserver.app.CMD_CYCLE_SPEED"

        const val CMD_PLAY_BOOK = "com.audiobookserver.app.CMD_PLAY_BOOK"
        const val CMD_SEEK_TRACK = "com.audiobookserver.app.CMD_SEEK_TRACK"
        const val CMD_SEEK_OVERALL = "com.audiobookserver.app.CMD_SEEK_OVERALL"
        const val CMD_SELECT_TRACK = "com.audiobookserver.app.CMD_SELECT_TRACK"
        const val CMD_SELECT_CHAPTER = "com.audiobookserver.app.CMD_SELECT_CHAPTER"
        const val CMD_JUMP_TO_BOOKMARK = "com.audiobookserver.app.CMD_JUMP_TO_BOOKMARK"
        const val CMD_RETURN_FROM_BOOKMARK = "com.audiobookserver.app.CMD_RETURN_FROM_BOOKMARK"
        const val CMD_STAY_AT_BOOKMARK = "com.audiobookserver.app.CMD_STAY_AT_BOOKMARK"
        const val CMD_JUMP_HISTORY_ENTRY = "com.audiobookserver.app.CMD_JUMP_HISTORY_ENTRY"
        const val CMD_SKIP = "com.audiobookserver.app.CMD_SKIP"
        const val CMD_SET_SPEED = "com.audiobookserver.app.CMD_SET_SPEED"
        const val CMD_SET_VOLUME_BOOST = "com.audiobookserver.app.CMD_SET_VOLUME_BOOST"
        const val CMD_SET_AUDIO_LEVELING = "com.audiobookserver.app.CMD_SET_AUDIO_LEVELING"
        const val CMD_SET_DRC_ENABLED = "com.audiobookserver.app.CMD_SET_DRC_ENABLED"
        const val CMD_SET_AUDIO_EQ = "com.audiobookserver.app.CMD_SET_AUDIO_EQ"
        const val CMD_SET_SLEEP_MINUTES = "com.audiobookserver.app.CMD_SET_SLEEP_MINUTES"
        const val CMD_SET_SLEEP_SECONDS = "com.audiobookserver.app.CMD_SET_SLEEP_SECONDS"
        const val CMD_SET_SLEEP_EOC = "com.audiobookserver.app.CMD_SET_SLEEP_EOC"
        const val CMD_UPDATE_PREFS = "com.audiobookserver.app.CMD_UPDATE_PREFS"
        const val CMD_PLAY_TONE_PREVIEW = "com.audiobookserver.app.CMD_PLAY_TONE_PREVIEW"
        const val CMD_CLOSE_PLAYER = "com.audiobookserver.app.CMD_CLOSE_PLAYER"
        const val CMD_DISMISS_BOOKS_WITHOUT_SYNC = "com.audiobookserver.app.CMD_DISMISS_BOOKS_WITHOUT_SYNC"
        const val CMD_RESTORE_MINI_PLAYER = "com.audiobookserver.app.CMD_RESTORE_MINI_PLAYER"
        const val CMD_RESUME_LAST = "com.audiobookserver.app.CMD_RESUME_LAST"
        const val CMD_MEDIA_KEY = "com.audiobookserver.app.CMD_MEDIA_KEY"
        const val CMD_REFRESH_BOOK_METADATA = "com.audiobookserver.app.CMD_REFRESH_BOOK_METADATA"
        const val CMD_TOGGLE_PLAY = "com.audiobookserver.app.CMD_TOGGLE_PLAY"
        const val CMD_SYNC_REMOTE_PROGRESS = "com.audiobookserver.app.CMD_SYNC_REMOTE_PROGRESS"
        const val CMD_APPLY_REMOTE_PROGRESS = "com.audiobookserver.app.CMD_APPLY_REMOTE_PROGRESS"

        const val ARG_BOOK_ID = "bookId"
        const val ARG_BOOK_IDS_JSON = "bookIdsJson"
        const val ARG_COVER_CHANGED = "coverChanged"
        const val ARG_PROGRESS_JSON = "progressJson"
        const val ARG_TRACK_ID = "trackId"
        const val ARG_TRACK_INDEX = "trackIndex"
        const val ARG_CHAPTER_ID = "chapterId"
        const val ARG_BOOKMARK_TITLE = "bookmarkTitle"
        const val ARG_POSITION_SEC = "positionSec"
        const val ARG_DELTA_SEC = "deltaSec"
        const val ARG_AUTOPLAY = "autoplay"
        const val ARG_PRESERVE_MINI_PLAYER_STATE = "preserveMiniPlayerState"
        const val ARG_SPEED = "speed"
        const val ARG_VOLUME_BOOST_DB = "volumeBoostDb"
        const val ARG_AUTO_NORMALIZE = "autoNormalizeEnabled"
        const val ARG_DRC_ENABLED = "drcEnabled"
        const val ARG_BOOK_LOUDNESS_LUFS = "bookLoudnessLufs"
        const val ARG_EQ_PRESET = "eqPreset"
        const val ARG_EQ_BANDS_JSON = "eqBandsJson"
        const val ARG_DEFAULT_EQ_PRESET = "defaultEqPreset"
        const val ARG_DEFAULT_EQ_BANDS_JSON = "defaultEqBandsJson"
        const val ARG_MINUTES = "minutes"
        const val ARG_SECONDS = "seconds"
        const val ARG_REWIND_SEC = "rewindSec"
        const val ARG_FORWARD_SEC = "forwardSec"
        const val ARG_SMART_REWIND_ENABLED = "smartRewindEnabled"
        const val ARG_SMART_REWIND_MAX_SEC = "smartRewindMaxSec"
        const val ARG_USE_CHAPTER_TRACK = "useChapterTrack"
        const val ARG_SHOW_CHAPTER_SKIP_BUTTONS = "showChapterSkipButtons"
        const val ARG_SLEEP_TIMER_KIND = "sleepTimerKind"
        const val ARG_SLEEP_TIMER_MINUTES = "sleepTimerMinutes"
        const val ARG_SHAKE_TO_RESET = "shakeToResetSleepTimer"
        const val ARG_SHAKE_INTENSITY = "shakeToResetIntensity"
        const val ARG_SHAKE_WINDOW_SEC = "shakeToResetWindowSec"
        const val ARG_RESET_TONE_ENABLED = "sleepTimerResetToneEnabled"
        const val ARG_RESET_TONE_PRESET = "sleepTimerResetTonePreset"
        const val ARG_RESET_TONE_LOUDNESS = "sleepTimerResetToneLoudness"
        const val ARG_WARNING_TONE_ENABLED = "sleepTimerWarningToneEnabled"
        const val ARG_WARNING_LEAD_SEC = "sleepTimerWarningLeadSec"
        const val ARG_WARNING_TONE_PRESET = "sleepTimerWarningTonePreset"
        const val ARG_WARNING_TONE_LOUDNESS = "sleepTimerWarningToneLoudness"
        const val ARG_HEADSET_REWIND_TONE_ENABLED = "headsetRewindToneEnabled"
        const val ARG_HEADSET_REWIND_TONE_PRESET = "headsetRewindTonePreset"
        const val ARG_HEADSET_REWIND_TONE_LOUDNESS = "headsetRewindToneLoudness"
        private const val TONE_DUCK_VOLUME = 0.25f
        const val ARG_TONE_EVENT = "toneEvent"
        const val ARG_TONE_PRESET = "tonePreset"
        const val ARG_TONE_PREVIEW_LOUDNESS = "tonePreviewLoudness"
        const val ARG_KEY_EVENT = "keyEvent"

        private const val PASSIVE_SYNC_DEBOUNCE_MS = 1_000L
        private const val RESUME_SYNC_TIMEOUT_MS = 2_500L
        private const val UNREACHABLE_SKIP_WINDOW_MS = 30_000L

        fun resolveMediaKeyAction(keyCode: Int): MediaKeyAction? = when (keyCode) {
            KeyEvent.KEYCODE_HEADSETHOOK,
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE,
            KeyEvent.KEYCODE_MEDIA_PAUSE,
            KeyEvent.KEYCODE_MEDIA_PLAY -> MediaKeyAction.PLAY_PAUSE
            KeyEvent.KEYCODE_MEDIA_NEXT -> MediaKeyAction.NEXT_CHAPTER
            KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> MediaKeyAction.FORWARD
            KeyEvent.KEYCODE_MEDIA_PREVIOUS,
            KeyEvent.KEYCODE_MEDIA_REWIND -> MediaKeyAction.REWIND
            KeyEvent.KEYCODE_MEDIA_STOP -> MediaKeyAction.STOP
            else -> null
        }

        fun isHandledMediaKeyCode(keyCode: Int): Boolean = resolveMediaKeyAction(keyCode) != null

        fun buildMediaButtonPreferences(
            rewindSec: Int,
            forwardSec: Int,
        ): ImmutableList<CommandButton> = ImmutableList.of(
            CommandButton.Builder(CommandButton.ICON_REWIND)
                .setDisplayName("Rewind ${rewindSec}s")
                .setCustomIconResId(R.drawable.ic_rewind)
                .setSessionCommand(SessionCommand(CMD_REWIND, Bundle()))
                .setSlots(CommandButton.SLOT_BACK)
                .build(),
            CommandButton.Builder(CommandButton.ICON_FAST_FORWARD)
                .setDisplayName("Forward ${forwardSec}s")
                .setCustomIconResId(R.drawable.ic_forward)
                .setSessionCommand(SessionCommand(CMD_FORWARD, Bundle()))
                .setSlots(CommandButton.SLOT_FORWARD)
                .build(),
        )

        private val EXTERNAL_CONTROLLER_REMOVED_PLAYER_COMMANDS = setOf(
            Player.COMMAND_SEEK_TO_PREVIOUS,
            Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM,
            Player.COMMAND_SEEK_TO_NEXT,
            Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM,
        )

        fun removedPlayerCommandsForController(isInternalController: Boolean): Set<Int> =
            if (isInternalController) emptySet() else EXTERNAL_CONTROLLER_REMOVED_PLAYER_COMMANDS

        fun buildAvailablePlayerCommands(isInternalController: Boolean): Player.Commands {
            val removed = removedPlayerCommandsForController(isInternalController)
            if (removed.isEmpty()) {
                return MediaSession.ConnectionResult.DEFAULT_PLAYER_COMMANDS
            }
            return MediaSession.ConnectionResult.DEFAULT_PLAYER_COMMANDS
                .buildUpon()
                .apply { removed.forEach { remove(it) } }
                .build()
        }

        fun playBookBundle(bookId: String, trackId: String, positionSec: Double, autoplay: Boolean): Bundle =
            Bundle().apply {
                putString(ARG_BOOK_ID, bookId)
                putString(ARG_TRACK_ID, trackId)
                putDouble(ARG_POSITION_SEC, positionSec)
                putBoolean(ARG_AUTOPLAY, autoplay)
            }
    }
}

package com.audiobookserver.app.media

import com.audiobookserver.app.data.suspendRunCatching

import android.app.PendingIntent
import android.content.Context
import android.content.SharedPreferences
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Bundle
import android.os.SystemClock
import android.util.Log
import android.view.KeyEvent
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.ForwardingPlayer
import androidx.media3.common.MediaItem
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
import androidx.media3.session.MediaLibraryService
import androidx.media3.session.MediaSession
import androidx.media3.session.SessionCommand
import com.audiobookserver.app.AudiobookApplication
import com.audiobookserver.app.R
import com.audiobookserver.app.data.BookDetailDto
import com.audiobookserver.app.data.CoverContentProvider
import com.audiobookserver.app.data.FileAtomics
import com.audiobookserver.app.data.ServerConfigStore
import com.audiobookserver.app.data.DownloadSyncHelper
import com.audiobookserver.app.data.NativePlayerStateSnapshot
import com.audiobookserver.app.data.OfflineSyncStore
import com.audiobookserver.app.ui.MainActivity
import com.audiobookserver.app.widget.WidgetUpdater
import com.google.common.collect.ImmutableList
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.time.Instant
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.max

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

fun computeEffectiveIsBuffering(
    hasActiveBook: Boolean,
    isResuming: Boolean,
    playWhenReady: Boolean,
    playbackState: Int,
): Boolean {
    if (!hasActiveBook) return false
    return isResuming || (playWhenReady && playbackState == Player.STATE_BUFFERING)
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

internal const val MAX_SEARCH_CACHE_ENTRIES = 50

internal fun resolveExoPlayerWakeMode(allLocalFiles: Boolean): Int =
    if (allLocalFiles) C.WAKE_MODE_LOCAL else C.WAKE_MODE_NETWORK

internal fun computeShakeWakeLockTimeoutMs(remainingSleepSec: Int?): Long =
    remainingSleepSec?.let { (it.toLong() + 120L) * 1000L } ?: (10L * 60L * 1000L)

internal fun shouldMarkLocalProgressDirtyOnTick(
    isPlaying: Boolean,
    isResumeJobActive: Boolean,
): Boolean = isPlaying && !isResumeJobActive

internal data class LoadedBookPlaybackPlan(
    val mediaItems: List<MediaItem>,
    val startIndex: Int,
    val startPositionMs: Long,
)

internal data class CachedServicePrefs(
    val defaultPlaybackRate: Float,
    val volumeBoostDb: Int,
    val defaultVolumeBoostDb: Int,
    val autoNormalizeEnabled: Boolean,
    val defaultAutoNormalizeEnabled: Boolean,
    val drcEnabled: Boolean,
    val defaultDrcEnabled: Boolean,
    val eqPreset: String,
    val eqBands: List<Float>,
    val defaultEqPreset: String,
    val defaultEqBands: List<Float>,
    val rewindSec: Int,
    val forwardSec: Int,
    val longRewindSec: Int,
    val longForwardSec: Int,
    val useChapterTrack: Boolean,
    val shakeToResetSleepTimer: Boolean,
    val shakeToResetWindowSec: Int,
    val sleepTimerWarningToneEnabled: Boolean,
    val sleepTimerWarningLeadSec: Int,
    val sleepTimerWarningTonePreset: String,
    val sleepTimerWarningToneLoudness: Int?,
    val sleepTimerWarningToneDuckPercent: Int,
    val sleepTimerFadeOutEnabled: Boolean,
    val sleepTimerFadeOutSec: Int,
)

@OptIn(UnstableApi::class)
class AudiobookMediaService : MediaLibraryService() {

    internal val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    internal lateinit var app: AudiobookApplication
    internal lateinit var player: ExoPlayer
    internal lateinit var session: MediaLibrarySession
    internal lateinit var browseTree: AutoBrowseTree

    internal val sleepCoordinator = SleepAndShakeCoordinator(
        sleepTimer = SleepTimerController(nowMs = SystemClock::elapsedRealtime),
    )
    internal val sleepTimer: SleepTimerController
        get() = sleepCoordinator.sleepTimer
    internal val progressSync = ProgressSyncManager()
    internal val mediaButtonDetector = MediaButtonDoubleTapDetector()
    internal val recoveryManager = PlaybackRecoveryManager()
    internal lateinit var shakeDetector: AndroidShakeDetector
    internal val tonePlayer = SleepTimerTonePlayer()
    internal var toneDuckCount: Int = 0
    internal val activeToneDuckRatios: MutableList<Float> = mutableListOf()
    internal var sleepFadeMultiplier: Float = 1.0f
    internal var activeToneDuckRatio: Float = 1.0f
    @Volatile
    internal var isDestroyed: Boolean = false
    internal var recentPreparedMediaItemsBookId: String? = null
    internal var recentPreparedMediaItemsElapsedMs: Long = 0L

    internal fun consumeRecentMediaItemsPreparation(bookId: String?): Boolean {
        val preparedId = recentPreparedMediaItemsBookId
        val preparedAt = recentPreparedMediaItemsElapsedMs
        recentPreparedMediaItemsBookId = null
        recentPreparedMediaItemsElapsedMs = 0L
        if (bookId.isNullOrBlank() || preparedId != bookId) return false
        return (SystemClock.elapsedRealtime() - preparedAt) in 0L..5_000L
    }

    internal fun applyEffectivePlayerVolume() {
        if (isDestroyed || !::player.isInitialized) return
        player.volume = (sleepFadeMultiplier * activeToneDuckRatio).coerceIn(0f, 1f)
    }
    internal val audioEffects = AudioEffectsCoordinator()
    internal val speechAudioProcessor get() = audioEffects.speechAudioProcessor
    internal var activeBookLoudnessLufs: Double?
        get() = audioEffects.activeBookLoudnessLufs
        set(value) {
            audioEffects.activeBookLoudnessLufs = value
        }
    internal var playbackError: String?
        get() = sharedPlaybackError
        set(value) {
            sharedPlaybackError = value
        }
    internal val json get() = com.audiobookserver.app.data.AppJson.instance

    internal data class BookmarkReturnState(
        val bookId: String,
        val trackIndex: Int,
        val positionSec: Double,
        val overallTimeSec: Double,
        val bookmarkTitle: String?,
    )

    internal var bookmarkReturnState: BookmarkReturnState? = null
    internal var activeBook: BookDetailDto? = null
        set(value) {
            field = value
            _sharedActiveBookFlow.value = value
        }
    internal var timeline: BookTimeline = BookTimeline(emptyList(), emptyList(), 0.0, emptyList())
    internal var lastValidTrackIndex: Int? = null
    internal var lastValidPositionSec: Double? = null
    internal var localProgressUpdatedAtMs: Long? = null
    internal var localManualSeekSeq: Long = 0L
    internal var hasUnsyncedLocalChange: Boolean = false
    internal var isApplyingRemoteProgress: Boolean = false
    internal var isResuming: Boolean = false
    internal var playbackGeneration: Long = 0L
    internal val loadBookGeneration = AtomicLong(0L)
    internal var tickerJob: Job? = null
    internal var servicePrefs: SharedPreferences? = null
    @Volatile
    private var prefsDirty: Boolean = true
    private var cachedPrefs: CachedServicePrefs? = null
    private val prefsChangeListener = SharedPreferences.OnSharedPreferenceChangeListener { _, _ ->
        prefsDirty = true
    }

    internal fun getCachedServicePrefs(): CachedServicePrefs {
        val current = cachedPrefs
        if (!prefsDirty && current != null) return current
        val store = app.serverConfigStore
        val next = CachedServicePrefs(
            defaultPlaybackRate = store.defaultPlaybackRate,
            volumeBoostDb = store.volumeBoostDb,
            defaultVolumeBoostDb = store.defaultVolumeBoostDb,
            autoNormalizeEnabled = store.autoNormalizeEnabled,
            defaultAutoNormalizeEnabled = store.defaultAutoNormalizeEnabled,
            drcEnabled = store.drcEnabled,
            defaultDrcEnabled = store.defaultDrcEnabled,
            eqPreset = store.eqPreset,
            eqBands = parseEqBands(store.eqBandsJson),
            defaultEqPreset = store.defaultEqPreset,
            defaultEqBands = parseEqBands(store.defaultEqBandsJson),
            rewindSec = store.rewindSec,
            forwardSec = store.forwardSec,
            longRewindSec = store.longRewindSec,
            longForwardSec = store.longForwardSec,
            useChapterTrack = store.useChapterTrack,
            shakeToResetSleepTimer = store.shakeToResetSleepTimer,
            shakeToResetWindowSec = store.shakeToResetWindowSec,
            sleepTimerWarningToneEnabled = store.sleepTimerWarningToneEnabled,
            sleepTimerWarningLeadSec = store.sleepTimerWarningLeadSec,
            sleepTimerWarningTonePreset = store.sleepTimerWarningTonePreset,
            sleepTimerWarningToneLoudness = store.sleepTimerWarningToneLoudness,
            sleepTimerWarningToneDuckPercent = store.sleepTimerWarningToneDuckPercent,
            sleepTimerFadeOutEnabled = store.sleepTimerFadeOutEnabled,
            sleepTimerFadeOutSec = store.sleepTimerFadeOutSec,
        )
        cachedPrefs = next
        prefsDirty = false
        return next
    }

    internal fun syncPlayerWakeMode(mediaItems: List<MediaItem>) {
        val allLocal = mediaItems.isNotEmpty() && mediaItems.all {
            it.localConfiguration?.uri?.scheme == "file"
        }
        player.setWakeMode(resolveExoPlayerWakeMode(allLocal))
    }
    internal var recoveryJob: Job? = null
    internal var remoteSyncJob: Job? = null
    internal var resumeJob: Job? = null
    internal var connectivityManager: ConnectivityManager? = null
    internal var networkCallback: ConnectivityManager.NetworkCallback? = null
    internal var networkRecoveryJob: Job? = null
    @Volatile
    internal var lastNetworkValidated: Boolean = false
    internal var lastServerSyncMs: Long = 0L
    internal var lastRemoteSyncCompletedMs: Long = 0L
    @Volatile
    internal var lastServerUnreachableMs: Long = 0L

    internal val searchCache: MutableMap<String, List<MediaItem>> =
        object : LinkedHashMap<String, List<MediaItem>>(16, 0.75f, true) {
            override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, List<MediaItem>>?): Boolean =
                size > MAX_SEARCH_CACHE_ENTRIES
        }

    override fun onCreate() {
        super.onCreate()
        app = application as AudiobookApplication
        servicePrefs = getSharedPreferences("audiobook_server_config", Context.MODE_PRIVATE).also {
            it.registerOnSharedPreferenceChangeListener(prefsChangeListener)
        }
        browseTree = AutoBrowseTree(app.apiClient, app.downloadStore, applicationContext)
        connectivityManager = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager

        app.downloadManager.onDownloadDeleted = { deletedBookId ->
            serviceScope.launch(Dispatchers.Main.immediate) {
                searchCache.clear()
                switchActiveBookToStreaming(deletedBookId)
                notifyBrowseTreeChanged()
            }
        }
        app.downloadManager.onDownloadCompleted = { downloadedBookId ->
            serviceScope.launch(Dispatchers.Main.immediate) {
                searchCache.clear()
                switchActiveBookToLocal(downloadedBookId)
                notifyBrowseTreeChanged()
            }
        }
        serviceScope.launch(Dispatchers.Main.immediate) {
            app.serverConfigStore.activeServerIdFlow.drop(1).collectLatest {
                searchCache.clear()
                closePlaybackForProfileOrAuthChange(clearLastPlayed = false)
                refreshPreferencesFromServer()
            }
        }

        val audioAttributes = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_SPEECH)
            .build()

        val loadControl = buildPlaybackLoadControl()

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
            durationSec = app.serverConfigStore.sleepTimerDurationSec,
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
                if (
                    activeBook != null &&
                    !computeEffectiveIsPlaying(true, player.isPlaying, player.playWhenReady, player.playbackState)
                ) {
                    if (consumeRecentMediaItemsPreparation(activeBook?.id)) {
                        pendingResumeReason = "resume_media_button"
                        super.play()
                    } else {
                        resumePlayback(historyReason = "resume_media_button")
                    }
                } else {
                    pendingResumeReason = "resume_media_button"
                    super.play()
                }
            }

            override fun setPlayWhenReady(playWhenReady: Boolean) {
                if (
                    playWhenReady &&
                    activeBook != null &&
                    !computeEffectiveIsPlaying(true, player.isPlaying, player.playWhenReady, player.playbackState)
                ) {
                    if (consumeRecentMediaItemsPreparation(activeBook?.id)) {
                        pendingResumeReason = "resume_media_button"
                        super.setPlayWhenReady(true)
                    } else {
                        resumePlayback(historyReason = "resume_media_button")
                    }
                } else if (!playWhenReady) {
                    pausePlayback("pause_media_button")
                } else {
                    pendingResumeReason = "resume_media_button"
                    super.setPlayWhenReady(playWhenReady)
                }
            }

            override fun pause() {
                pausePlayback("pause_media_button")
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

            override fun seekTo(positionMs: Long) {
                if (activeBook != null) {
                    recordPositionHistory("seek")
                    seekToTrackAndPosition(player.currentMediaItemIndex, positionMs / 1000.0)
                } else {
                    super.seekTo(positionMs)
                }
            }

            override fun seekTo(mediaItemIndex: Int, positionMs: Long) {
                if (activeBook != null) {
                    recordPositionHistory("seek")
                    seekToTrackAndPosition(mediaItemIndex, positionMs / 1000.0)
                } else {
                    super.seekTo(mediaItemIndex, positionMs)
                }
            }
        }

        session = MediaLibrarySession.Builder(this, sessionPlayer, createSessionCallback())
            .setSessionActivity(pendingIntent)
            .setMediaButtonPreferences(buildMediaButtonPreferences())
            .build()

        player.addListener(PlayerListener())
        refreshPreferencesFromServer()
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaLibrarySession = session

    override fun onDestroy() {
        isDestroyed = true
        app.downloadManager.onDownloadDeleted = null
        app.downloadManager.onDownloadCompleted = null
        shakeDetector.stop()
        cancelPendingSyncAndResume()
        stopTicker()
        servicePrefs?.unregisterOnSharedPreferenceChangeListener(prefsChangeListener)
        servicePrefs = null
        recoveryJob?.cancel()
        networkRecoveryJob?.cancel()
        networkRecoveryJob = null
        networkCallback?.let { cb ->
            runCatching { connectivityManager?.unregisterNetworkCallback(cb) }
        }
        networkCallback = null
        flushProgressAndSession(forceSession = true, clearSession = true, requireActiveOrDirty = true)
        activeBook = null
        bookmarkReturnState = null
        timeline = BookTimeline(emptyList(), emptyList(), 0.0, emptyList())
        lastValidTrackIndex = null
        lastValidPositionSec = null
        localProgressUpdatedAtMs = null
        hasUnsyncedLocalChange = false
        lastPausedAtMs = null
        manualSeekSincePause = false
        serviceScope.cancel()
        session.release()
        player.release()
        _sharedStateFlow.value = NativePlayerStateSnapshot()
        searchCache.clear()
        _widgetPlaybackStateFlow.value = WidgetPlaybackState()
        WidgetUpdater.requestUpdate(this)
        super.onDestroy()
    }

    internal fun recordValidPlaybackPosition(trackIndex: Int, positionSec: Double) {
        val book = activeBook ?: return
        if (book.tracks.isEmpty()) return
        lastValidTrackIndex = trackIndex.coerceIn(0, book.tracks.lastIndex)
        lastValidPositionSec = max(0.0, positionSec)
    }

    internal fun scheduleNetworkRecovery(fromValidated: Boolean) {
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

            if (activeBook != null && (player.playbackState == Player.STATE_IDLE || (player.playbackState == Player.STATE_BUFFERING && recoveryJob?.isActive != true))) {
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

    internal fun registerNetworkRecoveryCallback() {
        val cm = connectivityManager ?: return
        lastNetworkValidated = hasActiveNetwork()
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                serviceScope.launch(Dispatchers.Main.immediate) {
                    if (!lastNetworkValidated) {
                        scheduleNetworkRecovery(fromValidated = false)
                    }
                }
            }

            override fun onLost(network: Network) {
                lastNetworkValidated = false
            }

            override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
                val validated = networkCapabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
                val wasValidated = lastNetworkValidated
                lastNetworkValidated = validated
                if (validated && !wasValidated) {
                    serviceScope.launch(Dispatchers.Main.immediate) {
                        scheduleNetworkRecovery(fromValidated = true)
                    }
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

    internal fun cancelRecovery() {
        recoveryJob?.cancel()
        recoveryJob = null
        recoveryManager.reset()
    }

    internal fun executeRecovery(target: RecoveryTarget) {
        if (activeBook == null || player.mediaItemCount == 0) return
        val clampedIdx = target.trackIndex.coerceIn(0, max(0, player.mediaItemCount - 1))
        Log.i(TAG, "Recovering playback at track=$clampedIdx posMs=${target.positionMs} shouldPlay=${target.shouldPlay}")
        player.seekTo(clampedIdx, target.positionMs)
        player.prepare()
        if (target.shouldPlay) {
            suppressPlayPauseHistory = true
            try {
                player.play()
            } finally {
                suppressPlayPauseHistory = false
            }
        }
    }

    internal fun hasActiveNetwork(): Boolean {
        val cm = connectivityManager ?: return true
        return runCatching { cm.activeNetwork != null }.getOrDefault(true)
    }

    internal fun cancelPendingSyncAndResume() {
        playbackGeneration++
        remoteSyncJob?.cancel()
        remoteSyncJob = null
        resumeJob?.cancel()
        resumeJob = null
        isResuming = false
    }

    internal var lastPausedAtMs: Long? = null
    internal var manualSeekSincePause: Boolean = false
    internal var wasBufferingStall: Boolean = false
    internal var suppressPlayPauseHistory: Boolean = false
    internal var pendingPauseReason: String? = null
    internal var pendingResumeReason: String? = null
    internal var lastPauseReason: String? = null

    internal fun startPlayerPlayback() {
        cancelRecovery()
        if (player.playbackState == Player.STATE_ENDED && player.mediaItemCount > 0) {
            player.seekTo(0, 0L)
        } else if (player.playbackState == Player.STATE_IDLE && player.mediaItemCount > 0) {
            player.prepare()
        }
        val refMs = lastPausedAtMs
            ?: localProgressUpdatedAtMs
            ?: activeBook?.progress?.let { p ->
                parseIsoEpochMs(p.clientUpdatedAt.ifBlank { p.serverUpdatedAt })
            }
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

    internal fun pausePlayback(historyReason: String = "pause") {
        cancelPendingSyncAndResume()
        cancelRecovery()
        lastPausedAtMs = System.currentTimeMillis()
        manualSeekSincePause = false
        pendingPauseReason = historyReason
        player.pause()
        emitSnapshot()
    }

    internal fun resumePlayback(skipRemoteSync: Boolean = false, historyReason: String = "resume") {
        val book = activeBook ?: return
        if (player.isPlaying || isResuming) return
        pendingResumeReason = historyReason
        cancelRecovery()
        val recentlyUnreachable =
            lastServerUnreachableMs > 0L &&
                (SystemClock.elapsedRealtime() - lastServerUnreachableMs) < UNREACHABLE_SKIP_WINDOW_MS
        val isLocalPlayback =
            player.currentMediaItem?.localConfiguration?.uri?.scheme == "file"
        val strategy = resolveResumePlayStrategy(
            isLocalPlayback = isLocalPlayback,
            skipRemoteSync = skipRemoteSync,
            hasActiveNetwork = hasActiveNetwork(),
            recentlyUnreachable = recentlyUnreachable,
        )
        if (strategy == ResumePlayStrategy.BLOCK_OFFLINE_UNAVAILABLE) {
            playbackError = "This audiobook isn't downloaded for offline playback."
            player.playWhenReady = false
            emitSnapshot()
            return
        }
        if (strategy == ResumePlayStrategy.PLAY_IMMEDIATELY_NO_SYNC) {
            startPlayerPlayback()
            return
        }

        val gen = ++playbackGeneration
        remoteSyncJob?.cancel()
        remoteSyncJob = null
        resumeJob?.cancel()
        resumeJob = null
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
            val prePlayManualSeekSeq = localManualSeekSeq

            startPlayerPlayback()

            resumeJob = serviceScope.launch {
                try {
                    val fresh = withTimeoutOrNull(BACKGROUND_RESUME_SYNC_TIMEOUT_MS) {
                        fetchAndReconcileServerProgress(book)
                    }
                    if (fresh == null && hasActiveNetwork()) {
                        lastServerUnreachableMs = SystemClock.elapsedRealtime()
                    }
                    if (gen != playbackGeneration || activeBook?.id != targetBookId) return@launch
                    if (localManualSeekSeq != prePlayManualSeekSeq) return@launch

                    if (fresh != null) {
                        lastRemoteSyncCompletedMs = SystemClock.elapsedRealtime()
                        val currentBook = activeBook ?: return@launch
                        val mappedRemoteProgress = ChapterTimelineHelper.remapProgressToTracks(
                            currentBook.tracks,
                            fresh.progress,
                            currentBook.durationSec,
                        )
                        val decision = resolveRemoteProgressDecision(
                            mode = RemoteProgressMode.RESUME_PLAYBACK,
                            localTrackId = prePlayTrackId,
                            localPositionSec = prePlayPosSec,
                            localWasFinished = prePlayWasFinished,
                            hasUnsyncedLocalChange = prePlayHasUnsyncedLocalChange,
                            localUpdatedAtMs = prePlayLocalUpdatedAtMs,
                            remoteProgress = mappedRemoteProgress,
                        )
                        if (decision is RemoteProgressDecision.SeekTo) {
                            recordPositionHistory("remote_sync")
                            applyRemoteSeek(
                                book = currentBook,
                                targetTrackId = decision.trackId,
                                targetPositionSec = decision.positionSec,
                                remoteProgress = mappedRemoteProgress,
                                freshBook = fresh,
                            )
                            val syncedBook = activeBook ?: currentBook
                            val syncedTrackIdx = player.currentMediaItemIndex.coerceIn(0, max(0, syncedBook.tracks.lastIndex))
                            val syncedTrackId = syncedBook.tracks.getOrNull(syncedTrackIdx)?.id
                            val syncedPosSec = decision.positionSec
                            val activeChapterIdx = ChapterTimelineHelper.findActiveChapterIndex(
                                timeline,
                                syncedTrackId,
                                syncedPosSec,
                            )
                            val activeChapter = timeline.chapters.getOrNull(activeChapterIdx)
                            val displayPosSec = if (activeChapter != null && activeChapter.trackId == syncedTrackId) {
                                max(0.0, syncedPosSec - activeChapter.trackStartSec)
                            } else {
                                syncedPosSec
                            }
                            _remotePositionSyncedEvents.tryEmit(
                                formatRemoteSyncToastMessage(displayPosSec, activeChapter?.title),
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

                        val mappedRemoteProgress = ChapterTimelineHelper.remapProgressToTracks(
                            currentBook.tracks,
                            fresh.progress,
                            currentBook.durationSec,
                        )
                        val decision = resolveRemoteProgressDecision(
                            mode = RemoteProgressMode.RESUME_PLAYBACK,
                            localTrackId = localTrackId,
                            localPositionSec = localPosSec,
                            localWasFinished = currentBook.progress?.isFinished == true,
                            hasUnsyncedLocalChange = hasUnsyncedLocalChange || hasPending,
                            localUpdatedAtMs = localProgressUpdatedAtMs,
                            remoteProgress = mappedRemoteProgress,
                        )
                        if (decision is RemoteProgressDecision.SeekTo) {
                            applyRemoteSeek(
                                book = currentBook,
                                targetTrackId = decision.trackId,
                                targetPositionSec = decision.positionSec,
                                remoteProgress = mappedRemoteProgress,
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

    internal fun currentActiveChapterId(): String? {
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

    internal fun updateShakeDetectorState() {
        val shouldListen = sleepCoordinator.shouldListenForShake(
            shakeEnabled = app.serverConfigStore.shakeToResetSleepTimer,
            isPlaying = player.isPlaying,
            windowSec = app.serverConfigStore.shakeToResetWindowSec,
        )
        if (shouldListen) {
            shakeDetector.start(computeShakeWakeLockTimeoutMs(sleepTimer.remainingSeconds()))
        } else {
            shakeDetector.stop()
        }
    }

    internal var sleepTimerExpiredJustNow: Boolean
        get() = sleepCoordinator.expiredJustNow
        set(value) {
            sleepCoordinator.expiredJustNow = value
        }

    internal fun reportPlaybackEvent(
        event: String,
        sleepTimerLabel: String? = null,
        remainingSecBeforeReset: Int? = null,
        pauseReason: String? = null,
    ) {
        val book = activeBook ?: return
        val trackIdx = player.currentMediaItemIndex
        val track = book.tracks.getOrNull(trackIdx)
        val posSec = (player.currentPosition / 1000.0).coerceAtLeast(0.0)
        val overallPos = ChapterTimelineHelper.computeOverallPosition(book.tracks, trackIdx, posSec)
        val activeChapterIdx = ChapterTimelineHelper.findActiveChapterIndex(timeline, track?.id, posSec)
        val chapterTitle = timeline.chapters.getOrNull(activeChapterIdx)?.title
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
            pauseReason = pauseReason,
            device = "android",
            occurredAt = occurredAt,
        )
        serviceScope.launch {
            suspendRunCatching { app.apiClient.reportPlaybackEvent(req) }
        }
    }

    internal fun onShakeDetected() {
        val store = app.serverConfigStore
        val result = sleepCoordinator.handleShakeDetected(
            isPlaying = player.isPlaying,
            config = SleepAndShakeCoordinator.ShakeConfig(
                enabled = store.shakeToResetSleepTimer,
                windowSec = store.shakeToResetWindowSec,
                resetToneEnabled = store.sleepTimerResetToneEnabled,
                resetTonePreset = store.sleepTimerResetTonePreset,
                resetToneLoudness = store.sleepTimerResetToneLoudness,
                resetToneDuckPercent = store.sleepTimerResetToneDuckPercent,
            ),
        )
        if (!result.didReset) return
        if (sleepFadeMultiplier != 1.0f) {
            sleepFadeMultiplier = 1.0f
            applyEffectivePlayerVolume()
        }
        recordPositionHistory("sleep_timer_shake_reset")
        reportPlaybackEvent(
            "sleep_timer_shake_reset",
            remainingSecBeforeReset = result.remainingSecBeforeReset,
        )
        updateShakeDetectorState()
        result.resetTone?.let { tone ->
            playToneWithDucking(
                event = tone.event,
                preset = tone.preset,
                loudnessPercent = tone.loudnessPercent,
                duckPercent = tone.duckPercent,
            )
        }
        emitSnapshot()
    }

    internal fun playToneWithDucking(
        event: ToneEvent,
        preset: TonePreset,
        loudnessPercent: Int,
        duckPercent: Int = 0,
    ) {
        playToneWithDucking(
            event = event,
            presetKey = preset.key,
            loudnessPercent = loudnessPercent,
            duckPercent = duckPercent,
        )
    }

    internal fun playToneWithDucking(
        event: ToneEvent,
        presetKey: String?,
        loudnessPercent: Int,
        duckPercent: Int = 0,
    ) {
        val clampedDuck = duckPercent.coerceIn(0, 100)
        val shouldDuck = clampedDuck > 0
        val targetVol = ((100 - clampedDuck) / 100f).coerceIn(0f, 1f)
        tonePlayer.playWithKey(
            scope = serviceScope,
            event = event,
            presetKey = presetKey,
            loudnessPercent = loudnessPercent,
            onBeforePlay = { if (shouldDuck) beginToneDuck(targetVol) },
            onAfterPlay = { if (shouldDuck) endToneDuck(targetVol) },
        )
    }

    internal suspend fun beginToneDuck(targetVol: Float = TONE_DUCK_VOLUME) {
        withContext(Dispatchers.Main) {
            if (isDestroyed) return@withContext
            val clamped = targetVol.coerceIn(0f, 1f)
            activeToneDuckRatios.add(clamped)
            toneDuckCount = activeToneDuckRatios.size
            activeToneDuckRatio = activeToneDuckRatios.minOrNull() ?: 1.0f
            val effectiveTarget = (sleepFadeMultiplier * activeToneDuckRatio).coerceIn(0f, 1f)
            val startVol = player.volume
            if (startVol <= effectiveTarget) {
                player.volume = effectiveTarget
                return@withContext
            }
            val steps = 4
            for (i in 1..steps) {
                if (isDestroyed) return@withContext
                val fraction = i.toFloat() / steps
                val stepTarget = (sleepFadeMultiplier * activeToneDuckRatio).coerceIn(0f, 1f)
                player.volume = startVol + (stepTarget - startVol) * fraction
                delay(15L)
            }
        }
    }

    internal suspend fun endToneDuck(targetVol: Float = TONE_DUCK_VOLUME) {
        withContext(Dispatchers.Main) {
            if (isDestroyed) return@withContext
            val clamped = targetVol.coerceIn(0f, 1f)
            val removed = activeToneDuckRatios.remove(clamped)
            if (!removed && activeToneDuckRatios.isNotEmpty()) {
                activeToneDuckRatios.removeAt(activeToneDuckRatios.lastIndex)
            }
            toneDuckCount = activeToneDuckRatios.size
            if (toneDuckCount > 0) {
                activeToneDuckRatio = activeToneDuckRatios.minOrNull() ?: 1.0f
                applyEffectivePlayerVolume()
                return@withContext
            }
            activeToneDuckRatio = 1.0f
            val startVol = player.volume
            val targetOutVol = sleepFadeMultiplier.coerceIn(0f, 1f)
            if (startVol >= targetOutVol) {
                player.volume = targetOutVol
                return@withContext
            }
            val steps = 6
            for (i in 1..steps) {
                if (isDestroyed || toneDuckCount > 0) return@withContext
                val fraction = i.toFloat() / steps
                val stepTarget = sleepFadeMultiplier.coerceIn(0f, 1f)
                player.volume = startVol + (stepTarget - startVol) * fraction
                delay(20L)
            }
            if (!isDestroyed && toneDuckCount == 0) {
                applyEffectivePlayerVolume()
            }
        }
    }

    internal fun refreshPreferencesFromServer() {
        serviceScope.launch {
            if (app.offlineSyncStore.getPendingPreferences() != null) {
                suspendRunCatching { app.offlineSyncStore.flushAll(app.apiClient, app.downloadStore) }
                if (app.offlineSyncStore.getPendingPreferences() != null) {
                    return@launch
                }
            }
            suspendRunCatching { app.apiClient.getPreferences() }.onSuccess { prefs ->
                if (app.offlineSyncStore.getPendingPreferences() != null) {
                    return@onSuccess
                }
                // Apply account-synced preferences while keeping device-local sleep timer state intact.
                app.serverConfigStore.writeSyncedPlayerPreferences(prefs)
                activeBook?.id?.let { applyResolvedBookAudioSettings(it) }
                shakeDetector.setIntensity(app.serverConfigStore.shakeToResetIntensity)
                updateShakeDetectorState()
                session.setMediaButtonPreferences(buildMediaButtonPreferences())
                emitSnapshot()
                WidgetUpdater.requestUpdate(this@AudiobookMediaService)
            }
        }
    }

    internal fun buildMediaButtonPreferences(): ImmutableList<CommandButton> =
        buildMediaButtonPreferences(
            rewindSec = app.serverConfigStore.rewindSec,
            forwardSec = app.serverConfigStore.forwardSec,
        )

    internal fun stopTicker() {
        tickerJob?.cancel()
        tickerJob = null
    }

    internal fun startTicker() {
        if (tickerJob?.isActive == true) return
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
                    val overallSec = ChapterTimelineHelper.computeOverallPosition(book.tracks, trackIdx, posSec)
                    val chapterEffectiveEndSec = activeChap?.let { ch ->
                        if (ch.bookEndSec > overallSec) {
                            posSec + (ch.bookEndSec - overallSec)
                        } else {
                            ch.trackEndSec
                        }
                    }

                    val prefs = getCachedServicePrefs()
                    val tick = sleepCoordinator.onTick(
                        isPlaying = player.isPlaying,
                        shakeEnabled = prefs.shakeToResetSleepTimer,
                        shakeWindowSec = prefs.shakeToResetWindowSec,
                        warningConfig = SleepAndShakeCoordinator.WarningConfig(
                            enabled = prefs.sleepTimerWarningToneEnabled,
                            leadSec = prefs.sleepTimerWarningLeadSec,
                            preset = prefs.sleepTimerWarningTonePreset,
                            loudness = prefs.sleepTimerWarningToneLoudness,
                            duckPercent = prefs.sleepTimerWarningToneDuckPercent,
                        ),
                        playbackSpeed = player.playbackParameters.speed,
                        activeChapterId = activeChapId,
                        activeChapterEndSec = chapterEffectiveEndSec,
                        trackId = track?.id,
                        trackDurationSec = track?.durationSec,
                        playerDurationMs = player.duration,
                        positionSec = posSec,
                        fadeOutConfig = SleepAndShakeCoordinator.FadeOutConfig(
                            enabled = prefs.sleepTimerFadeOutEnabled,
                            durationSec = prefs.sleepTimerFadeOutSec,
                        ),
                    )
                    if (player.isPlaying && sleepTimer.state is SleepTimerState.Minutes) {
                        if (tick.shouldListenForShake) {
                            shakeDetector.start(computeShakeWakeLockTimeoutMs(sleepTimer.remainingSeconds()))
                        } else {
                            shakeDetector.stop()
                        }
                    }
                    tick.warningTone?.let { tone ->
                        recordPositionHistory("sleep_timer_warning")
                        reportPlaybackEvent("sleep_timer_warning")
                        playToneWithDucking(
                            event = tone.event,
                            preset = tone.preset,
                            loudnessPercent = tone.loudnessPercent,
                            duckPercent = tone.duckPercent,
                        )
                    }
                    if (tick.expired) {
                        reportPlaybackEvent("sleep_timer_expired")
                        lastPausedAtMs = System.currentTimeMillis()
                        manualSeekSincePause = false
                        pendingPauseReason = "pause_sleep_timer"
                        player.pause()
                        sleepFadeMultiplier = 1.0f
                        applyEffectivePlayerVolume()
                    } else if (tick.fadeVolumeMultiplier != sleepFadeMultiplier) {
                        sleepFadeMultiplier = tick.fadeVolumeMultiplier
                        applyEffectivePlayerVolume()
                    }

                    val now = System.currentTimeMillis()
                    if (shouldMarkLocalProgressDirtyOnTick(player.isPlaying, resumeJob?.isActive == true)) {
                        hasUnsyncedLocalChange = true
                        localProgressUpdatedAtMs = now
                    }
                    if (player.isPlaying && resumeJob?.isActive != true && now - lastServerSyncMs >= 15_000L) {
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
        applyToPlayer: Boolean = true,
        versionId: String? = null,
    ): Boolean = prepareAndLoadBook(
        bookId = bookId,
        trackId = trackId,
        positionSec = positionSec,
        autoplay = autoplay,
        fallbackTrackId = fallbackTrackId,
        fallbackPositionSec = fallbackPositionSec,
        onlyIfIdle = onlyIfIdle,
        applyToPlayer = applyToPlayer,
        versionId = versionId,
    ) != null

    internal fun notifyBrowseTreeChanged() {
        if (!::session.isInitialized) return
        runCatching { session.notifyChildrenChanged(AutoBrowseTree.ROOT_ID, Int.MAX_VALUE, null) }
        runCatching { session.notifyChildrenChanged(AutoBrowseTree.TAB_CONTINUE, Int.MAX_VALUE, null) }
        runCatching { session.notifyChildrenChanged(AutoBrowseTree.TAB_DOWNLOADS, Int.MAX_VALUE, null) }
        runCatching { session.notifyChildrenChanged(AutoBrowseTree.TAB_LIBRARIES, Int.MAX_VALUE, null) }
        runCatching { session.notifyChildrenChanged(AutoBrowseTree.TAB_SERIES, Int.MAX_VALUE, null) }
        runCatching { session.notifyChildrenChanged(AutoBrowseTree.TAB_AUTHORS, Int.MAX_VALUE, null) }
    }

    internal fun closePlaybackForProfileOrAuthChange(clearLastPlayed: Boolean) {
        if (clearLastPlayed) {
            app.serverConfigStore.lastPlayed = null
            app.serverConfigStore.miniPlayerOpen = false
        }
        loadBookGeneration.incrementAndGet()
        cancelPendingSyncAndResume()
        cancelRecovery()
        progressSync.discardSession()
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
        sleepTimer.onPlayStateChanged(false)
        sleepFadeMultiplier = 1.0f
        applyEffectivePlayerVolume()
        updateShakeDetectorState()
        emitSnapshot()
        notifyBrowseTreeChanged()
        WidgetUpdater.requestUpdate(this)
    }

    internal suspend fun buildResumptionPreviewPlan(
        bookId: String,
        fallbackTrackId: String? = null,
        fallbackPositionSec: Double? = null,
        versionId: String? = null,
    ): LoadedBookPlaybackPlan? {
        val base = app.apiClient.baseUrl()
        val localRecord = withContext(Dispatchers.IO) { app.downloadStore.getDownloadedBook(bookId) }
        val matchingLocalBook = DownloadSyncHelper.selectLocalBookForVersionPlayback(
            localBook = localRecord?.book,
            versionId = versionId,
        )
        val fetchedBook = if (matchingLocalBook != null) {
            null
        } else {
            suspendRunCatching { app.apiClient.getBook(bookId, versionId = versionId) }.getOrNull()
        }
        val (rawBook, _) = DownloadSyncHelper.resolvePlaybackBook(fetchedBook, matchingLocalBook)
        if (rawBook == null || rawBook.tracks.isEmpty()) return null

        val (pendingProg, mediaItems) = withContext(Dispatchers.IO) {
            val pending = app.offlineSyncStore.getPendingProgress(bookId)
            val reconciledForItems = OfflineSyncStore.reconcileProgress(rawBook.progress, pending)
            val bookForItems = if (reconciledForItems != rawBook.progress) {
                rawBook.copy(progress = reconciledForItems)
            } else rawBook
            pending to buildMediaItemsForBook(bookForItems, base)
        }
        if (mediaItems.isEmpty()) return null

        val reconciledProgress = OfflineSyncStore.reconcileProgress(rawBook.progress, pendingProg)
        val book = if (reconciledProgress != rawBook.progress) {
            rawBook.copy(progress = reconciledProgress)
        } else rawBook

        var targetIdx = 0
        var startSec = 0.0
        if (book.progress != null && !book.progress.isFinished) {
            val resolved = ChapterTimelineHelper.resolveProgressForTracks(
                tracks = book.tracks,
                progress = book.progress,
                fallbackDurationSec = book.durationSec,
            )
            targetIdx = resolved.trackIndex
            startSec = resolved.positionSec
        } else if (!fallbackTrackId.isNullOrBlank()) {
            val resolved = ChapterTimelineHelper.resolveProgressForTracks(
                tracks = book.tracks,
                trackId = fallbackTrackId,
                positionSec = fallbackPositionSec ?: 0.0,
                fallbackDurationSec = book.durationSec,
            )
            targetIdx = resolved.trackIndex
            startSec = resolved.positionSec
        }
        return LoadedBookPlaybackPlan(
            mediaItems = mediaItems,
            startIndex = targetIdx,
            startPositionMs = (max(0.0, startSec) * 1000.0).toLong(),
        )
    }

    internal suspend fun prepareAndLoadBook(
        bookId: String,
        trackId: String? = null,
        positionSec: Double? = null,
        autoplay: Boolean = true,
        fallbackTrackId: String? = null,
        fallbackPositionSec: Double? = null,
        onlyIfIdle: Boolean = false,
        applyToPlayer: Boolean = true,
        versionId: String? = null,
    ): LoadedBookPlaybackPlan? {
        val generation = loadBookGeneration.incrementAndGet()
        val expectedServerId = app.serverConfigStore.activeServerId ?: ServerConfigStore.DEFAULT_SERVER_ID
        val currentBook = activeBook
        if (currentBook != null && currentBook.id != bookId) {
            flushProgressAndSession(forceSession = true, clearSession = true, requireActiveOrDirty = true)
        }

        val base = app.apiClient.baseUrl()
        val localRecord = withContext(Dispatchers.IO) { app.downloadStore.getDownloadedBook(bookId) }
        if (loadBookGeneration.get() != generation) return null
        val matchingLocalBook = DownloadSyncHelper.selectLocalBookForVersionPlayback(
            localBook = localRecord?.book,
            versionId = versionId,
        )
        val fetchedBook = if (matchingLocalBook != null) {
            null
        } else {
            suspendRunCatching { app.apiClient.getBook(bookId, versionId = versionId) }.getOrNull()
        }
        if (loadBookGeneration.get() != generation) return null
        val (rawBook, usingOfflineTimeline) = DownloadSyncHelper.resolvePlaybackBook(
            fetchedBook,
            matchingLocalBook,
        )
        if (rawBook == null || rawBook.tracks.isEmpty()) return null

        val (pendingProg, mediaItems) = withContext(Dispatchers.IO) {
            val pending = app.offlineSyncStore.getPendingProgress(bookId)
            val reconciledForItems = OfflineSyncStore.reconcileProgress(rawBook.progress, pending)
            val bookForItems = if (reconciledForItems != rawBook.progress) {
                rawBook.copy(progress = reconciledForItems)
            } else rawBook
            pending to buildMediaItemsForBook(bookForItems, base)
        }
        if (loadBookGeneration.get() != generation) return null
        if (mediaItems.isEmpty()) return null

        val reconciledProgress = OfflineSyncStore.reconcileProgress(rawBook.progress, pendingProg)
        val book = if (reconciledProgress != rawBook.progress) {
            rawBook.copy(progress = reconciledProgress)
        } else rawBook

        return withContext(Dispatchers.Main.immediate) {
            if (loadBookGeneration.get() != generation) {
                return@withContext null
            }
            if (onlyIfIdle && (activeBook != null || !app.serverConfigStore.miniPlayerOpen)) {
                return@withContext null
            }
            if (onlyIfIdle && shouldSkipMiniPlayerRestore(book.progress, fetchedBook != null)) {
                app.serverConfigStore.miniPlayerOpen = false
                _playerClearedEvents.tryEmit(Unit)
                return@withContext null
            }
            cancelPendingSyncAndResume()
            cancelRecovery()
            val previousBookId = activeBook?.id
            val switchingFromOtherBook = previousBookId != null && previousBookId != book.id
            val wasPlayingBeforeLoad = player.playWhenReady
            if (switchingFromOtherBook && wasPlayingBeforeLoad) {
                recordPositionHistory("pause")
            }
            if (previousBookId != book.id) {
                lastPausedAtMs = null
                manualSeekSincePause = false
            }
            bookmarkReturnState = null
            activeBook = book
            playbackError = null
            activeBookLoudnessLufs = book.loudness?.integratedLufs?.takeIf { it.isFinite() }
            applyResolvedBookAudioSettings(book.id)
            timeline = ChapterTimelineHelper.buildBookTimeline(book)
            lastRemoteSyncCompletedMs = if (fetchedBook != null) SystemClock.elapsedRealtime() else 0L
            val hasExplicitPosition = !trackId.isNullOrBlank() || (positionSec != null && positionSec.isFinite())
            if (hasExplicitPosition) {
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
                val resolved = ChapterTimelineHelper.resolveProgressForTracks(
                    tracks = book.tracks,
                    trackId = trackId,
                    positionSec = positionSec ?: 0.0,
                    fallbackDurationSec = book.durationSec,
                )
                targetIdx = resolved.trackIndex
                startSec = resolved.positionSec
            } else if (positionSec != null && positionSec.isFinite()) {
                val resolved = ChapterTimelineHelper.resolveBookPosition(
                    tracks = book.tracks,
                    overallSec = max(0.0, positionSec),
                    fallbackDurationSec = book.durationSec,
                )
                targetIdx = resolved?.trackIndex ?: 0
                startSec = resolved?.trackPositionSec ?: max(0.0, positionSec)
            } else if (book.progress != null && !book.progress.isFinished) {
                val resolved = ChapterTimelineHelper.resolveProgressForTracks(
                    tracks = book.tracks,
                    progress = book.progress,
                    fallbackDurationSec = book.durationSec,
                )
                targetIdx = resolved.trackIndex
                startSec = resolved.positionSec
            } else if (book.progress == null && !fallbackTrackId.isNullOrBlank()) {
                val resolved = ChapterTimelineHelper.resolveProgressForTracks(
                    tracks = book.tracks,
                    trackId = fallbackTrackId,
                    positionSec = fallbackPositionSec ?: 0.0,
                    fallbackDurationSec = book.durationSec,
                )
                targetIdx = resolved.trackIndex
                startSec = resolved.positionSec
            }

            val safeStartSec = max(0.0, startSec)
            val startPosMs = (safeStartSec * 1000.0).toLong()
            val prePlayTrackId = book.tracks.getOrNull(targetIdx)?.id
            val prePlayPosSec = safeStartSec
            val prePlayWasFinished = book.progress?.isFinished == true
            val prePlayHasUnsyncedLocalChange = hasUnsyncedLocalChange
            val prePlayLocalUpdatedAtMs = localProgressUpdatedAtMs
            val prePlayManualSeekSeq = localManualSeekSeq
            val gen = playbackGeneration

            recordValidPlaybackPosition(targetIdx, safeStartSec)
            val initialChapIdx = ChapterTimelineHelper.findActiveChapterIndex(
                timeline,
                book.tracks.getOrNull(targetIdx)?.id,
                safeStartSec,
            )
            sleepTimer.syncActiveChapter(timeline.chapters.getOrNull(initialChapIdx)?.id)
            if (sleepFadeMultiplier != 1.0f) {
                sleepFadeMultiplier = 1.0f
                applyEffectivePlayerVolume()
            }
            syncPlayerWakeMode(mediaItems)
            if (applyToPlayer) {
                player.setMediaItems(mediaItems, targetIdx, startPosMs)
                player.prepare()
                if (autoplay) {
                    lastServerSyncMs = System.currentTimeMillis()
                    player.play()
                    if (wasPlayingBeforeLoad) {
                        recordPositionHistory("resume")
                    }
                } else {
                    suppressPlayPauseHistory = true
                    try {
                        player.pause()
                    } finally {
                        suppressPlayPauseHistory = false
                    }
                }
            } else if (autoplay) {
                lastServerSyncMs = System.currentTimeMillis()
            }
            persistLastPlayedSnapshot(overrideTrackIndex = targetIdx, overridePositionSec = safeStartSec)
            app.serverConfigStore.miniPlayerOpen = true
            emitSnapshot()
            WidgetUpdater.requestUpdate(this@AudiobookMediaService)

            if (!applyToPlayer && autoplay) {
                recentPreparedMediaItemsBookId = bookId
                recentPreparedMediaItemsElapsedMs = SystemClock.elapsedRealtime()
            }
            if (matchingLocalBook != null && hasActiveNetwork()) {
                val downloadedBook = matchingLocalBook
                val downloadedVersionId = downloadedBook.activeVersionId?.takeIf { it.isNotBlank() }
                val bgJob = serviceScope.launch {
                    try {
                        val fresh = withTimeoutOrNull(BACKGROUND_RESUME_SYNC_TIMEOUT_MS) {
                            withContext(Dispatchers.IO) {
                                suspendRunCatching {
                                    app.apiClient.getBook(bookId, versionId = downloadedVersionId)
                                }.getOrNull()
                            }
                        }
                        if (fresh == null) {
                            if (hasActiveNetwork()) {
                                lastServerUnreachableMs = SystemClock.elapsedRealtime()
                            }
                            return@launch
                        }
                        val (_, freshOfflineTimeline) = DownloadSyncHelper.resolvePlaybackBook(fresh, downloadedBook)
                        val currentServerId = app.serverConfigStore.activeServerId ?: ServerConfigStore.DEFAULT_SERVER_ID
                        if (!freshOfflineTimeline && currentServerId == expectedServerId) {
                            withContext(Dispatchers.IO) {
                                if (fresh.coverUrl != downloadedBook.coverUrl && fresh.coverUrl != null) {
                                    CoverContentProvider.invalidateCacheForBook(cacheDir, bookId, serverId = expectedServerId)
                                    suspendRunCatching {
                                        val bytes = app.apiClient.fetchCoverBytes(bookId, 512)
                                        if (bytes != null && bytes.isNotEmpty()) {
                                            val coverFile = app.downloadStore.coverFileFor(bookId)
                                            FileAtomics.writeBytesAtomically(coverFile, bytes)
                                        }
                                    }
                                }
                                val preserveBookmarks = app.offlineSyncStore.hasPendingBookmarksForBook(bookId)
                                if (app.downloadStore.updateLocalBookMetadata(bookId, fresh, preserveExistingBookmarks = preserveBookmarks)) {
                                    app.downloadManager.refreshSnapshot()
                                }
                            }
                        }

                        if (gen != playbackGeneration || activeBook?.id != bookId) return@launch
                        if (localManualSeekSeq != prePlayManualSeekSeq) return@launch
                        lastRemoteSyncCompletedMs = SystemClock.elapsedRealtime()
                        val remoteProgress = fresh.progress
                        if (hasExplicitPosition || remoteProgress == null) return@launch

                        val reconciled = withContext(Dispatchers.IO) {
                            val pendingLocal = app.offlineSyncStore.getPendingProgress(bookId)
                            OfflineSyncStore.reconcileProgress(remoteProgress, pendingLocal)
                        }
                        if (gen != playbackGeneration || activeBook?.id != bookId) return@launch
                        if (reconciled != remoteProgress) return@launch

                        val curBook = activeBook ?: return@launch
                        val mappedRemoteProgress = ChapterTimelineHelper.remapProgressToTracks(
                            curBook.tracks,
                            remoteProgress,
                            curBook.durationSec,
                        ) ?: remoteProgress

                        if (autoplay && (!applyToPlayer || player.isPlaying || player.playWhenReady)) {
                            val decision = resolveRemoteProgressDecision(
                                mode = RemoteProgressMode.RESUME_PLAYBACK,
                                localTrackId = prePlayTrackId,
                                localPositionSec = prePlayPosSec,
                                localWasFinished = prePlayWasFinished,
                                hasUnsyncedLocalChange = prePlayHasUnsyncedLocalChange,
                                localUpdatedAtMs = prePlayLocalUpdatedAtMs,
                                remoteProgress = mappedRemoteProgress,
                            )
                            if (decision is RemoteProgressDecision.SeekTo) {
                                recordPositionHistory("remote_sync")
                                applyRemoteSeek(
                                    book = curBook,
                                    targetTrackId = decision.trackId,
                                    targetPositionSec = decision.positionSec,
                                    remoteProgress = mappedRemoteProgress,
                                    freshBook = fresh,
                                )
                                val syncedBook = activeBook ?: curBook
                                val syncedTrackIdx = player.currentMediaItemIndex.coerceIn(0, max(0, syncedBook.tracks.lastIndex))
                                val syncedTrackId = syncedBook.tracks.getOrNull(syncedTrackIdx)?.id
                                val syncedPosSec = decision.positionSec
                                val activeChapterIdx = ChapterTimelineHelper.findActiveChapterIndex(
                                    timeline,
                                    syncedTrackId,
                                    syncedPosSec,
                                )
                                val activeChapter = timeline.chapters.getOrNull(activeChapterIdx)
                                val displayPosSec = if (activeChapter != null && activeChapter.trackId == syncedTrackId) {
                                    max(0.0, syncedPosSec - activeChapter.trackStartSec)
                                } else {
                                    syncedPosSec
                                }
                                _remotePositionSyncedEvents.tryEmit(
                                    formatRemoteSyncToastMessage(displayPosSec, activeChapter?.title),
                                )
                            }
                        } else {
                            applyRemoteProgressToPausedPlayer(mappedRemoteProgress, fresh)
                        }
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Throwable) {
                        Log.w(TAG, "Background remote sync after local loadAndPlayBook failed", e)
                    } finally {
                        val selfJob = currentCoroutineContext()[Job]
                        if (resumeJob === selfJob) {
                            resumeJob = null
                        }
                        if (remoteSyncJob === selfJob) {
                            remoteSyncJob = null
                        }
                    }
                }
                if (bgJob.isActive) {
                    if (autoplay && trackId.isNullOrBlank()) {
                        resumeJob = bgJob
                    } else {
                        remoteSyncJob = bgJob
                    }
                }
            }

            LoadedBookPlaybackPlan(
                mediaItems = mediaItems,
                startIndex = targetIdx,
                startPositionMs = startPosMs,
            )
        }
    }

    private inner class PlayerListener : Player.Listener {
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

            val isBufferingStall = !isPlaying && player.playWhenReady && player.playbackState == Player.STATE_BUFFERING
            if (isPlaying && book != null) {
                val now = System.currentTimeMillis()
                if (resumeJob?.isActive != true) {
                    hasUnsyncedLocalChange = true
                    localProgressUpdatedAtMs = now
                }
                lastServerSyncMs = now
                progressSync.onPlayStarted(book.id, overallPos)
                if (!wasBufferingStall) {
                    reportPlaybackEvent("play_started")
                }
                wasBufferingStall = false
                startTicker()
            } else if (isBufferingStall) {
                wasBufferingStall = true
                stopTicker()
            } else {
                wasBufferingStall = false
                stopTicker()
                if (sleepFadeMultiplier != 1.0f) {
                    sleepFadeMultiplier = 1.0f
                    applyEffectivePlayerVolume()
                }
                progressSync.onPaused()
                if (book != null && player.playbackState != Player.STATE_ENDED) {
                    if (sleepTimerExpiredJustNow) {
                        sleepTimerExpiredJustNow = false
                    } else {
                        reportPlaybackEvent("play_paused", pauseReason = lastPauseReason ?: pendingPauseReason ?: "pause")
                    }
                }
                flushProgressAndSession(forceSession = false, clearSession = false, requireActiveOrDirty = true)
            }
            if (!isBufferingStall) {
                sleepTimer.onPlayStateChanged(isPlaying)
                updateShakeDetectorState()
            }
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
                val newPosSec = newPosition.positionMs / 1000.0
                recordValidPlaybackPosition(newPosition.mediaItemIndex, newPosSec)
                val seekTrack = activeBook?.tracks?.getOrNull(newPosition.mediaItemIndex)
                val seekChapIdx = ChapterTimelineHelper.findActiveChapterIndex(timeline, seekTrack?.id, newPosSec)
                sleepTimer.syncActiveChapter(timeline.chapters.getOrNull(seekChapIdx)?.id)
            }
        }

        override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
            Log.i(TAG, "onPlayWhenReadyChanged playWhenReady=$playWhenReady reason=$reason")
            if (!playWhenReady && reason == Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST) {
                cancelRecovery()
            }
            if (!suppressPlayPauseHistory && activeBook != null) {
                if (playWhenReady) {
                    pendingPauseReason = null
                    lastPauseReason = null
                    val pending = pendingResumeReason
                    pendingResumeReason = null
                    val historyReason = when (reason) {
                        Player.PLAY_WHEN_READY_CHANGE_REASON_REMOTE -> "resume_remote"
                        else -> pending ?: "resume"
                    }
                    recordPositionHistory(historyReason)
                } else if (
                    reason != Player.PLAY_WHEN_READY_CHANGE_REASON_END_OF_MEDIA_ITEM &&
                    player.playbackState != Player.STATE_ENDED &&
                    player.playbackState != Player.STATE_IDLE
                ) {
                    lastPausedAtMs = System.currentTimeMillis()
                    manualSeekSincePause = false
                    pendingResumeReason = null
                    val pending = pendingPauseReason
                    pendingPauseReason = null
                    val historyReason = when (reason) {
                        Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_BECOMING_NOISY -> "pause_noisy"
                        Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_FOCUS_LOSS -> "pause_audio_focus"
                        Player.PLAY_WHEN_READY_CHANGE_REASON_REMOTE -> "pause_remote"
                        Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST -> pending ?: "pause"
                        else -> pending ?: "pause"
                    }
                    lastPauseReason = historyReason
                    recordPositionHistory(historyReason)
                } else {
                    pendingPauseReason = null
                    pendingResumeReason = null
                }
            } else if (!playWhenReady) {
                pendingPauseReason = null
            } else {
                pendingResumeReason = null
            }
            emitSnapshot()
        }

        override fun onPlayerError(error: PlaybackException) {
            Log.w(TAG, "Player error code=${error.errorCodeName} (${error.errorCode}): ${error.message}", error)
            playbackError = error.localizedMessage?.takeIf { it.isNotBlank() }
                ?: "Playback error (${error.errorCodeName})"
            val trackIdx = player.currentMediaItemIndex.coerceAtLeast(0)
            val posMs = player.currentPosition.coerceAtLeast(0L)
            val shouldPlay = player.playWhenReady

            val isLocalPlayback =
                player.currentMediaItem?.localConfiguration?.uri?.scheme == "file"
            val httpStatusCode = extractHttpStatusCode(error)
            val canRecover = isRecoverableErrorCode(error.errorCode, httpStatusCode)
            val hasNetworkForRecovery = isLocalPlayback || hasActiveNetwork()

            val delayMs = recoveryManager.onError(
                trackIndex = trackIdx,
                positionMs = posMs,
                shouldPlay = shouldPlay,
                isRecoverable = canRecover,
                hasNetwork = hasNetworkForRecovery,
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
                playbackError = null
                cancelRecovery()
            }
            val endedBook = activeBook
            if (playbackState == Player.STATE_ENDED && endedBook != null) {
                val book = endedBook
                val lastIdx = book.tracks.lastIndex
                val lastTrack = book.tracks.getOrNull(lastIdx)
                if (lastTrack != null) {
                    val endPos = if (player.duration > 0) player.duration / 1000.0 else lastTrack.durationSec
                    flushProgressAndSession(
                        forceSession = true,
                        clearSession = true,
                        isFinished = true,
                        creditDuration = false,
                        overrideTrackIndex = lastIdx,
                        overridePositionSec = endPos,
                    )
                } else {
                    flushProgressAndSession(forceSession = true, clearSession = true)
                }
                maybeAutoPlayNextInSeries(book)
            }
            emitSnapshot()
        }

        private fun maybeAutoPlayNextInSeries(finishedBook: BookDetailDto) {
            if (!app.serverConfigStore.autoPlayNextInSeries) return
            if (app.serverConfigStore.sleepTimerKind == "end_of_chapter") return
            val includeDecimals = app.serverConfigStore.autoPlayNextIncludeDecimals
            serviceScope.launch {
                val nextTarget: Pair<String, Boolean>? = suspendRunCatching {
                    val remote = app.apiClient.getNextInSeries(finishedBook.id, includeDecimals).book
                    remote?.let { it.id to it.isFinished }
                }.getOrElse {
                    // Offline or unreachable: fall back to locally downloaded books in the same primary series.
                    suspendRunCatching {
                        val primaryRef = finishedBook.seriesList.firstOrNull()
                        val primarySeriesId = primaryRef?.id
                        val primarySeriesName = (primaryRef?.name ?: finishedBook.series)?.trim()?.lowercase()
                        val currentSeq = primaryRef?.sequence ?: finishedBook.seriesIndex
                        if (primarySeriesId != null || !primarySeriesName.isNullOrBlank()) {
                            val candidates = app.downloadManager.getSnapshot().items
                                .filter { it.status == "downloaded" }
                                .mapNotNull { rec ->
                                    val bSeriesId = rec.seriesId
                                    val bSeriesName = rec.series?.trim()?.lowercase()
                                    val matches = (primarySeriesId != null && bSeriesId == primarySeriesId) ||
                                        (!primarySeriesName.isNullOrBlank() && bSeriesName == primarySeriesName)
                                    if (matches) {
                                        SeriesBookCandidate(
                                            id = rec.bookId,
                                            title = rec.title,
                                            sequence = rec.seriesIndex,
                                            isFinished = rec.progress?.isFinished == true,
                                            dramatized = rec.dramatized,
                                            hasAudio = rec.hasAudio,
                                        )
                                    } else {
                                        null
                                    }
                                }
                            NextInSeriesResolver.findNextConsecutiveSeriesBook(
                                currentBookId = finishedBook.id,
                                currentSequence = currentSeq,
                                candidates = candidates,
                                includeDecimals = includeDecimals,
                                preferredDramatized = finishedBook.dramatized,
                            )?.let { it.id to it.isFinished }
                        } else {
                            null
                        }
                    }.getOrNull()
                }

                if (nextTarget != null && activeBook?.id == finishedBook.id) {
                    val (nextBookId, nextIsFinished) = nextTarget
                    loadAndPlayBook(
                        bookId = nextBookId,
                        trackId = null,
                        positionSec = if (nextIsFinished) 0.0 else null,
                        autoplay = true,
                    )
                }
            }
        }

        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
            val book = activeBook
            if (book != null && player.mediaItemCount > 0 && player.playbackState != Player.STATE_IDLE) {
                val trackIdx = player.currentMediaItemIndex.coerceIn(0, max(0, book.tracks.lastIndex))
                val posSec = player.currentPosition / 1000.0
                recordValidPlaybackPosition(trackIdx, posSec)
                if (reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO && player.isPlaying) {
                    val activeChapIdx = ChapterTimelineHelper.findActiveChapterIndex(
                        timeline,
                        book.tracks.getOrNull(trackIdx)?.id,
                        posSec,
                    )
                    val activeChapId = timeline.chapters.getOrNull(activeChapIdx)?.id
                    if (sleepTimer.tick(true, activeChapId)) {
                        sleepTimerExpiredJustNow = true
                        reportPlaybackEvent("sleep_timer_expired")
                        lastPausedAtMs = System.currentTimeMillis()
                        manualSeekSincePause = false
                        pendingPauseReason = "pause_sleep_timer"
                        player.pause()
                        sleepFadeMultiplier = 1.0f
                        applyEffectivePlayerVolume()
                    }
                }
            }
            persistLastPlayedSnapshot()
            emitSnapshot(includeProgress = true)
            WidgetUpdater.requestUpdate(this@AudiobookMediaService)
        }
    }

    enum class MediaKeyAction {
        PLAY_PAUSE,
        PLAY,
        PAUSE,
        NEXT_CHAPTER,
        FORWARD,
        REWIND,
        STOP,
    }

    companion object {
        internal const val TAG = "AudiobookMediaService"
        @Volatile
        internal var sharedPlaybackError: String? = null
        internal val _sharedStateFlow = MutableStateFlow(NativePlayerStateSnapshot())
        val sharedStateFlow: StateFlow<NativePlayerStateSnapshot> = _sharedStateFlow.asStateFlow()
        private val _sharedActiveBookFlow = MutableStateFlow<BookDetailDto?>(null)
        val sharedActiveBookFlow: StateFlow<BookDetailDto?> = _sharedActiveBookFlow.asStateFlow()

        fun dismissPlaybackError() {
            sharedPlaybackError = null
            val cur = _sharedStateFlow.value
            if (cur.playbackError != null) {
                _sharedStateFlow.value = cur.copy(playbackError = null)
            }
        }

        fun syncDefaultAudioSnapshot(
            defaultPlaybackRate: Float? = null,
            defaultVolumeBoostDb: Int? = null,
            defaultAutoNormalizeEnabled: Boolean? = null,
            defaultDrcEnabled: Boolean? = null,
            defaultEqPreset: String? = null,
            defaultEqBands: List<Float>? = null,
        ) {
            val cur = _sharedStateFlow.value
            _sharedStateFlow.value = cur.copy(
                defaultPlaybackRate = defaultPlaybackRate ?: cur.defaultPlaybackRate,
                defaultVolumeBoostDb = defaultVolumeBoostDb ?: cur.defaultVolumeBoostDb,
                defaultAutoNormalizeEnabled = defaultAutoNormalizeEnabled ?: cur.defaultAutoNormalizeEnabled,
                defaultDrcEnabled = defaultDrcEnabled ?: cur.defaultDrcEnabled,
                defaultEqPreset = defaultEqPreset ?: cur.defaultEqPreset,
                defaultEqBands = defaultEqBands ?: cur.defaultEqBands,
            )
        }
        internal val _widgetPlaybackStateFlow = MutableStateFlow(WidgetPlaybackState())
        val widgetPlaybackStateFlow: StateFlow<WidgetPlaybackState> = _widgetPlaybackStateFlow.asStateFlow()
        private val _playerClearedEvents = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
        val playerClearedEvents: SharedFlow<Unit> = _playerClearedEvents.asSharedFlow()
        private val _remotePositionSyncedEvents = MutableSharedFlow<String>(extraBufferCapacity = 1)
        val remotePositionSyncedEvents: SharedFlow<String> = _remotePositionSyncedEvents.asSharedFlow()

        const val CMD_REWIND = "com.audiobookserver.app.CMD_REWIND"
        const val CMD_FORWARD = "com.audiobookserver.app.CMD_FORWARD"
        const val CMD_PREV_CHAPTER = "com.audiobookserver.app.CMD_PREV_CHAPTER"
        const val CMD_NEXT_CHAPTER = "com.audiobookserver.app.CMD_NEXT_CHAPTER"
        const val CMD_PREV_TRACK = "com.audiobookserver.app.CMD_PREV_TRACK"
        const val CMD_NEXT_TRACK = "com.audiobookserver.app.CMD_NEXT_TRACK"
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
        const val CMD_RESET_BOOK_AUDIO_OVERRIDE = "com.audiobookserver.app.CMD_RESET_BOOK_AUDIO_OVERRIDE"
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
        const val ARG_VERSION_ID = "versionId"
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
        const val ARG_SKIP_SYNC = "skipSync"
        const val ARG_SPEED = "speed"
        const val ARG_VOLUME_BOOST_DB = "volumeBoostDb"
        const val ARG_AUTO_NORMALIZE = "autoNormalizeEnabled"
        const val ARG_DRC_ENABLED = "drcEnabled"
        const val ARG_BOOK_LOUDNESS_LUFS = "bookLoudnessLufs"
        const val ARG_EQ_PRESET = "eqPreset"
        const val ARG_EQ_BANDS_JSON = "eqBandsJson"
        const val ARG_OVERRIDE_FIELD = "overrideField"
        const val ARG_MINUTES = "minutes"
        const val ARG_SECONDS = "seconds"
        internal const val TONE_DUCK_VOLUME = 0.25f
        const val ARG_TONE_EVENT = "toneEvent"
        const val ARG_TONE_PRESET = "tonePreset"
        const val ARG_TONE_PREVIEW_LOUDNESS = "tonePreviewLoudness"
        const val ARG_TONE_PREVIEW_DUCK_PERCENT = "tonePreviewDuckPercent"
        const val ARG_KEY_EVENT = "keyEvent"

        internal const val PASSIVE_SYNC_DEBOUNCE_MS = 1_000L
        internal const val RESUME_SYNC_TIMEOUT_MS = 2_500L
        internal const val BACKGROUND_RESUME_SYNC_TIMEOUT_MS = 8_000L
        internal const val UNREACHABLE_SKIP_WINDOW_MS = 30_000L

        fun extractHttpStatusCode(error: Throwable): Int? {
            var cur: Throwable? = error
            while (cur != null) {
                if (cur is androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException) {
                    return cur.responseCode
                }
                cur = cur.cause
            }
            return null
        }

        fun resolveMediaKeyAction(keyCode: Int): MediaKeyAction? = when (keyCode) {
            KeyEvent.KEYCODE_HEADSETHOOK,
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> MediaKeyAction.PLAY_PAUSE
            KeyEvent.KEYCODE_MEDIA_PLAY -> MediaKeyAction.PLAY
            KeyEvent.KEYCODE_MEDIA_PAUSE -> MediaKeyAction.PAUSE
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

        fun playBookBundle(
            bookId: String,
            trackId: String,
            positionSec: Double,
            autoplay: Boolean,
            versionId: String? = null,
        ): Bundle =
            Bundle().apply {
                putString(ARG_BOOK_ID, bookId)
                putString(ARG_TRACK_ID, trackId)
                if (trackId.isNotBlank() || positionSec > 0.0) {
                    putDouble(ARG_POSITION_SEC, positionSec)
                }
                putBoolean(ARG_AUTOPLAY, autoplay)
                if (!versionId.isNullOrBlank()) {
                    putString(ARG_VERSION_ID, versionId)
                }
            }

        internal const val BACK_BUFFER_DURATION_MS = 120_000

        internal fun buildPlaybackLoadControl(): DefaultLoadControl =
            DefaultLoadControl.Builder()
                .setBufferDurationsMs(
                    /* minBufferMs = */ 60_000,
                    /* maxBufferMs = */ 150_000,
                    /* bufferForPlaybackMs = */ 2_500,
                    /* bufferForPlaybackAfterRebufferMs = */ 5_000,
                )
                .setBackBuffer(
                    /* backBufferDurationMs = */ BACK_BUFFER_DURATION_MS,
                    /* retainBackBufferFromKeyframe = */ true,
                )
                .build()
    }
}

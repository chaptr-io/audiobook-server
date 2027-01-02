package com.audiobookserver.app.media

import com.audiobookserver.app.data.BookDetailDto
import com.audiobookserver.app.data.NativePlayerStateSnapshot
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow

internal object AudiobookMediaServiceStateBus {
    @Volatile
    var sharedPlaybackError: String? = null
    val _sharedStateFlow = MutableStateFlow(NativePlayerStateSnapshot())
    val sharedStateFlow: StateFlow<NativePlayerStateSnapshot> = _sharedStateFlow.asStateFlow()
    val _sharedActiveBookFlow = MutableStateFlow<BookDetailDto?>(null)
    val sharedActiveBookFlow: StateFlow<BookDetailDto?> = _sharedActiveBookFlow.asStateFlow()

    fun dismissPlaybackError() {
        sharedPlaybackError = null
        val cur = _sharedStateFlow.value
        if (cur.playbackError != null) {
            _sharedStateFlow.value = cur.copy(playbackError = null)
        }
    }

    val _widgetPlaybackStateFlow = MutableStateFlow(WidgetPlaybackState())
    val widgetPlaybackStateFlow: StateFlow<WidgetPlaybackState> = _widgetPlaybackStateFlow.asStateFlow()
    val _playerClearedEvents = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
    val playerClearedEvents: SharedFlow<Unit> = _playerClearedEvents.asSharedFlow()
    val _remotePositionSyncedEvents = MutableSharedFlow<String>(extraBufferCapacity = 1)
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
    const val TONE_DUCK_VOLUME = 0.25f
    const val ARG_TONE_EVENT = "toneEvent"
    const val ARG_TONE_PRESET = "tonePreset"
    const val ARG_TONE_PREVIEW_LOUDNESS = "tonePreviewLoudness"
    const val ARG_TONE_PREVIEW_DUCK_PERCENT = "tonePreviewDuckPercent"
    const val ARG_KEY_EVENT = "keyEvent"

    const val PASSIVE_SYNC_DEBOUNCE_MS = 1_000L
    const val RESUME_SYNC_TIMEOUT_MS = 2_500L
    const val BACKGROUND_RESUME_SYNC_TIMEOUT_MS = 8_000L
    const val UNREACHABLE_SKIP_WINDOW_MS = 30_000L
}

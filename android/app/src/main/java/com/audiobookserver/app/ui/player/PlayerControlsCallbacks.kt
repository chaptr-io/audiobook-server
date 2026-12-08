package com.audiobookserver.app.ui

import androidx.compose.runtime.Immutable
import com.audiobookserver.app.data.BookmarkDto
import com.audiobookserver.app.data.PlaybackPositionHistoryEntryDto
import com.audiobookserver.app.data.PlayerPreferencesDto

/**
 * Immutable holder for the playback, audio, sleep-timer, bookmark, and history
 * callbacks shared between MainActivity, OfflineLibraryScreen, and OfflineNowPlayingSheet.
 */
@Immutable
data class PlayerControlsCallbacks(
    val onTogglePlay: () -> Unit = {},
    val onSkip: (Double) -> Unit = {},
    val onSeekOverall: (Double) -> Unit = {},
    val onPrevChapter: () -> Unit = {},
    val onNextChapter: () -> Unit = {},
    val onPrevTrack: () -> Unit = {},
    val onNextTrack: () -> Unit = {},
    val onSelectChapter: (String) -> Unit = {},
    val onSelectTrack: (Int) -> Unit = {},
    val onSetPlaybackRate: (Double) -> Unit = {},
    val onSetDefaultPlaybackRate: (Float) -> Unit = {},
    val onSetVolumeBoostDb: (Int) -> Unit = {},
    val onSetDefaultVolumeBoostDb: (Int) -> Unit = {},
    val onSetAudioLeveling: (Boolean) -> Unit = { _ -> },
    val onSetDefaultAutoNormalize: (Boolean) -> Unit = { _ -> },
    val onSetDrcEnabled: (Boolean) -> Unit = { _ -> },
    val onSetDefaultDrcEnabled: (Boolean) -> Unit = { _ -> },
    val onSetAudioEq: (String, String) -> Unit = { _, _ -> },
    val onSetDefaultAudioEq: (String, String) -> Unit = { _, _ -> },
    val onSetSleepMinutes: (Int) -> Unit = {},
    val onSetSleepSeconds: (Int) -> Unit = { secs -> onSetSleepMinutes(((secs + 30) / 60).coerceAtLeast(1)) },
    val onSetSleepEndOfChapter: () -> Unit = {},
    val onUpdatePreferences: (PlayerPreferencesDto) -> Unit = {},
    val onPlayTonePreview: (event: String, preset: String, loudnessPercent: Int, duckPercent: Int) -> Unit = { _, _, _, _ -> },
    val onCreateBookmark: (String?) -> Unit = {},
    val onUpdateBookmark: (String, String) -> Unit = { _, _ -> },
    val onDeleteBookmark: (String) -> Unit = {},
    val onRefreshBookmarks: () -> Unit = {},
    val onJumpToBookmark: (BookmarkDto) -> Unit = {},
    val onReturnFromBookmark: () -> Unit = {},
    val onStayAtBookmarkPosition: () -> Unit = {},
    val onRefreshPlaybackHistory: () -> Unit = {},
    val onJumpToHistoryEntry: (PlaybackPositionHistoryEntryDto) -> Unit = {},
    val onClearPlaybackHistory: () -> Unit = {},
    val onDismissPlaybackError: () -> Unit = {},
)

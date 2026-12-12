package com.audiobookserver.app.ui

import androidx.compose.runtime.Composable
import com.audiobookserver.app.data.BookDetailDto
import com.audiobookserver.app.data.BookmarkDto
import com.audiobookserver.app.data.NativePlayerStateSnapshot
import com.audiobookserver.app.data.PlaybackPositionHistoryEntryDto
import com.audiobookserver.app.data.PlayerPreferencesDto

internal enum class OfflineSheetPanel {
    SPEED,
    HISTORY,
    BOOST,
    SLEEP,
    BOOKMARKS,
    CHAPTERS,
    DOWNLOAD_CANCEL,
    DOWNLOAD_REMOVE,
    SETTINGS,
    FILE_INFO,
}

@Composable
internal fun PlayerSheetPanelHost(
    activePanel: OfflineSheetPanel?,
    title: String,
    bookDetail: BookDetailDto?,
    scrubber: OfflineScrubberState,
    playerState: NativePlayerStateSnapshot,
    preferences: PlayerPreferencesDto,
    bookmarks: List<BookmarkDto>,
    bookmarksError: String?,
    bookmarksBusy: Boolean,
    playbackHistory: List<PlaybackPositionHistoryEntryDto>,
    isOnline: Boolean,
    controls: PlayerControlsCallbacks,
    onCancelDownload: (() -> Unit)?,
    onRemoveDownload: (() -> Unit)?,
    onPanelChange: (OfflineSheetPanel?) -> Unit,
) {
    when (activePanel) {
        OfflineSheetPanel.SPEED -> {
            OfflineSpeedDialog(
                currentRate = playerState.playbackRate,
                defaultRate = playerState.defaultPlaybackRate,
                onSetRate = controls.onSetPlaybackRate,
                onSetDefaultRate = controls.onSetDefaultPlaybackRate,
                onDismiss = { onPanelChange(null) },
            )
        }

        OfflineSheetPanel.HISTORY -> {
            NativePlaybackHistoryDialog(
                bookTitle = title,
                entries = playbackHistory,
                onJump = { entry ->
                    controls.onJumpToHistoryEntry(entry)
                    onPanelChange(null)
                },
                onClear = controls.onClearPlaybackHistory,
                onDismiss = { onPanelChange(null) },
            )
        }

        OfflineSheetPanel.BOOST -> {
            OfflineVolumeBoostDialog(
                autoNormalizeEnabled = playerState.autoNormalizeEnabled,
                defaultAutoNormalizeEnabled = playerState.defaultAutoNormalizeEnabled,
                drcEnabled = playerState.drcEnabled,
                defaultDrcEnabled = playerState.defaultDrcEnabled,
                bookLoudnessLufs = playerState.bookLoudnessLufs,
                currentBoostDb = playerState.volumeBoostDb,
                defaultBoostDb = playerState.defaultVolumeBoostDb,
                currentEqPreset = playerState.eqPreset,
                currentEqBands = playerState.eqBands,
                defaultEqPreset = playerState.defaultEqPreset,
                defaultEqBands = playerState.defaultEqBands,
                onSetAudioLeveling = controls.onSetAudioLeveling,
                onSetDefaultAutoNormalize = controls.onSetDefaultAutoNormalize,
                onSetDrcEnabled = controls.onSetDrcEnabled,
                onSetDefaultDrcEnabled = controls.onSetDefaultDrcEnabled,
                onSetBoostDb = controls.onSetVolumeBoostDb,
                onSetDefaultBoostDb = controls.onSetDefaultVolumeBoostDb,
                onSetAudioEq = controls.onSetAudioEq,
                onSetDefaultAudioEq = controls.onSetDefaultAudioEq,
                onDismiss = { onPanelChange(null) },
            )
        }

        OfflineSheetPanel.SLEEP -> {
            OfflineSleepTimerDialog(
                sleepTimerKind = playerState.sleepTimerKind,
                sleepRemainingSec = playerState.sleepRemainingSec,
                sleepDurationSec = playerState.sleepDurationSec,
                shakeToResetEnabled = preferences.shakeToResetSleepTimer,
                shakeIntensity = preferences.shakeToResetIntensity,
                onToggleShakeToReset = { enabled ->
                    controls.onUpdatePreferences(preferences.copy(shakeToResetSleepTimer = enabled))
                },
                onChangeShakeIntensity = { intensity ->
                    controls.onUpdatePreferences(preferences.copy(shakeToResetIntensity = intensity))
                },
                onSetMinutes = { mins ->
                    controls.onSetSleepMinutes(mins)
                    onPanelChange(null)
                },
                onSetSeconds = { secs ->
                    controls.onSetSleepSeconds(secs)
                    onPanelChange(null)
                },
                onSetEndOfChapter = {
                    controls.onSetSleepEndOfChapter()
                    onPanelChange(null)
                },
                onTurnOff = {
                    controls.onSetSleepMinutes(0)
                    onPanelChange(null)
                },
                onDismiss = { onPanelChange(null) },
            )
        }

        OfflineSheetPanel.BOOKMARKS -> {
            NativeBookmarksDialog(
                bookmarks = bookmarks,
                isOnline = isOnline,
                isBusy = bookmarksBusy,
                errorMessage = bookmarksError,
                onCreate = { note -> controls.onCreateBookmark(note) },
                onUpdate = { id, newTitle -> controls.onUpdateBookmark(id, newTitle) },
                onDelete = { id -> controls.onDeleteBookmark(id) },
                onJump = { bm ->
                    controls.onJumpToBookmark(bm)
                    onPanelChange(null)
                },
                onDismiss = { onPanelChange(null) },
            )
        }

        OfflineSheetPanel.CHAPTERS -> {
            OfflineChaptersDialog(
                bookDetail = bookDetail,
                activeChapterId = scrubber.activeChapter?.id,
                activeTrackIndex = playerState.trackIndex,
                onSelectChapter = { chapterId ->
                    controls.onSelectChapter(chapterId)
                    onPanelChange(null)
                },
                onSelectTrack = { trackIndex ->
                    controls.onSelectTrack(trackIndex)
                    onPanelChange(null)
                },
                onDismiss = { onPanelChange(null) },
            )
        }

        OfflineSheetPanel.DOWNLOAD_CANCEL -> {
            PlayerDownloadCancelDialog(
                title = title,
                onConfirm = {
                    onPanelChange(null)
                    onCancelDownload?.invoke()
                },
                onDismiss = { onPanelChange(null) },
            )
        }

        OfflineSheetPanel.DOWNLOAD_REMOVE -> {
            PlayerDownloadRemoveDialog(
                title = title,
                onConfirm = {
                    onPanelChange(null)
                    onRemoveDownload?.invoke()
                },
                onDismiss = { onPanelChange(null) },
            )
        }

        OfflineSheetPanel.SETTINGS -> {
            OfflinePlayerSettingsDialog(
                initialPreferences = preferences.copy(
                    useChapterTrack = playerState.useChapterTrack,
                    rewindSec = playerState.rewindSec,
                    forwardSec = playerState.forwardSec,
                ),
                onApply = controls.onUpdatePreferences,
                onPlayTonePreview = controls.onPlayTonePreview,
                onDismiss = { onPanelChange(null) },
            )
        }

        OfflineSheetPanel.FILE_INFO -> {
            PlayerFileInfoDialog(
                title = title,
                bookDetail = bookDetail,
                playerState = playerState,
                onDismiss = { onPanelChange(null) },
            )
        }

        null -> Unit
    }
}

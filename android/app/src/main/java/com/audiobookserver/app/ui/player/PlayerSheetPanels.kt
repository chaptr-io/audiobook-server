package com.audiobookserver.app.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import com.audiobookserver.app.data.BookDetailDto
import com.audiobookserver.app.data.BookmarkDto
import com.audiobookserver.app.data.NativePlayerStateSnapshot
import com.audiobookserver.app.data.PlaybackPositionHistoryEntryDto
import com.audiobookserver.app.data.PlayerPreferencesDto

internal enum class OfflineSheetPanel(val isModalDialog: Boolean) {
    SPEED(isModalDialog = true),
    HISTORY(isModalDialog = true),
    BOOST(isModalDialog = false),
    SLEEP(isModalDialog = true),
    BOOKMARKS(isModalDialog = true),
    CHAPTERS(isModalDialog = true),
    DOWNLOAD_CANCEL(isModalDialog = true),
    DOWNLOAD_REMOVE(isModalDialog = true),
    SETTINGS(isModalDialog = false),
    FILE_INFO(isModalDialog = false),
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
    val isModalVisible = activePanel?.isModalDialog == true
    var renderedModalPanel by remember { mutableStateOf<OfflineSheetPanel?>(null) }
    if (isModalVisible) {
        renderedModalPanel = activePanel
    }

    PlayerModalBackdrop(
        visible = isModalVisible,
        onDismiss = {
            if (isModalVisible && !(activePanel == OfflineSheetPanel.BOOKMARKS && bookmarksBusy)) {
                onPanelChange(null)
            }
        },
    ) {
        when (renderedModalPanel) {
            OfflineSheetPanel.SPEED -> {
                OfflineSpeedDialog(
                    currentRate = playerState.playbackRate,
                    defaultRate = playerState.defaultPlaybackRate,
                    hasExplicitBookOverride = playerState.hasBookRateOverride,
                    onSetRate = controls.onSetPlaybackRate,
                    onResetToDefault = { controls.onResetBookAudioOverride("rate") },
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

            else -> Unit
        }
    }

    when (activePanel) {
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
                hasExplicitLevelingOverride = playerState.hasBookLevelingOverride,
                hasExplicitBoostOverride = playerState.hasBookBoostOverride,
                hasExplicitEqOverride = playerState.hasBookEqOverride,
                onSetAudioLeveling = controls.onSetAudioLeveling,
                onSetDrcEnabled = controls.onSetDrcEnabled,
                onSetBoostDb = controls.onSetVolumeBoostDb,
                onSetAudioEq = controls.onSetAudioEq,
                onResetOverride = controls.onResetBookAudioOverride,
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

        else -> Unit
    }
}

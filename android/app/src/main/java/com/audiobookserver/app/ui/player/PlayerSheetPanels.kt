package com.audiobookserver.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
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
    hasChapters: Boolean,
    hasChaptersOrTracks: Boolean,
    controls: PlayerControlsCallbacks,
    onOpenWebSettings: (() -> Unit)?,
    onCancelDownload: (() -> Unit)?,
    onRemoveDownload: (() -> Unit)?,
    onPanelChange: (OfflineSheetPanel?) -> Unit,
) {
    val switchSheetTab: (OfflineSheetPanel) -> Unit = { target ->
        when (target) {
            OfflineSheetPanel.BOOKMARKS -> controls.onRefreshBookmarks()
            OfflineSheetPanel.HISTORY -> controls.onRefreshPlaybackHistory()
            else -> Unit
        }
        onPanelChange(target)
    }
    val chaptersTabLabel = if (hasChapters) "Chapters" else "Tracks"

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
                chaptersLabel = chaptersTabLabel,
                showChaptersTab = hasChaptersOrTracks,
                onSwitchTab = switchSheetTab,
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
                shakeToResetIntensity = preferences.shakeToResetIntensity,
                onUpdateShakeSettings = { enabled, intensity ->
                    controls.onUpdatePreferences(
                        preferences.copy(
                            shakeToResetSleepTimer = enabled,
                            shakeToResetIntensity = intensity,
                        ),
                    )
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
                chaptersLabel = chaptersTabLabel,
                showChaptersTab = hasChaptersOrTracks,
                onSwitchTab = switchSheetTab,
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
                chaptersLabel = chaptersTabLabel,
                onSwitchTab = switchSheetTab,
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
                onOpenWebSettings = onOpenWebSettings?.let { open ->
                    {
                        onPanelChange(null)
                        open()
                    }
                },
                onDismiss = { onPanelChange(null) },
            )
        }

        null -> Unit
    }
}

@Composable
internal fun PlayerSheetTabRow(
    activeTab: OfflineSheetPanel,
    chaptersLabel: String,
    showChaptersTab: Boolean,
    onSelectTab: (OfflineSheetPanel) -> Unit,
) {
    val theme = LocalVisualTheme.current
    val tabs = buildList {
        if (showChaptersTab) {
            add(OfflineSheetPanel.CHAPTERS to chaptersLabel)
        }
        add(OfflineSheetPanel.BOOKMARKS to "Bookmarks")
        add(OfflineSheetPanel.HISTORY to "History")
    }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(theme.surfaceElevated)
            .padding(3.dp),
        horizontalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        tabs.forEach { (panel, title) ->
            val selected = panel == activeTab
            Box(
                modifier = Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(8.dp))
                    .background(if (selected) theme.accent.copy(alpha = 0.18f) else Color.Transparent)
                    .clickable {
                        if (!selected) onSelectTab(panel)
                    }
                    .padding(vertical = 7.dp, horizontal = 4.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = title,
                    color = if (selected) theme.accent else theme.muted,
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

package com.audiobookserver.app.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.audiobookserver.app.R
import com.audiobookserver.app.data.NativePlayerStateSnapshot
import com.audiobookserver.app.media.isSoundEffectActive

@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun PlayerTransportControls(
    playerState: NativePlayerStateSnapshot,
    showChapterSkipButtons: Boolean,
    hasChapters: Boolean,
    canNavigateChapters: Boolean,
    longSkipFeedback: String?,
    onLongSkipFeedback: (String) -> Unit,
    onTogglePlay: () -> Unit,
    onSkip: (Double) -> Unit,
    onPrevChapter: () -> Unit,
    onNextChapter: () -> Unit,
    onPrevTrack: () -> Unit,
    onNextTrack: () -> Unit,
) {
    val theme = LocalVisualTheme.current

    // Long-press feedback badge
    Box(
        modifier = Modifier.height(22.dp),
        contentAlignment = Alignment.Center,
    ) {
        if (longSkipFeedback != null) {
            Text(
                text = "Skipped $longSkipFeedback",
                color = theme.accent,
                style = MaterialTheme.typography.labelSmall,
                fontWeight = FontWeight.SemiBold,
            )
        }
    }

    // Main Transport Controls
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceEvenly,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (showChapterSkipButtons) {
            IconButton(
                onClick = { if (hasChapters) onPrevChapter() else onPrevTrack() },
                enabled = canNavigateChapters,
            ) {
                Icon(
                    painter = painterResource(R.drawable.ic_prev_chapter),
                    contentDescription = "Previous chapter",
                    tint = if (canNavigateChapters) theme.text else theme.muted.copy(alpha = 0.4f),
                    modifier = Modifier.size(28.dp),
                )
            }
        }

        // Rewind (tap = -rewindSec, long-press = -longRewindSec)
        val longRewindLabel = formatSkipDurationShort(playerState.longRewindSec)
        TransportSkipButton(
            iconRes = R.drawable.ic_lucide_rotate_ccw,
            seconds = playerState.rewindSec,
            contentDescription = "Rewind ${playerState.rewindSec}s (hold for -$longRewindLabel)",
            onClick = { onSkip(-playerState.rewindSec.toDouble()) },
            onLongClick = {
                onSkip(-playerState.longRewindSec.toDouble())
                onLongSkipFeedback("-$longRewindLabel")
            },
        )

        // Play / Pause
        Box(
            modifier = Modifier
                .size(64.dp)
                .shadow(
                    elevation = 10.dp,
                    shape = CircleShape,
                    ambientColor = if (theme.isLight) {
                        Color.Black.copy(alpha = 0.25f)
                    } else {
                        theme.accent.copy(alpha = 0.45f)
                    },
                    spotColor = theme.accent.copy(alpha = if (theme.isLight) 0.65f else 0.7f),
                )
                .clip(CircleShape)
                .background(theme.accent)
                .clickable(onClick = onTogglePlay),
            contentAlignment = Alignment.Center,
        ) {
            if (playerState.isBuffering) {
                CircularProgressIndicator(
                    color = theme.onAccent,
                    strokeWidth = 3.dp,
                    modifier = Modifier.size(28.dp),
                )
            } else {
                Icon(
                    painter = painterResource(if (playerState.isPlaying) R.drawable.ic_pause else R.drawable.ic_play),
                    contentDescription = if (playerState.isPlaying) "Pause" else "Play",
                    tint = theme.onAccent,
                    modifier = Modifier.size(32.dp),
                )
            }
        }

        // Forward (tap = +forwardSec, long-press = +longForwardSec)
        val longForwardLabel = formatSkipDurationShort(playerState.longForwardSec)
        TransportSkipButton(
            iconRes = R.drawable.ic_lucide_rotate_cw,
            seconds = playerState.forwardSec,
            contentDescription = "Forward ${playerState.forwardSec}s (hold for +$longForwardLabel)",
            onClick = { onSkip(playerState.forwardSec.toDouble()) },
            onLongClick = {
                onSkip(playerState.longForwardSec.toDouble())
                onLongSkipFeedback("+$longForwardLabel")
            },
        )

        if (showChapterSkipButtons) {
            IconButton(
                onClick = { if (hasChapters) onNextChapter() else onNextTrack() },
                enabled = canNavigateChapters,
            ) {
                Icon(
                    painter = painterResource(R.drawable.ic_next_chapter),
                    contentDescription = "Next chapter",
                    tint = if (canNavigateChapters) theme.text else theme.muted.copy(alpha = 0.4f),
                    modifier = Modifier.size(28.dp),
                )
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun TransportSkipButton(
    iconRes: Int,
    seconds: Int,
    contentDescription: String,
    onClick: () -> Unit,
    onLongClick: () -> Unit,
) {
    val theme = LocalVisualTheme.current
    Box(
        modifier = Modifier
            .size(64.dp)
            .clip(CircleShape)
            .combinedClickable(
                onClick = onClick,
                onLongClick = onLongClick,
            ),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            painter = painterResource(iconRes),
            contentDescription = contentDescription,
            tint = theme.text,
            modifier = Modifier.size(40.dp),
        )
        Text(
            text = "$seconds",
            color = theme.text,
            fontSize = 11.sp,
            lineHeight = 12.sp,
            fontFamily = FontFamily.Monospace,
            fontWeight = FontWeight.Bold,
            maxLines = 1,
            softWrap = false,
            modifier = Modifier.padding(top = 1.dp),
        )
    }
}

@Composable
internal fun PlayerUtilityBar(
    playbackRate: Float,
    volumeBoostDb: Int,
    autoNormalizeEnabled: Boolean,
    bookLoudnessLufs: Double?,
    drcEnabled: Boolean,
    eqPreset: String,
    eqBands: List<Float>,
    sleepLabel: String?,
    bookmarkCount: Int,
    hasChapters: Boolean,
    hasChaptersOrTracks: Boolean,
    onOpenPanel: (OfflineSheetPanel) -> Unit,
    onRefreshBookmarks: () -> Unit,
) {
    val theme = LocalVisualTheme.current
    Surface(
        color = theme.surface,
        shape = RoundedCornerShape(18.dp),
        border = BorderStroke(
            1.dp,
            if (theme.isLight) theme.border else theme.border.copy(alpha = 0.35f),
        ),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 8.dp, vertical = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            UtilityButton(
                modifier = Modifier.weight(1f),
                label = OfflineChapterTimeline.formatPlaybackRate(playbackRate),
                sublabel = "Speed",
                highlighted = playbackRate != 1.0f,
                onClick = { onOpenPanel(OfflineSheetPanel.SPEED) },
            )
            UtilityButton(
                modifier = Modifier.weight(1f),
                label = null,
                iconRes = R.drawable.ic_lucide_volume,
                sublabel = "Sound",
                highlighted = isSoundEffectActive(
                    volumeBoostDb = volumeBoostDb,
                    autoNormalizeEnabled = autoNormalizeEnabled,
                    bookLoudnessLufs = bookLoudnessLufs,
                    drcEnabled = drcEnabled,
                    eqPreset = eqPreset,
                    eqBands = eqBands,
                ),
                onClick = { onOpenPanel(OfflineSheetPanel.BOOST) },
            )
            UtilityButton(
                modifier = Modifier.weight(1f),
                label = sleepLabel,
                iconRes = if (sleepLabel == null) R.drawable.ic_lucide_moon else null,
                sublabel = "Sleep",
                highlighted = sleepLabel != null,
                highlightColor = theme.accentSecondary,
                onClick = { onOpenPanel(OfflineSheetPanel.SLEEP) },
            )
            UtilityButton(
                modifier = Modifier.weight(1f),
                label = if (bookmarkCount > 0) "$bookmarkCount" else null,
                iconRes = if (bookmarkCount == 0) R.drawable.ic_lucide_bookmark else null,
                sublabel = "Bookmarks",
                highlighted = false,
                onClick = {
                    onRefreshBookmarks()
                    onOpenPanel(OfflineSheetPanel.BOOKMARKS)
                },
            )
            UtilityButton(
                modifier = Modifier.weight(1f),
                label = null,
                iconRes = R.drawable.ic_lucide_list,
                sublabel = if (hasChapters) "Chapters" else "Tracks",
                highlighted = false,
                enabled = hasChaptersOrTracks,
                onClick = { onOpenPanel(OfflineSheetPanel.CHAPTERS) },
            )
        }
    }
}

@Composable
private fun UtilityButton(
    label: String?,
    sublabel: String,
    highlighted: Boolean,
    enabled: Boolean = true,
    iconRes: Int? = null,
    highlightColor: Color = LocalVisualTheme.current.accent,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    val theme = LocalVisualTheme.current
    val contentColor = when {
        !enabled -> theme.muted.copy(alpha = 0.45f)
        highlighted -> highlightColor
        else -> theme.text
    }
    val containerBg = if (highlighted && enabled) {
        highlightColor.copy(alpha = 0.14f)
    } else {
        Color.Transparent
    }
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(12.dp))
            .background(containerBg)
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 4.dp, vertical = 7.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            modifier = Modifier.height(22.dp),
            contentAlignment = Alignment.Center,
        ) {
            if (iconRes != null) {
                Icon(
                    painter = painterResource(iconRes),
                    contentDescription = sublabel,
                    tint = contentColor,
                    modifier = Modifier.size(19.dp),
                )
            } else {
                Text(
                    text = label.orEmpty(),
                    color = contentColor,
                    fontFamily = FontFamily.Monospace,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    softWrap = false,
                )
            }
        }
        Spacer(modifier = Modifier.height(3.dp))
        Text(
            text = sublabel,
            color = when {
                !enabled -> theme.muted.copy(alpha = 0.45f)
                highlighted -> theme.accent.copy(alpha = 0.9f)
                else -> theme.muted
            },
            style = MaterialTheme.typography.labelSmall,
            maxLines = 1,
            softWrap = false,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

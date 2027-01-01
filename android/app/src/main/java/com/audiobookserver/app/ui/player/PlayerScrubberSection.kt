package com.audiobookserver.app.ui

import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.audiobookserver.app.R
import com.audiobookserver.app.media.formatCompactDuration
import com.audiobookserver.app.media.formatOfflineClock
import kotlin.math.roundToInt

@Composable
internal fun PlayerScrubberSection(
    scrubber: OfflineScrubberState,
    displayedSec: Double,
    displayedRemaining: Double,
    scrubberLocked: Boolean,
    isPlaying: Boolean = false,
    skipBadgeLabel: String? = null,
    undoSeekPreviousOverallSec: Double?,
    bookmarkReturnOverallSec: Double?,
    onPreviewChange: (Float?) -> Unit,
    onCommitSeek: (Float) -> Unit,
    onToggleScrubberLock: () -> Unit,
    onUndoSeek: (Double) -> Unit,
    onDismissUndoSeek: () -> Unit,
    onReturnFromBookmark: () -> Unit,
    onStayAtBookmarkPosition: () -> Unit,
) {
    val theme = LocalVisualTheme.current

    // Undo Seek Pill
    if (undoSeekPreviousOverallSec != null) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(bottom = 6.dp),
            horizontalArrangement = Arrangement.Center,
        ) {
            Surface(
                shape = RoundedCornerShape(999.dp),
                color = theme.surface.copy(alpha = 0.95f),
                border = BorderStroke(1.dp, theme.accent.copy(alpha = 0.4f)),
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 5.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        text = "Jumped from ${formatOfflineClock(undoSeekPreviousOverallSec)}",
                        color = theme.text.copy(alpha = 0.85f),
                        style = MaterialTheme.typography.labelSmall,
                    )
                    Text(
                        text = "Undo",
                        color = theme.accent,
                        style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
                        modifier = Modifier
                            .clip(RoundedCornerShape(999.dp))
                            .background(theme.accent.copy(alpha = 0.18f))
                            .clickable { onUndoSeek(undoSeekPreviousOverallSec) }
                            .padding(horizontal = 8.dp, vertical = 2.dp),
                    )
                    Icon(
                        painter = painterResource(R.drawable.ic_lucide_x),
                        contentDescription = "Dismiss undo seek",
                        tint = theme.muted,
                        modifier = Modifier
                            .clickable(onClick = onDismissUndoSeek)
                            .padding(8.dp)
                            .size(16.dp),
                    )
                }
            }
        }
    }

    // Interactive Thumb-Only Scrubber + Lock Toggle
    val maxSec = scrubber.durationSec.coerceAtLeast(1.0).toFloat()
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        ThumbOnlyScrubber(
            value = displayedSec.toFloat().coerceIn(0f, maxSec),
            max = maxSec,
            locked = scrubberLocked,
            isPlaying = isPlaying,
            skipBadgeLabel = skipBadgeLabel,
            accentColor = theme.accent,
            onAccentColor = theme.onAccent,
            trackColor = theme.trackColor,
            thumbRingColor = theme.surface,
            onPreviewChange = onPreviewChange,
            onCommit = onCommitSeek,
            chapterTickFractions = scrubber.chapterTickFractions,
            modifier = Modifier.weight(1f),
        )
        val isSharp = theme.style.radius == "sharp"
        val lockCorner by animateDpAsState(
            targetValue = when {
                isSharp -> 4.dp
                scrubberLocked -> 8.dp
                else -> 13.dp
            },
            animationSpec = spring(
                dampingRatio = Spring.DampingRatioMediumBouncy,
                stiffness = Spring.StiffnessMediumLow,
            ),
            label = "scrubberLockCorner",
        )
        IconButton(
            onClick = onToggleScrubberLock,
            modifier = Modifier.size(32.dp),
        ) {
            Box(
                modifier = Modifier
                    .size(26.dp)
                    .clip(RoundedCornerShape(lockCorner))
                    .background(if (scrubberLocked) theme.accent.copy(alpha = 0.2f) else Color.Transparent),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    painter = painterResource(
                        if (scrubberLocked) R.drawable.ic_lucide_lock else R.drawable.ic_lucide_unlock,
                    ),
                    contentDescription = if (scrubberLocked) "Unlock scrubber" else "Lock scrubber",
                    tint = if (scrubberLocked) theme.accent else theme.muted.copy(alpha = 0.65f),
                    modifier = Modifier.size(15.dp),
                )
            }
        }
    }

    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = formatOfflineClock(displayedSec),
            color = theme.muted,
            style = MaterialTheme.typography.labelSmall,
            maxLines = 1,
        )
        if (scrubber.overallDurationSec > 0.0) {
            val displayedOverallSec = scrubber.toOverallSec(displayedSec)
            val bookPct = ((displayedOverallSec / scrubber.overallDurationSec) * 100)
                .roundToInt()
                .coerceIn(0, 100)
            val centerText = if (scrubber.mode == OfflineScrubberState.Mode.CHAPTER) {
                val overallRem = (scrubber.overallDurationSec - displayedOverallSec)
                    .coerceAtLeast(0.0)
                "${formatCompactDuration(overallRem)} left · $bookPct%"
            } else {
                "$bookPct% of book"
            }
            Text(
                text = centerText,
                color = theme.muted.copy(alpha = 0.85f),
                style = MaterialTheme.typography.labelSmall,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(horizontal = 8.dp),
            )
        }
        Text(
            text = "-${formatOfflineClock(displayedRemaining)}",
            color = theme.muted,
            style = MaterialTheme.typography.labelSmall,
            maxLines = 1,
        )
    }

    if (bookmarkReturnOverallSec != null) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(bottom = 8.dp)
                .clip(RoundedCornerShape(12.dp))
                .background(theme.accent.copy(alpha = 0.14f))
                .border(1.dp, theme.accent.copy(alpha = 0.35f), RoundedCornerShape(12.dp))
                .padding(horizontal = 10.dp, vertical = 6.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Surface(
                onClick = onReturnFromBookmark,
                shape = RoundedCornerShape(8.dp),
                color = theme.accent,
            ) {
                Text(
                    text = "Return to ${formatOfflineClock(bookmarkReturnOverallSec)}",
                    color = theme.onAccent,
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                )
            }
            Surface(
                onClick = onStayAtBookmarkPosition,
                shape = RoundedCornerShape(8.dp),
                color = theme.surface.copy(alpha = 0.85f),
                border = BorderStroke(
                    1.dp,
                    theme.accent.copy(alpha = 0.35f),
                ),
            ) {
                Text(
                    text = "Stay here",
                    color = theme.accent,
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.Medium,
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                )
            }
        }
    }
}

package com.audiobookserver.app.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.audiobookserver.app.R
import com.audiobookserver.app.data.BookDownloadStateDto
import com.audiobookserver.app.media.formatStorageMb
import java.io.File

@Composable
internal fun OfflineDownloadedBooksList(
    downloaded: List<BookDownloadStateDto>,
    failedOrIncomplete: List<BookDownloadStateDto> = emptyList(),
    serverId: String? = null,
    activeBookId: String?,
    isActivePlaying: Boolean,
    coverFileProvider: (String) -> File?,
    onPlayBook: (String) -> Unit,
    onReadBook: (BookDownloadStateDto) -> Unit = {},
    onTogglePlay: () -> Unit,
    onRequestDelete: (BookDownloadStateDto) -> Unit,
    topPadding: Dp = 16.dp,
    bottomPadding: Dp = 16.dp,
    modifier: Modifier = Modifier,
) {
    val theme = LocalVisualTheme.current
    val coverSizePx = with(LocalDensity.current) { 64.dp.roundToPx() }
    LazyColumn(
        modifier = modifier,
        contentPadding = PaddingValues(
            start = 16.dp,
            top = topPadding,
            end = 16.dp,
            bottom = bottomPadding,
        ),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        items(downloaded, key = { it.bookId }, contentType = { "book" }) { item ->
            val isCurrent = activeBookId == item.bookId
            val isPlaying = isCurrent && isActivePlaying
            OfflineBookRow(
                item = item,
                serverId = serverId,
                isCurrent = isCurrent,
                isPlaying = isPlaying,
                coverSizePx = coverSizePx,
                coverFileProvider = coverFileProvider,
                onPlayBook = onPlayBook,
                onReadBook = onReadBook,
                onTogglePlay = onTogglePlay,
                onRequestDelete = onRequestDelete,
            )
        }
        if (failedOrIncomplete.isNotEmpty()) {
            item(key = "failed-header", contentType = "header") {
                Text(
                    text = "Incomplete / Failed Downloads (${failedOrIncomplete.size})",
                    color = theme.muted,
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.padding(top = if (downloaded.isNotEmpty()) 8.dp else 0.dp),
                )
            }
            items(failedOrIncomplete, key = { "failed-${it.bookId}" }, contentType = { "failed" }) { item ->
                Surface(
                    color = theme.surface,
                    shape = RoundedCornerShape(16.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = item.title,
                                color = theme.text,
                                style = MaterialTheme.typography.titleSmall,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            val statusLabel = when (item.status) {
                                "error", "failed" -> "Download failed"
                                "queued" -> "Queued"
                                "paused" -> "Paused"
                                else -> "Incomplete"
                            }
                            val detailText = buildString {
                                append(statusLabel)
                                if (item.bytesDownloaded > 0L) {
                                    append(" • ")
                                    append(formatStorageMb(item.bytesDownloaded))
                                }
                            }
                            Text(
                                text = detailText,
                                color = theme.danger,
                                style = MaterialTheme.typography.labelSmall,
                            )
                        }
                        TextButton(
                            onClick = { onRequestDelete(item) },
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                        ) {
                            Text(
                                text = stringResource(R.string.action_delete),
                                color = theme.danger,
                                style = MaterialTheme.typography.labelMedium,
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun OfflineBookRow(
    item: BookDownloadStateDto,
    serverId: String? = null,
    isCurrent: Boolean,
    isPlaying: Boolean,
    coverSizePx: Int,
    coverFileProvider: (String) -> File?,
    onPlayBook: (String) -> Unit,
    onReadBook: (BookDownloadStateDto) -> Unit = {},
    onTogglePlay: () -> Unit,
    onRequestDelete: (BookDownloadStateDto) -> Unit,
) {
    val theme = LocalVisualTheme.current
    val isEbookOnly = !item.hasAudio && item.hasEbook
    val readLabel = if (item.ebookCount > 1) "Read (${item.ebookCount})" else "Read"
    val coverImage = rememberOfflineCoverImage(
        serverId = serverId,
        bookId = item.bookId,
        maxSizePx = coverSizePx,
        coverFileProvider = coverFileProvider,
    )

    Surface(
        color = theme.surface,
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier
            .fillMaxWidth()
            .clickable {
                if (isEbookOnly) {
                    onReadBook(item)
                } else if (isCurrent) {
                    onTogglePlay()
                } else {
                    onPlayBook(item.bookId)
                }
            },
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                modifier = Modifier
                    .size(64.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(theme.bg),
                contentAlignment = Alignment.Center,
            ) {
                if (coverImage != null) {
                    Image(
                        bitmap = coverImage,
                        contentDescription = item.title,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxSize(),
                    )
                } else {
                    Icon(
                        painter = painterResource(R.drawable.ic_headphones),
                        contentDescription = null,
                        tint = theme.muted,
                        modifier = Modifier.size(28.dp),
                    )
                }
            }

            Spacer(modifier = Modifier.width(12.dp))

            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = item.title,
                    color = theme.text,
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (!item.author.isNullOrBlank()) {
                    Text(
                        text = item.author,
                        color = theme.muted,
                        style = MaterialTheme.typography.bodySmall,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                Text(
                    text = formatStorageMb(item.totalBytes),
                    color = theme.muted,
                    style = MaterialTheme.typography.labelSmall,
                )
                val isFinished = item.progress?.isFinished == true ||
                    (!item.hasAudio && item.hasEbook && (item.readingProgressSummary?.fraction ?: 0.0) >= 0.999)
                val pct = computeOfflineBookProgress(item)
                if (pct > 0f) {
                    Spacer(modifier = Modifier.height(6.dp))
                    LinearProgressIndicator(
                        progress = { pct },
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(4.dp)
                            .clip(RoundedCornerShape(2.dp)),
                        color = if (isFinished) theme.accentSecondary else theme.accent,
                        trackColor = theme.surfaceElevated,
                        drawStopIndicator = {},
                    )
                }
            }

            Spacer(modifier = Modifier.width(8.dp))

            Column(horizontalAlignment = Alignment.End) {
                if (isEbookOnly) {
                    Surface(
                        color = theme.accent,
                        shape = RoundedCornerShape(999.dp),
                        modifier = Modifier.clickable { onReadBook(item) },
                    ) {
                        Text(
                            text = readLabel,
                            color = theme.onAccent,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                        )
                    }
                } else {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        if (item.hasEbook) {
                            Surface(
                                color = theme.surfaceElevated,
                                shape = RoundedCornerShape(999.dp),
                                modifier = Modifier.clickable { onReadBook(item) },
                            ) {
                                Text(
                                    text = readLabel,
                                    color = theme.accent,
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                                )
                            }
                        }
                        IconButton(
                            onClick = {
                                if (isCurrent) onTogglePlay() else onPlayBook(item.bookId)
                            },
                            modifier = Modifier
                                .size(40.dp)
                                .clip(CircleShape)
                                .background(theme.accent),
                        ) {
                            Icon(
                                painter = painterResource(if (isPlaying) R.drawable.ic_pause else R.drawable.ic_play),
                                contentDescription = if (isPlaying) "Pause" else "Play",
                                tint = theme.onAccent,
                                modifier = Modifier.size(20.dp),
                            )
                        }
                    }
                }
                TextButton(
                    onClick = { onRequestDelete(item) },
                    contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp),
                ) {
                    Text(stringResource(R.string.action_delete), color = theme.danger, style = MaterialTheme.typography.labelSmall)
                }
            }
        }
    }
}

internal fun computeOfflineBookProgress(item: BookDownloadStateDto): Float {
    val ebookFraction = if (item.hasEbook) {
        item.readingProgressSummary?.fraction?.takeIf { it.isFinite() }?.toFloat()?.coerceIn(0f, 1f)
    } else {
        null
    }
    if (!item.hasAudio && item.hasEbook) {
        return ebookFraction ?: 0f
    }
    val progress = item.progress ?: return ebookFraction ?: 0f
    if (progress.isFinished) return 1f
    val totalDurationSec = item.durationSec.takeIf { it > 0.0 }
        ?: item.tracks.sumOf { it.durationSec.coerceAtLeast(0.0) }
    if (totalDurationSec <= 0.0) return ebookFraction ?: 0f

    val trackId = progress.trackId
    val matchedTrackIndex = if (!trackId.isNullOrBlank() && item.tracks.isNotEmpty()) {
        item.tracks.indexOfFirst { it.id == trackId }
    } else {
        -1
    }
    val overallPositionSec = when {
        matchedTrackIndex >= 0 -> {
            val priorTracksSec = if (matchedTrackIndex > 0) {
                item.tracks.take(matchedTrackIndex).sumOf { it.durationSec.coerceAtLeast(0.0) }
            } else {
                0.0
            }
            priorTracksSec + progress.positionSec.coerceAtLeast(0.0)
        }

        progress.overallPositionSec != null && progress.overallPositionSec.isFinite() -> {
            progress.overallPositionSec.coerceAtLeast(0.0)
        }

        else -> progress.positionSec.coerceAtLeast(0.0)
    }
    val audioFraction = (overallPositionSec / totalDurationSec).toFloat().coerceIn(0f, 1f)
    return maxOf(audioFraction, ebookFraction ?: 0f)
}

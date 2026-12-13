package com.audiobookserver.app.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.audiobookserver.app.R
import com.audiobookserver.app.data.BookDetailDto
import com.audiobookserver.app.data.DownloadStore
import com.audiobookserver.app.data.NativePlayerStateSnapshot
import com.audiobookserver.app.media.LocalAudioInspector
import com.audiobookserver.app.media.LocalAudioMetadata
import java.util.Locale
import kotlin.math.roundToInt
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

internal fun formatBitrateLabel(bitrate: Int?): String? {
    if (bitrate == null || bitrate <= 0) return null
    val kbps = if (bitrate >= 1000) (bitrate / 1000.0).roundToInt() else bitrate
    return "$kbps kbps"
}

internal fun formatSampleRateLabel(sampleRate: Int?): String? {
    if (sampleRate == null || sampleRate <= 0) return null
    val khz = sampleRate / 1000.0
    val formatted = if (khz == khz.toInt().toDouble()) {
        khz.toInt().toString()
    } else {
        String.format(Locale.US, "%.1f", khz)
    }
    return "$formatted kHz"
}

internal fun formatChannelsLabel(channels: Int?, monoFallback: Boolean? = null): String? {
    if (channels != null && channels > 0) {
        return when (channels) {
            1 -> "Mono (1 ch)"
            2 -> "Stereo (2 ch)"
            else -> "$channels channels"
        }
    }
    return when (monoFallback) {
        true -> "Mono (1 ch)"
        false -> "Stereo (2 ch)"
        null -> null
    }
}

internal fun formatFileSizeLabel(bytes: Long?): String? {
    if (bytes == null || bytes <= 0L) return null
    val units = arrayOf("B", "KB", "MB", "GB")
    var value = bytes.toDouble()
    var unitIndex = 0
    while (value >= 1024.0 && unitIndex < units.lastIndex) {
        value /= 1024.0
        unitIndex++
    }
    val pattern = when {
        unitIndex == 0 -> "%.0f %s"
        value >= 100.0 -> "%.0f %s"
        else -> "%.1f %s"
    }
    return String.format(Locale.US, pattern, value, units[unitIndex])
}

internal fun formatDurationShortLabel(totalSec: Double): String {
    if (totalSec <= 0.0 || !totalSec.isFinite()) return "0m"
    val rounded = totalSec.toLong()
    val hours = rounded / 3600
    val mins = (rounded % 3600) / 60
    val secs = rounded % 60
    return when {
        hours > 0 && mins > 0 -> "${hours}h ${mins}m"
        hours > 0 -> "${hours}h"
        mins > 0 -> "${mins}m"
        else -> "${secs}s"
    }
}

internal fun formatClockLabel(seconds: Double): String {
    if (seconds < 0.0 || !seconds.isFinite()) return "0:00"
    val rounded = seconds.toLong()
    val hours = rounded / 3600
    val mins = (rounded % 3600) / 60
    val secs = rounded % 60
    return if (hours > 0) {
        String.format(Locale.US, "%d:%02d:%02d", hours, mins, secs)
    } else {
        String.format(Locale.US, "%d:%02d", mins, secs)
    }
}

@Composable
internal fun PlayerFileInfoDialog(
    title: String,
    bookDetail: BookDetailDto?,
    playerState: NativePlayerStateSnapshot,
    onDismiss: () -> Unit,
) {
    val theme = LocalVisualTheme.current
    val context = LocalContext.current

    val tracks = bookDetail?.tracks.orEmpty()
    val activeTrack = tracks.firstOrNull { it.id == playerState.trackId }
        ?: tracks.getOrNull(playerState.trackIndex)
        ?: tracks.firstOrNull()

    val activeVersion = bookDetail?.versions?.firstOrNull { it.id == bookDetail.activeVersionId }
        ?: bookDetail?.versions?.firstOrNull { it.isPrimary }

    var localMeta by remember(bookDetail?.id, activeTrack?.id) {
        mutableStateOf<LocalAudioMetadata?>(null)
    }

    LaunchedEffect(bookDetail?.id, activeTrack?.id) {
        val bookId = bookDetail?.id ?: return@LaunchedEffect
        val trackId = activeTrack?.id ?: return@LaunchedEffect
        val localPath = withContext(Dispatchers.IO) {
            (context.applicationContext as? com.audiobookserver.app.AudiobookApplication)
                ?.downloadStore
                ?.getLocalTrackFile(bookId, trackId)
                ?.absolutePath
        }
        if (localPath != null) {
            localMeta = LocalAudioInspector.inspect(localPath)
        }
    }

    val totalSizeBytes = activeVersion?.totalSizeBytes
        ?: tracks.sumOf { it.sizeBytes.coerceAtLeast(0L) }.takeIf { it > 0L }
        ?: localMeta?.sizeBytes
    val totalDurationSec = (bookDetail?.durationSec?.takeIf { it > 0.0 })
        ?: tracks.sumOf { it.durationSec.coerceAtLeast(0.0) }.takeIf { it > 0.0 }
        ?: localMeta?.durationSec
        ?: 0.0

    val codec = (activeTrack?.codec ?: activeVersion?.codec ?: localMeta?.codec)
        ?.trim()
        ?.uppercase()
        ?.ifBlank { null }
    val bitrate = formatBitrateLabel(activeTrack?.bitrate ?: activeVersion?.bitrate ?: localMeta?.bitrate)
    val sampleRate = formatSampleRateLabel(activeTrack?.sampleRate ?: localMeta?.sampleRate)
    val channels = formatChannelsLabel(
        channels = activeTrack?.channels ?: localMeta?.channels,
        monoFallback = activeVersion?.mono,
    )
    val mimeType = activeTrack?.mimeType?.ifBlank { null } ?: localMeta?.mimeType
    val containerFormat = activeVersion?.format?.uppercase()
        ?: activeTrack?.filename?.substringAfterLast('.', "")?.uppercase()?.ifBlank { null }

    val loudness = bookDetail?.loudness
    val hasLoudness = loudness != null &&
        (loudness.integratedLufs != null || loudness.truePeakDb != null || loudness.lra != null)

    Surface(
        color = theme.bg,
        modifier = Modifier.fillMaxSize(),
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding(),
        ) {
            // Header
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(theme.surface)
                    .padding(horizontal = 16.dp, vertical = 14.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "File Info",
                        color = theme.text,
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.Bold,
                    )
                    Text(
                        text = bookDetail?.title ?: title,
                        color = theme.muted,
                        style = MaterialTheme.typography.bodySmall,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                IconButton(onClick = onDismiss) {
                    Icon(
                        painter = painterResource(R.drawable.ic_lucide_x),
                        contentDescription = "Close file info",
                        tint = theme.textSecondary,
                        modifier = Modifier.size(22.dp),
                    )
                }
            }

            HorizontalDivider(color = theme.border)

            Column(
                modifier = Modifier
                    .weight(1f)
                    .verticalScroll(rememberScrollState())
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                // Source & Summary
                FileInfoSectionCard(title = "SOURCE & SUMMARY") {
                    FileInfoRow(
                        label = "Playback source",
                        value = if (playerState.isPlayingLocal) "Downloaded (Local file)" else "Streaming",
                    )
                    activeVersion?.label?.takeIf { it.isNotBlank() }?.let {
                        FileInfoRow(label = "Version", value = it)
                    }
                    FileInfoRow(label = "Format", value = containerFormat)
                    FileInfoRow(label = "Total size", value = formatFileSizeLabel(totalSizeBytes))
                    FileInfoRow(label = "Total duration", value = formatDurationShortLabel(totalDurationSec))
                    FileInfoRow(label = "Tracks", value = tracks.size.toString())
                    FileInfoRow(label = "Chapters", value = (bookDetail?.chapters?.size ?: 0).toString())
                }

                // Current Track
                if (activeTrack != null) {
                    val trackHeader = if (tracks.size > 1) {
                        "CURRENT TRACK (${activeTrack.trackIndex + 1} OF ${tracks.size})"
                    } else {
                        "AUDIO STREAM"
                    }
                    FileInfoSectionCard(title = trackHeader) {
                        FileInfoRow(label = "Filename", value = activeTrack.filename, mono = true)
                        FileInfoRow(label = "Codec", value = codec)
                        FileInfoRow(label = "Bitrate", value = bitrate)
                        FileInfoRow(label = "Sample rate", value = sampleRate)
                        FileInfoRow(label = "Channels", value = channels)
                        FileInfoRow(label = "MIME type", value = mimeType, mono = true)
                        FileInfoRow(
                            label = "Track size",
                            value = formatFileSizeLabel(activeTrack.sizeBytes.takeIf { it > 0L } ?: localMeta?.sizeBytes),
                        )
                        FileInfoRow(
                            label = "Track duration",
                            value = formatClockLabel(activeTrack.durationSec.takeIf { it > 0.0 } ?: localMeta?.durationSec ?: 0.0),
                        )
                    }
                }

                // Loudness Analysis
                if (hasLoudness && loudness != null) {
                    FileInfoSectionCard(title = "LOUDNESS ANALYSIS") {
                        loudness.integratedLufs?.let {
                            FileInfoRow(
                                label = "Integrated loudness",
                                value = String.format(Locale.US, "%.1f LUFS", it),
                            )
                        }
                        loudness.truePeakDb?.let {
                            FileInfoRow(
                                label = "True peak",
                                value = String.format(Locale.US, "%.1f dBTP", it),
                            )
                        }
                        loudness.lra?.let {
                            FileInfoRow(
                                label = "Loudness range",
                                value = String.format(Locale.US, "%.1f LU", it),
                            )
                        }
                    }
                }

                // All Tracks (multi-file books)
                if (tracks.size > 1) {
                    FileInfoSectionCard(title = "ALL TRACKS (${tracks.size})") {
                        tracks.forEachIndexed { idx, track ->
                            val isActive = activeTrack?.id == track.id
                            if (idx > 0) {
                                HorizontalDivider(color = theme.border.copy(alpha = 0.5f))
                            }
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = "${track.trackIndex + 1}. ${track.filename}",
                                        color = if (isActive) theme.accent else theme.text,
                                        fontSize = 12.sp,
                                        fontFamily = FontFamily.Monospace,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                    val metaParts = buildList {
                                        add(formatClockLabel(track.durationSec))
                                        formatFileSizeLabel(track.sizeBytes)?.let { add(it) }
                                        formatBitrateLabel(track.bitrate)?.let { add(it) }
                                    }
                                    Text(
                                        text = metaParts.joinToString(" · "),
                                        color = theme.muted,
                                        fontSize = 11.sp,
                                    )
                                }
                                if (isActive) {
                                    Surface(
                                        color = theme.accent.copy(alpha = 0.16f),
                                        shape = RoundedCornerShape(999.dp),
                                    ) {
                                        Text(
                                            text = "Playing",
                                            color = theme.accent,
                                            fontSize = 10.sp,
                                            fontWeight = FontWeight.SemiBold,
                                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                Spacer(modifier = Modifier.height(8.dp))
            }
        }
    }
}

@Composable
private fun FileInfoSectionCard(
    title: String,
    content: @Composable () -> Unit,
) {
    val theme = LocalVisualTheme.current
    Surface(
        color = theme.surface,
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(1.dp, theme.border),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp)) {
            Text(
                text = title,
                color = theme.muted,
                fontSize = 11.sp,
                fontWeight = FontWeight.SemiBold,
                letterSpacing = 0.8.sp,
                modifier = Modifier.padding(bottom = 6.dp),
            )
            content()
        }
    }
}

@Composable
private fun FileInfoRow(
    label: String,
    value: String?,
    mono: Boolean = false,
) {
    if (value.isNullOrBlank()) return
    val theme = LocalVisualTheme.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 7.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.Top,
    ) {
        Text(
            text = label,
            color = theme.muted,
            fontSize = 13.sp,
            modifier = Modifier.padding(end = 12.dp),
        )
        Text(
            text = value,
            color = theme.text,
            fontSize = if (mono) 12.sp else 13.sp,
            fontFamily = if (mono) FontFamily.Monospace else FontFamily.Default,
            fontWeight = if (mono) FontWeight.Normal else FontWeight.Medium,
            textAlign = TextAlign.End,
            modifier = Modifier.weight(1f, fill = false),
        )
    }
}

package com.audiobookserver.app.ui

import com.audiobookserver.app.media.formatOfflineClock

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.LruCache
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.audiobookserver.app.R
import com.audiobookserver.app.data.BookDetailDto
import com.audiobookserver.app.data.BookDownloadStateDto
import com.audiobookserver.app.data.BookmarkDto
import com.audiobookserver.app.data.DownloadsSnapshotDto
import com.audiobookserver.app.data.NativePlayerStateSnapshot
import com.audiobookserver.app.data.PlaybackPositionHistoryEntryDto
import com.audiobookserver.app.data.PlayerPreferencesDto
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.roundToInt

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun OfflineLibraryScreen(
    snapshot: DownloadsSnapshotDto,
    playerState: NativePlayerStateSnapshot,
    preferences: PlayerPreferencesDto = PlayerPreferencesDto(),
    coverFileProvider: (String) -> File?,
    bookDetailProvider: (String) -> BookDetailDto? = { null },
    isPlayerExpanded: Boolean = false,
    onPlayerExpandedChange: (Boolean) -> Unit = {},
    onPlayBook: (String) -> Unit,
    onTogglePlay: () -> Unit,
    onSkip: (Double) -> Unit,
    onSeekOverall: (Double) -> Unit = {},
    onPrevChapter: () -> Unit = {},
    onNextChapter: () -> Unit = {},
    onPrevTrack: () -> Unit = {},
    onNextTrack: () -> Unit = {},
    onSelectChapter: (String) -> Unit = {},
    onSelectTrack: (Int) -> Unit = {},
    onSetPlaybackRate: (Double) -> Unit = {},
    onSetVolumeBoostDb: (Int) -> Unit = {},
    onSetAudioLeveling: (Boolean) -> Unit = { _ -> },
    onSetDrcEnabled: (Boolean) -> Unit = { _ -> },
    onSetAudioEq: (String, String) -> Unit = { _, _ -> },
    onSetSleepMinutes: (Int) -> Unit = {},
    onSetSleepSeconds: (Int) -> Unit = {},
    onSetSleepEndOfChapter: () -> Unit = {},
    onUpdatePreferences: (PlayerPreferencesDto) -> Unit = {},
    onPlayTonePreview: (event: String, preset: String, loudnessPercent: Int) -> Unit = { _, _, _ -> },
    onJumpToBookmark: (BookDetailDto?, BookmarkDto) -> Unit = { _, _ -> },
    onReturnFromBookmark: () -> Unit = {},
    onStayAtBookmarkPosition: () -> Unit = {},
    playbackHistory: List<PlaybackPositionHistoryEntryDto> = emptyList(),
    onRefreshPlaybackHistory: () -> Unit = {},
    onJumpToHistoryEntry: (PlaybackPositionHistoryEntryDto) -> Unit = {},
    onClearPlaybackHistory: () -> Unit = {},
    onClosePlayer: () -> Unit = {},
    onDeleteDownload: (String) -> Unit,
    onRetryConnection: () -> Unit,
    onChangeServer: () -> Unit,
    isReconnecting: Boolean = false,
    reconnectError: String? = null,
) {
    val downloaded = remember(snapshot.items) {
        snapshot.items.filter { it.status == "downloaded" }
    }
    var pendingDeleteBook by remember { mutableStateOf<BookDownloadStateDto?>(null) }
    val activeItem = remember(downloaded, playerState.bookId) {
        downloaded.firstOrNull { it.bookId == playerState.bookId }
    }

    val theme = LocalVisualTheme.current
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(theme.bg)
            .statusBarsPadding()
    ) {
        // Header
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(theme.surface)
                .padding(horizontal = 16.dp, vertical = 14.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "Offline Downloads",
                        color = theme.text,
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.Bold,
                    )
                    val syncText = if (snapshot.pendingSyncCount > 0) {
                        "${snapshot.pendingSyncCount} pending sync • ${formatBytes(snapshot.totalBytes)} used"
                    } else {
                        "${downloaded.size} books • ${formatBytes(snapshot.totalBytes)} used"
                    }
                    Text(
                        text = syncText,
                        color = theme.muted,
                        style = MaterialTheme.typography.bodySmall,
                    )
                    if (!reconnectError.isNullOrBlank()) {
                        Spacer(modifier = Modifier.height(4.dp))
                        Text(
                            text = reconnectError,
                            color = theme.accent,
                            style = MaterialTheme.typography.labelSmall,
                        )
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(
                        onClick = onChangeServer,
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                    ) {
                        Text("Server", color = theme.textSecondary)
                    }
                    Button(
                        onClick = onRetryConnection,
                        enabled = !isReconnecting,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = theme.accent,
                            contentColor = theme.onAccent,
                        ),
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                    ) {
                        Text(
                            text = if (isReconnecting) "Checking..." else "Reconnect",
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                }
            }
        }

        // Book list
        if (downloaded.isEmpty()) {
            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .padding(24.dp),
                contentAlignment = Alignment.Center,
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Icon(
                        painter = painterResource(R.drawable.ic_headphones),
                        contentDescription = null,
                        tint = theme.muted,
                        modifier = Modifier.size(48.dp),
                    )
                    Spacer(modifier = Modifier.height(12.dp))
                    Text(
                        text = "No offline books on this device",
                        color = theme.text,
                        style = MaterialTheme.typography.titleMedium,
                    )
                    Spacer(modifier = Modifier.height(4.dp))
                    Text(
                        text = "Download books when connected to listen without internet.",
                        color = theme.muted,
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
            }
        } else {
            OfflineDownloadedBooksList(
                downloaded = downloaded,
                activeBookId = playerState.bookId,
                isActivePlaying = playerState.isPlaying,
                coverFileProvider = coverFileProvider,
                onPlayBook = onPlayBook,
                onTogglePlay = onTogglePlay,
                onRequestDelete = { pendingDeleteBook = it },
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth(),
            )
        }

        // Bottom mini-player when a book is active
        val activeBookId = playerState.bookId
        if (activeBookId != null) {
            val activeBookDetail = remember(activeBookId) { bookDetailProvider(activeBookId) }
            val miniCoverSizePx = with(LocalDensity.current) { 44.dp.roundToPx() }
            val activeCoverImage = rememberOfflineCoverImage(
                bookId = activeBookId,
                maxSizePx = miniCoverSizePx,
                coverFileProvider = coverFileProvider,
            )
            val miniScrubber = remember(activeBookDetail, playerState) {
                OfflineChapterTimeline.computeScrubberState(
                    book = activeBookDetail,
                    playerState = playerState,
                    useChapterTrack = playerState.useChapterTrack,
                )
            }
            val sleepLabel = OfflineChapterTimeline.formatSleepCountdown(
                playerState.sleepRemainingSec,
                playerState.sleepTimerKind,
            )

            Surface(
                color = theme.surface,
                tonalElevation = 6.dp,
                modifier = Modifier
                    .fillMaxWidth()
                    .navigationBarsPadding()
                    .clickable { onPlayerExpandedChange(true) },
            ) {
                Column(modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp)) {
                    LinearProgressIndicator(
                        progress = { miniScrubber.progressFraction },
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(3.dp)
                            .clip(RoundedCornerShape(2.dp)),
                        color = theme.accent,
                        trackColor = theme.surfaceElevated,
                    )
                    Spacer(modifier = Modifier.height(8.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Box(
                            modifier = Modifier
                                .size(44.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .background(theme.bg),
                            contentAlignment = Alignment.Center,
                        ) {
                            if (activeCoverImage != null) {
                                Image(
                                    bitmap = activeCoverImage,
                                    contentDescription = activeItem?.title ?: "Cover",
                                    contentScale = ContentScale.Crop,
                                    modifier = Modifier.fillMaxSize(),
                                )
                            } else {
                                Icon(
                                    painter = painterResource(R.drawable.ic_headphones),
                                    contentDescription = null,
                                    tint = theme.muted,
                                    modifier = Modifier.size(22.dp),
                                )
                            }
                        }
                        Spacer(modifier = Modifier.width(10.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = activeItem?.title ?: activeBookDetail?.title ?: "Playing Offline",
                                color = theme.text,
                                style = MaterialTheme.typography.bodyMedium,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            val subtitle = buildString {
                                val heading = miniScrubber.chapterHeading
                                if (!heading.isNullOrBlank()) {
                                    append(heading)
                                    append(" • ")
                                }
                                append(formatOfflineClock(miniScrubber.currentSec))
                                append(" / ")
                                append(formatOfflineClock(miniScrubber.durationSec))
                                if (sleepLabel != null) {
                                    append(" • ☾ ")
                                    append(sleepLabel)
                                }
                            }
                            Text(
                                text = subtitle,
                                color = theme.muted,
                                style = MaterialTheme.typography.labelSmall,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        Box(
                            modifier = Modifier
                                .size(38.dp)
                                .clip(CircleShape)
                                .combinedClickable(
                                    onClick = { onSkip(-playerState.rewindSec.toDouble()) },
                                    onLongClick = { onSkip(-300.0) },
                                ),
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(
                                painter = painterResource(R.drawable.ic_rewind),
                                contentDescription = "Rewind",
                                tint = theme.text,
                                modifier = Modifier.size(22.dp),
                            )
                        }
                        Spacer(modifier = Modifier.width(4.dp))
                        Box(
                            modifier = Modifier
                                .size(40.dp)
                                .clip(CircleShape)
                                .background(theme.accent)
                                .clickable(onClick = onTogglePlay),
                            contentAlignment = Alignment.Center,
                        ) {
                            if (playerState.isBuffering) {
                                CircularProgressIndicator(
                                    color = theme.onAccent,
                                    strokeWidth = 2.5.dp,
                                    modifier = Modifier.size(18.dp),
                                )
                            } else {
                                Icon(
                                    painter = painterResource(if (playerState.isPlaying) R.drawable.ic_pause else R.drawable.ic_play),
                                    contentDescription = if (playerState.isPlaying) "Pause" else "Play",
                                    tint = theme.onAccent,
                                    modifier = Modifier.size(20.dp),
                                )
                            }
                        }
                        Spacer(modifier = Modifier.width(4.dp))
                        Box(
                            modifier = Modifier
                                .size(38.dp)
                                .clip(CircleShape)
                                .combinedClickable(
                                    onClick = { onSkip(playerState.forwardSec.toDouble()) },
                                    onLongClick = { onSkip(300.0) },
                                ),
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(
                                painter = painterResource(R.drawable.ic_forward),
                                contentDescription = "Forward",
                                tint = theme.text,
                                modifier = Modifier.size(22.dp),
                            )
                        }
                        IconButton(
                            onClick = onClosePlayer,
                            modifier = Modifier.size(32.dp),
                        ) {
                            Text(
                                text = "✕",
                                color = theme.muted,
                                style = MaterialTheme.typography.labelLarge,
                            )
                        }
                    }
                }
            }
        }
    }

    val expandedBookId = playerState.bookId
    if (isPlayerExpanded && expandedBookId != null) {
        val activeBookDetail = remember(expandedBookId) { bookDetailProvider(expandedBookId) }
        val expandedCoverSizePx = with(LocalDensity.current) { 320.dp.roundToPx() }
        val activeCoverBitmap = rememberOfflineCoverBitmap(
            bookId = expandedBookId,
            maxSizePx = expandedCoverSizePx,
            coverFileProvider = coverFileProvider,
        )
        OfflineNowPlayingSheet(
            title = activeItem?.title ?: activeBookDetail?.title ?: "Playing Offline",
            author = activeItem?.author ?: activeBookDetail?.author,
            coverBitmap = activeCoverBitmap,
            bookDetail = activeBookDetail,
            playerState = playerState,
            preferences = preferences,
            bookmarks = activeBookDetail?.bookmarks.orEmpty(),
            playbackHistory = playbackHistory,
            onCollapse = { onPlayerExpandedChange(false) },
            onClosePlayer = onClosePlayer,
            onTogglePlay = onTogglePlay,
            onSkip = onSkip,
            onSeekOverall = onSeekOverall,
            onPrevChapter = onPrevChapter,
            onNextChapter = onNextChapter,
            onPrevTrack = onPrevTrack,
            onNextTrack = onNextTrack,
            onSelectChapter = onSelectChapter,
            onSelectTrack = onSelectTrack,
            onSetPlaybackRate = onSetPlaybackRate,
            onSetVolumeBoostDb = onSetVolumeBoostDb,
            onSetAudioLeveling = onSetAudioLeveling,
            onSetDrcEnabled = onSetDrcEnabled,
            onSetAudioEq = onSetAudioEq,
            onSetSleepMinutes = onSetSleepMinutes,
            onSetSleepSeconds = onSetSleepSeconds,
            onSetSleepEndOfChapter = onSetSleepEndOfChapter,
            onUpdatePreferences = onUpdatePreferences,
            onPlayTonePreview = onPlayTonePreview,
            onJumpToBookmark = { bm -> onJumpToBookmark(activeBookDetail, bm) },
            onReturnFromBookmark = onReturnFromBookmark,
            onStayAtBookmarkPosition = onStayAtBookmarkPosition,
            onRefreshPlaybackHistory = onRefreshPlaybackHistory,
            onJumpToHistoryEntry = onJumpToHistoryEntry,
            onClearPlaybackHistory = onClearPlaybackHistory,
        )
    }

    val toDelete = pendingDeleteBook
    if (toDelete != null) {
        AlertDialog(
            onDismissRequest = { pendingDeleteBook = null },
            containerColor = theme.surface,
            titleContentColor = theme.text,
            textContentColor = theme.textSecondary,
            title = { Text("Delete Download?") },
            text = {
                Text("Remove \"${toDelete.title}\" from this device? When online, it will revert to streaming mode.")
            },
            confirmButton = {
                Button(
                    onClick = {
                        onDeleteDownload(toDelete.bookId)
                        pendingDeleteBook = null
                    },
                    colors = ButtonDefaults.buttonColors(
                        containerColor = theme.danger,
                        contentColor = if (theme.isLight) Color.White else theme.bg,
                    ),
                ) {
                    Text("Delete")
                }
            },
            dismissButton = {
                TextButton(onClick = { pendingDeleteBook = null }) {
                    Text("Cancel", color = theme.textSecondary)
                }
            },
        )
    }
}

@Composable
private fun OfflineDownloadedBooksList(
    downloaded: List<BookDownloadStateDto>,
    activeBookId: String?,
    isActivePlaying: Boolean,
    coverFileProvider: (String) -> File?,
    onPlayBook: (String) -> Unit,
    onTogglePlay: () -> Unit,
    onRequestDelete: (BookDownloadStateDto) -> Unit,
    modifier: Modifier = Modifier,
) {
    val coverSizePx = with(LocalDensity.current) { 64.dp.roundToPx() }
    LazyColumn(
        modifier = modifier,
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        items(downloaded, key = { it.bookId }, contentType = { "book" }) { item ->
            val isCurrent = activeBookId == item.bookId
            val isPlaying = isCurrent && isActivePlaying
            OfflineBookRow(
                item = item,
                isCurrent = isCurrent,
                isPlaying = isPlaying,
                coverSizePx = coverSizePx,
                coverFileProvider = coverFileProvider,
                onPlayBook = onPlayBook,
                onTogglePlay = onTogglePlay,
                onRequestDelete = onRequestDelete,
            )
        }
    }
}

@Composable
private fun OfflineBookRow(
    item: BookDownloadStateDto,
    isCurrent: Boolean,
    isPlaying: Boolean,
    coverSizePx: Int,
    coverFileProvider: (String) -> File?,
    onPlayBook: (String) -> Unit,
    onTogglePlay: () -> Unit,
    onRequestDelete: (BookDownloadStateDto) -> Unit,
) {
    val theme = LocalVisualTheme.current
    val coverImage = rememberOfflineCoverImage(
        bookId = item.bookId,
        maxSizePx = coverSizePx,
        coverFileProvider = coverFileProvider,
    )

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
                    text = formatBytes(item.totalBytes),
                    color = theme.muted,
                    style = MaterialTheme.typography.labelSmall,
                )
                val pct = when {
                    item.progress?.isFinished == true -> 1f
                    item.durationSec > 0.0 && item.progress != null ->
                        (item.progress.positionSec / item.durationSec).toFloat().coerceIn(0f, 1f)
                    else -> 0f
                }
                if (pct > 0f) {
                    Spacer(modifier = Modifier.height(6.dp))
                    LinearProgressIndicator(
                        progress = { pct },
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(4.dp)
                            .clip(RoundedCornerShape(2.dp)),
                        color = theme.accent,
                        trackColor = theme.surfaceElevated,
                    )
                }
            }

            Spacer(modifier = Modifier.width(8.dp))

            Column(horizontalAlignment = Alignment.End) {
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
                TextButton(
                    onClick = { onRequestDelete(item) },
                    contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp),
                ) {
                    Text("Delete", color = theme.danger, style = MaterialTheme.typography.labelSmall)
                }
            }
        }
    }
}

private object OfflineCoverCache {
    private const val MAX_CACHE_BYTES = 16 * 1024 * 1024

    private val bitmapCache = object : LruCache<String, Bitmap>(MAX_CACHE_BYTES) {
        override fun sizeOf(key: String, value: Bitmap): Int =
            value.allocationByteCount.coerceAtLeast(1)
    }

    private val pathCache = ConcurrentHashMap<String, String>()

    private fun cacheKey(path: String, maxSizePx: Int): String = "$path@$maxSizePx"

    fun getCached(bookId: String, maxSizePx: Int): Bitmap? {
        val path = pathCache[bookId] ?: return null
        return bitmapCache.get(cacheKey(path, maxSizePx))
    }

    fun load(
        bookId: String,
        maxSizePx: Int,
        coverFileProvider: (String) -> File?,
    ): Bitmap? {
        val file = coverFileProvider(bookId) ?: return null
        val path = file.absolutePath
        pathCache[bookId] = path
        val key = cacheKey(path, maxSizePx)
        bitmapCache.get(key)?.let { return it }
        val decoded = decodeSampledBitmap(path, maxSizePx) ?: return null
        bitmapCache.put(key, decoded)
        return decoded
    }

    private fun decodeSampledBitmap(path: String, maxSizePx: Int): Bitmap? {
        val targetPx = maxSizePx.coerceAtLeast(1)
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        runCatching { BitmapFactory.decodeFile(path, bounds) }.getOrNull()
        val srcWidth = bounds.outWidth
        val srcHeight = bounds.outHeight
        if (srcWidth <= 0 || srcHeight <= 0) {
            return runCatching { BitmapFactory.decodeFile(path) }.getOrNull()
        }
        var sampleSize = 1
        while (srcWidth / (sampleSize * 2) >= targetPx && srcHeight / (sampleSize * 2) >= targetPx) {
            sampleSize *= 2
        }
        val decodeOpts = BitmapFactory.Options().apply {
            inSampleSize = sampleSize
            inPreferredConfig = Bitmap.Config.RGB_565
        }
        return runCatching { BitmapFactory.decodeFile(path, decodeOpts) }.getOrNull()
    }
}

@Composable
private fun rememberOfflineCoverBitmap(
    bookId: String,
    maxSizePx: Int,
    coverFileProvider: (String) -> File?,
): Bitmap? {
    val cached = remember(bookId, maxSizePx) {
        OfflineCoverCache.getCached(bookId, maxSizePx)
    }
    val bitmap by produceState(initialValue = cached, key1 = bookId, key2 = maxSizePx) {
        if (value == null) {
            value = withContext(Dispatchers.IO) {
                OfflineCoverCache.load(bookId, maxSizePx, coverFileProvider)
            }
        }
    }
    return bitmap
}

@Composable
private fun rememberOfflineCoverImage(
    bookId: String,
    maxSizePx: Int,
    coverFileProvider: (String) -> File?,
): ImageBitmap? {
    val bitmap = rememberOfflineCoverBitmap(
        bookId = bookId,
        maxSizePx = maxSizePx,
        coverFileProvider = coverFileProvider,
    )
    return remember(bitmap) { bitmap?.asImageBitmap() }
}

private fun formatBytes(bytes: Long): String {
    if (bytes <= 0L) return "0 MB"
    val mb = bytes / (1024.0 * 1024.0)
    return if (mb >= 1024.0) {
        String.format("%.1f GB", mb / 1024.0)
    } else {
        "${mb.roundToInt()} MB"
    }
}

private fun formatClock(seconds: Double): String {
    val total = seconds.toLong().coerceAtLeast(0L)
    val h = total / 3600
    val m = (total % 3600) / 60
    val s = total % 60
    return if (h > 0) String.format("%d:%02d:%02d", h, m, s) else String.format("%d:%02d", m, s)
}

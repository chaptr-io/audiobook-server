package com.audiobookserver.app.ui

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.LruCache
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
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
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.audiobookserver.app.R
import com.audiobookserver.app.data.BookDetailDto
import com.audiobookserver.app.data.BookDownloadStateDto
import com.audiobookserver.app.data.BookmarkDto
import com.audiobookserver.app.data.DownloadsSnapshotDto
import com.audiobookserver.app.data.NativePlayerStateSnapshot
import com.audiobookserver.app.data.PlaybackPositionHistoryEntryDto
import com.audiobookserver.app.data.PlayerPreferencesDto
import com.audiobookserver.app.ui.player.BindPlayerSheetMotion
import com.audiobookserver.app.ui.player.PlayerSheetMotionState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.roundToInt

@Composable
fun OfflineLibraryScreen(
    snapshot: DownloadsSnapshotDto,
    playerStateProvider: () -> NativePlayerStateSnapshot,
    preferences: PlayerPreferencesDto = PlayerPreferencesDto(),
    coverFileProvider: (String) -> File?,
    bookDetailProvider: (String) -> BookDetailDto? = { null },
    isPlayerExpanded: Boolean = false,
    onPlayerExpandedChange: (Boolean) -> Unit = {},
    onPlayBook: (String) -> Unit,
    playerControls: PlayerControlsCallbacks,
    onJumpToBookmark: (BookDetailDto?, BookmarkDto) -> Unit = { _, _ -> },
    bookmarks: List<BookmarkDto>? = null,
    playbackHistory: List<PlaybackPositionHistoryEntryDto> = emptyList(),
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
    val activeBookId by remember(playerStateProvider) {
        derivedStateOf { playerStateProvider().bookId }
    }
    val isActivePlaying by remember(playerStateProvider) {
        derivedStateOf { playerStateProvider().isPlaying }
    }
    val activeItem = remember(downloaded, activeBookId) {
        downloaded.firstOrNull { it.bookId == activeBookId }
    }
    val offlineActiveBookId = activeItem?.bookId

    val theme = LocalVisualTheme.current
    val density = LocalDensity.current
    var headerHeightPx by remember { mutableIntStateOf(0) }
    var miniPlayerHeightPx by remember { mutableIntStateOf(0) }
    val headerHeightDp = with(density) { headerHeightPx.toDp() }
    val miniPlayerHeightDp = if (offlineActiveBookId != null) {
        with(density) { miniPlayerHeightPx.toDp() }
    } else {
        0.dp
    }

    val offlineSheetMotion = remember { PlayerSheetMotionState(initialExpanded = isPlayerExpanded) }
    val offlineMotionScope = rememberCoroutineScope()
    BindPlayerSheetMotion(motionState = offlineSheetMotion)
    LaunchedEffect(isPlayerExpanded) {
        if (!offlineSheetMotion.isDragging && offlineSheetMotion.targetExpanded != isPlayerExpanded) {
            offlineSheetMotion.requestAnimateTo(isPlayerExpanded)
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(theme.bg)
    ) {
        // Book list scrolls underneath the translucent top bar and mini player
        if (downloaded.isEmpty()) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(
                        start = 24.dp,
                        top = headerHeightDp + 24.dp,
                        end = 24.dp,
                        bottom = miniPlayerHeightDp + 24.dp,
                    )
                    .then(if (offlineActiveBookId == null) Modifier.navigationBarsPadding() else Modifier),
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
                activeBookId = activeBookId,
                isActivePlaying = isActivePlaying,
                coverFileProvider = coverFileProvider,
                onPlayBook = onPlayBook,
                onTogglePlay = playerControls.onTogglePlay,
                onRequestDelete = { pendingDeleteBook = it },
                topPadding = headerHeightDp + 16.dp,
                bottomPadding = miniPlayerHeightDp + 16.dp,
                modifier = Modifier
                    .fillMaxSize()
                    .then(if (offlineActiveBookId == null) Modifier.navigationBarsPadding() else Modifier),
            )
        }

        // Translucent floating header
        Column(
            modifier = Modifier
                .align(Alignment.TopCenter)
                .fillMaxWidth()
                .onSizeChanged { headerHeightPx = it.height }
                .background(theme.surface.copy(alpha = 0.82f))
                .statusBarsPadding()
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 14.dp),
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
            HorizontalDivider(color = theme.border.copy(alpha = NATIVE_CHROME_GLASS_ALPHA), thickness = 1.dp)
        }

        // Bottom mini-player when an offline-downloaded book is active (reuses online NativeMiniPlayer for exact parity)
        val currentBookId = offlineActiveBookId
        val activeBookDetail by androidx.compose.runtime.produceState<BookDetailDto?>(
            initialValue = null,
            key1 = currentBookId,
        ) {
            value = if (currentBookId != null) {
                withContext(Dispatchers.IO) { bookDetailProvider(currentBookId) }
            } else {
                null
            }
        }
        if (currentBookId != null) {
            val miniCoverSizePx = with(LocalDensity.current) { 40.dp.roundToPx() }
            val activeCoverBitmap = rememberOfflineCoverBitmap(
                bookId = currentBookId,
                maxSizePx = miniCoverSizePx,
                coverFileProvider = coverFileProvider,
            )
            Box(
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .onSizeChanged { miniPlayerHeightPx = it.height }
            ) {
                OfflineMiniPlayerHost(
                    bookDetail = activeBookDetail,
                    fallbackTitle = activeItem.title,
                    playerStateProvider = playerStateProvider,
                    coverBitmap = activeCoverBitmap,
                    motionState = offlineSheetMotion,
                    onDragStart = { offlineSheetMotion.beginDrag() },
                    onDragDelta = { deltaY -> offlineSheetMotion.dragBy(deltaY, offlineMotionScope) },
                    onDragEnd = { velocityY ->
                        offlineSheetMotion.endDrag(
                            velocityPxPerSec = velocityY,
                            startedExpanded = false,
                            onTargetDecided = { expanded -> onPlayerExpandedChange(expanded) },
                        )
                    },
                    onExpand = {
                        onPlayerExpandedChange(true)
                        offlineSheetMotion.requestAnimateTo(true)
                    },
                    onTogglePlay = playerControls.onTogglePlay,
                    onSkip = playerControls.onSkip,
                    onClose = {
                        offlineSheetMotion.requestSnapTo(false)
                        onClosePlayer()
                    },
                )
            }
        }
    }

    val expandedBookId = offlineActiveBookId
    if (offlineSheetMotion.isOverlayVisible && expandedBookId != null) {
        val activeBookDetail by androidx.compose.runtime.produceState<BookDetailDto?>(
            initialValue = null,
            key1 = expandedBookId,
        ) {
            value = withContext(Dispatchers.IO) { bookDetailProvider(expandedBookId) }
        }
        val expandedCoverSizePx = with(LocalDensity.current) { 320.dp.roundToPx() }
        val activeCoverBitmap = rememberOfflineCoverBitmap(
            bookId = expandedBookId,
            maxSizePx = expandedCoverSizePx,
            coverFileProvider = coverFileProvider,
        )
        OfflineExpandedPlayerHost(
            title = activeItem.title,
            author = activeItem.author ?: activeBookDetail?.author,
            coverBitmap = activeCoverBitmap,
            bookDetail = activeBookDetail,
            playerStateProvider = playerStateProvider,
            preferences = preferences,
            bookmarks = bookmarks ?: activeBookDetail?.bookmarks.orEmpty(),
            playbackHistory = playbackHistory,
            onCollapse = {
                onPlayerExpandedChange(false)
                offlineSheetMotion.requestAnimateTo(false)
            },
            onDragDismissTarget = { onPlayerExpandedChange(false) },
            onClosePlayer = {
                offlineSheetMotion.requestSnapTo(false)
                onClosePlayer()
            },
            motionState = offlineSheetMotion,
            controls = remember(playerControls, activeBookDetail, onJumpToBookmark) {
                playerControls.copy(
                    onJumpToBookmark = { bm -> onJumpToBookmark(activeBookDetail, bm) },
                )
            },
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
private fun OfflineMiniPlayerHost(
    bookDetail: BookDetailDto?,
    fallbackTitle: String,
    playerStateProvider: () -> NativePlayerStateSnapshot,
    coverBitmap: Bitmap?,
    motionState: PlayerSheetMotionState? = null,
    onDragStart: (() -> Unit)? = null,
    onDragDelta: ((Float) -> Unit)? = null,
    onDragEnd: ((Float) -> Unit)? = null,
    onExpand: () -> Unit,
    onTogglePlay: () -> Unit,
    onSkip: (Double) -> Unit,
    onClose: () -> Unit,
) {
    NativeMiniPlayer(
        bookDetail = bookDetail,
        fallbackTitle = fallbackTitle,
        playerState = playerStateProvider(),
        coverBitmap = coverBitmap,
        includeNavBarsPadding = true,
        motionState = motionState,
        onDragStart = onDragStart,
        onDragDelta = onDragDelta,
        onDragEnd = onDragEnd,
        onExpand = onExpand,
        onTogglePlay = onTogglePlay,
        onSkip = onSkip,
        onClose = onClose,
    )
}

@Composable
private fun OfflineExpandedPlayerHost(
    title: String,
    author: String?,
    coverBitmap: Bitmap?,
    bookDetail: BookDetailDto?,
    playerStateProvider: () -> NativePlayerStateSnapshot,
    preferences: PlayerPreferencesDto,
    bookmarks: List<BookmarkDto>,
    playbackHistory: List<PlaybackPositionHistoryEntryDto>,
    onCollapse: () -> Unit,
    onDragDismissTarget: (() -> Unit)? = null,
    onClosePlayer: () -> Unit,
    motionState: PlayerSheetMotionState,
    controls: PlayerControlsCallbacks,
) {
    OfflineNowPlayingSheet(
        title = title,
        author = author,
        coverBitmap = coverBitmap,
        bookDetail = bookDetail,
        playerState = playerStateProvider(),
        preferences = preferences,
        bookmarks = bookmarks,
        playbackHistory = playbackHistory,
        onCollapse = onCollapse,
        onClosePlayer = onClosePlayer,
        controls = controls,
        motionState = motionState,
        onDragDismissTarget = onDragDismissTarget,
    )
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
    topPadding: Dp = 16.dp,
    bottomPadding: Dp = 16.dp,
    modifier: Modifier = Modifier,
) {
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
                val isFinished = item.progress?.isFinished == true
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

internal object OfflineCoverCache {
    private const val MAX_CACHE_BYTES = 16 * 1024 * 1024

    private val bitmapCache = object : LruCache<String, Bitmap>(MAX_CACHE_BYTES) {
        override fun sizeOf(key: String, value: Bitmap): Int =
            value.allocationByteCount.coerceAtLeast(1)
    }

    private val pathCache = ConcurrentHashMap<String, String>()

    fun evictAll() {
        bitmapCache.evictAll()
        pathCache.clear()
    }

    fun trimMemory(level: Int) {
        if (level >= android.content.ComponentCallbacks2.TRIM_MEMORY_MODERATE) {
            evictAll()
        } else if (level >= android.content.ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW) {
            bitmapCache.trimToSize(MAX_CACHE_BYTES / 2)
        }
    }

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

internal fun computeOfflineBookProgress(item: BookDownloadStateDto): Float {
    val progress = item.progress ?: return 0f
    if (progress.isFinished) return 1f
    val totalDurationSec = item.durationSec.takeIf { it > 0.0 }
        ?: item.tracks.sumOf { it.durationSec.coerceAtLeast(0.0) }
    if (totalDurationSec <= 0.0) return 0f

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
    return (overallPositionSec / totalDurationSec).toFloat().coerceIn(0f, 1f)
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

package com.audiobookserver.app.ui

import androidx.compose.ui.res.stringResource
import android.graphics.Bitmap
import android.util.LruCache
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
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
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
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.unit.dp
import com.audiobookserver.app.R
import com.audiobookserver.app.data.BookDetailDto
import com.audiobookserver.app.data.BookDownloadStateDto
import com.audiobookserver.app.data.BookEbookDto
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

@Composable
fun OfflineLibraryScreen(
    snapshot: DownloadsSnapshotDto,
    playerStateProvider: () -> NativePlayerStateSnapshot,
    preferences: PlayerPreferencesDto = PlayerPreferencesDto(),
    serverId: String = "",
    coverFileProvider: (String) -> File?,
    bookDetailProvider: (String) -> BookDetailDto? = { null },
    isPlayerExpanded: Boolean = false,
    onPlayerExpandedChange: (Boolean) -> Unit = {},
    onPlayBook: (String) -> Unit,
    onReadBook: (bookId: String, ebookId: String?) -> Unit = { _, _ -> },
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
    initialSearchQuery: String = "",
    onSearchQueryConsumed: () -> Unit = {},
) {
    var searchQuery by remember { mutableStateOf(initialSearchQuery) }
    LaunchedEffect(initialSearchQuery) {
        if (initialSearchQuery.isNotBlank()) {
            searchQuery = initialSearchQuery
            onSearchQueryConsumed()
        }
    }
    val allDownloaded = remember(snapshot.items) {
        snapshot.items.filter { it.status == "downloaded" }
    }
    val downloaded = remember(allDownloaded, searchQuery) {
        val tokens = normalizeOfflineFilterText(searchQuery)
            .split(Regex("\\s+"))
            .filter { it.isNotEmpty() }
        if (tokens.isEmpty()) {
            allDownloaded
        } else {
            allDownloaded.filter { item ->
                val detail = bookDetailProvider(item.bookId)
                val haystack = normalizeOfflineFilterText(
                    listOfNotNull(
                        item.title,
                        item.author,
                        detail?.subtitle,
                        detail?.series,
                        detail?.seriesList?.joinToString(" ") { it.name },
                        detail?.authors?.joinToString(" ") { it.name },
                    ).joinToString(" ")
                )
                tokens.all { haystack.contains(it) }
            }
        }
    }
    val failedOrIncomplete = remember(snapshot.items) {
        snapshot.items.filter { it.status != "downloaded" }
    }
    var pendingDeleteBook by remember { mutableStateOf<BookDownloadStateDto?>(null) }
    var ebookPickerTarget by remember { mutableStateOf<Pair<BookDownloadStateDto, List<BookEbookDto>>?>(null) }
    val handleReadRequested: (BookDownloadStateDto) -> Unit = { item ->
        val ebooks = bookDetailProvider(item.bookId)?.ebooks.orEmpty()
        if (ebooks.size > 1) {
            ebookPickerTarget = item to ebooks
        } else {
            onReadBook(item.bookId, ebooks.firstOrNull()?.id)
        }
    }
    val activeBookId by remember(playerStateProvider) {
        derivedStateOf { playerStateProvider().bookId }
    }
    val isActivePlaying by remember(playerStateProvider) {
        derivedStateOf { playerStateProvider().isPlaying }
    }
    val activeItem = remember(downloaded, activeBookId) {
        downloaded.firstOrNull { it.bookId == activeBookId }
    }
    val offlineActiveBookId = activeItem?.bookId ?: activeBookId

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
    LaunchedEffect(offlineActiveBookId) {
        if (offlineActiveBookId == null) {
            offlineSheetMotion.requestSnapTo(false)
            onPlayerExpandedChange(false)
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(theme.bg)
    ) {
        // Book list scrolls underneath the translucent top bar and mini player
        if (allDownloaded.isEmpty() && failedOrIncomplete.isEmpty()) {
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
                failedOrIncomplete = failedOrIncomplete,
                serverId = serverId,
                activeBookId = activeBookId,
                isActivePlaying = isActivePlaying,
                coverFileProvider = coverFileProvider,
                onPlayBook = onPlayBook,
                onReadBook = handleReadRequested,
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
                        "${allDownloaded.size} books • ${formatBytes(snapshot.totalBytes)} used"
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
                        Text(stringResource(R.string.offline_server_button), color = theme.textSecondary)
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
            if (allDownloaded.isNotEmpty()) {
                OutlinedTextField(
                    value = searchQuery,
                    onValueChange = { searchQuery = it },
                    singleLine = true,
                    placeholder = {
                        Text(
                            text = "Filter offline books…",
                            color = theme.muted,
                            style = MaterialTheme.typography.bodySmall,
                        )
                    },
                    trailingIcon = if (searchQuery.isNotEmpty()) {
                        {
                            TextButton(onClick = { searchQuery = "" }) {
                                Text("Clear", color = theme.accent, style = MaterialTheme.typography.labelSmall)
                            }
                        }
                    } else {
                        null
                    },
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedTextColor = theme.text,
                        unfocusedTextColor = theme.text,
                        focusedBorderColor = theme.accent,
                        unfocusedBorderColor = theme.border,
                        cursorColor = theme.accent,
                    ),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(start = 16.dp, end = 16.dp, bottom = 12.dp),
                )
            }
            HorizontalDivider(color = theme.border.copy(alpha = NATIVE_CHROME_GLASS_ALPHA), thickness = 1.dp)
        }

        // Bottom mini-player when an offline-downloaded book is active (reuses online NativeMiniPlayer for exact parity)
        val currentBookId = offlineActiveBookId
        val activeBookDetail by androidx.compose.runtime.produceState<BookDetailDto?>(
            initialValue = null,
            key1 = currentBookId,
            key2 = serverId,
            key3 = bookDetailProvider,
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
                serverId = serverId,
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
                    fallbackTitle = activeItem?.title ?: activeBookDetail?.title ?: "Now Playing",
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
                        onPlayerExpandedChange(false)
                        onClosePlayer()
                    },
                )
            }
        }

        val expandedBookId = offlineActiveBookId
        if (offlineSheetMotion.isOverlayVisible && expandedBookId != null) {
            val expandedCoverSizePx = with(LocalDensity.current) { 320.dp.roundToPx() }
            val activeCoverBitmap = rememberOfflineCoverBitmap(
                serverId = serverId,
                bookId = expandedBookId,
                maxSizePx = expandedCoverSizePx,
                coverFileProvider = coverFileProvider,
            )
            OfflineExpandedPlayerHost(
                title = activeItem?.title ?: activeBookDetail?.title ?: "Now Playing",
                author = activeItem?.author ?: activeBookDetail?.author,
                coverBitmap = activeCoverBitmap,
                bookDetail = activeBookDetail,
                serverId = serverId,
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
                    onPlayerExpandedChange(false)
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
    }

    val pickerTarget = ebookPickerTarget
    if (pickerTarget != null) {
        val (pickerBook, pickerEbooks) = pickerTarget
        AlertDialog(
            onDismissRequest = { ebookPickerTarget = null },
            containerColor = theme.surface,
            titleContentColor = theme.text,
            textContentColor = theme.textSecondary,
            title = {
                Text(
                    text = pickerBook.title,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        text = "Choose an ebook to read:",
                        color = theme.muted,
                        style = MaterialTheme.typography.bodySmall,
                    )
                    pickerEbooks.forEach { eb ->
                        val titleText = eb.label?.takeIf { it.isNotBlank() } ?: eb.filename
                        val formatBadge = eb.format.uppercase()
                        val rpPct = eb.readingProgress?.fraction
                            ?.takeIf { it.isFinite() && it > 0.0 }
                            ?.let { (it * 100.0).roundToInt().coerceIn(1, 100) }
                        Surface(
                            color = theme.surfaceElevated,
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable {
                                    ebookPickerTarget = null
                                    onReadBook(pickerBook.bookId, eb.id)
                                },
                        ) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 12.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = titleText,
                                        color = theme.text,
                                        style = MaterialTheme.typography.bodyMedium,
                                        fontWeight = FontWeight.SemiBold,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                    val sub = buildString {
                                        append(formatBadge)
                                        if (eb.sizeBytes > 0L) {
                                            append(" • ")
                                            append(formatBytes(eb.sizeBytes))
                                        }
                                        if (rpPct != null) {
                                            append(" • $rpPct% read")
                                        }
                                    }
                                    Text(
                                        text = sub,
                                        color = theme.muted,
                                        style = MaterialTheme.typography.labelSmall,
                                    )
                                }
                                if (eb.isPrimary) {
                                    Spacer(modifier = Modifier.width(8.dp))
                                    Text(
                                        text = "Primary",
                                        color = theme.accent,
                                        style = MaterialTheme.typography.labelSmall,
                                        fontWeight = FontWeight.SemiBold,
                                    )
                                }
                            }
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { ebookPickerTarget = null }) {
                    Text(stringResource(R.string.action_cancel), color = theme.textSecondary)
                }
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
            title = { Text(stringResource(R.string.offline_delete_download_title)) },
            text = {
                Text(stringResource(R.string.offline_delete_download_message, toDelete.title))
            },
            confirmButton = {
                Button(
                    onClick = {
                        if (toDelete.bookId == activeBookId) {
                            offlineSheetMotion.requestSnapTo(false)
                            onPlayerExpandedChange(false)
                            onClosePlayer()
                        }
                        onDeleteDownload(toDelete.bookId)
                        pendingDeleteBook = null
                    },
                    colors = ButtonDefaults.buttonColors(
                        containerColor = theme.danger,
                        contentColor = theme.onDanger,
                    ),
                ) {
                    Text(stringResource(R.string.action_delete))
                }
            },
            dismissButton = {
                TextButton(onClick = { pendingDeleteBook = null }) {
                    Text(stringResource(R.string.action_cancel), color = theme.textSecondary)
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
    serverId: String = "",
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
        serverId = serverId,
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
                                    append(formatBytes(item.bytesDownloaded))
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
                    text = formatBytes(item.totalBytes),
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

    private fun pathCacheKey(serverId: String?, bookId: String): String =
        "${serverId.orEmpty()}::$bookId"

    private fun cacheKey(path: String, lastModified: Long, maxSizePx: Int): String =
        "$path@$lastModified@$maxSizePx"

    fun getCached(
        bookId: String,
        maxSizePx: Int,
        serverId: String? = null,
        coverFileProvider: ((String) -> File?)? = null,
    ): Bitmap? {
        val pKey = pathCacheKey(serverId, bookId)
        val pathAndMtime = pathCache[pKey] ?: return null
        if (coverFileProvider != null) {
            val file = coverFileProvider(bookId) ?: return null
            val expected = "${file.absolutePath}@${runCatching { file.lastModified() }.getOrDefault(0L)}"
            if (expected != pathAndMtime) return null
        }
        return bitmapCache.get("$pathAndMtime@$maxSizePx")
    }

    fun load(
        bookId: String,
        maxSizePx: Int,
        serverId: String? = null,
        coverFileProvider: (String) -> File?,
    ): Bitmap? {
        val pKey = pathCacheKey(serverId, bookId)
        val file = coverFileProvider(bookId)
        if (file == null) {
            pathCache.remove(pKey)
            return null
        }
        val path = file.absolutePath
        val lastModified = runCatching { file.lastModified() }.getOrDefault(0L)
        pathCache[pKey] = "$path@$lastModified"
        val key = cacheKey(path, lastModified, maxSizePx)
        bitmapCache.get(key)?.let { return it }
        val decoded = decodeSampledBitmap(path, maxSizePx) ?: return null
        bitmapCache.put(key, decoded)
        return decoded
    }

    private fun decodeSampledBitmap(path: String, maxSizePx: Int): Bitmap? =
        CoverBitmapDecoder.decodeDownsampledFile(path, maxSizePx)
}

@Composable
private fun rememberOfflineCoverBitmap(
    serverId: String?,
    bookId: String,
    maxSizePx: Int,
    coverFileProvider: (String) -> File?,
): Bitmap? {
    val cached = remember(serverId, bookId, maxSizePx, coverFileProvider) {
        OfflineCoverCache.getCached(bookId, maxSizePx, serverId, coverFileProvider)
    }
    var bitmap by remember(serverId, bookId, maxSizePx, coverFileProvider) { mutableStateOf(cached) }
    LaunchedEffect(serverId, bookId, maxSizePx, coverFileProvider) {
        bitmap = withContext(Dispatchers.IO) {
            OfflineCoverCache.load(bookId, maxSizePx, serverId, coverFileProvider)
        }
    }
    return bitmap
}

@Composable
private fun rememberOfflineCoverImage(
    serverId: String?,
    bookId: String,
    maxSizePx: Int,
    coverFileProvider: (String) -> File?,
): ImageBitmap? {
    val bitmap = rememberOfflineCoverBitmap(
        serverId = serverId,
        bookId = bookId,
        maxSizePx = maxSizePx,
        coverFileProvider = coverFileProvider,
    )
    return remember(bitmap) { bitmap?.asImageBitmap() }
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

private fun formatBytes(bytes: Long): String {
    if (bytes <= 0L) return "0 MB"
    val mb = bytes / (1024.0 * 1024.0)
    return when {
        mb >= 1024.0 -> String.format(java.util.Locale.US, "%.1f GB", mb / 1024.0)
        mb < 1.0 -> "< 1 MB"
        else -> "${mb.roundToInt()} MB"
    }
}

internal fun normalizeOfflineFilterText(value: String?): String {
    if (value.isNullOrBlank()) return ""
    val decomposed = java.text.Normalizer.normalize(value, java.text.Normalizer.Form.NFKD)
    return decomposed
        .replace(Regex("\\p{M}+"), "")
        .replace(Regex("[\u2018\u2019\u201A\u201B\u2032\u02BC`]"), "'")
        .trim()
        .lowercase()
}

package com.audiobookserver.app.data

import android.content.Context
import android.util.Log
import java.io.File
import java.time.Instant
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit

class BookDownloadManager(
    private val context: Context,
    private val apiClient: ApiClient,
    private val downloadStore: DownloadStore,
    private val offlineSyncStore: OfflineSyncStore,
    private val activeServerIdProvider: () -> String = { ServerConfigStore.DEFAULT_SERVER_ID },
    private val ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
) {
    private val scope = CoroutineScope(
        SupervisorJob() +
            ioDispatcher +
            CoroutineExceptionHandler { _, throwable ->
                Log.e("BookDownloadManager", "Uncaught coroutine exception", throwable)
            },
    )
    private val downloadSemaphore = Semaphore(MAX_CONCURRENT_DOWNLOADS)
    private val activeStates = ConcurrentHashMap<String, BookDownloadStateDto>()
    private val activeJobs = ConcurrentHashMap<String, Job>()
    private val activeForceRedownload = ConcurrentHashMap<String, Boolean>()
    private val retryableFailedBooks = ConcurrentHashMap<String, Boolean>()
    private val timeoutStoppedBooks = ConcurrentHashMap<String, Boolean>()
    private val cacheLock = Any()

    @Volatile
    private var cachedDownloadedItems: List<BookDownloadStateDto> = emptyList()

    @Volatile
    private var cachedTotalBytes: Long = 0L

    @Volatile
    private var cachedAvailableBytes: Long? = null

    @Volatile
    var onDownloadDeleted: ((String) -> Unit)? = null

    @Volatile
    var onDownloadCompleted: ((String) -> Unit)? = null

    private val _stateFlow = MutableStateFlow(DownloadsSnapshotDto())
    val stateFlow: StateFlow<DownloadsSnapshotDto> = _stateFlow.asStateFlow()

    private val _progressFlow = kotlinx.coroutines.flow.MutableSharedFlow<DownloadProgressUpdateDto>(
        extraBufferCapacity = 32,
        onBufferOverflow = kotlinx.coroutines.channels.BufferOverflow.DROP_OLDEST,
    )
    val progressFlow: kotlinx.coroutines.flow.SharedFlow<DownloadProgressUpdateDto> = _progressFlow

    init {
        scope.launch {
            reloadDownloadedCache()
            offlineSyncStore.refreshPendingCount()
            emitSnapshot()
            offlineSyncStore.pendingCountFlow.collect {
                emitSnapshot()
            }
        }
    }

    fun getSnapshot(): DownloadsSnapshotDto = buildSnapshot()

    fun enqueueDownload(bookId: String, forceRedownload: Boolean = false) {
        if (activeJobs.containsKey(bookId) || (!forceRedownload && cachedDownloadedItems.any { it.bookId == bookId })) {
            return
        }
        retryableFailedBooks.remove(bookId)

        activeStates[bookId] = BookDownloadStateDto(
            bookId = bookId,
            title = "Preparing download...",
            status = "queued",
        )
        emitSnapshot()

        lateinit var job: Job
        job = scope.launch(start = kotlinx.coroutines.CoroutineStart.LAZY) {
            try {
                if (!forceRedownload && downloadStore.isBookDownloaded(bookId)) {
                    activeStates.remove(bookId)
                    reloadDownloadedCache()
                    emitSnapshot()
                    return@launch
                }
                downloadSemaphore.withPermit {
                    runDownload(bookId, forceRedownload)
                }
            } finally {
                if (activeJobs.remove(bookId, job)) {
                    activeForceRedownload.remove(bookId)
                }
                if (activeJobs.isEmpty()) {
                    DownloadForegroundService.stop(context)
                }
            }
        }
        if (activeJobs.putIfAbsent(bookId, job) == null) {
            activeForceRedownload[bookId] = forceRedownload
            job.start()
        } else {
            job.cancel()
        }
    }

    fun redownloadBook(bookId: String) {
        enqueueDownload(bookId, forceRedownload = true)
    }

    fun refreshDownloadedMetadata(bookId: String) {
        scope.launch {
            val existing = downloadStore.getDownloadedBook(bookId) ?: return@launch
            val fresh = runCatching {
                apiClient.getBook(bookId, versionId = existing.book.activeVersionId)
            }.getOrNull() ?: return@launch
            if (!DownloadSyncHelper.tracksMatch(existing.book.tracks, fresh.tracks)) {
                return@launch
            }
            if (fresh.coverUrl != existing.book.coverUrl && fresh.coverUrl != null) {
                runCatching {
                    val coverBytes = apiClient.fetchCoverBytes(bookId, 512)
                    if (coverBytes != null && coverBytes.isNotEmpty()) {
                        val coverFile = downloadStore.coverFileFor(bookId)
                        FileAtomics.writeBytesAtomically(coverFile, bytes = coverBytes)
                        CoverContentProvider.invalidateCacheForBook(
                            context.cacheDir,
                            bookId,
                            serverId = activeServerIdProvider(),
                        )
                    }
                }
            }
            val preserveBookmarks = offlineSyncStore.hasPendingBookmarksForBook(bookId)
            if (downloadStore.updateLocalBookMetadata(bookId, fresh, preserveExistingBookmarks = preserveBookmarks)) {
                reloadDownloadedCache()
                emitSnapshot()
            }
        }
    }

    fun cancelDownload(bookId: String) {
        retryableFailedBooks.remove(bookId)
        timeoutStoppedBooks.remove(bookId)
        activeForceRedownload.remove(bookId)
        val cancelledJob = activeJobs.remove(bookId)
        cancelledJob?.cancel()
        activeStates.remove(bookId)
        if (activeJobs.isEmpty()) {
            DownloadForegroundService.stop(context)
        }
        emitSnapshot()
        scope.launch {
            cancelledJob?.join()
            if (activeJobs.containsKey(bookId)) {
                return@launch
            }
            if (downloadStore.getDownloadedBook(bookId) != null) {
                downloadStore.cleanupStagedUpdateFiles(bookId)
            } else {
                downloadStore.deleteBook(bookId)
            }
            reloadDownloadedCache()
            emitSnapshot()
        }
    }

    fun deleteDownload(bookId: String) {
        retryableFailedBooks.remove(bookId)
        timeoutStoppedBooks.remove(bookId)
        activeForceRedownload.remove(bookId)
        val cancelledJob = activeJobs.remove(bookId)
        cancelledJob?.cancel()
        activeStates.remove(bookId)
        if (activeJobs.isEmpty()) {
            DownloadForegroundService.stop(context)
        }
        emitSnapshot()
        scope.launch {
            cancelledJob?.join()
            if (activeJobs.containsKey(bookId)) {
                return@launch
            }
            downloadStore.deleteBook(bookId)
            reloadDownloadedCache()
            emitSnapshot()
            onDownloadDeleted?.invoke(bookId)
        }
    }

    fun retryFailedDownloads() {
        val entries = retryableFailedBooks.entries.toList()
        for ((bookId, forceRedownload) in entries) {
            if (activeJobs.containsKey(bookId)) continue
            val state = activeStates[bookId]
            if (state?.status == "failed") {
                retryableFailedBooks.remove(bookId)
                enqueueDownload(bookId, forceRedownload = forceRedownload)
            } else {
                retryableFailedBooks.remove(bookId)
            }
        }
    }

    fun refreshSnapshot() {
        scope.launch {
            reloadDownloadedCache()
            emitSnapshot()
        }
    }

    fun refreshBookProgress(bookId: String, progress: ProgressDto) {
        var changed = false
        synchronized(cacheLock) {
            val idx = cachedDownloadedItems.indexOfFirst { it.bookId == bookId }
            if (idx >= 0) {
                val updated = cachedDownloadedItems.toMutableList()
                updated[idx] = updated[idx].copy(progress = progress)
                cachedDownloadedItems = updated
                changed = true
            }
        }
        if (changed) {
            emitSnapshot()
        }
    }

    fun onActiveServerChanged() {
        scope.launch {
            reloadDownloadedCache()
            offlineSyncStore.refreshPendingCount()
            emitSnapshot()
        }
    }

    fun cancelAllActiveDownloads() {
        val jobEntries = activeJobs.entries.toList()
        val stateBookIds = activeStates.keys.toList()
        val allIds = (jobEntries.map { it.key } + stateBookIds).distinct()
        retryableFailedBooks.clear()
        timeoutStoppedBooks.clear()
        activeForceRedownload.clear()
        for ((_, job) in jobEntries) {
            job.cancel()
        }
        activeJobs.clear()
        activeStates.clear()
        DownloadForegroundService.stop(context)
        emitSnapshot()
        if (allIds.isNotEmpty()) {
            val serverIdAtCancel = activeServerIdProvider()
            scope.launch {
                for ((_, job) in jobEntries) {
                    job.join()
                }
                if (activeServerIdProvider() != serverIdAtCancel) {
                    return@launch
                }
                for (bookId in allIds) {
                    if (activeServerIdProvider() != serverIdAtCancel) {
                        break
                    }
                    if (activeJobs.containsKey(bookId)) {
                        continue
                    }
                    if (downloadStore.getDownloadedBook(bookId) != null) {
                        downloadStore.cleanupStagedUpdateFiles(bookId)
                    } else {
                        downloadStore.deleteBook(bookId)
                    }
                }
                reloadDownloadedCache()
                emitSnapshot()
            }
        }
    }

    /**
     * Pauses all active downloads cleanly when Android's `dataSync` foreground service
     * reaches its execution timeout, keeping partial track files on disk so users can retry.
     */
    fun onForegroundServiceTimeout() {
        val jobEntries = activeJobs.entries.toList()
        if (jobEntries.isEmpty() && activeStates.isEmpty()) return

        val downloadedIds = synchronized(cacheLock) {
            cachedDownloadedItems.mapTo(HashSet()) { it.bookId }
        }
        for ((bookId, _) in jobEntries) {
            timeoutStoppedBooks[bookId] = true
        }
        for ((bookId, job) in jobEntries) {
            val cur = activeStates[bookId]
            val isRedownload = activeForceRedownload.remove(bookId) ?: (bookId in downloadedIds)
            retryableFailedBooks[bookId] = isRedownload
            activeStates[bookId] = (
                cur ?: BookDownloadStateDto(
                    bookId = bookId,
                    title = "Download paused",
                    status = "failed",
                )
                ).copy(
                status = "failed",
                error = "Download paused after system time limit; tap retry to resume",
            )
            job.cancel()
        }
        activeJobs.clear()
        emitSnapshot()
    }

    private suspend fun runDownload(bookId: String, forceRedownload: Boolean = false) {
        val serverIdAtStart = activeServerIdProvider()
        val previousRecord = if (forceRedownload) downloadStore.getDownloadedBook(bookId) else null
        val stagedFiles = ArrayList<Pair<File, File>>()
        try {
            val detail = apiClient.getBook(bookId)
            if (detail.tracks.isEmpty() && detail.ebooks.isEmpty()) {
                activeStates[bookId] = BookDownloadStateDto(
                    bookId = bookId,
                    title = detail.title,
                    author = detail.author,
                    coverUrl = detail.coverUrl,
                    durationSec = detail.durationSec,
                    status = "failed",
                    error = "No downloadable audio tracks or ebooks",
                    hasAudio = false,
                    hasEbook = false,
                    ebookCount = 0,
                )
                emitSnapshot()
                return
            }

            val expectedTotal = detail.tracks.sumOf { it.sizeBytes.coerceAtLeast(0L) } +
                detail.ebooks.sumOf { it.sizeBytes.coerceAtLeast(0L) }
            val availableBytes = downloadStore.availableStorageBytes()
            if (expectedTotal > 0L && availableBytes != null && availableBytes < expectedTotal + MIN_FREE_STORAGE_BUFFER_BYTES) {
                activeStates[bookId] = BookDownloadStateDto(
                    bookId = detail.id,
                    title = detail.title,
                    author = detail.author,
                    coverUrl = detail.coverUrl,
                    durationSec = detail.durationSec,
                    status = "failed",
                    error = "Not enough storage space available",
                )
                emitSnapshot()
                return
            }
            var completedTracksBytes = 0L
            var totalBytes = expectedTotal
            val trackFiles = LinkedHashMap<String, String>()
            var lastNotificationMs = 0L

            activeStates[bookId] = BookDownloadStateDto(
                bookId = detail.id,
                title = detail.title,
                author = detail.author,
                coverUrl = detail.coverUrl,
                durationSec = detail.durationSec,
                status = "downloading",
                bytesDownloaded = 0L,
                totalBytes = totalBytes,
            )
            emitSnapshot()
            DownloadForegroundService.showProgress(
                context = context,
                title = detail.title,
                detail = "Starting download...",
                progressPct = 0,
            )

            for (track in detail.tracks) {
                val dest = downloadStore.trackFileFor(
                    bookId = detail.id,
                    trackIndex = track.trackIndex,
                    trackId = track.id,
                    filename = track.filename,
                )
                val downloadTarget = if (previousRecord != null) {
                    File(dest.parentFile, "update_${dest.name}").also { staged ->
                        stagedFiles.add(staged to dest)
                    }
                } else {
                    dest
                }
                val written = if (
                    downloadTarget.exists() &&
                    track.sizeBytes > 0L &&
                    downloadTarget.length() == track.sizeBytes
                ) {
                    downloadTarget.length()
                } else {
                    apiClient.downloadTrackToFile(
                        trackId = track.id,
                        destFile = downloadTarget,
                        expectedSizeBytes = track.sizeBytes,
                    ) { trackBytes, trackTotal ->
                        val currentBytes = completedTracksBytes + trackBytes
                        val resolvedTotal = maxOf(totalBytes, currentBytes)
                        val now = System.currentTimeMillis()
                        if (now - lastNotificationMs >= 400L) {
                            lastNotificationMs = now
                            activeStates[bookId] = BookDownloadStateDto(
                                bookId = detail.id,
                                title = detail.title,
                                author = detail.author,
                                coverUrl = detail.coverUrl,
                                durationSec = detail.durationSec,
                                status = "downloading",
                                bytesDownloaded = currentBytes,
                                totalBytes = resolvedTotal,
                            )
                            _progressFlow.tryEmit(
                                DownloadProgressUpdateDto(
                                    bookId = detail.id,
                                    bytesDownloaded = currentBytes,
                                    totalBytes = resolvedTotal,
                                )
                            )
                            val pct = if (resolvedTotal > 0L) {
                                ((currentBytes * 100L) / resolvedTotal).toInt().coerceIn(0, 100)
                            } else {
                                -1
                            }
                            DownloadForegroundService.showProgress(
                                context = context,
                                title = detail.title,
                                detail = if (pct >= 0) "$pct% downloaded" else "Downloading...",
                                progressPct = pct,
                            )
                        }
                        if (track.sizeBytes <= 0L && trackTotal > 0L) {
                            totalBytes = maxOf(totalBytes, completedTracksBytes + trackTotal)
                        }
                    }
                }
                completedTracksBytes += written
                trackFiles[track.id] = dest.name
            }

            if (activeServerIdProvider() != serverIdAtStart) {
                return
            }

            val ebookFiles = LinkedHashMap<String, String>()
            val alignmentFiles = LinkedHashMap<String, String>()
            for (ebookMeta in detail.ebooks) {
                if (activeServerIdProvider() != serverIdAtStart) {
                    return
                }
                val ebookDest = downloadStore.ebookFileFor(detail.id, ebookMeta.id, ebookMeta.filename)
                val ebookTarget = if (previousRecord != null) {
                    File(ebookDest.parentFile, "update_${ebookDest.name}").also { staged ->
                        stagedFiles.add(staged to ebookDest)
                    }
                } else {
                    ebookDest
                }
                val ebookWritten = apiClient.downloadEbookToFile(
                    bookId = detail.id,
                    ebookId = ebookMeta.id,
                    destFile = ebookTarget,
                    expectedSizeBytes = ebookMeta.sizeBytes,
                ) { ebookBytes, _ ->
                    val currentBytes = completedTracksBytes + ebookBytes
                    val resolvedTotal = maxOf(totalBytes, currentBytes)
                    val now = System.currentTimeMillis()
                    if (now - lastNotificationMs >= 400L) {
                        lastNotificationMs = now
                        activeStates[bookId] = BookDownloadStateDto(
                            bookId = detail.id,
                            title = detail.title,
                            author = detail.author,
                            coverUrl = detail.coverUrl,
                            durationSec = detail.durationSec,
                            status = "downloading",
                            bytesDownloaded = currentBytes,
                            totalBytes = resolvedTotal,
                            hasAudio = detail.tracks.isNotEmpty(),
                            hasEbook = true,
                            ebookCount = detail.ebooks.size,
                        )
                        _progressFlow.tryEmit(
                            DownloadProgressUpdateDto(
                                bookId = detail.id,
                                bytesDownloaded = currentBytes,
                                totalBytes = resolvedTotal,
                            )
                        )
                    }
                }
                completedTracksBytes += ebookWritten
                ebookFiles[ebookMeta.id] = ebookDest.name

                if (ebookMeta.alignment?.status == "ready") {
                    suspendRunCatching {
                        val alignBytes = apiClient.fetchEbookAlignmentBytes(
                            bookId = detail.id,
                            ebookId = ebookMeta.id,
                            versionId = ebookMeta.alignment.versionId,
                        )
                        if (alignBytes != null && alignBytes.isNotEmpty() && activeServerIdProvider() == serverIdAtStart) {
                            val alignDest = downloadStore.alignmentFileFor(detail.id, ebookMeta.id)
                            val alignTarget = if (previousRecord != null) {
                                File(alignDest.parentFile, "update_${alignDest.name}").also { staged ->
                                    stagedFiles.add(staged to alignDest)
                                }
                            } else {
                                alignDest
                            }
                            FileAtomics.writeBytesAtomically(alignTarget, alignBytes)
                            alignmentFiles[ebookMeta.id] = alignDest.name
                        }
                    }
                }
            }

            if (activeServerIdProvider() != serverIdAtStart) {
                return
            }

            for ((staged, dest) in stagedFiles) {
                if (dest.exists()) {
                    dest.delete()
                }
                if (!staged.renameTo(dest)) {
                    staged.copyTo(dest, overwrite = true)
                    staged.delete()
                }
            }

            if (detail.coverUrl != null) {
                suspendRunCatching {
                    val coverBytes = apiClient.fetchCoverBytes(detail.id, 512)
                    if (coverBytes != null && coverBytes.isNotEmpty() && activeServerIdProvider() == serverIdAtStart) {
                        val coverFile = downloadStore.coverFileFor(detail.id)
                        FileAtomics.writeBytesAtomically(coverFile, coverBytes)
                    }
                }
            }

            if (activeServerIdProvider() != serverIdAtStart) {
                return
            }
            val resolvedLibraryName = previousRecord?.libraryName?.takeIf(String::isNotBlank)
                ?: detail.libraryId?.let { libId ->
                    suspendRunCatching {
                        apiClient.listLibraries().firstOrNull { it.id == libId }?.name
                    }.getOrNull()
                }
            val record = DownloadedBookRecord(
                book = detail,
                downloadedAt = Instant.now().toString(),
                totalBytes = completedTracksBytes,
                trackFiles = trackFiles,
                ebookFiles = ebookFiles,
                alignmentFiles = alignmentFiles,
                libraryName = resolvedLibraryName,
            )
            downloadStore.saveDownloadedBook(record)
            if (previousRecord != null) {
                downloadStore.cleanupObsoleteTrackFiles(detail.id, trackFiles.values.toSet())
                downloadStore.cleanupObsoleteEbookFiles(
                    detail.id,
                    ebookFiles.values.toSet() + alignmentFiles.values.toSet(),
                )
            }
            activeStates.remove(bookId)
            reloadDownloadedCache()
            emitSnapshot()
            onDownloadCompleted?.invoke(bookId)
        } catch (ce: CancellationException) {
            if (timeoutStoppedBooks.remove(bookId) == true) {
                retryableFailedBooks[bookId] = forceRedownload
                activeStates[bookId] = (
                    activeStates[bookId] ?: BookDownloadStateDto(
                        bookId = bookId,
                        title = "Download paused",
                        status = "failed",
                    )
                    ).copy(
                    status = "failed",
                    error = "Download paused after system time limit; tap retry to resume",
                )
                emitSnapshot()
                throw ce
            }
            activeStates.remove(bookId)
            if (activeServerIdProvider() == serverIdAtStart) {
                if (previousRecord != null) {
                    for ((staged, _) in stagedFiles) {
                        staged.delete()
                        File(staged.parentFile, "${staged.name}.part").delete()
                    }
                } else {
                    downloadStore.deleteBook(bookId)
                }
                reloadDownloadedCache()
                emitSnapshot()
            }
            throw ce
        } catch (err: Throwable) {
            if (activeServerIdProvider() != serverIdAtStart) {
                return
            }
            val isPermanent = err is ApiHttpException &&
                (err.statusCode == 400 || err.statusCode == 404 || err.statusCode == 410 || err.statusCode == 422)
            if (isPermanent) {
                if (previousRecord != null) {
                    for ((staged, _) in stagedFiles) {
                        staged.delete()
                        File(staged.parentFile, "${staged.name}.part").delete()
                    }
                } else {
                    downloadStore.deleteBook(bookId)
                }
                reloadDownloadedCache()
            }
            if (!isPermanent) {
                retryableFailedBooks[bookId] = forceRedownload
            }
            activeStates[bookId] = (
                activeStates[bookId] ?: BookDownloadStateDto(
                    bookId = bookId,
                    title = "Download failed",
                    status = "failed",
                )
                ).copy(
                status = "failed",
                error = err.message ?: "Download failed",
            )
            emitSnapshot()
        }
    }

    private fun reloadDownloadedCache() {
        val downloaded = downloadStore.listDownloadedBooks()
        val mapped = downloaded.map { rec ->
            val primarySeries = rec.book.seriesList.firstOrNull()
            val resolvedSeries = primarySeries?.name?.trim()?.takeIf { it.isNotEmpty() }
                ?: rec.book.series?.trim()?.takeIf { it.isNotEmpty() }
            val resolvedSeriesId = primarySeries?.id?.trim()?.takeIf { it.isNotEmpty() }
            val resolvedSeriesIndex = primarySeries?.sequence?.trim()?.takeIf { it.isNotEmpty() }
                ?: rec.book.seriesIndex?.trim()?.takeIf { it.isNotEmpty() }
            BookDownloadStateDto(
                bookId = rec.book.id,
                title = rec.book.title,
                author = rec.book.author,
                coverUrl = rec.book.coverUrl,
                durationSec = rec.book.durationSec,
                status = "downloaded",
                bytesDownloaded = rec.totalBytes,
                totalBytes = rec.totalBytes,
                downloadedAt = rec.downloadedAt,
                progress = rec.book.progress,
                readingProgressSummary = rec.book.readingProgressSummary,
                tracks = rec.book.tracks.map { it.toDownloadDigest() },
                libraryId = rec.book.libraryId?.takeIf { it.isNotBlank() },
                series = resolvedSeries,
                seriesId = resolvedSeriesId,
                seriesIndex = resolvedSeriesIndex,
                dramatized = rec.book.dramatized,
                hasAudio = rec.book.tracks.isNotEmpty(),
                hasEbook = rec.book.ebooks.isNotEmpty() || rec.ebookFiles.isNotEmpty(),
                ebookCount = maxOf(rec.book.ebooks.size, rec.ebookFiles.size),
            )
        }
        val totalBytes = downloaded.sumOf { it.totalBytes.coerceAtLeast(0L) }
        val availableBytes = downloadStore.availableStorageBytes()
        synchronized(cacheLock) {
            cachedDownloadedItems = mapped
            cachedTotalBytes = totalBytes
            cachedAvailableBytes = availableBytes
        }
    }

    private fun emitSnapshot() {
        _stateFlow.value = buildSnapshot()
    }

    private fun buildSnapshot(): DownloadsSnapshotDto {
        val downloadedItems: List<BookDownloadStateDto>
        val totalBytes: Long
        val availableBytes: Long?
        synchronized(cacheLock) {
            downloadedItems = cachedDownloadedItems
            totalBytes = cachedTotalBytes
            availableBytes = cachedAvailableBytes
        }
        val items = ArrayList<BookDownloadStateDto>(downloadedItems.size + activeStates.size)
        val seenIds = HashSet<String>()

        for ((bookId, state) in activeStates) {
            seenIds.add(bookId)
            items.add(state)
        }
        for (item in downloadedItems) {
            if (!seenIds.contains(item.bookId)) {
                items.add(item)
            }
        }

        return DownloadsSnapshotDto(
            items = items,
            totalBytes = totalBytes,
            availableBytes = availableBytes,
            pendingSyncCount = offlineSyncStore.pendingCount(),
        )
    }

    companion object {
        private const val MAX_CONCURRENT_DOWNLOADS = 2
        private const val MIN_FREE_STORAGE_BUFFER_BYTES = 50L * 1024L * 1024L
    }
}

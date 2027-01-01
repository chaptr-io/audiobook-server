package com.audiobookserver.app.data

import android.util.Log

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File
import java.time.Instant
import java.time.OffsetDateTime

data class FlushOutcome(
    val remaining: Int,
    val authExpired: Boolean = false,
)

class OfflineSyncStore(
    private val storagePath: File,
    private val activeServerIdProvider: (() -> String)? = null,
    private val onQueueChanged: ((pendingCount: Int) -> Unit)? = null,
) {
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }
    private data class CachedQueue(
        val file: File,
        val snapshot: OfflineSyncQueueSnapshot,
    )

    private val fileLock = Any()
    private val flushMutex = Mutex()
    @Volatile
    private var cachedQueue: CachedQueue? = null

    private val _pendingCountFlow = MutableStateFlow(0)
    val pendingCountFlow: StateFlow<Int> = _pendingCountFlow.asStateFlow()

    private fun sanitizeId(id: String): String = ServerRegistryHelper.sanitizeServerId(id)

    private fun queueFileFor(serverId: String? = activeServerIdProvider?.invoke()): File {
        if (serverId == null) return storagePath
        val safeId = sanitizeId(serverId)
        return File(storagePath, "queue_${safeId}.json")
    }

    fun queueReadingProgress(
        bookId: String,
        ebookId: String,
        request: UpsertReadingProgressRequest,
        serverId: String? = activeServerIdProvider?.invoke(),
    ) {
        synchronized(fileLock) {
            val snap = readSnapshot(serverId)
            val existing = snap.pendingReadingProgress[ebookId]
            val incomingTs = request.updatedAt.orEmpty()
            val existingTs = existing?.request?.updatedAt.orEmpty()
            if (existing != null && existingTs.isNotBlank() && incomingTs.isNotBlank() && !isTimestampNewerOrEqual(incomingTs, existingTs)) {
                return
            }
            val entry = PendingReadingProgressEntry(
                bookId = bookId,
                ebookId = ebookId,
                request = request,
            )
            val next = snap.copy(pendingReadingProgress = snap.pendingReadingProgress + (ebookId to entry))
            writeSnapshot(next, serverId)
        }
    }

    fun removePendingReadingProgressIfUnchanged(
        ebookId: String,
        expectedUpdatedAt: String?,
        serverId: String? = activeServerIdProvider?.invoke(),
    ) {
        synchronized(fileLock) {
            val snap = readSnapshot(serverId)
            val current = snap.pendingReadingProgress[ebookId] ?: return
            if (current.request.updatedAt != expectedUpdatedAt) return
            val next = snap.copy(pendingReadingProgress = snap.pendingReadingProgress - ebookId)
            writeSnapshot(next, serverId, notifyQueueChanged = false)
        }
    }

    fun deleteForServer(serverId: String) {
        synchronized(fileLock) {
            val targetFile = queueFileFor(serverId)
            targetFile.delete()
            if (cachedQueue?.file == targetFile) {
                cachedQueue = null
            }
            if (activeServerIdProvider == null || sanitizeId(activeServerIdProvider.invoke()) == sanitizeId(serverId)) {
                _pendingCountFlow.value = 0
            }
        }
    }

    fun refreshPendingCount(): Int {
        synchronized(fileLock) {
            cachedQueue = null
        }
        val count = computePendingCount()
        _pendingCountFlow.value = count
        return count
    }

    fun listServerIdsWithPendingItems(): List<String> {
        synchronized(fileLock) {
            val files = storagePath.listFiles { f -> f.isFile && f.name.startsWith("queue_") && f.name.endsWith(".json") }
                ?: return emptyList()
            return files.mapNotNull { file ->
                val snap = runCatching {
                    json.decodeFromString<OfflineSyncQueueSnapshot>(file.readText())
                }.getOrNull() ?: return@mapNotNull null
                val hasItems = snap.pendingProgress.isNotEmpty() ||
                    snap.pendingReadingProgress.isNotEmpty() ||
                    snap.pendingSessions.isNotEmpty() ||
                    snap.pendingPreferences != null ||
                    snap.pendingBookmarks.isNotEmpty()
                if (!hasItems) return@mapNotNull null
                file.name.removePrefix("queue_").removeSuffix(".json")
            }
        }
    }

    private fun countItems(snap: OfflineSyncQueueSnapshot): Int =
        snap.pendingProgress.size +
            snap.pendingReadingProgress.size +
            snap.pendingSessions.size +
            (if (snap.pendingPreferences != null) 1 else 0) +
            snap.pendingBookmarks.size

    private fun readSnapshot(serverId: String? = activeServerIdProvider?.invoke()): OfflineSyncQueueSnapshot {
        val queueFile = queueFileFor(serverId)
        val fastCached = cachedQueue
        if (fastCached != null && fastCached.file == queueFile) {
            return fastCached.snapshot
        }
        synchronized(fileLock) {
            val cached = cachedQueue
            if (cached != null && cached.file == queueFile) {
                return cached.snapshot
            }
            val loaded = if (!queueFile.exists()) {
                OfflineSyncQueueSnapshot()
            } else {
                runCatching {
                    json.decodeFromString<OfflineSyncQueueSnapshot>(queueFile.readText())
                }.getOrElse { OfflineSyncQueueSnapshot() }
            }
            if (serverId == activeServerIdProvider?.invoke()) {
                cachedQueue = CachedQueue(queueFile, loaded)
            }
            return loaded
        }
    }

    private fun writeSnapshot(
        snapshot: OfflineSyncQueueSnapshot,
        serverId: String? = activeServerIdProvider?.invoke(),
        notifyQueueChanged: Boolean = true,
    ) {
        var notifyCount = 0
        synchronized(fileLock) {
            val queueFile = queueFileFor(serverId)
            FileAtomics.writeTextAtomically(queueFile, json.encodeToString(snapshot))
            val isActive = activeServerIdProvider == null ||
                serverId == null ||
                sanitizeId(activeServerIdProvider.invoke()) == sanitizeId(serverId)
            if (isActive) {
                cachedQueue = CachedQueue(queueFile, snapshot)
                val count = countItems(snapshot)
                _pendingCountFlow.value = count
                if (notifyQueueChanged && count > 0) {
                    notifyCount = count
                }
            } else if (notifyQueueChanged) {
                val count = countItems(snapshot)
                if (count > 0) {
                    notifyCount = count
                }
            }
        }
        if (notifyCount > 0) {
            onQueueChanged?.invoke(notifyCount)
        }
    }

    fun notifyIfPending(serverId: String? = activeServerIdProvider?.invoke()) {
        val isActive = activeServerIdProvider == null ||
            serverId == null ||
            sanitizeId(activeServerIdProvider.invoke()) == sanitizeId(serverId)
        val count = if (isActive) _pendingCountFlow.value else computePendingCount(serverId)
        if (count > 0) {
            onQueueChanged?.invoke(count)
        }
    }

    private fun computePendingCount(serverId: String? = activeServerIdProvider?.invoke()): Int =
        countItems(readSnapshot(serverId))

    fun pendingCount(): Int = _pendingCountFlow.value

    fun pendingCountForServer(serverId: String): Int = computePendingCount(serverId)

    fun recordProgress(
        bookId: String,
        request: UpsertProgressRequest,
        notifyQueueChanged: Boolean = true,
        serverId: String? = activeServerIdProvider?.invoke(),
    ) {
        synchronized(fileLock) {
            val snap = readSnapshot(serverId)
            val existing = snap.pendingProgress[bookId]
            val isNewerOrEqual = existing == null || isTimestampNewerOrEqual(
                candidate = request.updatedAt,
                existing = existing.request.updatedAt,
            )
            if (isNewerOrEqual) {
                val nextMap = snap.pendingProgress.toMutableMap()
                nextMap[bookId] = PendingProgressEntry(bookId = bookId, request = request)
                writeSnapshot(
                    snapshot = snap.copy(pendingProgress = nextMap),
                    serverId = serverId,
                    notifyQueueChanged = notifyQueueChanged,
                )
            }
        }
    }

    fun getPendingProgress(bookId: String, serverId: String? = activeServerIdProvider?.invoke()): PendingProgressEntry? {
        return readSnapshot(serverId).pendingProgress[bookId]
    }

    fun removePendingProgress(bookIds: Set<String>) {
        if (bookIds.isEmpty()) return
        synchronized(fileLock) {
            val cur = readSnapshot()
            val nextMap = cur.pendingProgress.filterKeys { it !in bookIds }
            if (nextMap.size != cur.pendingProgress.size) {
                writeSnapshot(cur.copy(pendingProgress = nextMap), notifyQueueChanged = false)
            }
        }
    }

    fun recordSession(
        request: ListeningSessionRequest,
        notifyQueueChanged: Boolean = true,
        serverId: String? = activeServerIdProvider?.invoke(),
    ) {
        synchronized(fileLock) {
            val snap = readSnapshot(serverId)
            val filtered = snap.pendingSessions.filterNot { it.id == request.id }
            writeSnapshot(
                snapshot = snap.copy(pendingSessions = filtered + request),
                serverId = serverId,
                notifyQueueChanged = notifyQueueChanged,
            )
        }
    }

    fun recordPreferences(preferences: PlayerPreferencesDto) {
        synchronized(fileLock) {
            val snap = readSnapshot()
            writeSnapshot(snap.copy(pendingPreferences = preferences))
        }
    }

    fun getPendingPreferences(): PlayerPreferencesDto? = readSnapshot().pendingPreferences

    /** Lock-free check suitable for UI-thread lifecycle hooks like `onPause()`. */
    fun hasPendingPreferencesCached(): Boolean {
        val queueFile = queueFileFor()
        val cached = cachedQueue
        if (cached != null && cached.file == queueFile) {
            return cached.snapshot.pendingPreferences != null
        }
        return _pendingCountFlow.value > 0
    }

    @Volatile
    private var inFlightCreateBookmarkOpId: String? = null

    fun recordBookmarkOp(op: PendingBookmarkOp) {
        synchronized(fileLock) {
            val snap = readSnapshot()
            val nextOps = snap.pendingBookmarks.toMutableList()
            when (op.op) {
                "update" -> {
                    val createIdx = nextOps.indexOfFirst {
                        it.bookId == op.bookId &&
                            it.bookmarkId == op.bookmarkId &&
                            it.op == "create" &&
                            it.id != inFlightCreateBookmarkOpId
                    }
                    if (createIdx >= 0) {
                        nextOps[createIdx] = nextOps[createIdx].copy(title = op.title)
                    } else {
                        nextOps.removeAll {
                            it.bookId == op.bookId && it.bookmarkId == op.bookmarkId && it.op == "update"
                        }
                        nextOps.add(op)
                    }
                }
                "delete" -> {
                    val hadFoldableCreate = nextOps.any {
                        it.bookId == op.bookId &&
                            it.bookmarkId == op.bookmarkId &&
                            it.op == "create" &&
                            it.id != inFlightCreateBookmarkOpId
                    }
                    nextOps.removeAll {
                        it.bookId == op.bookId &&
                            it.bookmarkId == op.bookmarkId &&
                            it.id != inFlightCreateBookmarkOpId
                    }
                    if (!hadFoldableCreate) {
                        nextOps.add(op)
                    }
                }
                else -> {
                    nextOps.add(op)
                }
            }
            writeSnapshot(snap.copy(pendingBookmarks = nextOps))
        }
    }

    fun getPendingBookmarkOps(bookId: String? = null): List<PendingBookmarkOp> {
        val all = readSnapshot().pendingBookmarks
        return if (bookId == null) all else all.filter { it.bookId == bookId }
    }

    fun hasPendingBookmarksForBook(bookId: String): Boolean =
        readSnapshot().pendingBookmarks.any { it.bookId == bookId }

    private fun removePendingBookmarkOp(opId: String, serverId: String?, rewriteTempId: Pair<String, String>? = null) {
        synchronized(fileLock) {
            val cur = readSnapshot(serverId)
            val nextOps = cur.pendingBookmarks
                .filterNot { it.id == opId }
                .map { pending ->
                    if (rewriteTempId != null && pending.bookmarkId == rewriteTempId.first) {
                        pending.copy(bookmarkId = rewriteTempId.second)
                    } else {
                        pending
                    }
                }
            writeSnapshot(
                snapshot = cur.copy(pendingBookmarks = nextOps),
                serverId = serverId,
                notifyQueueChanged = false,
            )
        }
    }

    private fun clearPendingPreferencesIfUnchanged(expected: PlayerPreferencesDto, serverId: String?) {
        synchronized(fileLock) {
            val cur = readSnapshot(serverId)
            if (cur.pendingPreferences == expected) {
                writeSnapshot(
                    snapshot = cur.copy(pendingPreferences = null),
                    serverId = serverId,
                    notifyQueueChanged = false,
                )
            }
        }
    }

    private fun isPermanentHttpStatus(code: Int): Boolean =
        code == 400 || code == 404 || code == 410 || code == 422

    private fun removePendingProgressIfUnchanged(
        bookId: String,
        expectedUpdatedAt: String,
        serverId: String?,
    ): Boolean {
        synchronized(fileLock) {
            val cur = readSnapshot(serverId)
            val latest = cur.pendingProgress[bookId] ?: return true
            if (isTimestampNewerOrEqual(expectedUpdatedAt, latest.request.updatedAt)) {
                val nextMap = cur.pendingProgress.toMutableMap()
                nextMap.remove(bookId)
                writeSnapshot(
                    snapshot = cur.copy(pendingProgress = nextMap),
                    serverId = serverId,
                    notifyQueueChanged = false,
                )
                return true
            }
            return false
        }
    }

    private fun removePendingSession(session: ListeningSessionRequest, serverId: String?) {
        synchronized(fileLock) {
            val cur = readSnapshot(serverId)
            val nextSessions = cur.pendingSessions.filterNot {
                it.id == session.id && it.durationSec <= session.durationSec
            }
            writeSnapshot(
                snapshot = cur.copy(pendingSessions = nextSessions),
                serverId = serverId,
                notifyQueueChanged = false,
            )
        }
    }

    suspend fun flushAll(
        apiClient: ApiClient,
        downloadStore: DownloadStore? = null,
        onBookmarksSynced: ((bookId: String, bookmarks: List<BookmarkDto>) -> Unit)? = null,
        onProgressSynced: ((bookId: String, response: UpsertProgressResponse) -> Unit)? = null,
    ): Int = flushAllDetailed(
        apiClient = apiClient,
        downloadStore = downloadStore,
        onBookmarksSynced = onBookmarksSynced,
        onProgressSynced = onProgressSynced,
    ).remaining

    suspend fun flushAllDetailed(
        apiClient: ApiClient,
        downloadStore: DownloadStore? = null,
        onBookmarksSynced: ((bookId: String, bookmarks: List<BookmarkDto>) -> Unit)? = null,
        onProgressSynced: ((bookId: String, response: UpsertProgressResponse) -> Unit)? = null,
    ): FlushOutcome = flushInternal(
        targetServerId = activeServerIdProvider?.invoke(),
        abortIfActiveServerChanges = activeServerIdProvider != null,
        apiClient = apiClient,
        downloadStore = downloadStore,
        onProgressSynced = onProgressSynced,
        onBookmarksSynced = onBookmarksSynced,
    )

    suspend fun flushForServer(
        serverId: String,
        apiClient: ApiClient,
        downloadStore: DownloadStore? = null,
        onBookmarksSynced: ((bookId: String, bookmarks: List<BookmarkDto>) -> Unit)? = null,
        onProgressSynced: ((bookId: String, response: UpsertProgressResponse) -> Unit)? = null,
    ): Int = flushForServerDetailed(
        serverId = serverId,
        apiClient = apiClient,
        downloadStore = downloadStore,
        onBookmarksSynced = onBookmarksSynced,
        onProgressSynced = onProgressSynced,
    ).remaining

    suspend fun flushForServerDetailed(
        serverId: String,
        apiClient: ApiClient,
        downloadStore: DownloadStore? = null,
        onBookmarksSynced: ((bookId: String, bookmarks: List<BookmarkDto>) -> Unit)? = null,
        onProgressSynced: ((bookId: String, response: UpsertProgressResponse) -> Unit)? = null,
    ): FlushOutcome = flushInternal(
        targetServerId = serverId,
        abortIfActiveServerChanges = false,
        apiClient = apiClient,
        downloadStore = downloadStore,
        onProgressSynced = onProgressSynced,
        onBookmarksSynced = onBookmarksSynced,
    )

    private suspend fun flushInternal(
        targetServerId: String?,
        abortIfActiveServerChanges: Boolean,
        apiClient: ApiClient,
        downloadStore: DownloadStore?,
        onProgressSynced: ((bookId: String, response: UpsertProgressResponse) -> Unit)?,
        onBookmarksSynced: ((bookId: String, bookmarks: List<BookmarkDto>) -> Unit)?,
    ): FlushOutcome = flushMutex.withLock {
        fun serverChanged(): Boolean =
            abortIfActiveServerChanges &&
                targetServerId != null &&
                activeServerIdProvider?.invoke() != targetServerId
        fun finishWith(authExpired: Boolean): FlushOutcome {
            val remaining = computePendingCount(targetServerId)
            if (targetServerId == null || targetServerId == activeServerIdProvider?.invoke()) {
                _pendingCountFlow.value = remaining
            }
            return FlushOutcome(remaining = remaining, authExpired = authExpired)
        }
        val initial = readSnapshot(targetServerId)

        for ((bookId, entry) in initial.pendingProgress) {
            if (serverChanged()) {
                return@withLock FlushOutcome(computePendingCount(targetServerId))
            }
            try {
                val result = apiClient.upsertProgress(bookId, entry.request)
                if (serverChanged()) {
                    return@withLock FlushOutcome(computePendingCount(targetServerId))
                }
                val removed = removePendingProgressIfUnchanged(bookId, entry.request.updatedAt, targetServerId)
                if (removed) {
                    downloadStore?.updateLocalBookProgressForServer(targetServerId, bookId, result.progress)
                }
                onProgressSynced?.invoke(bookId, result)
            } catch (e: AuthExpiredException) {
                Log.w("OfflineSyncStore", "Auth expired flushing progress for $bookId", e)
                return@withLock finishWith(authExpired = true)
            } catch (e: ApiHttpException) {
                if (serverChanged()) {
                    return@withLock FlushOutcome(computePendingCount(targetServerId))
                }
                if (e.statusCode == 400 && entry.request.trackId != null) {
                    try {
                        val fallbackPos = entry.request.overallPositionSec ?: entry.request.positionSec
                        val retryResult = apiClient.upsertProgress(
                            bookId,
                            entry.request.copy(trackId = null, positionSec = fallbackPos),
                        )
                        if (serverChanged()) {
                            return@withLock FlushOutcome(computePendingCount(targetServerId))
                        }
                        val removed = removePendingProgressIfUnchanged(bookId, entry.request.updatedAt, targetServerId)
                        if (removed) {
                            downloadStore?.updateLocalBookProgressForServer(targetServerId, bookId, retryResult.progress)
                        }
                        onProgressSynced?.invoke(bookId, retryResult)
                    } catch (retryAuth: AuthExpiredException) {
                        Log.w("OfflineSyncStore", "Auth expired retrying progress sync for $bookId", retryAuth)
                        return@withLock finishWith(authExpired = true)
                    } catch (retryErr: ApiHttpException) {
                        if (isPermanentHttpStatus(retryErr.statusCode)) {
                            removePendingProgressIfUnchanged(bookId, entry.request.updatedAt, targetServerId)
                        }
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Throwable) {
                        Log.w("OfflineSyncStore", "Transient error retrying progress sync for $bookId", e)
                    }
                } else if (isPermanentHttpStatus(e.statusCode)) {
                    removePendingProgressIfUnchanged(bookId, entry.request.updatedAt, targetServerId)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Throwable) {
                Log.w("OfflineSyncStore", "Transient error flushing progress for $bookId", e)
            }
        }

        for ((ebookId, entry) in initial.pendingReadingProgress) {
            if (serverChanged()) {
                return@withLock FlushOutcome(computePendingCount(targetServerId))
            }
            try {
                val res = apiClient.putReadingProgress(entry.bookId, entry.ebookId, entry.request)
                if (serverChanged()) {
                    return@withLock FlushOutcome(computePendingCount(targetServerId))
                }
                removePendingReadingProgressIfUnchanged(ebookId, entry.request.updatedAt, targetServerId)
                downloadStore?.updateLocalReadingProgress(
                    bookId = entry.bookId,
                    ebookId = entry.ebookId,
                    readingProgress = res.readingProgress,
                    serverId = targetServerId,
                )
            } catch (e: AuthExpiredException) {
                Log.w("OfflineSyncStore", "Auth expired flushing reading progress for ${entry.bookId}/${entry.ebookId}", e)
                return@withLock finishWith(authExpired = true)
            } catch (e: ApiHttpException) {
                if (serverChanged()) {
                    return@withLock FlushOutcome(computePendingCount(targetServerId))
                }
                if (isPermanentHttpStatus(e.statusCode)) {
                    removePendingReadingProgressIfUnchanged(ebookId, entry.request.updatedAt, targetServerId)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Throwable) {
                Log.w("OfflineSyncStore", "Transient error flushing reading progress for ${entry.bookId}/${entry.ebookId}", e)
            }
        }

        for (session in initial.pendingSessions) {
            if (serverChanged()) {
                return@withLock FlushOutcome(computePendingCount(targetServerId))
            }
            try {
                apiClient.putListeningSession(session)
                if (serverChanged()) {
                    return@withLock FlushOutcome(computePendingCount(targetServerId))
                }
                removePendingSession(session, targetServerId)
            } catch (e: AuthExpiredException) {
                Log.w("OfflineSyncStore", "Auth expired flushing listening session", e)
                return@withLock finishWith(authExpired = true)
            } catch (e: ApiHttpException) {
                if (serverChanged()) {
                    return@withLock FlushOutcome(computePendingCount(targetServerId))
                }
                if (isPermanentHttpStatus(e.statusCode)) {
                    removePendingSession(session, targetServerId)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Throwable) {
                Log.w("OfflineSyncStore", "Transient error flushing listening session", e)
            }
        }

        val pendingPrefs = initial.pendingPreferences
        if (pendingPrefs != null) {
            if (serverChanged()) {
                return@withLock FlushOutcome(computePendingCount(targetServerId))
            }
            try {
                apiClient.updatePreferences(pendingPrefs)
                if (serverChanged()) {
                    return@withLock FlushOutcome(computePendingCount(targetServerId))
                }
                clearPendingPreferencesIfUnchanged(pendingPrefs, targetServerId)
            } catch (e: AuthExpiredException) {
                Log.w("OfflineSyncStore", "Auth expired flushing preferences", e)
                return@withLock finishWith(authExpired = true)
            } catch (e: ApiHttpException) {
                if (serverChanged()) {
                    return@withLock FlushOutcome(computePendingCount(targetServerId))
                }
                if (isPermanentHttpStatus(e.statusCode)) {
                    clearPendingPreferencesIfUnchanged(pendingPrefs, targetServerId)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Throwable) {
                Log.w("OfflineSyncStore", "Transient error flushing preferences", e)
            }
        }

        val tempBookmarkIdMap = mutableMapOf<String, String>()
        val activeLocalCreates = initial.pendingBookmarks
            .filter { it.op == "create" }
            .mapTo(mutableSetOf()) { it.bookmarkId }
        val syncedBookmarkBooks = mutableSetOf<String>()
        for (op in initial.pendingBookmarks) {
            if (serverChanged()) {
                return@withLock FlushOutcome(computePendingCount(targetServerId))
            }
            try {
                when (op.op) {
                    "create" -> {
                        synchronized(fileLock) {
                            inFlightCreateBookmarkOpId = op.id
                        }
                        val created = try {
                            try {
                                apiClient.createBookmark(
                                    bookId = op.bookId,
                                    trackId = op.trackId,
                                    positionSec = op.positionSec ?: 0.0,
                                    title = op.title,
                                    timeSec = op.timeSec,
                                )
                            } catch (e: ApiHttpException) {
                                if (e.statusCode == 400 && op.trackId != null && op.timeSec != null) {
                                    apiClient.createBookmark(
                                        bookId = op.bookId,
                                        trackId = null,
                                        positionSec = op.positionSec ?: 0.0,
                                        title = op.title,
                                        timeSec = op.timeSec,
                                    )
                                } else {
                                    throw e
                                }
                            }
                        } finally {
                            synchronized(fileLock) {
                                if (inFlightCreateBookmarkOpId == op.id) {
                                    inFlightCreateBookmarkOpId = null
                                }
                            }
                        }
                        if (serverChanged()) {
                            return@withLock FlushOutcome(computePendingCount(targetServerId))
                        }
                        tempBookmarkIdMap[op.bookmarkId] = created.id
                        activeLocalCreates.remove(op.bookmarkId)
                        removePendingBookmarkOp(op.id, targetServerId, op.bookmarkId to created.id)
                        syncedBookmarkBooks.add(op.bookId)
                    }
                    "update" -> {
                        val resolvedId = tempBookmarkIdMap[op.bookmarkId] ?: op.bookmarkId
                        if (resolvedId.startsWith("local-bm-")) {
                            if (resolvedId !in activeLocalCreates) {
                                // Orphaned update whose create was permanently dropped: remove to avoid infinite retry
                                removePendingBookmarkOp(op.id, targetServerId)
                            }
                            continue
                        }
                        apiClient.updateBookmark(op.bookId, resolvedId, op.title.orEmpty())
                        if (serverChanged()) {
                            return@withLock FlushOutcome(computePendingCount(targetServerId))
                        }
                        removePendingBookmarkOp(op.id, targetServerId)
                        syncedBookmarkBooks.add(op.bookId)
                    }
                    "delete" -> {
                        val resolvedId = tempBookmarkIdMap[op.bookmarkId] ?: op.bookmarkId
                        if (resolvedId.startsWith("local-bm-")) {
                            if (resolvedId !in activeLocalCreates) {
                                // Only discard orphaned deletes whose create was permanently dropped;
                                // if create transiently failed and is still pending, keep the delete queued.
                                removePendingBookmarkOp(op.id, targetServerId)
                            }
                        } else {
                            apiClient.deleteBookmark(op.bookId, resolvedId)
                            if (serverChanged()) {
                                return@withLock FlushOutcome(computePendingCount(targetServerId))
                            }
                            removePendingBookmarkOp(op.id, targetServerId)
                            syncedBookmarkBooks.add(op.bookId)
                        }
                    }
                    else -> removePendingBookmarkOp(op.id, targetServerId)
                }
            } catch (e: AuthExpiredException) {
                Log.w("OfflineSyncStore", "Auth expired flushing bookmark op ${op.op} for ${op.bookId}", e)
                return@withLock finishWith(authExpired = true)
            } catch (e: ApiHttpException) {
                if (serverChanged()) {
                    return@withLock FlushOutcome(computePendingCount(targetServerId))
                }
                if (isPermanentHttpStatus(e.statusCode)) {
                    if (op.op == "create") {
                        activeLocalCreates.remove(op.bookmarkId)
                    }
                    removePendingBookmarkOp(op.id, targetServerId)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Throwable) {
                Log.w("OfflineSyncStore", "Transient error flushing bookmark op ${op.op} for ${op.bookId}", e)
            }
        }

        for (bookId in syncedBookmarkBooks) {
            if (serverChanged()) break
            if (readSnapshot(targetServerId).pendingBookmarks.any { it.bookId == bookId }) {
                continue
            }
            val freshBookmarks = suspendRunCatching { apiClient.getBookmarks(bookId) }.getOrNull()
            if (freshBookmarks != null && !readSnapshot(targetServerId).pendingBookmarks.any { it.bookId == bookId }) {
                downloadStore?.updateLocalBookBookmarksForServer(targetServerId, bookId, freshBookmarks)
                onBookmarksSynced?.invoke(bookId, freshBookmarks)
            }
        }

        finishWith(authExpired = false)
    }

    companion object {
        fun reconcileProgress(
            serverProgress: ProgressDto?,
            pending: PendingProgressEntry?,
        ): ProgressDto? {
            if (pending == null) return serverProgress
            if (serverProgress == null) {
                return ProgressDto(
                    bookId = pending.bookId,
                    trackId = pending.request.trackId,
                    positionSec = pending.request.positionSec,
                    isFinished = pending.request.isFinished,
                    finishedAt = if (pending.request.isFinished) pending.request.updatedAt else null,
                    clientUpdatedAt = pending.request.updatedAt,
                    serverUpdatedAt = pending.request.updatedAt,
                )
            }
            val pendingInstant = parseIsoInstant(pending.request.updatedAt)
            val serverIso = serverProgress.clientUpdatedAt.ifBlank { serverProgress.serverUpdatedAt }
            val serverInstant = parseIsoInstant(serverIso)
            if (pendingInstant != null && (serverInstant == null || !pendingInstant.isBefore(serverInstant))) {
                return serverProgress.copy(
                    trackId = pending.request.trackId,
                    positionSec = pending.request.positionSec,
                    overallPositionSec = pending.request.overallPositionSec,
                    isFinished = pending.request.isFinished,
                    finishedAt = if (pending.request.isFinished) {
                        serverProgress.finishedAt ?: pending.request.updatedAt
                    } else {
                        null
                    },
                    clientUpdatedAt = pending.request.updatedAt,
                )
            }
            return serverProgress
        }

        private fun parseIsoInstant(raw: String): Instant? =
            runCatching { OffsetDateTime.parse(raw).toInstant() }
                .getOrElse { runCatching { Instant.parse(raw) }.getOrNull() }

        internal fun isTimestampNewerOrEqual(candidate: String, existing: String): Boolean {
            val candidateInstant = parseIsoInstant(candidate)
            val existingInstant = parseIsoInstant(existing)
            return if (candidateInstant != null && existingInstant != null) {
                !candidateInstant.isBefore(existingInstant)
            } else {
                candidate >= existing
            }
        }
    }
}

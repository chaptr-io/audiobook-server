package com.audiobookserver.app.data

import java.io.File
import java.time.Instant
import java.time.OffsetDateTime
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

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
    private val flusher = OfflineSyncFlusher(this)

    @Volatile
    private var cachedQueue: CachedQueue? = null

    private val _pendingCountFlow = MutableStateFlow(0)
    val pendingCountFlow: StateFlow<Int> = _pendingCountFlow.asStateFlow()

    private fun sanitizeId(id: String): String = ServerRegistryHelper.sanitizeServerId(id)

    private fun queueFileFor(serverId: String? = activeServerIdProvider?.invoke()): File {
        if (serverId == null) return storagePath
        val safeId = sanitizeId(serverId)
        return File(storagePath, "queue_$safeId.json")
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

    private fun countItems(snap: OfflineSyncQueueSnapshot): Int = snap.pendingProgress.size +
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

    private fun computePendingCount(serverId: String? = activeServerIdProvider?.invoke()): Int = countItems(readSnapshot(serverId))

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

    fun getPendingProgress(bookId: String, serverId: String? = activeServerIdProvider?.invoke()): PendingProgressEntry? = readSnapshot(serverId).pendingProgress[bookId]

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

    fun hasPendingBookmarksForBook(bookId: String): Boolean = readSnapshot().pendingBookmarks.any { it.bookId == bookId }

    internal fun activeServerId(): String? = activeServerIdProvider?.invoke()

    internal fun readQueueSnapshot(serverId: String?): OfflineSyncQueueSnapshot = readSnapshot(serverId)

    internal fun computePendingCountFor(serverId: String?): Int = computePendingCount(serverId)

    internal fun updatePendingCountIfActive(serverId: String?, count: Int) {
        if (serverId == null || serverId == activeServerIdProvider?.invoke()) {
            _pendingCountFlow.value = count
        }
    }

    internal fun setInFlightCreateBookmarkOpId(opId: String?) {
        synchronized(fileLock) {
            inFlightCreateBookmarkOpId = opId
        }
    }

    internal fun clearInFlightCreateBookmarkOpIdIfMatches(opId: String) {
        synchronized(fileLock) {
            if (inFlightCreateBookmarkOpId == opId) {
                inFlightCreateBookmarkOpId = null
            }
        }
    }

    internal fun removePendingBookmarkOp(opId: String, serverId: String?, rewriteTempId: Pair<String, String>? = null) {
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

    internal fun clearPendingPreferencesIfUnchanged(expected: PlayerPreferencesDto, serverId: String?) {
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

    internal fun removePendingProgressIfUnchanged(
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

    internal fun removePendingSession(session: ListeningSessionRequest, serverId: String?) {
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
    ): FlushOutcome = flusher.flush(
        targetServerId = activeServerIdProvider?.invoke(),
        abortIfActiveServerChanges = activeServerIdProvider != null,
        apiClient = apiClient,
        downloadStore = downloadStore,
        onProgressSynced = onProgressSynced,
        onBookmarksSynced = onBookmarksSynced,
    )

    suspend fun flushForServerDetailed(
        serverId: String,
        apiClient: ApiClient,
        downloadStore: DownloadStore? = null,
        onBookmarksSynced: ((bookId: String, bookmarks: List<BookmarkDto>) -> Unit)? = null,
        onProgressSynced: ((bookId: String, response: UpsertProgressResponse) -> Unit)? = null,
    ): FlushOutcome = flusher.flush(
        targetServerId = serverId,
        abortIfActiveServerChanges = false,
        apiClient = apiClient,
        downloadStore = downloadStore,
        onProgressSynced = onProgressSynced,
        onBookmarksSynced = onBookmarksSynced,
    )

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

        private fun parseIsoInstant(raw: String): Instant? = runCatching { OffsetDateTime.parse(raw).toInstant() }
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

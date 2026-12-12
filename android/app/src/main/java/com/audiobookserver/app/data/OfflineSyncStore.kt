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

class OfflineSyncStore(
    private val storagePath: File,
    private val activeServerIdProvider: (() -> String)? = null,
    private val onQueueChanged: ((pendingCount: Int) -> Unit)? = null,
) {
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }
    private val fileLock = Any()
    private val flushMutex = Mutex()
    private var cachedQueueFile: File? = null
    private var cachedSnapshot: OfflineSyncQueueSnapshot? = null

    private val _pendingCountFlow = MutableStateFlow(0)
    val pendingCountFlow: StateFlow<Int> = _pendingCountFlow.asStateFlow()

    private fun sanitizeId(id: String): String = ServerRegistryHelper.sanitizeServerId(id)

    private fun queueFileFor(serverId: String? = activeServerIdProvider?.invoke()): File {
        if (serverId == null) return storagePath
        val safeId = sanitizeId(serverId)
        return File(storagePath, "queue_${safeId}.json")
    }

    fun deleteForServer(serverId: String) {
        synchronized(fileLock) {
            val targetFile = queueFileFor(serverId)
            targetFile.delete()
            if (cachedQueueFile == targetFile) {
                cachedQueueFile = null
                cachedSnapshot = null
            }
            if (activeServerIdProvider == null || sanitizeId(activeServerIdProvider.invoke()) == sanitizeId(serverId)) {
                _pendingCountFlow.value = 0
            }
        }
    }

    fun refreshPendingCount(): Int {
        synchronized(fileLock) {
            cachedQueueFile = null
            cachedSnapshot = null
        }
        val count = computePendingCount()
        _pendingCountFlow.value = count
        return count
    }

    fun hasAnyServerPendingItems(): Boolean = listServerIdsWithPendingItems().isNotEmpty()

    fun listServerIdsWithPendingItems(): List<String> {
        synchronized(fileLock) {
            val files = storagePath.listFiles { f -> f.isFile && f.name.startsWith("queue_") && f.name.endsWith(".json") }
                ?: return emptyList()
            return files.mapNotNull { file ->
                val snap = runCatching {
                    json.decodeFromString<OfflineSyncQueueSnapshot>(file.readText())
                }.getOrNull() ?: return@mapNotNull null
                val hasItems = snap.pendingProgress.isNotEmpty() ||
                    snap.pendingSessions.isNotEmpty() ||
                    snap.pendingPreferences != null
                if (!hasItems) return@mapNotNull null
                file.name.removePrefix("queue_").removeSuffix(".json")
            }
        }
    }

    private fun readSnapshot(): OfflineSyncQueueSnapshot {
        synchronized(fileLock) {
            val queueFile = queueFileFor()
            val cached = cachedSnapshot
            if (cached != null && cachedQueueFile == queueFile) {
                return cached
            }
            val loaded = if (!queueFile.exists()) {
                OfflineSyncQueueSnapshot()
            } else {
                runCatching {
                    json.decodeFromString<OfflineSyncQueueSnapshot>(queueFile.readText())
                }.getOrElse { OfflineSyncQueueSnapshot() }
            }
            cachedQueueFile = queueFile
            cachedSnapshot = loaded
            return loaded
        }
    }

    private fun writeSnapshot(snapshot: OfflineSyncQueueSnapshot) {
        synchronized(fileLock) {
            val queueFile = queueFileFor()
            queueFile.parentFile?.mkdirs()
            val tmp = File(queueFile.parentFile, "${queueFile.name}.tmp")
            tmp.writeText(json.encodeToString(snapshot))
            if (!tmp.renameTo(queueFile)) {
                tmp.copyTo(queueFile, overwrite = true)
                tmp.delete()
            }
            cachedQueueFile = queueFile
            cachedSnapshot = snapshot
            val count = snapshot.pendingProgress.size +
                snapshot.pendingSessions.size +
                if (snapshot.pendingPreferences != null) 1 else 0
            _pendingCountFlow.value = count
            if (count > 0) {
                onQueueChanged?.invoke(count)
            }
        }
    }

    private fun computePendingCount(): Int {
        val snap = readSnapshot()
        return snap.pendingProgress.size +
            snap.pendingSessions.size +
            if (snap.pendingPreferences != null) 1 else 0
    }

    fun pendingCount(): Int = _pendingCountFlow.value

    fun recordProgress(bookId: String, request: UpsertProgressRequest) {
        synchronized(fileLock) {
            val snap = readSnapshot()
            val existing = snap.pendingProgress[bookId]
            val isNewerOrEqual = existing == null || isTimestampNewerOrEqual(
                candidate = request.updatedAt,
                existing = existing.request.updatedAt,
            )
            if (isNewerOrEqual) {
                val nextMap = snap.pendingProgress.toMutableMap()
                nextMap[bookId] = PendingProgressEntry(bookId = bookId, request = request)
                writeSnapshot(snap.copy(pendingProgress = nextMap))
            }
        }
    }

    fun getPendingProgress(bookId: String): PendingProgressEntry? {
        return readSnapshot().pendingProgress[bookId]
    }

    fun removePendingProgress(bookIds: Set<String>) {
        if (bookIds.isEmpty()) return
        synchronized(fileLock) {
            val cur = readSnapshot()
            val nextMap = cur.pendingProgress.filterKeys { it !in bookIds }
            if (nextMap.size != cur.pendingProgress.size) {
                writeSnapshot(cur.copy(pendingProgress = nextMap))
            }
        }
    }

    fun recordSession(request: ListeningSessionRequest) {
        synchronized(fileLock) {
            val snap = readSnapshot()
            val filtered = snap.pendingSessions.filterNot { it.id == request.id }
            writeSnapshot(snap.copy(pendingSessions = filtered + request))
        }
    }

    fun recordPreferences(preferences: PlayerPreferencesDto) {
        synchronized(fileLock) {
            val snap = readSnapshot()
            writeSnapshot(snap.copy(pendingPreferences = preferences))
        }
    }

    fun getPendingPreferences(): PlayerPreferencesDto? = readSnapshot().pendingPreferences

    private fun clearPendingPreferencesIfUnchanged(expected: PlayerPreferencesDto) {
        synchronized(fileLock) {
            val cur = readSnapshot()
            if (cur.pendingPreferences == expected) {
                writeSnapshot(cur.copy(pendingPreferences = null))
            }
        }
    }

    private fun isPermanentHttpStatus(code: Int): Boolean =
        code == 400 || code == 404 || code == 410 || code == 422

    private fun removePendingProgressIfUnchanged(bookId: String, expectedUpdatedAt: String) {
        synchronized(fileLock) {
            val cur = readSnapshot()
            val latest = cur.pendingProgress[bookId]
            if (latest != null && isTimestampNewerOrEqual(expectedUpdatedAt, latest.request.updatedAt)) {
                val nextMap = cur.pendingProgress.toMutableMap()
                nextMap.remove(bookId)
                writeSnapshot(cur.copy(pendingProgress = nextMap))
            }
        }
    }

    private fun removePendingSession(session: ListeningSessionRequest) {
        synchronized(fileLock) {
            val cur = readSnapshot()
            val nextSessions = cur.pendingSessions.filterNot {
                it.id == session.id && it.durationSec <= session.durationSec
            }
            writeSnapshot(cur.copy(pendingSessions = nextSessions))
        }
    }

    suspend fun flushAll(
        apiClient: ApiClient,
        downloadStore: DownloadStore? = null,
        onProgressSynced: ((bookId: String, response: UpsertProgressResponse) -> Unit)? = null,
    ): Int = flushMutex.withLock {
        val serverIdAtStart = activeServerIdProvider?.invoke()
        fun serverChanged(): Boolean =
            serverIdAtStart != null && activeServerIdProvider.invoke() != serverIdAtStart
        val initial = readSnapshot()

        for ((bookId, entry) in initial.pendingProgress) {
            if (serverChanged()) {
                return@withLock computePendingCount()
            }
            try {
                val result = apiClient.upsertProgress(bookId, entry.request)
                if (serverChanged()) {
                    return@withLock computePendingCount()
                }
                removePendingProgressIfUnchanged(bookId, entry.request.updatedAt)
                downloadStore?.updateLocalBookProgress(bookId, result.progress)
                onProgressSynced?.invoke(bookId, result)
            } catch (e: ApiHttpException) {
                if (serverChanged()) {
                    return@withLock computePendingCount()
                }
                if (e.statusCode == 400 && entry.request.trackId != null) {
                    try {
                        val retryResult = apiClient.upsertProgress(
                            bookId,
                            entry.request.copy(trackId = null),
                        )
                        if (serverChanged()) {
                            return@withLock computePendingCount()
                        }
                        removePendingProgressIfUnchanged(bookId, entry.request.updatedAt)
                        downloadStore?.updateLocalBookProgress(bookId, retryResult.progress)
                        onProgressSynced?.invoke(bookId, retryResult)
                    } catch (retryErr: ApiHttpException) {
                        if (isPermanentHttpStatus(retryErr.statusCode)) {
                            removePendingProgressIfUnchanged(bookId, entry.request.updatedAt)
                        }
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Throwable) {
                        Log.w("OfflineSyncStore", "Transient error retrying progress sync for $bookId", e)
                    }
                } else if (isPermanentHttpStatus(e.statusCode)) {
                    removePendingProgressIfUnchanged(bookId, entry.request.updatedAt)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Throwable) {
                Log.w("OfflineSyncStore", "Transient error flushing progress for $bookId", e)
            }
        }

        for (session in initial.pendingSessions) {
            if (serverChanged()) {
                return@withLock computePendingCount()
            }
            try {
                apiClient.putListeningSession(session)
                if (serverChanged()) {
                    return@withLock computePendingCount()
                }
                removePendingSession(session)
            } catch (e: ApiHttpException) {
                if (serverChanged()) {
                    return@withLock computePendingCount()
                }
                if (isPermanentHttpStatus(e.statusCode)) {
                    removePendingSession(session)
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
                return@withLock computePendingCount()
            }
            try {
                apiClient.updatePreferences(pendingPrefs)
                if (serverChanged()) {
                    return@withLock computePendingCount()
                }
                clearPendingPreferencesIfUnchanged(pendingPrefs)
            } catch (e: ApiHttpException) {
                if (serverChanged()) {
                    return@withLock computePendingCount()
                }
                if (isPermanentHttpStatus(e.statusCode)) {
                    clearPendingPreferencesIfUnchanged(pendingPrefs)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Throwable) {
                Log.w("OfflineSyncStore", "Transient error flushing preferences", e)
            }
        }

        refreshPendingCount()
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
                    isFinished = pending.request.isFinished,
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

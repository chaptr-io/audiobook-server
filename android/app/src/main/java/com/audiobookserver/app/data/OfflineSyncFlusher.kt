package com.audiobookserver.app.data

import android.util.Log
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

internal fun isPermanentSyncHttpStatus(code: Int): Boolean = code == 400 || code == 404 || code == 410 || code == 422

internal class OfflineSyncFlusher(
    private val store: OfflineSyncStore,
) {
    private val flushMutex = Mutex()

    private class FlushContext(
        val store: OfflineSyncStore,
        val targetServerId: String?,
        val abortIfActiveServerChanges: Boolean,
        val apiClient: ApiClient,
        val downloadStore: DownloadStore?,
        val onProgressSynced: ((bookId: String, response: UpsertProgressResponse) -> Unit)?,
        val onBookmarksSynced: ((bookId: String, bookmarks: List<BookmarkDto>) -> Unit)?,
    ) {
        fun serverChanged(): Boolean = abortIfActiveServerChanges &&
            targetServerId != null &&
            store.activeServerId() != targetServerId

        fun abortedOutcome(): FlushOutcome = FlushOutcome(store.computePendingCountFor(targetServerId))

        fun finishWith(authExpired: Boolean): FlushOutcome {
            val remaining = store.computePendingCountFor(targetServerId)
            store.updatePendingCountIfActive(targetServerId, remaining)
            return FlushOutcome(remaining = remaining, authExpired = authExpired)
        }
    }

    private data class BookmarkFlushResult(
        val earlyExit: FlushOutcome?,
        val syncedBookIds: Set<String>,
    )

    suspend fun flush(
        targetServerId: String?,
        abortIfActiveServerChanges: Boolean,
        apiClient: ApiClient,
        downloadStore: DownloadStore?,
        onProgressSynced: ((bookId: String, response: UpsertProgressResponse) -> Unit)?,
        onBookmarksSynced: ((bookId: String, bookmarks: List<BookmarkDto>) -> Unit)?,
    ): FlushOutcome = flushMutex.withLock {
        val ctx = FlushContext(
            store = store,
            targetServerId = targetServerId,
            abortIfActiveServerChanges = abortIfActiveServerChanges,
            apiClient = apiClient,
            downloadStore = downloadStore,
            onProgressSynced = onProgressSynced,
            onBookmarksSynced = onBookmarksSynced,
        )
        val initial = store.readQueueSnapshot(targetServerId)

        flushPendingProgress(ctx, initial.pendingProgress)?.let { return@withLock it }
        flushPendingReadingProgress(ctx, initial.pendingReadingProgress)?.let { return@withLock it }
        flushPendingSessions(ctx, initial.pendingSessions)?.let { return@withLock it }
        flushPendingPreferences(ctx, initial.pendingPreferences)?.let { return@withLock it }

        val bookmarkResult = flushPendingBookmarks(ctx, initial.pendingBookmarks)
        bookmarkResult.earlyExit?.let { return@withLock it }

        refreshSyncedBookmarks(ctx, bookmarkResult.syncedBookIds)
        ctx.finishWith(authExpired = false)
    }

    private suspend fun runFlushStep(
        ctx: FlushContext,
        authExpiredMessage: String,
        transientMessage: String,
        onHttpError: suspend (ApiHttpException) -> FlushOutcome?,
        block: suspend () -> FlushOutcome?,
    ): FlushOutcome? {
        if (ctx.serverChanged()) return ctx.abortedOutcome()
        return try {
            block()
        } catch (e: AuthExpiredException) {
            Log.w(TAG, authExpiredMessage, e)
            ctx.finishWith(authExpired = true)
        } catch (e: ApiHttpException) {
            if (ctx.serverChanged()) return ctx.abortedOutcome()
            onHttpError(e)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Throwable) {
            Log.w(TAG, transientMessage, e)
            null
        }
    }

    private suspend fun flushPendingProgress(
        ctx: FlushContext,
        entries: Map<String, PendingProgressEntry>,
    ): FlushOutcome? {
        for ((bookId, entry) in entries) {
            val earlyExit = runFlushStep(
                ctx = ctx,
                authExpiredMessage = "Auth expired flushing progress for $bookId",
                transientMessage = "Transient error flushing progress for $bookId",
                onHttpError = { err ->
                    handleProgressHttpError(ctx, bookId, entry, err)
                },
            ) {
                val result = ctx.apiClient.upsertProgress(bookId, entry.request)
                if (ctx.serverChanged()) return@runFlushStep ctx.abortedOutcome()
                applyProgressSuccess(ctx, bookId, entry.request.updatedAt, result)
                null
            }
            if (earlyExit != null) return earlyExit
        }
        return null
    }

    private suspend fun handleProgressHttpError(
        ctx: FlushContext,
        bookId: String,
        entry: PendingProgressEntry,
        error: ApiHttpException,
    ): FlushOutcome? {
        if (error.statusCode == 400 && entry.request.trackId != null) {
            return runFlushStep(
                ctx = ctx,
                authExpiredMessage = "Auth expired retrying progress sync for $bookId",
                transientMessage = "Transient error retrying progress sync for $bookId",
                onHttpError = { retryErr ->
                    if (isPermanentSyncHttpStatus(retryErr.statusCode)) {
                        store.removePendingProgressIfUnchanged(bookId, entry.request.updatedAt, ctx.targetServerId)
                    }
                    null
                },
            ) {
                val fallbackPos = entry.request.overallPositionSec ?: entry.request.positionSec
                val retryResult = ctx.apiClient.upsertProgress(
                    bookId,
                    entry.request.copy(trackId = null, positionSec = fallbackPos),
                )
                if (ctx.serverChanged()) return@runFlushStep ctx.abortedOutcome()
                applyProgressSuccess(ctx, bookId, entry.request.updatedAt, retryResult)
                null
            }
        }
        if (isPermanentSyncHttpStatus(error.statusCode)) {
            store.removePendingProgressIfUnchanged(bookId, entry.request.updatedAt, ctx.targetServerId)
        }
        return null
    }

    private fun applyProgressSuccess(
        ctx: FlushContext,
        bookId: String,
        expectedUpdatedAt: String,
        result: UpsertProgressResponse,
    ) {
        val removed = store.removePendingProgressIfUnchanged(bookId, expectedUpdatedAt, ctx.targetServerId)
        if (removed) {
            ctx.downloadStore?.updateLocalBookProgressForServer(ctx.targetServerId, bookId, result.progress)
        }
        ctx.onProgressSynced?.invoke(bookId, result)
    }

    private suspend fun flushPendingReadingProgress(
        ctx: FlushContext,
        entries: Map<String, PendingReadingProgressEntry>,
    ): FlushOutcome? {
        for ((ebookId, entry) in entries) {
            val earlyExit = runFlushStep(
                ctx = ctx,
                authExpiredMessage = "Auth expired flushing reading progress for ${entry.bookId}/${entry.ebookId}",
                transientMessage = "Transient error flushing reading progress for ${entry.bookId}/${entry.ebookId}",
                onHttpError = { err ->
                    if (isPermanentSyncHttpStatus(err.statusCode)) {
                        store.removePendingReadingProgressIfUnchanged(
                            ebookId,
                            entry.request.updatedAt,
                            ctx.targetServerId,
                        )
                    }
                    null
                },
            ) {
                val res = ctx.apiClient.putReadingProgress(entry.bookId, entry.ebookId, entry.request)
                if (ctx.serverChanged()) return@runFlushStep ctx.abortedOutcome()
                store.removePendingReadingProgressIfUnchanged(
                    ebookId,
                    entry.request.updatedAt,
                    ctx.targetServerId,
                )
                ctx.downloadStore?.updateLocalReadingProgress(
                    bookId = entry.bookId,
                    ebookId = entry.ebookId,
                    readingProgress = res.readingProgress,
                    serverId = ctx.targetServerId,
                )
                null
            }
            if (earlyExit != null) return earlyExit
        }
        return null
    }

    private suspend fun flushPendingSessions(
        ctx: FlushContext,
        sessions: List<ListeningSessionRequest>,
    ): FlushOutcome? {
        for (session in sessions) {
            val earlyExit = runFlushStep(
                ctx = ctx,
                authExpiredMessage = "Auth expired flushing listening session",
                transientMessage = "Transient error flushing listening session",
                onHttpError = { err ->
                    if (isPermanentSyncHttpStatus(err.statusCode)) {
                        store.removePendingSession(session, ctx.targetServerId)
                    }
                    null
                },
            ) {
                ctx.apiClient.putListeningSession(session)
                if (ctx.serverChanged()) return@runFlushStep ctx.abortedOutcome()
                store.removePendingSession(session, ctx.targetServerId)
                null
            }
            if (earlyExit != null) return earlyExit
        }
        return null
    }

    private suspend fun flushPendingPreferences(
        ctx: FlushContext,
        pendingPrefs: PlayerPreferencesDto?,
    ): FlushOutcome? {
        if (pendingPrefs == null) return null
        return runFlushStep(
            ctx = ctx,
            authExpiredMessage = "Auth expired flushing preferences",
            transientMessage = "Transient error flushing preferences",
            onHttpError = { err ->
                if (isPermanentSyncHttpStatus(err.statusCode)) {
                    store.clearPendingPreferencesIfUnchanged(pendingPrefs, ctx.targetServerId)
                }
                null
            },
        ) {
            ctx.apiClient.updatePreferences(pendingPrefs)
            if (ctx.serverChanged()) return@runFlushStep ctx.abortedOutcome()
            store.clearPendingPreferencesIfUnchanged(pendingPrefs, ctx.targetServerId)
            null
        }
    }

    private suspend fun flushPendingBookmarks(
        ctx: FlushContext,
        ops: List<PendingBookmarkOp>,
    ): BookmarkFlushResult {
        val tempBookmarkIdMap = mutableMapOf<String, String>()
        val activeLocalCreates = ops
            .filter { it.op == "create" }
            .mapTo(mutableSetOf()) { it.bookmarkId }
        val syncedBookmarkBooks = mutableSetOf<String>()

        for (op in ops) {
            val earlyExit = runFlushStep(
                ctx = ctx,
                authExpiredMessage = "Auth expired flushing bookmark op ${op.op} for ${op.bookId}",
                transientMessage = "Transient error flushing bookmark op ${op.op} for ${op.bookId}",
                onHttpError = { err ->
                    if (isPermanentSyncHttpStatus(err.statusCode)) {
                        if (op.op == "create") {
                            activeLocalCreates.remove(op.bookmarkId)
                        }
                        store.removePendingBookmarkOp(op.id, ctx.targetServerId)
                    }
                    null
                },
            ) {
                executeBookmarkOp(ctx, op, tempBookmarkIdMap, activeLocalCreates, syncedBookmarkBooks)
            }
            if (earlyExit != null) {
                return BookmarkFlushResult(earlyExit = earlyExit, syncedBookIds = syncedBookmarkBooks)
            }
        }

        return BookmarkFlushResult(earlyExit = null, syncedBookIds = syncedBookmarkBooks)
    }

    private suspend fun executeBookmarkOp(
        ctx: FlushContext,
        op: PendingBookmarkOp,
        tempBookmarkIdMap: MutableMap<String, String>,
        activeLocalCreates: MutableSet<String>,
        syncedBookmarkBooks: MutableSet<String>,
    ): FlushOutcome? {
        when (op.op) {
            "create" -> {
                store.setInFlightCreateBookmarkOpId(op.id)
                val created = try {
                    createBookmarkWithTrackFallback(ctx.apiClient, op)
                } finally {
                    store.clearInFlightCreateBookmarkOpIdIfMatches(op.id)
                }
                if (ctx.serverChanged()) return ctx.abortedOutcome()
                tempBookmarkIdMap[op.bookmarkId] = created.id
                activeLocalCreates.remove(op.bookmarkId)
                store.removePendingBookmarkOp(op.id, ctx.targetServerId, op.bookmarkId to created.id)
                syncedBookmarkBooks.add(op.bookId)
            }

            "update" -> {
                val resolvedId = tempBookmarkIdMap[op.bookmarkId] ?: op.bookmarkId
                if (resolvedId.startsWith("local-bm-")) {
                    if (resolvedId !in activeLocalCreates) {
                        store.removePendingBookmarkOp(op.id, ctx.targetServerId)
                    }
                    return null
                }
                ctx.apiClient.updateBookmark(op.bookId, resolvedId, op.title.orEmpty())
                if (ctx.serverChanged()) return ctx.abortedOutcome()
                store.removePendingBookmarkOp(op.id, ctx.targetServerId)
                syncedBookmarkBooks.add(op.bookId)
            }

            "delete" -> {
                val resolvedId = tempBookmarkIdMap[op.bookmarkId] ?: op.bookmarkId
                if (resolvedId.startsWith("local-bm-")) {
                    if (resolvedId !in activeLocalCreates) {
                        store.removePendingBookmarkOp(op.id, ctx.targetServerId)
                    }
                } else {
                    ctx.apiClient.deleteBookmark(op.bookId, resolvedId)
                    if (ctx.serverChanged()) return ctx.abortedOutcome()
                    store.removePendingBookmarkOp(op.id, ctx.targetServerId)
                    syncedBookmarkBooks.add(op.bookId)
                }
            }

            else -> store.removePendingBookmarkOp(op.id, ctx.targetServerId)
        }
        return null
    }

    private suspend fun createBookmarkWithTrackFallback(
        apiClient: ApiClient,
        op: PendingBookmarkOp,
    ): BookmarkDto = try {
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

    private suspend fun refreshSyncedBookmarks(
        ctx: FlushContext,
        syncedBookmarkBooks: Set<String>,
    ) {
        for (bookId in syncedBookmarkBooks) {
            if (ctx.serverChanged()) break
            if (!store.readQueueSnapshot(ctx.targetServerId).pendingBookmarks.any { it.bookId == bookId }) {
                val freshBookmarks = suspendRunCatching { ctx.apiClient.getBookmarks(bookId) }.getOrNull()
                if (freshBookmarks != null && !store.readQueueSnapshot(ctx.targetServerId).pendingBookmarks.any { it.bookId == bookId }) {
                    ctx.downloadStore?.updateLocalBookBookmarksForServer(ctx.targetServerId, bookId, freshBookmarks)
                    ctx.onBookmarksSynced?.invoke(bookId, freshBookmarks)
                }
            }
        }
    }

    companion object {
        private const val TAG = "OfflineSyncStore"
    }
}

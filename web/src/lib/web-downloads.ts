import type { BookDetail, PlayerPreferences, Progress } from '../types/api';
import { api } from './api';
import { ApiError } from './api/client';
import { buildCoverUrl } from './cover-url';
import {
  compareTracksForUpdate,
  getSyncErrorStatus,
  isPermanentSyncHttpStatus,
} from './download-sync';
import {
  readCachedNote,
  USER_NOTE_SYNCED_EVENT,
  type UserNoteSyncedEventDetail,
  writeCachedNote,
} from './notes-cache';
import {
  canStreamToAudioCache,
  countPendingSyncItems,
  deleteBookAudio,
  deleteOfflineEbook,
  deletePendingBookmarkOp,
  deletePendingNoteIfUnchanged,
  deletePendingPreferencesPatchIfUnchanged,
  deletePendingProgressIfUnchanged,
  deletePendingReadingProgress,
  deletePendingReadingProgressIfUnchanged,
  deletePendingSession,
  getOfflineBook,
  getOfflineDataEpoch,
  getPendingPreferencesPatch,
  hasTrackAudio,
  listPendingBookmarkOps,
  listPendingNotes,
  listPendingProgress,
  listPendingReadingProgress,
  listPendingSessions,
  type OfflineBookRecord,
  putOfflineBook,
  registerOfflineBackgroundSync,
  remapOfflineBookBookmarkId,
  remapPendingBookmarkOpIds,
  saveOfflineEbook,
  saveOfflineEbookAlignment,
  saveTrackAudio,
  saveTrackAudioStream,
  updateOfflineBookDetail,
  updateOfflineBookProgress,
} from './offline-db';
import { OFFLINE_PREFERENCES_SYNCED_EVENT } from './pending-preferences-cache';

const TRACK_STREAM_STALL_TIMEOUT_MS = 30_000;

async function readChunkWithTimeout<T>(
  reader: ReadableStreamDefaultReader<T>,
  timeoutMs = TRACK_STREAM_STALL_TIMEOUT_MS
) {
  if (!timeoutMs || timeoutMs <= 0) {
    return reader.read();
  }
  let timer: ReturnType<typeof globalThis.setTimeout> | null = null;
  try {
    return await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => {
        timer = globalThis.setTimeout(() => {
          void reader.cancel('stall_timeout').catch(() => {});
          reject(new DOMException('Track download stalled', 'TimeoutError'));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== null) {
      globalThis.clearTimeout(timer);
    }
  }
}

export function createProgressTrackingStream(
  body: ReadableStream<Uint8Array>,
  onChunk: (byteLength: number) => void,
  onEnd?: () => void,
  stallTimeoutMs = TRACK_STREAM_STALL_TIMEOUT_MS
): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  let ended = false;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await readChunkWithTimeout(reader, stallTimeoutMs);
        if (done) {
          if (!ended) {
            ended = true;
            onEnd?.();
          }
          controller.close();
          return;
        }
        if (value) {
          onChunk(value.byteLength);
          controller.enqueue(value);
        }
      } catch (err) {
        controller.error(err);
      }
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
}

export interface WebDownloadProgress {
  bookId: string;
  title: string;
  author: string | null;
  coverUrl: string | null;
  bytesDownloaded: number;
  totalBytes: number;
  phase: 'downloading' | 'saving';
}

export async function downloadBookToWeb(
  bookId: string,
  options: {
    signal?: AbortSignal;
    onProgress?: (progress: WebDownloadProgress) => void;
  } = {}
): Promise<OfflineBookRecord> {
  const previous = await getOfflineBook(bookId);
  const previousTrackIdSet = new Set(
    previous?.trackIds ?? previous?.detail.tracks.map((t) => t.id) ?? []
  );
  const previousEbookIdSet = new Set(
    previous?.ebookIds ?? previous?.detail.ebooks?.map((e) => e.id) ?? []
  );

  const detail = await api.getBook(bookId);
  const detailEbooks = detail.ebooks ?? [];
  if (detail.tracks.length === 0 && detailEbooks.length === 0) {
    throw new Error('This book has no downloadable audio tracks or ebooks.');
  }

  const expectedTotalBytes =
    detail.tracks.reduce((sum, t) => sum + Math.max(t.sizeBytes, 0), 0) +
    detailEbooks.reduce((sum, e) => sum + Math.max(e.sizeBytes, 0), 0);
  let bytesDownloaded = 0;
  let totalBytes = expectedTotalBytes;
  let storageBackend: 'cache' | 'idb' = 'cache';
  let phase: 'downloading' | 'saving' = 'downloading';
  let lastEmitMs = 0;
  const downloadedTrackIds: string[] = [];
  const downloadedEbookIds: string[] = [];

  const emitProgress = (force = false) => {
    const now = Date.now();
    if (!force && now - lastEmitMs < 100) {
      return;
    }
    lastEmitMs = now;
    options.onProgress?.({
      bookId: detail.id,
      title: detail.title,
      author: detail.author,
      coverUrl: detail.coverUrl,
      bytesDownloaded,
      totalBytes: Math.max(totalBytes, bytesDownloaded),
      phase,
    });
  };

  emitProgress(true);

  const pendingStreamSaves: Promise<void>[] = [];

  try {
    const MAX_PENDING_STREAM_SAVES = 2;
    let directStreamEnabled = canStreamToAudioCache() && !previous;
    const stagedTracks: Array<{
      trackId: string;
      blob: Blob;
      mimeType: string;
    }> = [];

    for (const [i, track] of detail.tracks.entries()) {
      const isLastTrack = i === detail.tracks.length - 1;
      if (phase !== 'downloading') {
        phase = 'downloading';
        emitProgress(true);
      }

      if (options.signal?.aborted) {
        throw new DOMException('Download cancelled', 'AbortError');
      }

      if (
        !previousTrackIdSet.has(track.id) &&
        (await hasTrackAudio(
          detail.id,
          track.id,
          track.sizeBytes > 0 ? track.sizeBytes : undefined
        ))
      ) {
        downloadedTrackIds.push(track.id);
        if (track.sizeBytes > 0) {
          bytesDownloaded += track.sizeBytes;
          emitProgress(true);
        }
        continue;
      }

      const fetchTrackWithRetry = async (): Promise<{
        response: Response;
        cleanupAbort: () => void;
      }> => {
        const retryDelays = [1000, 2500];
        let attempt = 0;
        let authRefreshed = false;
        while (true) {
          const reqController = new AbortController();
          const callerSignal = options.signal;
          const onCallerAbort = () => reqController.abort(callerSignal?.reason);
          if (callerSignal?.aborted) {
            reqController.abort(callerSignal.reason);
          }
          callerSignal?.addEventListener('abort', onCallerAbort, { once: true });
          const cleanupAbort = () => {
            callerSignal?.removeEventListener('abort', onCallerAbort);
          };
          const reqTimer = globalThis.setTimeout(() => {
            reqController.abort(new DOMException('Track download timed out', 'TimeoutError'));
          }, 30_000);
          try {
            const response = await fetch(track.downloadUrl, {
              credentials: 'include',
              cache: 'no-store',
              signal: reqController.signal,
            });
            globalThis.clearTimeout(reqTimer);
            if (response.status === 401 && !authRefreshed && !options.signal?.aborted) {
              cleanupAbort();
              authRefreshed = true;
              const { refreshAuthCookieDetailed } = await import('./api/client');
              const refreshed = await refreshAuthCookieDetailed();
              if (refreshed === 'ok') {
                continue;
              }
              return { response, cleanupAbort: () => {} };
            }
            if (
              !response.ok &&
              (response.status === 502 || response.status === 503 || response.status === 504) &&
              attempt < retryDelays.length &&
              !options.signal?.aborted
            ) {
              cleanupAbort();
              const delay = retryDelays[attempt]!;
              attempt += 1;
              await new Promise((r) => globalThis.setTimeout(r, delay));
              continue;
            }
            return { response, cleanupAbort };
          } catch (err) {
            globalThis.clearTimeout(reqTimer);
            cleanupAbort();
            if (options.signal?.aborted || attempt >= retryDelays.length) {
              throw err;
            }
            const delay = retryDelays[attempt]!;
            attempt += 1;
            await new Promise((r) => globalThis.setTimeout(r, delay));
          }
        }
      };

      const { response: res, cleanupAbort } = await fetchTrackWithRetry();
      if (!res.ok) {
        cleanupAbort();
        throw new ApiError(res.status, `Failed to download track (${res.status})`);
      }

      const headerLen = Number(res.headers.get('Content-Length') ?? 0);
      if (track.sizeBytes <= 0 && headerLen > 0) {
        totalBytes += headerLen;
      }

      const expectedContentLength =
        headerLen > 0 ? headerLen : track.sizeBytes > 0 ? track.sizeBytes : undefined;

      if (directStreamEnabled && res.body && typeof res.body.getReader === 'function') {
        while (pendingStreamSaves.length >= MAX_PENDING_STREAM_SAVES) {
          await pendingStreamSaves.shift()!;
        }
        let resolveStreamEnded!: () => void;
        const streamEnded = new Promise<void>((resolve) => {
          resolveStreamEnded = resolve;
        });
        let streamTrackBytes = 0;
        const progressStream = createProgressTrackingStream(
          res.body,
          (chunkBytes) => {
            streamTrackBytes += chunkBytes;
            bytesDownloaded += chunkBytes;
            emitProgress();
          },
          () => resolveStreamEnded()
        );
        let streamFailedErr: unknown = null;
        const savePromise = saveTrackAudioStream(
          detail.id,
          track.id,
          progressStream,
          track.mimeType || 'audio/mpeg',
          expectedContentLength
        )
          .then(() => {
            downloadedTrackIds.push(track.id);
          })
          .catch((err) => {
            streamFailedErr = err;
            throw err;
          });
        savePromise.catch(() => {});
        let racedStreamFail = false;
        try {
          await Promise.race([streamEnded, savePromise]);
        } catch (err) {
          if ((err as Error)?.name === 'AbortError' || options.signal?.aborted) {
            throw err;
          }
          racedStreamFail = true;
          streamFailedErr = err;
        } finally {
          cleanupAbort();
        }
        if (racedStreamFail && streamFailedErr) {
          // Cache API open/put rejected at runtime: disable direct streaming and fall back to Blob + IDB
          directStreamEnabled = false;
          if (streamTrackBytes > 0) {
            bytesDownloaded = Math.max(0, bytesDownloaded - streamTrackBytes);
            emitProgress();
          }
          const retry = await fetchTrackWithRetry();
          if (!retry.response.ok) {
            retry.cleanupAbort();
            throw new ApiError(
              retry.response.status,
              `Failed to download track (${retry.response.status})`
            );
          }
          let fallbackBlob: Blob;
          try {
            if (retry.response.body && typeof retry.response.body.getReader === 'function') {
              const reader = retry.response.body.getReader();
              const chunks: BlobPart[] = [];
              while (true) {
                const { done, value } = await readChunkWithTimeout(reader);
                if (done) break;
                if (value) {
                  chunks.push(value);
                  bytesDownloaded += value.byteLength;
                  emitProgress();
                }
              }
              fallbackBlob = new Blob(chunks, { type: track.mimeType || 'audio/mpeg' });
            } else {
              const buf = await retry.response.arrayBuffer();
              bytesDownloaded += buf.byteLength;
              emitProgress();
              fallbackBlob = new Blob([buf], { type: track.mimeType || 'audio/mpeg' });
            }
          } finally {
            retry.cleanupAbort();
          }
          await saveTrackAudio(detail.id, track.id, fallbackBlob, track.mimeType || 'audio/mpeg');
          downloadedTrackIds.push(track.id);
          if (isLastTrack) {
            phase = 'saving';
            emitProgress(true);
          }
          if (options.signal?.aborted) {
            throw new DOMException('Download cancelled', 'AbortError');
          }
          continue;
        }
        pendingStreamSaves.push(savePromise);
        if (isLastTrack) {
          phase = 'saving';
          emitProgress(true);
        }
        if (options.signal?.aborted) {
          throw new DOMException('Download cancelled', 'AbortError');
        }
        continue;
      }

      let blob: Blob;
      try {
        if (res.body && typeof res.body.getReader === 'function') {
          const reader = res.body.getReader();
          const chunks: BlobPart[] = [];
          while (true) {
            const { done, value } = await readChunkWithTimeout(reader);
            if (done) break;
            if (value) {
              chunks.push(value);
              bytesDownloaded += value.byteLength;
              emitProgress();
            }
          }
          blob = new Blob(chunks, { type: track.mimeType || 'audio/mpeg' });
        } else {
          const buf = await res.arrayBuffer();
          bytesDownloaded += buf.byteLength;
          emitProgress();
          blob = new Blob([buf], { type: track.mimeType || 'audio/mpeg' });
        }
      } finally {
        cleanupAbort();
      }

      if (isLastTrack) {
        phase = 'saving';
        emitProgress(true);
      }

      // If overwriting an existing download, stage until all tracks fetch cleanly
      // so a failed or cancelled update does not corrupt existing track blobs.
      if (previous) {
        stagedTracks.push({
          trackId: track.id,
          blob,
          mimeType: track.mimeType || 'audio/mpeg',
        });
      } else {
        const saveTimer = !isLastTrack
          ? setTimeout(() => {
              phase = 'saving';
              emitProgress(true);
            }, 350)
          : null;
        let backend: 'cache' | 'idb';
        try {
          backend = await saveTrackAudio(detail.id, track.id, blob, track.mimeType || 'audio/mpeg');
        } finally {
          if (saveTimer !== null) {
            clearTimeout(saveTimer);
          }
        }
        if (phase === 'saving' && !isLastTrack) {
          phase = 'downloading';
          emitProgress(true);
        }
        if (backend === 'idb') {
          storageBackend = 'idb';
        }
        downloadedTrackIds.push(track.id);
      }

      if (options.signal?.aborted) {
        throw new DOMException('Download cancelled', 'AbortError');
      }
    }

    if (previous && !directStreamEnabled && stagedTracks.length > 0) {
      for (const item of stagedTracks) {
        const backend = await saveTrackAudio(detail.id, item.trackId, item.blob, item.mimeType);
        if (backend === 'idb') {
          storageBackend = 'idb';
        }
        downloadedTrackIds.push(item.trackId);
      }
    }

    if (directStreamEnabled) {
      phase = 'saving';
      emitProgress(true);
      if (pendingStreamSaves.length > 0) {
        await Promise.all(pendingStreamSaves);
      }
    }

    const fetchAssetWithAuthRetry = async (url: string, timeoutMs = 30_000): Promise<Response> => {
      let authRefreshed = false;
      while (true) {
        const reqController = new AbortController();
        const callerSignal = options.signal;
        const onCallerAbort = () => reqController.abort(callerSignal?.reason);
        if (callerSignal?.aborted) {
          reqController.abort(callerSignal.reason);
        }
        callerSignal?.addEventListener('abort', onCallerAbort, { once: true });
        const reqTimer = globalThis.setTimeout(() => {
          reqController.abort(new DOMException('Asset download timed out', 'TimeoutError'));
        }, timeoutMs);
        try {
          const response = await fetch(url, {
            credentials: 'include',
            signal: reqController.signal,
          });
          globalThis.clearTimeout(reqTimer);
          callerSignal?.removeEventListener('abort', onCallerAbort);
          if (response.status === 401 && !authRefreshed && !options.signal?.aborted) {
            authRefreshed = true;
            const { refreshAuthCookieDetailed } = await import('./api/client');
            const refreshed = await refreshAuthCookieDetailed();
            if (refreshed === 'ok') {
              continue;
            }
          }
          return response;
        } catch (err) {
          globalThis.clearTimeout(reqTimer);
          callerSignal?.removeEventListener('abort', onCallerAbort);
          throw err;
        }
      }
    };

    // Download & cache all attached ebooks (for both ebook-only and hybrid books)
    for (const ebook of detailEbooks) {
      if (options.signal?.aborted) {
        throw new DOMException('Download cancelled', 'AbortError');
      }
      const ebookRes = await fetchAssetWithAuthRetry(
        `/api/books/${encodeURIComponent(detail.id)}/ebooks/${encodeURIComponent(ebook.id)}/file`
      );
      if (!ebookRes.ok) {
        throw new Error(`Failed to download ebook "${ebook.filename}" (HTTP ${ebookRes.status})`);
      }
      const ebookBlob = await ebookRes.blob();
      await saveOfflineEbook(
        detail.id,
        ebook.id,
        {
          sha256: ebook.sha256,
          filename: ebook.filename,
          mimeType: ebook.mimeType,
        },
        ebookBlob
      );
      downloadedEbookIds.push(ebook.id);
      bytesDownloaded += ebookBlob.size || Math.max(ebook.sizeBytes, 0);
      emitProgress(true);

      // Best-effort pre-cache of ready read-along alignment map for offline hybrid playback
      const alignSummary = ebook.alignment;
      if (alignSummary?.status === 'ready' && alignSummary.versionId && !options.signal?.aborted) {
        try {
          const alignRes = await fetchAssetWithAuthRetry(
            `/api/books/${encodeURIComponent(detail.id)}/ebooks/${encodeURIComponent(ebook.id)}/alignment?versionId=${encodeURIComponent(alignSummary.versionId)}`,
            15_000
          );
          if (alignRes.ok) {
            const raw = await alignRes.text();
            const parsed = JSON.parse(raw) as { version?: unknown; cues?: unknown };
            if (parsed?.version === 1 && Array.isArray(parsed.cues)) {
              await saveOfflineEbookAlignment(
                detail.id,
                ebook.id,
                alignSummary.versionId,
                ebook.sha256,
                raw,
                alignSummary.updatedAt
              );
            }
          }
        } catch {
          // Alignment pre-caching is best-effort
        }
      }
    }

    let coverBlob: Blob | undefined;
    const coverUrl = buildCoverUrl(detail.coverUrl, { size: 'thumb' });
    if (coverUrl) {
      try {
        const coverRes = await fetchAssetWithAuthRetry(coverUrl, 15_000);
        if (coverRes.ok) {
          coverBlob = await coverRes.blob();
        }
      } catch {
        // Cover caching is best-effort
      }
    }

    if (options.signal?.aborted) {
      throw new DOMException('Download cancelled', 'AbortError');
    }

    const record: OfflineBookRecord = {
      bookId: detail.id,
      detail,
      downloadedAt: new Date().toISOString(),
      totalBytes: bytesDownloaded,
      trackIds: downloadedTrackIds,
      ebookIds: downloadedEbookIds,
      storageBackend,
      coverBlob: coverBlob ?? previous?.coverBlob,
    };
    await putOfflineBook(record);

    if (previousTrackIdSet.size > 0) {
      const nextTrackSet = new Set(downloadedTrackIds);
      const obsoleteTrackIds = Array.from(previousTrackIdSet).filter((id) => !nextTrackSet.has(id));
      if (obsoleteTrackIds.length > 0) {
        await deleteBookAudio(detail.id, obsoleteTrackIds);
      }
    }
    if (previousEbookIdSet.size > 0) {
      const nextEbookSet = new Set(downloadedEbookIds);
      for (const obsoleteId of previousEbookIdSet) {
        if (!nextEbookSet.has(obsoleteId)) {
          await deleteOfflineEbook(detail.id, obsoleteId);
        }
      }
    }

    return record;
  } catch (err) {
    if (pendingStreamSaves.length > 0) {
      await Promise.allSettled(pendingStreamSaves);
    }
    const newOnlyTrackIds = downloadedTrackIds.filter((id) => !previousTrackIdSet.has(id));
    if (newOnlyTrackIds.length > 0) {
      await deleteBookAudio(detail.id, newOnlyTrackIds);
    } else if (!previous) {
      // Sweep any partially streamed Cache Storage entries for failed initial downloads
      await deleteBookAudio(detail.id, []);
    }
    if (options.signal?.aborted && (err as Error)?.name !== 'AbortError') {
      throw new DOMException('Download cancelled', 'AbortError');
    }
    throw err;
  }
}

/**
 * Opportunistically updates the locally cached BookDetail (and cover thumbnail)
 * for an already-downloaded book when its server tracks still match.
 */
export async function refreshOfflineBookMetadata(
  bookId: string,
  freshDetail: BookDetail
): Promise<boolean> {
  const existing = await getOfflineBook(bookId);
  if (!existing) return false;
  if (compareTracksForUpdate(existing.detail.tracks, freshDetail.tracks) !== 'current') {
    return false;
  }

  const fingerprintBackfilled = existing.detail.tracks.some(
    (t, idx) => !t.fingerprint && Boolean(freshDetail.tracks[idx]?.fingerprint)
  );
  const metadataChanged =
    fingerprintBackfilled ||
    existing.detail.updatedAt !== freshDetail.updatedAt ||
    existing.detail.title !== freshDetail.title ||
    existing.detail.subtitle !== freshDetail.subtitle ||
    existing.detail.author !== freshDetail.author ||
    existing.detail.series !== freshDetail.series ||
    existing.detail.seriesIndex !== freshDetail.seriesIndex ||
    existing.detail.coverUrl !== freshDetail.coverUrl ||
    existing.detail.chapters.length !== freshDetail.chapters.length;

  if (!metadataChanged) {
    return false;
  }

  let coverBlob: Blob | undefined;
  if (freshDetail.coverUrl !== existing.detail.coverUrl) {
    const coverUrl = buildCoverUrl(freshDetail.coverUrl, { size: 'thumb' });
    if (coverUrl) {
      try {
        const res = await fetch(coverUrl, { credentials: 'include' });
        if (res.ok) {
          coverBlob = await res.blob();
        }
      } catch {
        // Cover refresh is best-effort
      }
    }
  }

  await updateOfflineBookDetail(bookId, freshDetail, coverBlob);
  return true;
}

export interface OfflineSyncFlushDeps {
  listPendingProgress: typeof listPendingProgress;
  putProgress: typeof api.putProgress;
  deletePendingProgressIfUnchanged: (
    bookId: string,
    expectedUpdatedAt: string
  ) => Promise<boolean | undefined>;
  updateOfflineBookProgress: typeof updateOfflineBookProgress;
  listPendingSessions: typeof listPendingSessions;
  upsertListeningSession: typeof api.upsertListeningSession;
  deletePendingSession: typeof deletePendingSession;
  listPendingBookmarkOps?: typeof listPendingBookmarkOps;
  createBookmark?: typeof api.createBookmark;
  updateBookmark?: typeof api.updateBookmark;
  deleteBookmark?: typeof api.deleteBookmark;
  deletePendingBookmarkOp?: typeof deletePendingBookmarkOp;
  remapPendingBookmarkOpIds?: typeof remapPendingBookmarkOpIds;
  remapOfflineBookBookmarkId?: typeof remapOfflineBookBookmarkId;
  listPendingReadingProgress?: typeof listPendingReadingProgress;
  upsertReadingProgress?: typeof api.upsertReadingProgress;
  deletePendingReadingProgress?: typeof deletePendingReadingProgress;
  deletePendingReadingProgressIfUnchanged?: typeof deletePendingReadingProgressIfUnchanged;
  getPendingPreferencesPatch?: typeof getPendingPreferencesPatch;
  updatePreferences?: typeof api.updatePreferences;
  deletePendingPreferencesPatchIfUnchanged?: typeof deletePendingPreferencesPatchIfUnchanged;
  onPreferencesSynced?: (prefs: PlayerPreferences) => void;
  listPendingNotes?: typeof listPendingNotes;
  getCurrentUserId?: () => string | null;
  saveUserNote?: typeof api.saveUserNote;
  deletePendingNoteIfUnchanged?: typeof deletePendingNoteIfUnchanged;
  onNoteSynced?: (detail: UserNoteSyncedEventDetail) => void;
  registerOfflineBackgroundSync?: typeof registerOfflineBackgroundSync;
  countPendingSyncItems: typeof countPendingSyncItems;
}

const OFFLINE_OWNER_USER_ID_KEY = 'audiobook_offline_owner_user_id_v1';
const LOGGED_OUT_OWNER_SENTINEL = '__logged_out__';

function readActiveOfflineOwnerUserId(): string | null {
  try {
    const raw = localStorage.getItem(OFFLINE_OWNER_USER_ID_KEY);
    if (!raw || raw === LOGGED_OUT_OWNER_SENTINEL) return null;
    return raw;
  } catch {
    return null;
  }
}

function isNetworkOrOfflineSyncError(status: number | null): boolean {
  return status === null || (typeof navigator !== 'undefined' && navigator.onLine === false);
}

const OFFLINE_SYNC_LOCK_NAME = 'audiobook-offline-sync';

export async function flushWebOfflineSyncQueueWithDeps(deps: OfflineSyncFlushDeps): Promise<{
  syncedProgress: Progress[];
  remainingCount: number;
}> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.locks &&
    typeof navigator.locks.request === 'function'
  ) {
    return navigator.locks.request(OFFLINE_SYNC_LOCK_NAME, { ifAvailable: true }, async (lock) => {
      if (!lock) {
        return {
          syncedProgress: [],
          remainingCount: await deps.countPendingSyncItems(),
        };
      }
      return flushWebOfflineSyncQueueUnlocked(deps);
    });
  }
  return flushWebOfflineSyncQueueUnlocked(deps);
}

async function flushWebOfflineSyncQueueUnlocked(deps: OfflineSyncFlushDeps): Promise<{
  syncedProgress: Progress[];
  remainingCount: number;
}> {
  const startEpoch = getOfflineDataEpoch();
  const isEpochStale = () => getOfflineDataEpoch() !== startEpoch;
  const syncedProgress: Progress[] = [];
  let networkFailed = false;
  let authFailed = false;

  const pendingProgress = await deps.listPendingProgress();
  for (const entry of pendingProgress) {
    if (isEpochStale()) return { syncedProgress, remainingCount: 0 };
    const audioOverrideFields = {
      ...(entry.preferredVersionId !== undefined
        ? { preferredVersionId: entry.preferredVersionId }
        : {}),
      ...(entry.playbackRate !== undefined ? { playbackRate: entry.playbackRate } : {}),
      ...(entry.volumeBoostDb !== undefined ? { volumeBoostDb: entry.volumeBoostDb } : {}),
      ...(entry.autoNormalizeEnabled !== undefined
        ? { autoNormalizeEnabled: entry.autoNormalizeEnabled }
        : {}),
      ...(entry.drcEnabled !== undefined ? { drcEnabled: entry.drcEnabled } : {}),
      ...(entry.eqPreset !== undefined ? { eqPreset: entry.eqPreset } : {}),
      ...(entry.eqBands !== undefined ? { eqBands: entry.eqBands } : {}),
    };
    try {
      const res = await deps.putProgress(entry.bookId, {
        trackId: entry.trackId,
        positionSec: entry.positionSec,
        ...(entry.overallPositionSec !== undefined
          ? { overallPositionSec: entry.overallPositionSec }
          : {}),
        isFinished: entry.isFinished,
        ...(entry.creditDuration !== undefined ? { creditDuration: entry.creditDuration } : {}),
        ...audioOverrideFields,
        updatedAt: entry.updatedAt,
      });
      if (isEpochStale()) return { syncedProgress, remainingCount: 0 };
      const deleted = await deps.deletePendingProgressIfUnchanged(entry.bookId, entry.updatedAt);
      if (deleted !== false && !isEpochStale()) {
        await deps.updateOfflineBookProgress(entry.bookId, res.progress);
      }
      syncedProgress.push(res.progress);
    } catch (err) {
      if (isEpochStale()) return { syncedProgress, remainingCount: 0 };
      const status = getSyncErrorStatus(err);
      if (status === 401) {
        authFailed = true;
        break;
      }
      if (status === 400 && entry.trackId !== null) {
        try {
          const fallbackPos =
            typeof entry.overallPositionSec === 'number' &&
            Number.isFinite(entry.overallPositionSec)
              ? entry.overallPositionSec
              : entry.positionSec;
          const retryRes = await deps.putProgress(entry.bookId, {
            trackId: null,
            positionSec: fallbackPos,
            ...(entry.overallPositionSec !== undefined
              ? { overallPositionSec: entry.overallPositionSec }
              : {}),
            isFinished: entry.isFinished,
            ...(entry.creditDuration !== undefined ? { creditDuration: entry.creditDuration } : {}),
            ...audioOverrideFields,
            updatedAt: entry.updatedAt,
          });
          if (isEpochStale()) return { syncedProgress, remainingCount: 0 };
          const deleted = await deps.deletePendingProgressIfUnchanged(
            entry.bookId,
            entry.updatedAt
          );
          if (deleted !== false && !isEpochStale()) {
            await deps.updateOfflineBookProgress(entry.bookId, retryRes.progress);
          }
          syncedProgress.push(retryRes.progress);
        } catch (retryErr) {
          if (isEpochStale()) return { syncedProgress, remainingCount: 0 };
          const retryStatus = getSyncErrorStatus(retryErr);
          if (retryStatus === 401) {
            authFailed = true;
            break;
          }
          if (retryStatus !== null && isPermanentSyncHttpStatus(retryStatus)) {
            await deps.deletePendingProgressIfUnchanged(entry.bookId, entry.updatedAt);
          } else if (isNetworkOrOfflineSyncError(retryStatus)) {
            networkFailed = true;
            break;
          }
        }
      } else if (status !== null && isPermanentSyncHttpStatus(status)) {
        await deps.deletePendingProgressIfUnchanged(entry.bookId, entry.updatedAt);
      } else if (isNetworkOrOfflineSyncError(status)) {
        networkFailed = true;
        break;
      }
    }
  }

  if (!networkFailed && !authFailed && !isEpochStale()) {
    const pendingSessions = await deps.listPendingSessions();
    for (const session of pendingSessions) {
      if (isEpochStale()) return { syncedProgress, remainingCount: 0 };
      try {
        await deps.upsertListeningSession(session.id, {
          bookId: session.bookId,
          startedAt: session.startedAt,
          endedAt: session.endedAt,
          timeListeningSec: session.timeListeningSec,
          startPositionSec: session.startPositionSec,
          endPositionSec: session.endPositionSec,
          playbackRate: session.playbackRate,
        });
        if (isEpochStale()) return { syncedProgress, remainingCount: 0 };
        await deps.deletePendingSession(session.id);
      } catch (err) {
        if (isEpochStale()) return { syncedProgress, remainingCount: 0 };
        const status = getSyncErrorStatus(err);
        if (status === 401) {
          authFailed = true;
          break;
        }
        if (status !== null && isPermanentSyncHttpStatus(status)) {
          await deps.deletePendingSession(session.id);
        } else if (isNetworkOrOfflineSyncError(status)) {
          networkFailed = true;
          break;
        }
      }
    }
  }

  if (
    !networkFailed &&
    !authFailed &&
    !isEpochStale() &&
    deps.listPendingBookmarkOps &&
    deps.createBookmark &&
    deps.updateBookmark &&
    deps.deleteBookmark &&
    deps.deletePendingBookmarkOp
  ) {
    const pendingBookmarks = await deps.listPendingBookmarkOps();
    // Track the latest pending rename for each local-bm-* id so the initial create remap
    // does not overwrite a subsequent offline rename in IndexedDB or live React state.
    const latestPendingTitleByBookmarkId = new Map<string, string>();
    for (const op of pendingBookmarks) {
      if (op.op === 'update' && typeof op.title === 'string') {
        latestPendingTitleByBookmarkId.set(op.bookmarkId, op.title);
      }
    }
    const localToServerId = new Map<string, string>();
    const failedLocalCreateIds = new Set<string>();
    for (const op of pendingBookmarks) {
      if (isEpochStale()) return { syncedProgress, remainingCount: 0 };
      const targetId = localToServerId.get(op.bookmarkId) ?? op.bookmarkId;
      try {
        if (op.op === 'create') {
          const res = await deps.createBookmark(op.bookId, {
            timeSec: op.timeSec ?? 0,
            title: op.title ?? 'Bookmark',
          });
          if (isEpochStale()) return { syncedProgress, remainingCount: 0 };
          if (res?.bookmark?.id) {
            localToServerId.set(op.bookmarkId, res.bookmark.id);
            const pendingRenamedTitle = latestPendingTitleByBookmarkId.get(op.bookmarkId);
            const remappedBookmark =
              pendingRenamedTitle !== undefined
                ? { ...res.bookmark, title: pendingRenamedTitle }
                : res.bookmark;
            await deps.remapPendingBookmarkOpIds?.(op.bookmarkId, res.bookmark.id);
            await deps.remapOfflineBookBookmarkId?.(op.bookId, op.bookmarkId, remappedBookmark);
            if (typeof window !== 'undefined') {
              window.dispatchEvent(
                new CustomEvent('audiobook-offline-bookmark-remapped', {
                  detail: {
                    bookId: op.bookId,
                    localId: op.bookmarkId,
                    bookmark: remappedBookmark,
                  },
                })
              );
            }
          }
          await deps.deletePendingBookmarkOp(op.id);
        } else if (op.op === 'update') {
          if (targetId.startsWith('local-bm-')) {
            if (!failedLocalCreateIds.has(op.bookmarkId)) {
              // Orphaned local update with no pending create; drop so queue does not stick forever
              await deps.deletePendingBookmarkOp(op.id);
            }
            continue;
          }
          await deps.updateBookmark(op.bookId, targetId, { title: op.title ?? 'Bookmark' });
          if (isEpochStale()) return { syncedProgress, remainingCount: 0 };
          await deps.deletePendingBookmarkOp(op.id);
        } else if (op.op === 'delete') {
          if (targetId.startsWith('local-bm-')) {
            // Only drop if the matching create is not still pending/failed
            if (!failedLocalCreateIds.has(op.bookmarkId)) {
              await deps.deletePendingBookmarkOp(op.id);
            }
            continue;
          }
          await deps.deleteBookmark(op.bookId, targetId);
          if (isEpochStale()) return { syncedProgress, remainingCount: 0 };
          await deps.deletePendingBookmarkOp(op.id);
        }
      } catch (err) {
        if (isEpochStale()) return { syncedProgress, remainingCount: 0 };
        const status = getSyncErrorStatus(err);
        if (status === 401) {
          authFailed = true;
          break;
        }
        if (status !== null && isPermanentSyncHttpStatus(status)) {
          await deps.deletePendingBookmarkOp(op.id);
        } else {
          if (op.op === 'create' && op.bookmarkId.startsWith('local-bm-')) {
            failedLocalCreateIds.add(op.bookmarkId);
          }
          if (isNetworkOrOfflineSyncError(status)) {
            networkFailed = true;
            break;
          }
        }
      }
    }
  }

  if (
    !networkFailed &&
    !authFailed &&
    !isEpochStale() &&
    deps.listPendingReadingProgress &&
    deps.upsertReadingProgress &&
    (deps.deletePendingReadingProgressIfUnchanged || deps.deletePendingReadingProgress)
  ) {
    const deleteReadingEntry = async (bookId: string, ebookId: string, updatedAt: string) => {
      if (deps.deletePendingReadingProgressIfUnchanged) {
        await deps.deletePendingReadingProgressIfUnchanged(bookId, ebookId, updatedAt);
      } else {
        await deps.deletePendingReadingProgress?.(bookId, ebookId);
      }
    };
    const pendingReading = await deps.listPendingReadingProgress();
    for (const entry of pendingReading) {
      if (isEpochStale()) return { syncedProgress, remainingCount: 0 };
      if (!entry.ebookId) continue;
      try {
        await deps.upsertReadingProgress(entry.bookId, entry.ebookId, {
          cfi: entry.cfi,
          fraction: entry.fraction,
          chapterIndex: entry.chapterIndex,
          chapterTitle: entry.chapterTitle,
          chapterFraction: entry.chapterFraction,
          ebookSha256: entry.ebookSha256,
          updatedAt: entry.updatedAt,
        });
        if (isEpochStale()) return { syncedProgress, remainingCount: 0 };
        await deleteReadingEntry(entry.bookId, entry.ebookId, entry.updatedAt);
      } catch (err) {
        if (isEpochStale()) return { syncedProgress, remainingCount: 0 };
        const status = getSyncErrorStatus(err);
        if (status === 401) {
          authFailed = true;
          break;
        }
        if (status !== null && isPermanentSyncHttpStatus(status)) {
          await deleteReadingEntry(entry.bookId, entry.ebookId, entry.updatedAt);
        } else if (isNetworkOrOfflineSyncError(status)) {
          networkFailed = true;
          break;
        }
      }
    }
  }

  if (
    !networkFailed &&
    !authFailed &&
    !isEpochStale() &&
    deps.getPendingPreferencesPatch &&
    deps.updatePreferences &&
    deps.deletePendingPreferencesPatchIfUnchanged
  ) {
    const pendingPrefs = await deps.getPendingPreferencesPatch();
    if (pendingPrefs && !isEpochStale()) {
      try {
        const saved = await deps.updatePreferences(pendingPrefs.patch);
        if (isEpochStale()) return { syncedProgress, remainingCount: 0 };
        await deps.deletePendingPreferencesPatchIfUnchanged(pendingPrefs.version);
        deps.onPreferencesSynced?.(saved);
      } catch (err) {
        if (isEpochStale()) return { syncedProgress, remainingCount: 0 };
        const status = getSyncErrorStatus(err);
        if (status === 401) {
          authFailed = true;
        } else if (status !== null && isPermanentSyncHttpStatus(status)) {
          await deps.deletePendingPreferencesPatchIfUnchanged(pendingPrefs.version);
        } else if (isNetworkOrOfflineSyncError(status)) {
          networkFailed = true;
        }
      }
    }
  }

  if (
    !networkFailed &&
    !authFailed &&
    !isEpochStale() &&
    deps.listPendingNotes &&
    deps.saveUserNote &&
    deps.deletePendingNoteIfUnchanged
  ) {
    const activeUserId = deps.getCurrentUserId ? deps.getCurrentUserId() : null;
    if (activeUserId) {
      const pendingNotes = await deps.listPendingNotes();
      for (const entry of pendingNotes) {
        if (isEpochStale()) return { syncedProgress, remainingCount: 0 };
        if (entry.userId !== activeUserId) continue;
        try {
          const saved = await deps.saveUserNote(entry.content);
          if (isEpochStale()) return { syncedProgress, remainingCount: 0 };
          const cleared = await deps.deletePendingNoteIfUnchanged(entry.userId, entry.content);
          if (cleared && !isEpochStale()) {
            const currentCached = readCachedNote(entry.userId);
            if (!currentCached || currentCached.content === entry.content) {
              writeCachedNote(entry.userId, {
                content: saved.content,
                updatedAt: saved.updatedAt,
                pendingSync: false,
              });
            }
            deps.onNoteSynced?.({
              userId: entry.userId,
              content: saved.content,
              updatedAt: saved.updatedAt,
            });
          }
        } catch (err) {
          if (isEpochStale()) return { syncedProgress, remainingCount: 0 };
          const status = getSyncErrorStatus(err);
          if (status === 401) {
            authFailed = true;
            break;
          }
          if (status !== null && isPermanentSyncHttpStatus(status)) {
            await deps.deletePendingNoteIfUnchanged(entry.userId, entry.content);
          } else if (isNetworkOrOfflineSyncError(status)) {
            networkFailed = true;
            break;
          }
        }
      }
    }
  }

  if (isEpochStale()) return { syncedProgress, remainingCount: 0 };
  const remainingCount = await deps.countPendingSyncItems();
  if (remainingCount > 0 && !authFailed) {
    void deps.registerOfflineBackgroundSync?.();
  }
  return { syncedProgress, remainingCount };
}

function dispatchPreferencesSyncedEvent(prefs: PlayerPreferences): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new window.CustomEvent(OFFLINE_PREFERENCES_SYNCED_EVENT, { detail: prefs }));
}

function dispatchNoteSyncedEvent(detail: UserNoteSyncedEventDetail): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new window.CustomEvent(USER_NOTE_SYNCED_EVENT, { detail }));
}

export async function flushWebOfflineSyncQueue(options?: {
  currentUserId?: string | null;
}): Promise<{
  syncedProgress: Progress[];
  remainingCount: number;
}> {
  return flushWebOfflineSyncQueueWithDeps({
    listPendingProgress,
    putProgress: api.putProgress,
    deletePendingProgressIfUnchanged,
    updateOfflineBookProgress,
    listPendingSessions,
    upsertListeningSession: api.upsertListeningSession,
    deletePendingSession,
    listPendingBookmarkOps,
    createBookmark: api.createBookmark,
    updateBookmark: api.updateBookmark,
    deleteBookmark: api.deleteBookmark,
    deletePendingBookmarkOp,
    remapPendingBookmarkOpIds,
    remapOfflineBookBookmarkId,
    listPendingReadingProgress,
    upsertReadingProgress: api.upsertReadingProgress,
    deletePendingReadingProgress,
    deletePendingReadingProgressIfUnchanged,
    getPendingPreferencesPatch,
    updatePreferences: api.updatePreferences,
    deletePendingPreferencesPatchIfUnchanged,
    onPreferencesSynced: dispatchPreferencesSyncedEvent,
    listPendingNotes,
    getCurrentUserId: () => options?.currentUserId ?? readActiveOfflineOwnerUserId(),
    saveUserNote: api.saveUserNote,
    deletePendingNoteIfUnchanged,
    onNoteSynced: dispatchNoteSyncedEvent,
    registerOfflineBackgroundSync,
    countPendingSyncItems,
  });
}

/**
 * Lightweight reconnect flush for WebView-owned queues (preferences + user notes)
 * used on native Android where audio progress/sessions/bookmarks are synced natively.
 */
export async function flushWebPreferencesAndNotesQueue(
  currentUserId?: string | null
): Promise<void> {
  await flushWebOfflineSyncQueueWithDeps({
    listPendingProgress: async () => [],
    putProgress: api.putProgress,
    deletePendingProgressIfUnchanged: async () => true,
    updateOfflineBookProgress,
    listPendingSessions: async () => [],
    upsertListeningSession: api.upsertListeningSession,
    deletePendingSession,
    getPendingPreferencesPatch,
    updatePreferences: api.updatePreferences,
    deletePendingPreferencesPatchIfUnchanged,
    onPreferencesSynced: dispatchPreferencesSyncedEvent,
    listPendingNotes,
    getCurrentUserId: () => currentUserId ?? readActiveOfflineOwnerUserId(),
    saveUserNote: api.saveUserNote,
    deletePendingNoteIfUnchanged,
    onNoteSynced: dispatchNoteSyncedEvent,
    countPendingSyncItems,
  });
}

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
} from 'react';
import { useShallow } from 'zustand/react/shallow';
import { booksApi } from '../lib/api/books';
import { registerDownloadsTeardownHandler } from '../lib/cross-user-cache-cleanup';
import { DownloadSpeedTracker } from '../lib/download-speed';
import {
  compareTracksForUpdate,
  type DownloadSyncStatus,
  getSyncErrorStatus,
  isPermanentSyncHttpStatus,
  reconcileNativeSyncStatuses,
  toTrackDigests,
} from '../lib/download-sync';
import { SERVER_RECONNECTED_EVENT } from '../lib/events';
import {
  ensureNativeCallbacksRegistered,
  getNativeDownloadsSnapshot,
  isNativeAndroid,
  NATIVE_DOWNLOAD_PROGRESS_EVENT,
  NATIVE_DOWNLOADS_EVENT,
  type NativeDownloadProgressUpdate,
  type NativeDownloadsSnapshot,
  nativeCancelDownload,
  nativeDeleteDownload,
  nativeDownloadBook,
  nativeRedownloadBook,
  nativeRefreshDownloadedMetadata,
  nativeSyncOfflineProgress,
} from '../lib/native-bridge';
import type { OfflineBookRecord } from '../lib/offline-db';
import { invalidateProgressQueries } from '../lib/query-client';
import { createMemoizedLoader } from '../lib/route-preload';
import { getBookPrimarySeries } from '../lib/sort';
import {
  applyDownloadsBatchUpdate,
  type BatchDownloadBookInput,
  claimDownloadsStoreOwner,
  type DownloadEntry,
  type DownloadProgressMap,
  type DownloadsContextValue,
  type DownloadStatus,
  type DownloadTransferProgress,
  resetDownloadsStore,
  updateDownloadsItemsMap,
  updateDownloadsProgressMap,
  updateDownloadsSyncStatusMap,
  useDownloadEntry as useDownloadsStoreEntry,
  useDownloadsShallow,
  useDownloadsStore,
} from '../stores/downloads-store';
import type { BookDetail } from '../types/api';

export type {
  BatchDownloadBookInput,
  DownloadEntry,
  DownloadProgressMap,
  DownloadsContextValue,
  DownloadStatus,
  DownloadTransferProgress,
};
export { useDownloadsShallow, useDownloadsStore };

const loadOfflineDb = createMemoizedLoader(() => import('../lib/offline-db'), 0);
const loadWebDownloads = createMemoizedLoader(() => import('../lib/web-downloads'), 0);

export const DOWNLOAD_DELETED_EVENT = 'audiobook:download-deleted';
export const DOWNLOAD_COMPLETED_EVENT = 'audiobook:download-completed';
export const PENDING_SYNC_CHANGED_EVENT = 'audiobook:pending-sync-changed';
export const OFFLINE_PROGRESS_SYNCED_EVENT = 'audiobook:offline-progress-synced';

function isSameDownloadStructure(a: DownloadEntry, b: DownloadEntry): boolean {
  return (
    a.bookId === b.bookId &&
    a.title === b.title &&
    a.author === b.author &&
    a.coverUrl === b.coverUrl &&
    a.durationSec === b.durationSec &&
    a.status === b.status &&
    a.error === b.error &&
    a.downloadedAt === b.downloadedAt &&
    a.localCoverObjectUrl === b.localCoverObjectUrl &&
    a.hasAudio === b.hasAudio &&
    a.hasEbook === b.hasEbook &&
    a.detailUpdatedAt === b.detailUpdatedAt &&
    a.syncStatus === b.syncStatus &&
    (a.status !== 'downloaded' || a.totalBytes === b.totalBytes)
  );
}

export interface CachedCoverObjectUrl {
  blob: Blob;
  signature: string;
  url: string;
}

export function buildOfflineCoverSignature(
  rec: Pick<OfflineBookRecord, 'downloadedAt' | 'coverUpdatedAt' | 'coverBlob'> & {
    detail: Pick<BookDetail, 'coverUrl' | 'updatedAt'>;
  }
): string {
  const blob = rec.coverBlob;
  return `${rec.downloadedAt}|${rec.coverUpdatedAt ?? ''}|${rec.detail.coverUrl ?? ''}|${rec.detail.updatedAt ?? ''}|${blob?.size ?? 0}|${blob?.type ?? ''}`;
}

export function reconcileCoverObjectUrls(
  prevMap: Map<string, CachedCoverObjectUrl>,
  books: ReadonlyArray<
    Pick<OfflineBookRecord, 'bookId' | 'downloadedAt' | 'coverUpdatedAt' | 'coverBlob'> & {
      detail: Pick<BookDetail, 'coverUrl' | 'updatedAt'>;
    }
  >,
  urlApi: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'> = URL
): Map<string, CachedCoverObjectUrl> {
  const nextMap = new Map<string, CachedCoverObjectUrl>();
  const retainedUrls = new Set<string>();

  for (const rec of books) {
    if (!rec.coverBlob) continue;
    const signature = buildOfflineCoverSignature(rec);
    const existing = prevMap.get(rec.bookId);
    if (existing && existing.signature === signature) {
      nextMap.set(rec.bookId, existing);
      retainedUrls.add(existing.url);
    } else {
      const url = urlApi.createObjectURL(rec.coverBlob);
      nextMap.set(rec.bookId, { blob: rec.coverBlob, signature, url });
    }
  }

  for (const entry of prevMap.values()) {
    if (!retainedUrls.has(entry.url)) {
      urlApi.revokeObjectURL(entry.url);
    }
  }

  return nextMap;
}

export const DownloadsContext = createContext<DownloadsContextValue | null>(null);
const DownloadsPresenceContext = createContext(false);

const setItemsMap = updateDownloadsItemsMap;
const setProgressMap = updateDownloadsProgressMap;
const setSyncStatusMap = updateDownloadsSyncStatusMap;
const setPendingSyncCount = (count: number) =>
  useDownloadsStore.setState((state) =>
    state.pendingSyncCount === count ? state : { pendingSyncCount: count }
  );
const setSyncing = (syncing: boolean) =>
  useDownloadsStore.setState((state) => (state.syncing === syncing ? state : { syncing }));
const setIsOnline = (isOnline: boolean) =>
  useDownloadsStore.setState((state) => (state.isOnline === isOnline ? state : { isOnline }));

export function DownloadsProvider({ children }: { children: ReactNode }) {
  const hasDownloading = useDownloadsStore((s) => s.hasDownloading);
  const isOnline = useDownloadsStore((s) => s.isOnline);
  const downloadedCount = useDownloadsStore((s) => s.downloadedCount);

  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());
  const activeDownloadPromisesRef = useRef<Set<Promise<void>>>(new Set());
  const coverObjectUrlsRef = useRef<Map<string, CachedCoverObjectUrl>>(new Map());
  const webQueueRef = useRef<Array<BatchDownloadBookInput & { forceRedownload?: boolean }>>([]);
  const itemsMapRef = {
    get current(): Record<string, DownloadEntry> {
      return useDownloadsStore.getState().itemsMap;
    },
  };
  const syncingRef = useRef(false);
  const checkingUpdatesRef = useRef(false);
  const lastUpdateCheckMsRef = useRef(0);
  const retryableFailedIdsRef = useRef<Set<string>>(new Set());
  const nativeDownloadedAtRef = useRef<Record<string, string>>({});
  const speedTrackerRef = useRef<DownloadSpeedTracker>(new DownloadSpeedTracker());

  const applyNativeSnapshot = useCallback((snap: NativeDownloadsSnapshot) => {
    const now = Date.now();
    const next: Record<string, DownloadEntry> = {};
    const nextProgress: DownloadProgressMap = {};
    for (const item of snap.items) {
      let bytesPerSec: number | null = null;
      if (item.status === 'downloading') {
        bytesPerSec = speedTrackerRef.current.record(item.bookId, item.bytesDownloaded, now);
        nextProgress[item.bookId] = {
          bytesDownloaded: item.bytesDownloaded,
          totalBytes: item.totalBytes,
          bytesPerSec,
        };
      } else {
        speedTrackerRef.current.clear(item.bookId);
        if (item.status === 'queued') {
          nextProgress[item.bookId] = {
            bytesDownloaded: item.bytesDownloaded,
            totalBytes: item.totalBytes,
            bytesPerSec: null,
          };
        }
      }
      next[item.bookId] = { ...item, bytesPerSec };
    }
    const prevDownloadedAt = nativeDownloadedAtRef.current;
    const { nextDownloadedAtMap } = reconcileNativeSyncStatuses({}, prevDownloadedAt, snap.items);
    nativeDownloadedAtRef.current = nextDownloadedAtMap;
    const nextAvailableBytes = snap.availableBytes ?? null;
    const hasActiveDownloads = Object.keys(nextProgress).length > 0;

    applyDownloadsBatchUpdate((state) => {
      const nextSyncStatusMap = reconcileNativeSyncStatuses(
        state.syncStatusMap,
        prevDownloadedAt,
        snap.items
      ).nextSyncStatusMap;
      const prevProgKeys = Object.keys(state.progressMap);
      const nextProgKeys = Object.keys(nextProgress);
      const resolvedProgress =
        prevProgKeys.length === 0 && nextProgKeys.length === 0 ? state.progressMap : nextProgress;

      const prevItemKeys = Object.keys(state.itemsMap);
      const nextItemKeys = Object.keys(next);
      const resolvedItems =
        prevItemKeys.length === nextItemKeys.length &&
        nextItemKeys.every((k) => {
          const prevItem = state.itemsMap[k];
          const nextItem = next[k];
          return Boolean(prevItem && nextItem && isSameDownloadStructure(prevItem, nextItem));
        })
          ? state.itemsMap
          : next;

      let resolvedAvailable = nextAvailableBytes;
      if (state.availableBytes === nextAvailableBytes) {
        resolvedAvailable = state.availableBytes;
      } else if (
        hasActiveDownloads &&
        state.availableBytes !== null &&
        nextAvailableBytes !== null &&
        Math.abs(state.availableBytes - nextAvailableBytes) < 10 * 1024 * 1024
      ) {
        resolvedAvailable = state.availableBytes;
      }

      return {
        syncStatusMap: nextSyncStatusMap,
        progressMap: resolvedProgress,
        itemsMap: resolvedItems,
        availableBytes: resolvedAvailable,
        storageUnavailableReason: null,
        pendingSyncCount: snap.pendingSyncCount ?? 0,
        initialHydrated: true,
      };
    });
  }, []);

  const mountedRef = useRef(true);
  const ownerTokenRef = useRef<symbol | null>(null);
  if (!ownerTokenRef.current) {
    ownerTokenRef.current = Symbol('DownloadsProvider');
  }

  const refreshWebState = useCallback(async () => {
    const { countPendingSyncItems, getStorageEstimate, listOfflineBooks } = await loadOfflineDb();
    const [books, pending, storage] = await Promise.all([
      listOfflineBooks(),
      countPendingSyncItems(),
      getStorageEstimate(),
    ]);
    if (!mountedRef.current) return;

    const nextCoverUrls = reconcileCoverObjectUrls(coverObjectUrlsRef.current, books);
    coverObjectUrlsRef.current = nextCoverUrls;
    const downloadedEntries: Record<string, DownloadEntry> = {};

    for (const rec of books) {
      const coverObjectUrl = nextCoverUrls.get(rec.bookId)?.url ?? null;
      const primarySeries = getBookPrimarySeries({
        ...rec.detail,
        seriesList: rec.detail.seriesList ?? [],
      });
      downloadedEntries[rec.bookId] = {
        bookId: rec.bookId,
        title: rec.detail.title,
        author: rec.detail.author,
        coverUrl: rec.detail.coverUrl,
        durationSec: rec.detail.durationSec,
        status: 'downloaded',
        bytesDownloaded: rec.totalBytes,
        totalBytes: rec.totalBytes,
        error: null,
        downloadedAt: rec.downloadedAt,
        progress: rec.detail.progress,
        localCoverObjectUrl: coverObjectUrl,
        tracks: toTrackDigests(rec.detail.tracks),
        ebooks: (rec.detail.ebooks ?? []).map((eb) => ({
          id: eb.id,
          sha256: eb.sha256,
          filename: eb.filename,
          sizeBytes: eb.sizeBytes,
        })),
        hasAudio: rec.detail.tracks.length > 0,
        hasEbook: (rec.detail.ebooks?.length ?? 0) > 0,
        detailUpdatedAt: rec.detail.updatedAt ?? null,
        libraryId: rec.detail.libraryId,
        series: primarySeries.name,
        seriesId: primarySeries.id,
        seriesIndex: primarySeries.sequence,
      };
    }

    applyDownloadsBatchUpdate((state) => {
      const merged: Record<string, DownloadEntry> = { ...downloadedEntries };
      for (const [id, entry] of Object.entries(state.itemsMap)) {
        if (
          (entry.status === 'downloading' ||
            entry.status === 'queued' ||
            entry.status === 'saving') &&
          (!merged[id] ||
            abortControllersRef.current.has(id) ||
            webQueueRef.current.some((q) => q.id === id))
        ) {
          merged[id] = entry;
        }
      }
      return {
        itemsMap: merged,
        availableBytes: storage.availableBytes,
        storageUnavailableReason: storage.unavailableReason,
        pendingSyncCount: pending,
        initialHydrated: true,
      };
    });
  }, []);

  const refresh = useCallback(async () => {
    if (isNativeAndroid()) {
      const snap = getNativeDownloadsSnapshot();
      if (snap) {
        applyNativeSnapshot(snap);
      } else {
        useDownloadsStore.setState((state) =>
          state.initialHydrated ? state : { initialHydrated: true }
        );
      }
      return;
    }
    await refreshWebState();
  }, [applyNativeSnapshot, refreshWebState]);

  const syncNow = useCallback(async () => {
    if (isNativeAndroid()) {
      nativeSyncOfflineProgress();
      void loadWebDownloads()
        .then(({ flushWebPreferencesAndNotesQueue }) => flushWebPreferencesAndNotesQueue())
        .catch(() => {});
      return;
    }
    if (syncingRef.current || !mountedRef.current) {
      return;
    }
    syncingRef.current = true;
    setSyncing(true);
    try {
      const { flushWebOfflineSyncQueue } = await loadWebDownloads();
      const { syncedProgress, remainingCount } = await flushWebOfflineSyncQueue();
      if (!mountedRef.current) return;
      if (syncedProgress.length > 0) {
        invalidateProgressQueries(syncedProgress.map((p) => p.bookId));
        window.dispatchEvent(
          new CustomEvent(OFFLINE_PROGRESS_SYNCED_EVENT, { detail: syncedProgress })
        );
      }
      setPendingSyncCount(remainingCount);
      await refreshWebState();
    } finally {
      syncingRef.current = false;
      if (mountedRef.current) {
        setSyncing(false);
      }
    }
  }, [refreshWebState]);

  // Refresh pending sync count when Service Worker Background Sync completes
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      return;
    }
    const onSwMessage = (event: MessageEvent) => {
      const data = event.data as {
        type?: string;
        bookIds?: unknown;
        syncedProgress?: unknown;
        bookmarkRemaps?: Array<{ bookId: string; localId: string; bookmark: unknown }>;
      } | null;
      if (data?.type === 'OFFLINE_SYNC_COMPLETE') {
        if (Array.isArray(data.bookmarkRemaps)) {
          for (const remap of data.bookmarkRemaps) {
            if (remap && typeof remap.bookId === 'string' && typeof remap.localId === 'string') {
              window.dispatchEvent(
                new CustomEvent('audiobook-offline-bookmark-remapped', {
                  detail: remap,
                })
              );
            }
          }
        }
        if (Array.isArray(data.syncedProgress) && data.syncedProgress.length > 0) {
          window.dispatchEvent(
            new CustomEvent(OFFLINE_PROGRESS_SYNCED_EVENT, { detail: data.syncedProgress })
          );
        }
        if (Array.isArray(data.bookIds) && data.bookIds.length > 0) {
          const validIds = data.bookIds.filter((id): id is string => typeof id === 'string');
          if (validIds.length > 0) {
            invalidateProgressQueries(validIds);
          }
        }
        void refreshWebState();
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', onSwMessage);
    };
  }, [refreshWebState]);

  // Initial load + native event listeners
  useEffect(() => {
    mountedRef.current = true;
    ensureNativeCallbacksRegistered();
    void refresh();

    if (isNativeAndroid()) {
      const handleNative = (e: Event) => {
        const snap = (e as CustomEvent<NativeDownloadsSnapshot>).detail;
        if (snap) applyNativeSnapshot(snap);
      };
      const handleNativeProgress = (e: Event) => {
        const update = (e as CustomEvent<NativeDownloadProgressUpdate>).detail;
        if (!update || !update.bookId) return;
        const now = Date.now();
        const bytesPerSec = speedTrackerRef.current.record(
          update.bookId,
          update.bytesDownloaded,
          now
        );
        setProgressMap((prev) => {
          const existing = prev[update.bookId];
          if (
            existing &&
            existing.bytesDownloaded === update.bytesDownloaded &&
            existing.totalBytes === update.totalBytes &&
            existing.bytesPerSec === bytesPerSec
          ) {
            return prev;
          }
          return {
            ...prev,
            [update.bookId]: {
              bytesDownloaded: update.bytesDownloaded,
              totalBytes: update.totalBytes,
              bytesPerSec,
            },
          };
        });
      };
      window.addEventListener(NATIVE_DOWNLOADS_EVENT, handleNative);
      window.addEventListener(NATIVE_DOWNLOAD_PROGRESS_EVENT, handleNativeProgress);
      return () => {
        mountedRef.current = false;
        window.removeEventListener(NATIVE_DOWNLOADS_EVENT, handleNative);
        window.removeEventListener(NATIVE_DOWNLOAD_PROGRESS_EVENT, handleNativeProgress);
      };
    }

    const handlePendingChanged = () => {
      void loadOfflineDb().then(({ countPendingSyncItems }) =>
        countPendingSyncItems().then((count) => {
          if (mountedRef.current) setPendingSyncCount(count);
        })
      );
    };
    const unregisterTeardown = registerDownloadsTeardownHandler(async () => {
      webQueueRef.current = [];
      retryableFailedIdsRef.current.clear();
      for (const controller of abortControllersRef.current.values()) {
        controller.abort();
      }
      abortControllersRef.current.clear();
      if (activeDownloadPromisesRef.current.size > 0) {
        await Promise.allSettled(Array.from(activeDownloadPromisesRef.current));
      }
      for (const entry of coverObjectUrlsRef.current.values()) {
        URL.revokeObjectURL(entry.url);
      }
      coverObjectUrlsRef.current.clear();
    });
    window.addEventListener(PENDING_SYNC_CHANGED_EVENT, handlePendingChanged);
    return () => {
      mountedRef.current = false;
      unregisterTeardown();
      window.removeEventListener(PENDING_SYNC_CHANGED_EVENT, handlePendingChanged);
      for (const controller of abortControllersRef.current.values()) {
        controller.abort();
      }
      abortControllersRef.current.clear();
      webQueueRef.current = [];
      for (const entry of coverObjectUrlsRef.current.values()) {
        URL.revokeObjectURL(entry.url);
      }
      coverObjectUrlsRef.current.clear();
    };
  }, [applyNativeSnapshot, refresh]);

  const runSingleWebDownload = useCallback(
    async (bookId: string, meta?: BatchDownloadBookInput) => {
      if (abortControllersRef.current.has(bookId)) {
        return;
      }

      const controller = new AbortController();
      abortControllersRef.current.set(bookId, controller);
      retryableFailedIdsRef.current.delete(bookId);
      speedTrackerRef.current.clear(bookId);

      setProgressMap((prev) => ({
        ...prev,
        [bookId]: {
          bytesDownloaded: 0,
          totalBytes: itemsMapRef.current[bookId]?.totalBytes ?? meta?.sizeBytes ?? 0,
          bytesPerSec: null,
        },
      }));
      setItemsMap((prev) => ({
        ...prev,
        [bookId]: {
          bookId,
          title: prev[bookId]?.title ?? meta?.title ?? 'Downloading audiobook...',
          author: prev[bookId]?.author ?? meta?.author ?? null,
          coverUrl: prev[bookId]?.coverUrl ?? meta?.coverUrl ?? null,
          durationSec: prev[bookId]?.durationSec ?? meta?.durationSec ?? 0,
          status: 'downloading',
          bytesDownloaded: 0,
          totalBytes: prev[bookId]?.totalBytes ?? meta?.sizeBytes ?? 0,
          bytesPerSec: null,
          error: null,
          downloadedAt: null,
          progress: prev[bookId]?.progress ?? null,
        },
      }));

      const runPromise = (async () => {
        try {
          const { downloadBookToWeb } = await loadWebDownloads();
          await downloadBookToWeb(bookId, {
            signal: controller.signal,
            onProgress: (prog) => {
              if (!mountedRef.current) return;
              let bytesPerSec: number | null = null;
              if (prog.phase === 'downloading') {
                bytesPerSec = speedTrackerRef.current.record(prog.bookId, prog.bytesDownloaded);
              } else {
                speedTrackerRef.current.clear(prog.bookId);
              }
              const nextStatus: DownloadStatus = prog.phase === 'saving' ? 'saving' : 'downloading';
              setProgressMap((prev) => ({
                ...prev,
                [bookId]: {
                  bytesDownloaded: prog.bytesDownloaded,
                  totalBytes: prog.totalBytes,
                  bytesPerSec,
                },
              }));
              setItemsMap((prev) => {
                const existing = prev[bookId];
                if (
                  existing &&
                  existing.status === nextStatus &&
                  existing.title === prog.title &&
                  existing.author === prog.author &&
                  existing.coverUrl === prog.coverUrl
                ) {
                  return prev;
                }
                return {
                  ...prev,
                  [bookId]: {
                    bookId: prog.bookId,
                    title: prog.title,
                    author: prog.author,
                    coverUrl: prog.coverUrl,
                    durationSec: existing?.durationSec ?? meta?.durationSec ?? 0,
                    status: nextStatus,
                    bytesDownloaded: prog.bytesDownloaded,
                    totalBytes: prog.totalBytes,
                    bytesPerSec,
                    error: null,
                    downloadedAt: null,
                    progress: existing?.progress ?? null,
                  },
                };
              });
            },
          });
          if (abortControllersRef.current.get(bookId) === controller) {
            abortControllersRef.current.delete(bookId);
          }
          speedTrackerRef.current.clear(bookId);
          if (!mountedRef.current) return;
          setProgressMap((prev) => {
            if (!(bookId in prev)) return prev;
            const next = { ...prev };
            delete next[bookId];
            return next;
          });
          setSyncStatusMap((prev) => ({ ...prev, [bookId]: 'current' }));
          await refreshWebState();
          if (!mountedRef.current) return;
          window.dispatchEvent(
            new CustomEvent<{ bookId: string }>(DOWNLOAD_COMPLETED_EVENT, { detail: { bookId } })
          );
        } catch (err) {
          const isCurrentController = abortControllersRef.current.get(bookId) === controller;
          if (isCurrentController) {
            speedTrackerRef.current.clear(bookId);
            if (mountedRef.current) {
              setProgressMap((prev) => {
                if (!(bookId in prev)) return prev;
                const next = { ...prev };
                delete next[bookId];
                return next;
              });
            }
          }
          if ((err as Error)?.name === 'AbortError') {
            if (isCurrentController) {
              abortControllersRef.current.delete(bookId);
              if (mountedRef.current) {
                setItemsMap((prev) => {
                  const next = { ...prev };
                  delete next[bookId];
                  return next;
                });
                await refreshWebState();
              }
            }
          } else if (isCurrentController && mountedRef.current) {
            const status = getSyncErrorStatus(err);
            if (status === null || !isPermanentSyncHttpStatus(status)) {
              retryableFailedIdsRef.current.add(bookId);
            }
            const message = err instanceof Error ? err.message : 'Download failed';
            const intactExisting = await loadOfflineDb()
              .then(({ getOfflineBook }) => getOfflineBook(bookId))
              .catch(() => null);
            if (intactExisting && intactExisting.detail.tracks.length > 0 && mountedRef.current) {
              await refreshWebState();
            } else if (mountedRef.current) {
              setItemsMap((prev) => ({
                ...prev,
                [bookId]: {
                  ...(prev[bookId] ?? {
                    bookId,
                    title: meta?.title ?? 'Download failed',
                    author: meta?.author ?? null,
                    coverUrl: meta?.coverUrl ?? null,
                    durationSec: meta?.durationSec ?? 0,
                    bytesDownloaded: 0,
                    totalBytes: meta?.sizeBytes ?? 0,
                    downloadedAt: null,
                    progress: null,
                  }),
                  bytesPerSec: null,
                  status: 'failed',
                  error: message,
                },
              }));
            }
          }
        } finally {
          if (abortControllersRef.current.get(bookId) === controller) {
            speedTrackerRef.current.clear(bookId);
            abortControllersRef.current.delete(bookId);
          }
        }
      })();
      activeDownloadPromisesRef.current.add(runPromise);
      try {
        await runPromise;
      } finally {
        activeDownloadPromisesRef.current.delete(runPromise);
      }
    },
    [refreshWebState]
  );

  const drainWebQueue = useCallback(async () => {
    if (!mountedRef.current) return;
    while (
      mountedRef.current &&
      abortControllersRef.current.size === 0 &&
      webQueueRef.current.length > 0
    ) {
      const nextBook = webQueueRef.current.shift();
      if (!nextBook) continue;
      if (
        (!nextBook.forceRedownload && itemsMapRef.current[nextBook.id]?.status === 'downloaded') ||
        abortControllersRef.current.has(nextBook.id)
      ) {
        continue;
      }
      await runSingleWebDownload(nextBook.id, nextBook);
    }
  }, [runSingleWebDownload]);

  const retryFailedWebDownloads = useCallback(() => {
    if (isNativeAndroid()) return;
    const ids = Array.from(retryableFailedIdsRef.current);
    if (ids.length === 0) return;
    retryableFailedIdsRef.current.clear();
    const toRetry: BatchDownloadBookInput[] = [];
    for (const id of ids) {
      const existing = itemsMapRef.current[id];
      if (existing?.status !== 'failed' || abortControllersRef.current.has(id)) {
        continue;
      }
      toRetry.push({
        id,
        title: existing.title,
        author: existing.author,
        coverUrl: existing.coverUrl,
        durationSec: existing.durationSec,
        sizeBytes: existing.totalBytes,
      });
    }
    if (toRetry.length === 0) return;
    const queuedIds = new Set(webQueueRef.current.map((b) => b.id));
    const newlyQueued: BatchDownloadBookInput[] = [];
    for (const item of toRetry) {
      if (!queuedIds.has(item.id)) {
        webQueueRef.current.push(item);
        newlyQueued.push(item);
      }
    }
    if (newlyQueued.length > 0) {
      setItemsMap((prev) => {
        const next = { ...prev };
        for (const item of newlyQueued) {
          const cur = next[item.id];
          if (cur && cur.status === 'failed') {
            next[item.id] = { ...cur, status: 'queued', error: null };
          }
        }
        return next;
      });
    }
    void drainWebQueue();
  }, [drainWebQueue]);

  const enqueueWebSingleDownload = useCallback(
    async (bookId: string, opts?: { forceRedownload?: boolean }) => {
      if (abortControllersRef.current.has(bookId)) {
        return;
      }
      const existingQueued = webQueueRef.current.find((item) => item.id === bookId);
      if (existingQueued) {
        if (opts?.forceRedownload) {
          existingQueued.forceRedownload = true;
        }
        await drainWebQueue();
        return;
      }
      const existing = itemsMapRef.current[bookId];
      webQueueRef.current.push({
        id: bookId,
        title: existing?.title,
        author: existing?.author,
        coverUrl: existing?.coverUrl,
        durationSec: existing?.durationSec,
        sizeBytes: existing?.totalBytes,
        ...(opts?.forceRedownload ? { forceRedownload: true } : {}),
      });
      if (abortControllersRef.current.size > 0) {
        setItemsMap((prev) => ({
          ...prev,
          [bookId]: {
            bookId,
            title: prev[bookId]?.title ?? 'Downloading audiobook...',
            author: prev[bookId]?.author ?? null,
            coverUrl: prev[bookId]?.coverUrl ?? null,
            durationSec: prev[bookId]?.durationSec ?? 0,
            status: 'queued',
            bytesDownloaded: 0,
            totalBytes: prev[bookId]?.totalBytes ?? 0,
            bytesPerSec: null,
            error: null,
            downloadedAt: prev[bookId]?.downloadedAt ?? null,
            progress: prev[bookId]?.progress ?? null,
          },
        }));
      }
      await drainWebQueue();
    },
    [drainWebQueue]
  );

  const downloadBook = useCallback(
    async (bookId: string) => {
      if (isNativeAndroid()) {
        nativeDownloadBook(bookId);
        return;
      }
      retryableFailedIdsRef.current.delete(bookId);
      await enqueueWebSingleDownload(bookId);
    },
    [enqueueWebSingleDownload]
  );

  const retryDownload = useCallback(
    async (bookId: string) => {
      if (isNativeAndroid()) {
        nativeDownloadBook(bookId);
        return;
      }
      retryableFailedIdsRef.current.delete(bookId);
      await enqueueWebSingleDownload(bookId);
    },
    [enqueueWebSingleDownload]
  );

  const redownloadBook = useCallback(
    async (bookId: string) => {
      if (isNativeAndroid()) {
        if (!nativeRedownloadBook(bookId)) {
          nativeDeleteDownload(bookId);
          nativeDownloadBook(bookId);
        }
        return;
      }
      await enqueueWebSingleDownload(bookId, { forceRedownload: true });
    },
    [enqueueWebSingleDownload]
  );

  const checkDownloadUpdates = useCallback(
    async (opts?: { force?: boolean }) => {
      if (checkingUpdatesRef.current) {
        return;
      }
      const now = Date.now();
      if (!opts?.force && now - lastUpdateCheckMsRef.current < 15_000) {
        return;
      }

      const downloaded = Object.values(itemsMapRef.current).filter(
        (item) => item.status === 'downloaded'
      );
      if (downloaded.length === 0) {
        return;
      }

      checkingUpdatesRef.current = true;
      lastUpdateCheckMsRef.current = now;
      try {
        const res = await booksApi.checkDownloads(downloaded.map((d) => d.bookId));
        const nextStatuses: Record<string, DownloadSyncStatus> = {};
        const booksToRefresh: string[] = [];

        for (const entry of downloaded) {
          const remote = res.items[entry.bookId];
          if (!remote || remote.status === 'missing') {
            nextStatuses[entry.bookId] = 'removed';
            continue;
          }
          const ebooksChanged = (() => {
            if (!remote.ebooks || !entry.ebooks) return false;
            if (remote.ebooks.length !== entry.ebooks.length) return true;
            const localById = new Map(entry.ebooks.map((e) => [e.id, e]));
            return remote.ebooks.some((r) => {
              const l = localById.get(r.id);
              return !l || l.sha256 !== r.sha256;
            });
          })();
          if (!entry.tracks || entry.tracks.length === 0) {
            nextStatuses[entry.bookId] = ebooksChanged
              ? 'update_available'
              : entry.hasEbook
                ? 'current'
                : 'unknown';
            if (
              !ebooksChanged &&
              entry.hasEbook &&
              (remote.title !== entry.title ||
                remote.author !== entry.author ||
                remote.coverUrl !== entry.coverUrl ||
                (remote.updatedAt &&
                  entry.detailUpdatedAt &&
                  remote.updatedAt !== entry.detailUpdatedAt))
            ) {
              booksToRefresh.push(entry.bookId);
            }
            continue;
          }
          const trackStatus = compareTracksForUpdate(entry.tracks, remote.tracks);
          nextStatuses[entry.bookId] =
            trackStatus === 'current' && ebooksChanged ? 'update_available' : trackStatus;
          if (
            trackStatus === 'current' &&
            !ebooksChanged &&
            (remote.title !== entry.title ||
              remote.author !== entry.author ||
              remote.coverUrl !== entry.coverUrl ||
              Math.abs(remote.durationSec - entry.durationSec) > 0.5 ||
              (remote.updatedAt &&
                entry.detailUpdatedAt &&
                remote.updatedAt !== entry.detailUpdatedAt) ||
              entry.tracks.some((t) => !t.fingerprint))
          ) {
            booksToRefresh.push(entry.bookId);
          }
        }

        if (!mountedRef.current) return;
        setSyncStatusMap((prev) => ({ ...prev, ...nextStatuses }));

        if (booksToRefresh.length > 0) {
          if (isNativeAndroid()) {
            for (const id of booksToRefresh) {
              nativeRefreshDownloadedMetadata(id);
            }
          } else {
            const { refreshOfflineBookMetadata } = await loadWebDownloads();
            let anyRefreshed = false;
            const REFRESH_CONCURRENCY = 3;
            let cursor = 0;
            const workers = Array.from(
              { length: Math.min(REFRESH_CONCURRENCY, booksToRefresh.length) },
              async () => {
                while (cursor < booksToRefresh.length && mountedRef.current) {
                  const id = booksToRefresh[cursor++]!;
                  try {
                    const fresh = await booksApi.getBook(id);
                    if (!mountedRef.current) return;
                    if (await refreshOfflineBookMetadata(id, fresh)) {
                      anyRefreshed = true;
                    }
                  } catch {
                    // Best-effort metadata refresh
                  }
                }
              }
            );
            await Promise.all(workers);
            if (anyRefreshed && mountedRef.current) {
              await refreshWebState();
            }
          }
        }
      } catch {
        // Ignore transient network errors during background download checks
      } finally {
        checkingUpdatesRef.current = false;
      }
    },
    [refreshWebState]
  );

  const reconcileWithBookDetail = useCallback(
    (detail: BookDetail) => {
      const entry = itemsMapRef.current[detail.id];
      if (entry?.status !== 'downloaded') {
        return;
      }
      const hasDetailEbooks = (detail.ebooks?.length ?? 0) > 0;
      if (detail.missingAt || (detail.tracks.length === 0 && !hasDetailEbooks)) {
        setSyncStatusMap((prev) => ({ ...prev, [detail.id]: 'removed' }));
        return;
      }
      const ebooksChanged = (() => {
        if (!entry.ebooks) return false;
        const nextEbooks = detail.ebooks ?? [];
        if (nextEbooks.length !== entry.ebooks.length) return true;
        const localById = new Map(entry.ebooks.map((e) => [e.id, e]));
        return nextEbooks.some((r) => {
          const l = localById.get(r.id);
          return !l || l.sha256 !== r.sha256;
        });
      })();
      if (!entry.tracks || entry.tracks.length === 0) {
        if (hasDetailEbooks) {
          setSyncStatusMap((prev) => ({
            ...prev,
            [detail.id]: ebooksChanged ? 'update_available' : 'current',
          }));
        }
        return;
      }
      const trackStatus = compareTracksForUpdate(entry.tracks, detail.tracks);
      const nextStatus =
        trackStatus === 'current' && ebooksChanged ? 'update_available' : trackStatus;
      setSyncStatusMap((prev) => ({ ...prev, [detail.id]: nextStatus }));
      if (nextStatus === 'current') {
        const needsRefresh =
          detail.title !== entry.title ||
          detail.author !== entry.author ||
          detail.coverUrl !== entry.coverUrl ||
          Math.abs(detail.durationSec - entry.durationSec) > 0.5 ||
          (detail.updatedAt &&
            entry.detailUpdatedAt &&
            detail.updatedAt !== entry.detailUpdatedAt) ||
          entry.tracks.some((t) => !t.fingerprint);
        if (needsRefresh) {
          if (isNativeAndroid()) {
            nativeRefreshDownloadedMetadata(detail.id);
          } else {
            void loadWebDownloads()
              .then(({ refreshOfflineBookMetadata }) =>
                refreshOfflineBookMetadata(detail.id, detail)
              )
              .then((updated) => {
                if (updated) {
                  void refreshWebState();
                }
              })
              .catch(() => {
                // Non-fatal: retry once chunk is available
              });
          }
        }
      }
    },
    [refreshWebState]
  );

  const downloadBooks = useCallback(
    async (books: BatchDownloadBookInput[]) => {
      if (books.length === 0) return;
      if (isNativeAndroid()) {
        for (const book of books) {
          nativeDownloadBook(book.id);
        }
        return;
      }

      const queuedIds = new Set(webQueueRef.current.map((b) => b.id));
      const toQueue: BatchDownloadBookInput[] = [];
      for (const book of books) {
        if (
          itemsMapRef.current[book.id]?.status === 'downloaded' ||
          abortControllersRef.current.has(book.id) ||
          queuedIds.has(book.id)
        ) {
          continue;
        }
        queuedIds.add(book.id);
        toQueue.push(book);
      }
      if (toQueue.length === 0) return;

      setItemsMap((prev) => {
        const next = { ...prev };
        for (const book of toQueue) {
          if (next[book.id]?.status === 'downloaded') continue;
          next[book.id] = {
            bookId: book.id,
            title: next[book.id]?.title ?? book.title ?? 'Queued for download...',
            author: next[book.id]?.author ?? book.author ?? null,
            coverUrl: next[book.id]?.coverUrl ?? book.coverUrl ?? null,
            durationSec: next[book.id]?.durationSec ?? book.durationSec ?? 0,
            status: 'queued',
            bytesDownloaded: 0,
            totalBytes: book.sizeBytes ?? next[book.id]?.totalBytes ?? 0,
            error: null,
            downloadedAt: null,
            progress: next[book.id]?.progress ?? null,
          };
        }
        return next;
      });

      webQueueRef.current.push(...toQueue);
      void drainWebQueue();
    },
    [drainWebQueue]
  );

  const cancelDownload = useCallback(
    async (bookId: string) => {
      retryableFailedIdsRef.current.delete(bookId);
      speedTrackerRef.current.clear(bookId);
      if (isNativeAndroid()) {
        nativeCancelDownload(bookId);
        return;
      }
      webQueueRef.current = webQueueRef.current.filter((item) => item.id !== bookId);
      const controller = abortControllersRef.current.get(bookId);
      if (controller) {
        controller.abort();
        abortControllersRef.current.delete(bookId);
      }
      setProgressMap((prev) => {
        if (!(bookId in prev)) return prev;
        const next = { ...prev };
        delete next[bookId];
        return next;
      });
      setItemsMap((prev) => {
        const next = { ...prev };
        delete next[bookId];
        return next;
      });
      await refreshWebState();
    },
    [refreshWebState]
  );

  const cancelDownloads = useCallback(
    async (bookIds: string[]) => {
      if (bookIds.length === 0) return;
      for (const bookId of bookIds) {
        retryableFailedIdsRef.current.delete(bookId);
        speedTrackerRef.current.clear(bookId);
      }
      if (isNativeAndroid()) {
        for (const bookId of bookIds) {
          nativeCancelDownload(bookId);
        }
        return;
      }
      const idSet = new Set(bookIds);
      webQueueRef.current = webQueueRef.current.filter((item) => !idSet.has(item.id));
      for (const bookId of bookIds) {
        const controller = abortControllersRef.current.get(bookId);
        if (controller) {
          controller.abort();
          abortControllersRef.current.delete(bookId);
        }
      }
      setProgressMap((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const bookId of bookIds) {
          if (bookId in next) {
            delete next[bookId];
            changed = true;
          }
        }
        return changed ? next : prev;
      });
      setItemsMap((prev) => {
        const next = { ...prev };
        for (const bookId of bookIds) {
          if (next[bookId]?.status !== 'downloaded') {
            delete next[bookId];
          }
        }
        return next;
      });
      await refreshWebState();
    },
    [refreshWebState]
  );

  const deleteDownload = useCallback(
    async (bookId: string) => {
      retryableFailedIdsRef.current.delete(bookId);
      speedTrackerRef.current.clear(bookId);
      if (isNativeAndroid()) {
        nativeDeleteDownload(bookId);
        return;
      }
      webQueueRef.current = webQueueRef.current.filter((item) => item.id !== bookId);
      const controller = abortControllersRef.current.get(bookId);
      if (controller) {
        controller.abort();
        abortControllersRef.current.delete(bookId);
      }
      setProgressMap((prev) => {
        if (!(bookId in prev)) return prev;
        const next = { ...prev };
        delete next[bookId];
        return next;
      });
      const { deleteOfflineBook } = await loadOfflineDb();
      await deleteOfflineBook(bookId);
      const entry = coverObjectUrlsRef.current.get(bookId);
      if (entry) {
        URL.revokeObjectURL(entry.url);
        coverObjectUrlsRef.current.delete(bookId);
      }
      if (!mountedRef.current) return;
      setItemsMap((prev) => {
        const next = { ...prev };
        delete next[bookId];
        return next;
      });
      setSyncStatusMap((prev) => {
        if (!(bookId in prev)) return prev;
        const next = { ...prev };
        delete next[bookId];
        return next;
      });
      await refreshWebState();
      if (!mountedRef.current) return;
      window.dispatchEvent(
        new CustomEvent<{ bookId: string }>(DOWNLOAD_DELETED_EVENT, { detail: { bookId } })
      );
    },
    [refreshWebState]
  );

  const deleteDownloads = useCallback(
    async (bookIds: string[]) => {
      if (bookIds.length === 0) return;
      for (const bookId of bookIds) {
        retryableFailedIdsRef.current.delete(bookId);
        speedTrackerRef.current.clear(bookId);
      }
      if (isNativeAndroid()) {
        for (const bookId of bookIds) {
          nativeDeleteDownload(bookId);
        }
        return;
      }
      const idSet = new Set(bookIds);
      webQueueRef.current = webQueueRef.current.filter((item) => !idSet.has(item.id));
      setProgressMap((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const bookId of bookIds) {
          if (bookId in next) {
            delete next[bookId];
            changed = true;
          }
        }
        return changed ? next : prev;
      });
      for (const bookId of bookIds) {
        const controller = abortControllersRef.current.get(bookId);
        if (controller) {
          controller.abort();
          abortControllersRef.current.delete(bookId);
        }
        const entry = coverObjectUrlsRef.current.get(bookId);
        if (entry) {
          URL.revokeObjectURL(entry.url);
          coverObjectUrlsRef.current.delete(bookId);
        }
      }
      const { deleteOfflineBook } = await loadOfflineDb();
      const DELETE_CONCURRENCY = 4;
      let deleteCursor = 0;
      const deleteWorkers = Array.from(
        { length: Math.min(DELETE_CONCURRENCY, bookIds.length) },
        async () => {
          while (deleteCursor < bookIds.length) {
            const bookId = bookIds[deleteCursor++]!;
            await deleteOfflineBook(bookId);
          }
        }
      );
      await Promise.all(deleteWorkers);
      if (!mountedRef.current) return;
      setItemsMap((prev) => {
        const next = { ...prev };
        for (const bookId of bookIds) {
          delete next[bookId];
        }
        return next;
      });
      setSyncStatusMap((prev) => {
        const next = { ...prev };
        let changed = false;
        for (const bookId of bookIds) {
          if (bookId in next) {
            delete next[bookId];
            changed = true;
          }
        }
        return changed ? next : prev;
      });
      await refreshWebState();
      if (!mountedRef.current) return;
      for (const bookId of bookIds) {
        window.dispatchEvent(
          new CustomEvent<{ bookId: string }>(DOWNLOAD_DELETED_EVENT, { detail: { bookId } })
        );
      }
    },
    [refreshWebState]
  );

  useEffect(() => {
    if (!hasDownloading) return;
    const id = window.setInterval(() => {
      const now = Date.now();
      setProgressMap((prev) => {
        let changed = false;
        const next: DownloadProgressMap = { ...prev };
        for (const [bookId, entry] of Object.entries(itemsMapRef.current)) {
          if (entry.status !== 'downloading') continue;
          const prevProg = prev[bookId];
          if (!prevProg) continue;
          const nextSpeed = speedTrackerRef.current.getSpeed(bookId, now);
          if ((prevProg.bytesPerSec ?? null) !== nextSpeed) {
            next[bookId] = { ...prevProg, bytesPerSec: nextSpeed };
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [hasDownloading]);

  // Online / offline listeners + automatic sync & retry on reconnect
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      void syncNow();
      void checkDownloadUpdates({ force: true });
      retryFailedWebDownloads();
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    const handleServerReconnected = () => {
      setIsOnline(true);
      void syncNow();
      void checkDownloadUpdates({ force: true });
      retryFailedWebDownloads();
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener(SERVER_RECONNECTED_EVENT, handleServerReconnected);

    if (typeof navigator !== 'undefined' && navigator.onLine) {
      if (isNativeAndroid()) {
        void syncNow();
      } else {
        // Avoid double IDB scans and loading web-downloads.ts on clean startups with 0 pending items.
        void loadOfflineDb()
          .then(({ countPendingSyncItems }) => countPendingSyncItems())
          .then((pending) => {
            if (pending > 0) {
              void syncNow();
            }
          })
          .catch(() => {});
      }
    }

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener(SERVER_RECONNECTED_EVENT, handleServerReconnected);
    };
  }, [checkDownloadUpdates, retryFailedWebDownloads, syncNow]);

  useEffect(() => {
    if (isOnline && downloadedCount > 0) {
      void checkDownloadUpdates();
    }
  }, [checkDownloadUpdates, downloadedCount, isOnline]);

  useLayoutEffect(() => {
    const token = ownerTokenRef.current!;
    claimDownloadsStoreOwner(token);
    return () => {
      resetDownloadsStore({ ownerToken: token });
    };
  }, []);

  useLayoutEffect(() => {
    claimDownloadsStoreOwner(ownerTokenRef.current!);
    const liveOnline =
      typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean'
        ? navigator.onLine
        : true;
    useDownloadsStore.setState({
      mounted: true,
      isOnline: liveOnline,
      downloadBook,
      retryDownload,
      redownloadBook,
      downloadBooks,
      cancelDownload,
      cancelDownloads,
      deleteDownload,
      deleteDownloads,
      checkDownloadUpdates,
      reconcileWithBookDetail,
      syncNow,
      refresh,
    });
  }, [
    cancelDownload,
    cancelDownloads,
    checkDownloadUpdates,
    deleteDownload,
    deleteDownloads,
    downloadBook,
    downloadBooks,
    reconcileWithBookDetail,
    redownloadBook,
    refresh,
    retryDownload,
    syncNow,
  ]);

  return (
    <DownloadsPresenceContext.Provider value={true}>{children}</DownloadsPresenceContext.Provider>
  );
}

export function useIsOnline(): boolean {
  const override = useContext(DownloadsContext);
  const storeOnline = useDownloadsStore((s) => s.isOnline);
  return override ? override.isOnline : storeOnline;
}

export function useIsBookDownloaded(bookId: string | null | undefined): boolean {
  const override = useContext(DownloadsContext);
  const storeDownloaded = useDownloadsStore((s) =>
    bookId ? s.itemsMap[bookId]?.status === 'downloaded' : false
  );
  if (override) {
    return bookId ? override.isDownloaded(bookId) : false;
  }
  return storeDownloaded;
}

export function useBookLocalCoverUrl(bookId: string | null | undefined): string | null {
  const override = useContext(DownloadsContext);
  const storeCoverUrl = useDownloadsStore((s) =>
    bookId ? (s.itemsMap[bookId]?.localCoverObjectUrl ?? null) : null
  );
  if (override) {
    return bookId ? (override.getDownload(bookId)?.localCoverObjectUrl ?? null) : null;
  }
  return storeCoverUrl;
}

function useDownloadsStoreFacade(): DownloadsContextValue & { mounted: boolean } {
  return useDownloadsStore(
    useShallow((s) => ({
      mounted: s.mounted,
      items: s.items,
      downloadedCount: s.downloadedCount,
      totalBytes: s.totalBytes,
      availableBytes: s.availableBytes,
      storageUnavailableReason: s.storageUnavailableReason,
      isOnline: s.isOnline,
      pendingSyncCount: s.pendingSyncCount,
      syncing: s.syncing,
      getDownload: s.getDownload,
      isDownloaded: s.isDownloaded,
      downloadBook: s.downloadBook,
      retryDownload: s.retryDownload,
      redownloadBook: s.redownloadBook,
      downloadBooks: s.downloadBooks,
      cancelDownload: s.cancelDownload,
      cancelDownloads: s.cancelDownloads,
      deleteDownload: s.deleteDownload,
      deleteDownloads: s.deleteDownloads,
      checkDownloadUpdates: s.checkDownloadUpdates,
      reconcileWithBookDetail: s.reconcileWithBookDetail,
      syncNow: s.syncNow,
      refresh: s.refresh,
    }))
  );
}

export function useDownloadEntry(bookId: string | null | undefined): DownloadEntry | null {
  const override = useContext(DownloadsContext);
  const storeEntry = useDownloadsStoreEntry(bookId);
  if (override) {
    return bookId ? override.getDownload(bookId) : null;
  }
  return storeEntry;
}

export function useDownloadsOptional(): DownloadsContextValue | null {
  const override = useContext(DownloadsContext);
  const inProvider = useContext(DownloadsPresenceContext);
  const storeValue = useDownloadsStoreFacade();
  if (override) return override;
  return storeValue.mounted || inProvider ? storeValue : null;
}

export function useDownloads(): DownloadsContextValue {
  const ctx = useDownloadsOptional();
  if (!ctx) throw new Error('useDownloads must be used within DownloadsProvider');
  return ctx;
}

export function useDownloadProgressMap(): DownloadProgressMap {
  return useDownloadsStore((s) => s.progressMap);
}

export function useDownloadProgress(
  bookId: string | null | undefined
): DownloadTransferProgress | null {
  const override = useContext(DownloadsContext);
  const storeProgress = useDownloadsStore((s) => (bookId ? (s.progressMap[bookId] ?? null) : null));
  if (override) {
    const entry = bookId ? override.getDownload(bookId) : null;
    if (!entry || (entry.status !== 'downloading' && entry.status !== 'queued')) return null;
    return {
      bytesDownloaded: entry.bytesDownloaded,
      totalBytes: entry.totalBytes,
      bytesPerSec: entry.bytesPerSec ?? null,
    };
  }
  return storeProgress;
}

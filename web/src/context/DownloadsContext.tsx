import {
  createContext,
  type ReactNode,
  use,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { booksApi } from '../lib/api/books';
import { DownloadSpeedTracker } from '../lib/download-speed';
import {
  compareTracksForUpdate,
  type DownloadSyncStatus,
  getSyncErrorStatus,
  isPermanentSyncHttpStatus,
  reconcileNativeSyncStatuses,
  type TrackDigest,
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
  type NativeDownloadStatus,
  type NativeDownloadsSnapshot,
  nativeCancelDownload,
  nativeDeleteDownload,
  nativeDownloadBook,
  nativeRedownloadBook,
  nativeRefreshDownloadedMetadata,
  nativeSyncOfflineProgress,
} from '../lib/native-bridge';
import type { OfflineBookRecord, StorageUnavailableReason } from '../lib/offline-db';
import { getBookPrimarySeries } from '../lib/sort';
import type { BookDetail, Progress } from '../types/api';

let offlineDbPromise: Promise<typeof import('../lib/offline-db')> | null = null;
const loadOfflineDb = () => (offlineDbPromise ??= import('../lib/offline-db'));
let webDownloadsPromise: Promise<typeof import('../lib/web-downloads')> | null = null;
const loadWebDownloads = () => (webDownloadsPromise ??= import('../lib/web-downloads'));

export const DOWNLOAD_DELETED_EVENT = 'audiobook:download-deleted';
export const DOWNLOAD_COMPLETED_EVENT = 'audiobook:download-completed';
export const PENDING_SYNC_CHANGED_EVENT = 'audiobook:pending-sync-changed';

export type DownloadStatus = NativeDownloadStatus | 'saving';

export interface BatchDownloadBookInput {
  id: string;
  title?: string;
  author?: string | null;
  coverUrl?: string | null;
  durationSec?: number;
  sizeBytes?: number;
}

export interface DownloadEntry {
  bookId: string;
  title: string;
  author: string | null;
  coverUrl: string | null;
  durationSec: number;
  status: DownloadStatus;
  bytesDownloaded: number;
  totalBytes: number;
  bytesPerSec?: number | null;
  error: string | null;
  downloadedAt: string | null;
  progress: Progress | null;
  localCoverObjectUrl?: string | null;
  tracks?: TrackDigest[];
  syncStatus?: DownloadSyncStatus;
  libraryId?: string | null;
  series?: string | null;
  seriesId?: string | null;
  seriesIndex?: string | null;
}

interface DownloadsContextValue {
  items: DownloadEntry[];
  downloadedCount: number;
  totalBytes: number;
  availableBytes: number | null;
  storageUnavailableReason: StorageUnavailableReason | null;
  isOnline: boolean;
  pendingSyncCount: number;
  syncing: boolean;
  getDownload: (bookId: string) => DownloadEntry | null;
  isDownloaded: (bookId: string) => boolean;
  downloadBook: (bookId: string) => Promise<void>;
  retryDownload: (bookId: string) => Promise<void>;
  redownloadBook: (bookId: string) => Promise<void>;
  downloadBooks: (books: BatchDownloadBookInput[]) => Promise<void>;
  cancelDownload: (bookId: string) => Promise<void>;
  cancelDownloads: (bookIds: string[]) => Promise<void>;
  deleteDownload: (bookId: string) => Promise<void>;
  deleteDownloads: (bookIds: string[]) => Promise<void>;
  checkDownloadUpdates: (opts?: { force?: boolean }) => Promise<void>;
  reconcileWithBookDetail: (detail: BookDetail) => void;
  syncNow: () => Promise<void>;
  refresh: () => Promise<void>;
}

export interface DownloadTransferProgress {
  bytesDownloaded: number;
  totalBytes: number;
  bytesPerSec: number | null;
}

export type DownloadProgressMap = Record<string, DownloadTransferProgress>;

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
    a.syncStatus === b.syncStatus &&
    (a.status !== 'downloaded' || a.totalBytes === b.totalBytes)
  );
}

interface DownloadsStore {
  getIsOnline: () => boolean;
  getIsBookDownloaded: (bookId: string) => boolean;
  getLocalCoverUrl: (bookId: string) => string | null;
  subscribeOnline: (listener: () => void) => () => void;
  subscribeBook: (bookId: string, listener: () => void) => () => void;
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
const DownloadProgressContext = createContext<DownloadProgressMap>({});
const DownloadsStoreContext = createContext<DownloadsStore | null>(null);

export function DownloadsProvider({ children }: { children: ReactNode }) {
  const [itemsMap, setItemsMap] = useState<Record<string, DownloadEntry>>({});
  const [progressMap, setProgressMap] = useState<DownloadProgressMap>({});
  const [syncStatusMap, setSyncStatusMap] = useState<Record<string, DownloadSyncStatus>>({});
  const [availableBytes, setAvailableBytes] = useState<number | null>(null);
  const [storageUnavailableReason, setStorageUnavailableReason] =
    useState<StorageUnavailableReason | null>(null);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());
  const coverObjectUrlsRef = useRef<Map<string, CachedCoverObjectUrl>>(new Map());
  const webQueueRef = useRef<BatchDownloadBookInput[]>([]);
  const webQueueRunningRef = useRef(false);
  const itemsMapRef = useRef<Record<string, DownloadEntry>>({});
  itemsMapRef.current = itemsMap;
  const isOnlineRef = useRef(isOnline);
  isOnlineRef.current = isOnline;
  const onlineListenersRef = useRef<Set<() => void>>(new Set());
  const bookListenersRef = useRef<Map<string, Set<() => void>>>(new Map());
  const prevStoreItemsRef = useRef<Record<string, DownloadEntry>>(itemsMap);
  const prevStoreOnlineRef = useRef<boolean>(isOnline);

  const downloadsStore = useMemo<DownloadsStore>(
    () => ({
      getIsOnline: () => isOnlineRef.current,
      getIsBookDownloaded: (bookId: string) => itemsMapRef.current[bookId]?.status === 'downloaded',
      getLocalCoverUrl: (bookId: string) =>
        itemsMapRef.current[bookId]?.localCoverObjectUrl ?? null,
      subscribeOnline: (listener: () => void) => {
        onlineListenersRef.current.add(listener);
        return () => {
          onlineListenersRef.current.delete(listener);
        };
      },
      subscribeBook: (bookId: string, listener: () => void) => {
        let set = bookListenersRef.current.get(bookId);
        if (!set) {
          set = new Set();
          bookListenersRef.current.set(bookId, set);
        }
        set.add(listener);
        return () => {
          const current = bookListenersRef.current.get(bookId);
          if (!current) return;
          current.delete(listener);
          if (current.size === 0) bookListenersRef.current.delete(bookId);
        };
      },
    }),
    []
  );

  useLayoutEffect(() => {
    const prev = prevStoreItemsRef.current;
    prevStoreItemsRef.current = itemsMap;
    if (prev === itemsMap || bookListenersRef.current.size === 0) return;
    for (const [bookId, listeners] of bookListenersRef.current) {
      const prevEntry = prev[bookId];
      const nextEntry = itemsMap[bookId];
      const prevDownloaded = prevEntry?.status === 'downloaded';
      const nextDownloaded = nextEntry?.status === 'downloaded';
      const prevCover = prevEntry?.localCoverObjectUrl ?? null;
      const nextCover = nextEntry?.localCoverObjectUrl ?? null;
      if (prevDownloaded !== nextDownloaded || prevCover !== nextCover) {
        for (const listener of listeners) listener();
      }
    }
  }, [itemsMap]);

  useLayoutEffect(() => {
    if (prevStoreOnlineRef.current === isOnline) return;
    prevStoreOnlineRef.current = isOnline;
    for (const listener of onlineListenersRef.current) listener();
  }, [isOnline]);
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
    setSyncStatusMap(
      (prev) => reconcileNativeSyncStatuses(prev, prevDownloadedAt, snap.items).nextSyncStatusMap
    );
    setProgressMap((prev) => {
      const prevKeys = Object.keys(prev);
      const nextKeys = Object.keys(nextProgress);
      if (prevKeys.length === 0 && nextKeys.length === 0) return prev;
      return nextProgress;
    });
    setItemsMap((prev) => {
      const prevKeys = Object.keys(prev);
      const nextKeys = Object.keys(next);
      if (
        prevKeys.length === nextKeys.length &&
        nextKeys.every((k) => {
          const prevItem = prev[k];
          const nextItem = next[k];
          return Boolean(prevItem && nextItem && isSameDownloadStructure(prevItem, nextItem));
        })
      ) {
        return prev;
      }
      return next;
    });
    const nextAvailableBytes = snap.availableBytes ?? null;
    const hasActiveDownloads = Object.keys(nextProgress).length > 0;
    setAvailableBytes((prev) => {
      if (prev === nextAvailableBytes) return prev;
      // Avoid re-rendering every BookCard/BookCover on each 400ms download chunk
      // when only a few megabytes of free space changed during an active transfer.
      if (
        hasActiveDownloads &&
        prev !== null &&
        nextAvailableBytes !== null &&
        Math.abs(prev - nextAvailableBytes) < 10 * 1024 * 1024
      ) {
        return prev;
      }
      return nextAvailableBytes;
    });
    setStorageUnavailableReason(null);
    setPendingSyncCount(snap.pendingSyncCount ?? 0);
  }, []);

  const mountedRef = useRef(true);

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
        libraryId: rec.detail.libraryId,
        series: primarySeries.name,
        seriesId: primarySeries.id,
        seriesIndex: primarySeries.sequence,
      };
    }

    setItemsMap((prev) => {
      const merged: Record<string, DownloadEntry> = { ...downloadedEntries };
      for (const [id, entry] of Object.entries(prev)) {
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
      return merged;
    });
    setAvailableBytes(storage.availableBytes);
    setStorageUnavailableReason(storage.unavailableReason);
    setPendingSyncCount(pending);
  }, []);

  const refresh = useCallback(async () => {
    if (isNativeAndroid()) {
      const snap = getNativeDownloadsSnapshot();
      if (snap) applyNativeSnapshot(snap);
      return;
    }
    await refreshWebState();
  }, [applyNativeSnapshot, refreshWebState]);

  const syncNow = useCallback(async () => {
    if (isNativeAndroid()) {
      nativeSyncOfflineProgress();
      return;
    }
    if (syncingRef.current) {
      return;
    }
    syncingRef.current = true;
    setSyncing(true);
    try {
      const { flushWebOfflineSyncQueue } = await loadWebDownloads();
      const { remainingCount } = await flushWebOfflineSyncQueue();
      setPendingSyncCount(remainingCount);
      await refreshWebState();
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, [refreshWebState]);

  // Refresh pending sync count when Service Worker Background Sync completes
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      return;
    }
    const onSwMessage = (event: MessageEvent) => {
      if ((event.data as { type?: string } | null)?.type === 'OFFLINE_SYNC_COMPLETE') {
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
    window.addEventListener(PENDING_SYNC_CHANGED_EVENT, handlePendingChanged);
    return () => {
      mountedRef.current = false;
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

      try {
        const { downloadBookToWeb } = await loadWebDownloads();
        await downloadBookToWeb(bookId, {
          signal: controller.signal,
          onProgress: (prog) => {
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
        speedTrackerRef.current.clear(bookId);
        setProgressMap((prev) => {
          if (!(bookId in prev)) return prev;
          const next = { ...prev };
          delete next[bookId];
          return next;
        });
        setSyncStatusMap((prev) => ({ ...prev, [bookId]: 'current' }));
        await refreshWebState();
        window.dispatchEvent(
          new CustomEvent<{ bookId: string }>(DOWNLOAD_COMPLETED_EVENT, { detail: { bookId } })
        );
      } catch (err) {
        const isCurrentController = abortControllersRef.current.get(bookId) === controller;
        if (isCurrentController) {
          speedTrackerRef.current.clear(bookId);
          setProgressMap((prev) => {
            if (!(bookId in prev)) return prev;
            const next = { ...prev };
            delete next[bookId];
            return next;
          });
        }
        if ((err as Error)?.name === 'AbortError') {
          if (isCurrentController) {
            abortControllersRef.current.delete(bookId);
            setItemsMap((prev) => {
              const next = { ...prev };
              delete next[bookId];
              return next;
            });
            await refreshWebState();
          }
        } else if (isCurrentController) {
          const status = getSyncErrorStatus(err);
          if (status === null || !isPermanentSyncHttpStatus(status)) {
            retryableFailedIdsRef.current.add(bookId);
          }
          const message = err instanceof Error ? err.message : 'Download failed';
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
      } finally {
        if (abortControllersRef.current.get(bookId) === controller) {
          speedTrackerRef.current.clear(bookId);
          abortControllersRef.current.delete(bookId);
        }
      }
    },
    [refreshWebState]
  );

  const drainWebQueue = useCallback(async () => {
    if (webQueueRunningRef.current || !mountedRef.current) return;
    webQueueRunningRef.current = true;
    try {
      while (mountedRef.current && webQueueRef.current.length > 0) {
        const nextBook = webQueueRef.current.shift();
        if (!nextBook) continue;
        if (
          itemsMapRef.current[nextBook.id]?.status === 'downloaded' ||
          abortControllersRef.current.has(nextBook.id)
        ) {
          continue;
        }
        await runSingleWebDownload(nextBook.id, nextBook);
      }
    } finally {
      webQueueRunningRef.current = false;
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
    for (const item of toRetry) {
      if (!queuedIds.has(item.id)) {
        webQueueRef.current.push(item);
      }
    }
    void drainWebQueue();
  }, [drainWebQueue]);

  const downloadBook = useCallback(
    async (bookId: string) => {
      if (isNativeAndroid()) {
        nativeDownloadBook(bookId);
        return;
      }
      retryableFailedIdsRef.current.delete(bookId);
      webQueueRef.current = webQueueRef.current.filter((item) => item.id !== bookId);
      await runSingleWebDownload(bookId);
    },
    [runSingleWebDownload]
  );

  const retryDownload = useCallback(
    async (bookId: string) => {
      if (isNativeAndroid()) {
        nativeDownloadBook(bookId);
        return;
      }
      retryableFailedIdsRef.current.delete(bookId);
      webQueueRef.current = webQueueRef.current.filter((item) => item.id !== bookId);
      await runSingleWebDownload(bookId);
    },
    [runSingleWebDownload]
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
      webQueueRef.current = webQueueRef.current.filter((item) => item.id !== bookId);
      await runSingleWebDownload(bookId);
    },
    [runSingleWebDownload]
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
          if (!entry.tracks || entry.tracks.length === 0) {
            nextStatuses[entry.bookId] = 'unknown';
            continue;
          }
          const trackStatus = compareTracksForUpdate(entry.tracks, remote.tracks);
          nextStatuses[entry.bookId] = trackStatus;
          if (
            trackStatus === 'current' &&
            (remote.title !== entry.title ||
              remote.author !== entry.author ||
              remote.coverUrl !== entry.coverUrl ||
              Math.abs(remote.durationSec - entry.durationSec) > 0.5 ||
              entry.tracks.some((t) => !t.fingerprint))
          ) {
            booksToRefresh.push(entry.bookId);
          }
        }

        setSyncStatusMap((prev) => ({ ...prev, ...nextStatuses }));

        if (booksToRefresh.length > 0) {
          if (isNativeAndroid()) {
            for (const id of booksToRefresh) {
              nativeRefreshDownloadedMetadata(id);
            }
          } else {
            const { refreshOfflineBookMetadata } = await loadWebDownloads();
            let anyRefreshed = false;
            for (const id of booksToRefresh) {
              try {
                const fresh = await booksApi.getBook(id);
                if (await refreshOfflineBookMetadata(id, fresh)) {
                  anyRefreshed = true;
                }
              } catch {
                // Best-effort metadata refresh
              }
            }
            if (anyRefreshed) {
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
      if (detail.missingAt || detail.tracks.length === 0) {
        setSyncStatusMap((prev) => ({ ...prev, [detail.id]: 'removed' }));
        return;
      }
      if (!entry.tracks || entry.tracks.length === 0) {
        return;
      }
      const nextStatus = compareTracksForUpdate(entry.tracks, detail.tracks);
      setSyncStatusMap((prev) => ({ ...prev, [detail.id]: nextStatus }));
      if (nextStatus === 'current') {
        const needsRefresh =
          detail.title !== entry.title ||
          detail.author !== entry.author ||
          detail.coverUrl !== entry.coverUrl ||
          Math.abs(detail.durationSec - entry.durationSec) > 0.5 ||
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
      const { deleteOfflineBook } = await loadOfflineDb();
      await deleteOfflineBook(bookId);
      const entry = coverObjectUrlsRef.current.get(bookId);
      if (entry) {
        URL.revokeObjectURL(entry.url);
        coverObjectUrlsRef.current.delete(bookId);
      }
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
      const { deleteOfflineBook } = await loadOfflineDb();
      for (const bookId of bookIds) {
        const controller = abortControllersRef.current.get(bookId);
        if (controller) {
          controller.abort();
          abortControllersRef.current.delete(bookId);
        }
        await deleteOfflineBook(bookId);
        const entry = coverObjectUrlsRef.current.get(bookId);
        if (entry) {
          URL.revokeObjectURL(entry.url);
          coverObjectUrlsRef.current.delete(bookId);
        }
      }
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
      for (const bookId of bookIds) {
        window.dispatchEvent(
          new CustomEvent<{ bookId: string }>(DOWNLOAD_DELETED_EVENT, { detail: { bookId } })
        );
      }
    },
    [refreshWebState]
  );

  const items = useMemo(
    () =>
      Object.values(itemsMap)
        .map((entry) => {
          const syncStatus = syncStatusMap[entry.bookId] ?? entry.syncStatus;
          return syncStatus ? { ...entry, syncStatus } : entry;
        })
        .sort((a, b) => {
          if (a.status !== b.status) {
            const aActive =
              a.status === 'downloading' || a.status === 'queued' || a.status === 'saving';
            const bActive =
              b.status === 'downloading' || b.status === 'queued' || b.status === 'saving';
            if (aActive && !bActive) return -1;
            if (bActive && !aActive) return 1;
          }
          return (b.downloadedAt ?? '').localeCompare(a.downloadedAt ?? '');
        }),
    [itemsMap, syncStatusMap]
  );

  const downloadedCount = useMemo(
    () => items.filter((i) => i.status === 'downloaded').length,
    [items]
  );

  const hasDownloading = useMemo(
    () => Object.values(itemsMap).some((i) => i.status === 'downloading'),
    [itemsMap]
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

  const totalBytes = useMemo(
    () =>
      items
        .filter((i) => i.status === 'downloaded')
        .reduce((sum, i) => sum + Math.max(0, i.totalBytes), 0),
    [items]
  );

  const getDownload = useCallback(
    (bookId: string) => {
      const entry = itemsMap[bookId];
      if (!entry) return null;
      const syncStatus = syncStatusMap[bookId] ?? entry.syncStatus;
      return syncStatus ? { ...entry, syncStatus } : entry;
    },
    [itemsMap, syncStatusMap]
  );

  const isDownloaded = useCallback(
    (bookId: string) => itemsMap[bookId]?.status === 'downloaded',
    [itemsMap]
  );

  const value = useMemo<DownloadsContextValue>(
    () => ({
      items,
      downloadedCount,
      totalBytes,
      availableBytes,
      storageUnavailableReason,
      isOnline,
      pendingSyncCount,
      syncing,
      getDownload,
      isDownloaded,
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
    }),
    [
      availableBytes,
      cancelDownload,
      cancelDownloads,
      checkDownloadUpdates,
      deleteDownload,
      deleteDownloads,
      downloadBook,
      downloadBooks,
      downloadedCount,
      getDownload,
      isDownloaded,
      isOnline,
      items,
      pendingSyncCount,
      reconcileWithBookDetail,
      redownloadBook,
      retryDownload,
      refresh,
      storageUnavailableReason,
      syncNow,
      syncing,
      totalBytes,
    ]
  );

  return (
    <DownloadsStoreContext.Provider value={downloadsStore}>
      <DownloadsContext.Provider value={value}>
        <DownloadProgressContext.Provider value={progressMap}>
          {children}
        </DownloadProgressContext.Provider>
      </DownloadsContext.Provider>
    </DownloadsStoreContext.Provider>
  );
}

export function useIsOnline(): boolean {
  const store = useContext(DownloadsStoreContext);
  if (!store) {
    return use(DownloadsContext)?.isOnline ?? true;
  }
  return useSyncExternalStore(store.subscribeOnline, store.getIsOnline, () => true);
}

export function useIsBookDownloaded(bookId: string | null | undefined): boolean {
  const store = useContext(DownloadsStoreContext);
  if (!store) {
    const ctx = use(DownloadsContext);
    return bookId ? (ctx?.isDownloaded(bookId) ?? false) : false;
  }
  const subscribe = useCallback(
    (listener: () => void) => (bookId ? store.subscribeBook(bookId, listener) : () => {}),
    [bookId, store]
  );
  const getSnapshot = useCallback(
    () => (bookId ? store.getIsBookDownloaded(bookId) : false),
    [bookId, store]
  );
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}

export function useBookLocalCoverUrl(bookId: string | null | undefined): string | null {
  const store = useContext(DownloadsStoreContext);
  if (!store) {
    const ctx = use(DownloadsContext);
    return bookId ? (ctx?.getDownload(bookId)?.localCoverObjectUrl ?? null) : null;
  }
  const subscribe = useCallback(
    (listener: () => void) => (bookId ? store.subscribeBook(bookId, listener) : () => {}),
    [bookId, store]
  );
  const getSnapshot = useCallback(
    () => (bookId ? store.getLocalCoverUrl(bookId) : null),
    [bookId, store]
  );
  return useSyncExternalStore(subscribe, getSnapshot, () => null);
}

export function useDownloads(): DownloadsContextValue {
  const ctx = useContext(DownloadsContext);
  if (!ctx) throw new Error('useDownloads must be used within DownloadsProvider');
  return ctx;
}

export function useDownloadsOptional(): DownloadsContextValue | null {
  return useContext(DownloadsContext);
}

export function useDownloadProgressMap(): DownloadProgressMap {
  return useContext(DownloadProgressContext);
}

export function useDownloadProgress(
  bookId: string | null | undefined
): DownloadTransferProgress | null {
  const progressMap = useContext(DownloadProgressContext);
  return bookId ? (progressMap[bookId] ?? null) : null;
}

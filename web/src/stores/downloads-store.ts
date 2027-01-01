import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import type { DownloadSyncStatus, TrackDigest } from '../lib/download-sync';
import type { NativeDownloadStatus } from '../lib/native-bridge';
import type { StorageUnavailableReason } from '../lib/offline-db';
import type { BookDetail, Progress } from '../types/api';

export type DownloadStatus = NativeDownloadStatus | 'saving';

export interface BatchDownloadBookInput {
  id: string;
  title?: string;
  author?: string | null;
  coverUrl?: string | null;
  durationSec?: number;
  sizeBytes?: number;
}

export interface EbookDigest {
  id: string;
  sha256: string;
  filename: string;
  sizeBytes: number;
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
  ebooks?: EbookDigest[];
  hasAudio?: boolean;
  hasEbook?: boolean;
  detailUpdatedAt?: string | null;
  syncStatus?: DownloadSyncStatus;
  libraryId?: string | null;
  series?: string | null;
  seriesId?: string | null;
  seriesIndex?: string | null;
}

export interface DownloadTransferProgress {
  bytesDownloaded: number;
  totalBytes: number;
  bytesPerSec: number | null;
}

export type DownloadProgressMap = Record<string, DownloadTransferProgress>;

export interface DownloadsActions {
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

export interface DownloadsContextValue extends DownloadsActions {
  items: DownloadEntry[];
  downloadedCount: number;
  totalBytes: number;
  availableBytes: number | null;
  storageUnavailableReason: StorageUnavailableReason | null;
  isOnline: boolean;
  pendingSyncCount: number;
  syncing: boolean;
}

export interface DownloadsStoreState extends DownloadsContextValue {
  mounted: boolean;
  initialHydrated: boolean;
  itemsMap: Record<string, DownloadEntry>;
  mergedItemsMap: Record<string, DownloadEntry>;
  syncStatusMap: Record<string, DownloadSyncStatus>;
  progressMap: DownloadProgressMap;
  hasDownloading: boolean;
}

const noopAsync = async () => {};
const noop = () => {};

function buildDerivedDownloadsState(
  itemsMap: Record<string, DownloadEntry>,
  syncStatusMap: Record<string, DownloadSyncStatus>,
  prevMerged: Record<string, DownloadEntry>
): Pick<
  DownloadsStoreState,
  'items' | 'mergedItemsMap' | 'downloadedCount' | 'totalBytes' | 'hasDownloading'
> {
  const mergedItemsMap: Record<string, DownloadEntry> = {};
  const items: DownloadEntry[] = [];
  let downloadedCount = 0;
  let totalBytes = 0;
  let hasDownloading = false;

  for (const [bookId, entry] of Object.entries(itemsMap)) {
    const syncStatus = syncStatusMap[bookId] ?? entry.syncStatus;
    const prev = prevMerged[bookId];
    let merged: DownloadEntry;
    if (syncStatus === entry.syncStatus) {
      merged = entry;
    } else if (
      prev &&
      prev.syncStatus === syncStatus &&
      prev.bookId === entry.bookId &&
      prev.title === entry.title &&
      prev.author === entry.author &&
      prev.coverUrl === entry.coverUrl &&
      prev.durationSec === entry.durationSec &&
      prev.status === entry.status &&
      prev.bytesDownloaded === entry.bytesDownloaded &&
      prev.totalBytes === entry.totalBytes &&
      prev.bytesPerSec === entry.bytesPerSec &&
      prev.localCoverObjectUrl === entry.localCoverObjectUrl &&
      prev.downloadedAt === entry.downloadedAt &&
      prev.error === entry.error &&
      prev.progress === entry.progress &&
      prev.tracks === entry.tracks &&
      prev.hasAudio === entry.hasAudio &&
      prev.hasEbook === entry.hasEbook &&
      prev.detailUpdatedAt === entry.detailUpdatedAt &&
      prev.libraryId === entry.libraryId &&
      prev.series === entry.series &&
      prev.seriesId === entry.seriesId &&
      prev.seriesIndex === entry.seriesIndex
    ) {
      merged = prev;
    } else {
      merged = syncStatus ? { ...entry, syncStatus } : entry;
    }
    mergedItemsMap[bookId] = merged;
    items.push(merged);
    if (merged.status === 'downloaded') {
      downloadedCount += 1;
      totalBytes += Math.max(0, merged.totalBytes);
    } else if (merged.status === 'downloading') {
      hasDownloading = true;
    }
  }

  items.sort((a, b) => {
    if (a.status !== b.status) {
      const aActive = a.status === 'downloading' || a.status === 'queued' || a.status === 'saving';
      const bActive = b.status === 'downloading' || b.status === 'queued' || b.status === 'saving';
      if (aActive && !bActive) return -1;
      if (bActive && !aActive) return 1;
    }
    return (b.downloadedAt ?? '').localeCompare(a.downloadedAt ?? '');
  });

  return {
    items,
    mergedItemsMap,
    downloadedCount,
    totalBytes,
    hasDownloading,
  };
}

function createDefaultActions(get: () => DownloadsStoreState): DownloadsActions {
  return {
    getDownload: (bookId: string) => get().mergedItemsMap[bookId] ?? null,
    isDownloaded: (bookId: string) => get().itemsMap[bookId]?.status === 'downloaded',
    downloadBook: noopAsync,
    retryDownload: noopAsync,
    redownloadBook: noopAsync,
    downloadBooks: noopAsync,
    cancelDownload: noopAsync,
    cancelDownloads: noopAsync,
    deleteDownload: noopAsync,
    deleteDownloads: noopAsync,
    checkDownloadUpdates: noopAsync,
    reconcileWithBookDetail: noop,
    syncNow: noopAsync,
    refresh: noopAsync,
  };
}

function createInitialDownloadsState(get: () => DownloadsStoreState): DownloadsStoreState {
  return {
    mounted: false,
    initialHydrated: false,
    items: [],
    itemsMap: {},
    mergedItemsMap: {},
    syncStatusMap: {},
    progressMap: {},
    downloadedCount: 0,
    totalBytes: 0,
    availableBytes: null,
    storageUnavailableReason: null,
    isOnline:
      typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean'
        ? navigator.onLine
        : true,
    pendingSyncCount: 0,
    syncing: false,
    hasDownloading: false,
    ...createDefaultActions(get),
  };
}

export const useDownloadsStore = create<DownloadsStoreState>()((_set, get) =>
  createInitialDownloadsState(get)
);

let activeDownloadsOwner: symbol | null = null;

export function claimDownloadsStoreOwner(ownerToken: symbol): void {
  activeDownloadsOwner = ownerToken;
}

export function updateDownloadsItemsMap(
  updater:
    | Record<string, DownloadEntry>
    | ((prev: Record<string, DownloadEntry>) => Record<string, DownloadEntry>)
): void {
  useDownloadsStore.setState((state) => {
    const nextItemsMap = typeof updater === 'function' ? updater(state.itemsMap) : updater;
    if (nextItemsMap === state.itemsMap) return state;
    return {
      itemsMap: nextItemsMap,
      ...buildDerivedDownloadsState(nextItemsMap, state.syncStatusMap, state.mergedItemsMap),
    };
  });
}

export function updateDownloadsSyncStatusMap(
  updater:
    | Record<string, DownloadSyncStatus>
    | ((prev: Record<string, DownloadSyncStatus>) => Record<string, DownloadSyncStatus>)
): void {
  useDownloadsStore.setState((state) => {
    const nextSyncStatusMap =
      typeof updater === 'function' ? updater(state.syncStatusMap) : updater;
    if (nextSyncStatusMap === state.syncStatusMap) return state;
    return {
      syncStatusMap: nextSyncStatusMap,
      ...buildDerivedDownloadsState(state.itemsMap, nextSyncStatusMap, state.mergedItemsMap),
    };
  });
}

export function updateDownloadsProgressMap(
  updater: DownloadProgressMap | ((prev: DownloadProgressMap) => DownloadProgressMap)
): void {
  useDownloadsStore.setState((state) => {
    const nextProgressMap = typeof updater === 'function' ? updater(state.progressMap) : updater;
    if (nextProgressMap === state.progressMap) return state;
    return { progressMap: nextProgressMap };
  });
}

export function applyDownloadsBatchUpdate(
  updater: (state: DownloadsStoreState) => {
    itemsMap?: Record<string, DownloadEntry>;
    syncStatusMap?: Record<string, DownloadSyncStatus>;
    progressMap?: DownloadProgressMap;
    availableBytes?: number | null;
    storageUnavailableReason?: StorageUnavailableReason | null;
    pendingSyncCount?: number;
    initialHydrated?: boolean;
  }
): void {
  useDownloadsStore.setState((state) => {
    const patch = updater(state);
    const nextItemsMap = patch.itemsMap ?? state.itemsMap;
    const nextSyncStatusMap = patch.syncStatusMap ?? state.syncStatusMap;
    const nextProgressMap = patch.progressMap ?? state.progressMap;
    const nextAvailableBytes =
      patch.availableBytes !== undefined ? patch.availableBytes : state.availableBytes;
    const nextStorageReason =
      patch.storageUnavailableReason !== undefined
        ? patch.storageUnavailableReason
        : state.storageUnavailableReason;
    const nextPendingSyncCount =
      patch.pendingSyncCount !== undefined ? patch.pendingSyncCount : state.pendingSyncCount;
    const nextInitialHydrated =
      patch.initialHydrated !== undefined ? patch.initialHydrated : state.initialHydrated;

    const itemsOrSyncChanged =
      nextItemsMap !== state.itemsMap || nextSyncStatusMap !== state.syncStatusMap;
    if (
      !itemsOrSyncChanged &&
      nextProgressMap === state.progressMap &&
      nextAvailableBytes === state.availableBytes &&
      nextStorageReason === state.storageUnavailableReason &&
      nextPendingSyncCount === state.pendingSyncCount &&
      nextInitialHydrated === state.initialHydrated
    ) {
      return state;
    }

    return {
      ...(itemsOrSyncChanged
        ? {
            itemsMap: nextItemsMap,
            syncStatusMap: nextSyncStatusMap,
            ...buildDerivedDownloadsState(nextItemsMap, nextSyncStatusMap, state.mergedItemsMap),
          }
        : {}),
      ...(nextProgressMap !== state.progressMap ? { progressMap: nextProgressMap } : {}),
      ...(nextAvailableBytes !== state.availableBytes
        ? { availableBytes: nextAvailableBytes }
        : {}),
      ...(nextStorageReason !== state.storageUnavailableReason
        ? { storageUnavailableReason: nextStorageReason }
        : {}),
      ...(nextPendingSyncCount !== state.pendingSyncCount
        ? { pendingSyncCount: nextPendingSyncCount }
        : {}),
      ...(nextInitialHydrated !== state.initialHydrated
        ? { initialHydrated: nextInitialHydrated }
        : {}),
    };
  });
}

export function resetDownloadsStore(options?: {
  preserveMounted?: boolean;
  ownerToken?: symbol;
}): void {
  if (
    options?.ownerToken &&
    activeDownloadsOwner !== null &&
    activeDownloadsOwner !== options.ownerToken
  ) {
    return;
  }
  if (options?.preserveMounted && useDownloadsStore.getState().mounted) {
    useDownloadsStore.setState((state) => ({
      items: [],
      itemsMap: {},
      mergedItemsMap: {},
      syncStatusMap: {},
      progressMap: {},
      downloadedCount: 0,
      totalBytes: 0,
      availableBytes: null,
      storageUnavailableReason: null,
      pendingSyncCount: 0,
      syncing: false,
      hasDownloading: false,
      initialHydrated: false,
      isOnline: state.isOnline,
    }));
    return;
  }
  activeDownloadsOwner = null;
  useDownloadsStore.setState(createInitialDownloadsState(useDownloadsStore.getState), true);
}

export function useDownloadsShallow<T>(selector: (state: DownloadsStoreState) => T): T {
  return useDownloadsStore(useShallow(selector));
}

export function useDownloadEntry(bookId: string | null | undefined): DownloadEntry | null {
  return useDownloadsStore((state) => (bookId ? (state.mergedItemsMap[bookId] ?? null) : null));
}

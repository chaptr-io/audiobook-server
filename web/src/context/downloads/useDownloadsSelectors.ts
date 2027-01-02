import { createContext, useContext } from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  type DownloadEntry,
  type DownloadProgressMap,
  type DownloadsContextValue,
  type DownloadTransferProgress,
  useDownloadEntry as useDownloadsStoreEntry,
  useDownloadsStore,
} from '../../stores/downloads-store';

export const DownloadsContext = createContext<DownloadsContextValue | null>(null);
export const DownloadsPresenceContext = createContext(false);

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

import { Download, FileArchive, Loader2, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { api } from '../../lib/api';
import type { SeriesDownloadSummary } from '../../lib/series-downloads';

export interface OfflineDownloadMenuItemProps {
  summary: SeriesDownloadSummary;
  isOnline: boolean;
  canDownload: boolean;
  entityLabel?: 'Series' | 'Author' | 'Narrator';
  onOpenModal: () => void;
  onCancelDownloads: () => void;
  onCloseMenu: () => void;
}

export function hasOfflineDownloadAction(
  summary: SeriesDownloadSummary | null,
  bookCount: number,
  canDownload: boolean
): boolean {
  if (bookCount === 0 || !summary) return false;
  return (
    summary.isDownloading ||
    summary.allDownloaded ||
    summary.downloadedBooks.length > 0 ||
    canDownload
  );
}

export function OfflineDownloadMenuItem({
  summary,
  isOnline,
  canDownload,
  entityLabel = 'Series',
  onOpenModal,
  onCancelDownloads,
  onCloseMenu,
}: OfflineDownloadMenuItemProps) {
  const lowerEntity = entityLabel.toLowerCase();

  if (summary.isDownloading) {
    return (
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onCloseMenu();
          onCancelDownloads();
        }}
        title={`Cancel ${lowerEntity} offline downloads`}
        className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-amber-500/10 focus:bg-amber-500/10 focus:outline-none"
      >
        <span
          aria-hidden="true"
          className="theme-accent-2-pill flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-medium text-amber-200 transition group-hover:text-amber-100">
            Downloading ({summary.activeCompletedCount}/{summary.activeTotalCount} ·{' '}
            {summary.activePercent}%)
          </span>
          <span className="block truncate text-[11px] text-stone-400">
            Click to cancel offline downloads
          </span>
        </span>
        <X
          className="h-3.5 w-3.5 shrink-0 text-stone-400 group-hover:text-rose-300"
          aria-hidden="true"
        />
      </button>
    );
  }

  if (summary.allDownloaded) {
    return (
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onCloseMenu();
          onOpenModal();
        }}
        title="All available books downloaded on this device — click to manage or remove"
        className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none"
      >
        <span
          aria-hidden="true"
          className="theme-accent-2-pill flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
        >
          <Download className="h-3.5 w-3.5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="theme-accent-2-text block truncate text-xs font-medium transition group-hover:opacity-90">
            Downloaded ({summary.downloadedBooks.length}/{summary.availableBooks.length})
          </span>
          <span className="block truncate text-[11px] text-stone-400">
            All available books on this device — manage or remove
          </span>
        </span>
      </button>
    );
  }

  const hasLocalDownloads = summary.downloadedBooks.length > 0;
  if (!canDownload && !hasLocalDownloads) {
    return null;
  }

  const disabled = !hasLocalDownloads && (summary.availableBooks.length === 0 || !isOnline);

  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={() => {
        onCloseMenu();
        onOpenModal();
      }}
      title={
        hasLocalDownloads && (!canDownload || !isOnline)
          ? 'Manage or remove offline downloads on this device'
          : summary.availableBooks.length === 0
            ? 'No available audiobooks to download'
            : !isOnline
              ? 'Reconnect to download audiobooks'
              : `Download ${lowerEntity} audiobooks for offline playback`
      }
      className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
    >
      <span
        aria-hidden="true"
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
      >
        <Download className="h-3.5 w-3.5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200 group-disabled:text-stone-300">
          {hasLocalDownloads
            ? canDownload && isOnline
              ? `Download (${summary.downloadedBooks.length}/${summary.availableBooks.length})`
              : `Downloaded (${summary.downloadedBooks.length}/${summary.availableBooks.length})`
            : 'Download for Offline'}
        </span>
        <span className="block truncate text-[11px] text-stone-400">
          {hasLocalDownloads && (!canDownload || !isOnline)
            ? 'Manage or remove downloaded books on this device'
            : summary.availableBooks.length === 0
              ? 'No available audiobooks to download'
              : !isOnline
                ? 'Reconnect to download audiobooks'
                : `Download ${lowerEntity} audiobooks for offline playback`}
        </span>
      </span>
    </button>
  );
}

export interface DownloadZipMenuItemProps {
  availableBookIds: string[];
  isOnline: boolean;
  canDownload: boolean;
  onCloseMenu: () => void;
}

export function DownloadZipMenuItem({
  availableBookIds,
  isOnline,
  canDownload,
  onCloseMenu,
}: DownloadZipMenuItemProps) {
  const [startingZip, setStartingZip] = useState(false);

  if (!canDownload || availableBookIds.length === 0) {
    return null;
  }

  const count = availableBookIds.length;
  const disabled = !isOnline || startingZip;

  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={() => {
        if (startingZip) return;
        setStartingZip(true);
        onCloseMenu();
        void api
          .downloadBatchZip(availableBookIds)
          .catch((err) => {
            toast.error(err instanceof Error ? err.message : 'Failed to start ZIP download');
          })
          .finally(() => {
            setStartingZip(false);
          });
      }}
      title={
        disabled
          ? 'Reconnect to download files'
          : `Save ${count} ${count === 1 ? 'book' : 'books'} to your computer as a .zip`
      }
      className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
    >
      <span
        aria-hidden="true"
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg theme-accent-2-pill"
      >
        <FileArchive className="h-3.5 w-3.5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200 group-disabled:text-stone-300">
          Download Files (.zip)
        </span>
        <span className="block truncate text-[11px] text-stone-400">
          {disabled
            ? 'Reconnect to download files'
            : `Save ${count} ${count === 1 ? 'book' : 'books'} to your computer as a .zip`}
        </span>
      </span>
    </button>
  );
}

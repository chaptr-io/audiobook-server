import { AlertTriangle, CheckCircle2, Download, HardDrive, Trash2, WifiOff, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useDownloads } from '../../context/DownloadsContext';
import { formatBytes } from '../../lib/format';
import { isNativeAndroid } from '../../lib/native-bridge';
import { summarizeSeriesDownloads } from '../../lib/series-downloads';
import { useModalBackHandler } from '../../lib/useModalBackHandler';
import type { BookSummary } from '../../types/api';

export interface SeriesDownloadModalProps {
  seriesName: string;
  books: BookSummary[];
  entityLabel?: 'Series' | 'Author' | 'Narrator' | 'Selection';
  onClose: () => void;
}

export function SeriesDownloadModal({
  seriesName,
  books,
  entityLabel = 'Series',
  onClose,
}: SeriesDownloadModalProps) {
  const downloads = useDownloads();
  const [skipFinished, setSkipFinished] = useState(true);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [busy, setBusy] = useState(false);

  const summary = useMemo(
    () => summarizeSeriesDownloads(books, downloads.getDownload, skipFinished),
    [books, downloads, skipFinished]
  );

  useModalBackHandler(onClose, { canClose: () => !busy });

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [busy, onClose]);

  const exceedsStorage =
    downloads.availableBytes !== null && summary.targetBytes > downloads.availableBytes;

  const handleStartDownload = () => {
    if (!downloads.isOnline || summary.targetBooks.length === 0) return;
    void downloads.downloadBooks(
      summary.targetBooks.map((b) => ({
        id: b.id,
        title: b.title,
        author: b.author,
        coverUrl: b.coverUrl,
        durationSec: b.durationSec,
        sizeBytes: b.sizeBytes,
      }))
    );
    onClose();
  };

  const handleRemoveDownloaded = async () => {
    if (summary.downloadedBooks.length === 0) return;
    setBusy(true);
    try {
      await downloads.deleteDownloads(summary.downloadedBooks.map((b) => b.id));
      setConfirmRemove(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="series-download-dialog-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        className="w-full max-w-md overflow-hidden rounded-2xl border border-stone-800 bg-stone-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-stone-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
              <Download className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="series-download-dialog-title"
                className="text-base font-semibold text-stone-100"
              >
                Download {entityLabel} for Offline
              </h2>
              <p className="truncate text-xs text-stone-400">
                &ldquo;{seriesName}&rdquo; · {summary.targetBooks.length}{' '}
                {summary.targetBooks.length === 1 ? 'book' : 'books'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-800 hover:text-stone-100 disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          {/* Storage & Scope Summary */}
          <div className="space-y-2 rounded-xl border border-stone-800 bg-stone-950/60 p-3.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-stone-400">Books to download</span>
              <span className="font-semibold text-stone-100">
                {summary.targetBooks.length}{' '}
                {summary.targetBooks.length === 1 ? 'audiobook' : 'audiobooks'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-stone-400">Estimated download size</span>
              <span className="font-semibold text-amber-300">
                {formatBytes(summary.targetBytes)}
              </span>
            </div>
            {downloads.availableBytes !== null && (
              <div className="flex items-center justify-between gap-2 border-t border-stone-800/80 pt-2">
                <span className="inline-flex items-center gap-1.5 text-stone-400">
                  <HardDrive className="h-3.5 w-3.5 text-stone-500" />
                  {isNativeAndroid() ? 'Available storage' : 'Browser storage quota'}
                </span>
                <span
                  className={`font-medium ${
                    exceedsStorage ? 'text-amber-300' : 'text-stone-200'
                  }`}
                >
                  {formatBytes(downloads.availableBytes)}
                </span>
              </div>
            )}
            {(summary.downloadedBooks.length > 0 || summary.missingCount > 0) && (
              <p className="border-t border-stone-800/80 pt-2 text-[11px] text-stone-400">
                {[
                  summary.downloadedBooks.length > 0
                    ? `${summary.downloadedBooks.length} already downloaded`
                    : null,
                  summary.missingCount > 0 ? `${summary.missingCount} missing on disk` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}{' '}
                (automatically skipped).
              </p>
            )}
          </div>

          {!downloads.isOnline && (
            <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
              <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="font-medium">You are currently offline</p>
                <p className="text-[11px] text-rose-300/80">
                  Reconnect to the server to download audiobooks for offline playback.
                </p>
              </div>
            </div>
          )}

          {exceedsStorage && (
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-100">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="font-medium">Estimated size exceeds available storage</p>
                <p className="text-[11px] text-amber-200/80">
                  This download needs about {formatBytes(summary.targetBytes)}, and only{' '}
                  {formatBytes(downloads.availableBytes!)} is currently reported available.
                </p>
              </div>
            </div>
          )}

          {summary.targetBooks.length === 0 && summary.finishedRemainingCount === 0 && (
            <div className="flex items-start gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <p className="font-medium">
                {summary.availableBooks.length === 0
                  ? entityLabel === 'Series'
                    ? 'No available audiobooks in this series to download.'
                    : `No available audiobooks by this ${entityLabel.toLowerCase()} to download.`
                  : entityLabel === 'Series'
                    ? 'All available audiobooks in this series are already downloaded.'
                    : `All available audiobooks by this ${entityLabel.toLowerCase()} are already downloaded.`}
              </p>
            </div>
          )}

          {/* Filter Options */}
          <div className="space-y-2.5 rounded-xl border border-stone-800 bg-stone-950/50 p-3.5">
            <label className="flex cursor-pointer items-center gap-2.5 text-xs text-stone-200">
              <input
                id="series-download-skip-finished"
                name="skipFinished"
                type="checkbox"
                checked={skipFinished}
                onChange={(e) => setSkipFinished(e.target.checked)}
                className="h-4 w-4 rounded border-stone-700 bg-stone-950 accent-amber-500"
              />
              <span>
                {summary.finishedRemainingCount > 0
                  ? `Skip ${summary.finishedRemainingCount} finished ${summary.finishedRemainingCount === 1 ? 'book' : 'books'}`
                  : 'Skip finished books (none finished)'}
              </span>
            </label>
          </div>

          {/* Remove existing downloaded books in series */}
          {summary.downloadedBooks.length > 0 && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-stone-800/80 bg-stone-950/40 px-3.5 py-2.5 text-xs">
              <span className="text-stone-400">
                {summary.downloadedBooks.length}{' '}
                {summary.downloadedBooks.length === 1 ? 'book' : 'books'} on this device
              </span>
              {confirmRemove ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRemoveDownloaded()}
                    className="rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
                  >
                    {busy ? 'Removing…' : 'Confirm Remove'}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmRemove(false)}
                    className="rounded-md px-2 py-1 text-[11px] text-stone-300 hover:text-stone-100"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmRemove(true)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-300 transition hover:text-rose-200"
                >
                  <Trash2 className="h-3 w-3" />
                  Remove downloaded
                </button>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-stone-800 px-5 py-3.5">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded-lg border border-stone-700 px-3.5 py-2 text-xs font-medium text-stone-300 transition hover:bg-stone-800 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy || !downloads.isOnline || summary.targetBooks.length === 0}
            onClick={handleStartDownload}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            Download {summary.targetBooks.length}{' '}
            {summary.targetBooks.length === 1 ? 'Book' : 'Books'}
          </button>
        </div>
      </div>
    </div>
  );
}

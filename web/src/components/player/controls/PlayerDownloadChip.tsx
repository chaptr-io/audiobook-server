import { AlertCircle, Download, HardDrive, Loader2, Radio, Trash2, X } from 'lucide-react';
import { type CSSProperties, type RefObject, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useDownloads } from '../../../context/DownloadsContext';
import { formatByteProgress, formatBytes } from '../../../lib/format';
import { useModalBackHandler } from '../../../lib/useModalBackHandler';

interface BasePlayerDownloadChipProps {
  bookId: string;
  bookTitle: string;
  missingAt: string | null | undefined;
  trackCount: number;
  canDownload: boolean;
  playbackSource: 'local' | 'stream' | null;
}

export interface DesktopPlayerDownloadChipProps extends BasePlayerDownloadChipProps {
  variant: 'desktop';
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  containerRef: RefObject<HTMLDivElement | null>;
  panelRef: RefObject<HTMLDivElement | null>;
  popoverStyle: CSSProperties;
}

export interface MobilePlayerDownloadChipProps extends BasePlayerDownloadChipProps {
  variant: 'mobile';
  sheetOpen: boolean;
}

export type PlayerDownloadChipProps =
  | DesktopPlayerDownloadChipProps
  | MobilePlayerDownloadChipProps;

export function PlayerDownloadChip(props: PlayerDownloadChipProps) {
  const { bookId, bookTitle, missingAt, trackCount, canDownload, playbackSource } = props;
  const downloads = useDownloads();
  const [confirmDeleteDownload, setConfirmDeleteDownload] = useState(false);
  const [downloadDialog, setDownloadDialog] = useState<'cancel' | 'remove' | null>(null);

  useModalBackHandler(() => setDownloadDialog(null), {
    enabled: props.variant === 'mobile' && downloadDialog !== null,
  });

  useEffect(() => {
    setConfirmDeleteDownload(false);
    setDownloadDialog(null);
  }, [bookId]);

  const desktopOpen = props.variant === 'desktop' ? props.open : false;
  useEffect(() => {
    if (!desktopOpen) {
      setConfirmDeleteDownload(false);
    }
  }, [desktopOpen]);

  const mobileSheetOpen = props.variant === 'mobile' ? props.sheetOpen : false;
  useEffect(() => {
    if (!mobileSheetOpen) {
      setDownloadDialog(null);
    }
  }, [mobileSheetOpen]);

  const dl = downloads.getDownload(bookId);
  const dlPct =
    dl && dl.totalBytes > 0
      ? Math.min(100, Math.round((dl.bytesDownloaded / dl.totalBytes) * 100))
      : 0;
  const isDownloading =
    dl?.status === 'downloading' || dl?.status === 'queued' || dl?.status === 'saving';
  const isFailed = dl?.status === 'failed';
  const canStartDownload = canDownload && downloads.isOnline && !missingAt && trackCount > 0;

  if (props.variant === 'mobile') {
    const isDownloaded = dl?.status === 'downloaded' || !downloads.isOnline;
    const chipClickable = isDownloading
      ? true
      : isDownloaded
        ? downloads.isOnline && dl?.status === 'downloaded'
        : canStartDownload;
    const chipLabel = isDownloading
      ? dl?.status === 'queued'
        ? 'SAVING ...'
        : dl?.status === 'saving'
          ? 'SAVING ...'
          : `SAVING ${dlPct}%`
      : isFailed
        ? canStartDownload
          ? 'DOWNLOAD FAILED · RETRY'
          : 'DOWNLOAD FAILED'
        : !downloads.isOnline
          ? 'PLAYING LOCALLY · OFFLINE'
          : playbackSource === 'local' || dl?.status === 'downloaded'
            ? 'PLAYING LOCALLY'
            : canStartDownload
              ? 'STREAMING · SAVE'
              : 'STREAMING';

    const handleChipClick = () => {
      if (isDownloading) {
        setDownloadDialog('cancel');
      } else if (isDownloaded) {
        if (downloads.isOnline && dl?.status === 'downloaded') {
          setDownloadDialog('remove');
        }
      } else if (canStartDownload) {
        void downloads.downloadBook(bookId);
      }
    };

    return (
      <>
        <div className="mb-1 flex items-center justify-center">
          <button
            type="button"
            disabled={!chipClickable}
            onClick={handleChipClick}
            aria-label="Offline download"
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-semibold tracking-wider transition disabled:cursor-default ${
              isFailed
                ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                : isDownloading
                  ? 'border-amber-500/45 bg-amber-500/15 text-amber-300'
                  : 'border-stone-700/80 bg-stone-900/70 text-stone-300/90 hover:bg-stone-800/80 disabled:hover:bg-stone-900/70'
            }`}
          >
            {isDownloading ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : isFailed ? (
              <AlertCircle className="h-3 w-3" />
            ) : (
              <Download className="h-3 w-3 text-stone-400" />
            )}
            <span>{chipLabel}</span>
          </button>
        </div>

        {downloadDialog !== null &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-label={downloadDialog === 'cancel' ? 'Cancel download' : 'Remove download'}
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
              onClick={() => setDownloadDialog(null)}
            >
              <div
                className="w-full max-w-xs rounded-2xl border border-stone-800 bg-stone-950 p-5 shadow-2xl"
                onClick={(e) => e.stopPropagation()}
              >
                <h2 className="text-base font-semibold text-stone-100">
                  {downloadDialog === 'cancel' ? 'Cancel Download?' : 'Remove Download?'}
                </h2>
                <p className="mt-2 text-sm text-stone-400">
                  {downloadDialog === 'cancel'
                    ? `Stop downloading "${bookTitle}" for offline listening?`
                    : `Remove the offline copy of "${bookTitle}" from this device?`}
                </p>
                <div className="mt-5 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setDownloadDialog(null)}
                    className="rounded-xl px-3.5 py-2 text-xs font-medium text-stone-300 transition hover:bg-stone-800 hover:text-stone-100"
                  >
                    Keep
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const action = downloadDialog;
                      setDownloadDialog(null);
                      if (action === 'cancel') {
                        void downloads.cancelDownload(bookId);
                      } else {
                        void downloads.deleteDownload(bookId);
                      }
                    }}
                    className="rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-rose-500"
                  >
                    {downloadDialog === 'cancel' ? 'Cancel Download' : 'Remove'}
                  </button>
                </div>
              </div>
            </div>,
            document.body
          )}
      </>
    );
  }

  // Desktop variant
  if (!playbackSource && !dl) return null;

  const isDownloaded = dl?.status === 'downloaded';
  const canInteract = canDownload || Boolean(dl);
  const chipLabel = isDownloading
    ? dl?.status === 'queued' || dl?.status === 'saving'
      ? 'Saving…'
      : `Saving ${dlPct}%`
    : isFailed
      ? 'Failed'
      : playbackSource === 'local' || isDownloaded
        ? 'Local'
        : canStartDownload
          ? 'Streaming · Save'
          : 'Streaming';
  const chipTitle = isDownloading
    ? dl?.status === 'queued'
      ? 'Download queued'
      : dl?.status === 'saving'
        ? 'Saving to device...'
        : `Downloading (${dlPct}%)`
    : isFailed
      ? 'Download failed — click to retry or dismiss'
      : playbackSource === 'local' || isDownloaded
        ? 'Playing from local offline cache — click to manage'
        : canStartDownload
          ? 'Streaming from server — click to download for offline'
          : 'Streaming from server';
  const chipClass = `inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-px text-[10px] font-medium leading-none transition ${
    isFailed
      ? 'border-rose-500/40 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25'
      : isDownloading
        ? 'border-amber-500/45 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
        : playbackSource === 'local' || isDownloaded
          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
          : 'border-stone-700/80 bg-stone-800/80 text-stone-300 hover:border-stone-600 hover:text-stone-100'
  }`;

  return (
    <div ref={props.containerRef} className="relative shrink-0">
      {!canInteract ? (
        <span title={chipTitle} className={chipClass}>
          {playbackSource === 'local' ? (
            <HardDrive className="h-2.5 w-2.5" />
          ) : (
            <Radio className="h-2.5 w-2.5" />
          )}
          {chipLabel}
        </span>
      ) : (
        <button
          type="button"
          onClick={props.onToggle}
          title={chipTitle}
          aria-label="Offline download"
          className={chipClass}
        >
          {isDownloading ? (
            <Loader2 className="h-2.5 w-2.5 animate-spin" />
          ) : isFailed ? (
            <AlertCircle className="h-2.5 w-2.5" />
          ) : playbackSource === 'local' || isDownloaded ? (
            <HardDrive className="h-2.5 w-2.5" />
          ) : (
            <Radio className="h-2.5 w-2.5" />
          )}
          <span>{chipLabel}</span>
        </button>
      )}

      {props.open && (
        <div
          ref={props.panelRef}
          style={props.popoverStyle}
          className="animate-popover-in absolute z-40 w-64 overflow-y-auto rounded-2xl border border-stone-700/80 bg-stone-900/95 p-3 shadow-2xl shadow-black/70 backdrop-blur-xl"
        >
          {isDownloading ? (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-amber-300">
                  {dl.status === 'queued'
                    ? 'Download queued'
                    : dl.status === 'saving'
                      ? 'Saving to device...'
                      : 'Downloading...'}
                </span>
                <span className="font-mono text-[11px] tabular-nums text-stone-400">
                  {dl.status === 'queued'
                    ? 'Waiting'
                    : dl.status === 'saving'
                      ? 'Finishing'
                      : (formatByteProgress(dl.bytesDownloaded, dl.totalBytes) ?? `${dlPct}%`)}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-stone-800">
                <div
                  className={`h-full rounded-full bg-amber-500 transition-[width] duration-150 ${
                    dl.status === 'saving' ? 'animate-pulse' : ''
                  }`}
                  style={{ width: `${dlPct}%` }}
                />
              </div>
              <button
                type="button"
                onClick={() => void downloads.cancelDownload(bookId)}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-stone-700 bg-stone-950 px-3 py-1.5 text-xs font-medium text-stone-200 transition hover:border-rose-500/40 hover:text-rose-200"
              >
                <X className="h-3.5 w-3.5" />
                Cancel download
              </button>
            </div>
          ) : dl?.status === 'downloaded' ? (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-medium text-emerald-300">
                  <Download className="h-3.5 w-3.5 shrink-0" />
                  Downloaded on this device
                </span>
                {dl.totalBytes > 0 && (
                  <span className="font-mono text-[11px] tabular-nums text-stone-400">
                    {formatBytes(dl.totalBytes)}
                  </span>
                )}
              </div>
              {confirmDeleteDownload ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDeleteDownload(false);
                      props.onClose();
                      void downloads.deleteDownload(bookId);
                    }}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-500"
                  >
                    Remove
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteDownload(false)}
                    className="rounded-xl border border-stone-700 bg-stone-950 px-3 py-1.5 text-xs font-medium text-stone-300 transition hover:text-stone-100"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteDownload(true)}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-stone-700 bg-stone-950 px-3 py-1.5 text-xs font-medium text-stone-200 transition hover:border-rose-500/40 hover:text-rose-200"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Remove download
                </button>
              )}
            </div>
          ) : dl?.status === 'failed' ? (
            <div className="space-y-2.5">
              <div className="space-y-0.5">
                <p className="flex items-center gap-1.5 text-xs font-medium text-rose-300">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  Download failed
                </p>
                {dl.error && <p className="text-[11px] text-rose-300/80">{dl.error}</p>}
              </div>
              {canDownload ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!downloads.isOnline || Boolean(missingAt) || trackCount === 0}
                    onClick={() => void downloads.downloadBook(bookId)}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Retry download
                  </button>
                  <button
                    type="button"
                    onClick={() => void downloads.cancelDownload(bookId)}
                    className="rounded-xl border border-stone-700 bg-stone-950 px-3 py-1.5 text-xs font-medium text-stone-300 transition hover:text-stone-100"
                  >
                    Dismiss
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => void downloads.cancelDownload(bookId)}
                  className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-1.5 text-xs font-medium text-stone-300 transition hover:text-stone-100"
                >
                  Dismiss
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-xs text-stone-300">
                <span>
                  {canDownload
                    ? 'Not downloaded on this device'
                    : 'Downloads disabled for this account'}
                </span>
                {canDownload && !downloads.isOnline && (
                  <span className="text-[11px] text-stone-500">Offline</span>
                )}
              </div>
              {canDownload && (
                <button
                  type="button"
                  disabled={!downloads.isOnline || Boolean(missingAt) || trackCount === 0}
                  onClick={() => void downloads.downloadBook(bookId)}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download for offline
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

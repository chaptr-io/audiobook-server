import { Popover } from '@base-ui/react/popover';
import { AlertCircle, Download, HardDrive, Loader2, Radio, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  useDownloadEntry,
  useDownloadProgress,
  useDownloadsStore,
  useIsOnline,
} from '../../../context/DownloadsContext';
import { getFloatingViewportPadding } from '../../../lib/floating-viewport';
import { formatByteProgress, formatBytes } from '../../../lib/format';
import { useModalBackHandler } from '../../../lib/useModalBackHandler';
import { Modal } from '../../ui/Modal';
import { ScrollableMenuArea } from '../../ui/ScrollableMenuArea';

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
  onOpenChange: (open: boolean) => void;
  onClose: () => void;
}

export interface MobilePlayerDownloadState {
  isOnline: boolean;
  isDownloading: boolean;
  isFailed: boolean;
  failedError: string | null;
  isDownloaded: boolean;
  canStartDownload: boolean;
  showDownloadButton: boolean;
  canRemoveDownload: boolean;
  savingLabel: string;
  downloadDialog: 'cancel' | 'remove' | 'failed' | null;
  setDownloadDialog: (dialog: 'cancel' | 'remove' | 'failed' | null) => void;
  startDownload: () => void;
  dismissFailedDownload: () => void;
  confirmDialogAction: () => void;
}

export function useMobilePlayerDownload({
  bookId,
  missingAt,
  trackCount,
  canDownload,
  playbackSource,
  sheetOpen,
}: BasePlayerDownloadChipProps & { sheetOpen: boolean }): MobilePlayerDownloadState {
  const dl = useDownloadEntry(bookId);
  const isOnline = useIsOnline();
  const dlProgress = useDownloadProgress(bookId);
  const [downloadDialog, setDownloadDialog] = useState<'cancel' | 'remove' | 'failed' | null>(null);

  useModalBackHandler(() => setDownloadDialog(null), {
    enabled: downloadDialog !== null,
  });

  useEffect(() => {
    setDownloadDialog(null);
  }, [bookId]);

  useEffect(() => {
    if (!sheetOpen) {
      setDownloadDialog(null);
    }
  }, [sheetOpen]);

  const dlBytesDone = dlProgress?.bytesDownloaded ?? dl?.bytesDownloaded ?? 0;
  const dlTotalBytes = dlProgress?.totalBytes ?? dl?.totalBytes ?? 0;
  const dlPct =
    dl && dlTotalBytes > 0 ? Math.min(100, Math.round((dlBytesDone / dlTotalBytes) * 100)) : 0;
  const isDownloading =
    dl?.status === 'downloading' || dl?.status === 'queued' || dl?.status === 'saving';
  const isFailed = dl?.status === 'failed';
  const failedError = dl?.error ?? null;
  const isDownloaded = dl?.status === 'downloaded';
  const canStartDownload = canDownload && isOnline && !missingAt && trackCount > 0;
  const showDownloadButton =
    !isDownloading && !isFailed && !isDownloaded && playbackSource !== 'local' && canStartDownload;
  const canRemoveDownload = isDownloaded;
  const savingLabel =
    dl?.status === 'queued' || dl?.status === 'saving' ? 'Saving…' : `Saving ${dlPct}%`;

  const startDownload = () => {
    if (canStartDownload) {
      setDownloadDialog(null);
      void useDownloadsStore.getState().downloadBook(bookId);
    }
  };

  const dismissFailedDownload = () => {
    setDownloadDialog(null);
    void useDownloadsStore.getState().cancelDownload(bookId);
  };

  const confirmDialogAction = () => {
    const action = downloadDialog;
    setDownloadDialog(null);
    if (action === 'cancel' || action === 'failed') {
      void useDownloadsStore.getState().cancelDownload(bookId);
    } else if (action === 'remove') {
      void useDownloadsStore.getState().deleteDownload(bookId);
    }
  };

  return {
    isOnline: isOnline,
    isDownloading,
    isFailed,
    failedError,
    isDownloaded,
    canStartDownload,
    showDownloadButton,
    canRemoveDownload,
    savingLabel,
    downloadDialog,
    setDownloadDialog,
    startDownload,
    dismissFailedDownload,
    confirmDialogAction,
  };
}

export function MobilePlayerDownloadDialog({
  bookTitle,
  downloadDialog,
  failedError,
  canRetry,
  onRetry,
  onDismiss,
  onConfirm,
}: {
  bookTitle: string;
  downloadDialog: 'cancel' | 'remove' | 'failed' | null;
  failedError?: string | null;
  canRetry?: boolean;
  onRetry?: () => void;
  onDismiss: () => void;
  onConfirm: () => void;
}) {
  if (downloadDialog === null) {
    return null;
  }

  return (
    <Modal
      onClose={onDismiss}
      handleBackButton={false}
      ariaLabel={
        downloadDialog === 'cancel'
          ? 'Cancel download'
          : downloadDialog === 'failed'
            ? 'Download failed'
            : 'Remove download'
      }
      panelClassName="animate-modal-in max-w-xs overflow-y-auto rounded-2xl border border-stone-800 bg-stone-950 p-5 theme-modal-shadow"
    >
      <h2 className="text-base font-semibold text-stone-100">
        {downloadDialog === 'cancel'
          ? 'Cancel Download?'
          : downloadDialog === 'failed'
            ? 'Download Failed'
            : 'Remove Download?'}
      </h2>
      <p className="mt-2 text-sm text-stone-400">
        {downloadDialog === 'cancel'
          ? `Stop downloading "${bookTitle}" for offline listening?`
          : downloadDialog === 'failed'
            ? (failedError ?? `Failed to download "${bookTitle}" for offline listening.`)
            : `Remove the offline copy of "${bookTitle}" from this device?`}
      </p>
      <div className="mt-5 flex items-center justify-end gap-2">
        {downloadDialog === 'failed' ? (
          <>
            <button
              type="button"
              onClick={onConfirm}
              className="rounded-xl px-3.5 py-2 text-xs font-medium text-stone-300 transition hover:bg-stone-800 hover:text-stone-100"
            >
              Dismiss
            </button>
            {canRetry && onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400"
              >
                Retry
              </button>
            )}
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={onDismiss}
              className="rounded-xl px-3.5 py-2 text-xs font-medium text-stone-300 transition hover:bg-stone-800 hover:text-stone-100"
            >
              Keep
            </button>
            <button
              type="button"
              onClick={onConfirm}
              className="rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-rose-500"
            >
              {downloadDialog === 'cancel' ? 'Cancel Download' : 'Remove'}
            </button>
          </>
        )}
      </div>
    </Modal>
  );
}

export type PlayerDownloadChipProps = DesktopPlayerDownloadChipProps;

export function PlayerDownloadChip(props: PlayerDownloadChipProps) {
  const { bookId, missingAt, trackCount, canDownload, playbackSource } = props;
  const dl = useDownloadEntry(bookId);
  const isOnline = useIsOnline();
  const dlProgress = useDownloadProgress(bookId);
  const [confirmDeleteDownload, setConfirmDeleteDownload] = useState(false);
  const [confirmCancelDownload, setConfirmCancelDownload] = useState(false);

  useEffect(() => {
    setConfirmDeleteDownload(false);
    setConfirmCancelDownload(false);
  }, [bookId]);

  useEffect(() => {
    if (!props.open) {
      setConfirmDeleteDownload(false);
      setConfirmCancelDownload(false);
    }
  }, [props.open]);

  const dlBytesDone = dlProgress?.bytesDownloaded ?? dl?.bytesDownloaded ?? 0;
  const dlTotalBytes = dlProgress?.totalBytes ?? dl?.totalBytes ?? 0;
  const dlPct =
    dl && dlTotalBytes > 0 ? Math.min(100, Math.round((dlBytesDone / dlTotalBytes) * 100)) : 0;
  const isDownloading =
    dl?.status === 'downloading' || dl?.status === 'queued' || dl?.status === 'saving';
  const isFailed = dl?.status === 'failed';
  const canStartDownload = canDownload && isOnline && !missingAt && trackCount > 0;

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
          ? 'theme-accent-2-button'
          : 'border-stone-700/80 bg-stone-800/80 text-stone-300 hover:border-stone-600 hover:text-stone-100'
  }`;

  return (
    <div className="relative shrink-0">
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
        <Popover.Root open={props.open} onOpenChange={props.onOpenChange} modal={false}>
          <Popover.Trigger
            title={chipTitle}
            aria-label={`Offline download: ${chipLabel}`}
            className={`${chipClass} cursor-pointer`}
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
          </Popover.Trigger>

          {props.open && (
            <Popover.Portal>
              <Popover.Positioner
                side="top"
                align="start"
                sideOffset={8}
                collisionPadding={getFloatingViewportPadding(8)}
                className="z-[64]"
              >
                <Popover.Popup
                  aria-label="Offline download options"
                  className="animate-popover-in m-0 flex max-h-[var(--available-height)] w-64 flex-col overflow-hidden rounded-2xl border border-stone-700/80 bg-stone-900/95 text-stone-100 theme-popover-shadow backdrop-blur-xl outline-none"
                >
                  <ScrollableMenuArea className="p-3">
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
                                : (formatByteProgress(dlBytesDone, dlTotalBytes) ?? `${dlPct}%`)}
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
                        {confirmCancelDownload ? (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmCancelDownload(false);
                                props.onClose();
                                void useDownloadsStore.getState().cancelDownload(bookId);
                              }}
                              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-500"
                            >
                              Cancel download
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmCancelDownload(false)}
                              className="rounded-xl border border-stone-700 bg-stone-950 px-3 py-1.5 text-xs font-medium text-stone-300 transition hover:text-stone-100"
                            >
                              Keep
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmCancelDownload(true)}
                            className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-stone-700 bg-stone-950 px-3 py-1.5 text-xs font-medium text-stone-200 transition hover:border-rose-500/40 hover:text-rose-200"
                          >
                            <X className="h-3.5 w-3.5" />
                            Cancel download
                          </button>
                        )}
                      </div>
                    ) : dl?.status === 'downloaded' ? (
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="theme-accent-2-text flex items-center gap-1.5 text-xs font-medium">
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
                                void useDownloadsStore.getState().deleteDownload(bookId);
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
                              disabled={!isOnline || Boolean(missingAt) || trackCount === 0}
                              onClick={() => void useDownloadsStore.getState().downloadBook(bookId)}
                              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              <Download className="h-3.5 w-3.5" />
                              Retry download
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void useDownloadsStore.getState().cancelDownload(bookId)
                              }
                              className="rounded-xl border border-stone-700 bg-stone-950 px-3 py-1.5 text-xs font-medium text-stone-300 transition hover:text-stone-100"
                            >
                              Dismiss
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void useDownloadsStore.getState().cancelDownload(bookId)}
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
                          {canDownload && !isOnline && (
                            <span className="text-[11px] text-stone-500">Offline</span>
                          )}
                        </div>
                        {canDownload && (
                          <button
                            type="button"
                            disabled={!isOnline || Boolean(missingAt) || trackCount === 0}
                            onClick={() => void useDownloadsStore.getState().downloadBook(bookId)}
                            className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <Download className="h-3.5 w-3.5" />
                            Download for offline
                          </button>
                        )}
                      </div>
                    )}
                  </ScrollableMenuArea>
                </Popover.Popup>
              </Popover.Positioner>
            </Popover.Portal>
          )}
        </Popover.Root>
      )}
    </div>
  );
}

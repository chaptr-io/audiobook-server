import { Info, Loader2, RefreshCw, X } from 'lucide-react';
import { useEffect, useId, useMemo, useState } from 'react';
import type { DownloadEntry } from '../../context/DownloadsContext';
import { api } from '../../lib/api';
import { describeDownloadUpdate, toTrackDigests } from '../../lib/download-sync';
import { formatBytes, formatClock, formatRelativeTime } from '../../lib/format';
import type { BookDetail } from '../../types/api';
import { Modal } from '../ui/Modal';

export interface DownloadUpdateModalProps {
  entry: DownloadEntry;
  /** Pass already-loaded server BookDetail (e.g. from BookDetailPage) to avoid an extra fetch. */
  serverDetail?: BookDetail | null;
  onConfirm: () => Promise<void> | void;
  onClose: () => void;
}

function ComparisonRow({
  label,
  localValue,
  serverValue,
  highlight = false,
}: {
  label: string;
  localValue: string;
  serverValue: string;
  highlight?: boolean;
}) {
  return (
    <div className="grid grid-cols-[5.5rem_1fr_1fr] items-baseline gap-2 py-1.5 text-xs">
      <span className="text-stone-400">{label}</span>
      <span className="truncate tabular-nums text-stone-300" title={localValue}>
        {localValue}
      </span>
      <span
        className={`truncate tabular-nums ${
          highlight ? 'font-medium text-amber-300' : 'text-stone-200'
        }`}
        title={serverValue}
      >
        {serverValue}
      </span>
    </div>
  );
}

export function DownloadUpdateModal({
  entry,
  serverDetail: initialServerDetail = null,
  onConfirm,
  onClose,
}: DownloadUpdateModalProps) {
  const titleId = useId();
  const [fetchedDetail, setFetchedDetail] = useState<BookDetail | null>(null);
  const [loading, setLoading] = useState(!initialServerDetail);
  const [fetchError, setFetchError] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const serverDetail = initialServerDetail ?? fetchedDetail;

  useEffect(() => {
    if (initialServerDetail) {
      setLoading(false);
      setFetchError(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setFetchError(false);
    void api
      .getBook(entry.bookId)
      .then((detail) => {
        if (!cancelled) {
          setFetchedDetail(detail);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setFetchError(true);
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [entry.bookId, initialServerDetail]);

  const details = useMemo(() => {
    if (!serverDetail) return null;
    const localTracks = entry.tracks ?? [];
    const serverTracks = toTrackDigests(serverDetail.tracks);
    return describeDownloadUpdate(localTracks, serverTracks, {
      localDownloadedAt: entry.downloadedAt,
      serverDetail,
    });
  }, [entry.downloadedAt, entry.tracks, serverDetail]);

  const handleConfirm = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await onConfirm();
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const downloadBytes =
    details && details.summary.serverTotalBytes > 0
      ? details.summary.serverTotalBytes
      : entry.totalBytes > 0
        ? entry.totalBytes
        : 0;

  const confirmLabel =
    downloadBytes > 0 ? `Re-download (${formatBytes(downloadBytes)})` : 'Re-download';

  const summary = details?.summary ?? null;
  const sizeDiffers = Boolean(summary && summary.sizeDeltaBytes !== 0);
  const durationDiffers = Boolean(
    summary &&
    summary.localDurationSec > 0 &&
    summary.serverDurationSec > 0 &&
    Math.abs(summary.localDurationSec - summary.serverDurationSec) > 0.5
  );
  const filesDiffer = Boolean(summary && summary.localTrackCount !== summary.serverTrackCount);
  const formatDiffers = Boolean(
    summary?.localFormat && summary.serverFormat && summary.localFormat !== summary.serverFormat
  );

  return (
    <Modal
      onClose={onClose}
      disableClose={submitting}
      ariaLabelledBy={titleId}
      backdropClassName="animate-backdrop-in"
      panelClassName="animate-modal-in max-w-md rounded-2xl border border-stone-800 bg-stone-900 theme-modal-shadow"
    >
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-stone-800 px-5 py-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
            <RefreshCw className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h2 id={titleId} className="truncate text-base font-semibold text-stone-100">
              Update Downloaded Copy
            </h2>
            <p className="truncate text-xs text-stone-400">{entry.title}</p>
          </div>
        </div>
        <button
          type="button"
          disabled={submitting}
          onClick={onClose}
          aria-label="Close Update Downloaded Copy"
          className="shrink-0 rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-50"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Body */}
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs leading-relaxed text-stone-300">
        {loading ? (
          <div className="flex items-center gap-2 py-4 text-stone-400">
            <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
            <span>Checking what changed on the server…</span>
          </div>
        ) : details && summary ? (
          <>
            {/* Detected changes */}
            <div>
              <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                Why an update is available
              </div>
              <ul className="space-y-1.5">
                {details.reasons.map((reason, idx) => (
                  <li key={`${reason.kind}-${idx}`} className="flex items-start gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" />
                    <span className="text-stone-200">{reason.label}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Plain-English explanation */}
            {details.likelyCause && (
              <div className="flex items-start gap-2.5 rounded-xl border border-stone-800 bg-stone-950/70 px-3.5 py-3 text-stone-300">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <p>{details.likelyCause}</p>
              </div>
            )}

            {/* Local vs. Server comparison */}
            <div className="rounded-xl border border-stone-800 bg-stone-950/50 px-3.5 py-2.5">
              <div className="grid grid-cols-[5.5rem_1fr_1fr] gap-2 border-b border-stone-800/80 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                <span>Detail</span>
                <span>This device</span>
                <span>Server</span>
              </div>
              <div className="divide-y divide-stone-800/60">
                {summary.serverVersionLabel && (
                  <ComparisonRow
                    label="Version"
                    localValue={summary.localFormat ?? 'Downloaded'}
                    serverValue={summary.serverVersionLabel}
                    highlight={filesDiffer || formatDiffers}
                  />
                )}
                <ComparisonRow
                  label="Files"
                  localValue={`${summary.localTrackCount} ${summary.localTrackCount === 1 ? 'file' : 'files'}`}
                  serverValue={`${summary.serverTrackCount} ${summary.serverTrackCount === 1 ? 'file' : 'files'}`}
                  highlight={filesDiffer}
                />
                {(summary.localFormat || summary.serverFormat) && (
                  <ComparisonRow
                    label="Format"
                    localValue={summary.localFormat ?? '—'}
                    serverValue={summary.serverFormat ?? '—'}
                    highlight={formatDiffers}
                  />
                )}
                {(summary.localTotalBytes > 0 || summary.serverTotalBytes > 0) && (
                  <ComparisonRow
                    label="Size"
                    localValue={
                      summary.localTotalBytes > 0 ? formatBytes(summary.localTotalBytes) : '—'
                    }
                    serverValue={
                      summary.serverTotalBytes > 0 ? formatBytes(summary.serverTotalBytes) : '—'
                    }
                    highlight={sizeDiffers}
                  />
                )}
                {(summary.localDurationSec > 0 || summary.serverDurationSec > 0) && (
                  <ComparisonRow
                    label="Duration"
                    localValue={
                      summary.localDurationSec > 0 ? formatClock(summary.localDurationSec) : '—'
                    }
                    serverValue={
                      summary.serverDurationSec > 0 ? formatClock(summary.serverDurationSec) : '—'
                    }
                    highlight={durationDiffers}
                  />
                )}
                {summary.localDownloadedAt && (
                  <div className="grid grid-cols-[5.5rem_1fr] items-baseline gap-2 py-1.5 text-xs">
                    <span className="text-stone-400">Downloaded</span>
                    <span className="text-stone-300">
                      {formatRelativeTime(summary.localDownloadedAt)}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </>
        ) : (
          <div className="space-y-2">
            <p className="text-stone-200">
              The audio files for this book on the server no longer match the copy stored on this
              device.
            </p>
            {fetchError && (
              <p className="text-stone-400">
                Could not load full server details right now. You can still re-download to replace
                the local copy with the latest version on the server.
              </p>
            )}
          </div>
        )}

        <p className="text-[11px] text-stone-400">
          Re-downloading replaces the cached audio on this device. Your listening progress and
          bookmarks won’t be affected.
        </p>
      </div>

      {/* Footer */}
      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-stone-800 bg-stone-950/60 px-5 py-3.5">
        <button
          type="button"
          disabled={submitting}
          onClick={onClose}
          className="rounded-xl border border-stone-700 bg-stone-900 px-4 py-2 text-xs font-medium text-stone-300 transition hover:bg-stone-800 disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={submitting}
          onClick={() => void handleConfirm()}
          className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
        >
          {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {submitting ? 'Starting…' : confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

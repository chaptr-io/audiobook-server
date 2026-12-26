import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  Loader2,
  RotateCcw,
  Square,
  X,
} from 'lucide-react';
import { memo, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useDownloadProgressMap } from '../../../context/DownloadsContext';
import { applyDownloadProgressMap, type DownloadToastSummary } from '../../../lib/download-toast';
import { formatByteProgress, formatTransferRate } from '../../../lib/format';
import type { BatchJobItemDetail } from '../../../types/api';
import { ExpandableTaskItemRow } from './ExpandableTaskItemRow';
import {
  computeByteEtaSec,
  DiagnosticsHeaderRow,
  DiagnosticsMetricCard,
  getToastCardClassName,
  ToastStartedAt,
} from './ToastDiagnosticsPrimitives';

type DownloadItemFilter = 'all' | 'active' | 'downloaded' | 'failed';

interface DownloadQueueToastCardProps {
  downloadSummary: DownloadToastSummary;
  isExpanded: boolean;
  onToggleExpand: () => void;
  onCollapse: () => void;
  onCancelAllDownloads?: () => void;
  onCancelDownload?: (bookId: string) => void;
  onRetryDownload?: (bookId: string) => void;
  onDismissDownloads?: () => void;
  onNavigate?: () => void;
}

export const DownloadQueueToastCard = memo(function DownloadQueueToastCard({
  downloadSummary: baseDownloadSummary,
  isExpanded,
  onToggleExpand,
  onCollapse,
  onCancelAllDownloads,
  onCancelDownload,
  onRetryDownload,
  onDismissDownloads,
  onNavigate,
}: DownloadQueueToastCardProps) {
  const [downloadFilter, setDownloadFilter] = useState<DownloadItemFilter>('all');
  const [expandedBookIds, setExpandedBookIds] = useState<Set<string>>(() => new Set());
  const toggleBookExpanded = (bookId: string) => {
    setExpandedBookIds((prev) => {
      const next = new Set(prev);
      if (next.has(bookId)) next.delete(bookId);
      else next.add(bookId);
      return next;
    });
  };
  const progressMap = useDownloadProgressMap();
  const downloadSummary = useMemo(
    () => applyDownloadProgressMap(baseDownloadSummary, progressMap) ?? baseDownloadSummary,
    [baseDownloadSummary, progressMap]
  );

  const isDlRunning = downloadSummary.isRunning;
  const current = downloadSummary.currentItem;
  const currentByteText = formatByteProgress(
    downloadSummary.bytesDownloaded,
    downloadSummary.totalBytes
  );
  const dlTitle = isDlRunning
    ? downloadSummary.totalCount === 1
      ? 'Downloading Offline'
      : `Downloading ${Math.min(
          downloadSummary.totalCount,
          downloadSummary.completedCount + 1
        )}/${downloadSummary.totalCount}`
    : downloadSummary.hasFailures
      ? downloadSummary.completedCount > 0
        ? `Downloaded ${downloadSummary.completedCount}/${downloadSummary.totalCount} (${downloadSummary.failedCount} failed)`
        : 'Offline Download Failed'
      : downloadSummary.totalCount === 1
        ? 'Downloaded for Offline'
        : `${downloadSummary.completedCount} Audiobooks Downloaded`;
  const dlSubtitle =
    isDlRunning && current
      ? current.status === 'saving'
        ? `${current.title} · Saving to device…`
        : currentByteText
          ? `${current.title} · ${currentByteText}`
          : current.title
      : downloadSummary.totalCount === 1
        ? downloadSummary.items[0]!.title
        : currentByteText
          ? `${currentByteText} · Ready for offline playback`
          : 'Ready for offline playback';
  const queuedCount = downloadSummary.items.filter((i) => i.status === 'queued').length;
  const dlSpeedText =
    isDlRunning && current?.status === 'downloading'
      ? formatTransferRate(downloadSummary.bytesPerSec)
      : null;
  const dlEtaSec =
    isDlRunning && current?.status === 'downloading'
      ? computeByteEtaSec(
          downloadSummary.bytesDownloaded,
          downloadSummary.totalBytes,
          downloadSummary.bytesPerSec
        )
      : null;
  const dlStageLabel = isDlRunning
    ? current?.status === 'saving'
      ? 'Saving to device storage'
      : 'Downloading audio files'
    : downloadSummary.hasFailures
      ? 'Finished with errors'
      : 'Ready for offline playback';

  return (
    <div className={getToastCardClassName()}>
      <div
        className="cursor-pointer p-2.5 transition hover:bg-stone-800/30"
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('button, a')) return;
          onToggleExpand();
        }}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            {isDlRunning ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-400" />
            ) : downloadSummary.hasFailures ? (
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
            ) : (
              <Download className="h-4 w-4 shrink-0 theme-accent-2-text" />
            )}
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-stone-100">{dlTitle}</div>
              <div className="truncate text-[11px] text-stone-400" title={dlSubtitle}>
                {dlSubtitle}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <span className="font-mono text-[11px] font-medium text-stone-300">
              {downloadSummary.percent}%
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleExpand();
              }}
              title={isExpanded ? 'Collapse download list' : 'Show download diagnostics & list'}
              aria-label={
                isExpanded ? 'Collapse download list' : 'Show download diagnostics & list'
              }
              aria-expanded={isExpanded}
              className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-100"
            >
              {isExpanded ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
            {isDlRunning && onCancelAllDownloads && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCancelAllDownloads();
                }}
                title="Cancel all offline downloads"
                className="inline-flex items-center gap-1 rounded-lg border border-stone-700/80 bg-stone-800/80 px-2 py-1 text-[11px] font-medium text-stone-300 transition hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-300"
              >
                <Square className="h-2.5 w-2.5 fill-current" />
                <span>Cancel</span>
              </button>
            )}
            {!isDlRunning && onDismissDownloads && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (isExpanded) onCollapse();
                  onDismissDownloads();
                }}
                aria-label="Dismiss downloads notification"
                title="Dismiss"
                className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-stone-800">
          <div
            className={`h-full transition-all duration-300 ${
              downloadSummary.hasFailures
                ? downloadSummary.completedCount > 0 || isDlRunning
                  ? 'bg-amber-400'
                  : 'bg-rose-500'
                : isDlRunning
                  ? 'bg-amber-400'
                  : 'theme-accent-2-bar'
            }`}
            style={{ width: `${Math.min(100, Math.max(4, downloadSummary.percent))}%` }}
          />
        </div>

        <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px]">
          <span className="truncate tabular-nums text-stone-400">
            {isDlRunning && queuedCount > 0
              ? `${queuedCount} queued`
              : `${downloadSummary.completedCount}/${downloadSummary.totalCount} complete`}
            {dlSpeedText ? ` · ${dlSpeedText}` : ''}
          </span>
          <Link
            to="/downloads"
            className="font-medium text-amber-300/90 transition hover:text-amber-200"
          >
            View Downloads
          </Link>
        </div>

        <ToastStartedAt startedAt={downloadSummary.startedAtMs} className="mt-1" />
      </div>

      {isExpanded &&
        (() => {
          const dlActiveCount = downloadSummary.items.filter(
            (i) => i.status === 'downloading' || i.status === 'saving' || i.status === 'queued'
          ).length;
          const dlDoneCount = downloadSummary.items.filter((i) => i.status === 'downloaded').length;
          const dlFailedCount = downloadSummary.items.filter((i) => i.status === 'failed').length;
          const dlCategories = [dlActiveCount > 0, dlDoneCount > 0, dlFailedCount > 0].filter(
            Boolean
          ).length;
          const hasMultipleDlCategories = dlCategories > 1;
          const activeDlFilter: DownloadItemFilter =
            !hasMultipleDlCategories ||
            (downloadFilter === 'active' && dlActiveCount === 0) ||
            (downloadFilter === 'downloaded' && dlDoneCount === 0) ||
            (downloadFilter === 'failed' && dlFailedCount === 0)
              ? 'all'
              : downloadFilter;
          const filteredDlItems =
            activeDlFilter === 'all'
              ? downloadSummary.items
              : activeDlFilter === 'active'
                ? downloadSummary.items.filter(
                    (i) =>
                      i.status === 'downloading' || i.status === 'saving' || i.status === 'queued'
                  )
                : downloadSummary.items.filter((i) => i.status === activeDlFilter);

          return (
            <div className="border-t border-stone-800 bg-stone-950/70">
              <div className="space-y-1.5 border-b border-stone-800/80 px-2.5 py-2 text-[11px]">
                <DiagnosticsHeaderRow label={dlStageLabel} etaSec={dlEtaSec} />
                <div className="grid grid-cols-2 gap-1.5">
                  <DiagnosticsMetricCard
                    label="Books"
                    value={`${downloadSummary.completedCount} / ${downloadSummary.totalCount}`}
                    detail={[
                      queuedCount > 0 ? `${queuedCount} queued` : null,
                      dlFailedCount > 0 ? `${dlFailedCount} failed` : null,
                      queuedCount === 0 && dlFailedCount === 0
                        ? isDlRunning
                          ? 'In progress'
                          : 'All saved'
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  />
                  <DiagnosticsMetricCard
                    label="Transfer"
                    value={currentByteText ?? `${downloadSummary.percent}%`}
                    detail={
                      dlSpeedText ??
                      (isDlRunning
                        ? current?.status === 'saving'
                          ? 'Writing offline cache…'
                          : 'Starting transfer…'
                        : 'Complete')
                    }
                  />
                </div>
              </div>
              {hasMultipleDlCategories && (
                <div className="flex flex-wrap items-center gap-1 border-b border-stone-800/80 px-2.5 py-1.5">
                  <button
                    type="button"
                    onClick={() => setDownloadFilter('all')}
                    className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                      activeDlFilter === 'all'
                        ? 'bg-stone-800 text-stone-100'
                        : 'text-stone-400 hover:bg-stone-800/60 hover:text-stone-200'
                    }`}
                  >
                    All ({downloadSummary.items.length})
                  </button>
                  {dlActiveCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setDownloadFilter('active')}
                      className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                        activeDlFilter === 'active'
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'text-stone-400 hover:bg-stone-800/60 hover:text-amber-300'
                      }`}
                    >
                      In Progress ({dlActiveCount})
                    </button>
                  )}
                  {dlDoneCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setDownloadFilter('downloaded')}
                      className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                        activeDlFilter === 'downloaded'
                          ? 'theme-accent-2-pill'
                          : 'text-stone-400 hover:bg-stone-800/60 hover:text-stone-200'
                      }`}
                    >
                      Done ({dlDoneCount})
                    </button>
                  )}
                  {dlFailedCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setDownloadFilter('failed')}
                      className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                        activeDlFilter === 'failed'
                          ? 'bg-rose-500/20 text-rose-300'
                          : 'text-stone-400 hover:bg-stone-800/60 hover:text-rose-300'
                      }`}
                    >
                      Failed ({dlFailedCount})
                    </button>
                  )}
                </div>
              )}
              <div className="thin-scrollbar max-h-60 overflow-y-auto px-3 pt-2.5 pb-4">
                <ul className="space-y-2">
                  {filteredDlItems.map((item) => {
                    const isItemActive =
                      item.status === 'downloading' ||
                      item.status === 'saving' ||
                      item.status === 'queued';
                    const itemPct =
                      item.totalBytes > 0
                        ? Math.min(100, Math.round((item.bytesDownloaded / item.totalBytes) * 100))
                        : 0;
                    const itemBytesText = formatByteProgress(item.bytesDownloaded, item.totalBytes);
                    const itemSpeedText =
                      item.status === 'downloading' ? formatTransferRate(item.bytesPerSec) : null;
                    const iconBadgeClass =
                      item.status === 'downloading' || item.status === 'saving'
                        ? 'bg-amber-500/15 text-amber-400'
                        : item.status === 'downloaded'
                          ? 'theme-accent-2-pill'
                          : item.status === 'failed'
                            ? 'bg-rose-500/15 text-rose-400'
                            : 'bg-stone-800 text-stone-400';

                    const statusLabel =
                      item.status === 'downloading'
                        ? `${itemPct}%`
                        : item.status === 'saving'
                          ? 'Saving'
                          : item.status === 'queued'
                            ? 'Queued'
                            : item.status === 'downloaded'
                              ? 'Done'
                              : 'Failed';
                    const previewText =
                      item.status === 'downloading'
                        ? `${itemPct}%${itemBytesText ? ` · ${itemBytesText}` : ''}${itemSpeedText ? ` · ${itemSpeedText}` : ''}`
                        : item.status === 'saving'
                          ? 'Saving to device…'
                          : item.status === 'queued'
                            ? 'Queued'
                            : item.status === 'downloaded'
                              ? 'Downloaded'
                              : (item.error ?? 'Download failed');
                    const details: BatchJobItemDetail[] = [
                      {
                        label: 'Status',
                        value:
                          item.status === 'saving'
                            ? 'Saving to device'
                            : item.status === 'downloaded'
                              ? 'Downloaded'
                              : item.status === 'downloading'
                                ? 'Downloading'
                                : item.status === 'queued'
                                  ? 'Queued'
                                  : 'Failed',
                        tone:
                          item.status === 'downloaded'
                            ? 'positive'
                            : item.status === 'failed'
                              ? 'danger'
                              : 'default',
                      },
                      { label: 'Progress', value: `${itemPct}%`, mono: true },
                      ...(itemBytesText
                        ? [{ label: 'Size', value: itemBytesText, mono: true }]
                        : []),
                      ...(itemSpeedText
                        ? [{ label: 'Speed', value: itemSpeedText, mono: true }]
                        : []),
                    ];
                    const trailingActions =
                      (isItemActive && onCancelDownload) ||
                      (item.status === 'failed' && onRetryDownload) ? (
                        <>
                          {isItemActive && onCancelDownload && (
                            <button
                              type="button"
                              onClick={() => onCancelDownload(item.bookId)}
                              title="Cancel download"
                              aria-label={`Cancel ${item.title}`}
                              className="flex h-8 w-8 items-center justify-center rounded-lg text-stone-400 transition hover:bg-stone-800 hover:text-rose-300"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {item.status === 'failed' && onRetryDownload && (
                            <button
                              type="button"
                              onClick={() => onRetryDownload(item.bookId)}
                              title="Retry download"
                              aria-label={`Retry ${item.title}`}
                              className="flex h-8 w-8 items-center justify-center rounded-lg text-amber-300 transition hover:bg-stone-800 hover:text-amber-200"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </>
                      ) : undefined;

                    return (
                      <ExpandableTaskItemRow
                        key={item.bookId}
                        icon={
                          item.status === 'downloading' || item.status === 'saving' ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : item.status === 'queued' ? (
                            <Clock className="h-3.5 w-3.5" />
                          ) : item.status === 'downloaded' ? (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          ) : (
                            <AlertCircle className="h-3.5 w-3.5" />
                          )
                        }
                        iconClassName={iconBadgeClass}
                        title={item.title}
                        entityLabel="Book"
                        statusLabel={statusLabel}
                        statusBadgeClassName={iconBadgeClass}
                        previewText={previewText}
                        message={
                          item.status === 'failed' ? (item.error ?? 'Download failed') : null
                        }
                        messageTone={item.status === 'failed' ? 'danger' : 'default'}
                        details={details}
                        href={`/books/${encodeURIComponent(item.bookId)}`}
                        linkLabel="View Book"
                        onNavigate={onNavigate}
                        directNavigate
                        trailingSlot={trailingActions}
                        isExpanded={expandedBookIds.has(item.bookId)}
                        onToggle={() => toggleBookExpanded(item.bookId)}
                        compact={false}
                      />
                    );
                  })}
                </ul>
              </div>
            </div>
          );
        })()}
    </div>
  );
});

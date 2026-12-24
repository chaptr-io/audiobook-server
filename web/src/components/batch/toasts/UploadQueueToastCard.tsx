import {
  AlertCircle,
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Loader2,
  Square,
  Upload,
  X,
} from 'lucide-react';
import { memo, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatByteProgress, formatTransferRate } from '../../../lib/format';
import type { InboxUploadToastSummary } from '../../../lib/upload-toast';
import type { BatchJobItemDetail } from '../../../types/api';
import { ExpandableTaskItemRow } from './ExpandableTaskItemRow';
import {
  computeByteEtaSec,
  DiagnosticsHeaderRow,
  DiagnosticsMetricCard,
  getToastCardClassName,
  ToastStartedAt,
} from './ToastDiagnosticsPrimitives';

type UploadItemFilter = 'all' | 'active' | 'uploaded' | 'failed' | 'cancelled';

interface UploadQueueToastCardProps {
  uploadSummary: InboxUploadToastSummary;
  isExpanded: boolean;
  onToggleExpand: () => void;
  onCancelUpload?: () => void;
  onDismissUpload?: () => void;
}

export const UploadQueueToastCard = memo(function UploadQueueToastCard({
  uploadSummary,
  isExpanded,
  onToggleExpand,
  onCancelUpload,
  onDismissUpload,
}: UploadQueueToastCardProps) {
  const [uploadFilter, setUploadFilter] = useState<UploadItemFilter>('all');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const toggleItemExpanded = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const isUpRunning = uploadSummary.isRunning;
  const current = uploadSummary.currentItem;
  const currentByteText = formatByteProgress(uploadSummary.bytesUploaded, uploadSummary.totalBytes);
  const upTitle = isUpRunning
    ? uploadSummary.totalCount === 1
      ? 'Uploading to Inbox'
      : `Uploading ${Math.min(
          uploadSummary.totalCount,
          uploadSummary.completedCount + uploadSummary.failedCount + 1
        )}/${uploadSummary.totalCount} to Inbox`
    : uploadSummary.isCancelled
      ? 'Inbox Upload Cancelled'
      : uploadSummary.hasFailures
        ? uploadSummary.completedCount > 0
          ? `Uploaded ${uploadSummary.completedCount}/${uploadSummary.totalCount} (${uploadSummary.failedCount} failed)`
          : 'Inbox Upload Failed'
        : uploadSummary.totalCount === 1
          ? 'Uploaded to Inbox'
          : `${uploadSummary.completedCount} Files Uploaded to Inbox`;
  const upSubtitle =
    isUpRunning && current
      ? currentByteText
        ? `${current.filename} · ${currentByteText}`
        : current.filename
      : uploadSummary.totalCount === 1
        ? uploadSummary.items[0]!.relativePath
        : currentByteText
          ? `${currentByteText} · Ready in inbox`
          : 'Ready in inbox';
  const upSpeedText = isUpRunning ? formatTransferRate(uploadSummary.bytesPerSec) : null;
  const upEtaSec = isUpRunning
    ? computeByteEtaSec(
        uploadSummary.bytesUploaded,
        uploadSummary.totalBytes,
        uploadSummary.bytesPerSec
      )
    : null;
  const upStageLabel = isUpRunning
    ? 'Uploading to server inbox'
    : uploadSummary.isCancelled
      ? 'Upload cancelled'
      : uploadSummary.hasFailures
        ? 'Finished with errors'
        : 'Upload complete';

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
            {isUpRunning ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-400" />
            ) : uploadSummary.isCancelled ? (
              <Ban className="h-4 w-4 shrink-0 text-stone-400" />
            ) : uploadSummary.hasFailures ? (
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
            ) : (
              <Upload className="h-4 w-4 shrink-0 theme-accent-2-text" />
            )}
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-stone-100">{upTitle}</div>
              <div className="truncate text-[11px] text-stone-400" title={upSubtitle}>
                {upSubtitle}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <span className="font-mono text-[11px] font-medium text-stone-300">
              {uploadSummary.percent}%
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleExpand();
              }}
              className="rounded-lg p-1 text-stone-400 transition hover:bg-stone-800 hover:text-stone-200"
              aria-label={isExpanded ? 'Collapse upload details' : 'Expand upload details'}
              aria-expanded={isExpanded}
            >
              {isExpanded ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
            {isUpRunning && onCancelUpload && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCancelUpload();
                }}
                title="Cancel upload"
                className="inline-flex items-center gap-1 rounded-lg border border-stone-700/80 bg-stone-800/80 px-2 py-1 text-[11px] font-medium text-stone-300 transition hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-300"
              >
                <Square className="h-2.5 w-2.5 fill-current" />
                Cancel
              </button>
            )}
            {!isUpRunning && onDismissUpload && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDismissUpload();
                }}
                className="rounded-lg p-1 text-stone-400 transition hover:bg-stone-800 hover:text-stone-200"
                aria-label="Dismiss upload notification"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-stone-800">
          <div
            className={`h-full transition-all duration-300 ${
              uploadSummary.isCancelled
                ? 'bg-stone-500'
                : uploadSummary.hasFailures
                  ? uploadSummary.completedCount > 0 || isUpRunning
                    ? 'bg-amber-400'
                    : 'bg-rose-500'
                  : isUpRunning
                    ? 'bg-amber-400'
                    : 'theme-accent-2-bar'
            }`}
            style={{ width: `${Math.min(100, Math.max(4, uploadSummary.percent))}%` }}
          />
        </div>

        <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px]">
          <span className="truncate tabular-nums text-stone-400">
            {`${uploadSummary.completedCount}/${uploadSummary.totalCount} uploaded`}
            {upSpeedText ? ` · ${upSpeedText}` : ''}
          </span>
          <Link
            to="/inbox"
            className="font-medium text-amber-300/90 transition hover:text-amber-200"
          >
            View Inbox
          </Link>
        </div>

        <ToastStartedAt startedAt={uploadSummary.startedAtMs} className="mt-1" />
      </div>

      {isExpanded &&
        (() => {
          const upActiveCount = uploadSummary.items.filter(
            (i) => i.status === 'uploading' || i.status === 'queued'
          ).length;
          const upDoneCount = uploadSummary.items.filter((i) => i.status === 'uploaded').length;
          const upFailedCount = uploadSummary.items.filter((i) => i.status === 'failed').length;
          const upCancelledCount = uploadSummary.items.filter(
            (i) => i.status === 'cancelled'
          ).length;
          const upCategories = [
            upActiveCount > 0,
            upDoneCount > 0,
            upFailedCount > 0,
            upCancelledCount > 0,
          ].filter(Boolean).length;
          const hasMultipleUpCategories = upCategories > 1;
          const activeUpFilter: UploadItemFilter =
            !hasMultipleUpCategories ||
            (uploadFilter === 'active' && upActiveCount === 0) ||
            (uploadFilter === 'uploaded' && upDoneCount === 0) ||
            (uploadFilter === 'failed' && upFailedCount === 0) ||
            (uploadFilter === 'cancelled' && upCancelledCount === 0)
              ? 'all'
              : uploadFilter;
          const filteredUpItems =
            activeUpFilter === 'all'
              ? uploadSummary.items
              : activeUpFilter === 'active'
                ? uploadSummary.items.filter(
                    (i) => i.status === 'uploading' || i.status === 'queued'
                  )
                : uploadSummary.items.filter((i) => i.status === activeUpFilter);

          return (
            <div className="border-t border-stone-800 bg-stone-950/70">
              <div className="space-y-1.5 border-b border-stone-800/80 px-2.5 py-2 text-[11px]">
                <DiagnosticsHeaderRow label={upStageLabel} etaSec={upEtaSec} />
                <div className="grid grid-cols-2 gap-1.5">
                  <DiagnosticsMetricCard
                    label="Files"
                    value={`${uploadSummary.completedCount} / ${uploadSummary.totalCount}`}
                    detail={[
                      upActiveCount > 0 ? `${upActiveCount} remaining` : null,
                      upFailedCount > 0 ? `${upFailedCount} failed` : null,
                      upCancelledCount > 0 ? `${upCancelledCount} cancelled` : null,
                      upActiveCount === 0 && upFailedCount === 0 && upCancelledCount === 0
                        ? 'All uploaded'
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  />
                  <DiagnosticsMetricCard
                    label="Transfer"
                    value={currentByteText ?? `${uploadSummary.percent}%`}
                    detail={upSpeedText ?? (isUpRunning ? 'Uploading…' : 'Complete')}
                  />
                </div>
                {isUpRunning && current && (
                  <div
                    className="truncate rounded-lg border border-stone-800/70 bg-stone-900/70 px-2 py-1 font-mono text-[10px] text-stone-400"
                    title={current.relativePath}
                  >
                    {current.relativePath}
                  </div>
                )}
              </div>
              {hasMultipleUpCategories && (
                <div className="flex flex-wrap items-center gap-1 border-b border-stone-800/80 px-2.5 py-1.5">
                  <button
                    type="button"
                    onClick={() => setUploadFilter('all')}
                    className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                      activeUpFilter === 'all'
                        ? 'bg-stone-800 text-stone-100'
                        : 'text-stone-400 hover:bg-stone-800/60 hover:text-stone-200'
                    }`}
                  >
                    All ({uploadSummary.items.length})
                  </button>
                  {upActiveCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setUploadFilter('active')}
                      className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                        activeUpFilter === 'active'
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'text-stone-400 hover:bg-stone-800/60 hover:text-amber-300'
                      }`}
                    >
                      In Progress ({upActiveCount})
                    </button>
                  )}
                  {upDoneCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setUploadFilter('uploaded')}
                      className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                        activeUpFilter === 'uploaded'
                          ? 'theme-accent-2-pill'
                          : 'text-stone-400 hover:bg-stone-800/60 hover:text-stone-200'
                      }`}
                    >
                      Done ({upDoneCount})
                    </button>
                  )}
                  {upFailedCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setUploadFilter('failed')}
                      className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                        activeUpFilter === 'failed'
                          ? 'bg-rose-500/20 text-rose-300'
                          : 'text-stone-400 hover:bg-stone-800/60 hover:text-rose-300'
                      }`}
                    >
                      Failed ({upFailedCount})
                    </button>
                  )}
                  {upCancelledCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setUploadFilter('cancelled')}
                      className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                        activeUpFilter === 'cancelled'
                          ? 'bg-stone-700/70 text-stone-200'
                          : 'text-stone-400 hover:bg-stone-800/60 hover:text-stone-200'
                      }`}
                    >
                      Cancelled ({upCancelledCount})
                    </button>
                  )}
                </div>
              )}
              <div className="thin-scrollbar max-h-52 overflow-y-auto px-2 pt-1.5 pb-2.5">
                <ul className="space-y-1">
                  {filteredUpItems.map((item) => {
                    const itemPct =
                      item.totalBytes > 0
                        ? Math.min(100, Math.round((item.bytesUploaded / item.totalBytes) * 100))
                        : item.status === 'uploaded'
                          ? 100
                          : 0;
                    const fileLabel = item.relativePath.split('/').pop() || item.relativePath;
                    const statusLabel =
                      item.status === 'uploaded'
                        ? 'Done'
                        : item.status === 'failed'
                          ? 'Failed'
                          : item.status === 'cancelled'
                            ? 'Cancelled'
                            : item.status === 'queued'
                              ? 'Queued'
                              : `${itemPct}%`;
                    const iconBadgeClass =
                      item.status === 'uploaded'
                        ? 'theme-accent-2-pill'
                        : item.status === 'failed'
                          ? 'bg-rose-500/15 text-rose-400'
                          : item.status === 'cancelled'
                            ? 'bg-stone-800 text-stone-400'
                            : 'bg-amber-500/15 text-amber-400';
                    const sizeText = formatByteProgress(item.bytesUploaded, item.totalBytes);
                    const details: BatchJobItemDetail[] = [
                      {
                        label: 'Path',
                        value: item.relativePath,
                        mono: true,
                        fullWidth: true,
                      },
                      ...(sizeText ? [{ label: 'Size', value: sizeText, mono: true }] : []),
                      { label: 'Progress', value: `${itemPct}%`, mono: true },
                    ];
                    return (
                      <ExpandableTaskItemRow
                        key={item.id}
                        icon={
                          item.status === 'uploaded' ? (
                            <CheckCircle2 className="h-3 w-3" />
                          ) : item.status === 'failed' ? (
                            <AlertCircle className="h-3 w-3" />
                          ) : item.status === 'cancelled' ? (
                            <Ban className="h-3 w-3" />
                          ) : item.status === 'queued' ? (
                            <Clock className="h-3 w-3" />
                          ) : (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          )
                        }
                        iconClassName={iconBadgeClass}
                        title={fileLabel}
                        statusLabel={statusLabel}
                        statusBadgeClassName={iconBadgeClass}
                        previewText={item.error ?? item.relativePath}
                        message={item.error ?? null}
                        messageTone={item.error ? 'danger' : 'default'}
                        details={details}
                        isExpanded={expandedIds.has(item.id)}
                        onToggle={() => toggleItemExpanded(item.id)}
                        compact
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

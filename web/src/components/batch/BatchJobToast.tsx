import {
  AlertCircle,
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Download,
  FileAudio,
  Loader2,
  PlusCircle,
  RefreshCw,
  RotateCcw,
  Square,
  Upload,
  X,
} from 'lucide-react';
import { Fragment, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { DownloadToastSummary } from '../../lib/download-toast';
import { formatByteProgress, formatClock, formatTransferRate } from '../../lib/format';
import {
  formatItemRate,
  getBatchJobItemHref,
  getBatchJobPrimaryTarget,
  getBatchJobResultHref,
  getDismissibleToastSummary,
  isBatchJobRunning,
  isEmbedRunning,
  isScanRunning,
} from '../../lib/toast-stack';
import type { InboxUploadToastSummary } from '../../lib/upload-toast';
import type {
  BatchJob,
  EmbedJob,
  ScanBookAction,
  ScanChangedBook,
  ScanProgress,
} from '../../types/api';

interface BatchJobToastProps {
  jobs: BatchJob[];
  scans?: ScanProgress[];
  embeds?: EmbedJob[];
  embedsByBookId?: Record<string, EmbedJob>;
  hasPlayerBar: boolean;
  isAdmin?: boolean;
  cancellingScanRunIds?: Set<string>;
  cancellingBatchJobIds?: Set<string>;
  cancellingEmbedBookIds?: Set<string>;
  onDismiss: (jobId: string) => void;
  onCancelJob?: (jobId: string) => void;
  onDismissScan?: (runId: string) => void;
  onCancelScan?: (runId: string) => void;
  onDismissEmbed?: (jobId: string) => void;
  onCancelEmbed?: (bookId: string) => void;
  downloadSummary?: DownloadToastSummary | null;
  onCancelAllDownloads?: () => void;
  onCancelDownload?: (bookId: string) => void;
  onRetryDownload?: (bookId: string) => void;
  onDismissDownloads?: () => void;
  uploadSummary?: InboxUploadToastSummary | null;
  onCancelUpload?: () => void;
  onDismissUpload?: () => void;
  onDismissAll?: () => void;
  onLoadScanItems?: (runId: string) => Promise<ScanChangedBook[]>;
}

type ScanActionFilter = 'all' | ScanBookAction;
type BatchJobResultFilter = 'all' | 'succeeded' | 'skipped' | 'failed';
type UploadItemFilter = 'all' | 'active' | 'uploaded' | 'failed' | 'cancelled';
type DownloadItemFilter = 'all' | 'active' | 'downloaded' | 'failed';

import {
  EMBED_STORAGE_WAIT_THRESHOLD_SEC,
  formatEmbedRunningSubtitle,
  formatScanCompletedSummary,
  getEmbedStageLabel,
  isEmbedWaitingForFirstByte,
  JOB_LABELS,
  JobIcon,
} from './batch-toast-utils';

export function BatchJobToast({
  jobs,
  scans = [],
  embeds = [],
  embedsByBookId,
  hasPlayerBar,
  isAdmin = false,
  cancellingScanRunIds,
  cancellingBatchJobIds,
  cancellingEmbedBookIds,
  onDismiss,
  onCancelJob,
  onDismissScan,
  onCancelScan,
  onDismissEmbed,
  onCancelEmbed,
  downloadSummary = null,
  onCancelAllDownloads,
  onCancelDownload,
  onRetryDownload,
  onDismissDownloads,
  uploadSummary = null,
  onCancelUpload,
  onDismissUpload,
  onDismissAll,
  onLoadScanItems,
}: BatchJobToastProps) {
  const navigate = useNavigate();
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [scanFilterByRunId, setScanFilterByRunId] = useState<Record<string, ScanActionFilter>>({});
  const [jobFilterById, setJobFilterById] = useState<Record<string, BatchJobResultFilter>>({});
  const [uploadFilter, setUploadFilter] = useState<UploadItemFilter>('all');
  const [downloadFilter, setDownloadFilter] = useState<DownloadItemFilter>('all');
  const [loadingScanRunId, setLoadingScanRunId] = useState<string | null>(null);
  const [scanLoadErrorByRunId, setScanLoadErrorByRunId] = useState<Record<string, string>>({});
  const hasRunningEmbed = embeds.some((e) => isEmbedRunning(e.status));
  const hasRunningScan = scans.some((s) => isScanRunning(s.phase));
  const hasRunningJob = jobs.some((j) => isBatchJobRunning(j.status));
  const hasAnyRunning = hasRunningEmbed || hasRunningScan || hasRunningJob;
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!hasAnyRunning) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [hasAnyRunning]);

  const loadAllScanItems = async (runId: string) => {
    if (!isAdmin || !onLoadScanItems || loadingScanRunId === runId) return;
    setLoadingScanRunId(runId);
    setScanLoadErrorByRunId((prev) => {
      if (!(runId in prev)) return prev;
      const next = { ...prev };
      delete next[runId];
      return next;
    });
    try {
      await onLoadScanItems(runId);
    } catch {
      setScanLoadErrorByRunId((prev) => ({
        ...prev,
        [runId]: 'Could not load full scan details',
      }));
    } finally {
      setLoadingScanRunId((prev) => (prev === runId ? null : prev));
    }
  };

  const handleSelectScanFilter = (scan: ScanProgress, targetFilter: ScanActionFilter) => {
    setScanFilterByRunId((prev) => ({ ...prev, [scan.runId]: targetFilter }));
    if (scan.changedBooksTruncated && isAdmin && onLoadScanItems && targetFilter !== 'all') {
      const inlineCountForFilter = (scan.changedBooks ?? []).filter(
        (item) => item.action === targetFilter
      ).length;
      const expectedForFilter =
        targetFilter === 'added'
          ? scan.booksAdded
          : targetFilter === 'updated'
            ? scan.booksUpdated
            : scan.booksMissing;
      if (inlineCountForFilter < expectedForFilter) {
        void loadAllScanItems(scan.runId);
      }
    }
  };

  const handleToggleScanDetails = (scan: ScanProgress, targetFilter: ScanActionFilter = 'all') => {
    const key = `scan:${scan.runId}`;
    const currentFilter = scanFilterByRunId[scan.runId] ?? 'all';
    if (expandedId === key && currentFilter === targetFilter) {
      setExpandedId(null);
      return;
    }
    setExpandedId(key);
    handleSelectScanFilter(scan, targetFilter);
    if (!scan.changedBooks && isAdmin && onLoadScanItems) {
      void loadAllScanItems(scan.runId);
    }
  };

  if (
    jobs.length === 0 &&
    scans.length === 0 &&
    embeds.length === 0 &&
    !downloadSummary &&
    !uploadSummary
  ) {
    return null;
  }

  const dismissibleSummary = getDismissibleToastSummary({
    jobs,
    scans,
    embeds,
    canDismissScan: Boolean(onDismissScan),
    canDismissEmbed: Boolean(onDismissEmbed),
    hasDownloadToast: Boolean(downloadSummary),
    isDownloadRunning: Boolean(downloadSummary?.isRunning),
    canDismissDownload: Boolean(onDismissDownloads),
    hasUploadToast: Boolean(uploadSummary),
    isUploadRunning: Boolean(uploadSummary?.isRunning),
    canDismissUpload: Boolean(onDismissUpload),
  });

  const handleClearAll = () => {
    if (expandedId) {
      const dismissingExpanded =
        dismissibleSummary.dismissibleScanRunIds.some((runId) => expandedId === `scan:${runId}`) ||
        dismissibleSummary.dismissibleJobIds.some((jobId) => expandedId === `job:${jobId}`) ||
        (expandedId === 'downloads' && dismissibleSummary.canDismissDownloadToast) ||
        (expandedId === 'uploads' && dismissibleSummary.canDismissUploadToast);
      if (dismissingExpanded) {
        setExpandedId(null);
      }
    }

    if (onDismissAll) {
      onDismissAll();
      return;
    }

    for (const jobId of dismissibleSummary.dismissibleJobIds) {
      onDismiss(jobId);
    }
    if (onDismissScan) {
      for (const runId of dismissibleSummary.dismissibleScanRunIds) {
        onDismissScan(runId);
      }
    }
    if (onDismissEmbed) {
      for (const jobId of dismissibleSummary.dismissibleEmbedJobIds) {
        onDismissEmbed(jobId);
      }
    }
    if (dismissibleSummary.canDismissDownloadToast && onDismissDownloads) {
      onDismissDownloads();
    }
    if (dismissibleSummary.canDismissUploadToast && onDismissUpload) {
      onDismissUpload();
    }
  };

  return (
    <div
      className="fixed right-4 z-[65] flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2 sm:w-96"
      style={{
        bottom: hasPlayerBar
          ? 'calc(var(--app-bottom-nav-height, 0px) + var(--app-player-height, 112px) + 1rem)'
          : 'calc(max(var(--app-bottom-nav-height, 0px), var(--safe-inset-bottom)) + 1rem)',
      }}
    >
      {dismissibleSummary.dismissibleCount >= 1 && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={handleClearAll}
            title={
              dismissibleSummary.hasRunning
                ? 'Dismiss all finished notifications'
                : 'Dismiss all notifications'
            }
            className="inline-flex items-center gap-1.5 rounded-full border border-stone-700/80 bg-stone-900/95 px-3 py-1 text-[11px] font-medium text-stone-300 shadow-lg shadow-black/60 backdrop-blur-xl transition hover:border-stone-600 hover:bg-stone-800 hover:text-stone-100"
          >
            <X className="h-3 w-3" />
            <span>
              {dismissibleSummary.hasRunning
                ? `Clear finished (${dismissibleSummary.dismissibleCount})`
                : `Clear all (${dismissibleSummary.dismissibleCount})`}
            </span>
          </button>
        </div>
      )}
      {uploadSummary &&
        (() => {
          const isUpRunning = uploadSummary.isRunning;
          const isUpExpanded = expandedId === 'uploads';
          const current = uploadSummary.currentItem;
          const currentByteText = formatByteProgress(
            uploadSummary.bytesUploaded,
            uploadSummary.totalBytes
          );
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

          return (
            <div
              key="inbox-uploads"
              className="overflow-hidden rounded-2xl border border-stone-700/80 bg-stone-900/95 shadow-2xl shadow-black/70 backdrop-blur-xl"
            >
              <div className="p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    {isUpRunning ? (
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-400" />
                    ) : uploadSummary.isCancelled ? (
                      <Ban className="h-4 w-4 shrink-0 text-stone-400" />
                    ) : uploadSummary.hasFailures ? (
                      <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
                    ) : (
                      <Upload className="h-4 w-4 shrink-0 text-emerald-400" />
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
                      onClick={() => setExpandedId(isUpExpanded ? null : 'uploads')}
                      className="rounded-lg p-1 text-stone-400 transition hover:bg-stone-800 hover:text-stone-200"
                      aria-label={
                        isUpExpanded ? 'Collapse upload details' : 'Expand upload details'
                      }
                    >
                      {isUpExpanded ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronUp className="h-3.5 w-3.5" />
                      )}
                    </button>
                    {isUpRunning && onCancelUpload && (
                      <button
                        type="button"
                        onClick={onCancelUpload}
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
                        onClick={onDismissUpload}
                        className="rounded-lg p-1 text-stone-400 transition hover:bg-stone-800 hover:text-stone-200"
                        aria-label="Dismiss upload notification"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-stone-800">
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
                            : 'bg-emerald-500'
                    }`}
                    style={{ width: `${Math.min(100, Math.max(4, uploadSummary.percent))}%` }}
                  />
                </div>

                <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
                  <span className="truncate tabular-nums text-stone-400">
                    {`${uploadSummary.completedCount}/${uploadSummary.totalCount} uploaded`}
                    {upSpeedText ? ` · ${upSpeedText}` : ''}
                  </span>
                  <Link
                    to="/inbox"
                    className="font-medium text-amber-300/90 transition hover:text-amber-200 hover:underline"
                  >
                    View Inbox
                  </Link>
                </div>
              </div>

              {isUpExpanded &&
                (() => {
                  const upActiveCount = uploadSummary.items.filter(
                    (i) => i.status === 'uploading' || i.status === 'queued'
                  ).length;
                  const upDoneCount = uploadSummary.items.filter(
                    (i) => i.status === 'uploaded'
                  ).length;
                  const upFailedCount = uploadSummary.items.filter(
                    (i) => i.status === 'failed'
                  ).length;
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
                      {hasMultipleUpCategories && (
                        <div className="flex flex-wrap items-center gap-1 border-b border-stone-800/80 px-3 py-2">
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
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : 'text-stone-400 hover:bg-stone-800/60 hover:text-emerald-300'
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
                      <div className="max-h-52 overflow-y-auto px-3.5 py-2.5">
                        <ul className="space-y-2 text-[11px]">
                          {filteredUpItems.map((item) => {
                            const itemPct =
                              item.totalBytes > 0
                                ? Math.min(
                                    100,
                                    Math.round((item.bytesUploaded / item.totalBytes) * 100)
                                  )
                                : item.status === 'uploaded'
                                  ? 100
                                  : 0;
                            return (
                              <li key={item.id} className="flex items-start justify-between gap-2">
                                <div className="min-w-0 flex-1">
                                  <div
                                    className="truncate text-stone-200"
                                    title={item.relativePath}
                                  >
                                    {item.relativePath}
                                  </div>
                                  {item.error && (
                                    <div
                                      className="truncate text-[10px] text-rose-400"
                                      title={item.error}
                                    >
                                      {item.error}
                                    </div>
                                  )}
                                </div>
                                <span
                                  className={`shrink-0 font-mono text-[10px] ${
                                    item.status === 'uploaded'
                                      ? 'text-emerald-400'
                                      : item.status === 'failed'
                                        ? 'text-rose-400'
                                        : item.status === 'cancelled'
                                          ? 'text-stone-500'
                                          : 'text-amber-300'
                                  }`}
                                >
                                  {item.status === 'uploaded'
                                    ? 'Done'
                                    : item.status === 'failed'
                                      ? 'Failed'
                                      : item.status === 'cancelled'
                                        ? 'Cancelled'
                                        : item.status === 'queued'
                                          ? 'Queued'
                                          : `${itemPct}%`}
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    </div>
                  );
                })()}
            </div>
          );
        })()}
      {downloadSummary &&
        (() => {
          const isDlRunning = downloadSummary.isRunning;
          const isDlExpanded = expandedId === 'downloads';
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

          return (
            <div
              key="offline-downloads"
              className="overflow-hidden rounded-2xl border border-stone-700/80 bg-stone-900/95 shadow-2xl shadow-black/70 backdrop-blur-xl"
            >
              <div className="p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    {isDlRunning ? (
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-400" />
                    ) : downloadSummary.hasFailures ? (
                      <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
                    ) : (
                      <Download className="h-4 w-4 shrink-0 text-emerald-400" />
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
                      onClick={() => setExpandedId(isDlExpanded ? null : 'downloads')}
                      title={isDlExpanded ? 'Collapse download list' : 'Show download list'}
                      aria-label={isDlExpanded ? 'Collapse download list' : 'Show download list'}
                      className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-100"
                    >
                      {isDlExpanded ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronUp className="h-3.5 w-3.5" />
                      )}
                    </button>
                    {isDlRunning && onCancelAllDownloads && (
                      <button
                        type="button"
                        onClick={onCancelAllDownloads}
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
                        onClick={() => {
                          if (isDlExpanded) setExpandedId(null);
                          onDismissDownloads();
                        }}
                        title="Dismiss"
                        className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-100"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-stone-800">
                  <div
                    className={`h-full transition-all duration-300 ${
                      downloadSummary.hasFailures
                        ? downloadSummary.completedCount > 0 || isDlRunning
                          ? 'bg-amber-400'
                          : 'bg-rose-500'
                        : isDlRunning
                          ? 'bg-amber-400'
                          : 'bg-emerald-500'
                    }`}
                    style={{ width: `${Math.min(100, Math.max(4, downloadSummary.percent))}%` }}
                  />
                </div>

                <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
                  <span className="truncate tabular-nums text-stone-400">
                    {isDlRunning && queuedCount > 0
                      ? `${queuedCount} queued`
                      : `${downloadSummary.completedCount}/${downloadSummary.totalCount} complete`}
                    {dlSpeedText ? ` · ${dlSpeedText}` : ''}
                  </span>
                  <Link
                    to="/downloads"
                    className="font-medium text-amber-300/90 transition hover:text-amber-200 hover:underline"
                  >
                    View Downloads
                  </Link>
                </div>
              </div>

              {isDlExpanded &&
                (() => {
                  const dlActiveCount = downloadSummary.items.filter(
                    (i) =>
                      i.status === 'downloading' || i.status === 'saving' || i.status === 'queued'
                  ).length;
                  const dlDoneCount = downloadSummary.items.filter(
                    (i) => i.status === 'downloaded'
                  ).length;
                  const dlFailedCount = downloadSummary.items.filter(
                    (i) => i.status === 'failed'
                  ).length;
                  const dlCategories = [
                    dlActiveCount > 0,
                    dlDoneCount > 0,
                    dlFailedCount > 0,
                  ].filter(Boolean).length;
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
                              i.status === 'downloading' ||
                              i.status === 'saving' ||
                              i.status === 'queued'
                          )
                        : downloadSummary.items.filter((i) => i.status === activeDlFilter);

                  return (
                    <div className="border-t border-stone-800 bg-stone-950/70">
                      {hasMultipleDlCategories && (
                        <div className="flex flex-wrap items-center gap-1 border-b border-stone-800/80 px-3 py-2">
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
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : 'text-stone-400 hover:bg-stone-800/60 hover:text-emerald-300'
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
                      <div className="max-h-52 overflow-y-auto px-3.5 py-2.5">
                        <ul className="space-y-2 text-[11px]">
                          {filteredDlItems.map((item) => {
                            const isItemActive =
                              item.status === 'downloading' ||
                              item.status === 'saving' ||
                              item.status === 'queued';
                            const itemPct =
                              item.totalBytes > 0
                                ? Math.min(
                                    100,
                                    Math.round((item.bytesDownloaded / item.totalBytes) * 100)
                                  )
                                : 0;
                            const itemBytesText = formatByteProgress(
                              item.bytesDownloaded,
                              item.totalBytes
                            );
                            const itemSpeedText =
                              item.status === 'downloading'
                                ? formatTransferRate(item.bytesPerSec)
                                : null;

                            return (
                              <li
                                key={item.bookId}
                                className="flex items-start justify-between gap-2"
                              >
                                <div className="flex min-w-0 items-start gap-1.5">
                                  {item.status === 'downloading' || item.status === 'saving' ? (
                                    <Loader2 className="mt-0.5 h-3 w-3 shrink-0 animate-spin text-amber-400" />
                                  ) : item.status === 'queued' ? (
                                    <Clock className="mt-0.5 h-3 w-3 shrink-0 text-stone-400" />
                                  ) : item.status === 'downloaded' ? (
                                    <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-emerald-400" />
                                  ) : (
                                    <AlertCircle className="mt-0.5 h-3 w-3 shrink-0 text-rose-400" />
                                  )}
                                  <div className="min-w-0">
                                    <Link
                                      to={`/books/${encodeURIComponent(item.bookId)}`}
                                      className="block truncate font-medium text-stone-200 transition hover:text-amber-300 hover:underline"
                                      title={item.title}
                                    >
                                      {item.title}
                                    </Link>
                                    <div className="truncate tabular-nums text-[10px] text-stone-400">
                                      {item.status === 'downloading'
                                        ? `${itemPct}%${itemBytesText ? ` · ${itemBytesText}` : ''}${itemSpeedText ? ` · ${itemSpeedText}` : ''}`
                                        : item.status === 'saving'
                                          ? 'Saving to device…'
                                          : item.status === 'queued'
                                            ? 'Queued'
                                            : item.status === 'downloaded'
                                              ? 'Downloaded'
                                              : (item.error ?? 'Download failed')}
                                    </div>
                                  </div>
                                </div>

                                <div className="flex shrink-0 items-center gap-1">
                                  {isItemActive && onCancelDownload && (
                                    <button
                                      type="button"
                                      onClick={() => onCancelDownload(item.bookId)}
                                      title="Cancel download"
                                      aria-label={`Cancel ${item.title}`}
                                      className="rounded p-1 text-stone-400 transition hover:bg-stone-800 hover:text-rose-300"
                                    >
                                      <X className="h-3 w-3" />
                                    </button>
                                  )}
                                  {item.status === 'failed' && onRetryDownload && (
                                    <button
                                      type="button"
                                      onClick={() => onRetryDownload(item.bookId)}
                                      title="Retry download"
                                      aria-label={`Retry ${item.title}`}
                                      className="rounded p-1 text-amber-300 transition hover:bg-stone-800 hover:text-amber-200"
                                    >
                                      <RotateCcw className="h-3 w-3" />
                                    </button>
                                  )}
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    </div>
                  );
                })()}
            </div>
          );
        })()}
      {embeds.map((embed) => {
        const isRunning = isEmbedRunning(embed.status);
        const isCancelling = isRunning && Boolean(cancellingEmbedBookIds?.has(embed.bookId));
        const isCancelled = embed.status === 'cancelled';
        const isFailed = embed.status === 'failed';
        const startedMs = Date.parse(embed.startedAt);
        const elapsedSec =
          isRunning && Number.isFinite(startedMs)
            ? Math.max(0, Math.floor((nowMs - startedMs) / 1000))
            : 0;
        const subtitle = isRunning
          ? isCancelling
            ? 'Stopping embed…'
            : formatEmbedRunningSubtitle(embed, elapsedSec)
          : isCancelled || isFailed
            ? 'Original file untouched'
            : `Embedded into ${embed.totalTracks} ${
                embed.totalTracks === 1 ? 'audio file' : 'audio files'
              }`;

        return (
          <div
            key={`embed-${embed.jobId}`}
            className="overflow-hidden rounded-2xl border border-stone-700/80 bg-stone-900/95 shadow-2xl shadow-black/70 backdrop-blur-xl"
          >
            <div className="p-3.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  {isRunning ? (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-400" />
                  ) : isCancelled ? (
                    <Ban className="h-4 w-4 shrink-0 text-stone-400" />
                  ) : isFailed ? (
                    <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
                  ) : (
                    <FileAudio className="h-4 w-4 shrink-0 text-emerald-400" />
                  )}
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-stone-100">
                      {isRunning
                        ? isCancelling
                          ? 'Cancelling Embed'
                          : 'Embedding Metadata'
                        : isCancelled
                          ? 'Embed Cancelled'
                          : isFailed
                            ? 'Embed Failed'
                            : 'Metadata Embedded'}
                    </div>
                    <Link
                      to={`/books/${embed.bookId}`}
                      className="block truncate text-[11px] font-medium text-stone-300 transition hover:text-amber-300"
                      title={embed.bookTitle}
                    >
                      {embed.bookTitle}
                    </Link>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="font-mono text-[11px] font-medium text-stone-300">
                    {isRunning
                      ? `${embed.percent}% · ${formatClock(elapsedSec)}`
                      : `${embed.percent}%`}
                  </span>
                  {isRunning && isAdmin && onCancelEmbed && (
                    <button
                      type="button"
                      disabled={isCancelling}
                      onClick={() => onCancelEmbed(embed.bookId)}
                      title={isCancelling ? 'Stopping embed…' : 'Cancel embed'}
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-700/80 bg-stone-800/80 px-2 py-1 text-[11px] font-medium text-stone-300 transition hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Square className="h-2.5 w-2.5 fill-current" />
                      <span>{isCancelling ? 'Stopping…' : 'Cancel'}</span>
                    </button>
                  )}
                  {!isRunning && onDismissEmbed && (
                    <button
                      type="button"
                      onClick={() => onDismissEmbed(embed.jobId)}
                      title="Dismiss"
                      className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-100"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="mt-1 truncate text-[11px] text-stone-400" title={subtitle}>
                {subtitle}
              </div>

              <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-stone-800">
                {isRunning && !isCancelling && isEmbedWaitingForFirstByte(embed) ? (
                  <div className="indeterminate-bar h-full rounded-full bg-amber-400" />
                ) : (
                  <div
                    className={`h-full transition-all duration-300 ${
                      isFailed
                        ? 'bg-rose-500'
                        : isCancelled
                          ? 'bg-stone-500'
                          : embed.status === 'completed'
                            ? 'bg-emerald-500'
                            : 'bg-amber-400'
                    }`}
                    style={{ width: `${Math.max(4, embed.percent)}%` }}
                  />
                )}
              </div>

              {isFailed && embed.error && (
                <p className="mt-2 text-[11px] text-rose-300">{embed.error}</p>
              )}
            </div>
          </div>
        );
      })}
      {scans.map((scan) => {
        const running = isScanRunning(scan.phase);
        const isCancelling =
          scan.phase === 'cancelling' || Boolean(cancellingScanRunIds?.has(scan.runId));
        const isCancelled = scan.phase === 'cancelled';
        const isError = scan.phase === 'failed' || scan.phase === 'aborted';
        const scopeName = scan.libraryName ?? 'Library';
        const totalChanges = scan.booksAdded + scan.booksUpdated + scan.booksMissing;
        const canExpand =
          !running &&
          totalChanges > 0 &&
          ((scan.changedBooks?.length ?? 0) > 0 || (isAdmin && Boolean(onLoadScanItems)));
        const scanKey = `scan:${scan.runId}`;
        const isExpanded = expandedId === scanKey && canExpand;
        const activeFilter: ScanActionFilter = scanFilterByRunId[scan.runId] ?? 'all';
        const allItems = scan.changedBooks ?? [];
        const filteredItems =
          activeFilter === 'all'
            ? allItems
            : allItems.filter((item) => item.action === activeFilter);
        const categoryButtons: Array<{
          action: ScanBookAction;
          label: string;
          count: number;
          hoverClass: string;
        }> = [];
        if (scan.booksAdded > 0) {
          categoryButtons.push({
            action: 'added',
            label: `+${scan.booksAdded} added`,
            count: scan.booksAdded,
            hoverClass: 'hover:text-emerald-300 hover:decoration-emerald-400/70',
          });
        }
        if (scan.booksUpdated > 0) {
          categoryButtons.push({
            action: 'updated',
            label: `${scan.booksUpdated} updated`,
            count: scan.booksUpdated,
            hoverClass: 'hover:text-amber-300 hover:decoration-amber-400/70',
          });
        }
        if (scan.booksMissing > 0) {
          categoryButtons.push({
            action: 'missing',
            label: `${scan.booksMissing} missing`,
            count: scan.booksMissing,
            hoverClass: 'hover:text-rose-300 hover:decoration-rose-400/70',
          });
        }
        const hasMultipleCategories = categoryButtons.length > 1;
        const isLoadingItems = loadingScanRunId === scan.runId;
        const loadError = scanLoadErrorByRunId[scan.runId];
        const scanStartedMs = Date.parse(scan.startedAt);
        const scanElapsedMs =
          running && Number.isFinite(scanStartedMs) ? Math.max(0, nowMs - scanStartedMs) : 0;
        const scanElapsedSec = Math.floor(scanElapsedMs / 1000);
        const scanRateText =
          running && scan.phase === 'scanning' && scanElapsedMs >= 1000 && scan.processedBooks > 0
            ? formatItemRate((scan.processedBooks * 1000) / scanElapsedMs)
            : null;

        let subtitle: string;
        if (running && isCancelling) {
          subtitle =
            scan.totalBooks > 0
              ? `Stopping at ${scan.processedBooks}/${scan.totalBooks}…`
              : 'Stopping scan…';
        } else if (scan.phase === 'discovering') {
          subtitle = 'Discovering audiobooks…';
        } else if (scan.phase === 'scanning') {
          const countPart =
            scan.totalBooks > 0 ? `${scan.processedBooks}/${scan.totalBooks}` : 'Scanning files…';
          const ratePart = scanRateText ? ` • ${scanRateText}` : '';
          const addedPart = scan.booksAdded > 0 ? ` • +${scan.booksAdded} new` : '';
          const titlePart = scan.currentBookTitle ? ` • ${scan.currentBookTitle}` : '';
          subtitle = `${countPart}${ratePart}${addedPart}${titlePart}`;
        } else if (scan.phase === 'finalizing') {
          subtitle = 'Finalizing library…';
        } else if (scan.phase === 'completed') {
          subtitle = formatScanCompletedSummary(scan);
        } else if (isCancelled) {
          subtitle =
            scan.totalBooks > 0
              ? `Stopped at ${scan.processedBooks}/${scan.totalBooks} books`
              : 'Scan cancelled';
        } else {
          subtitle = scan.error ?? 'Scan did not complete';
        }

        const showExpandableSummary =
          (scan.phase === 'completed' || isCancelled) && canExpand && categoryButtons.length > 0;

        return (
          <div
            key={`scan-${scan.runId}`}
            className="overflow-hidden rounded-2xl border border-stone-700/80 bg-stone-900/95 shadow-2xl shadow-black/70 backdrop-blur-xl"
          >
            <div className="p-3.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  {running ? (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-400" />
                  ) : isCancelled ? (
                    <Ban className="h-4 w-4 shrink-0 text-stone-400" />
                  ) : isError ? (
                    <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
                  ) : (
                    <RefreshCw className="h-4 w-4 shrink-0 text-emerald-400" />
                  )}
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-stone-100">
                      {running
                        ? isCancelling
                          ? `Cancelling ${scopeName}`
                          : `Scanning ${scopeName}`
                        : scan.phase === 'completed'
                          ? `Scanned ${scopeName}`
                          : isCancelled
                            ? `Scan Cancelled • ${scopeName}`
                            : scan.phase === 'aborted'
                              ? `Scan Aborted • ${scopeName}`
                              : `Scan Failed • ${scopeName}`}
                    </div>
                    {showExpandableSummary ? (
                      <div className="flex flex-wrap items-center gap-x-1 text-[11px] text-stone-400">
                        {isCancelled && scan.totalBooks > 0 && (
                          <>
                            <span>
                              Stopped at {scan.processedBooks}/{scan.totalBooks}
                            </span>
                            <span aria-hidden="true">•</span>
                          </>
                        )}
                        {categoryButtons.map((seg, idx) => (
                          <Fragment key={seg.action}>
                            {idx > 0 && <span aria-hidden="true">•</span>}
                            <button
                              type="button"
                              onClick={() => handleToggleScanDetails(scan, seg.action)}
                              className={`cursor-pointer underline decoration-stone-600 decoration-dotted underline-offset-2 transition ${seg.hoverClass}`}
                              title={`Show ${seg.action} books`}
                            >
                              {seg.label}
                            </button>
                          </Fragment>
                        ))}
                      </div>
                    ) : (
                      <div className="truncate text-[11px] text-stone-400" title={subtitle}>
                        {subtitle}
                      </div>
                    )}
                  </div>
                </div>

                {running ? (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <span className="font-mono text-[11px] font-medium tabular-nums text-stone-300">
                      {scan.totalBooks > 0
                        ? `${Math.round(scan.percent)}% · ${formatClock(scanElapsedSec)}`
                        : formatClock(scanElapsedSec)}
                    </span>
                    {isAdmin && onCancelScan && (
                      <button
                        type="button"
                        disabled={isCancelling}
                        onClick={() => onCancelScan(scan.runId)}
                        title={isCancelling ? 'Stopping scan…' : 'Cancel scan'}
                        className="inline-flex items-center gap-1 rounded-lg border border-stone-700/80 bg-stone-800/80 px-2 py-1 text-[11px] font-medium text-stone-300 transition hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Square className="h-2.5 w-2.5 fill-current" />
                        <span>{isCancelling ? 'Stopping…' : 'Cancel'}</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="flex shrink-0 items-center gap-1">
                    {canExpand && (
                      <button
                        type="button"
                        onClick={() => handleToggleScanDetails(scan, 'all')}
                        title={isExpanded ? 'Hide changed books' : 'Show changed books'}
                        aria-label={isExpanded ? 'Hide changed books' : 'Show changed books'}
                        className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-200"
                      >
                        {isExpanded ? (
                          <ChevronDown className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronUp className="h-3.5 w-3.5" />
                        )}
                      </button>
                    )}
                    {onDismissScan && (
                      <button
                        type="button"
                        onClick={() => onDismissScan(scan.runId)}
                        title="Dismiss"
                        className="shrink-0 rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-100"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-stone-800">
                {scan.phase === 'discovering' && !isCancelling ? (
                  <div className="indeterminate-bar h-full rounded-full bg-amber-400" />
                ) : (
                  <div
                    className={`h-full transition-all duration-300 ${
                      isError
                        ? 'bg-rose-500'
                        : isCancelled
                          ? 'bg-stone-500'
                          : scan.phase === 'completed'
                            ? 'bg-emerald-500'
                            : 'bg-amber-400'
                    }`}
                    style={{
                      width: `${
                        isCancelled
                          ? scan.percent > 0
                            ? Math.min(100, Math.max(4, scan.percent))
                            : 0
                          : Math.min(100, Math.max(4, scan.percent))
                      }%`,
                    }}
                  />
                )}
              </div>

              {isError && scan.error && (
                <p className="mt-2 text-[11px] text-rose-300">{scan.error}</p>
              )}
            </div>

            {isExpanded && (
              <div className="border-t border-stone-800 bg-stone-950/75">
                {hasMultipleCategories && (
                  <div className="flex flex-wrap items-center gap-1 border-b border-stone-800/80 px-3 py-2">
                    <button
                      type="button"
                      onClick={() => handleSelectScanFilter(scan, 'all')}
                      className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                        activeFilter === 'all'
                          ? 'bg-stone-800 text-stone-100'
                          : 'text-stone-400 hover:bg-stone-800/60 hover:text-stone-200'
                      }`}
                    >
                      All ({totalChanges})
                    </button>
                    {scan.booksUpdated > 0 && (
                      <button
                        type="button"
                        onClick={() => handleSelectScanFilter(scan, 'updated')}
                        className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                          activeFilter === 'updated'
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'text-stone-400 hover:bg-stone-800/60 hover:text-amber-300'
                        }`}
                      >
                        Updated ({scan.booksUpdated})
                      </button>
                    )}
                    {scan.booksAdded > 0 && (
                      <button
                        type="button"
                        onClick={() => handleSelectScanFilter(scan, 'added')}
                        className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                          activeFilter === 'added'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'text-stone-400 hover:bg-stone-800/60 hover:text-emerald-300'
                        }`}
                      >
                        Added ({scan.booksAdded})
                      </button>
                    )}
                    {scan.booksMissing > 0 && (
                      <button
                        type="button"
                        onClick={() => handleSelectScanFilter(scan, 'missing')}
                        className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                          activeFilter === 'missing'
                            ? 'bg-rose-500/20 text-rose-300'
                            : 'text-stone-400 hover:bg-stone-800/60 hover:text-rose-300'
                        }`}
                      >
                        Missing ({scan.booksMissing})
                      </button>
                    )}
                  </div>
                )}

                <div className="max-h-56 overflow-y-auto px-3.5 py-2.5">
                  {isLoadingItems && filteredItems.length === 0 ? (
                    <div className="flex items-center justify-center gap-2 py-3 text-[11px] text-stone-400">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
                      Loading changed books…
                    </div>
                  ) : loadError && filteredItems.length === 0 ? (
                    <p className="py-1 text-[11px] text-rose-300">{loadError}</p>
                  ) : filteredItems.length === 0 ? (
                    <p className="py-1 text-[11px] text-stone-500">No books in this category.</p>
                  ) : (
                    <ul className="space-y-2 text-[11px]">
                      {filteredItems.map((item, idx) => (
                        <li
                          key={`${item.action}-${item.bookId ?? item.title}-${idx}`}
                          className="flex items-start gap-2"
                        >
                          {item.action === 'updated' ? (
                            <RefreshCw className="mt-0.5 h-3 w-3 shrink-0 text-amber-400" />
                          ) : item.action === 'added' ? (
                            <PlusCircle className="mt-0.5 h-3 w-3 shrink-0 text-emerald-400" />
                          ) : (
                            <AlertCircle className="mt-0.5 h-3 w-3 shrink-0 text-rose-400" />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-baseline gap-1.5">
                              {item.bookId ? (
                                <Link
                                  to={`/books/${item.bookId}`}
                                  title={
                                    item.author ? `${item.title} — ${item.author}` : item.title
                                  }
                                  className="truncate font-medium text-stone-200 transition hover:text-amber-300"
                                >
                                  {item.title}
                                </Link>
                              ) : (
                                <span
                                  title={
                                    item.author ? `${item.title} — ${item.author}` : item.title
                                  }
                                  className="truncate font-medium text-stone-300"
                                >
                                  {item.title}
                                </span>
                              )}
                              {activeFilter === 'all' && hasMultipleCategories && (
                                <span
                                  className={`shrink-0 text-[10px] font-medium ${
                                    item.action === 'updated'
                                      ? 'text-amber-400/90'
                                      : item.action === 'added'
                                        ? 'text-emerald-400/90'
                                        : 'text-rose-400/90'
                                  }`}
                                >
                                  {item.action}
                                </span>
                              )}
                            </div>
                            {item.reasons.length > 0 ? (
                              <div className="text-[10px] leading-snug text-stone-400">
                                {item.reasons.join(' · ')}
                              </div>
                            ) : item.author ? (
                              <div className="truncate text-[10px] text-stone-500">
                                {item.author}
                              </div>
                            ) : null}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}

                  {scan.changedBooksTruncated && (
                    <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-stone-800/80 pt-2 text-[10px] text-stone-400">
                      <span>
                        Showing {allItems.length} of {totalChanges} books
                      </span>
                      {isAdmin && onLoadScanItems && (
                        <button
                          type="button"
                          disabled={isLoadingItems}
                          onClick={() => void loadAllScanItems(scan.runId)}
                          className="inline-flex items-center gap-1 font-medium text-amber-400 transition hover:text-amber-300 disabled:opacity-50"
                        >
                          {isLoadingItems && <Loader2 className="h-3 w-3 animate-spin" />}
                          {isLoadingItems ? 'Loading…' : `Load all (${totalChanges})`}
                        </button>
                      )}
                    </div>
                  )}
                  {loadError && filteredItems.length > 0 && (
                    <p className="mt-1.5 text-[10px] text-rose-300">{loadError}</p>
                  )}
                </div>
              </div>
            )}
          </div>
        );
      })}

      {jobs.map((job) => {
        const jobKey = `job:${job.jobId}`;
        const isExpanded = expandedId === jobKey;
        const isRunning = isBatchJobRunning(job.status);
        const isCancelling =
          job.status === 'cancelling' || Boolean(cancellingBatchJobIds?.has(job.jobId));
        const isCancelled = job.status === 'cancelled';
        const isDone = !isRunning;
        const currentItemHref = getBatchJobItemHref(job.kind, job.currentBookId);
        const primaryTarget = getBatchJobPrimaryTarget(job);
        const activeBatchBookEmbed =
          job.kind === 'embed' && isRunning && job.currentBookId
            ? embedsByBookId?.[job.currentBookId]
            : undefined;
        const matchedBookEmbed =
          activeBatchBookEmbed &&
          activeBatchBookEmbed.status === 'running' &&
          activeBatchBookEmbed.batchJobId === job.jobId
            ? activeBatchBookEmbed
            : null;
        const effectivePercent = matchedBookEmbed
          ? Math.min(
              99,
              Math.round(
                ((job.completedBooks + matchedBookEmbed.percent / 100) /
                  Math.max(1, job.totalBooks)) *
                  100
              )
            )
          : job.percent;

        const jobStartedMs = Date.parse(job.startedAt);
        const jobElapsedMs =
          isRunning && Number.isFinite(jobStartedMs) ? Math.max(0, nowMs - jobStartedMs) : 0;
        const jobElapsedSec = Math.floor(jobElapsedMs / 1000);
        const matchedEmbedStartedMs = matchedBookEmbed
          ? Date.parse(matchedBookEmbed.startedAt)
          : NaN;
        const matchedEmbedElapsedSec =
          matchedBookEmbed && Number.isFinite(matchedEmbedStartedMs)
            ? Math.max(0, Math.floor((nowMs - matchedEmbedStartedMs) / 1000))
            : jobElapsedSec;
        const matchedEmbedWaitingForFirstByte = matchedBookEmbed
          ? isEmbedWaitingForFirstByte(matchedBookEmbed)
          : false;
        const matchedEmbedWaitingForStorage =
          matchedEmbedWaitingForFirstByte &&
          matchedEmbedElapsedSec >= EMBED_STORAGE_WAIT_THRESHOLD_SEC;
        const isWaitingForInitialProgress =
          isRunning &&
          !isCancelling &&
          (job.kind === 'inbox_scan'
            ? job.totalBooks === 0 && effectivePercent < 10
            : job.kind === 'backup'
              ? effectivePercent === 0
              : effectivePercent === 0 &&
                job.completedBooks === 0 &&
                (matchedBookEmbed
                  ? matchedEmbedWaitingForFirstByte
                  : (job.transferredBytes ?? 0) === 0));
        const showItemRate =
          isRunning &&
          !isCancelling &&
          !matchedBookEmbed &&
          job.totalBooks > 1 &&
          job.completedBooks > 0 &&
          jobElapsedMs >= 1000 &&
          (job.kind === 'rescan' ||
            job.kind === 'import_file_metadata' ||
            job.kind === 'check_file_metadata' ||
            job.kind === 'quick_match' ||
            job.kind === 'match_authors');
        const jobRateText = showItemRate
          ? formatItemRate(
              (job.completedBooks * 1000) / jobElapsedMs,
              job.kind === 'match_authors' ? 'author' : 'book',
              job.kind === 'match_authors' ? 'authors' : 'books'
            )
          : null;

        const jobLabel = JOB_LABELS[job.kind];
        const titleText =
          isRunning && isCancelling
            ? `Cancelling ${jobLabel}`
            : isCancelled
              ? `${jobLabel} Cancelled`
              : jobLabel;

        let subtitleText: string;
        if (isRunning && isCancelling) {
          subtitleText =
            job.kind === 'backup'
              ? 'Stopping backup…'
              : job.totalBooks > 0
                ? `Stopping at ${job.completedBooks}/${job.totalBooks}…`
                : `Stopping ${jobLabel.toLowerCase()}…`;
        } else if (isRunning) {
          if (job.kind === 'backup') {
            subtitleText = job.stage ?? 'Starting backup…';
          } else if (job.kind === 'inbox_scan') {
            subtitleText =
              job.totalBooks > 0
                ? job.currentBookTitle
                  ? `${job.completedBooks}/${job.totalBooks} • ${job.currentBookTitle}`
                  : `${job.completedBooks}/${job.totalBooks} ${
                      job.totalBooks === 1 ? 'audiobook' : 'audiobooks'
                    }`
                : (job.stage ?? 'Discovering inbox files…');
          } else {
            subtitleText = job.currentBookTitle
              ? `${job.completedBooks}/${job.totalBooks} • ${job.currentBookTitle}`
              : `Starting (${job.totalBooks} ${
                  job.kind === 'match_authors'
                    ? job.totalBooks === 1
                      ? 'author'
                      : 'authors'
                    : job.totalBooks === 1
                      ? 'book'
                      : 'books'
                })…`;
          }
        } else if (isCancelled) {
          if (job.kind === 'backup') {
            subtitleText = 'Backup cancelled';
          } else {
            const parts = [`Stopped at ${job.completedBooks}/${job.totalBooks}`];
            if (job.succeededCount > 0) parts.push(`${job.succeededCount} succeeded`);
            if (job.skippedCount > 0) parts.push(`${job.skippedCount} skipped`);
            if (job.failedCount > 0) parts.push(`${job.failedCount} failed`);
            subtitleText = parts.join(' • ');
          }
        } else if (job.kind === 'backup') {
          subtitleText =
            job.status === 'failed'
              ? 'Backup failed'
              : (job.results[0]?.message ?? job.results[0]?.title ?? 'Backup complete');
        } else if (job.kind === 'inbox_scan') {
          subtitleText =
            job.status === 'failed'
              ? 'Scan failed'
              : job.succeededCount === 0
                ? 'No audiobooks found'
                : `${job.succeededCount} ${
                    job.succeededCount === 1 ? 'audiobook' : 'audiobooks'
                  } found`;
        } else {
          subtitleText =
            `${job.succeededCount} succeeded` +
            (job.skippedCount > 0 ? ` • ${job.skippedCount} skipped` : '') +
            (job.failedCount > 0 ? ` • ${job.failedCount} failed` : '');
        }

        return (
          <div
            key={job.jobId}
            className={`overflow-hidden rounded-2xl border border-stone-700/80 bg-stone-900/95 shadow-2xl shadow-black/70 backdrop-blur-xl ${
              primaryTarget ? 'transition hover:border-amber-500/40' : ''
            }`}
          >
            <div
              className={`p-3.5 ${primaryTarget ? 'cursor-pointer' : ''}`}
              onClick={
                primaryTarget
                  ? (e) => {
                      if ((e.target as HTMLElement).closest('button, a')) return;
                      navigate(primaryTarget.href);
                    }
                  : undefined
              }
            >
              <div className="flex items-start justify-between gap-2">
                {primaryTarget ? (
                  <Link
                    to={primaryTarget.href}
                    title={`Open ${primaryTarget.title}`}
                    className="group flex min-w-0 flex-1 items-center gap-2"
                  >
                    <JobIcon kind={job.kind} status={job.status} />
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-stone-100">
                        {titleText}
                      </div>
                      <div className="flex items-center gap-1 text-[11px] font-medium text-stone-300 transition group-hover:text-amber-300">
                        <span className="truncate">{primaryTarget.title}</span>
                        <ChevronRight className="h-3 w-3 shrink-0 text-stone-500 transition group-hover:translate-x-0.5 group-hover:text-amber-300" />
                      </div>
                    </div>
                  </Link>
                ) : (
                  <div className="flex min-w-0 items-center gap-2">
                    <JobIcon kind={job.kind} status={job.status} />
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-stone-100">
                        {titleText}
                      </div>
                      {isRunning && !isCancelling && job.currentBookTitle && currentItemHref ? (
                        <div
                          className="flex min-w-0 items-center gap-1 text-[11px] text-stone-400"
                          title={subtitleText}
                        >
                          <span className="shrink-0">
                            {job.completedBooks}/{job.totalBooks} •
                          </span>
                          <Link
                            to={currentItemHref}
                            className="truncate transition hover:text-amber-300 hover:underline"
                          >
                            {job.currentBookTitle}
                          </Link>
                        </div>
                      ) : (
                        <div className="truncate text-[11px] text-stone-400" title={subtitleText}>
                          {subtitleText}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                <div className="flex shrink-0 items-center gap-1.5">
                  {isRunning && (
                    <span className="font-mono text-[11px] font-medium tabular-nums text-stone-300">
                      {matchedBookEmbed ||
                      job.totalBooks > 1 ||
                      (job.totalBytes ?? 0) > 0 ||
                      job.stage ||
                      effectivePercent > 0
                        ? `${effectivePercent}% · ${formatClock(jobElapsedSec)}`
                        : formatClock(jobElapsedSec)}
                    </span>
                  )}
                  {job.results.length > 0 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setExpandedId(isExpanded ? null : jobKey);
                      }}
                      title={isExpanded ? 'Hide details' : 'Show details'}
                      className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-200"
                    >
                      {isExpanded ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronUp className="h-3.5 w-3.5" />
                      )}
                    </button>
                  )}
                  {isRunning && (isAdmin || Boolean(job.ownerUserId)) && onCancelJob && (
                    <button
                      type="button"
                      disabled={isCancelling}
                      onClick={(e) => {
                        e.stopPropagation();
                        onCancelJob(job.jobId);
                      }}
                      title={isCancelling ? `Stopping ${jobLabel}…` : `Cancel ${jobLabel}`}
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-700/80 bg-stone-800/80 px-2 py-1 text-[11px] font-medium text-stone-300 transition hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Square className="h-2.5 w-2.5 fill-current" />
                      <span>{isCancelling ? 'Stopping…' : 'Cancel'}</span>
                    </button>
                  )}
                  {isDone && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDismiss(job.jobId);
                      }}
                      title="Dismiss"
                      className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-100"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {matchedBookEmbed &&
                (() => {
                  const byteProgress = formatByteProgress(
                    matchedBookEmbed.transferredBytes,
                    matchedBookEmbed.totalBytes
                  );
                  const speed = formatTransferRate(matchedBookEmbed.transferBytesPerSec);
                  const metrics = [byteProgress, speed].filter(Boolean).join(' · ');
                  const stageLabel = getEmbedStageLabel(matchedBookEmbed.stage, {
                    waitingForStorage: matchedEmbedWaitingForStorage,
                  });
                  return (
                    <div
                      className="mt-1 truncate text-[11px] tabular-nums text-stone-400"
                      title={formatEmbedRunningSubtitle(matchedBookEmbed, matchedEmbedElapsedSec)}
                    >
                      {matchedEmbedWaitingForStorage
                        ? stageLabel
                        : `${stageLabel} (${matchedBookEmbed.percent}%)`}
                      {metrics ? ` · ${metrics}` : ''}
                    </div>
                  );
                })()}

              {isRunning &&
                !isCancelling &&
                !matchedBookEmbed &&
                (() => {
                  const byteProgress = formatByteProgress(job.transferredBytes, job.totalBytes);
                  const speed = formatTransferRate(job.transferBytesPerSec);
                  const stagePart =
                    job.kind === 'backup' ||
                    (job.kind === 'inbox_scan' &&
                      job.totalBooks === 0 &&
                      !job.currentFile &&
                      !byteProgress)
                      ? null
                      : (job.stage ?? null);
                  const metrics =
                    job.kind === 'backup'
                      ? [byteProgress, speed, job.currentFile].filter(Boolean)
                      : [stagePart, job.currentFile, byteProgress, speed ?? jobRateText].filter(
                          Boolean
                        );
                  if (metrics.length === 0) return null;
                  const telemetryText = metrics.join(' · ');
                  return (
                    <div
                      className="mt-1 truncate text-[11px] tabular-nums text-stone-400"
                      title={telemetryText}
                    >
                      {telemetryText}
                    </div>
                  );
                })()}

              {/* Progress bar */}
              <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-stone-800">
                {isWaitingForInitialProgress ? (
                  <div className="indeterminate-bar h-full rounded-full bg-amber-400" />
                ) : (
                  <div
                    className={`h-full transition-all duration-300 ${
                      job.status === 'failed'
                        ? 'bg-rose-500'
                        : isCancelled
                          ? 'bg-stone-500'
                          : job.status === 'completed'
                            ? job.failedCount > 0
                              ? 'bg-amber-400'
                              : 'bg-emerald-500'
                            : 'bg-amber-400'
                    }`}
                    style={{
                      width: `${
                        isCancelled
                          ? effectivePercent > 0
                            ? Math.min(100, Math.max(4, effectivePercent))
                            : 0
                          : Math.min(100, Math.max(4, effectivePercent))
                      }%`,
                    }}
                  />
                )}
              </div>

              {job.error && <p className="mt-2 text-[11px] text-rose-300">{job.error}</p>}
            </div>

            {isExpanded &&
              job.results.length > 0 &&
              (() => {
                const succeededResultsCount = job.results.filter(
                  (item) => item.status === 'succeeded'
                ).length;
                const skippedResultsCount = job.results.filter(
                  (item) => item.status === 'skipped'
                ).length;
                const failedResultsCount = job.results.filter(
                  (item) => item.status === 'failed'
                ).length;
                const resultCategories = [
                  succeededResultsCount > 0,
                  skippedResultsCount > 0,
                  failedResultsCount > 0,
                ].filter(Boolean).length;
                const hasMultipleResultCategories = resultCategories > 1;
                const selectedFilter = jobFilterById[job.jobId] ?? 'all';
                const activeJobFilter: BatchJobResultFilter =
                  !hasMultipleResultCategories ||
                  (selectedFilter === 'succeeded' && succeededResultsCount === 0) ||
                  (selectedFilter === 'skipped' && skippedResultsCount === 0) ||
                  (selectedFilter === 'failed' && failedResultsCount === 0)
                    ? 'all'
                    : selectedFilter;
                const filteredResults =
                  activeJobFilter === 'all'
                    ? job.results
                    : job.results.filter((item) => item.status === activeJobFilter);

                return (
                  <div className="border-t border-stone-800 bg-stone-950/70">
                    {hasMultipleResultCategories && (
                      <div className="flex flex-wrap items-center gap-1 border-b border-stone-800/80 px-3 py-2">
                        <button
                          type="button"
                          onClick={() =>
                            setJobFilterById((prev) => ({ ...prev, [job.jobId]: 'all' }))
                          }
                          className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                            activeJobFilter === 'all'
                              ? 'bg-stone-800 text-stone-100'
                              : 'text-stone-400 hover:bg-stone-800/60 hover:text-stone-200'
                          }`}
                        >
                          All ({job.results.length})
                        </button>
                        {succeededResultsCount > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setJobFilterById((prev) => ({ ...prev, [job.jobId]: 'succeeded' }))
                            }
                            className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                              activeJobFilter === 'succeeded'
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'text-stone-400 hover:bg-stone-800/60 hover:text-emerald-300'
                            }`}
                          >
                            Succeeded ({succeededResultsCount})
                          </button>
                        )}
                        {skippedResultsCount > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setJobFilterById((prev) => ({ ...prev, [job.jobId]: 'skipped' }))
                            }
                            className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                              activeJobFilter === 'skipped'
                                ? 'bg-stone-700/70 text-stone-200'
                                : 'text-stone-400 hover:bg-stone-800/60 hover:text-stone-200'
                            }`}
                          >
                            Skipped ({skippedResultsCount})
                          </button>
                        )}
                        {failedResultsCount > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setJobFilterById((prev) => ({ ...prev, [job.jobId]: 'failed' }))
                            }
                            className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                              activeJobFilter === 'failed'
                                ? 'bg-rose-500/20 text-rose-300'
                                : 'text-stone-400 hover:bg-stone-800/60 hover:text-rose-300'
                            }`}
                          >
                            Failed ({failedResultsCount})
                          </button>
                        )}
                      </div>
                    )}
                    <div className="max-h-48 overflow-y-auto px-3.5 py-2.5">
                      <ul className="space-y-1.5 text-[11px]">
                        {filteredResults.map((item) => {
                          const itemHref = getBatchJobResultHref(job.kind, item);
                          return (
                            <li key={item.bookId} className="flex items-start gap-1.5">
                              {item.status === 'succeeded' ? (
                                <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-emerald-400" />
                              ) : item.status === 'failed' ? (
                                <AlertCircle className="mt-0.5 h-3 w-3 shrink-0 text-rose-400" />
                              ) : (
                                <span className="mt-1 inline-block h-2 w-2 shrink-0 rounded-full bg-stone-500" />
                              )}
                              <div className="min-w-0">
                                {itemHref ? (
                                  <Link
                                    to={itemHref}
                                    className="font-medium text-stone-200 transition hover:text-amber-300 hover:underline"
                                  >
                                    {item.title}
                                  </Link>
                                ) : (
                                  <span className="font-medium text-stone-200">{item.title}</span>
                                )}
                                {item.message && (
                                  <span className="ml-1 text-stone-400">— {item.message}</span>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  </div>
                );
              })()}
          </div>
        );
      })}
    </div>
  );
}

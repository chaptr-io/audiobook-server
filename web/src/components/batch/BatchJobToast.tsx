import { ArrowDownRight, Minus, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { DownloadToastSummary } from '../../lib/download-toast';
import {
  getDismissibleToastSummary,
  getToastTraySummary,
  isBatchJobRunning,
  isEmbedRunning,
  isScanRunning,
} from '../../lib/toast-stack';
import type { InboxUploadToastSummary } from '../../lib/upload-toast';
import type { BatchJob, EmbedJob, ScanChangedBook, ScanProgress } from '../../types/api';
import type { ScanActionFilter } from './ScanChangedBooksList';
import { DownloadQueueToastCard } from './toasts/DownloadQueueToastCard';
import { EmbedToastCard } from './toasts/EmbedToastCard';
import { ScanToastCard } from './toasts/ScanToastCard';
import { ServerBatchJobToastCard } from './toasts/ServerBatchJobToastCard';
import { UploadQueueToastCard } from './toasts/UploadQueueToastCard';

export interface BatchJobToastProps {
  jobs: BatchJob[];
  scans?: ScanProgress[];
  embeds?: EmbedJob[];
  embedsByBookId?: Record<string, EmbedJob>;
  hasPlayerBar: boolean;
  isAdmin?: boolean;
  mode?: 'floating' | 'tray';
  isDocked?: boolean;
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
  onMinimize?: () => void;
  onUndock?: () => void;
  onCloseTray?: () => void;
  onLoadScanItems?: (runId: string) => Promise<ScanChangedBook[]>;
}

export function BatchJobToast({
  jobs,
  scans = [],
  embeds = [],
  embedsByBookId,
  hasPlayerBar,
  isAdmin = false,
  mode = 'floating',
  isDocked = false,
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
  onMinimize,
  onUndock,
  onCloseTray,
  onLoadScanItems,
}: BatchJobToastProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [scanFilterByRunId, setScanFilterByRunId] = useState<Record<string, ScanActionFilter>>({});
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
    const totalChanges = scan.booksAdded + scan.booksUpdated + scan.booksMissing;
    if (
      !isScanRunning(scan.phase) &&
      totalChanges > 0 &&
      !scan.changedBooks &&
      isAdmin &&
      onLoadScanItems
    ) {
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
        dismissibleSummary.dismissibleEmbedJobIds.some(
          (jobId) => expandedId === `embed:${jobId}`
        ) ||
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

  const traySummary = getToastTraySummary({
    jobs,
    scans,
    embeds,
    downloadSummary,
    uploadSummary,
  });

  const cards = (
    <>
      {uploadSummary && (
        <UploadQueueToastCard
          key="inbox-uploads"
          uploadSummary={uploadSummary}
          isExpanded={expandedId === 'uploads'}
          onToggleExpand={() => setExpandedId(expandedId === 'uploads' ? null : 'uploads')}
          onCancelUpload={onCancelUpload}
          onDismissUpload={onDismissUpload}
        />
      )}

      {downloadSummary && (
        <DownloadQueueToastCard
          key="offline-downloads"
          downloadSummary={downloadSummary}
          isExpanded={expandedId === 'downloads'}
          onToggleExpand={() => setExpandedId(expandedId === 'downloads' ? null : 'downloads')}
          onCollapse={() => setExpandedId(null)}
          onCancelAllDownloads={onCancelAllDownloads}
          onCancelDownload={onCancelDownload}
          onRetryDownload={onRetryDownload}
          onDismissDownloads={onDismissDownloads}
        />
      )}

      {embeds.map((embed) => {
        const embedKey = `embed:${embed.jobId}`;
        return (
          <EmbedToastCard
            key={`embed-${embed.jobId}`}
            embed={embed}
            nowMs={nowMs}
            isAdmin={isAdmin}
            isExpanded={expandedId === embedKey}
            isCancelling={
              isEmbedRunning(embed.status) && Boolean(cancellingEmbedBookIds?.has(embed.bookId))
            }
            onToggleExpand={() => setExpandedId(expandedId === embedKey ? null : embedKey)}
            onCancelEmbed={onCancelEmbed}
            onDismissEmbed={onDismissEmbed}
          />
        );
      })}

      {scans.map((scan) => (
        <ScanToastCard
          key={`scan-${scan.runId}`}
          scan={scan}
          nowMs={nowMs}
          isAdmin={isAdmin}
          isExpanded={expandedId === `scan:${scan.runId}`}
          isCancelling={
            scan.phase === 'cancelling' || Boolean(cancellingScanRunIds?.has(scan.runId))
          }
          activeFilter={scanFilterByRunId[scan.runId] ?? 'all'}
          isLoadingItems={loadingScanRunId === scan.runId}
          loadError={scanLoadErrorByRunId[scan.runId]}
          hasLoadScanItems={Boolean(onLoadScanItems)}
          onToggleDetails={handleToggleScanDetails}
          onSelectFilter={handleSelectScanFilter}
          onLoadAllItems={(runId) => void loadAllScanItems(runId)}
          onCancelScan={onCancelScan}
          onDismissScan={onDismissScan}
        />
      ))}

      {jobs.map((job) => {
        const jobKey = `job:${job.jobId}`;
        return (
          <ServerBatchJobToastCard
            key={job.jobId}
            job={job}
            nowMs={nowMs}
            isAdmin={isAdmin}
            isExpanded={expandedId === jobKey}
            isCancelling={
              job.status === 'cancelling' || Boolean(cancellingBatchJobIds?.has(job.jobId))
            }
            embedsByBookId={embedsByBookId}
            onToggleExpand={() => setExpandedId(expandedId === jobKey ? null : jobKey)}
            onCancelJob={onCancelJob}
            onDismiss={onDismiss}
          />
        );
      })}
    </>
  );

  if (mode === 'tray') {
    const statusParts: string[] = [];
    if (traySummary.runningCount > 0) {
      statusParts.push(`${traySummary.runningCount} running`);
    }
    if (traySummary.finishedCount > 0) {
      statusParts.push(`${traySummary.finishedCount} finished`);
    }

    return (
      <div className="flex flex-col">
        <div className="flex items-center justify-between gap-2 border-b border-stone-800/80 px-3.5 py-2.5">
          <div className="min-w-0">
            <h2 className="text-xs font-semibold text-stone-100">Tasks</h2>
            {statusParts.length > 0 && (
              <p className="text-[11px] text-stone-400">{statusParts.join(' · ')}</p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {dismissibleSummary.dismissibleCount >= 1 && (
              <button
                type="button"
                onClick={handleClearAll}
                title={
                  dismissibleSummary.hasRunning
                    ? 'Dismiss all finished notifications'
                    : 'Dismiss all notifications'
                }
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-stone-800 bg-stone-900/90 px-2 text-[11px] font-medium text-stone-300 transition hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100"
              >
                <X className="h-3 w-3" />
                <span>
                  {dismissibleSummary.hasRunning
                    ? `Clear (${dismissibleSummary.dismissibleCount})`
                    : 'Clear all'}
                </span>
              </button>
            )}
            {isDocked && onUndock && (
              <button
                type="button"
                onClick={onUndock}
                title="Show as floating toasts"
                aria-label="Show as floating toasts"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-stone-800 bg-stone-900/90 text-stone-300 transition hover:border-amber-500/40 hover:bg-stone-800 hover:text-amber-300"
              >
                <ArrowDownRight className="h-3.5 w-3.5" />
              </button>
            )}
            {onCloseTray && (
              <button
                type="button"
                onClick={onCloseTray}
                title="Close tasks panel"
                aria-label="Close tasks panel"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-stone-800 bg-stone-900/90 text-stone-400 transition hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
        <div className="max-h-[min(70vh,28rem)] overflow-y-auto">
          <div className="flex flex-col gap-2 px-2.5 pt-2.5 pb-5">{cards}</div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed right-4 z-[42] flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2 sm:w-96"
      style={{
        bottom: hasPlayerBar
          ? 'calc(var(--app-bottom-nav-height, 0px) + var(--app-player-height, 112px) + 1rem)'
          : 'calc(max(var(--app-bottom-nav-height, 0px), var(--safe-inset-bottom)) + 1rem)',
      }}
    >
      {(dismissibleSummary.dismissibleCount >= 1 || Boolean(onMinimize)) && (
        <div className="flex items-center justify-end gap-1.5">
          {dismissibleSummary.dismissibleCount >= 1 && (
            <button
              type="button"
              onClick={handleClearAll}
              title={
                dismissibleSummary.hasRunning
                  ? 'Dismiss all finished notifications'
                  : 'Dismiss all notifications'
              }
              className="inline-flex items-center gap-1.5 rounded-full border border-stone-700/80 bg-stone-900/95 px-3 py-1 text-[11px] font-medium text-stone-300 theme-popover-shadow backdrop-blur-xl transition hover:border-stone-600 hover:bg-stone-800 hover:text-stone-100"
            >
              <X className="h-3 w-3" />
              <span>
                {dismissibleSummary.hasRunning
                  ? `Clear finished (${dismissibleSummary.dismissibleCount})`
                  : `Clear all (${dismissibleSummary.dismissibleCount})`}
              </span>
            </button>
          )}
          {onMinimize && (
            <button
              type="button"
              onClick={onMinimize}
              title="Minimize to header"
              aria-label="Minimize notifications to header"
              className="inline-flex items-center gap-1 rounded-full border border-stone-700/80 bg-stone-900/95 px-3 py-1 text-[11px] font-medium text-stone-300 theme-popover-shadow backdrop-blur-xl transition hover:border-amber-500/40 hover:bg-stone-800 hover:text-amber-300"
            >
              <Minus className="h-3 w-3" />
              <span>Minimize</span>
            </button>
          )}
        </div>
      )}

      {cards}
    </div>
  );
}

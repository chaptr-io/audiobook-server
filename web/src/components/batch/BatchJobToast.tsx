import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { DownloadToastSummary } from '../../lib/download-toast';
import {
  getDismissibleToastSummary,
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

      {embeds.map((embed) => (
        <EmbedToastCard
          key={`embed-${embed.jobId}`}
          embed={embed}
          nowMs={nowMs}
          isAdmin={isAdmin}
          isCancelling={
            isEmbedRunning(embed.status) && Boolean(cancellingEmbedBookIds?.has(embed.bookId))
          }
          onCancelEmbed={onCancelEmbed}
          onDismissEmbed={onDismissEmbed}
        />
      ))}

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
    </div>
  );
}

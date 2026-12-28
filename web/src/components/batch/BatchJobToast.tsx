import { X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { matchPath, useLocation } from 'react-router-dom';
import { useDownloadProgressMap } from '../../context/DownloadsContext';
import { applyDownloadProgressMap, type DownloadToastSummary } from '../../lib/download-toast';
import {
  getDismissibleToastSummary,
  getSortedToastItems,
  getToastTraySummary,
  isBatchJobRunning,
  isEmbedRunning,
  isRecycleBatchConsumedByJobs,
  isScanRunning,
  type UndoRecycleBatchStatus,
} from '../../lib/toast-stack';
import type { InboxUploadToastSummary } from '../../lib/upload-toast';
import type { BatchJob, EmbedJob, ScanChangedBook, ScanProgress } from '../../types/api';
import type { ScanActionFilter } from './ScanChangedBooksList';
import { ScrollableMenuArea } from '../ui/ScrollableMenuArea';
import { DownloadQueueToastCard } from './toasts/DownloadQueueToastCard';
import { EmbedToastCard } from './toasts/EmbedToastCard';
import { ScanToastCard } from './toasts/ScanToastCard';
import { ServerBatchJobToastCard } from './toasts/ServerBatchJobToastCard';
import { UploadQueueToastCard } from './toasts/UploadQueueToastCard';

const EXPANDED_TOAST_STORAGE_KEY = 'audiobook-toast-expanded-id';

function readStoredExpandedId(): string | null {
  try {
    return window.localStorage.getItem(EXPANDED_TOAST_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredExpandedId(id: string | null): void {
  try {
    if (id) {
      window.localStorage.setItem(EXPANDED_TOAST_STORAGE_KEY, id);
    } else {
      window.localStorage.removeItem(EXPANDED_TOAST_STORAGE_KEY);
    }
  } catch {
    // Ignore storage failures (e.g. private browsing / quota).
  }
}

export interface BatchJobToastProps {
  jobs: BatchJob[];
  scans?: ScanProgress[];
  embeds?: EmbedJob[];
  embedsByBookId?: Record<string, EmbedJob>;
  isAdmin?: boolean;
  cancellingScanRunIds?: Set<string>;
  cancellingBatchJobIds?: Set<string>;
  cancellingEmbedBookIds?: Set<string>;
  pausingBatchJobIds?: Set<string>;
  resumingBatchJobIds?: Set<string>;
  retryingBatchJobIds?: Set<string>;
  retryingScanRunIds?: Set<string>;
  retryingEmbedJobIds?: Set<string>;
  onDismiss: (jobId: string) => void;
  onCancelJob?: (jobId: string) => void;
  onPauseJob?: (jobId: string) => void;
  onResumeJob?: (jobId: string) => void;
  onRetryJob?: (jobId: string) => void;
  undoBatchStatusById?: Readonly<Record<string, UndoRecycleBatchStatus>>;
  onUndoRecycleBatch?: (batchId: string) => void;
  onDismissScan?: (runId: string) => void;
  onCancelScan?: (runId: string) => void;
  onRetryScan?: (scan: ScanProgress) => void;
  onDismissEmbed?: (jobId: string) => void;
  onCancelEmbed?: (bookId: string) => void;
  onRetryEmbed?: (embed: EmbedJob) => void;
  downloadSummary?: DownloadToastSummary | null;
  onCancelAllDownloads?: () => void;
  onCancelDownload?: (bookId: string) => void;
  onRetryDownload?: (bookId: string) => void;
  onDismissDownloads?: () => void;
  uploadSummary?: InboxUploadToastSummary | null;
  onCancelUpload?: () => void;
  onDismissUpload?: () => void;
  onDismissAll?: () => void;
  onCloseTray?: () => void;
  onLoadScanItems?: (runId: string) => Promise<ScanChangedBook[]>;
  focusTaskRequest?: { key: string; seq: number } | null;
}

function ToastTrayStatusSubtitle({
  jobs,
  scans,
  embeds,
  downloadSummary,
  uploadSummary,
}: {
  jobs: BatchJob[];
  scans: ScanProgress[];
  embeds: EmbedJob[];
  downloadSummary: DownloadToastSummary | null;
  uploadSummary: InboxUploadToastSummary | null;
}) {
  const downloadProgressMap = useDownloadProgressMap();
  const liveDownloadSummary = useMemo(
    () => applyDownloadProgressMap(downloadSummary, downloadProgressMap),
    [downloadSummary, downloadProgressMap]
  );
  const traySummary = useMemo(
    () =>
      getToastTraySummary({
        jobs,
        scans,
        embeds,
        downloadSummary: liveDownloadSummary,
        uploadSummary,
      }),
    [jobs, scans, embeds, liveDownloadSummary, uploadSummary]
  );

  const statusParts: string[] = [];
  if (traySummary.runningCount > 0) {
    statusParts.push(`${traySummary.runningCount} running`);
  }
  if (traySummary.queuedCount > 0) {
    statusParts.push(`${traySummary.queuedCount} queued`);
  }
  if (traySummary.pausedCount > 0) {
    statusParts.push(`${traySummary.pausedCount} paused`);
  }
  if (traySummary.finishedCount > 0) {
    statusParts.push(`${traySummary.finishedCount} finished`);
  }
  if (statusParts.length === 0) return null;
  return <p className="truncate text-[11px] text-stone-400">· {statusParts.join(' · ')}</p>;
}

export function BatchJobToast({
  jobs,
  scans = [],
  embeds = [],
  embedsByBookId,
  isAdmin = false,
  cancellingScanRunIds,
  cancellingBatchJobIds,
  cancellingEmbedBookIds,
  pausingBatchJobIds,
  resumingBatchJobIds,
  retryingBatchJobIds,
  retryingScanRunIds,
  retryingEmbedJobIds,
  onDismiss,
  onCancelJob,
  onPauseJob,
  onResumeJob,
  onRetryJob,
  undoBatchStatusById,
  onUndoRecycleBatch,
  onDismissScan,
  onCancelScan,
  onRetryScan,
  onDismissEmbed,
  onCancelEmbed,
  onRetryEmbed,
  downloadSummary = null,
  onCancelAllDownloads,
  onCancelDownload,
  onRetryDownload,
  onDismissDownloads,
  uploadSummary = null,
  onCancelUpload,
  onDismissUpload,
  onDismissAll,
  onCloseTray,
  onLoadScanItems,
  focusTaskRequest = null,
}: BatchJobToastProps) {
  const location = useLocation();
  const activeLibraryId =
    matchPath('/library/:libraryId/*', location.pathname)?.params.libraryId ?? null;
  const [expandedId, setExpandedIdState] = useState<string | null>(
    () => focusTaskRequest?.key ?? readStoredExpandedId()
  );
  const setExpandedId = useCallback(
    (next: string | null | ((prev: string | null) => string | null)) => {
      setExpandedIdState((prev) => {
        const resolved = typeof next === 'function' ? next(prev) : next;
        writeStoredExpandedId(resolved);
        return resolved;
      });
    },
    []
  );
  const lastFocusSeqRef = useRef<number>(focusTaskRequest?.seq ?? 0);
  useEffect(() => {
    if (!focusTaskRequest) return;
    if (focusTaskRequest.seq === lastFocusSeqRef.current) {
      writeStoredExpandedId(focusTaskRequest.key);
      return;
    }
    lastFocusSeqRef.current = focusTaskRequest.seq;
    setExpandedId(focusTaskRequest.key);
  }, [focusTaskRequest, setExpandedId]);
  const handleToggleUploadsExpand = useCallback(() => {
    setExpandedId((prev) => (prev === 'uploads' ? null : 'uploads'));
  }, [setExpandedId]);
  const handleToggleDownloadsExpand = useCallback(() => {
    setExpandedId((prev) => (prev === 'downloads' ? null : 'downloads'));
  }, [setExpandedId]);
  const handleCollapseExpanded = useCallback(() => {
    setExpandedId(null);
  }, [setExpandedId]);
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
      if (document.visibilityState === 'visible') {
        setNowMs(Date.now());
      }
    }, 1000);
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        setNowMs(Date.now());
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [hasAnyRunning]);

  const toggleExpandCallbacksRef = useRef<Map<string, () => void>>(new Map());
  useEffect(() => {
    const activeKeys = new Set<string>(['__downloads__', '__uploads__']);
    for (const e of embeds) activeKeys.add(`embed:${e.jobId}`);
    for (const s of scans) activeKeys.add(`scan:${s.runId}`);
    for (const j of jobs) activeKeys.add(`job:${j.jobId}`);
    for (const key of toggleExpandCallbacksRef.current.keys()) {
      if (!activeKeys.has(key)) {
        toggleExpandCallbacksRef.current.delete(key);
      }
    }
  }, [embeds, scans, jobs]);

  const getToggleExpand = useCallback((key: string) => {
    let cb = toggleExpandCallbacksRef.current.get(key);
    if (!cb) {
      cb = () => setExpandedId((prev) => (prev === key ? null : key));
      toggleExpandCallbacksRef.current.set(key, cb);
    }
    return cb;
  }, []);

  const loadAllScanItems = useCallback(
    async (runId: string) => {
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
    },
    [isAdmin, loadingScanRunId, onLoadScanItems]
  );

  const handleLoadAllScanItems = useCallback(
    (runId: string) => {
      void loadAllScanItems(runId);
    },
    [loadAllScanItems]
  );

  const handleSelectScanFilter = useCallback(
    (scan: ScanProgress, targetFilter: ScanActionFilter) => {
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
    },
    [isAdmin, loadAllScanItems, onLoadScanItems]
  );

  const scansRef = useRef(scans);
  scansRef.current = scans;
  const loadAllScanItemsRef = useRef(loadAllScanItems);
  loadAllScanItemsRef.current = loadAllScanItems;

  useEffect(() => {
    if (!expandedId || !expandedId.startsWith('scan:')) return;
    const runId = expandedId.slice('scan:'.length);
    const scan = scansRef.current.find((s) => s.runId === runId);
    if (!scan) return;
    const totalChanges = scan.booksAdded + scan.booksUpdated + scan.booksMissing;
    if (
      !isScanRunning(scan.phase) &&
      totalChanges > 0 &&
      !scan.changedBooks &&
      isAdmin &&
      onLoadScanItems
    ) {
      void loadAllScanItemsRef.current(scan.runId);
    }
  }, [expandedId, isAdmin, onLoadScanItems]);

  const scanFilterByRunIdRef = useRef(scanFilterByRunId);
  scanFilterByRunIdRef.current = scanFilterByRunId;
  const expandedIdRef = useRef(expandedId);
  expandedIdRef.current = expandedId;

  const handleToggleScanDetails = useCallback(
    (scan: ScanProgress, targetFilter: ScanActionFilter = 'all') => {
      const key = `scan:${scan.runId}`;
      const currentFilter = scanFilterByRunIdRef.current[scan.runId] ?? 'all';
      if (expandedIdRef.current === key && currentFilter === targetFilter) {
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
    },
    [handleSelectScanFilter, isAdmin, loadAllScanItems, onLoadScanItems]
  );

  const dismissibleSummary = useMemo(
    () =>
      getDismissibleToastSummary({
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
      }),
    [
      jobs,
      scans,
      embeds,
      onDismissScan,
      onDismissEmbed,
      downloadSummary,
      onDismissDownloads,
      uploadSummary,
      onDismissUpload,
    ]
  );

  const sortedToastItems = useMemo(
    () =>
      getSortedToastItems({
        jobs,
        scans,
        embeds,
        downloadSummary,
        uploadSummary,
      }),
    [jobs, scans, embeds, downloadSummary, uploadSummary]
  );

  if (sortedToastItems.length === 0) {
    return null;
  }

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

  const cards = (
    <>
      {sortedToastItems.map((item) => {
        switch (item.kind) {
          case 'upload':
            return (
              <UploadQueueToastCard
                key="inbox-uploads"
                uploadSummary={item.uploadSummary}
                isExpanded={expandedId === 'uploads'}
                onToggleExpand={handleToggleUploadsExpand}
                onCancelUpload={onCancelUpload}
                onDismissUpload={onDismissUpload}
              />
            );
          case 'download':
            return (
              <DownloadQueueToastCard
                key="offline-downloads"
                downloadSummary={item.downloadSummary}
                isExpanded={expandedId === 'downloads'}
                onToggleExpand={handleToggleDownloadsExpand}
                onCollapse={handleCollapseExpanded}
                onCancelAllDownloads={onCancelAllDownloads}
                onCancelDownload={onCancelDownload}
                onRetryDownload={onRetryDownload}
                onDismissDownloads={onDismissDownloads}
                onNavigate={onCloseTray}
              />
            );
          case 'embed': {
            const { embed } = item;
            const embedKey = `embed:${embed.jobId}`;
            const embedRunning = isEmbedRunning(embed.status);
            return (
              <EmbedToastCard
                key={`embed-${embed.jobId}`}
                embed={embed}
                nowMs={embedRunning ? nowMs : 0}
                isAdmin={isAdmin}
                isExpanded={expandedId === embedKey}
                isCancelling={embedRunning && Boolean(cancellingEmbedBookIds?.has(embed.bookId))}
                isRetrying={Boolean(retryingEmbedJobIds?.has(embed.jobId))}
                onToggleExpand={getToggleExpand(embedKey)}
                onCancelEmbed={onCancelEmbed}
                onRetryEmbed={onRetryEmbed}
                onDismissEmbed={onDismissEmbed}
                onNavigate={onCloseTray}
              />
            );
          }
          case 'scan': {
            const { scan } = item;
            return (
              <ScanToastCard
                key={`scan-${scan.runId}`}
                scan={scan}
                nowMs={isScanRunning(scan.phase) ? nowMs : 0}
                isAdmin={isAdmin}
                isExpanded={expandedId === `scan:${scan.runId}`}
                isCancelling={
                  scan.phase === 'cancelling' || Boolean(cancellingScanRunIds?.has(scan.runId))
                }
                isRetrying={Boolean(retryingScanRunIds?.has(scan.runId))}
                activeFilter={scanFilterByRunId[scan.runId] ?? 'all'}
                isLoadingItems={loadingScanRunId === scan.runId}
                loadError={scanLoadErrorByRunId[scan.runId]}
                hasLoadScanItems={Boolean(onLoadScanItems)}
                onToggleDetails={handleToggleScanDetails}
                onSelectFilter={handleSelectScanFilter}
                onLoadAllItems={handleLoadAllScanItems}
                onCancelScan={onCancelScan}
                onRetryScan={onRetryScan}
                onDismissScan={onDismissScan}
                onNavigate={onCloseTray}
              />
            );
          }
          case 'job': {
            const { job } = item;
            const jobKey = `job:${job.jobId}`;
            return (
              <ServerBatchJobToastCard
                key={job.jobId}
                job={job}
                nowMs={isBatchJobRunning(job.status) ? nowMs : 0}
                isAdmin={isAdmin}
                isExpanded={expandedId === jobKey}
                isCancelling={
                  job.status === 'cancelling' || Boolean(cancellingBatchJobIds?.has(job.jobId))
                }
                isPausing={job.status === 'pausing' || Boolean(pausingBatchJobIds?.has(job.jobId))}
                isResuming={Boolean(resumingBatchJobIds?.has(job.jobId))}
                isRetrying={Boolean(retryingBatchJobIds?.has(job.jobId))}
                undoStatus={
                  job.recycleBatchId
                    ? (undoBatchStatusById?.[job.recycleBatchId] ??
                      (isRecycleBatchConsumedByJobs(job, jobs) ? 'unavailable' : undefined))
                    : undefined
                }
                libraryId={activeLibraryId}
                embedsByBookId={embedsByBookId}
                onToggleExpand={getToggleExpand(jobKey)}
                onCancelJob={onCancelJob}
                onPauseJob={onPauseJob}
                onResumeJob={onResumeJob}
                onRetryJob={onRetryJob}
                onUndoRecycleBatch={onUndoRecycleBatch}
                onDismiss={onDismiss}
                onNavigate={onCloseTray}
              />
            );
          }
          default:
            return null;
        }
      })}
    </>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-stone-800/80 bg-stone-950/95 px-3 py-1.5">
        <div className="flex min-w-0 items-baseline gap-1.5">
          <h2 className="text-xs font-semibold text-stone-100">Tasks</h2>
          <ToastTrayStatusSubtitle
            jobs={jobs}
            scans={scans}
            embeds={embeds}
            downloadSummary={downloadSummary}
            uploadSummary={uploadSummary}
          />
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
              className="inline-flex h-6 items-center gap-1 rounded-md border border-stone-800 bg-stone-900/90 px-2 text-[11px] font-medium text-stone-300 transition hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100"
            >
              <X className="h-3 w-3" />
              <span>
                {dismissibleSummary.hasRunning
                  ? `Clear (${dismissibleSummary.dismissibleCount})`
                  : 'Clear all'}
              </span>
            </button>
          )}
          {onCloseTray && (
            <button
              type="button"
              onClick={onCloseTray}
              title="Close tasks panel"
              aria-label="Close tasks panel"
              className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-stone-800 bg-stone-900/90 text-stone-400 transition hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>
      <ScrollableMenuArea
        surface="950"
        className="no-scrollbar px-2 pt-2 pb-3"
        contentClassName="space-y-1.5"
      >
        {cards}
      </ScrollableMenuArea>
    </div>
  );
}

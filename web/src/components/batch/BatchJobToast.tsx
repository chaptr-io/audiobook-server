import { ArrowDownRight, Minus, X } from 'lucide-react';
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
  const location = useLocation();
  const activeLibraryId =
    matchPath('/library/:libraryId/*', location.pathname)?.params.libraryId ?? null;
  const handleNavigate = mode === 'tray' ? onCloseTray : onMinimize;
  const [expandedId, setExpandedIdState] = useState<string | null>(() => readStoredExpandedId());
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
                mode={mode}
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
                mode={mode}
                isExpanded={expandedId === 'downloads'}
                onToggleExpand={handleToggleDownloadsExpand}
                onCollapse={handleCollapseExpanded}
                onCancelAllDownloads={onCancelAllDownloads}
                onCancelDownload={onCancelDownload}
                onRetryDownload={onRetryDownload}
                onDismissDownloads={onDismissDownloads}
                onNavigate={handleNavigate}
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
                mode={mode}
                isAdmin={isAdmin}
                isExpanded={expandedId === embedKey}
                isCancelling={embedRunning && Boolean(cancellingEmbedBookIds?.has(embed.bookId))}
                onToggleExpand={getToggleExpand(embedKey)}
                onCancelEmbed={onCancelEmbed}
                onDismissEmbed={onDismissEmbed}
                onNavigate={handleNavigate}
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
                mode={mode}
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
                onLoadAllItems={handleLoadAllScanItems}
                onCancelScan={onCancelScan}
                onDismissScan={onDismissScan}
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
                mode={mode}
                isAdmin={isAdmin}
                isExpanded={expandedId === jobKey}
                isCancelling={
                  job.status === 'cancelling' || Boolean(cancellingBatchJobIds?.has(job.jobId))
                }
                libraryId={activeLibraryId}
                embedsByBookId={embedsByBookId}
                onToggleExpand={getToggleExpand(jobKey)}
                onCancelJob={onCancelJob}
                onDismiss={onDismiss}
                onNavigate={handleNavigate}
              />
            );
          }
          default:
            return null;
        }
      })}
    </>
  );

  if (mode === 'tray') {
    return (
      <div className="flex flex-col">
        <div className="sticky top-0 z-10 flex shrink-0 items-center justify-between gap-2 border-b border-stone-800/80 bg-stone-950/95 px-3 py-1.5">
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
            {isDocked && onUndock && (
              <button
                type="button"
                onClick={onUndock}
                title="Show as floating toasts"
                aria-label="Show as floating toasts"
                className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-stone-800 bg-stone-900/90 text-stone-300 transition hover:border-amber-500/40 hover:bg-stone-800 hover:text-amber-300"
              >
                <ArrowDownRight className="h-3 w-3" />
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
        <div className="flex flex-col gap-1.5 px-2 pt-2 pb-3">{cards}</div>
      </div>
    );
  }

  return (
    <div
      className="fixed right-3 z-[42] flex w-80 max-w-[calc(100vw-1.5rem)] flex-col gap-1.5 sm:right-4 sm:w-96"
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
              className="inline-flex items-center gap-1 rounded-full border border-stone-700/80 bg-stone-900/95 px-2.5 py-0.5 text-[11px] font-medium text-stone-300 theme-popover-shadow backdrop-blur-xl transition hover:border-stone-600 hover:bg-stone-800 hover:text-stone-100"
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
              className="inline-flex items-center gap-1 rounded-full border border-stone-700/80 bg-stone-900/95 px-2.5 py-0.5 text-[11px] font-medium text-stone-300 theme-popover-shadow backdrop-blur-xl transition hover:border-amber-500/40 hover:bg-stone-800 hover:text-amber-300"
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

import { type MutableRefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DownloadEntry } from '../context/DownloadsContext';
import { activityApi } from '../lib/api/activity';
import { buildDownloadToastSummary, syncTrackedDownloadIds } from '../lib/download-toast';
import {
  extractPersistedToastState,
  loadPersistedToastState,
  type PersistedToastState,
  savePersistedToastState,
} from '../lib/toast-persistence';
import { isBatchJobPaused, isBatchJobRunning, isScanRunning } from '../lib/toast-stack';
import { useInboxUpload } from '../lib/useInboxUpload';
import type { LibrarySummary } from '../types/api';
import { useBatchJobToasts } from './job-toasts/useBatchJobToasts';
import { useEmbedToasts } from './job-toasts/useEmbedToasts';
import { useScanToasts } from './job-toasts/useScanToasts';

function downloadListToMap(items: DownloadEntry[]): Record<string, DownloadEntry> {
  const map: Record<string, DownloadEntry> = {};
  for (const item of items) {
    map[item.bookId] = item;
  }
  return map;
}

interface UseJobToastTrackerOptions {
  userId: string | null;
  isAdmin: boolean;
  activeLibraryId: string | null;
  activeLibrary: LibrarySummary | null;
  libraries: LibrarySummary[];
  downloadItems: DownloadEntry[];
  liveConnectedRef: MutableRefObject<boolean>;
  loadAllRef: MutableRefObject<() => Promise<void>>;
  loadLibrariesRef: MutableRefObject<() => Promise<void>>;
  refreshInboxCountRef: MutableRefObject<(options?: { force?: boolean }) => void>;
  bumpRefreshKey: () => void;
  onInboxCountChanged: (nextCount?: number) => void;
  onReleasePlayerForBookIds?: (bookIds: string[]) => Promise<void>;
}

export function useJobToastTracker({
  userId,
  isAdmin,
  activeLibraryId,
  activeLibrary,
  libraries,
  downloadItems,
  liveConnectedRef,
  loadAllRef,
  loadLibrariesRef,
  refreshInboxCountRef,
  bumpRefreshKey,
  onInboxCountChanged,
  onReleasePlayerForBookIds,
}: UseJobToastTrackerOptions) {
  const initialPersistedRef = useRef<PersistedToastState | null>(null);
  if (initialPersistedRef.current === null) {
    initialPersistedRef.current = loadPersistedToastState(userId);
  }
  const initialPersisted = initialPersistedRef.current;

  const {
    initialServerJobsHydrated,
    batchJobs,
    dismissedBatchJobIds,
    cancellingBatchJobIds,
    pausingBatchJobIds,
    resumingBatchJobIds,
    retryingBatchJobIds,
    upsertBatchJob,
    syncServerBatchJobs,
    refreshRunningBatchJobs,
    dismissFinishedBatchJobs,
    restoreBatchJobState,
    handleCancelBatchJob,
    handlePauseBatchJob,
    handleResumeBatchJob,
    handleRetryBatchJob,
    handleDismissBatchJob,
    handleBatchProgressEvent,
    handleBatchJobsDismissedEvent,
  } = useBatchJobToasts({
    userId,
    initialBatchJobs: initialPersisted.batchJobs,
    initialDismissedBatchJobIds: initialPersisted.dismissedBatchJobIds ?? [],
    liveConnectedRef,
    loadAllRef,
    loadLibrariesRef,
    refreshInboxCountRef,
    bumpRefreshKey,
    onReleasePlayerForBookIds,
  });

  const {
    scanningLibraryIds,
    scanningLibraryIdsRef,
    setScanningLibraryIds,
    scanProgressList,
    scanProgressListRef,
    setScanProgressList,
    cancellingScanRunIds,
    retryingScanRunIds,
    setCancellingScanRunIds,
    setDirectCancellingLibraryIds,
    activeScanProgress,
    quickScanning,
    cancellingLibraryIds,
    refreshRunningScans,
    dismissFinishedScans,
    restoreScanState,
    handleLoadScanItems,
    handleRetryScan,
    handleDismissScan,
    handleScanCompleted,
    handleScanProgressEvent,
  } = useScanToasts({
    isAdmin,
    activeLibraryId,
    activeLibrary,
    libraries,
    initialScans: initialPersisted.scans,
    liveConnectedRef,
    loadAllRef,
    loadLibrariesRef,
    bumpRefreshKey,
  });

  const {
    embedJobs,
    cancellingEmbedBookIds,
    retryingEmbedJobIds,
    visibleStandaloneEmbeds,
    upsertEmbedJob,
    dismissEmbedJob,
    refreshRunningEmbedJobs,
    dismissFinishedEmbeds,
    restoreEmbedState,
    handleCancelEmbed,
    handleRetryEmbed,
  } = useEmbedToasts({
    isAdmin,
    initialEmbeds: initialPersisted.embeds,
    liveConnectedRef,
    loadAllRef,
    loadLibrariesRef,
    bumpRefreshKey,
    onReleasePlayerForBookIds,
  });

  const [trackedDownloadIds, setTrackedDownloadIds] = useState<string[]>(
    () => initialPersisted.downloads?.trackedIds ?? []
  );
  const [downloadStartedAtMs, setDownloadStartedAtMs] = useState<number | null>(
    () => initialPersisted.downloads?.startedAtMs ?? null
  );
  const [persistedDownloadEntriesById, setPersistedDownloadEntriesById] = useState<
    Record<string, DownloadEntry>
  >(() => downloadListToMap(initialPersisted.downloads?.items ?? []));

  const mergedDownloadItems = useMemo(() => {
    if (Object.keys(persistedDownloadEntriesById).length === 0) return downloadItems;
    const byId: Record<string, DownloadEntry> = { ...persistedDownloadEntriesById };
    for (const item of downloadItems) {
      byId[item.bookId] = item;
    }
    return Object.values(byId);
  }, [downloadItems, persistedDownloadEntriesById]);

  useEffect(() => {
    setTrackedDownloadIds((prev) => {
      const next = syncTrackedDownloadIds(prev, mergedDownloadItems);
      if (prev.length === 0 && next.length > 0) {
        setDownloadStartedAtMs(Date.now());
      } else if (prev.length > 0 && next.length === 0) {
        setDownloadStartedAtMs(null);
      }
      return next;
    });
  }, [mergedDownloadItems]);

  const downloadToastSummary = useMemo(() => {
    if (trackedDownloadIds.length === 0) return null;
    const byId: Record<string, DownloadEntry> = { ...persistedDownloadEntriesById };
    for (const item of downloadItems) {
      byId[item.bookId] = item;
    }
    return buildDownloadToastSummary(trackedDownloadIds, byId, downloadStartedAtMs);
  }, [trackedDownloadIds, downloadItems, persistedDownloadEntriesById, downloadStartedAtMs]);

  const {
    uploadToastSummary,
    handleStartInboxUpload,
    handleCancelInboxUpload,
    handleDismissInboxUpload,
    restoreUploadState,
  } = useInboxUpload({
    initialUpload: initialPersisted.upload,
    onInboxCountChanged,
    onBatchJobStarted: upsertBatchJob,
  });

  const activePersistedUserIdRef = useRef<string | null>(userId);
  const skipNextPersistSaveRef = useRef(false);

  useEffect(() => {
    if (activePersistedUserIdRef.current === userId) return;
    activePersistedUserIdRef.current = userId;
    skipNextPersistSaveRef.current = true;
    const persisted = loadPersistedToastState(userId);
    restoreBatchJobState(persisted.batchJobs, persisted.dismissedBatchJobIds ?? []);
    restoreScanState(persisted.scans);
    restoreEmbedState(persisted.embeds);
    setTrackedDownloadIds(persisted.downloads?.trackedIds ?? []);
    setDownloadStartedAtMs(persisted.downloads?.startedAtMs ?? null);
    setPersistedDownloadEntriesById(downloadListToMap(persisted.downloads?.items ?? []));
    restoreUploadState(persisted.upload);
  }, [restoreBatchJobState, restoreEmbedState, restoreScanState, restoreUploadState, userId]);

  // Compute a lightweight signature of only persistable (finished/structural) toast state
  // so live 200ms progress ticks never trigger synchronous JSON.stringify + localStorage writes.
  const persistedToastSignature = useMemo(() => {
    const finishedBatchSig = batchJobs
      .filter((j) => !isBatchJobRunning(j.status) && !isBatchJobPaused(j.status))
      .map(
        (j) =>
          `${j.jobId}:${j.status}:${j.completedBooks}:${j.succeededCount}:${j.failedCount}:${j.results?.length ?? 0}`
      )
      .join('|');
    const finishedScanSig = scanProgressList
      .filter((s) => !isScanRunning(s.phase))
      .map(
        (s) =>
          `${s.runId}:${s.phase}:${s.booksAdded}:${s.booksUpdated}:${s.booksMissing}:${s.changedBooks?.length ?? 0}`
      )
      .join('|');
    const finishedEmbedSig = visibleStandaloneEmbeds
      .filter((e) => e.status !== 'running')
      .map((e) => `${e.jobId}:${e.status}`)
      .join('|');
    const downloadSig = downloadToastSummary
      ? `${downloadToastSummary.isRunning ? 'r' : 'd'}:${downloadToastSummary.totalCount}:${downloadToastSummary.completedCount}:${downloadToastSummary.failedCount}:${downloadToastSummary.items.map((i) => `${i.bookId}:${i.status}`).join(',')}`
      : '';
    const uploadSig =
      uploadToastSummary && !uploadToastSummary.isRunning
        ? `${uploadToastSummary.isCancelled ? 'c' : 'd'}:${uploadToastSummary.totalCount}:${uploadToastSummary.completedCount}:${uploadToastSummary.failedCount}:${uploadToastSummary.cancelledCount}`
        : '';
    return `${finishedBatchSig}#${dismissedBatchJobIds.join(',')}#${finishedScanSig}#${finishedEmbedSig}#${trackedDownloadIds.join(',')}#${downloadSig}#${uploadSig}`;
  }, [
    batchJobs,
    dismissedBatchJobIds,
    downloadToastSummary,
    scanProgressList,
    trackedDownloadIds,
    uploadToastSummary,
    visibleStandaloneEmbeds,
  ]);

  const latestPersistInputsRef = useRef({
    batchJobs,
    dismissedBatchJobIds,
    scans: scanProgressList,
    embeds: visibleStandaloneEmbeds,
    trackedDownloadIds,
    downloadSummary: downloadToastSummary,
    uploadSummary: uploadToastSummary,
  });
  latestPersistInputsRef.current = {
    batchJobs,
    dismissedBatchJobIds,
    scans: scanProgressList,
    embeds: visibleStandaloneEmbeds,
    trackedDownloadIds,
    downloadSummary: downloadToastSummary,
    uploadSummary: uploadToastSummary,
  };

  useEffect(() => {
    if (skipNextPersistSaveRef.current) {
      skipNextPersistSaveRef.current = false;
      return;
    }
    if (activePersistedUserIdRef.current !== userId) return;
    savePersistedToastState(userId, extractPersistedToastState(latestPersistInputsRef.current));
  }, [persistedToastSignature, userId]);

  // Report completed/failed/cancelled client-side download & upload toast outcomes to server history
  const prevDownloadRunningRef = useRef(false);
  useEffect(() => {
    const wasRunning = prevDownloadRunningRef.current;
    const isRunning = Boolean(downloadToastSummary?.isRunning);
    prevDownloadRunningRef.current = isRunning;
    if (wasRunning && !isRunning && downloadToastSummary && downloadToastSummary.totalCount > 0) {
      const firstItem = downloadToastSummary.items[0];
      const title =
        downloadToastSummary.totalCount === 1
          ? (firstItem?.title ?? 'Audiobook')
          : `${downloadToastSummary.totalCount} audiobooks`;
      const status = downloadToastSummary.hasFailures ? 'failed' : 'completed';
      activityApi.reportClientActivity({
        kind: 'download',
        status,
        title,
        bookId: downloadToastSummary.totalCount === 1 ? (firstItem?.bookId ?? null) : null,
        transferredBytes: downloadToastSummary.bytesDownloaded,
        totalBytes: downloadToastSummary.totalBytes,
        itemCount: downloadToastSummary.totalCount,
        error: downloadToastSummary.failedItems[0]?.error ?? null,
      });
    }
  }, [downloadToastSummary]);

  const prevUploadRunningRef = useRef(false);
  useEffect(() => {
    const wasRunning = prevUploadRunningRef.current;
    const isRunning = Boolean(uploadToastSummary?.isRunning);
    prevUploadRunningRef.current = isRunning;
    if (
      wasRunning &&
      !isRunning &&
      uploadToastSummary &&
      (uploadToastSummary.hasFailures || uploadToastSummary.isCancelled)
    ) {
      const title =
        uploadToastSummary.totalCount === 1
          ? (uploadToastSummary.items[0]?.filename ?? 'Inbox upload')
          : `${uploadToastSummary.totalCount} files`;
      activityApi.reportClientActivity({
        kind: 'upload',
        status: uploadToastSummary.isCancelled ? 'cancelled' : 'failed',
        title,
        transferredBytes: uploadToastSummary.bytesUploaded,
        totalBytes: uploadToastSummary.totalBytes,
        durationMs: Math.max(0, Date.now() - uploadToastSummary.startedAtMs),
        itemCount: uploadToastSummary.totalCount,
        error: uploadToastSummary.failedItems[0]?.error ?? null,
      });
    }
  }, [uploadToastSummary]);

  const handleDismissAllToasts = useCallback(() => {
    dismissFinishedBatchJobs();
    dismissFinishedScans();
    if (!downloadToastSummary?.isRunning) {
      setTrackedDownloadIds([]);
      setDownloadStartedAtMs(null);
      setPersistedDownloadEntriesById({});
    }
    handleDismissInboxUpload();
    dismissFinishedEmbeds();
  }, [
    dismissFinishedBatchJobs,
    dismissFinishedEmbeds,
    dismissFinishedScans,
    downloadToastSummary?.isRunning,
    handleDismissInboxUpload,
  ]);

  const handleDismissDownloads = useCallback(() => {
    setTrackedDownloadIds([]);
    setDownloadStartedAtMs(null);
    setPersistedDownloadEntriesById({});
  }, []);

  // Hydrate active and recent non-dismissed finished batch jobs on load / account switch
  useEffect(() => {
    if (!userId) return;
    syncServerBatchJobs();
  }, [syncServerBatchJobs, userId]);

  return {
    scanningLibraryIds,
    scanningLibraryIdsRef,
    setScanningLibraryIds,
    embedJobs,
    cancellingEmbedBookIds,
    batchJobs,
    cancellingBatchJobIds,
    pausingBatchJobIds,
    resumingBatchJobIds,
    retryingBatchJobIds,
    scanProgressList,
    scanProgressListRef,
    setScanProgressList,
    cancellingScanRunIds,
    retryingScanRunIds,
    retryingEmbedJobIds,
    setCancellingScanRunIds,
    setDirectCancellingLibraryIds,
    visibleStandaloneEmbeds,
    downloadToastSummary,
    uploadToastSummary,
    activeScanProgress,
    quickScanning,
    cancellingLibraryIds,
    initialServerJobsHydrated,
    upsertBatchJob,
    syncServerBatchJobs,
    refreshRunningBatchJobs,
    refreshRunningScans,
    upsertEmbedJob,
    dismissEmbedJob,
    refreshRunningEmbedJobs,
    handleStartInboxUpload,
    handleCancelInboxUpload,
    handleDismissInboxUpload,
    handleDismissAllToasts,
    handleLoadScanItems,
    handleCancelEmbed,
    handleCancelBatchJob,
    handlePauseBatchJob,
    handleResumeBatchJob,
    handleRetryBatchJob,
    handleDismissBatchJob,
    handleRetryScan,
    handleRetryEmbed,
    handleDismissScan,
    handleDismissDownloads,
    handleScanCompleted,
    handleScanProgressEvent,
    handleBatchProgressEvent,
    handleBatchJobsDismissedEvent,
  };
}

import { type MutableRefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DownloadEntry } from '../context/DownloadsContext';
import { ApiError, api } from '../lib/api';
import { buildDownloadToastSummary, syncTrackedDownloadIds } from '../lib/download-toast';
import { requestServerEventsReconnect } from '../lib/events';
import {
  extractPersistedToastState,
  loadPersistedToastState,
  type PersistedToastState,
  savePersistedToastState,
} from '../lib/toast-persistence';
import {
  isBatchJobRunning,
  isEmbedRunning,
  isScanRunning,
  isServerBackedBatchJob,
  mergeBatchJobUpdate,
} from '../lib/toast-stack';
import { useInboxUpload } from '../lib/useInboxUpload';
import type {
  BatchJob,
  EmbedJob,
  LibrarySummary,
  ScanChangedBook,
  ScanProgress,
} from '../types/api';

function embedListToMap(embeds: EmbedJob[]): Record<string, EmbedJob> {
  const map: Record<string, EmbedJob> = {};
  for (const job of embeds) {
    map[job.bookId] = job;
  }
  return map;
}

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
}

const MAX_TRACKED_BATCH_JOBS = 20;

function capBatchJobs(jobs: BatchJob[]): BatchJob[] {
  if (jobs.length <= MAX_TRACKED_BATCH_JOBS) return jobs;
  const running: BatchJob[] = [];
  const finished: BatchJob[] = [];
  for (const job of jobs) {
    if (isBatchJobRunning(job.status)) {
      running.push(job);
    } else {
      finished.push(job);
    }
  }
  const remainingSlots = Math.max(0, MAX_TRACKED_BATCH_JOBS - running.length);
  return [...running, ...finished.slice(0, remainingSlots)];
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
}: UseJobToastTrackerOptions) {
  const initialPersistedRef = useRef<PersistedToastState | null>(null);
  if (initialPersistedRef.current === null) {
    initialPersistedRef.current = loadPersistedToastState(userId);
  }
  const initialPersisted = initialPersistedRef.current;

  const [scanningLibraryIds, setScanningLibraryIds] = useState<Set<string>>(() => new Set());
  const [embedJobs, setEmbedJobs] = useState<Record<string, EmbedJob>>(() =>
    embedListToMap(initialPersisted.embeds)
  );
  const [cancellingEmbedBookIds, setCancellingEmbedBookIds] = useState<Set<string>>(
    () => new Set()
  );
  const [dismissedEmbedJobIds, setDismissedEmbedJobIds] = useState<Set<string>>(() => new Set());
  const [batchJobs, setBatchJobs] = useState<BatchJob[]>(() => initialPersisted.batchJobs);
  const [cancellingBatchJobIds, setCancellingBatchJobIds] = useState<Set<string>>(() => new Set());
  const [scanProgressList, setScanProgressList] = useState<ScanProgress[]>(
    () => initialPersisted.scans
  );
  const [cancellingScanRunIds, setCancellingScanRunIds] = useState<Set<string>>(() => new Set());
  const [directCancellingLibraryIds, setDirectCancellingLibraryIds] = useState<Set<string>>(
    () => new Set()
  );

  const batchJobsRef = useRef<BatchJob[]>(batchJobs);
  const scanningLibraryIdsRef = useRef<Set<string>>(scanningLibraryIds);
  const scanProgressListRef = useRef<ScanProgress[]>(scanProgressList);
  const lastBatchProgressSseAtRef = useRef(0);
  const lastScanProgressSseAtRef = useRef(0);
  const batchPollInFlightRef = useRef(false);
  const scanPollInFlightRef = useRef(false);
  const missingServerBatchJobPollsRef = useRef<Map<string, number>>(new Map());
  batchJobsRef.current = batchJobs;
  scanningLibraryIdsRef.current = scanningLibraryIds;
  scanProgressListRef.current = scanProgressList;

  const upsertBatchJob = useCallback(
    (incoming: BatchJob) => {
      const isActive = (status: BatchJob['status']) =>
        status === 'running' || status === 'cancelling';
      const prevJob = batchJobsRef.current.find((j) => j.jobId === incoming.jobId);
      const transitionedToDone =
        prevJob !== undefined &&
        isActive(prevJob.status) &&
        !isActive(incoming.status) &&
        incoming.succeededCount > 0;
      const inboxJobFinished =
        (incoming.kind === 'import' || incoming.kind === 'inbox_scan') &&
        prevJob !== undefined &&
        isActive(prevJob.status) &&
        !isActive(incoming.status);

      setBatchJobs((prev) => {
        const existing = prev.find((j) => j.jobId === incoming.jobId);
        if (!existing) {
          return capBatchJobs([incoming, ...prev]);
        }
        const merged = mergeBatchJobUpdate(existing, incoming);
        if (merged === existing) {
          return prev;
        }
        return prev.map((j) => (j.jobId === incoming.jobId ? merged : j));
      });

      if (isActive(incoming.status)) {
        if (isServerBackedBatchJob(incoming.kind, incoming.jobId) && !liveConnectedRef.current) {
          requestServerEventsReconnect();
        }
      } else {
        missingServerBatchJobPollsRef.current.delete(incoming.jobId);
        setCancellingBatchJobIds((prev) => {
          if (!prev.has(incoming.jobId)) return prev;
          const next = new Set(prev);
          next.delete(incoming.jobId);
          return next;
        });
      }

      if (transitionedToDone && incoming.kind !== 'backup') {
        void loadLibrariesRef.current();
        void loadAllRef.current();
        bumpRefreshKey();
      }
      if (inboxJobFinished) {
        refreshInboxCountRef.current({ force: true });
      }
    },
    [bumpRefreshKey, liveConnectedRef, loadAllRef, loadLibrariesRef, refreshInboxCountRef]
  );

  const refreshRunningBatchJobs = useCallback(() => {
    const activeTracked = batchJobsRef.current.filter(
      (j) => isBatchJobRunning(j.status) && isServerBackedBatchJob(j.kind, j.jobId)
    );
    if (activeTracked.length === 0) return;
    if (batchPollInFlightRef.current) return;
    batchPollInFlightRef.current = true;

    const trackedIds = new Set(batchJobsRef.current.map((j) => j.jobId));
    void api
      .listBatchJobs()
      .then((res) => {
        const returnedIds = new Set<string>();
        for (const job of res.items) {
          returnedIds.add(job.jobId);
          missingServerBatchJobPollsRef.current.delete(job.jobId);
          if (
            trackedIds.has(job.jobId) ||
            job.status === 'running' ||
            job.status === 'cancelling'
          ) {
            upsertBatchJob(job);
          }
        }
        const now = Date.now();
        for (const tracked of activeTracked) {
          if (returnedIds.has(tracked.jobId)) continue;
          const startedMs = Date.parse(tracked.startedAt);
          if (!Number.isFinite(startedMs) || now - startedMs < 5_000) continue;
          const misses = (missingServerBatchJobPollsRef.current.get(tracked.jobId) ?? 0) + 1;
          if (misses < 2) {
            missingServerBatchJobPollsRef.current.set(tracked.jobId, misses);
            continue;
          }
          missingServerBatchJobPollsRef.current.delete(tracked.jobId);
          upsertBatchJob({
            ...tracked,
            status: 'failed',
            currentBookId: null,
            currentBookTitle: null,
            finishedAt: new Date().toISOString(),
            error: 'Server restarted or lost track of this job before it finished',
          });
        }
      })
      .catch(() => {
        // ignore
      })
      .finally(() => {
        batchPollInFlightRef.current = false;
      });
  }, [upsertBatchJob]);

  const refreshRunningScans = useCallback(() => {
    if (!isAdmin) return;
    const activeScans = scanProgressListRef.current.filter((s) => isScanRunning(s.phase));
    if (activeScans.length === 0 && scanningLibraryIdsRef.current.size === 0) return;
    if (scanPollInFlightRef.current) return;
    scanPollInFlightRef.current = true;

    void api
      .getScanStatus()
      .then(async (status) => {
        const runningSet = new Set(status.runningLibraryIds);
        setScanningLibraryIds(runningSet);
        setDirectCancellingLibraryIds((prev) => {
          if (prev.size === 0) return prev;
          const next = new Set(Array.from(prev).filter((id) => runningSet.has(id)));
          return next.size === prev.size ? prev : next;
        });

        const staleScans = activeScans.filter((s) =>
          s.libraryId ? !runningSet.has(s.libraryId) : !status.isRunning
        );
        if (staleScans.length === 0) return;

        const updates = await Promise.all(
          staleScans.map(async (scan) => {
            try {
              const libStatus = await api.getScanStatus(scan.libraryId ?? undefined);
              const latest = libStatus.latestRun;
              if (latest && latest.id === scan.runId) {
                const phase: ScanProgress['phase'] =
                  latest.status === 'failed'
                    ? 'failed'
                    : latest.status === 'cancelled'
                      ? 'cancelled'
                      : 'completed';
                return {
                  runId: scan.runId,
                  patch: {
                    phase,
                    percent: phase === 'completed' ? 100 : scan.percent,
                    booksAdded: latest.booksAdded,
                    booksUpdated: latest.booksUpdated,
                    booksMissing: latest.booksMissing,
                    error: latest.error ?? undefined,
                  } as Partial<ScanProgress>,
                };
              }
            } catch {
              // ignore per-library fetch failure and fall back to completed
            }
            return {
              runId: scan.runId,
              patch: { phase: 'completed', percent: 100 } as Partial<ScanProgress>,
            };
          })
        );

        const patchByRunId = new Map(updates.map((u) => [u.runId, u.patch]));
        setScanProgressList((prev) =>
          prev.map((s) => {
            const patch = patchByRunId.get(s.runId);
            return patch && isScanRunning(s.phase) ? { ...s, ...patch } : s;
          })
        );
        setCancellingScanRunIds((prev) => {
          if (prev.size === 0) return prev;
          const next = new Set(prev);
          for (const runId of patchByRunId.keys()) {
            next.delete(runId);
          }
          return next.size === prev.size ? prev : next;
        });

        if (updates.some((u) => u.patch.phase === 'completed')) {
          void loadLibrariesRef.current();
          void loadAllRef.current();
          bumpRefreshKey();
        }
      })
      .catch(() => {
        // ignore
      })
      .finally(() => {
        scanPollInFlightRef.current = false;
      });
  }, [bumpRefreshKey, isAdmin, loadAllRef, loadLibrariesRef]);

  const lastEmbedProgressSseAtRef = useRef<number>(0);
  const embedRefreshInFlightRef = useRef<boolean>(false);

  const upsertEmbedJob = useCallback((incoming: EmbedJob) => {
    lastEmbedProgressSseAtRef.current = Date.now();
    setEmbedJobs((prev) => {
      const existing = prev[incoming.bookId];
      if (existing && existing.jobId === incoming.jobId) {
        if (existing.status !== 'running' && incoming.status === 'running') {
          return prev;
        }
        if (
          existing.status === 'running' &&
          incoming.status === 'running' &&
          incoming.percent < existing.percent
        ) {
          return prev;
        }
      }
      return { ...prev, [incoming.bookId]: incoming };
    });
    if (incoming.status !== 'running') {
      setCancellingEmbedBookIds((prev) => {
        if (!prev.has(incoming.bookId)) return prev;
        const next = new Set(prev);
        next.delete(incoming.bookId);
        return next;
      });
    }
  }, []);

  const dismissEmbedJob = useCallback((jobId: string) => {
    setDismissedEmbedJobIds((prev) => {
      if (prev.has(jobId)) return prev;
      const next = new Set(prev);
      next.add(jobId);
      return next;
    });
  }, []);

  const runningEmbedBookIds = useMemo(
    () =>
      Object.values(embedJobs)
        .filter((job) => job.status === 'running')
        .map((job) => job.bookId)
        .sort(),
    [embedJobs]
  );
  const runningEmbedBookIdsKey = runningEmbedBookIds.join(',');
  const runningEmbedBookIdsRef = useRef<string[]>(runningEmbedBookIds);
  runningEmbedBookIdsRef.current = runningEmbedBookIds;

  const refreshRunningEmbedJobs = useCallback(() => {
    if (!isAdmin || embedRefreshInFlightRef.current) return;
    const ids = runningEmbedBookIdsRef.current;
    if (ids.length === 0) return;
    embedRefreshInFlightRef.current = true;
    void Promise.allSettled(
      ids.map((id) =>
        api
          .getEmbedStatus(id)
          .then((res) => {
            if (res.job) upsertEmbedJob(res.job);
          })
          .catch(() => {
            // ignore
          })
      )
    ).finally(() => {
      embedRefreshInFlightRef.current = false;
    });
  }, [isAdmin, upsertEmbedJob]);

  const visibleStandaloneEmbeds = useMemo(
    () =>
      Object.values(embedJobs)
        .filter((job) => !job.batchJobId && !dismissedEmbedJobIds.has(job.jobId))
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt)),
    [dismissedEmbedJobIds, embedJobs]
  );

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
    setBatchJobs(persisted.batchJobs);
    setScanProgressList(persisted.scans);
    setEmbedJobs(embedListToMap(persisted.embeds));
    setDismissedEmbedJobIds(new Set());
    setTrackedDownloadIds(persisted.downloads?.trackedIds ?? []);
    setDownloadStartedAtMs(persisted.downloads?.startedAtMs ?? null);
    setPersistedDownloadEntriesById(downloadListToMap(persisted.downloads?.items ?? []));
    restoreUploadState(persisted.upload);
  }, [restoreUploadState, userId]);

  // Compute a lightweight signature of only persistable (finished/structural) toast state
  // so live 200ms progress ticks never trigger synchronous JSON.stringify + localStorage writes.
  const persistedToastSignature = useMemo(() => {
    const finishedBatchSig = batchJobs
      .filter((j) => !isBatchJobRunning(j.status))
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
    return `${finishedBatchSig}#${finishedScanSig}#${finishedEmbedSig}#${trackedDownloadIds.join(',')}#${downloadSig}#${uploadSig}`;
  }, [
    batchJobs,
    downloadToastSummary,
    scanProgressList,
    trackedDownloadIds,
    uploadToastSummary,
    visibleStandaloneEmbeds,
  ]);

  const latestPersistInputsRef = useRef({
    batchJobs,
    scans: scanProgressList,
    embeds: visibleStandaloneEmbeds,
    trackedDownloadIds,
    downloadSummary: downloadToastSummary,
    uploadSummary: uploadToastSummary,
  });
  latestPersistInputsRef.current = {
    batchJobs,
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
      api.reportClientActivity({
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
      api.reportClientActivity({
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
    setBatchJobs((prev) => prev.filter((j) => isBatchJobRunning(j.status)));
    setScanProgressList((prev) => prev.filter((s) => isScanRunning(s.phase)));
    if (!downloadToastSummary?.isRunning) {
      setTrackedDownloadIds([]);
      setDownloadStartedAtMs(null);
      setPersistedDownloadEntriesById({});
    }
    handleDismissInboxUpload();
    const finishedEmbedIds = visibleStandaloneEmbeds
      .filter((job) => !isEmbedRunning(job.status))
      .map((job) => job.jobId);
    if (finishedEmbedIds.length > 0) {
      setDismissedEmbedJobIds((prev) => {
        let changed = false;
        const next = new Set(prev);
        for (const id of finishedEmbedIds) {
          if (!next.has(id)) {
            next.add(id);
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }
  }, [downloadToastSummary?.isRunning, handleDismissInboxUpload, visibleStandaloneEmbeds]);

  const activeScanProgress = useMemo(() => {
    if (scanProgressList.length === 0) return null;
    if (!activeLibraryId) return scanProgressList[0] ?? null;
    return (
      scanProgressList.find((s) => s.libraryId === activeLibraryId || s.libraryId === null) ?? null
    );
  }, [activeLibraryId, scanProgressList]);

  const activeScanRunning =
    activeScanProgress !== null &&
    (activeScanProgress.phase === 'discovering' ||
      activeScanProgress.phase === 'scanning' ||
      activeScanProgress.phase === 'finalizing' ||
      activeScanProgress.phase === 'cancelling');

  const quickScanning =
    activeLibrary !== null &&
    (activeLibrary.isScanning || scanningLibraryIds.has(activeLibrary.id) || activeScanRunning);

  const cancellingLibraryIds = useMemo(() => {
    const next = new Set<string>(directCancellingLibraryIds);
    for (const scan of scanProgressList) {
      const isScanCancelling = scan.phase === 'cancelling' || cancellingScanRunIds.has(scan.runId);
      if (!isScanCancelling) continue;
      if (scan.libraryId) {
        next.add(scan.libraryId);
      } else {
        for (const lib of libraries) {
          next.add(lib.id);
        }
      }
    }
    return next;
  }, [cancellingScanRunIds, directCancellingLibraryIds, libraries, scanProgressList]);

  const handleLoadScanItems = useCallback(async (runId: string): Promise<ScanChangedBook[]> => {
    const res = await api.getScanRunItems(runId);
    setScanProgressList((prev) =>
      prev.map((s) =>
        s.runId === runId ? { ...s, changedBooks: res.items, changedBooksTruncated: false } : s
      )
    );
    return res.items;
  }, []);

  const handleCancelEmbed = useCallback(
    async (bookId: string) => {
      setCancellingEmbedBookIds((prev) => {
        if (prev.has(bookId)) return prev;
        const next = new Set(prev);
        next.add(bookId);
        return next;
      });
      try {
        const res = await api.cancelEmbed(bookId);
        upsertEmbedJob(res.job);
      } catch {
        setCancellingEmbedBookIds((prev) => {
          if (!prev.has(bookId)) return prev;
          const next = new Set(prev);
          next.delete(bookId);
          return next;
        });
      }
    },
    [upsertEmbedJob]
  );

  const handleCancelBatchJob = useCallback(
    async (jobId: string) => {
      setCancellingBatchJobIds((prev) => {
        if (prev.has(jobId)) return prev;
        const next = new Set(prev);
        next.add(jobId);
        return next;
      });
      try {
        const job = await api.cancelBatchJob(jobId);
        upsertBatchJob(job);
        if (job.status === 'cancelled') {
          if (job.succeededCount > 0 || (job.kind === 'rescan' && job.completedBooks > 0)) {
            void loadAllRef.current();
            bumpRefreshKey();
          }
        }
      } catch (err) {
        setCancellingBatchJobIds((prev) => {
          if (!prev.has(jobId)) return prev;
          const next = new Set(prev);
          next.delete(jobId);
          return next;
        });
        if (err instanceof ApiError && err.status === 409) {
          void api
            .getBatchJob(jobId)
            .then((latest) => upsertBatchJob(latest))
            .catch(() => {});
          return;
        }
      }
    },
    [bumpRefreshKey, loadAllRef, upsertBatchJob]
  );

  const handleDismissBatchJob = useCallback((jobId: string) => {
    setBatchJobs((prev) => prev.filter((j) => j.jobId !== jobId));
  }, []);

  const handleDismissScan = useCallback((runId: string) => {
    setScanProgressList((prev) => prev.filter((s) => s.runId !== runId));
  }, []);

  const handleDismissDownloads = useCallback(() => {
    setTrackedDownloadIds([]);
    setDownloadStartedAtMs(null);
    setPersistedDownloadEntriesById({});
  }, []);

  const handleScanCompleted = useCallback((completedProgress: ScanProgress) => {
    setScanProgressList((prev) => {
      const exists = prev.some((s) => s.runId === completedProgress.runId);
      const next = exists
        ? prev.map((s) => (s.runId === completedProgress.runId ? completedProgress : s))
        : [completedProgress, ...prev];
      return next.slice(0, 5);
    });
  }, []);

  const handleScanProgressEvent = useCallback(
    (progress: ScanProgress) => {
      lastScanProgressSseAtRef.current = Date.now();
      const isRunningPhase =
        progress.phase === 'discovering' ||
        progress.phase === 'scanning' ||
        progress.phase === 'finalizing' ||
        progress.phase === 'cancelling';

      setScanProgressList((prev) => {
        const exists = prev.some((s) => s.runId === progress.runId);
        const next = exists
          ? prev.map((s) =>
              s.runId === progress.runId
                ? {
                    ...progress,
                    changedBooks: progress.changedBooks ?? s.changedBooks,
                    changedBooksTruncated:
                      progress.changedBooks !== undefined
                        ? progress.changedBooksTruncated
                        : s.changedBooksTruncated,
                  }
                : s
            )
          : [progress, ...prev];
        return next.slice(0, 5);
      });

      if (isRunningPhase) {
        if (progress.libraryId) {
          const libId = progress.libraryId;
          setScanningLibraryIds((prev) => {
            if (prev.has(libId)) return prev;
            const next = new Set(prev);
            next.add(libId);
            return next;
          });
        }
      } else {
        setCancellingScanRunIds((prev) => {
          if (!prev.has(progress.runId)) return prev;
          const next = new Set(prev);
          next.delete(progress.runId);
          return next;
        });
        setScanningLibraryIds((prev) => {
          if (prev.size === 0) return prev;
          if (!progress.libraryId) return new Set();
          if (!prev.has(progress.libraryId)) return prev;
          const next = new Set(prev);
          next.delete(progress.libraryId);
          return next;
        });
        void loadLibrariesRef.current();
      }
    },
    [loadLibrariesRef]
  );

  const handleBatchProgressEvent = useCallback(
    (job: BatchJob) => {
      lastBatchProgressSseAtRef.current = Date.now();
      upsertBatchJob(job);
    },
    [upsertBatchJob]
  );

  // Lightweight fallback poll ONLY while one or more embed jobs are actively running
  // and SSE is disconnected or has not delivered embed_progress recently.
  useEffect(() => {
    if (!isAdmin || !runningEmbedBookIdsKey) return;
    const id = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (liveConnectedRef.current && Date.now() - lastEmbedProgressSseAtRef.current < 1500) {
        return;
      }
      refreshRunningEmbedJobs();
    }, 1500);
    return () => window.clearInterval(id);
  }, [isAdmin, liveConnectedRef, refreshRunningEmbedJobs, runningEmbedBookIdsKey]);

  const runningServerBatchJobIdsKey = useMemo(
    () =>
      batchJobs
        .filter(
          (job) => isBatchJobRunning(job.status) && isServerBackedBatchJob(job.kind, job.jobId)
        )
        .map((job) => job.jobId)
        .sort()
        .join(','),
    [batchJobs]
  );

  // Lightweight fallback poll while server-backed batch jobs (imports, scans, etc.) are active
  // and SSE is either disconnected or has not delivered batch_progress recently.
  useEffect(() => {
    if (!runningServerBatchJobIdsKey) return;
    const id = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (liveConnectedRef.current && Date.now() - lastBatchProgressSseAtRef.current < 1500) {
        return;
      }
      refreshRunningBatchJobs();
    }, 1500);
    return () => window.clearInterval(id);
  }, [liveConnectedRef, refreshRunningBatchJobs, runningServerBatchJobIdsKey]);

  const runningScanRunIdsKey = useMemo(() => {
    const activeRunIds = scanProgressList
      .filter((s) => isScanRunning(s.phase))
      .map((s) => s.runId)
      .sort();
    const activeLibIds = Array.from(scanningLibraryIds).sort();
    return [...activeRunIds, ...activeLibIds].join(',');
  }, [scanProgressList, scanningLibraryIds]);

  // Lightweight fallback poll while library scans are active and SSE is disconnected or quiet.
  useEffect(() => {
    if (!isAdmin || !runningScanRunIdsKey) return;
    const id = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (liveConnectedRef.current && Date.now() - lastScanProgressSseAtRef.current < 2500) {
        return;
      }
      refreshRunningScans();
    }, 2500);
    return () => window.clearInterval(id);
  }, [isAdmin, liveConnectedRef, refreshRunningScans, runningScanRunIdsKey]);

  // Hydrate any in-progress batch jobs for admins on load
  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    api
      .listBatchJobs()
      .then((res) => {
        if (!active) return;
        const running = res.items.filter(
          (j) => j.status === 'running' || j.status === 'cancelling'
        );
        if (running.length > 0) {
          setBatchJobs((prev) => {
            const existingIds = new Set(prev.map((j) => j.jobId));
            return capBatchJobs([...running.filter((j) => !existingIds.has(j.jobId)), ...prev]);
          });
        }
      })
      .catch(() => {
        // ignore
      });
    return () => {
      active = false;
    };
  }, [isAdmin]);

  return {
    scanningLibraryIds,
    scanningLibraryIdsRef,
    setScanningLibraryIds,
    embedJobs,
    cancellingEmbedBookIds,
    batchJobs,
    cancellingBatchJobIds,
    scanProgressList,
    scanProgressListRef,
    setScanProgressList,
    cancellingScanRunIds,
    setCancellingScanRunIds,
    setDirectCancellingLibraryIds,
    visibleStandaloneEmbeds,
    downloadToastSummary,
    uploadToastSummary,
    activeScanProgress,
    quickScanning,
    cancellingLibraryIds,
    upsertBatchJob,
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
    handleDismissBatchJob,
    handleDismissScan,
    handleDismissDownloads,
    handleScanCompleted,
    handleScanProgressEvent,
    handleBatchProgressEvent,
  };
}

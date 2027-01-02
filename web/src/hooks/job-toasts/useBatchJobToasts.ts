import { type MutableRefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { batchApi } from '../../lib/api/batch';
import { ApiError } from '../../lib/api/client';
import { requestServerEventsReconnect } from '../../lib/events';
import { invalidateCatalogQueries } from '../../lib/query-client';
import {
  detectBatchJobSyncTransitions,
  isBatchJobPaused,
  isBatchJobRunning,
  isServerBackedBatchJob,
  mergeBatchJobUpdate,
} from '../../lib/toast-stack';
import type { BatchJob } from '../../types/api';
import type { CatalogToastSharedOptions } from './types';

const FILE_MUTATING_BATCH_KINDS = new Set<BatchJob['kind']>([
  'convert',
  'embed',
  'batch_delete',
  'recycle_restore',
  'recycle_delete',
]);

const MAX_TRACKED_BATCH_JOBS = 20;

function capBatchJobs(jobs: BatchJob[]): BatchJob[] {
  if (jobs.length <= MAX_TRACKED_BATCH_JOBS) return jobs;
  const running: BatchJob[] = [];
  const finished: BatchJob[] = [];
  for (const job of jobs) {
    if (isBatchJobRunning(job.status) || isBatchJobPaused(job.status)) {
      running.push(job);
    } else {
      finished.push(job);
    }
  }
  const remainingSlots = Math.max(0, MAX_TRACKED_BATCH_JOBS - running.length);
  return [...running, ...finished.slice(0, remainingSlots)];
}

function addIdToSet(prev: Set<string>, id: string): Set<string> {
  if (prev.has(id)) return prev;
  const next = new Set(prev);
  next.add(id);
  return next;
}

function deleteIdFromSet(prev: Set<string>, id: string): Set<string> {
  if (!prev.has(id)) return prev;
  const next = new Set(prev);
  next.delete(id);
  return next;
}

function deleteIdsFromSet(prev: Set<string>, ids: string[]): Set<string> {
  if (prev.size === 0) return prev;
  let changed = false;
  const next = new Set(prev);
  for (const id of ids) {
    if (next.delete(id)) changed = true;
  }
  return changed ? next : prev;
}

function refreshBatchJobOnConflict(
  err: unknown,
  jobId: string,
  upsertBatchJob: (job: BatchJob) => void
): void {
  if (err instanceof ApiError && err.status === 409) {
    void batchApi
      .getBatchJob(jobId)
      .then((latest) => upsertBatchJob(latest))
      .catch(() => {});
  }
}

interface UseBatchJobToastsOptions extends CatalogToastSharedOptions {
  userId: string | null;
  initialBatchJobs: BatchJob[];
  initialDismissedBatchJobIds: string[];
  refreshInboxCountRef: MutableRefObject<(options?: { force?: boolean }) => void>;
  onReleasePlayerForBookIds?: (bookIds: string[]) => Promise<void>;
}

export function useBatchJobToasts({
  userId,
  initialBatchJobs,
  initialDismissedBatchJobIds,
  liveConnectedRef,
  loadAllRef,
  loadLibrariesRef,
  refreshInboxCountRef,
  bumpRefreshKey,
  onReleasePlayerForBookIds,
}: UseBatchJobToastsOptions) {
  const [initialServerJobsHydrated, setInitialServerJobsHydrated] = useState<boolean>(
    () => !userId
  );
  const [batchJobs, setBatchJobs] = useState<BatchJob[]>(() => initialBatchJobs);
  const [dismissedBatchJobIds, setDismissedBatchJobIds] = useState<string[]>(
    () => initialDismissedBatchJobIds
  );
  const [cancellingBatchJobIds, setCancellingBatchJobIds] = useState<Set<string>>(() => new Set());
  const [pausingBatchJobIds, setPausingBatchJobIds] = useState<Set<string>>(() => new Set());
  const [resumingBatchJobIds, setResumingBatchJobIds] = useState<Set<string>>(() => new Set());
  const [retryingBatchJobIds, setRetryingBatchJobIds] = useState<Set<string>>(() => new Set());

  const batchJobsRef = useRef<BatchJob[]>(batchJobs);
  const dismissedBatchJobIdsRef = useRef<string[]>(dismissedBatchJobIds);
  const lastBatchProgressSseAtRef = useRef(0);
  const batchPollInFlightRef = useRef(false);
  const missingServerBatchJobPollsRef = useRef<Map<string, number>>(new Map());
  batchJobsRef.current = batchJobs;
  dismissedBatchJobIdsRef.current = dismissedBatchJobIds;

  const upsertBatchJob = useCallback(
    (incoming: BatchJob) => {
      const transitions = detectBatchJobSyncTransitions(batchJobsRef.current, [incoming]);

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

      if (isBatchJobRunning(incoming.status)) {
        if (isServerBackedBatchJob(incoming.kind, incoming.jobId) && !liveConnectedRef.current) {
          requestServerEventsReconnect();
        }
      } else {
        missingServerBatchJobPollsRef.current.delete(incoming.jobId);
        setCancellingBatchJobIds((prev) => deleteIdFromSet(prev, incoming.jobId));
        setPausingBatchJobIds((prev) => deleteIdFromSet(prev, incoming.jobId));
      }
      if (!isBatchJobPaused(incoming.status)) {
        setResumingBatchJobIds((prev) => deleteIdFromSet(prev, incoming.jobId));
      }

      if (transitions.shouldRefreshLibrary) {
        invalidateCatalogQueries({ includeLibraries: true });
        void loadLibrariesRef.current();
        void loadAllRef.current();
        bumpRefreshKey();
      }
      if (transitions.inboxJobFinished) {
        refreshInboxCountRef.current({ force: true });
      }
    },
    [bumpRefreshKey, liveConnectedRef, loadAllRef, loadLibrariesRef, refreshInboxCountRef]
  );

  const recordDismissedBatchJobIds = useCallback((jobIds: string[]) => {
    if (jobIds.length === 0) return;
    setDismissedBatchJobIds((prev) => {
      const existing = new Set(prev);
      let changed = false;
      const next = [...prev];
      for (const id of jobIds) {
        if (id && !existing.has(id)) {
          existing.add(id);
          next.push(id);
          changed = true;
        }
      }
      if (!changed) return prev;
      return next.slice(-100);
    });
  }, []);

  const syncServerBatchJobs = useCallback(
    (options?: { onlyIfActiveTracked?: boolean }) => {
      if (!userId) return;
      const activeTracked = batchJobsRef.current.filter(
        (j) => isBatchJobRunning(j.status) && isServerBackedBatchJob(j.kind, j.jobId)
      );
      if (options?.onlyIfActiveTracked && activeTracked.length === 0) return;
      if (batchPollInFlightRef.current) return;
      batchPollInFlightRef.current = true;

      void batchApi
        .listBatchJobs()
        .then((res) => {
          const serverDismissedIds = res.dismissedJobIds ?? [];
          if (serverDismissedIds.length > 0) {
            recordDismissedBatchJobIds(serverDismissedIds);
          }
          const dismissedSet = new Set([...dismissedBatchJobIdsRef.current, ...serverDismissedIds]);

          const returnedIds = new Set<string>();
          for (const job of res.items) {
            returnedIds.add(job.jobId);
            missingServerBatchJobPollsRef.current.delete(job.jobId);
          }

          const transitions = detectBatchJobSyncTransitions(batchJobsRef.current, res.items);

          setBatchJobs((prev) => {
            const byId = new Map<string, BatchJob>();
            for (const existing of prev) {
              const isFinishedServerJob =
                !isBatchJobRunning(existing.status) &&
                !isBatchJobPaused(existing.status) &&
                isServerBackedBatchJob(existing.kind, existing.jobId);
              if (isFinishedServerJob && dismissedSet.has(existing.jobId)) {
                continue;
              }
              byId.set(existing.jobId, existing);
            }

            for (const incoming of res.items) {
              const incomingActiveOrPaused =
                isBatchJobRunning(incoming.status) || isBatchJobPaused(incoming.status);
              if (!incomingActiveOrPaused && dismissedSet.has(incoming.jobId)) {
                continue;
              }
              const existing = byId.get(incoming.jobId);
              byId.set(
                incoming.jobId,
                existing ? mergeBatchJobUpdate(existing, incoming) : incoming
              );
            }

            const merged = Array.from(byId.values()).sort((a, b) =>
              b.startedAt.localeCompare(a.startedAt)
            );
            return capBatchJobs(merged);
          });

          if (transitions.inactiveJobIds.length > 0) {
            setCancellingBatchJobIds((prev) => deleteIdsFromSet(prev, transitions.inactiveJobIds));
            setPausingBatchJobIds((prev) => deleteIdsFromSet(prev, transitions.inactiveJobIds));
          }
          if (transitions.nonPausedJobIds.length > 0) {
            setResumingBatchJobIds((prev) => deleteIdsFromSet(prev, transitions.nonPausedJobIds));
          }

          if (transitions.shouldRefreshLibrary) {
            invalidateCatalogQueries({ includeLibraries: true });
            void loadLibrariesRef.current();
            void loadAllRef.current();
            bumpRefreshKey();
          }
          if (transitions.inboxJobFinished) {
            refreshInboxCountRef.current({ force: true });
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
          setInitialServerJobsHydrated(true);
        });
    },
    [
      bumpRefreshKey,
      loadAllRef,
      loadLibrariesRef,
      recordDismissedBatchJobIds,
      refreshInboxCountRef,
      upsertBatchJob,
      userId,
    ]
  );

  const refreshRunningBatchJobs = useCallback(() => {
    syncServerBatchJobs({ onlyIfActiveTracked: true });
  }, [syncServerBatchJobs]);

  const dismissFinishedBatchJobs = useCallback(() => {
    const finishedBatchJobs = batchJobsRef.current.filter(
      (j) => !isBatchJobRunning(j.status) && !isBatchJobPaused(j.status)
    );
    const finishedBatchJobIds = finishedBatchJobs.map((j) => j.jobId);
    const finishedServerJobIds = finishedBatchJobs
      .filter((j) => isServerBackedBatchJob(j.kind, j.jobId))
      .map((j) => j.jobId);
    if (finishedBatchJobIds.length > 0) {
      recordDismissedBatchJobIds(finishedBatchJobIds);
    }
    setBatchJobs((prev) =>
      prev.filter((j) => isBatchJobRunning(j.status) || isBatchJobPaused(j.status))
    );
    if (finishedServerJobIds.length > 0) {
      void batchApi.dismissFinishedBatchJobs(finishedServerJobIds).catch(() => {
        // Offline or transient error: local dismissal still persists
      });
    }
  }, [recordDismissedBatchJobIds]);

  const restoreBatchJobState = useCallback((nextJobs: BatchJob[], nextDismissedIds: string[]) => {
    setBatchJobs(nextJobs);
    setDismissedBatchJobIds(nextDismissedIds);
  }, []);

  const handleCancelBatchJob = useCallback(
    async (jobId: string) => {
      setCancellingBatchJobIds((prev) => addIdToSet(prev, jobId));
      try {
        const job = await batchApi.cancelBatchJob(jobId);
        upsertBatchJob(job);
        if (job.status === 'cancelled') {
          if (job.succeededCount > 0 || (job.kind === 'rescan' && job.completedBooks > 0)) {
            void loadAllRef.current();
            bumpRefreshKey();
          }
        }
      } catch (err) {
        setCancellingBatchJobIds((prev) => deleteIdFromSet(prev, jobId));
        refreshBatchJobOnConflict(err, jobId, upsertBatchJob);
      }
    },
    [bumpRefreshKey, loadAllRef, upsertBatchJob]
  );

  const handleDismissBatchJob = useCallback(
    (jobId: string) => {
      const target = batchJobsRef.current.find((j) => j.jobId === jobId);
      recordDismissedBatchJobIds([jobId]);
      setBatchJobs((prev) => prev.filter((j) => j.jobId !== jobId));
      if (!target || isServerBackedBatchJob(target.kind, target.jobId)) {
        void batchApi.dismissBatchJob(jobId).catch(() => {
          // Offline or transient error: local dismissal still persists
        });
      }
    },
    [recordDismissedBatchJobIds]
  );

  const handleRetryBatchJob = useCallback(
    async (jobId: string) => {
      setRetryingBatchJobIds((prev) => addIdToSet(prev, jobId));
      try {
        const target = batchJobsRef.current.find((j) => j.jobId === jobId);
        if (target && FILE_MUTATING_BATCH_KINDS.has(target.kind) && onReleasePlayerForBookIds) {
          const affectedBookIds = Array.from(
            new Set(
              [
                ...(target.currentBookId ? [target.currentBookId] : []),
                ...target.results.map((r) => r.bookId),
              ].filter(Boolean)
            )
          );
          if (affectedBookIds.length > 0) {
            await onReleasePlayerForBookIds(affectedBookIds);
          }
        }
        const nextJob = await batchApi.retryBatchJob(jobId);
        recordDismissedBatchJobIds([jobId]);
        setBatchJobs((prev) => prev.filter((j) => j.jobId !== jobId));
        upsertBatchJob(nextJob);
      } catch (err) {
        refreshBatchJobOnConflict(err, jobId, upsertBatchJob);
      } finally {
        setRetryingBatchJobIds((prev) => deleteIdFromSet(prev, jobId));
      }
    },
    [onReleasePlayerForBookIds, recordDismissedBatchJobIds, upsertBatchJob]
  );

  const handlePauseBatchJob = useCallback(
    async (jobId: string) => {
      setPausingBatchJobIds((prev) => addIdToSet(prev, jobId));
      try {
        const updated = await batchApi.pauseBatchJob(jobId);
        upsertBatchJob(updated);
      } catch (err) {
        refreshBatchJobOnConflict(err, jobId, upsertBatchJob);
      } finally {
        setPausingBatchJobIds((prev) => deleteIdFromSet(prev, jobId));
      }
    },
    [upsertBatchJob]
  );

  const handleResumeBatchJob = useCallback(
    async (jobId: string) => {
      setResumingBatchJobIds((prev) => addIdToSet(prev, jobId));
      try {
        const updated = await batchApi.resumeBatchJob(jobId);
        upsertBatchJob(updated);
      } catch (err) {
        refreshBatchJobOnConflict(err, jobId, upsertBatchJob);
      } finally {
        setResumingBatchJobIds((prev) => deleteIdFromSet(prev, jobId));
      }
    },
    [upsertBatchJob]
  );

  const handleBatchJobsDismissedEvent = useCallback(
    (jobIds: string[]) => {
      if (jobIds.length === 0) return;
      const dismissedSet = new Set(jobIds);
      recordDismissedBatchJobIds(jobIds);
      setBatchJobs((prev) =>
        prev.filter(
          (j) =>
            isBatchJobRunning(j.status) || isBatchJobPaused(j.status) || !dismissedSet.has(j.jobId)
        )
      );
    },
    [recordDismissedBatchJobIds]
  );

  const handleBatchProgressEvent = useCallback(
    (job: BatchJob) => {
      lastBatchProgressSseAtRef.current = Date.now();
      upsertBatchJob(job);
    },
    [upsertBatchJob]
  );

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
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (liveConnectedRef.current && Date.now() - lastBatchProgressSseAtRef.current < 12_000) {
        return;
      }
      refreshRunningBatchJobs();
    }, 3000);
    return () => window.clearInterval(id);
  }, [liveConnectedRef, refreshRunningBatchJobs, runningServerBatchJobIdsKey]);

  return {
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
  };
}

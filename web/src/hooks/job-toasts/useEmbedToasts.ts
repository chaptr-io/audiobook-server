import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { booksApi } from '../../lib/api/books';
import { invalidateCatalogQueries } from '../../lib/query-client';
import { isEmbedRunning } from '../../lib/toast-stack';
import type { EmbedJob } from '../../types/api';
import type { CatalogToastSharedOptions } from './types';

function embedListToMap(embeds: EmbedJob[]): Record<string, EmbedJob> {
  const map: Record<string, EmbedJob> = {};
  for (const job of embeds) {
    map[job.bookId] = job;
  }
  return map;
}

interface UseEmbedToastsOptions extends CatalogToastSharedOptions {
  isAdmin: boolean;
  initialEmbeds: EmbedJob[];
  onReleasePlayerForBookIds?: (bookIds: string[]) => Promise<void>;
}

export function useEmbedToasts({
  isAdmin,
  initialEmbeds,
  liveConnectedRef,
  loadAllRef,
  loadLibrariesRef,
  bumpRefreshKey,
  onReleasePlayerForBookIds,
}: UseEmbedToastsOptions) {
  const [embedJobs, setEmbedJobs] = useState<Record<string, EmbedJob>>(() =>
    embedListToMap(initialEmbeds)
  );
  const [cancellingEmbedBookIds, setCancellingEmbedBookIds] = useState<Set<string>>(
    () => new Set()
  );
  const [dismissedEmbedJobIds, setDismissedEmbedJobIds] = useState<Set<string>>(() => new Set());
  const [retryingEmbedJobIds, setRetryingEmbedJobIds] = useState<Set<string>>(() => new Set());

  const embedJobsRef = useRef<Record<string, EmbedJob>>(embedJobs);
  const lastEmbedProgressSseAtRef = useRef<number>(0);
  const embedRefreshInFlightRef = useRef<boolean>(false);
  embedJobsRef.current = embedJobs;

  const upsertEmbedJob = useCallback(
    (incoming: EmbedJob) => {
      lastEmbedProgressSseAtRef.current = Date.now();
      const prevEmbed = embedJobsRef.current[incoming.bookId];
      const transitionedToCompleted =
        prevEmbed !== undefined &&
        prevEmbed.jobId === incoming.jobId &&
        prevEmbed.status === 'running' &&
        incoming.status === 'completed';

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
      if (transitionedToCompleted) {
        invalidateCatalogQueries({ bookId: incoming.bookId, includeLibraries: true });
        void loadLibrariesRef.current();
        void loadAllRef.current();
        bumpRefreshKey();
      }
    },
    [bumpRefreshKey, loadAllRef, loadLibrariesRef]
  );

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
        booksApi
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

  const dismissFinishedEmbeds = useCallback(() => {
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
  }, [visibleStandaloneEmbeds]);

  const restoreEmbedState = useCallback((nextEmbeds: EmbedJob[]) => {
    setEmbedJobs(embedListToMap(nextEmbeds));
    setDismissedEmbedJobIds(new Set());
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
        const res = await booksApi.cancelEmbed(bookId);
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

  const handleRetryEmbed = useCallback(
    async (embed: EmbedJob) => {
      setRetryingEmbedJobIds((prev) => {
        if (prev.has(embed.jobId)) return prev;
        const next = new Set(prev);
        next.add(embed.jobId);
        return next;
      });
      try {
        if (onReleasePlayerForBookIds) {
          await onReleasePlayerForBookIds([embed.bookId]);
        }
        const nextEmbed = await booksApi.startEmbed(embed.bookId);
        setDismissedEmbedJobIds((prev) => {
          const next = new Set(prev);
          next.add(embed.jobId);
          return next;
        });
        upsertEmbedJob(nextEmbed);
      } catch {
        // Ignore transient errors; user can retry again
      } finally {
        setRetryingEmbedJobIds((prev) => {
          if (!prev.has(embed.jobId)) return prev;
          const next = new Set(prev);
          next.delete(embed.jobId);
          return next;
        });
      }
    },
    [onReleasePlayerForBookIds, upsertEmbedJob]
  );

  // Lightweight fallback poll ONLY while one or more embed jobs are actively running
  // and SSE is disconnected or has not delivered embed_progress recently.
  useEffect(() => {
    if (!isAdmin || !runningEmbedBookIdsKey) return;
    const id = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (liveConnectedRef.current && Date.now() - lastEmbedProgressSseAtRef.current < 12_000) {
        return;
      }
      refreshRunningEmbedJobs();
    }, 3000);
    return () => window.clearInterval(id);
  }, [isAdmin, liveConnectedRef, refreshRunningEmbedJobs, runningEmbedBookIdsKey]);

  return {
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
  };
}

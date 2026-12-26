import { useCallback, useMemo, useState } from 'react';
import { usePlayerState } from '../context/PlayerContext';
import { releasePlayerIfTargetingBooks } from '../context/player/release-audio-handle';
import type { BatchJob, BookSummary, Progress } from '../types/api';
import { batchApi } from './api/batch';
import { invalidateProgressQueries } from './query-client';
import type { SelectionProgressState } from './progress';

export interface UseBatchActionsOptions {
  selectedBooks: BookSummary[];
  selectionProgress: SelectionProgressState;
  batchJobs: BatchJob[];
  cancellingBatchJobIds: Set<string>;
  seriesQuickMatchJobs: Record<string, string>;
  bookQuickMatchJobs: Record<string, string>;
  upsertBatchJob: (job: BatchJob) => void;
  handleCancelBatchJob: (jobId: string) => Promise<void>;
  dismissBooksWithoutSync: (bookIds: string[]) => void;
  applyProgressUpdate: (progress: Progress) => void;
  bumpRefreshKey: () => void;
  clearSelection: () => void;
}

export function useBatchActions({
  selectedBooks,
  selectionProgress,
  batchJobs,
  cancellingBatchJobIds,
  seriesQuickMatchJobs,
  bookQuickMatchJobs,
  upsertBatchJob,
  handleCancelBatchJob,
  dismissBooksWithoutSync,
  applyProgressUpdate,
  bumpRefreshKey,
  clearSelection,
}: UseBatchActionsOptions) {
  const player = usePlayerState();
  const [batchBusyAction, setBatchBusyAction] = useState<string | null>(null);
  const [batchError, setBatchError] = useState<string | null>(null);

  const activeQuickMatchJobsById = useMemo(() => {
    const map = new Map<string, BatchJob>();
    for (const job of batchJobs) {
      if (job.kind === 'quick_match' && (job.status === 'running' || job.status === 'cancelling')) {
        map.set(job.jobId, job);
      }
    }
    return map;
  }, [batchJobs]);

  const runningQuickMatchSeriesIds = useMemo(() => {
    const activeSeries = new Set<string>();
    for (const [seriesId, jobId] of Object.entries(seriesQuickMatchJobs)) {
      if (activeQuickMatchJobsById.has(jobId)) activeSeries.add(seriesId);
    }
    return activeSeries;
  }, [activeQuickMatchJobsById, seriesQuickMatchJobs]);

  const cancellingQuickMatchSeriesIds = useMemo(() => {
    const cancelling = new Set<string>();
    for (const [seriesId, jobId] of Object.entries(seriesQuickMatchJobs)) {
      const job = activeQuickMatchJobsById.get(jobId);
      if (job && (job.status === 'cancelling' || cancellingBatchJobIds.has(jobId))) {
        cancelling.add(seriesId);
      }
    }
    return cancelling;
  }, [activeQuickMatchJobsById, cancellingBatchJobIds, seriesQuickMatchJobs]);

  const runningQuickMatchBookIds = useMemo(() => {
    const activeBooks = new Set<string>();
    for (const job of activeQuickMatchJobsById.values()) {
      if (job.currentBookId) activeBooks.add(job.currentBookId);
    }
    for (const [bId, jobId] of Object.entries(bookQuickMatchJobs)) {
      if (activeQuickMatchJobsById.has(jobId)) activeBooks.add(bId);
    }
    return activeBooks;
  }, [activeQuickMatchJobsById, bookQuickMatchJobs]);

  const cancellableQuickMatchBookIds = useMemo(() => {
    const cancellable = new Set<string>();
    for (const [bId, jobId] of Object.entries(bookQuickMatchJobs)) {
      if (activeQuickMatchJobsById.has(jobId)) cancellable.add(bId);
    }
    return cancellable;
  }, [activeQuickMatchJobsById, bookQuickMatchJobs]);

  const cancellingQuickMatchBookIds = useMemo(() => {
    const cancelling = new Set<string>();
    for (const [bId, jobId] of Object.entries(bookQuickMatchJobs)) {
      const job = activeQuickMatchJobsById.get(jobId);
      if (job && (job.status === 'cancelling' || cancellingBatchJobIds.has(jobId))) {
        cancelling.add(bId);
      }
    }
    return cancelling;
  }, [activeQuickMatchJobsById, bookQuickMatchJobs, cancellingBatchJobIds]);

  const handleCancelQuickMatchSeries = useCallback(
    (seriesId: string) => {
      const jobId = seriesQuickMatchJobs[seriesId];
      if (jobId) void handleCancelBatchJob(jobId);
    },
    [handleCancelBatchJob, seriesQuickMatchJobs]
  );

  const handleCancelQuickMatchBook = useCallback(
    (bookId: string) => {
      const jobId = bookQuickMatchJobs[bookId];
      if (jobId) void handleCancelBatchJob(jobId);
    },
    [bookQuickMatchJobs, handleCancelBatchJob]
  );

  const handleBatchProgress = async (markFinished: boolean) => {
    const ids = markFinished ? selectionProgress.unfinishedIds : selectionProgress.resettableIds;
    if (ids.length === 0) return;
    setBatchBusyAction(markFinished ? 'mark-finished' : 'reset-progress');
    setBatchError(null);
    try {
      const res = await batchApi.batchProgress(ids, markFinished);
      invalidateProgressQueries(ids);
      dismissBooksWithoutSync(ids);
      for (const item of res.items) {
        applyProgressUpdate(item);
      }
      bumpRefreshKey();
      clearSelection();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update batch progress';
      console.error('[batch] progress update failed:', err);
      setBatchError(msg);
    } finally {
      setBatchBusyAction(null);
    }
  };

  const handleBatchQuickEmbed = async () => {
    if (selectedBooks.length === 0) return;
    setBatchBusyAction('embed');
    setBatchError(null);
    try {
      const targetBookIds = selectedBooks.map((b) => b.id);
      await releasePlayerIfTargetingBooks(player, targetBookIds);
      const job = await batchApi.batchEmbed(targetBookIds, true);
      upsertBatchJob(job);
      clearSelection();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to start batch embed';
      console.error('[batch] quick embed failed:', err);
      setBatchError(msg);
    } finally {
      setBatchBusyAction(null);
    }
  };

  const isCheckingFileMetadata = useMemo(
    () =>
      batchJobs.some(
        (job) =>
          job.kind === 'check_file_metadata' &&
          (job.status === 'running' || job.status === 'cancelling')
      ),
    [batchJobs]
  );

  const handleCheckLibraryFileMetadata = useCallback(
    async (targetLibraryId: string, onlyUnchecked: boolean) => {
      setBatchError(null);
      try {
        const job = await batchApi.batchCheckFileMetadata({
          libraryId: targetLibraryId,
          onlyUnchecked,
        });
        upsertBatchJob(job);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to check library file metadata';
        console.error('[batch] check file metadata failed:', err);
        setBatchError(msg);
      }
    },
    [upsertBatchJob]
  );

  const handleSyncLibrarySidecars = useCallback(
    async (
      targetLibraryId: string,
      options: { scope: 'matched_or_analyzed' | 'matched' | 'all'; skipUpToDate: boolean }
    ): Promise<void> => {
      const job = await batchApi.batchSyncSidecars({
        libraryId: targetLibraryId,
        scope: options.scope,
        skipUpToDate: options.skipUpToDate,
      });
      upsertBatchJob(job);
    },
    [upsertBatchJob]
  );

  const handleBatchRescan = async () => {
    if (selectedBooks.length === 0) return;
    setBatchBusyAction('rescan');
    setBatchError(null);
    try {
      const job = await batchApi.batchRescan(
        selectedBooks.map((b) => b.id),
        true
      );
      upsertBatchJob(job);
      clearSelection();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to start batch rescan';
      console.error('[batch] rescan failed:', err);
      setBatchError(msg);
    } finally {
      setBatchBusyAction(null);
    }
  };

  const handleBatchDownload = async () => {
    if (selectedBooks.length === 0) return;
    setBatchBusyAction('download');
    setBatchError(null);
    try {
      await batchApi.downloadBatchZip(selectedBooks.map((b) => b.id));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to download batch archive';
      console.error('[batch] download failed:', err);
      setBatchError(msg);
    } finally {
      setBatchBusyAction(null);
    }
  };

  return {
    batchBusyAction,
    batchError,
    clearBatchError: () => setBatchError(null),
    isCheckingFileMetadata,
    runningQuickMatchSeriesIds,
    cancellingQuickMatchSeriesIds,
    runningQuickMatchBookIds,
    cancellableQuickMatchBookIds,
    cancellingQuickMatchBookIds,
    handleCancelQuickMatchSeries,
    handleCancelQuickMatchBook,
    handleBatchProgress,
    handleBatchQuickEmbed,
    handleCheckLibraryFileMetadata,
    handleSyncLibrarySidecars,
    handleBatchRescan,
    handleBatchDownload,
  };
}

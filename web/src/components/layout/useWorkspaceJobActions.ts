import { type Dispatch, type SetStateAction, useCallback, useRef, useState } from 'react';
import { adminApi } from '../../lib/api/admin';
import { browseApi } from '../../lib/api/browse';
import { ApiError } from '../../lib/api/client';
import type { DownloadToastSummary } from '../../lib/download-toast';
import { useAppQueryClient } from '../../lib/query-client';
import { queryKeys } from '../../lib/query-keys';
import type { UndoRecycleBatchStatus } from '../../lib/toast-stack';
import type { BatchJob, EmbedJob, ScanProgress, TrackedBookSummary } from '../../types/api';
import { showFeedbackSonnerToast } from '../ui/AppToaster';

interface UseWorkspaceJobActionsOptions {
  isAdmin: boolean;
  activeLibraryId: string | null;
  downloadToastSummary: DownloadToastSummary | null;
  upsertBatchJob: (job: BatchJob) => void;
  handleCancelBatchJob: (jobId: string) => Promise<void> | void;
  handleCancelScan: (runId: string) => Promise<void> | void;
  handleCancelEmbed: (bookId: string) => Promise<void> | void;
  handleRetryBatchJob: (jobId: string) => Promise<void> | void;
  handleRetryScan: (scan: ScanProgress) => Promise<void> | void;
  handleRetryEmbed: (embed: EmbedJob) => Promise<void> | void;
  cancelDownloads: (bookIds: string[]) => Promise<void> | void;
  cancelDownload: (bookId: string) => Promise<void> | void;
  downloadBook: (bookId: string) => Promise<void> | void;
  setTrackedBooks: Dispatch<SetStateAction<TrackedBookSummary[]>>;
  bumpRefreshKey: () => void;
}

export function useWorkspaceJobActions({
  isAdmin,
  activeLibraryId,
  downloadToastSummary,
  upsertBatchJob,
  handleCancelBatchJob,
  handleCancelScan,
  handleCancelEmbed,
  handleRetryBatchJob,
  handleRetryScan,
  handleRetryEmbed,
  cancelDownloads,
  cancelDownload,
  downloadBook,
  setTrackedBooks,
  bumpRefreshKey,
}: UseWorkspaceJobActionsOptions) {
  const queryClient = useAppQueryClient();
  const downloadToastSummaryRef = useRef(downloadToastSummary);
  downloadToastSummaryRef.current = downloadToastSummary;

  const handleCancelJobCallback = useCallback(
    (jobId: string) => {
      void handleCancelBatchJob(jobId);
    },
    [handleCancelBatchJob]
  );

  const handleCancelScanCallback = useCallback(
    (runId: string) => {
      void handleCancelScan(runId);
    },
    [handleCancelScan]
  );

  const handleCancelEmbedCallback = useCallback(
    (bookId: string) => {
      void handleCancelEmbed(bookId);
    },
    [handleCancelEmbed]
  );

  const handleRetryJobCallback = useCallback(
    (jobId: string) => {
      void handleRetryBatchJob(jobId);
    },
    [handleRetryBatchJob]
  );

  const handleRetryScanCallback = useCallback(
    (scan: ScanProgress) => {
      void handleRetryScan(scan);
    },
    [handleRetryScan]
  );

  const handleRetryEmbedCallback = useCallback(
    (embed: EmbedJob) => {
      void handleRetryEmbed(embed);
    },
    [handleRetryEmbed]
  );

  const handleCancelAllDownloadsCallback = useCallback(() => {
    const summary = downloadToastSummaryRef.current;
    if (!summary) return;
    void cancelDownloads(summary.activeItems.map((i) => i.bookId));
  }, [cancelDownloads]);

  const handleCancelDownloadCallback = useCallback(
    (bookId: string) => {
      void cancelDownload(bookId);
    },
    [cancelDownload]
  );

  const handleRetryDownloadCallback = useCallback(
    (bookId: string) => {
      void downloadBook(bookId);
    },
    [downloadBook]
  );

  const [undoBatchStatusById, setUndoBatchStatusById] = useState<
    Record<string, UndoRecycleBatchStatus>
  >({});

  const handleUndoRecycleBatch = useCallback(
    async (batchId: string) => {
      if (!isAdmin) return;
      setUndoBatchStatusById((prev) => (prev[batchId] ? prev : { ...prev, [batchId]: 'undoing' }));
      try {
        const job = await adminApi.startRecycleRestoreByBatch(batchId);
        upsertBatchJob(job);
        setUndoBatchStatusById((prev) => ({ ...prev, [batchId]: 'undone' }));
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          setUndoBatchStatusById((prev) => ({ ...prev, [batchId]: 'unavailable' }));
          showFeedbackSonnerToast({
            id: `undo-unavailable:${batchId}`,
            title: 'Nothing to restore',
            description: 'Items were already restored or permanently deleted from the Recycle Bin.',
            tone: 'info',
          });
        } else {
          setUndoBatchStatusById((prev) => {
            const next = { ...prev };
            delete next[batchId];
            return next;
          });
          showFeedbackSonnerToast({
            id: `undo-error:${batchId}`,
            title: 'Could not restore from Recycle Bin',
            description: err instanceof Error && err.message ? err.message : 'Please try again.',
            tone: 'error',
          });
        }
      }
    },
    [isAdmin, upsertBatchJob]
  );

  const handleUndoRecycleBatchCallback = useCallback(
    (batchId: string) => {
      void handleUndoRecycleBatch(batchId);
    },
    [handleUndoRecycleBatch]
  );

  const handleRemoveTrackedBook = useCallback(
    async (trackedBookId: string) => {
      await browseApi.deleteTrackedBook(trackedBookId);
      setTrackedBooks((prev) => prev.filter((item) => item.id !== trackedBookId));
      if (activeLibraryId) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.books.tracked(activeLibraryId) });
      }
      void queryClient.invalidateQueries({
        queryKey: queryKeys.books.trackedDetail(trackedBookId),
      });
      bumpRefreshKey();
    },
    [activeLibraryId, bumpRefreshKey, queryClient, setTrackedBooks]
  );

  return {
    handleCancelJobCallback,
    handleCancelScanCallback,
    handleCancelEmbedCallback,
    handleRetryJobCallback,
    handleRetryScanCallback,
    handleRetryEmbedCallback,
    handleCancelAllDownloadsCallback,
    handleCancelDownloadCallback,
    handleRetryDownloadCallback,
    undoBatchStatusById,
    handleUndoRecycleBatchCallback,
    handleRemoveTrackedBook,
  };
}

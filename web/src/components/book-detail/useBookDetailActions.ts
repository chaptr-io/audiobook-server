import { type MutableRefObject, useCallback, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { removeSessionDetail } from '../../lib/detail-session-cache';
import { readStoredAudibleRegion, writeStoredAudibleRegion } from '../../lib/external-links';
import { bookSessionKey } from '../../lib/queries/detail-queries';
import { invalidateProgressQueries } from '../../lib/query-client';
import type { AudibleRegion, BatchJob, BookDetail, Progress } from '../../types/api';
import type { ProgressConfirmAction } from '../batch/ProgressActionConfirmModal';

interface UseBookDetailActionsOptions {
  detail: BookDetail | null;
  isFinished: boolean;
  issuesPath: string;
  activeBookIdRef: MutableRefObject<string | undefined>;
  pendingRemovedBookIdRef: MutableRefObject<string | null>;
  analyzingLoudnessBookIds?: Set<string>;
  setDetail: (
    updater: BookDetail | null | ((prev: BookDetail | null) => BookDetail | null)
  ) => void;
  setActionError: (error: string | null) => void;
  setStatusMsg: (msg: string | null) => void;
  dismissBooksWithoutSync: (bookIds: string[]) => void;
  onProgressChanged: (progress: Progress) => void;
  onBatchJobStarted?: (job: BatchJob) => void;
  onBookPurged?: (title: string) => void;
  navigateToIssues: () => void;
}

export function useBookDetailActions({
  detail,
  isFinished,
  activeBookIdRef,
  pendingRemovedBookIdRef,
  analyzingLoudnessBookIds,
  setDetail,
  setActionError,
  setStatusMsg,
  dismissBooksWithoutSync,
  onProgressChanged,
  onBatchJobStarted,
  onBookPurged,
  navigateToIssues,
}: UseBookDetailActionsOptions) {
  const [audibleRegion, setAudibleRegion] = useState<AudibleRegion>(() =>
    readStoredAudibleRegion()
  );
  const handleAudibleRegionChange = useCallback((nextRegion: AudibleRegion) => {
    setAudibleRegion(nextRegion);
    writeStoredAudibleRegion(nextRegion);
  }, []);

  const [startingLoudness, setStartingLoudness] = useState(false);
  const [purgingBook, setPurgingBook] = useState(false);
  const [confirmPurgeOpen, setConfirmPurgeOpen] = useState(false);
  const [progressBusy, setProgressBusy] = useState<'toggle-finished' | 'reset' | null>(null);
  const [pendingProgressAction, setPendingProgressAction] = useState<ProgressConfirmAction | null>(
    null
  );

  const resetActionsUi = useCallback(() => {
    setConfirmPurgeOpen(false);
    setPendingProgressAction(null);
    setProgressBusy(null);
  }, []);

  const handleSetProgress = async (nextFinished: boolean, action: 'toggle-finished' | 'reset') => {
    if (!detail || progressBusy !== null) return;
    const targetId = detail.id;
    const lastTrack = detail.tracks[detail.tracks.length - 1];
    setProgressBusy(action);
    try {
      const nowIso = new Date().toISOString();
      const res = await api.putProgress(targetId, {
        trackId: nextFinished ? (lastTrack?.id ?? detail.progress?.trackId ?? null) : null,
        positionSec: nextFinished ? (lastTrack?.durationSec ?? 0) : 0,
        isFinished: nextFinished,
        finishedAt: nextFinished ? nowIso : null,
        creditDuration: nextFinished,
        updatedAt: nowIso,
      });
      const hasAnyReadingProgress =
        (detail.ebooks ?? []).some((e) => Boolean(e.readingProgress)) ||
        Boolean(detail.readingProgressSummary);
      const clearReading = !nextFinished && hasAnyReadingProgress;
      if (clearReading) {
        await api.deleteReadingProgress(targetId).catch(() => {});
      }
      dismissBooksWithoutSync([targetId]);
      if (activeBookIdRef.current === targetId) {
        setDetail((prev) =>
          prev?.id === targetId
            ? {
                ...prev,
                progress: res.progress,
                ...(clearReading
                  ? {
                      readingProgressSummary: null,
                      ebooks: (prev.ebooks ?? []).map((eb) => ({
                        ...eb,
                        readingProgress: null,
                      })),
                    }
                  : {}),
              }
            : prev
        );
      }
      invalidateProgressQueries([targetId]);
      onProgressChanged(res.progress);
    } catch {
      // ignore
    } finally {
      if (activeBookIdRef.current === targetId) {
        setProgressBusy(null);
      }
    }
  };

  const handleToggleFinished = () => {
    if (!detail || progressBusy !== null) return;
    setPendingProgressAction(isFinished ? 'mark-unread' : 'mark-finished');
  };

  const handleResetProgress = () => {
    if (!detail || progressBusy !== null) return;
    setPendingProgressAction('reset-progress');
  };

  const handleRefreshRating = async () => {
    if (!detail) return;
    setActionError(null);
    try {
      const job = await api.batchRefreshRatings({
        bookIds: [detail.id],
        region: audibleRegion,
      });
      onBatchJobStarted?.(job);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to start rating refresh');
    }
  };

  const handleAnalyzeLoudness = async () => {
    if (!detail || startingLoudness || analyzingLoudnessBookIds?.has(detail.id)) return;
    setStartingLoudness(true);
    setActionError(null);
    try {
      const job = await api.batchAnalyzeLoudness({
        bookIds: [detail.id],
        force: true,
      });
      onBatchJobStarted?.(job);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to start loudness analysis');
    } finally {
      setStartingLoudness(false);
    }
  };

  const confirmPurgeMissingBook = async () => {
    if (!detail?.missingAt) return;
    const targetId = detail.id;
    const targetTitle = detail.title;
    setPurgingBook(true);
    setStatusMsg(null);
    try {
      await api.pruneMissingBook(targetId);
      pendingRemovedBookIdRef.current = targetId;
      removeSessionDetail(bookSessionKey(targetId));
      onBookPurged?.(targetTitle);
      if (activeBookIdRef.current !== targetId) return;
      setConfirmPurgeOpen(false);
      navigateToIssues();
    } catch (err) {
      if (activeBookIdRef.current !== targetId) return;
      setStatusMsg(err instanceof ApiError ? err.message : 'Failed to purge audiobook');
      setConfirmPurgeOpen(false);
    } finally {
      if (activeBookIdRef.current === targetId) {
        setPurgingBook(false);
      }
    }
  };

  return {
    audibleRegion,
    handleAudibleRegionChange,
    startingLoudness,
    purgingBook,
    confirmPurgeOpen,
    setConfirmPurgeOpen,
    progressBusy,
    pendingProgressAction,
    setPendingProgressAction,
    resetActionsUi,
    handleSetProgress,
    handleToggleFinished,
    handleResetProgress,
    handleRefreshRating,
    handleAnalyzeLoudness,
    confirmPurgeMissingBook,
  };
}

import { type Dispatch, type MutableRefObject, type SetStateAction, useCallback } from 'react';
import type { LibrarySummary, ScanChangedBook, ScanProgress } from '../types/api';
import { ApiError } from './api/client';
import { librariesApi } from './api/libraries';
import { scansApi } from './api/scans';

export interface UseScanActionsOptions {
  activeLibrary: LibrarySummary | null;
  liveConnectedRef: MutableRefObject<boolean>;
  scanProgressListRef: MutableRefObject<ScanProgress[]>;
  getActiveLibraryId: () => string | null;
  reloadActiveLibrary: () => Promise<void>;
  loadLibraries: () => Promise<void>;
  bumpRefreshKey: () => void;
  setScanProgressList: Dispatch<SetStateAction<ScanProgress[]>>;
  setScanningLibraryIds: Dispatch<SetStateAction<Set<string>>>;
  setCancellingScanRunIds: Dispatch<SetStateAction<Set<string>>>;
  setDirectCancellingLibraryIds: Dispatch<SetStateAction<Set<string>>>;
}

export function useScanActions({
  activeLibrary,
  liveConnectedRef,
  scanProgressListRef,
  getActiveLibraryId,
  reloadActiveLibrary,
  loadLibraries,
  bumpRefreshKey,
  setScanProgressList,
  setScanningLibraryIds,
  setCancellingScanRunIds,
  setDirectCancellingLibraryIds,
}: UseScanActionsOptions) {
  const handleScanLibrary = useCallback(
    async (library: LibrarySummary) => {
      const useAsync = liveConnectedRef.current;
      setScanningLibraryIds((prev) => {
        const next = new Set(prev);
        next.add(library.id);
        return next;
      });
      try {
        const run = await librariesApi.scanLibrary(library.id, false, useAsync);
        if (useAsync && run.status === 'running') {
          return;
        }
        await loadLibraries();
        if (library.id === getActiveLibraryId()) {
          await reloadActiveLibrary();
        }
        bumpRefreshKey();
        const totalChanges = run.booksAdded + run.booksUpdated + run.booksMissing;
        let changedBooks: ScanChangedBook[] | undefined;
        if (totalChanges > 0) {
          try {
            const itemsRes = await scansApi.getScanRunItems(run.id);
            changedBooks = itemsRes.items;
          } catch {
            // Fall back to loading lazily on expand
          }
        }
        const completedProgress: ScanProgress = {
          runId: run.id,
          libraryId: run.libraryId ?? library.id,
          libraryName: library.name,
          phase:
            run.status === 'completed'
              ? 'completed'
              : run.status === 'cancelled'
                ? 'cancelled'
                : run.status === 'aborted'
                  ? 'aborted'
                  : 'failed',
          processedBooks: 0,
          totalBooks: 0,
          booksAdded: run.booksAdded,
          booksUpdated: run.booksUpdated,
          booksMissing: run.booksMissing,
          tracksScanned: run.tracksScanned,
          tracksSkipped: run.tracksSkipped,
          tracksMoved: run.tracksMoved,
          currentBookTitle: null,
          percent: 100,
          startedAt: run.startedAt,
          finishedAt: run.finishedAt,
          error: run.error,
          changedBooks,
          changedBooksTruncated: false,
        };
        setScanProgressList((prev) => {
          const exists = prev.some((s) => s.runId === completedProgress.runId);
          const next = exists
            ? prev.map((s) => (s.runId === completedProgress.runId ? completedProgress : s))
            : [completedProgress, ...prev];
          return next.slice(0, 5);
        });
        setScanningLibraryIds((prev) => {
          const next = new Set(prev);
          next.delete(library.id);
          return next;
        });
      } catch {
        setScanningLibraryIds((prev) => {
          const next = new Set(prev);
          next.delete(library.id);
          return next;
        });
      }
    },
    [
      bumpRefreshKey,
      getActiveLibraryId,
      liveConnectedRef,
      loadLibraries,
      reloadActiveLibrary,
      setScanProgressList,
      setScanningLibraryIds,
    ]
  );

  const handleQuickScan = async () => {
    if (!activeLibrary) return;
    await handleScanLibrary(activeLibrary);
  };

  const handleScanAllLibraries = useCallback(
    async (allLibraryIds: string[]) => {
      const useAsync = liveConnectedRef.current;
      setScanningLibraryIds((prev) => {
        const next = new Set(prev);
        for (const id of allLibraryIds) {
          next.add(id);
        }
        return next;
      });
      try {
        const run = await scansApi.triggerScan(false, undefined, useAsync);
        if (useAsync && run.status === 'running') {
          return;
        }
        await loadLibraries();
        await reloadActiveLibrary();
        bumpRefreshKey();
        const totalChanges = run.booksAdded + run.booksUpdated + run.booksMissing;
        let changedBooks: ScanChangedBook[] | undefined;
        if (totalChanges > 0) {
          try {
            const itemsRes = await scansApi.getScanRunItems(run.id);
            changedBooks = itemsRes.items;
          } catch {
            // Fall back to loading lazily on expand
          }
        }
        const completedProgress: ScanProgress = {
          runId: run.id,
          libraryId: null,
          libraryName: 'All Libraries',
          phase:
            run.status === 'completed'
              ? 'completed'
              : run.status === 'cancelled'
                ? 'cancelled'
                : run.status === 'aborted'
                  ? 'aborted'
                  : 'failed',
          processedBooks: 0,
          totalBooks: 0,
          booksAdded: run.booksAdded,
          booksUpdated: run.booksUpdated,
          booksMissing: run.booksMissing,
          tracksScanned: run.tracksScanned,
          tracksSkipped: run.tracksSkipped,
          tracksMoved: run.tracksMoved,
          currentBookTitle: null,
          percent: 100,
          startedAt: run.startedAt,
          finishedAt: run.finishedAt,
          error: run.error,
          changedBooks,
          changedBooksTruncated: false,
        };
        setScanProgressList((prev) => {
          const exists = prev.some((s) => s.runId === completedProgress.runId);
          const next = exists
            ? prev.map((s) => (s.runId === completedProgress.runId ? completedProgress : s))
            : [completedProgress, ...prev];
          return next.slice(0, 5);
        });
        setScanningLibraryIds(new Set());
      } catch {
        setScanningLibraryIds(new Set());
      }
    },
    [
      bumpRefreshKey,
      liveConnectedRef,
      loadLibraries,
      reloadActiveLibrary,
      setScanProgressList,
      setScanningLibraryIds,
    ]
  );

  const handleScanLibraries = useCallback(
    async (librariesToScan: LibrarySummary[]) => {
      await Promise.all(librariesToScan.map((lib) => handleScanLibrary(lib)));
    },
    [handleScanLibrary]
  );

  const handleCancelScan = useCallback(
    async (runId: string) => {
      setCancellingScanRunIds((prev) => {
        if (prev.has(runId)) return prev;
        const next = new Set(prev);
        next.add(runId);
        return next;
      });
      try {
        const run = await scansApi.cancelScan(runId);
        if (run.status === 'cancelled') {
          setScanProgressList((prev) =>
            prev.map((s) =>
              s.runId === run.id
                ? {
                    ...s,
                    phase: 'cancelled',
                    booksAdded: run.booksAdded,
                    booksUpdated: run.booksUpdated,
                    booksMissing: run.booksMissing,
                    tracksScanned: run.tracksScanned,
                    tracksSkipped: run.tracksSkipped,
                    tracksMoved: run.tracksMoved,
                    currentBookTitle: null,
                    finishedAt: run.finishedAt,
                    error: run.error,
                  }
                : s
            )
          );
          setScanningLibraryIds((prev) => {
            if (prev.size === 0) return prev;
            if (!run.libraryId) return new Set();
            if (!prev.has(run.libraryId)) return prev;
            const next = new Set(prev);
            next.delete(run.libraryId);
            return next;
          });
          setCancellingScanRunIds((prev) => {
            if (!prev.has(runId)) return prev;
            const next = new Set(prev);
            next.delete(runId);
            return next;
          });
          void loadLibraries();
          if (
            (run.booksAdded > 0 || run.booksUpdated > 0 || run.tracksMoved > 0) &&
            (!run.libraryId || run.libraryId === getActiveLibraryId())
          ) {
            void reloadActiveLibrary();
            bumpRefreshKey();
          }
        }
      } catch (err) {
        setCancellingScanRunIds((prev) => {
          if (!prev.has(runId)) return prev;
          const next = new Set(prev);
          next.delete(runId);
          return next;
        });
        if (err instanceof ApiError && err.status === 409) {
          void loadLibraries();
          return;
        }
      }
    },
    [
      bumpRefreshKey,
      getActiveLibraryId,
      loadLibraries,
      reloadActiveLibrary,
      setCancellingScanRunIds,
      setScanProgressList,
      setScanningLibraryIds,
    ]
  );

  const handleCancelLibraryScan = useCallback(
    async (library: LibrarySummary) => {
      const matchingRun = scanProgressListRef.current.find(
        (s) =>
          (s.phase === 'discovering' ||
            s.phase === 'scanning' ||
            s.phase === 'finalizing' ||
            s.phase === 'cancelling') &&
          (s.libraryId === library.id || s.libraryId === null)
      );
      if (matchingRun) {
        await handleCancelScan(matchingRun.runId);
        return;
      }

      setDirectCancellingLibraryIds((prev) => {
        if (prev.has(library.id)) return prev;
        const next = new Set(prev);
        next.add(library.id);
        return next;
      });
      try {
        const run = await librariesApi.cancelLibraryScan(library.id);
        if (run.status === 'cancelled') {
          setScanningLibraryIds((prev) => {
            if (prev.size === 0) return prev;
            if (!run.libraryId) return new Set();
            if (!prev.has(run.libraryId)) return prev;
            const next = new Set(prev);
            next.delete(run.libraryId);
            return next;
          });
          void loadLibraries();
          if (
            (run.booksAdded > 0 || run.booksUpdated > 0 || run.tracksMoved > 0) &&
            (!run.libraryId || run.libraryId === getActiveLibraryId())
          ) {
            void reloadActiveLibrary();
            bumpRefreshKey();
          }
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          void loadLibraries();
          return;
        }
      } finally {
        setDirectCancellingLibraryIds((prev) => {
          if (!prev.has(library.id)) return prev;
          const next = new Set(prev);
          next.delete(library.id);
          return next;
        });
      }
    },
    [
      bumpRefreshKey,
      getActiveLibraryId,
      handleCancelScan,
      loadLibraries,
      reloadActiveLibrary,
      scanProgressListRef,
      setDirectCancellingLibraryIds,
      setScanningLibraryIds,
    ]
  );

  return {
    handleScanLibrary,
    handleScanAllLibraries,
    handleScanLibraries,
    handleQuickScan,
    handleCancelScan,
    handleCancelLibraryScan,
  };
}

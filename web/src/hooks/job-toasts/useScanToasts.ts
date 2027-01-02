import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { scansApi } from '../../lib/api/scans';
import { invalidateCatalogQueries } from '../../lib/query-client';
import { isScanRunning } from '../../lib/toast-stack';
import type { LibrarySummary, ScanChangedBook, ScanProgress } from '../../types/api';
import type { CatalogToastSharedOptions } from './types';

interface UseScanToastsOptions extends CatalogToastSharedOptions {
  isAdmin: boolean;
  activeLibraryId: string | null;
  activeLibrary: LibrarySummary | null;
  libraries: LibrarySummary[];
  initialScans: ScanProgress[];
}

export function useScanToasts({
  isAdmin,
  activeLibraryId,
  activeLibrary,
  libraries,
  initialScans,
  liveConnectedRef,
  loadAllRef,
  loadLibrariesRef,
  bumpRefreshKey,
}: UseScanToastsOptions) {
  const [scanningLibraryIds, setScanningLibraryIds] = useState<Set<string>>(() => new Set());
  const [scanProgressList, setScanProgressList] = useState<ScanProgress[]>(() => initialScans);
  const [cancellingScanRunIds, setCancellingScanRunIds] = useState<Set<string>>(() => new Set());
  const [retryingScanRunIds, setRetryingScanRunIds] = useState<Set<string>>(() => new Set());
  const [directCancellingLibraryIds, setDirectCancellingLibraryIds] = useState<Set<string>>(
    () => new Set()
  );

  const scanningLibraryIdsRef = useRef<Set<string>>(scanningLibraryIds);
  const scanProgressListRef = useRef<ScanProgress[]>(scanProgressList);
  const lastScanProgressSseAtRef = useRef(0);
  const scanPollInFlightRef = useRef(false);
  scanningLibraryIdsRef.current = scanningLibraryIds;
  scanProgressListRef.current = scanProgressList;

  const refreshRunningScans = useCallback(() => {
    if (!isAdmin) return;
    const activeScans = scanProgressListRef.current.filter((s) => isScanRunning(s.phase));
    if (activeScans.length === 0 && scanningLibraryIdsRef.current.size === 0) return;
    if (scanPollInFlightRef.current) return;
    scanPollInFlightRef.current = true;

    void scansApi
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
              const libStatus = await scansApi.getScanStatus(scan.libraryId ?? undefined);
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
              // Transient fetch error (e.g. proxy 502/503) — leave scan status unchanged rather
              // than fabricating a false 100% completed state.
              return null;
            }
            return {
              runId: scan.runId,
              patch: { phase: 'completed', percent: 100 } as Partial<ScanProgress>,
            };
          })
        );

        const validUpdates = updates.filter(
          (u): u is { runId: string; patch: Partial<ScanProgress> } => u !== null
        );
        if (validUpdates.length === 0) return;

        const patchByRunId = new Map(validUpdates.map((u) => [u.runId, u.patch]));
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

        if (validUpdates.some((u) => u.patch.phase === 'completed')) {
          invalidateCatalogQueries({ includeLibraries: true });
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

  const dismissFinishedScans = useCallback(() => {
    setScanProgressList((prev) => prev.filter((s) => isScanRunning(s.phase)));
  }, []);

  const restoreScanState = useCallback((nextScans: ScanProgress[]) => {
    setScanProgressList(nextScans);
  }, []);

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
    const res = await scansApi.getScanRunItems(runId);
    setScanProgressList((prev) =>
      prev.map((s) =>
        s.runId === runId ? { ...s, changedBooks: res.items, changedBooksTruncated: false } : s
      )
    );
    return res.items;
  }, []);

  const handleRetryScan = useCallback(async (scan: ScanProgress) => {
    setRetryingScanRunIds((prev) => {
      if (prev.has(scan.runId)) return prev;
      const next = new Set(prev);
      next.add(scan.runId);
      return next;
    });
    try {
      await scansApi.triggerScan(Boolean(scan.force), scan.libraryId ?? undefined, true);
      setScanProgressList((prev) => prev.filter((s) => s.runId !== scan.runId));
    } catch {
      // Ignore transient errors; user can retry again
    } finally {
      setRetryingScanRunIds((prev) => {
        if (!prev.has(scan.runId)) return prev;
        const next = new Set(prev);
        next.delete(scan.runId);
        return next;
      });
    }
  }, []);

  const handleDismissScan = useCallback((runId: string) => {
    setScanProgressList((prev) => prev.filter((s) => s.runId !== runId));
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
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (liveConnectedRef.current && Date.now() - lastScanProgressSseAtRef.current < 12_000) {
        return;
      }
      refreshRunningScans();
    }, 4000);
    return () => window.clearInterval(id);
  }, [isAdmin, liveConnectedRef, refreshRunningScans, runningScanRunIdsKey]);

  return {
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
  };
}

import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { releaseActivePlayerIfTargetingBooks } from '../../context/player/release-audio-handle';
import { ApiError } from '../../lib/api/client';
import { inboxApi } from '../../lib/api/inbox';
import { sortInboxStagedItems } from '../../lib/inbox-helpers';
import { useAppQueryClient } from '../../lib/query-client';
import { queryKeys } from '../../lib/query-keys';
import { isBatchJobRunning } from '../../lib/toast-stack';
import type {
  AudibleRegion,
  BatchJob,
  InboxConfigResponse,
  InboxScanResponse,
  InboxStagedItem,
} from '../../types/api';
import type { InboxDeleteMode } from './InboxDeleteConfirmModal';
import type { InboxScanConfirmOptions } from './InboxScanConfirmModal';

interface UseInboxBatchLifecycleOptions {
  batchJobs: BatchJob[];
  inboxCount?: number;
  config: InboxConfigResponse | null;
  loadingConfig: boolean;
  hasInitialCachedConfig: boolean;
  regionInput: AudibleRegion;
  autoQuickMatchInput: boolean;
  analyzeLoudnessInput: boolean;
  items: InboxStagedItem[];
  itemsRef: MutableRefObject<InboxStagedItem[]>;
  setItems: Dispatch<SetStateAction<InboxStagedItem[]>>;
  scannedAt: string | null;
  setScannedAt: Dispatch<SetStateAction<string | null>>;
  setLiveInboxCount: Dispatch<SetStateAction<number>>;
  setScanError: Dispatch<SetStateAction<string | null>>;
  scanGenerationRef: MutableRefObject<number>;
  previewItemId: string | null;
  stopItemPreview: () => void;
  loadConfig: () => Promise<void>;
  runPreview: (nextItems: InboxStagedItem[]) => Promise<void>;
  cancelAndClearPendingPreview: () => void;
  flushPendingPreview: () => Promise<void>;
  onClearExpandedTracks: () => void;
  onClearSearchQuery: () => void;
  onBatchJobStarted?: (job: BatchJob) => void;
  onLibrariesChanged?: () => void;
  onInboxCountChanged?: (count?: number) => void;
}

export function useInboxBatchLifecycle({
  batchJobs,
  inboxCount,
  config,
  loadingConfig,
  hasInitialCachedConfig,
  regionInput,
  autoQuickMatchInput,
  analyzeLoudnessInput,
  items,
  itemsRef,
  setItems,
  scannedAt,
  setScannedAt,
  setLiveInboxCount,
  setScanError,
  scanGenerationRef,
  previewItemId,
  stopItemPreview,
  loadConfig,
  runPreview,
  cancelAndClearPendingPreview,
  flushPendingPreview,
  onClearExpandedTracks,
  onClearSearchQuery,
  onBatchJobStarted,
  onLibrariesChanged,
  onInboxCountChanged,
}: UseInboxBatchLifecycleOptions) {
  const queryClient = useAppQueryClient();

  const [initialLoadPending, setInitialLoadPending] = useState(!hasInitialCachedConfig);
  const [scanning, setScanning] = useState(false);
  const [scanConfirmOpen, setScanConfirmOpen] = useState(false);
  const [importConfirmOpen, setImportConfirmOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [deleteTargets, setDeleteTargets] = useState<InboxStagedItem[] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [splittingItemId, setSplittingItemId] = useState<string | null>(null);

  const splittingItemIdRef = useRef<string | null>(null);
  const preScanSnapshotRef = useRef<{
    items: InboxStagedItem[];
    scannedAt: string | null;
  } | null>(null);
  const lastClearedScanJobIdRef = useRef<string | null>(null);
  const handledJobIdsRef = useRef<Set<string>>(
    new Set(
      batchJobs
        .filter(
          (job) =>
            (job.kind === 'import' ||
              job.kind === 'inbox_scan' ||
              job.kind === 'inbox_split' ||
              job.kind === 'inbox_delete') &&
            !isBatchJobRunning(job.status)
        )
        .map((job) => job.jobId)
    )
  );
  const recoveredInitialScanRef = useRef(false);
  const initialScanResultPromiseRef = useRef<Promise<InboxScanResponse | null> | null>(null);
  const initialScanPrefetchedRef = useRef(false);

  const activeImportJob = useMemo(
    () => batchJobs.find((job) => job.kind === 'import' && isBatchJobRunning(job.status)) ?? null,
    [batchJobs]
  );

  const activeDeleteJob = useMemo(
    () =>
      batchJobs.find((job) => job.kind === 'inbox_delete' && isBatchJobRunning(job.status)) ?? null,
    [batchJobs]
  );

  const activeScanJob = useMemo(
    () =>
      batchJobs.find((job) => job.kind === 'inbox_scan' && isBatchJobRunning(job.status)) ?? null,
    [batchJobs]
  );

  const activeSplitJob = useMemo(
    () =>
      batchJobs.find((job) => job.kind === 'inbox_split' && isBatchJobRunning(job.status)) ?? null,
    [batchJobs]
  );

  const isScanning = scanning || activeScanJob !== null;
  const isImporting = importing || activeImportJob !== null;
  const isDeletingJob = deleting || activeDeleteJob !== null;
  const isSplittingJob = activeSplitJob !== null;
  const isInboxLocked = isScanning || isImporting || isDeletingJob || isSplittingJob;
  const showLockBanner =
    isImporting || isDeletingJob || isSplittingJob || (isScanning && items.length > 0);

  // Kick off cached scan result fetch in parallel with config on mount to avoid a waterfall
  useEffect(() => {
    if (!initialScanPrefetchedRef.current) {
      initialScanPrefetchedRef.current = true;
      if (!activeScanJob && !activeImportJob && !activeDeleteJob && !activeSplitJob) {
        initialScanResultPromiseRef.current = inboxApi.getInboxScanResult().catch(() => null);
      }
    }
    void loadConfig();
  }, [activeDeleteJob, activeImportJob, activeScanJob, activeSplitJob, loadConfig]);

  // Recover the latest fresh inbox scan result or auto-scan when audiobooks are waiting
  useEffect(() => {
    if (loadingConfig) return;
    if (!config?.valid || activeScanJob || activeImportJob || activeDeleteJob || activeSplitJob) {
      // Discard any pre-job prefetch promise so completing a running job cannot resurrect stale items
      initialScanResultPromiseRef.current = null;
      setInitialLoadPending(false);
      return;
    }
    if (recoveredInitialScanRef.current) {
      setInitialLoadPending(false);
      return;
    }
    recoveredInitialScanRef.current = true;
    void (async () => {
      try {
        const pendingScanPromise = initialScanResultPromiseRef.current;
        initialScanResultPromiseRef.current = null;

        let cachedScan: InboxScanResponse | null = null;
        try {
          cachedScan = pendingScanPromise
            ? await pendingScanPromise
            : await inboxApi.getInboxScanResult();
        } catch {
          cachedScan = null;
        }

        if (cachedScan) {
          setItems(sortInboxStagedItems(cachedScan.items));
          setScannedAt(cachedScan.scannedAt);
          setLiveInboxCount(cachedScan.items.length);
          onInboxCountChanged?.(cachedScan.items.length);
          setInitialLoadPending(false);
          return;
        }

        let detectedCount = inboxCount ?? 0;
        try {
          const countRes = await inboxApi.getInboxCount();
          detectedCount = countRes.count;
          setLiveInboxCount(detectedCount);
          onInboxCountChanged?.(detectedCount);
        } catch {
          // Fall back to existing inboxCount prop
        }

        if (detectedCount === 0) {
          setItems([]);
          setScannedAt(null);
          setInitialLoadPending(false);
          return;
        }

        if (detectedCount > 0) {
          setScanning(true);
          setScanError(null);
          setInitialLoadPending(false);
          try {
            const job = await inboxApi.startInboxScan({
              region: config.audibleRegion,
              autoQuickMatch: config.autoQuickMatch,
            });
            onBatchJobStarted?.(job);
          } catch (err) {
            if (!(err instanceof ApiError && err.status === 409)) {
              setScanError(err instanceof ApiError ? err.message : 'Failed to start inbox scan');
            }
          } finally {
            setScanning(false);
          }
        }
      } finally {
        setInitialLoadPending(false);
      }
    })();
  }, [
    activeDeleteJob,
    activeImportJob,
    activeScanJob,
    activeSplitJob,
    config?.audibleRegion,
    config?.autoQuickMatch,
    config?.valid,
    inboxCount,
    loadingConfig,
    onBatchJobStarted,
    onInboxCountChanged,
    setItems,
    setLiveInboxCount,
    setScanError,
    setScannedAt,
  ]);

  const clearItemsForScan = useCallback(
    (snapshotCurrent: boolean) => {
      if (
        snapshotCurrent &&
        preScanSnapshotRef.current === null &&
        (items.length > 0 || scannedAt !== null)
      ) {
        preScanSnapshotRef.current = { items, scannedAt };
      }
      scanGenerationRef.current += 1;
      cancelAndClearPendingPreview();
      if (previewItemId) {
        stopItemPreview();
      }
      setItems([]);
      setScannedAt(null);
      setScanError(null);
      onClearExpandedTracks();
      onClearSearchQuery();
    },
    [
      cancelAndClearPendingPreview,
      items,
      onClearExpandedTracks,
      onClearSearchQuery,
      previewItemId,
      scanGenerationRef,
      scannedAt,
      setItems,
      setScanError,
      setScannedAt,
      stopItemPreview,
    ]
  );

  const restorePreScanSnapshot = useCallback(() => {
    const snapshot = preScanSnapshotRef.current;
    preScanSnapshotRef.current = null;
    if (!snapshot) return;
    setItems(snapshot.items);
    setScannedAt(snapshot.scannedAt);
    setLiveInboxCount(snapshot.items.length);
  }, [setItems, setLiveInboxCount, setScannedAt]);

  // Clear stale results when an external scan starts (e.g. upload auto-scan)
  useEffect(() => {
    if (!activeScanJob) {
      lastClearedScanJobIdRef.current = null;
      return;
    }
    if (lastClearedScanJobIdRef.current === activeScanJob.jobId) return;
    lastClearedScanJobIdRef.current = activeScanJob.jobId;
    clearItemsForScan(true);
  }, [activeScanJob?.jobId, clearItemsForScan]);

  // Stream partial scan results into the UI while an inbox scan job is running
  const lastPartialFetchRef = useRef<number>(0);
  const partialFetchInFlightRef = useRef(false);
  const partialFetchAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!activeScanJob) {
      partialFetchAbortRef.current?.abort();
      partialFetchAbortRef.current = null;
      lastPartialFetchRef.current = 0;
      partialFetchInFlightRef.current = false;
      return;
    }

    const now = Date.now();
    const hasInitialSkippedResults = items.length === 0 && (activeScanJob.succeededCount ?? 0) > 0;
    if (
      partialFetchInFlightRef.current ||
      (!hasInitialSkippedResults && now - lastPartialFetchRef.current < 2500)
    ) {
      return;
    }

    lastPartialFetchRef.current = now;
    partialFetchInFlightRef.current = true;
    const jobId = activeScanJob.jobId;
    const gen = scanGenerationRef.current;
    partialFetchAbortRef.current?.abort();
    const controller = new AbortController();
    partialFetchAbortRef.current = controller;

    void inboxApi
      .getInboxScanResult(jobId, { signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted || scanGenerationRef.current !== gen) return;
        if (!res || res.items.length === 0) return;
        setItems(sortInboxStagedItems(res.items));
        setLiveInboxCount(res.items.length);
      })
      .catch(() => {
        // Partial snapshot may not be ready yet (404) — ignore until next progress tick
      })
      .finally(() => {
        if (partialFetchAbortRef.current === controller) {
          partialFetchAbortRef.current = null;
        }
        partialFetchInFlightRef.current = false;
      });
  }, [
    activeScanJob?.jobId,
    activeScanJob?.stage,
    activeScanJob?.completedBooks,
    activeScanJob?.succeededCount,
    items.length,
    scanGenerationRef,
    setItems,
    setLiveInboxCount,
  ]);

  // Handle finished inbox import, inbox delete, inbox split, and inbox scan batch jobs
  useEffect(() => {
    const normalizeRel = (p: string) =>
      p
        .replace(/\\/g, '/')
        .replace(/^\/+|\/+$/g, '')
        .toLowerCase();
    for (const job of batchJobs) {
      if (
        (job.kind !== 'import' &&
          job.kind !== 'inbox_scan' &&
          job.kind !== 'inbox_split' &&
          job.kind !== 'inbox_delete') ||
        isBatchJobRunning(job.status)
      ) {
        continue;
      }
      if (handledJobIdsRef.current.has(job.jobId)) continue;
      handledJobIdsRef.current.add(job.jobId);

      if (job.kind === 'inbox_scan') {
        if (job.status === 'completed') {
          recoveredInitialScanRef.current = true;
          initialScanResultPromiseRef.current = null;
          preScanSnapshotRef.current = null;
          scanGenerationRef.current += 1;
          void (async () => {
            try {
              const res = await inboxApi.getInboxScanResult(job.jobId);
              if (!res) {
                setScanError('Inbox scan result not found');
                return;
              }
              setItems(sortInboxStagedItems(res.items));
              setScannedAt(res.scannedAt);
              onClearExpandedTracks();
              setScanError(null);
              setLiveInboxCount(res.items.length);
              onInboxCountChanged?.(res.items.length);
            } catch (err) {
              setScanError(
                err instanceof ApiError ? err.message : 'Failed to load inbox scan results'
              );
            }
          })();
        } else if (job.status === 'failed') {
          restorePreScanSnapshot();
          setScanError(job.error ?? 'Failed to scan inbox folder');
        } else if (job.status === 'cancelled') {
          restorePreScanSnapshot();
        }
        continue;
      }

      if (job.kind === 'inbox_split') {
        setSplittingItemId(null);
        splittingItemIdRef.current = null;
        if (job.status === 'completed') {
          void (async () => {
            try {
              const res = await inboxApi.getInboxScanResult();
              if (res) {
                setItems(sortInboxStagedItems(res.items));
                setScannedAt(res.scannedAt);
                setLiveInboxCount(res.items.length);
                onInboxCountChanged?.(res.items.length);
              }
            } catch (err) {
              setScanError(
                err instanceof ApiError ? err.message : 'Failed to load split inbox items'
              );
            }
          })();
        } else if (job.status === 'failed') {
          setScanError(job.error ?? 'Failed to split inbox folder');
        }
        continue;
      }

      if (job.kind === 'inbox_delete') {
        const deletedPaths = new Set(
          job.results.filter((r) => r.status === 'succeeded').map((r) => normalizeRel(r.bookId))
        );
        if (deletedPaths.size > 0) {
          const remaining = itemsRef.current.filter(
            (it) => !deletedPaths.has(normalizeRel(it.sourceRelativePath))
          );
          itemsRef.current = remaining;
          setItems(remaining);
          setLiveInboxCount(remaining.length);
          onInboxCountChanged?.(remaining.length);
          if (remaining.length > 0) {
            void runPreview(remaining);
          }
        }
        continue;
      }

      // Import job finished: always invalidate inbox history (including all-failed runs)
      void queryClient.invalidateQueries({ queryKey: queryKeys.inbox.historyAll });
      const succeededIds = new Set(
        job.results.filter((r) => r.status === 'succeeded').map((r) => r.bookId)
      );
      if (succeededIds.size > 0) {
        const remaining = itemsRef.current.filter((it) => !succeededIds.has(it.id));
        itemsRef.current = remaining;
        setItems(remaining);
        setLiveInboxCount(remaining.length);
        onLibrariesChanged?.();
        onInboxCountChanged?.(remaining.length);
        if (remaining.length > 0) {
          void runPreview(remaining);
        }
      }
    }
  }, [
    batchJobs,
    itemsRef,
    onClearExpandedTracks,
    onInboxCountChanged,
    onLibrariesChanged,
    queryClient,
    restorePreScanSnapshot,
    runPreview,
    scanGenerationRef,
    setItems,
    setLiveInboxCount,
    setScanError,
    setScannedAt,
  ]);

  const openScanConfirmModal = useCallback(() => {
    if (isScanning || !config?.valid || isInboxLocked) return;
    setScanConfirmOpen(true);
  }, [config?.valid, isInboxLocked, isScanning]);

  const handleScanInbox = useCallback(
    async (options: InboxScanConfirmOptions) => {
      if (isScanning) return;
      setScanConfirmOpen(false);
      await flushPendingPreview();
      clearItemsForScan(true);
      setScanning(true);
      try {
        const job = await inboxApi.startInboxScan({
          region: config?.audibleRegion ?? regionInput,
          autoQuickMatch: config?.autoQuickMatch ?? autoQuickMatchInput,
          force: true,
          skipMatched: options.skipMatched,
        });
        lastClearedScanJobIdRef.current = job.jobId;
        onBatchJobStarted?.(job);
      } catch (err) {
        restorePreScanSnapshot();
        setScanError(err instanceof ApiError ? err.message : 'Failed to start inbox scan');
      } finally {
        setScanning(false);
      }
    },
    [
      autoQuickMatchInput,
      clearItemsForScan,
      config?.audibleRegion,
      config?.autoQuickMatch,
      flushPendingPreview,
      isScanning,
      onBatchJobStarted,
      regionInput,
      restorePreScanSnapshot,
      setScanError,
    ]
  );

  const handleSplitItem = useCallback(
    async (item: InboxStagedItem) => {
      if (isInboxLocked || splittingItemIdRef.current) return;
      splittingItemIdRef.current = item.id;
      setSplittingItemId(item.id);
      setScanError(null);
      try {
        const job = await inboxApi.startInboxSplit({
          sourceRelativePath: item.sourceRelativePath,
          trackRelativePaths: item.tracks.map((t) => t.sourceRelativePath),
          region: config?.audibleRegion ?? regionInput,
          autoQuickMatch: config?.autoQuickMatch ?? autoQuickMatchInput,
        });
        onBatchJobStarted?.(job);
      } catch (err) {
        splittingItemIdRef.current = null;
        setSplittingItemId(null);
        setScanError(err instanceof ApiError ? err.message : 'Failed to split inbox folder');
      }
    },
    [
      autoQuickMatchInput,
      config?.audibleRegion,
      config?.autoQuickMatch,
      isInboxLocked,
      onBatchJobStarted,
      regionInput,
      setScanError,
    ]
  );

  const handleImportSelected = useCallback(
    async (selectedReadyItems: InboxStagedItem[]) => {
      if (selectedReadyItems.length === 0 || isInboxLocked) return;
      cancelAndClearPendingPreview();
      setImporting(true);
      setScanError(null);
      try {
        const targetBookIds = selectedReadyItems
          .map((it) => it.targetBookId)
          .filter((id): id is string => Boolean(id));
        if (targetBookIds.length > 0) {
          await releaseActivePlayerIfTargetingBooks(targetBookIds);
        }
        if (previewItemId && selectedReadyItems.some((it) => it.id === previewItemId)) {
          stopItemPreview();
          await new Promise((r) => window.setTimeout(r, 150));
        }
        const job = await inboxApi.executeInboxImport(
          selectedReadyItems,
          config?.analyzeLoudness ?? analyzeLoudnessInput
        );
        onBatchJobStarted?.(job);
        setImportConfirmOpen(false);
      } catch (err) {
        setScanError(err instanceof ApiError ? err.message : 'Failed to start inbox import');
      } finally {
        setImporting(false);
      }
    },
    [
      analyzeLoudnessInput,
      cancelAndClearPendingPreview,
      config?.analyzeLoudness,
      isInboxLocked,
      onBatchJobStarted,
      previewItemId,
      setScanError,
      stopItemPreview,
    ]
  );

  const openDeleteModal = useCallback(
    (targets: InboxStagedItem[]) => {
      if (isInboxLocked || targets.length === 0) return;
      setDeleteError(null);
      setDeleteTargets(targets);
    },
    [isInboxLocked]
  );

  const handleConfirmDelete = useCallback(
    async (mode: InboxDeleteMode) => {
      if (!deleteTargets || deleteTargets.length === 0 || deleting) return;
      setDeleting(true);
      setDeleteError(null);
      try {
        const targetIds = new Set(deleteTargets.map((it) => it.id));
        if (previewItemId && targetIds.has(previewItemId)) {
          stopItemPreview();
          await new Promise((r) => window.setTimeout(r, 150));
        }
        const job = await inboxApi.startInboxDelete(
          deleteTargets.map((it) => ({
            sourceRelativePath: it.sourceRelativePath,
            sourceKind: it.sourceKind,
            title: it.title,
            author: it.authors.length > 0 ? it.authors.join(', ') : null,
            durationSec: it.durationSec,
          })),
          mode,
          deleteTargets.length > 1 ? 'Inbox batch' : undefined
        );
        onBatchJobStarted?.(job);
        setDeleteTargets(null);
      } catch (err) {
        setDeleteError(err instanceof ApiError ? err.message : 'Failed to delete from inbox');
      } finally {
        setDeleting(false);
      }
    },
    [deleteTargets, deleting, onBatchJobStarted, previewItemId, stopItemPreview]
  );

  return {
    initialLoadPending,
    activeImportJob,
    activeDeleteJob,
    activeScanJob,
    isScanning,
    isImporting,
    isDeletingJob,
    isInboxLocked,
    showLockBanner,
    scanning,
    scanConfirmOpen,
    setScanConfirmOpen,
    importConfirmOpen,
    setImportConfirmOpen,
    importing,
    deleteTargets,
    setDeleteTargets,
    deleting,
    deleteError,
    setDeleteError,
    splittingItemId,
    openScanConfirmModal,
    handleScanInbox,
    handleSplitItem,
    handleImportSelected,
    openDeleteModal,
    handleConfirmDelete,
  };
}

import {
  AlertCircle,
  AlertTriangle,
  Check,
  FolderInput,
  Inbox,
  Loader2,
  RefreshCw,
  Settings,
  Trash2,
  Upload,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { InboxHistorySection } from '../components/admin/InboxHistorySection';
import {
  InboxUploadModal,
  type PreparedInboxUploadFile,
} from '../components/admin/InboxUploadModal';
import { InboxConfigPanel } from '../components/inbox/InboxConfigPanel';
import {
  InboxDeleteConfirmModal,
  type InboxDeleteMode,
} from '../components/inbox/InboxDeleteConfirmModal';
import { InboxDirBrowserModal } from '../components/inbox/InboxDirBrowserModal';
import { InboxManualMatchModal } from '../components/inbox/InboxManualMatchModal';
import { InboxStagedItemCard } from '../components/inbox/InboxStagedItemCard';
import { useInboxAudioPreview } from '../components/inbox/useInboxAudioPreview';
import { CoverLightbox } from '../components/ui/CoverLightbox';
import { PaginationBar } from '../components/ui/PaginationBar';
import { Select } from '../components/ui/Select';
import { PageHeader } from '../components/ui/PageHeader';
import { usePlayerState } from '../context/PlayerContext';
import { ApiError, api } from '../lib/api';
import { useAppRefresh } from '../lib/app-refresh';
import { writeStoredAudibleRegion } from '../lib/external-links';
import {
  filterInboxItemsByTab,
  getInboxItemPage,
  getInboxItemTab,
  type InboxFilterTab,
  sortInboxStagedItemsByDestination,
} from '../lib/inbox-helpers';
import { buildQuickMatchProviderOptions } from '../lib/metadata-providers';
import { filterTranslatorAuthors, normalizeAuthorNames } from '../lib/quick-match-fields';
import { isBatchJobRunning } from '../lib/toast-stack';
import { useModalBackHandler } from '../lib/useModalBackHandler';
import type {
  AudibleBookMatch,
  AudibleRegion,
  BatchJob,
  CustomSearchLink,
  FilesystemBrowseResponse,
  InboxConfigResponse,
  InboxRoutingRule,
  InboxScanResponse,
  InboxStagedItem,
  LibrarySummary,
  QuickMatchProvider,
} from '../types/api';

const INBOX_PAGE_SIZE_STORAGE_KEY = 'audiobook_inbox_page_size';
const INBOX_PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;
type InboxPageSize = (typeof INBOX_PAGE_SIZE_OPTIONS)[number];

function readStoredInboxPageSize(): InboxPageSize {
  try {
    const raw = Number(localStorage.getItem(INBOX_PAGE_SIZE_STORAGE_KEY));
    if (INBOX_PAGE_SIZE_OPTIONS.includes(raw as InboxPageSize)) {
      return raw as InboxPageSize;
    }
  } catch {
    // Ignore storage errors
  }
  return 25;
}

interface CachedInboxViewState {
  items: InboxStagedItem[];
  scannedAt: string | null;
  config: InboxConfigResponse | null;
}

let cachedInboxViewState: CachedInboxViewState | null = null;

interface InboxPageProps {
  libraries: LibrarySummary[];
  batchJobs: BatchJob[];
  inboxCount?: number;
  isUploading?: boolean;
  onStartUpload?: (
    files: PreparedInboxUploadFile[],
    options: { autoScan: boolean; region?: AudibleRegion; autoQuickMatch?: boolean }
  ) => void;
  onBatchJobStarted?: (job: BatchJob) => void;
  onLibrariesChanged?: () => void;
  onInboxCountChanged?: (count?: number) => void;
}

export function InboxPage({
  libraries,
  batchJobs,
  inboxCount,
  isUploading = false,
  onStartUpload,
  onBatchJobStarted,
  onLibrariesChanged,
  onInboxCountChanged,
}: InboxPageProps) {
  const {
    customSearchLinks,
    searchLinksLayout,
    updatePreferences,
    isPlaying: isMainPlayerPlaying,
    togglePlay: toggleMainPlayerPlay,
  } = usePlayerState();
  const [linksRegionOverride, setLinksRegionOverride] = useState<AudibleRegion | null>(null);
  const handleLinksRegionChange = useCallback((nextRegion: AudibleRegion) => {
    setLinksRegionOverride(nextRegion);
    writeStoredAudibleRegion(nextRegion);
  }, []);

  const [config, setConfig] = useState<InboxConfigResponse | null>(
    () => cachedInboxViewState?.config ?? null
  );
  const [loadingConfig, setLoadingConfig] = useState(() => cachedInboxViewState?.config == null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);

  // Editable settings form state
  const [inboxPathInput, setInboxPathInput] = useState('');
  const [defaultLibraryIdInput, setDefaultLibraryIdInput] = useState('');
  const [regionInput, setRegionInput] = useState<AudibleRegion>('us');
  const [autoQuickMatchInput, setAutoQuickMatchInput] = useState(true);
  const [excludeTranslatorsInput, setExcludeTranslatorsInput] = useState(true);
  const [writeSidecarInput, setWriteSidecarInput] = useState(true);
  const [analyzeLoudnessInput, setAnalyzeLoudnessInput] = useState(true);
  const [routingRulesInput, setRoutingRulesInput] = useState<InboxRoutingRule[]>([]);
  const [savingConfig, setSavingConfig] = useState(false);
  const [configError, setConfigError] = useState<string | null>(null);

  // Server folder browser modal state
  const [browsing, setBrowsing] = useState(false);
  const [browseData, setBrowseData] = useState<FilesystemBrowseResponse | null>(null);
  const [browseLoading, setBrowseLoading] = useState(false);
  const [browseError, setBrowseError] = useState<string | null>(null);

  // Staged inbox items & scan state
  const [items, setItems] = useState<InboxStagedItem[]>(() => cachedInboxViewState?.items ?? []);
  const [scannedAt, setScannedAt] = useState<string | null>(
    () => cachedInboxViewState?.scannedAt ?? null
  );
  const [scanning, setScanning] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  // Delete confirmation modal state
  const [deleteTargets, setDeleteTargets] = useState<InboxStagedItem[] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Track rename drawers & manual path edit per item
  const [expandedTracksById, setExpandedTracksById] = useState<Set<string>>(() => new Set());
  const [highlightedItemId, setHighlightedItemId] = useState<string | null>(null);
  const [pendingJumpItemId, setPendingJumpItemId] = useState<string | null>(null);
  const highlightTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  const highlightItem = useCallback((targetItemId: string) => {
    setHighlightedItemId(targetItemId);
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedItemId((cur) => (cur === targetItemId ? null : cur));
      highlightTimerRef.current = null;
    }, 2000);
  }, []);

  // Staged audio preview playback hook
  const {
    previewItemId,
    previewPlaying,
    previewLoading,
    previewTimeSec,
    previewError,
    stopItemPreview,
    handleToggleItemPreview,
  } = useInboxAudioPreview({
    items,
    isMainPlayerPlaying,
    toggleMainPlayerPlay: () => {
      void toggleMainPlayerPlay();
    },
  });

  // Tabs & pagination state
  const [activeTab, setActiveTab] = useState<InboxFilterTab>('ready');
  const [pageSize, setPageSizeState] = useState<InboxPageSize>(readStoredInboxPageSize);
  const [currentPage, setCurrentPage] = useState(1);

  const readyItems = useMemo(() => filterInboxItemsByTab(items, 'ready'), [items]);
  const lowConfidenceItems = useMemo(() => filterInboxItemsByTab(items, 'low_confidence'), [items]);
  const conflictItems = useMemo(() => filterInboxItemsByTab(items, 'conflicts'), [items]);
  const visibleItems =
    activeTab === 'conflicts'
      ? conflictItems
      : activeTab === 'low_confidence'
        ? lowConfidenceItems
        : readyItems;

  const handleTabChange = (nextTab: InboxFilterTab) => {
    setActiveTab(nextTab);
    setCurrentPage(1);
  };

  const handlePageSizeChange = (nextSize: InboxPageSize) => {
    setPageSizeState(nextSize);
    setCurrentPage(1);
    try {
      localStorage.setItem(INBOX_PAGE_SIZE_STORAGE_KEY, String(nextSize));
    } catch {
      // Ignore storage errors
    }
  };

  const totalPages = Math.max(1, Math.ceil(visibleItems.length / pageSize));
  const clampedPage = Math.max(1, Math.min(currentPage, totalPages));
  const pagedItems = useMemo(() => {
    const start = (clampedPage - 1) * pageSize;
    return visibleItems.slice(start, start + pageSize);
  }, [visibleItems, clampedPage, pageSize]);

  const handlePageChange = (nextPage: number) => {
    setCurrentPage(nextPage);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleJumpToItem = useCallback(
    (targetItemId: string) => {
      const targetItem = items.find((it) => it.id === targetItemId);
      if (!targetItem) return;
      const targetTab = getInboxItemTab(targetItem);
      const targetList =
        targetTab === 'conflicts'
          ? conflictItems
          : targetTab === 'low_confidence'
            ? lowConfidenceItems
            : readyItems;
      const targetPage = getInboxItemPage(targetList, targetItemId, pageSize);
      if (targetPage === null) return;
      if (targetTab !== activeTab || targetPage !== clampedPage) {
        setActiveTab(targetTab);
        setCurrentPage(targetPage);
        setPendingJumpItemId(targetItemId);
        return;
      }
      const el = document.getElementById(`inbox-item-${targetItemId}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      highlightItem(targetItemId);
    },
    [
      items,
      conflictItems,
      lowConfidenceItems,
      readyItems,
      pageSize,
      activeTab,
      clampedPage,
      highlightItem,
    ]
  );

  useEffect(() => {
    if (!pendingJumpItemId) return;
    const el = document.getElementById(`inbox-item-${pendingJumpItemId}`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    highlightItem(pendingJumpItemId);
    setPendingJumpItemId(null);
  }, [pendingJumpItemId, pagedItems, highlightItem]);

  // Manual metadata search modal state
  const [matchingItem, setMatchingItem] = useState<InboxStagedItem | null>(null);
  const [matchProvider, setMatchProvider] = useState<QuickMatchProvider>('auto');
  const [matchProviderOptions, setMatchProviderOptions] = useState(() =>
    buildQuickMatchProviderOptions()
  );
  const [matchQueryTitle, setMatchQueryTitle] = useState('');
  const [matchQueryAuthor, setMatchQueryAuthor] = useState('');
  const [matchQueryAsin, setMatchQueryAsin] = useState('');
  const [matchResults, setMatchResults] = useState<AudibleBookMatch[]>([]);
  const [matchSearching, setMatchSearching] = useState(false);
  const [matchSearchError, setMatchSearchError] = useState<string | null>(null);

  // Full-size cover lightbox state
  const [coverLightbox, setCoverLightbox] = useState<{
    src: string;
    title: string;
    subtitle?: string | null;
  } | null>(null);
  const closeCoverLightbox = useCallback(() => {
    setCoverLightbox(null);
  }, []);

  const [liveInboxCount, setLiveInboxCount] = useState<number>(inboxCount ?? 0);

  useEffect(() => {
    if (typeof inboxCount === 'number') {
      setLiveInboxCount(inboxCount);
    }
  }, [inboxCount]);

  const previewTimerRef = useRef<number | null>(null);
  const pendingPreviewItemsRef = useRef<InboxStagedItem[] | null>(null);
  const handledJobIdsRef = useRef<Set<string>>(
    new Set(
      batchJobs
        .filter(
          (job) =>
            (job.kind === 'import' || job.kind === 'inbox_scan' || job.kind === 'inbox_delete') &&
            !isBatchJobRunning(job.status)
        )
        .map((job) => job.jobId)
    )
  );
  const recoveredInitialScanRef = useRef(false);

  const libraryById = useMemo(() => new Map(libraries.map((lib) => [lib.id, lib])), [libraries]);
  const libraryByIdRef = useRef(libraryById);
  libraryByIdRef.current = libraryById;

  const activeImportJob = useMemo(
    () => batchJobs.find((job) => job.kind === 'import' && isBatchJobRunning(job.status)) ?? null,
    [batchJobs]
  );

  const activeScanJob = useMemo(
    () =>
      batchJobs.find((job) => job.kind === 'inbox_scan' && isBatchJobRunning(job.status)) ?? null,
    [batchJobs]
  );

  const isScanning = scanning || activeScanJob !== null;

  useEffect(() => {
    cachedInboxViewState = { items, scannedAt, config };
  }, [items, scannedAt, config]);

  const loadConfig = useCallback(async () => {
    if (!cachedInboxViewState?.config) {
      setLoadingConfig(true);
    }
    setConfigError(null);
    try {
      const res = await api.getInboxConfig();
      setConfig(res);
      setInboxPathInput(res.inboxPath ?? '');
      setDefaultLibraryIdInput(res.defaultLibraryId ?? '');
      setRegionInput(res.audibleRegion);
      setAutoQuickMatchInput(res.autoQuickMatch);
      setExcludeTranslatorsInput(res.excludeTranslators ?? true);
      setWriteSidecarInput(res.writeSidecar);
      setAnalyzeLoudnessInput(res.analyzeLoudness ?? true);
      setRoutingRulesInput(res.routingRules ?? []);
      if (!res.valid) {
        setSettingsOpen(true);
      }
    } catch (err) {
      setConfigError(err instanceof ApiError ? err.message : 'Failed to load inbox settings');
      setSettingsOpen(true);
    } finally {
      setLoadingConfig(false);
    }
  }, []);

  // Kick off cached scan result fetch in parallel with config on mount to avoid a waterfall
  const initialScanResultPromiseRef = useRef<Promise<InboxScanResponse | null> | null>(null);
  if (initialScanResultPromiseRef.current === null) {
    initialScanResultPromiseRef.current = api.getInboxScanResult().catch(() => null);
  }

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  useAppRefresh(loadConfig);

  // Recover the latest fresh inbox scan result or auto-scan when audiobooks are waiting
  useEffect(() => {
    if (recoveredInitialScanRef.current || loadingConfig || !config?.valid) return;
    if (activeScanJob || activeImportJob) return;
    recoveredInitialScanRef.current = true;
    void (async () => {
      const pendingScanPromise = initialScanResultPromiseRef.current;
      initialScanResultPromiseRef.current = null;

      let cachedScan: InboxScanResponse | null = null;
      try {
        cachedScan = pendingScanPromise ? await pendingScanPromise : await api.getInboxScanResult();
      } catch {
        cachedScan = null;
      }

      if (cachedScan) {
        setItems(sortInboxStagedItemsByDestination(cachedScan.items, libraryByIdRef.current));
        setScannedAt(cachedScan.scannedAt);
        setLiveInboxCount(cachedScan.items.length);
        onInboxCountChanged?.(cachedScan.items.length);
        return;
      }

      let detectedCount = inboxCount ?? 0;
      try {
        const countRes = await api.getInboxCount();
        detectedCount = countRes.count;
        setLiveInboxCount(detectedCount);
        onInboxCountChanged?.(detectedCount);
      } catch {
        // Fall back to existing inboxCount prop
      }

      if (detectedCount === 0) {
        setItems([]);
        setScannedAt(null);
        return;
      }

      if (detectedCount > 0) {
        setScanning(true);
        setScanError(null);
        try {
          const job = await api.startInboxScan({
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
    })();
  }, [
    activeImportJob,
    activeScanJob,
    config?.audibleRegion,
    config?.autoQuickMatch,
    config?.valid,
    inboxCount,
    loadingConfig,
    onBatchJobStarted,
    onInboxCountChanged,
  ]);

  // Stream partial scan results into the UI while an inbox scan job is running
  const lastPartialFetchRef = useRef<number>(0);
  const partialFetchInFlightRef = useRef(false);

  useEffect(() => {
    if (!activeScanJob) {
      lastPartialFetchRef.current = 0;
      partialFetchInFlightRef.current = false;
      return;
    }

    const now = Date.now();
    if (partialFetchInFlightRef.current || now - lastPartialFetchRef.current < 900) {
      return;
    }

    lastPartialFetchRef.current = now;
    partialFetchInFlightRef.current = true;
    const jobId = activeScanJob.jobId;

    void api
      .getInboxScanResult(jobId)
      .then((res) => {
        if (!res || res.items.length === 0) return;
        setItems(sortInboxStagedItemsByDestination(res.items, libraryByIdRef.current));
        setLiveInboxCount(res.items.length);
      })
      .catch(() => {
        // Partial snapshot may not be ready yet (404) — ignore until next progress tick
      })
      .finally(() => {
        partialFetchInFlightRef.current = false;
      });
  }, [activeScanJob?.jobId, activeScanJob?.stage, activeScanJob?.completedBooks]);

  // Handle finished inbox import, inbox delete, and inbox scan batch jobs
  useEffect(() => {
    for (const job of batchJobs) {
      if (
        (job.kind !== 'import' && job.kind !== 'inbox_scan' && job.kind !== 'inbox_delete') ||
        isBatchJobRunning(job.status)
      ) {
        continue;
      }
      if (handledJobIdsRef.current.has(job.jobId)) continue;
      handledJobIdsRef.current.add(job.jobId);

      if (job.kind === 'inbox_scan') {
        if (job.status === 'completed') {
          void (async () => {
            try {
              const res = await api.getInboxScanResult(job.jobId);
              if (!res) {
                setScanError('Inbox scan result not found');
                return;
              }
              setItems(sortInboxStagedItemsByDestination(res.items, libraryByIdRef.current));
              setScannedAt(res.scannedAt);
              setExpandedTracksById(new Set());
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
          setScanError(job.error ?? 'Failed to scan inbox folder');
        }
        continue;
      }

      if (job.kind === 'inbox_delete') {
        const deletedPaths = new Set(
          job.results.filter((r) => r.status === 'succeeded').map((r) => r.bookId)
        );
        if (deletedPaths.size > 0) {
          setItems((prev) => {
            const remaining = prev.filter((it) => !deletedPaths.has(it.sourceRelativePath));
            setLiveInboxCount(remaining.length);
            onInboxCountChanged?.(remaining.length);
            return remaining;
          });
        }
        continue;
      }

      const succeededIds = new Set(
        job.results.filter((r) => r.status === 'succeeded').map((r) => r.bookId)
      );
      if (succeededIds.size > 0) {
        setItems((prev) => prev.filter((it) => !succeededIds.has(it.id)));
        setLiveInboxCount((prev) => Math.max(0, prev - succeededIds.size));
        onLibrariesChanged?.();
        onInboxCountChanged?.();
      }
    }
  }, [batchJobs, onInboxCountChanged, onLibrariesChanged]);

  useEffect(() => {
    return () => {
      if (previewTimerRef.current !== null) {
        window.clearTimeout(previewTimerRef.current);
        previewTimerRef.current = null;
      }
      const pending = pendingPreviewItemsRef.current;
      if (pending && pending.length > 0) {
        pendingPreviewItemsRef.current = null;
        void api.previewInbox(pending).catch(() => {});
      }
    };
  }, []);

  useModalBackHandler(() => setBrowsing(false), { enabled: browsing });
  useModalBackHandler(() => setMatchingItem(null), { enabled: matchingItem !== null });

  const loadDirectory = async (path?: string) => {
    setBrowseLoading(true);
    setBrowseError(null);
    try {
      const res = await api.browseFilesystem(path);
      setBrowseData(res);
    } catch (err) {
      setBrowseError(err instanceof ApiError ? err.message : 'Unable to browse directory');
    } finally {
      setBrowseLoading(false);
    }
  };

  const openFolderBrowser = () => {
    setBrowsing(true);
    void loadDirectory(inboxPathInput.trim() || undefined);
  };

  const handleSaveConfig = async (e: FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    setConfigError(null);
    try {
      const sanitizedRules = routingRulesInput
        .map((r) => ({ ...r, pattern: r.pattern.trim() }))
        .filter((r) => r.pattern.length > 0 && r.libraryId.length > 0);
      const updated = await api.updateInboxConfig({
        inboxPath: inboxPathInput.trim() || null,
        defaultLibraryId: defaultLibraryIdInput || null,
        audibleRegion: regionInput,
        autoQuickMatch: autoQuickMatchInput,
        excludeTranslators: excludeTranslatorsInput,
        writeSidecar: writeSidecarInput,
        analyzeLoudness: analyzeLoudnessInput,
        routingRules: sanitizedRules,
      });
      setConfig(updated);
      setInboxPathInput(updated.inboxPath ?? '');
      setDefaultLibraryIdInput(updated.defaultLibraryId ?? '');
      setRegionInput(updated.audibleRegion);
      setAutoQuickMatchInput(updated.autoQuickMatch);
      setExcludeTranslatorsInput(updated.excludeTranslators ?? true);
      setWriteSidecarInput(updated.writeSidecar);
      setAnalyzeLoudnessInput(updated.analyzeLoudness ?? true);
      setRoutingRulesInput(updated.routingRules ?? []);
      onInboxCountChanged?.();
      if (updated.valid) {
        setSettingsOpen(false);
      }
    } catch (err) {
      setConfigError(err instanceof ApiError ? err.message : 'Failed to save inbox settings');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleScanInbox = async () => {
    if (isScanning) return;
    setScanning(true);
    setScanError(null);
    try {
      const job = await api.startInboxScan({
        region: regionInput,
        autoQuickMatch: autoQuickMatchInput,
        force: true,
      });
      onBatchJobStarted?.(job);
    } catch (err) {
      setScanError(err instanceof ApiError ? err.message : 'Failed to start inbox scan');
    } finally {
      setScanning(false);
    }
  };

  const runPreview = useCallback(async (nextItems: InboxStagedItem[]) => {
    if (nextItems.length === 0) return;
    setPreviewing(true);
    try {
      const res = await api.previewInbox(nextItems);
      setItems(res.items);
    } catch (err) {
      setScanError(err instanceof ApiError ? err.message : 'Failed to preview inbox items');
    } finally {
      setPreviewing(false);
    }
  }, []);

  const updateItemsAndPreview = useCallback(
    (updater: (prevItems: InboxStagedItem[]) => InboxStagedItem[], debounceMs = 0) => {
      setItems((prev) => {
        const next = updater(prev);
        if (previewTimerRef.current !== null) {
          window.clearTimeout(previewTimerRef.current);
          previewTimerRef.current = null;
        }
        if (debounceMs > 0) {
          pendingPreviewItemsRef.current = next;
          previewTimerRef.current = window.setTimeout(() => {
            previewTimerRef.current = null;
            pendingPreviewItemsRef.current = null;
            void runPreview(next);
          }, debounceMs);
        } else {
          pendingPreviewItemsRef.current = null;
          void runPreview(next);
        }
        return next;
      });
    },
    [runPreview]
  );

  const updateItemAndPreview = useCallback(
    (itemId: string, updater: (item: InboxStagedItem) => InboxStagedItem, debounceMs = 0) => {
      updateItemsAndPreview(
        (prev) => prev.map((it) => (it.id === itemId ? updater(it) : it)),
        debounceMs
      );
    },
    [updateItemsAndPreview]
  );

  const selectedItems = useMemo(() => items.filter((it) => it.selected), [items]);
  const selectedReadyItems = useMemo(
    () => selectedItems.filter((it) => it.status === 'ready'),
    [selectedItems]
  );
  const lowConfidenceCount = lowConfidenceItems.length;
  const conflictCount = conflictItems.length;
  const allVisibleSelected = visibleItems.length > 0 && visibleItems.every((it) => it.selected);

  const handleToggleAll = () => {
    if (visibleItems.length === 0) return;
    const visibleIds = new Set(visibleItems.map((it) => it.id));
    const next = items.map((it) =>
      visibleIds.has(it.id) ? { ...it, selected: !allVisibleSelected } : it
    );
    setItems(next);
    void runPreview(next);
  };

  const handleBulkAssignLibrary = (libId: string) => {
    if (!libId) return;
    const lib = libraryById.get(libId);
    const defaultFolderId = lib?.folders[0]?.id ?? '';
    const next = items.map((it) =>
      it.selected
        ? {
            ...it,
            targetLibraryId: libId,
            targetFolderId: defaultFolderId,
          }
        : it
    );
    setItems(next);
    void runPreview(next);
  };

  const handleImportSelected = async () => {
    if (selectedReadyItems.length === 0 || activeImportJob) return;
    setImporting(true);
    setScanError(null);
    try {
      if (previewItemId && selectedReadyItems.some((it) => it.id === previewItemId)) {
        stopItemPreview();
        await new Promise((r) => window.setTimeout(r, 150));
      }
      const job = await api.executeInboxImport(
        selectedReadyItems,
        writeSidecarInput,
        analyzeLoudnessInput
      );
      onBatchJobStarted?.(job);
    } catch (err) {
      setScanError(err instanceof ApiError ? err.message : 'Failed to start inbox import');
    } finally {
      setImporting(false);
    }
  };

  const openAudibleSearchModal = (item: InboxStagedItem) => {
    setMatchingItem(item);
    setMatchProvider('auto');
    setMatchQueryTitle(item.title);
    setMatchQueryAuthor(item.authors[0] ?? '');
    setMatchQueryAsin(item.asin ?? '');
    setMatchResults([]);
    setMatchSearchError(null);
    void api
      .getAutoMatchSettings()
      .then((res) => {
        setMatchProviderOptions(buildQuickMatchProviderOptions(res.providers));
      })
      .catch(() => {
        // Keep default options if settings fetch fails
      });
    void runAudibleSearch(item.title, item.authors[0] ?? '', '', 'auto');
  };

  const runAudibleSearch = async (
    title: string,
    author: string,
    asin: string,
    provider: QuickMatchProvider = matchProvider
  ) => {
    if (!title.trim() && !author.trim() && !asin.trim()) return;
    setMatchSearching(true);
    setMatchSearchError(null);
    try {
      const res = await api.searchInboxAudible({
        title: title.trim() || undefined,
        author: author.trim() || undefined,
        asin: asin.trim() || undefined,
        region: regionInput,
        provider,
      });
      setMatchResults(res.items);
    } catch (err) {
      setMatchSearchError(err instanceof ApiError ? err.message : 'Metadata search failed');
    } finally {
      setMatchSearching(false);
    }
  };

  const applyAudibleMatch = (match: AudibleBookMatch) => {
    if (!matchingItem) return;
    const targetId = matchingItem.id;
    setMatchingItem(null);
    updateItemAndPreview(targetId, (item) => ({
      ...item,
      title: match.title || item.title,
      subtitle: match.subtitle,
      authors:
        match.authors.length > 0
          ? excludeTranslatorsInput
            ? filterTranslatorAuthors(normalizeAuthorNames(match.authors))
            : normalizeAuthorNames(match.authors)
          : item.authors,
      narrators: match.narrators.length > 0 ? match.narrators : item.narrators,
      series: match.seriesList[0]?.name ?? null,
      seriesIndex: match.seriesList[0]?.sequence ?? null,
      publishedYear: match.publishedYear ?? item.publishedYear,
      publishedDate: match.publishedDate ?? item.publishedDate,
      publisher: match.publisher ?? item.publisher,
      description: match.description ?? item.description,
      genres: match.genres.length > 0 ? match.genres : item.genres,
      tags: match.tags.length > 0 ? match.tags : item.tags,
      language: match.language ?? item.language,
      asin: match.asin || item.asin,
      isbn: match.isbn ?? item.isbn,
      explicit: match.explicit,
      abridged: match.abridged,
      coverUrl: match.coverUrl ?? item.coverUrl,
      matchStatus: 'manual',
      matchConfidence: 100,
      matchBreakdown: 'Manually selected match',
      matchedSource:
        !match.source || match.source === 'audible' || match.source === 'audnexus'
          ? `audible:${match.region}`
          : match.source,
      matchedMethod: 'manual',
      matchedAt: new Date().toISOString(),
    }));
  };

  const toggleTracksExpanded = (id: string) => {
    setExpandedTracksById((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  useModalBackHandler(
    () => {
      setDeleteTargets(null);
      setDeleteError(null);
    },
    {
      enabled: deleteTargets !== null,
      canClose: () => !deleting,
    }
  );

  const openDeleteModal = (targets: InboxStagedItem[]) => {
    if (targets.length === 0) return;
    setDeleteError(null);
    setDeleteTargets(targets);
  };

  const handleConfirmDelete = async (mode: InboxDeleteMode) => {
    if (!deleteTargets || deleteTargets.length === 0 || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const targetIds = new Set(deleteTargets.map((it) => it.id));
      if (previewItemId && targetIds.has(previewItemId)) {
        stopItemPreview();
        await new Promise((r) => window.setTimeout(r, 150));
      }
      const job = await api.startInboxDelete(
        deleteTargets.map((it) => ({
          sourceRelativePath: it.sourceRelativePath,
          sourceKind: it.sourceKind,
          title: it.title,
          author: it.authors.length > 0 ? it.authors.join(', ') : null,
          durationSec: it.durationSec,
        })),
        mode
      );
      onBatchJobStarted?.(job);
      setDeleteTargets(null);
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : 'Failed to delete from inbox');
    } finally {
      setDeleting(false);
    }
  };

  const handleToggleItemPreviewStable = useCallback(
    (target: InboxStagedItem) => {
      void handleToggleItemPreview(target);
    },
    [handleToggleItemPreview]
  );

  const handleOpenDeleteSingle = useCallback(
    (target: InboxStagedItem) => {
      openDeleteModal([target]);
    },
    [openDeleteModal]
  );

  const handleCustomSearchLinksChange = useCallback(
    (links: CustomSearchLink[]) => {
      updatePreferences({ customSearchLinks: links });
    },
    [updatePreferences]
  );

  return (
    <div className="space-y-4">
      {/* Page Header & Controls */}
      <PageHeader
        singleRow
        left={
          <>
            <h1 className="truncate text-lg font-bold text-stone-100">Audiobook Inbox</h1>
            {!loadingConfig && config && !config.valid && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300 ring-1 ring-amber-500/30">
                <AlertTriangle className="h-3 w-3" />
                {config.inboxPath ? 'Invalid Path' : 'Not Configured'}
              </span>
            )}
          </>
        }
        controls={
          <>
            <button
              type="button"
              onClick={() => setSettingsOpen((prev) => !prev)}
              aria-label="Configure inbox"
              title="Configure"
              className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border text-xs font-medium transition sm:w-auto sm:gap-1.5 sm:px-3 ${
                settingsOpen
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                  : 'border-stone-700 bg-stone-900 text-stone-200 hover:bg-stone-800'
              }`}
            >
              <Settings className="h-4 w-4 shrink-0 sm:h-3.5 sm:w-3.5" />
              <span className="hidden sm:inline">Configure</span>
            </button>

            {onStartUpload && (
              <button
                type="button"
                onClick={() => setUploadModalOpen(true)}
                disabled={!config?.valid || isUploading}
                aria-label={isUploading ? 'Uploading books' : 'Upload books'}
                title={isUploading ? 'Uploading…' : 'Upload Books'}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-stone-700 bg-stone-900 text-xs font-medium text-stone-200 transition hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:gap-1.5 sm:px-3"
              >
                {isUploading ? (
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-400 sm:h-3.5 sm:w-3.5" />
                ) : (
                  <Upload className="h-4 w-4 shrink-0 text-amber-400 sm:h-3.5 sm:w-3.5" />
                )}
                <span className="hidden sm:inline">
                  {isUploading ? 'Uploading…' : 'Upload Books'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleScanInbox()}
              disabled={isScanning || !config?.valid || Boolean(activeImportJob)}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-amber-500 px-2.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50 sm:px-3"
            >
              {isScanning ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5 shrink-0" />
              )}
              <span className="sm:hidden">{isScanning ? 'Scanning…' : 'Scan'}</span>
              <span className="hidden sm:inline">{isScanning ? 'Scanning…' : 'Scan Inbox'}</span>
            </button>
          </>
        }
      />

      {items.length > 0 && (
        <div className="space-y-3 rounded-2xl border border-stone-800/80 bg-stone-900/60 p-3">
          <div
            role="tablist"
            aria-label="Inbox status filter"
            className="flex flex-wrap items-center gap-1.5 border-b border-stone-800/70 pb-2.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'ready'}
              onClick={() => handleTabChange('ready')}
              className={`inline-flex items-center gap-2 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                activeTab === 'ready'
                  ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40'
                  : 'text-stone-400 hover:bg-stone-800/70 hover:text-stone-200'
              }`}
            >
              <span>Ready</span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[11px] font-medium ${
                  activeTab === 'ready'
                    ? 'bg-emerald-500/20 text-emerald-200'
                    : 'bg-stone-800 text-stone-400'
                }`}
              >
                {readyItems.length}
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'low_confidence'}
              onClick={() => handleTabChange('low_confidence')}
              className={`inline-flex items-center gap-2 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                activeTab === 'low_confidence'
                  ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/40'
                  : 'text-stone-400 hover:bg-stone-800/70 hover:text-stone-200'
              }`}
            >
              <span>Low Confidence</span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[11px] font-medium ${
                  activeTab === 'low_confidence'
                    ? 'bg-amber-500/20 text-amber-200'
                    : lowConfidenceCount > 0
                      ? 'bg-amber-500/15 text-amber-300'
                      : 'bg-stone-800 text-stone-400'
                }`}
              >
                {lowConfidenceCount}
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'conflicts'}
              onClick={() => handleTabChange('conflicts')}
              className={`inline-flex items-center gap-2 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                activeTab === 'conflicts'
                  ? 'bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/40'
                  : 'text-stone-400 hover:bg-stone-800/70 hover:text-stone-200'
              }`}
            >
              <span>Conflicts</span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[11px] font-medium ${
                  activeTab === 'conflicts'
                    ? 'bg-rose-500/20 text-rose-200'
                    : conflictCount > 0
                      ? 'bg-rose-500/15 text-rose-300'
                      : 'bg-stone-800 text-stone-400'
                }`}
              >
                {conflictCount}
              </span>
            </button>
          </div>

          <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center md:justify-between md:gap-3">
            <div className="flex items-center justify-between gap-2 md:justify-start md:gap-3">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
                <button
                  type="button"
                  onClick={handleToggleAll}
                  disabled={visibleItems.length === 0}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-2.5 text-xs font-medium text-stone-200 hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-50 md:gap-2 md:px-3"
                >
                  <Check className="h-3.5 w-3.5 text-amber-400" />
                  {allVisibleSelected ? 'Deselect All' : 'Select All'}
                </button>

                <span className="text-xs text-stone-400">
                  {selectedItems.length} selected •{' '}
                  <span className="text-emerald-400">{selectedReadyItems.length} ready</span>
                  {lowConfidenceCount > 0 && (
                    <span className="text-amber-400"> • {lowConfidenceCount} low confidence</span>
                  )}
                  {conflictCount > 0 && (
                    <span className="text-rose-400"> • {conflictCount} conflict</span>
                  )}
                  {previewing && <span className="ml-2 text-amber-400">Updating preview…</span>}
                </span>
              </div>

              {selectedItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => openDeleteModal(selectedItems)}
                  disabled={deleting || importing || isScanning || Boolean(activeImportJob)}
                  aria-label={`Delete Selected (${selectedItems.length})`}
                  title={`Delete Selected (${selectedItems.length})`}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-300 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50 md:hidden"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 md:flex-wrap md:gap-2.5">
              {libraries.length > 1 && selectedItems.length > 0 && (
                <Select
                  id="inbox-bulk-library"
                  value=""
                  placeholder="Assign library…"
                  onChange={handleBulkAssignLibrary}
                  ariaLabel="Set library for selected items"
                  variant="surface"
                  className="min-w-0 flex-1 md:flex-initial"
                  triggerClassName="h-8 rounded-xl border-stone-700 md:px-3"
                  options={libraries.map((lib) => ({ value: lib.id, label: lib.name }))}
                />
              )}

              {selectedItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => openDeleteModal(selectedItems)}
                  disabled={deleting || importing || isScanning || Boolean(activeImportJob)}
                  className="hidden h-8 items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 text-xs font-semibold text-rose-300 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50 md:inline-flex"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete Selected ({selectedItems.length})
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleImportSelected()}
                disabled={selectedReadyItems.length === 0 || importing || Boolean(activeImportJob)}
                className={`theme-accent-2-solid inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50 md:flex-initial md:gap-2 md:px-3.5 ${
                  libraries.length > 1 && selectedItems.length > 0 ? '' : 'flex-1'
                }`}
              >
                {importing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FolderInput className="h-3.5 w-3.5" />
                )}
                <span className="md:hidden">Import ({selectedReadyItems.length})</span>
                <span className="hidden md:inline">
                  Import Selected ({selectedReadyItems.length})
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {config?.inboxPath && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-stone-500">
          <span className="min-w-0 truncate font-mono">
            Inbox: <span className="text-stone-300">{config.inboxPath}</span>
          </span>
          {scannedAt && (
            <span className="shrink-0">
              Last scanned {new Date(scannedAt).toLocaleTimeString()}
            </span>
          )}
        </div>
      )}

      <InboxUploadModal
        isOpen={uploadModalOpen}
        inboxPath={config?.inboxPath ?? null}
        isUploading={isUploading}
        onClose={() => setUploadModalOpen(false)}
        onStartUpload={(files, opts) => {
          onStartUpload?.(files, {
            autoScan: opts.autoScan,
            region: regionInput,
            autoQuickMatch: autoQuickMatchInput,
          });
        }}
      />

      {settingsOpen && (
        <InboxConfigPanel
          config={config}
          libraries={libraries}
          inboxPathInput={inboxPathInput}
          defaultLibraryIdInput={defaultLibraryIdInput}
          regionInput={regionInput}
          autoQuickMatchInput={autoQuickMatchInput}
          excludeTranslatorsInput={excludeTranslatorsInput}
          writeSidecarInput={writeSidecarInput}
          analyzeLoudnessInput={analyzeLoudnessInput}
          routingRulesInput={routingRulesInput}
          savingConfig={savingConfig}
          configError={configError}
          onInboxPathChange={setInboxPathInput}
          onDefaultLibraryIdChange={setDefaultLibraryIdInput}
          onRegionChange={setRegionInput}
          onAutoQuickMatchChange={setAutoQuickMatchInput}
          onExcludeTranslatorsChange={setExcludeTranslatorsInput}
          onWriteSidecarChange={setWriteSidecarInput}
          onAnalyzeLoudnessChange={setAnalyzeLoudnessInput}
          onRoutingRulesChange={setRoutingRulesInput}
          onOpenFolderBrowser={openFolderBrowser}
          onSaveConfig={(e) => void handleSaveConfig(e)}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {scanError && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/40 px-4 py-3 text-sm text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{scanError}</span>
        </div>
      )}

      {isScanning && items.length > 0 && (
        <div className="flex items-center gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-400" />
          <div className="min-w-0 flex-1 truncate">
            <span className="font-semibold text-amber-100">Scanning inbox…</span>{' '}
            {activeScanJob?.stage ? (
              <span>
                {activeScanJob.stage}
                {activeScanJob.totalBooks > 0
                  ? ` (${activeScanJob.completedBooks}/${activeScanJob.totalBooks})`
                  : ''}
                {activeScanJob.currentBookTitle ? ` — ${activeScanJob.currentBookTitle}` : ''}
              </span>
            ) : (
              <span>Updating matches in the background…</span>
            )}
          </div>
        </div>
      )}

      {/* Empty / Scanning / Waiting State */}
      {!loadingConfig && items.length === 0 && (
        <div className="rounded-2xl border border-dashed border-stone-800 bg-stone-900/40 px-6 py-12 text-center">
          {isScanning ? (
            <>
              <Loader2 className="mx-auto h-10 w-10 animate-spin text-amber-400" />
              <h3 className="mt-3 text-base font-semibold text-stone-200">Scanning inbox…</h3>
              <p className="mx-auto mt-1 max-w-md text-sm text-stone-400">
                {activeScanJob?.stage ? (
                  <>
                    {activeScanJob.stage}
                    {activeScanJob.totalBooks > 0
                      ? ` (${activeScanJob.completedBooks}/${activeScanJob.totalBooks})`
                      : ''}
                    {activeScanJob.currentBookTitle ? ` — ${activeScanJob.currentBookTitle}` : ''}
                  </>
                ) : (
                  'Discovering audiobooks and checking metadata…'
                )}
              </p>
            </>
          ) : config?.valid && liveInboxCount > 0 ? (
            <>
              <Inbox className="mx-auto h-10 w-10 text-amber-400" />
              <h3 className="mt-3 text-base font-semibold text-stone-200">
                {liveInboxCount} audiobook{liveInboxCount === 1 ? '' : 's'} waiting in inbox
              </h3>
              <p className="mx-auto mt-1 max-w-md text-sm text-stone-400">
                Scan your inbox to probe audio tags, match on Audible, and preview library
                placement.
              </p>
              <button
                type="button"
                onClick={() => void handleScanInbox()}
                disabled={Boolean(activeImportJob)}
                className="mt-4 inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <RefreshCw className="h-4 w-4" />
                Scan Inbox
              </button>
            </>
          ) : (
            <>
              <Inbox className="mx-auto h-10 w-10 text-stone-600" />
              <h3 className="mt-3 text-base font-semibold text-stone-200">
                {scannedAt ? 'No audiobooks in inbox' : 'Ready to scan your inbox'}
              </h3>
              <p className="mx-auto mt-1 max-w-md text-sm text-stone-400">
                {config?.valid
                  ? `Drop .m4b, .mp3, .m4a, .opus, .ogg, or audio-only .mp4 audiobook files or folders into ${config.inboxPath} and click "Scan Inbox" to review and organize them.`
                  : 'Configure a valid inbox directory above to get started.'}
              </p>
            </>
          )}
        </div>
      )}

      {/* Pagination & Page Size Controls */}
      {visibleItems.length > 0 && (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center justify-between gap-2 text-xs text-stone-400 sm:justify-start">
            <div className="flex items-center gap-2">
              <label htmlFor="inbox-page-size" className="shrink-0">
                Show
              </label>
              <Select
                id="inbox-page-size"
                ariaLabel="Books per page"
                value={String(pageSize)}
                onChange={(val) => handlePageSizeChange(Number(val) as InboxPageSize)}
                options={INBOX_PAGE_SIZE_OPTIONS.map((size) => ({
                  value: String(size),
                  label: `${size} / page`,
                }))}
                size="sm"
              />
            </div>
            {totalPages === 1 && (
              <span className="text-stone-500">
                {visibleItems.length} book{visibleItems.length === 1 ? '' : 's'}
              </span>
            )}
          </div>
          {totalPages > 1 && (
            <PaginationBar
              currentPage={clampedPage}
              totalPages={totalPages}
              totalItems={visibleItems.length}
              pageSize={pageSize}
              itemLabel="books"
              onPageChange={handlePageChange}
              className="sm:flex-1"
            />
          )}
        </div>
      )}

      {/* Empty state for current tab */}
      {items.length > 0 && visibleItems.length === 0 && (
        <div className="rounded-2xl border border-dashed border-stone-800 bg-stone-900/40 px-6 py-10 text-center">
          {activeTab === 'conflicts' ? (
            <>
              <Check className="mx-auto h-8 w-8 text-emerald-400" />
              <h3 className="mt-2.5 text-sm font-semibold text-stone-200">No conflicts</h3>
              <p className="mx-auto mt-1 max-w-md text-xs text-stone-400">
                None of the audiobooks in your inbox have destination conflicts.
              </p>
              <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                {readyItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleTabChange('ready')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-900 px-3 py-1.5 text-xs font-medium text-stone-200 transition hover:bg-stone-800"
                  >
                    View Ready ({readyItems.length})
                  </button>
                )}
                {lowConfidenceCount > 0 && (
                  <button
                    type="button"
                    onClick={() => handleTabChange('low_confidence')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-300 transition hover:bg-amber-500/20"
                  >
                    View Low Confidence ({lowConfidenceCount})
                  </button>
                )}
              </div>
            </>
          ) : activeTab === 'low_confidence' ? (
            <>
              <Check className="mx-auto h-8 w-8 text-emerald-400" />
              <h3 className="mt-2.5 text-sm font-semibold text-stone-200">
                No low-confidence matches
              </h3>
              <p className="mx-auto mt-1 max-w-md text-xs text-stone-400">
                All non-conflicting audiobooks in your inbox are matched and ready to import.
              </p>
              <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                {readyItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleTabChange('ready')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-900 px-3 py-1.5 text-xs font-medium text-stone-200 transition hover:bg-stone-800"
                  >
                    View Ready ({readyItems.length})
                  </button>
                )}
                {conflictCount > 0 && (
                  <button
                    type="button"
                    onClick={() => handleTabChange('conflicts')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20"
                  >
                    View Conflicts ({conflictCount})
                  </button>
                )}
              </div>
            </>
          ) : (
            <>
              <AlertTriangle className="mx-auto h-8 w-8 text-amber-400" />
              <h3 className="mt-2.5 text-sm font-semibold text-stone-200">No ready audiobooks</h3>
              <p className="mx-auto mt-1 max-w-md text-xs text-stone-400">
                Review low-confidence matches or resolve conflicts before importing.
              </p>
              <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                {lowConfidenceCount > 0 && (
                  <button
                    type="button"
                    onClick={() => handleTabChange('low_confidence')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-300 transition hover:bg-amber-500/20"
                  >
                    View Low Confidence ({lowConfidenceCount})
                  </button>
                )}
                {conflictCount > 0 && (
                  <button
                    type="button"
                    onClick={() => handleTabChange('conflicts')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20"
                  >
                    View Conflicts ({conflictCount})
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* Staged Review Cards */}
      <div className="space-y-4">
        {pagedItems.map((item) => (
          <InboxStagedItemCard
            key={item.id}
            item={item}
            allItems={items}
            libraries={libraries}
            libraryById={libraryById}
            inboxPath={config?.inboxPath}
            defaultAudibleRegion={config?.audibleRegion}
            linksRegionOverride={linksRegionOverride}
            customSearchLinks={customSearchLinks}
            searchLinksLayout={searchLinksLayout}
            tracksExpanded={expandedTracksById.has(item.id)}
            previewItemId={previewItemId}
            previewPlaying={previewPlaying}
            previewLoading={previewLoading}
            previewTimeSec={item.id === previewItemId ? previewTimeSec : 0}
            previewError={previewError}
            disableDelete={deleting || importing || isScanning || Boolean(activeImportJob)}
            isHighlighted={highlightedItemId === item.id}
            onJumpToItem={handleJumpToItem}
            onUpdateItemAndPreview={updateItemAndPreview}
            onUpdateItemsAndPreview={updateItemsAndPreview}
            onToggleTracksExpanded={toggleTracksExpanded}
            onToggleItemPreview={handleToggleItemPreviewStable}
            onOpenAudibleSearchModal={openAudibleSearchModal}
            onOpenDeleteModal={handleOpenDeleteSingle}
            onOpenCoverLightbox={setCoverLightbox}
            onLinksRegionChange={handleLinksRegionChange}
            onCustomSearchLinksChange={handleCustomSearchLinksChange}
          />
        ))}
      </div>

      {visibleItems.length > 0 && totalPages > 1 && (
        <PaginationBar
          currentPage={clampedPage}
          totalPages={totalPages}
          totalItems={visibleItems.length}
          pageSize={pageSize}
          itemLabel="books"
          onPageChange={handlePageChange}
        />
      )}

      {browsing && (
        <InboxDirBrowserModal
          browseData={browseData}
          browseLoading={browseLoading}
          browseError={browseError}
          onLoadDirectory={(dirPath) => void loadDirectory(dirPath)}
          onSelectFolder={(dirPath) => {
            setInboxPathInput(dirPath);
            setBrowsing(false);
          }}
          onClose={() => setBrowsing(false)}
        />
      )}

      {matchingItem && (
        <InboxManualMatchModal
          matchingItem={matchingItem}
          matchProvider={matchProvider}
          providerOptions={matchProviderOptions}
          matchQueryTitle={matchQueryTitle}
          matchQueryAuthor={matchQueryAuthor}
          matchQueryAsin={matchQueryAsin}
          matchSearching={matchSearching}
          matchSearchError={matchSearchError}
          matchResults={matchResults}
          onProviderChange={(nextProvider) => {
            setMatchProvider(nextProvider);
            void runAudibleSearch(matchQueryTitle, matchQueryAuthor, matchQueryAsin, nextProvider);
          }}
          onTitleChange={setMatchQueryTitle}
          onAuthorChange={setMatchQueryAuthor}
          onAsinChange={setMatchQueryAsin}
          onSearch={() =>
            void runAudibleSearch(matchQueryTitle, matchQueryAuthor, matchQueryAsin, matchProvider)
          }
          onApplyMatch={applyAudibleMatch}
          onPreviewCover={setCoverLightbox}
          onClose={() => setMatchingItem(null)}
        />
      )}

      {coverLightbox && (
        <CoverLightbox
          src={coverLightbox.src}
          title={coverLightbox.title}
          subtitle={coverLightbox.subtitle}
          onClose={closeCoverLightbox}
        />
      )}

      {deleteTargets && (
        <InboxDeleteConfirmModal
          targets={deleteTargets}
          deleting={deleting}
          deleteError={deleteError}
          onConfirm={(mode) => void handleConfirmDelete(mode)}
          onClose={() => {
            setDeleteTargets(null);
            setDeleteError(null);
          }}
        />
      )}

      <InboxHistorySection />
    </div>
  );
}

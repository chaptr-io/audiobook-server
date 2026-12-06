import { ClearableInput } from '../components/ui/ClearableInput';
import { CoverLightbox } from '../components/ui/CoverLightbox';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileAudio,
  Folder,
  FolderInput,
  FolderOpen,
  Inbox,
  Info,
  Loader2,
  Maximize2,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { BookExternalLinksMenu } from '../components/library/BookExternalLinksMenu';
import {
  InboxUploadModal,
  type PreparedInboxUploadFile,
} from '../components/admin/InboxUploadModal';
import { InboxHistorySection } from '../components/admin/InboxHistorySection';
import { usePlayerState } from '../context/PlayerContext';
import { api, ApiError } from '../lib/api';
import { writeStoredAudibleRegion } from '../lib/external-links';
import { formatBytes, formatClock, formatDuration } from '../lib/format';
import { isBatchJobRunning } from '../lib/toast-stack';
import { useModalBackHandler } from '../lib/useModalBackHandler';
import {
  applySeriesEditToItems,
  AUDIBLE_REGION_LABELS,
  findSameSeriesItemIds,
  getInboxPreviewTrackPath,
  getSourceDisplayInfo,
  getSuggestionBadgeClass,
  resolveInboxAudibleRegion,
  ROUTING_RULE_FIELD_LABELS,
  sortInboxStagedItemsByDestination,
} from '../lib/inbox-helpers';
import {
  InboxDeleteConfirmModal,
  type InboxDeleteMode,
} from '../components/inbox/InboxDeleteConfirmModal';
import { InboxDirBrowserModal } from '../components/inbox/InboxDirBrowserModal';
import { InboxManualMatchModal } from '../components/inbox/InboxManualMatchModal';
import type {
  AudibleBookMatch,
  AudibleRegion,
  BatchJob,
  FilesystemBrowseResponse,
  InboxConfigResponse,
  InboxRoutingRule,
  InboxRoutingRuleField,
  InboxStagedItem,
  LibrarySummary,
} from '../types/api';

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
    updatePreferences,
    isPlaying: isMainPlayerPlaying,
    togglePlay: toggleMainPlayerPlay,
  } = usePlayerState();
  const [linksRegionOverride, setLinksRegionOverride] = useState<AudibleRegion | null>(null);
  const handleLinksRegionChange = useCallback((nextRegion: AudibleRegion) => {
    setLinksRegionOverride(nextRegion);
    writeStoredAudibleRegion(nextRegion);
  }, []);

  const [config, setConfig] = useState<InboxConfigResponse | null>(null);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);

  // Editable settings form state
  const [inboxPathInput, setInboxPathInput] = useState('');
  const [defaultLibraryIdInput, setDefaultLibraryIdInput] = useState('');
  const [regionInput, setRegionInput] = useState<AudibleRegion>('us');
  const [autoQuickMatchInput, setAutoQuickMatchInput] = useState(true);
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
  const [items, setItems] = useState<InboxStagedItem[]>([]);
  const [scannedAt, setScannedAt] = useState<string | null>(null);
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
  const [editingPathById, setEditingPathById] = useState<Set<string>>(() => new Set());

  // Series edit sync session (captured on focus so sibling books stay linked even if cleared)
  const [seriesEditSession, setSeriesEditSession] = useState<{
    itemId: string;
    linkedIds: string[];
    syncAll: boolean;
  } | null>(null);

  // Staged audio preview playback state
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const [previewItemId, setPreviewItemId] = useState<string | null>(null);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewTimeSec, setPreviewTimeSec] = useState(0);
  const [previewError, setPreviewError] = useState<{ itemId: string; message: string } | null>(null);

  // Audible manual search modal state
  const [matchingItem, setMatchingItem] = useState<InboxStagedItem | null>(null);
  const [matchQueryTitle, setMatchQueryTitle] = useState('');
  const [matchQueryAuthor, setMatchQueryAuthor] = useState('');
  const [matchQueryAsin, setMatchQueryAsin] = useState('');
  const [matchResults, setMatchResults] = useState<AudibleBookMatch[]>([]);
  const [matchSearching, setMatchSearching] = useState(false);
  const [matchSearchError, setMatchSearchError] = useState<string | null>(null);

  const [showRoutingHelp, setShowRoutingHelp] = useState(false);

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
  const handledJobIdsRef = useRef<Set<string>>(
    new Set(
      batchJobs
        .filter(
          (job) =>
            (job.kind === 'import' || job.kind === 'inbox_scan') && !isBatchJobRunning(job.status)
        )
        .map((job) => job.jobId)
    )
  );
  const recoveredInitialScanRef = useRef(false);

  const libraryById = useMemo(
    () => new Map(libraries.map((lib) => [lib.id, lib])),
    [libraries]
  );
  const libraryByIdRef = useRef(libraryById);
  libraryByIdRef.current = libraryById;

  const activeImportJob = useMemo(
    () =>
      batchJobs.find((job) => job.kind === 'import' && isBatchJobRunning(job.status)) ?? null,
    [batchJobs]
  );

  const activeScanJob = useMemo(
    () =>
      batchJobs.find((job) => job.kind === 'inbox_scan' && isBatchJobRunning(job.status)) ?? null,
    [batchJobs]
  );

  const isScanning = scanning || activeScanJob !== null;

  const loadConfig = useCallback(async () => {
    setLoadingConfig(true);
    setConfigError(null);
    try {
      const res = await api.getInboxConfig();
      setConfig(res);
      setInboxPathInput(res.inboxPath ?? '');
      setDefaultLibraryIdInput(res.defaultLibraryId ?? '');
      setRegionInput(res.audibleRegion);
      setAutoQuickMatchInput(res.autoQuickMatch);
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

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  // Recover the latest fresh inbox scan result or auto-scan when audiobooks are waiting
  useEffect(() => {
    if (recoveredInitialScanRef.current || loadingConfig || !config?.valid) return;
    if (items.length > 0 || scannedAt !== null || activeScanJob || activeImportJob) return;
    recoveredInitialScanRef.current = true;
    void (async () => {
      const [countOutcome, scanOutcome] = await Promise.allSettled([
        api.getInboxCount(),
        api.getInboxScanResult(),
      ]);

      const detectedCount =
        countOutcome.status === 'fulfilled' ? countOutcome.value.count : (inboxCount ?? 0);
      if (countOutcome.status === 'fulfilled') {
        setLiveInboxCount(detectedCount);
        onInboxCountChanged?.(detectedCount);
      }

      if (scanOutcome.status === 'fulfilled') {
        setItems(
          sortInboxStagedItemsByDestination(scanOutcome.value.items, libraryByIdRef.current)
        );
        setScannedAt(scanOutcome.value.scannedAt);
        setLiveInboxCount(scanOutcome.value.items.length);
        onInboxCountChanged?.(scanOutcome.value.items.length);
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
    items.length,
    loadingConfig,
    onBatchJobStarted,
    onInboxCountChanged,
    scannedAt,
  ]);

  // Handle finished inbox import and inbox scan batch jobs
  useEffect(() => {
    for (const job of batchJobs) {
      if ((job.kind !== 'import' && job.kind !== 'inbox_scan') || isBatchJobRunning(job.status)) {
        continue;
      }
      if (handledJobIdsRef.current.has(job.jobId)) continue;
      handledJobIdsRef.current.add(job.jobId);

      if (job.kind === 'inbox_scan') {
        if (job.status === 'completed') {
          void (async () => {
            try {
              const res = await api.getInboxScanResult(job.jobId);
              setItems(sortInboxStagedItemsByDestination(res.items, libraryByIdRef.current));
              setScannedAt(res.scannedAt);
              setExpandedTracksById(new Set());
              setEditingPathById(new Set());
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

  const handleAddRoutingRule = () => {
    const firstLibId = libraries[0]?.id ?? '';
    if (!firstLibId) return;
    const id =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `rule-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setRoutingRulesInput((prev) => [
      ...prev,
      { id, libraryId: firstLibId, field: 'genre', pattern: '', enabled: true },
    ]);
  };

  const handleMoveRoutingRule = (index: number, delta: -1 | 1) => {
    setRoutingRulesInput((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      if (moved) next.splice(target, 0, moved);
      return next;
    });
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
        writeSidecar: writeSidecarInput,
        analyzeLoudness: analyzeLoudnessInput,
        routingRules: sanitizedRules,
      });
      setConfig(updated);
      setInboxPathInput(updated.inboxPath ?? '');
      setDefaultLibraryIdInput(updated.defaultLibraryId ?? '');
      setRegionInput(updated.audibleRegion);
      setAutoQuickMatchInput(updated.autoQuickMatch);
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
    } catch {
      // Handled by UI state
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
          previewTimerRef.current = window.setTimeout(() => {
            previewTimerRef.current = null;
            void runPreview(next);
          }, debounceMs);
        } else {
          void runPreview(next);
        }
        return next;
      });
    },
    [runPreview]
  );

  const updateItemAndPreview = useCallback(
    (
      itemId: string,
      updater: (item: InboxStagedItem) => InboxStagedItem,
      debounceMs = 0
    ) => {
      updateItemsAndPreview(
        (prev) => prev.map((it) => (it.id === itemId ? updater(it) : it)),
        debounceMs
      );
    },
    [updateItemsAndPreview]
  );

  const stopItemPreview = useCallback(() => {
    const audio = previewAudioRef.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    setPreviewItemId(null);
    setPreviewPlaying(false);
    setPreviewLoading(false);
    setPreviewTimeSec(0);
  }, []);

  useEffect(() => {
    return () => {
      stopItemPreview();
    };
  }, [stopItemPreview]);

  useEffect(() => {
    if (previewItemId && !items.some((it) => it.id === previewItemId)) {
      stopItemPreview();
    }
  }, [items, previewItemId, stopItemPreview]);

  const handleToggleItemPreview = useCallback(
    async (item: InboxStagedItem) => {
      const trackPath = getInboxPreviewTrackPath(item);
      if (!trackPath) return;

      let audio = previewAudioRef.current;
      if (!audio) {
        audio = new Audio();
        audio.preload = 'metadata';
        audio.addEventListener('playing', () => {
          setPreviewPlaying(true);
          setPreviewLoading(false);
        });
        audio.addEventListener('pause', () => {
          setPreviewPlaying(false);
          setPreviewLoading(false);
        });
        audio.addEventListener('waiting', () => {
          setPreviewLoading(true);
        });
        audio.addEventListener('timeupdate', () => {
          setPreviewTimeSec(audio?.currentTime ?? 0);
        });
        audio.addEventListener('ended', () => {
          setPreviewPlaying(false);
          setPreviewLoading(false);
          setPreviewTimeSec(0);
        });
        audio.addEventListener('error', () => {
          setPreviewPlaying(false);
          setPreviewLoading(false);
          setPreviewError((prev) => ({
            itemId: prev?.itemId ?? item.id,
            message: 'Unable to play audio preview',
          }));
        });
        previewAudioRef.current = audio;
      }

      if (previewItemId === item.id) {
        if (!audio.paused) {
          audio.pause();
          return;
        }
        if (isMainPlayerPlaying) {
          toggleMainPlayerPlay();
        }
        setPreviewError(null);
        setPreviewLoading(true);
        try {
          await audio.play();
        } catch {
          setPreviewLoading(false);
          setPreviewPlaying(false);
          setPreviewError({ itemId: item.id, message: 'Unable to play audio preview' });
        }
        return;
      }

      if (isMainPlayerPlaying) {
        toggleMainPlayerPlay();
      }
      audio.pause();
      setPreviewError(null);
      setPreviewItemId(item.id);
      setPreviewTimeSec(0);
      setPreviewLoading(true);
      audio.src = api.getInboxStreamUrl(trackPath);
      try {
        await audio.play();
      } catch {
        setPreviewLoading(false);
        setPreviewPlaying(false);
        setPreviewError({ itemId: item.id, message: 'Unable to play audio preview' });
      }
    },
    [isMainPlayerPlaying, previewItemId, toggleMainPlayerPlay]
  );

  const selectedItems = useMemo(() => items.filter((it) => it.selected), [items]);
  const selectedReadyItems = useMemo(
    () => selectedItems.filter((it) => it.status === 'ready'),
    [selectedItems]
  );
  const conflictCount = useMemo(
    () => items.filter((it) => it.status === 'conflict').length,
    [items]
  );

  const handleToggleAll = () => {
    if (items.length === 0) return;
    const allSelected = items.every((it) => it.selected);
    const next = items.map((it) => ({ ...it, selected: !allSelected }));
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
    setMatchQueryTitle(item.title);
    setMatchQueryAuthor(item.authors[0] ?? '');
    setMatchQueryAsin(item.asin ?? '');
    setMatchResults([]);
    setMatchSearchError(null);
    void runAudibleSearch(item.title, item.authors[0] ?? '', '');
  };

  const runAudibleSearch = async (title: string, author: string, asin: string) => {
    if (!title.trim() && !author.trim() && !asin.trim()) return;
    setMatchSearching(true);
    setMatchSearchError(null);
    try {
      const res = await api.searchInboxAudible({
        title: title.trim() || undefined,
        author: author.trim() || undefined,
        asin: asin.trim() || undefined,
        region: regionInput,
      });
      setMatchResults(res.items);
    } catch (err) {
      setMatchSearchError(err instanceof ApiError ? err.message : 'Audible search failed');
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
      authors: match.authors.length > 0 ? match.authors : item.authors,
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
      matchBreakdown: 'Manually selected Audible match',
      matchedSource: `audible:${match.region}`,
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

  const toggleEditingPath = (id: string) => {
    setEditingPathById((prev) => {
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
      await api.deleteInboxItems(
        deleteTargets.map((it) => ({
          sourceRelativePath: it.sourceRelativePath,
          sourceKind: it.sourceKind,
          title: it.title,
          author: it.authors.length > 0 ? it.authors.join(', ') : null,
          durationSec: it.durationSec,
        })),
        mode
      );
      const remaining = items.filter((it) => !targetIds.has(it.id));
      setItems(remaining);
      setLiveInboxCount(remaining.length);
      onInboxCountChanged?.(remaining.length);
      if (remaining.length > 0) {
        void runPreview(remaining);
      }
      setDeleteTargets(null);
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : 'Failed to delete from inbox');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="flex items-center gap-2.5 text-2xl font-bold text-stone-100">
              <Inbox className="h-6 w-6 text-amber-400" />
              Audiobook Inbox
            </h1>
            {!loadingConfig && config && (
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ${
                  config.valid
                    ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30'
                    : 'bg-amber-500/15 text-amber-300 ring-amber-500/30'
                }`}
              >
                {config.valid ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Ready
                  </>
                ) : (
                  <>
                    <AlertTriangle className="h-3.5 w-3.5" />
                    {config.inboxPath ? 'Invalid Path' : 'Not Configured'}
                  </>
                )}
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-stone-400">
            Drop downloaded audiobooks into your inbox folder, review Audible matches and library
            placement, and move them cleanly into organized library folders.
          </p>
          {config?.inboxPath && (
            <p className="mt-1.5 font-mono text-xs text-stone-500">
              Inbox: <span className="text-stone-300">{config.inboxPath}</span>
              {scannedAt && (
                <span className="ml-3 text-stone-500">
                  Last scanned {new Date(scannedAt).toLocaleTimeString()}
                </span>
              )}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSettingsOpen((prev) => !prev)}
            className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-sm font-medium transition ${
              settingsOpen
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                : 'border-stone-700 bg-stone-900 text-stone-200 hover:bg-stone-800'
            }`}
          >
            <Settings className="h-4 w-4" />
            Configure
          </button>

          {onStartUpload && (
            <button
              type="button"
              onClick={() => setUploadModalOpen(true)}
              disabled={!config?.valid || isUploading}
              className="inline-flex items-center gap-2 rounded-xl border border-stone-700 bg-stone-900 px-3.5 py-2 text-sm font-medium text-stone-200 transition hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isUploading ? (
                <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
              ) : (
                <Upload className="h-4 w-4 text-amber-400" />
              )}
              {isUploading ? 'Uploading…' : 'Upload Books'}
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleScanInbox()}
            disabled={isScanning || !config?.valid || Boolean(activeImportJob)}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isScanning ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4" />
            )}
            {isScanning ? 'Scanning Inbox…' : 'Scan Inbox'}
          </button>
        </div>
      </div>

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

      {/* Inbox Configuration Panel */}
      {settingsOpen && (
        <form
          onSubmit={(e) => void handleSaveConfig(e)}
          className="rounded-2xl border border-stone-800 bg-stone-900/70 p-5 shadow-lg"
        >
          <div className="mb-4 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-stone-100">Inbox Configuration</h2>
              <p className="text-xs text-stone-400">
                Choose a server directory separate from your library folders where new downloads land.
              </p>
            </div>
            {config?.valid && (
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-200"
                aria-label="Close configuration"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {configError && (
            <div className="mb-4 flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/40 px-3.5 py-2.5 text-sm text-rose-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{configError}</span>
            </div>
          )}

          {!configError && config && !config.valid && config.error && (
            <div className="mb-4 flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-950/30 px-3.5 py-2.5 text-sm text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <span>{config.error}</span>
            </div>
          )}

          <div className="grid gap-4 md:grid-cols-2">
            <div className="md:col-span-2">
              <label
                htmlFor="inbox-path-input"
                className="mb-1.5 block text-xs font-medium text-stone-300"
              >
                Inbox Directory Path (inside server container)
              </label>
              <div className="flex gap-2">
                <ClearableInput
                  id="inbox-path-input"
                  name="inboxPath"
                  value={inboxPathInput}
                  onChange={(e) => setInboxPathInput(e.target.value)}
                  onClear={() => setInboxPathInput('')}
                  placeholder="/audiobooks/_inbox or /inbox"
                  className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 font-mono text-sm text-stone-100 placeholder-stone-500 focus:border-amber-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={openFolderBrowser}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-800 px-3.5 py-2 text-sm font-medium text-stone-200 transition hover:bg-stone-700"
                >
                  <FolderOpen className="h-4 w-4 text-amber-400" />
                  Browse
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="inbox-default-library"
                className="mb-1.5 block text-xs font-medium text-stone-300"
              >
                Default Target Library (when no series/author match)
              </label>
              <select
                id="inbox-default-library"
                name="defaultLibraryId"
                value={defaultLibraryIdInput}
                onChange={(e) => setDefaultLibraryIdInput(e.target.value)}
                className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 focus:border-amber-500 focus:outline-none"
              >
                <option value="">First library ({libraries[0]?.name ?? 'Default'})</option>
                {libraries.map((lib) => (
                  <option key={lib.id} value={lib.id}>
                    {lib.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="inbox-audible-region"
                className="mb-1.5 block text-xs font-medium text-stone-300"
              >
                Audible Region
              </label>
              <select
                id="inbox-audible-region"
                name="audibleRegion"
                value={regionInput}
                onChange={(e) => setRegionInput(e.target.value as AudibleRegion)}
                className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 focus:border-amber-500 focus:outline-none"
              >
                {AUDIBLE_REGION_LABELS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="mt-4 border-t border-stone-800 pt-4">
            <div className="mb-2 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowRoutingHelp((v) => !v)}
                aria-expanded={showRoutingHelp}
                aria-controls="smart-routing-help"
                className="inline-flex items-center gap-1.5 rounded-lg py-0.5 text-left text-xs font-semibold uppercase tracking-wider text-stone-300 transition hover:text-stone-100 focus:outline-none focus:ring-1 focus:ring-amber-400/60"
              >
                <span>Smart Routing Rules</span>
                <Info className="h-3.5 w-3.5 text-stone-400" />
                {showRoutingHelp ? (
                  <ChevronDown className="h-3.5 w-3.5 text-stone-400" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 text-stone-400" />
                )}
              </button>
              <button
                type="button"
                onClick={handleAddRoutingRule}
                disabled={libraries.length === 0}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-stone-700 bg-stone-800 px-2.5 py-1 text-xs font-medium text-stone-200 hover:bg-stone-700 disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5 text-amber-400" />
                Add Rule
              </button>
            </div>

            {showRoutingHelp && (
              <div
                id="smart-routing-help"
                className="mb-3 rounded-xl border border-stone-800 bg-stone-950/80 p-3 text-xs text-stone-300"
              >
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                  Auto-Routing Priority
                </p>
                <ol className="space-y-1.5">
                  <li className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-2">
                    <span className="inline-flex w-fit shrink-0 items-center rounded-md bg-violet-500/15 px-1.5 py-0.5 text-[11px] font-medium text-violet-300">
                      1. Inbox Subfolder
                    </span>
                    <span className="text-[11px] leading-relaxed text-stone-400">
                      Files placed in a library-named subfolder (e.g.{' '}
                      <span className="font-mono text-stone-200">inbox/Sci-Fi/...</span>).
                    </span>
                  </li>
                  <li className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-2">
                    <span className="inline-flex w-fit shrink-0 items-center rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-medium text-amber-300">
                      2. Custom Rules
                    </span>
                    <span className="text-[11px] leading-relaxed text-stone-400">
                      Your rules below, checked from top to bottom.
                    </span>
                  </li>
                  <li className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-2">
                    <span className="inline-flex w-fit shrink-0 items-center rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[11px] font-medium text-emerald-300">
                      3. Existing Series
                    </span>
                    <span className="text-[11px] leading-relaxed text-stone-400">
                      Matches a series already in one of your libraries.
                    </span>
                  </li>
                  <li className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-2">
                    <span className="inline-flex w-fit shrink-0 items-center rounded-md bg-sky-500/15 px-1.5 py-0.5 text-[11px] font-medium text-sky-300">
                      4. Existing Author
                    </span>
                    <span className="text-[11px] leading-relaxed text-stone-400">
                      Matches an author already in one of your libraries.
                    </span>
                  </li>
                  <li className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-2">
                    <span className="inline-flex w-fit shrink-0 items-center rounded-md bg-teal-500/15 px-1.5 py-0.5 text-[11px] font-medium text-teal-300">
                      5. Genre Affinity
                    </span>
                    <span className="text-[11px] leading-relaxed text-stone-400">
                      For brand-new authors, compares genres &amp; tags across libraries (when 2+
                      libraries have books; distinctive genres weigh more).
                    </span>
                  </li>
                  <li className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-2">
                    <span className="inline-flex w-fit shrink-0 items-center rounded-md bg-stone-800 px-1.5 py-0.5 text-[11px] font-medium text-stone-400">
                      6. Default Library
                    </span>
                    <span className="text-[11px] leading-relaxed text-stone-400">
                      Fallback when none of the above match.
                    </span>
                  </li>
                </ol>
                <div className="mt-2.5 border-t border-stone-800/80 pt-2 text-[11px] leading-relaxed text-stone-400">
                  Matching is{' '}
                  <span className="font-medium text-stone-300">
                    case- and punctuation-insensitive
                  </span>
                  . Custom rules match{' '}
                  <span className="font-medium text-stone-300">substrings</span> and stop at the{' '}
                  <span className="font-medium text-stone-300">first enabled match</span>.
                </div>
              </div>
            )}

            {routingRulesInput.length > 0 && (
              <div className="space-y-2">
                {routingRulesInput.map((rule, idx) => (
                  <div
                    key={rule.id}
                    className="flex flex-wrap items-center gap-2 rounded-xl border border-stone-800 bg-stone-950/60 p-2"
                  >
                    <input
                      id={`inbox-rule-enabled-${rule.id}`}
                      name={`ruleEnabled-${idx}`}
                      aria-label={`Enable routing rule ${idx + 1}`}
                      type="checkbox"
                      checked={rule.enabled}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setRoutingRulesInput((prev) =>
                          prev.map((r) => (r.id === rule.id ? { ...r, enabled: checked } : r))
                        );
                      }}
                      className="h-4 w-4 rounded border-stone-600 bg-stone-950 text-amber-500 focus:ring-amber-500"
                    />

                    <select
                      id={`inbox-rule-field-${rule.id}`}
                      name={`ruleField-${idx}`}
                      aria-label={`Routing rule ${idx + 1} field`}
                      value={rule.field}
                      onChange={(e) => {
                        const nextField = e.target.value as InboxRoutingRuleField;
                        setRoutingRulesInput((prev) =>
                          prev.map((r) => (r.id === rule.id ? { ...r, field: nextField } : r))
                        );
                      }}
                      className="rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs text-stone-100 focus:border-amber-500 focus:outline-none"
                    >
                      {ROUTING_RULE_FIELD_LABELS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>

                    <span className="text-xs text-stone-500">contains</span>

                    <ClearableInput
                      id={`inbox-rule-pattern-${rule.id}`}
                      name={`rulePattern-${idx}`}
                      aria-label={`Routing rule ${idx + 1} pattern`}
                      type="text"
                      clearSize="sm"
                      wrapperClassName="min-w-[160px] flex-1"
                      value={rule.pattern}
                      onChange={(e) => {
                        const nextPattern = e.target.value;
                        setRoutingRulesInput((prev) =>
                          prev.map((r) => (r.id === rule.id ? { ...r, pattern: nextPattern } : r))
                        );
                      }}
                      onClear={() => {
                        setRoutingRulesInput((prev) =>
                          prev.map((r) => (r.id === rule.id ? { ...r, pattern: '' } : r))
                        );
                      }}
                      placeholder="e.g. LitRPG, Ray Porter, Tor (case-insensitive)"
                      className="w-full rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs text-stone-100 placeholder-stone-500 focus:border-amber-500 focus:outline-none"
                    />

                    <span className="text-xs text-stone-500">→</span>

                    <select
                      id={`inbox-rule-library-${rule.id}`}
                      name={`ruleLibrary-${idx}`}
                      aria-label={`Routing rule ${idx + 1} target library`}
                      value={rule.libraryId}
                      onChange={(e) => {
                        const nextLib = e.target.value;
                        setRoutingRulesInput((prev) =>
                          prev.map((r) => (r.id === rule.id ? { ...r, libraryId: nextLib } : r))
                        );
                      }}
                      className="rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs text-stone-100 focus:border-amber-500 focus:outline-none"
                    >
                      {libraries.map((lib) => (
                        <option key={lib.id} value={lib.id}>
                          {lib.name}
                        </option>
                      ))}
                    </select>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMoveRoutingRule(idx, -1)}
                        aria-label={`Move rule ${idx + 1} up`}
                        className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-200 disabled:opacity-30"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === routingRulesInput.length - 1}
                        onClick={() => handleMoveRoutingRule(idx, 1)}
                        aria-label={`Move rule ${idx + 1} down`}
                        className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-200 disabled:opacity-30"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setRoutingRulesInput((prev) => prev.filter((r) => r.id !== rule.id))
                        }
                        aria-label={`Delete rule ${idx + 1}`}
                        className="rounded-lg p-1 text-stone-400 hover:bg-rose-950/60 hover:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t border-stone-800 pt-4">
            <div className="flex flex-wrap items-center gap-5">
              <label className="flex cursor-pointer items-center gap-2 text-sm text-stone-300">
                <input
                  id="inbox-auto-quick-match"
                  name="autoQuickMatch"
                  type="checkbox"
                  checked={autoQuickMatchInput}
                  onChange={(e) => setAutoQuickMatchInput(e.target.checked)}
                  className="h-4 w-4 rounded border-stone-600 bg-stone-950 text-amber-500 focus:ring-amber-500"
                />
                Auto-run Audible Quick Match on scan
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-sm text-stone-300">
                <input
                  id="inbox-write-sidecar"
                  name="writeSidecar"
                  type="checkbox"
                  checked={writeSidecarInput}
                  onChange={(e) => setWriteSidecarInput(e.target.checked)}
                  className="h-4 w-4 rounded border-stone-600 bg-stone-950 text-amber-500 focus:ring-amber-500"
                />
                Write metadata.json & cover sidecar on import
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-sm text-stone-300">
                <input
                  id="inbox-analyze-loudness"
                  name="analyzeLoudness"
                  type="checkbox"
                  checked={analyzeLoudnessInput}
                  onChange={(e) => setAnalyzeLoudnessInput(e.target.checked)}
                  className="h-4 w-4 rounded border-stone-600 bg-stone-950 text-amber-500 focus:ring-amber-500"
                />
                Analyze loudness on import
              </label>
            </div>

            <button
              type="submit"
              disabled={savingConfig}
              className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
            >
              {savingConfig && <Loader2 className="h-4 w-4 animate-spin" />}
              Save Settings
            </button>
          </div>
        </form>
      )}

      {scanError && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/40 px-4 py-3 text-sm text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{scanError}</span>
        </div>
      )}

      {activeImportJob && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          <div className="flex items-center gap-2.5">
            <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
            <span>
              Importing audiobooks ({activeImportJob.completedBooks}/{activeImportJob.totalBooks})
              {activeImportJob.currentBookTitle ? ` — ${activeImportJob.currentBookTitle}` : ''}
            </span>
          </div>
          <span className="font-mono text-xs font-semibold text-amber-300">
            {activeImportJob.percent}%
          </span>
        </div>
      )}

      {/* Action Bar */}
      {items.length > 0 && (
        <div className="sticky top-[var(--app-sticky-top,65px)] z-20 flex flex-col gap-2.5 rounded-2xl border border-stone-800 bg-stone-900/95 px-3 py-2.5 shadow-lg shadow-black/40 backdrop-blur-md md:top-[calc(var(--app-sticky-top,65px)+0.5rem)] md:flex-row md:flex-wrap md:items-center md:justify-between md:gap-3 md:px-4 md:py-3">
          <div className="flex items-center justify-between gap-2 md:justify-start md:gap-3">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
              <button
                type="button"
                onClick={handleToggleAll}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-950 px-2.5 text-xs font-medium text-stone-200 hover:bg-stone-800 md:h-auto md:gap-2 md:px-3 md:py-1.5"
              >
                <Check className="h-3.5 w-3.5 text-amber-400" />
                {items.every((it) => it.selected) ? 'Deselect All' : 'Select All'}
              </button>

              <span className="text-xs text-stone-400">
                {selectedItems.length} selected •{' '}
                <span className="text-emerald-400">{selectedReadyItems.length} ready</span>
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
              <select
                id="inbox-bulk-library"
                name="bulkLibraryId"
                value=""
                onChange={(e) => {
                  handleBulkAssignLibrary(e.target.value);
                  e.target.value = '';
                }}
                aria-label="Set library for selected items"
                className="h-9 min-w-0 flex-1 rounded-xl border border-stone-700 bg-stone-950 px-2.5 text-xs text-stone-200 focus:border-amber-500 focus:outline-none md:flex-initial md:px-3"
              >
                <option value="">Assign library…</option>
                {libraries.map((lib) => (
                  <option key={lib.id} value={lib.id}>
                    {lib.name}
                  </option>
                ))}
              </select>
            )}

            {selectedItems.length > 0 && (
              <button
                type="button"
                onClick={() => openDeleteModal(selectedItems)}
                disabled={deleting || importing || isScanning || Boolean(activeImportJob)}
                className="hidden h-9 items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 text-xs font-semibold text-rose-300 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50 md:inline-flex"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete Selected ({selectedItems.length})
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleImportSelected()}
              disabled={selectedReadyItems.length === 0 || importing || Boolean(activeImportJob)}
              className={`inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 text-xs font-semibold text-stone-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm md:flex-initial md:gap-2 md:px-4 ${
                libraries.length > 1 && selectedItems.length > 0 ? '' : 'flex-1'
              }`}
            >
              {importing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <FolderInput className="h-4 w-4" />
              )}
              <span className="md:hidden">Import ({selectedReadyItems.length})</span>
              <span className="hidden md:inline">
                Import Selected ({selectedReadyItems.length})
              </span>
            </button>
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
                  ? `Drop .m4b or .mp3 audiobook files or folders into ${config.inboxPath} and click "Scan Inbox" to review and organize them.`
                  : 'Configure a valid inbox directory above to get started.'}
              </p>
            </>
          )}
        </div>
      )}

      {/* Staged Review Cards */}
      <div className="space-y-4">
        {items.map((item) => {
          const targetLib = libraryById.get(item.targetLibraryId);
          const targetFolders = targetLib?.folders ?? [];
          const selectedFolder =
            targetFolders.find((f) => f.id === item.targetFolderId) ?? targetFolders[0] ?? null;
          const tracksExpanded = expandedTracksById.has(item.id);
          const editingPath = editingPathById.has(item.id);
          const sourceInfo = getSourceDisplayInfo(config?.inboxPath, item);
          const firstFilename = sourceInfo.filenames[0] ?? null;
          const extraFileCount = Math.max(0, sourceInfo.filenames.length - 1);
          const audibleRegion = resolveInboxAudibleRegion(
            item.matchedSource,
            config?.audibleRegion
          );
          const itemLinksRegion = linksRegionOverride ?? audibleRegion;

          return (
            <div
              key={item.id}
              className={`rounded-2xl border p-4 transition ${
                item.status === 'conflict'
                  ? 'border-rose-500/40 bg-rose-950/15'
                  : item.selected
                    ? 'border-stone-700 bg-stone-900/75'
                    : 'border-stone-800/80 bg-stone-900/40 opacity-75'
              }`}
            >
              <div className="flex flex-col gap-4 lg:flex-row">
                {/* Selection & Cover */}
                <div className="flex items-start gap-3">
                  <input
                    id={`inbox-select-${item.id}`}
                    name={`select-${item.id}`}
                    type="checkbox"
                    checked={item.selected}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      updateItemAndPreview(item.id, (cur) => ({ ...cur, selected: checked }));
                    }}
                    aria-label={`Select ${item.title}`}
                    className="mt-1 h-4 w-4 rounded border-stone-600 bg-stone-950 text-amber-500 focus:ring-amber-500"
                  />

                  <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded-xl border border-stone-800 bg-stone-950">
                    {item.coverUrl ? (
                      <button
                        type="button"
                        onClick={() =>
                          setCoverLightbox({
                            src: item.coverUrl!,
                            title: item.title || item.sourceRelativePath,
                            subtitle: item.authors.join(', ') || null,
                          })
                        }
                        aria-label={`View larger cover for ${item.title || item.sourceRelativePath}`}
                        title="Click to view larger cover"
                        className="group/cover relative block h-full w-full cursor-zoom-in overflow-hidden rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-400"
                      >
                        <img
                          src={item.coverUrl}
                          alt={item.title}
                          className="h-full w-full object-cover transition-transform duration-200 group-hover/cover:scale-[1.03]"
                        />
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-stone-950/75 text-stone-100 opacity-0 shadow-lg ring-1 ring-white/15 backdrop-blur-sm transition-opacity duration-150 group-hover/cover:opacity-100 group-focus-visible/cover:opacity-100"
                        >
                          <Maximize2 className="h-3.5 w-3.5" />
                        </span>
                      </button>
                    ) : (
                      <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-stone-600">
                        <BookOpen className="h-6 w-6" />
                        <span className="text-[10px]">
                          {item.hasLocalCover ? 'Local cover' : 'No cover'}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Metadata & Placement */}
                <div className="min-w-0 flex-1 space-y-3">
                  {/* Source + Match Badges */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-stone-400">
                      {(() => {
                        const previewPath = getInboxPreviewTrackPath(item);
                        const isThisPreview = previewItemId === item.id;
                        const isThisPlaying = isThisPreview && previewPlaying;
                        const isThisLoading = isThisPreview && previewLoading;
                        const hasThisError = previewError?.itemId === item.id;
                        return (
                          <button
                            type="button"
                            onClick={() => void handleToggleItemPreview(item)}
                            disabled={!previewPath}
                            title={
                              hasThisError
                                ? previewError.message
                                : isThisPlaying
                                  ? `Pause preview of ${item.title}`
                                  : `Play preview of ${item.title}`
                            }
                            aria-label={
                              isThisPlaying
                                ? `Pause preview of ${item.title}`
                                : `Play preview of ${item.title}`
                            }
                            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${
                              isThisPlaying
                                ? 'border-amber-500/50 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                                : hasThisError
                                  ? 'border-rose-500/40 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
                                  : 'border-stone-700 bg-stone-950 text-stone-200 hover:border-amber-500/40 hover:bg-stone-800'
                            }`}
                          >
                            {isThisLoading ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
                            ) : isThisPlaying ? (
                              <Pause className="h-3.5 w-3.5 fill-current" />
                            ) : (
                              <Play className="h-3.5 w-3.5 fill-current" />
                            )}
                            <span>{isThisPlaying ? 'Pause' : 'Play'}</span>
                            {isThisPreview && previewTimeSec > 0 && (
                              <span className="font-mono text-[11px] tabular-nums opacity-80">
                                {formatClock(previewTimeSec)}
                              </span>
                            )}
                          </button>
                        );
                      })()}
                      <span>
                        {item.trackCount} track{item.trackCount === 1 ? '' : 's'}
                      </span>
                      {item.durationSec > 0 && <span>• {formatDuration(item.durationSec)}</span>}
                      <span>• {formatBytes(item.sizeBytes)}</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {item.matchStatus === 'matched' && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-300 ring-1 ring-emerald-500/30">
                          <Sparkles className="h-3 w-3" />
                          Audible Match{item.matchConfidence !== null ? ` • ${item.matchConfidence}%` : ''}
                        </span>
                      )}
                      {item.matchStatus === 'low_confidence' && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-300 ring-1 ring-amber-500/30">
                          <AlertTriangle className="h-3 w-3" />
                          Low Confidence{item.matchConfidence !== null ? ` • ${item.matchConfidence}%` : ''}
                        </span>
                      )}
                      {item.matchStatus === 'manual' && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-300 ring-1 ring-emerald-500/30">
                          <CheckCircle2 className="h-3 w-3" />
                          Manual Audible Match
                        </span>
                      )}
                      {item.matchStatus === 'unmatched' && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-stone-800 px-2.5 py-0.5 text-xs font-medium text-stone-400">
                          Unmatched
                        </span>
                      )}

                      <BookExternalLinksMenu
                        book={{
                          id: item.id,
                          title: item.title,
                          author: item.authors[0] ?? null,
                          authors: item.authors.map((name, idx) => ({
                            id: `${item.id}-author-${idx}`,
                            name,
                          })),
                          asin: item.asin,
                        }}
                        region={itemLinksRegion}
                        onRegionChange={handleLinksRegionChange}
                        customSearchLinks={customSearchLinks}
                        onCustomSearchLinksChange={(links) =>
                          updatePreferences({ customSearchLinks: links })
                        }
                        align="right"
                        size="xs"
                      />

                      <button
                        type="button"
                        onClick={() => openAudibleSearchModal(item)}
                        className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1 text-xs font-medium text-stone-200 hover:bg-stone-800"
                      >
                        <Search className="h-3 w-3 text-amber-400" />
                        Match Audible
                      </button>

                      <button
                        type="button"
                        onClick={() => openDeleteModal([item])}
                        disabled={deleting || importing || isScanning || Boolean(activeImportJob)}
                        title="Delete from inbox"
                        aria-label={`Delete ${item.title} from inbox`}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Trash2 className="h-3 w-3" />
                        Delete
                      </button>
                    </div>
                  </div>

                  {/* Source Folder Path & Filename(s) */}
                  <div className="space-y-1 rounded-lg border border-stone-800/80 bg-stone-950/60 px-2.5 py-2 font-mono text-[11px]">
                    <div className="flex min-w-0 items-start gap-1.5">
                      <Folder className="mt-0.5 h-3.5 w-3.5 shrink-0 text-stone-500" />
                      <span className="min-w-0 break-all">
                        {sourceInfo.pathPrefix && (
                          <span className="text-stone-500">{sourceInfo.pathPrefix}</span>
                        )}
                        <span className="text-stone-200">{sourceInfo.pathHighlight}</span>
                      </span>
                    </div>
                    {firstFilename && (
                      <div className="flex min-w-0 flex-wrap items-start gap-1.5">
                        <FileAudio className="mt-0.5 h-3.5 w-3.5 shrink-0 text-stone-500" />
                        <span className="min-w-0 break-all text-stone-300">{firstFilename}</span>
                        {extraFileCount > 0 && (
                          <button
                            type="button"
                            onClick={() => toggleTracksExpanded(item.id)}
                            className="shrink-0 rounded bg-stone-800 px-1.5 py-0.5 text-[10px] font-sans font-medium text-amber-300 hover:bg-stone-700"
                          >
                            +{extraFileCount} more
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Editable Metadata Fields */}
                  <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <label
                        htmlFor={`inbox-title-${item.id}`}
                        className="mb-1 block text-[11px] font-medium text-stone-400"
                      >
                        Title
                      </label>
                      <ClearableInput
                        id={`inbox-title-${item.id}`}
                        name="title"
                        type="text"
                        clearSize="sm"
                        value={item.title}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateItemAndPreview(
                            item.id,
                            (cur) => ({ ...cur, title: val }),
                            350
                          );
                        }}
                        onClear={() => {
                          updateItemAndPreview(
                            item.id,
                            (cur) => ({ ...cur, title: '' }),
                            350
                          );
                        }}
                        className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-sm text-stone-100 focus:border-amber-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={`inbox-authors-${item.id}`}
                        className="mb-1 block text-[11px] font-medium text-stone-400"
                      >
                        Author(s)
                      </label>
                      <ClearableInput
                        id={`inbox-authors-${item.id}`}
                        name="authors"
                        type="text"
                        clearSize="sm"
                        value={item.authors.join(', ')}
                        onChange={(e) => {
                          const nextAuthors = e.target.value
                            .split(',')
                            .map((s) => s.trim())
                            .filter(Boolean);
                          updateItemAndPreview(
                            item.id,
                            (cur) => ({ ...cur, authors: nextAuthors }),
                            350
                          );
                        }}
                        onClear={() => {
                          updateItemAndPreview(
                            item.id,
                            (cur) => ({ ...cur, authors: [] }),
                            350
                          );
                        }}
                        placeholder="Author Name"
                        className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-sm text-stone-100 placeholder-stone-600 focus:border-amber-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <label
                          htmlFor={`inbox-series-${item.id}`}
                          className="block text-[11px] font-medium text-stone-400"
                        >
                          Series
                        </label>
                        {seriesEditSession?.itemId === item.id &&
                          seriesEditSession.linkedIds.length > 1 && (
                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() =>
                                setSeriesEditSession((prev) =>
                                  prev && prev.itemId === item.id
                                    ? { ...prev, syncAll: !prev.syncAll }
                                    : prev
                                )
                              }
                              title={
                                seriesEditSession.syncAll
                                  ? 'Editing all staged books in this series together. Click to edit only this book.'
                                  : 'Editing only this book. Click to sync all staged books in this series.'
                              }
                              className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium transition ${
                                seriesEditSession.syncAll
                                  ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30 hover:bg-amber-500/25'
                                  : 'bg-stone-800 text-stone-400 ring-1 ring-stone-700 hover:text-stone-200'
                              }`}
                            >
                              {seriesEditSession.syncAll
                                ? `Syncing ${seriesEditSession.linkedIds.length} books`
                                : 'This book only'}
                            </button>
                          )}
                      </div>
                      <ClearableInput
                        id={`inbox-series-${item.id}`}
                        name="series"
                        type="text"
                        clearSize="sm"
                        value={item.series ?? ''}
                        onFocus={() => {
                          const linkedIds = findSameSeriesItemIds(items, item.id);
                          setSeriesEditSession({
                            itemId: item.id,
                            linkedIds,
                            syncAll: true,
                          });
                        }}
                        onBlur={() => {
                          setSeriesEditSession((prev) =>
                            prev?.itemId === item.id ? null : prev
                          );
                        }}
                        onChange={(e) => {
                          const val = e.target.value || null;
                          const targetIds =
                            seriesEditSession?.itemId === item.id
                              ? new Set(
                                  seriesEditSession.syncAll
                                    ? seriesEditSession.linkedIds
                                    : [item.id]
                                )
                              : new Set(findSameSeriesItemIds(items, item.id));
                          updateItemsAndPreview(
                            (prev) => applySeriesEditToItems(prev, targetIds, val),
                            350
                          );
                        }}
                        onClear={() => {
                          const targetIds =
                            seriesEditSession?.itemId === item.id
                              ? new Set(
                                  seriesEditSession.syncAll
                                    ? seriesEditSession.linkedIds
                                    : [item.id]
                                )
                              : new Set(findSameSeriesItemIds(items, item.id));
                          updateItemsAndPreview(
                            (prev) => applySeriesEditToItems(prev, targetIds, null),
                            350
                          );
                        }}
                        placeholder="Optional series"
                        className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-sm text-stone-100 placeholder-stone-600 focus:border-amber-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={`inbox-series-index-${item.id}`}
                        className="mb-1 block text-[11px] font-medium text-stone-400"
                      >
                        Book #
                      </label>
                      <ClearableInput
                        id={`inbox-series-index-${item.id}`}
                        name="seriesIndex"
                        type="text"
                        clearSize="sm"
                        value={item.seriesIndex ?? ''}
                        onChange={(e) => {
                          const val = e.target.value || null;
                          updateItemAndPreview(
                            item.id,
                            (cur) => ({ ...cur, seriesIndex: val }),
                            350
                          );
                        }}
                        onClear={() => {
                          updateItemAndPreview(
                            item.id,
                            (cur) => ({ ...cur, seriesIndex: null }),
                            350
                          );
                        }}
                        placeholder="e.g. 1"
                        className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-sm text-stone-100 placeholder-stone-600 focus:border-amber-500 focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Target Library & Destination Path */}
                  <div className="grid gap-3 rounded-xl border border-stone-800/90 bg-stone-950/60 p-3 md:grid-cols-12">
                    <div className="md:col-span-4">
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <label
                          htmlFor={`inbox-target-library-${item.id}`}
                          className="text-[11px] font-medium text-stone-400"
                        >
                          Target Library
                        </label>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${getSuggestionBadgeClass(
                            item.suggestionMatchType
                          )}`}
                          title={item.suggestionReason}
                        >
                          {item.suggestionReason}
                        </span>
                      </div>
                      <select
                        id={`inbox-target-library-${item.id}`}
                        name="targetLibraryId"
                        value={item.targetLibraryId}
                        onChange={(e) => {
                          const nextLibId = e.target.value;
                          const nextFolderId = libraryById.get(nextLibId)?.folders[0]?.id ?? '';
                          updateItemAndPreview(item.id, (cur) => ({
                            ...cur,
                            targetLibraryId: nextLibId,
                            targetFolderId: nextFolderId,
                          }));
                        }}
                        className="w-full rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-sm text-stone-100 focus:border-amber-500 focus:outline-none"
                      >
                        {libraries.map((lib) => (
                          <option key={lib.id} value={lib.id}>
                            {lib.name}
                          </option>
                        ))}
                      </select>

                      {targetFolders.length > 1 && (
                        <select
                          id={`inbox-target-folder-${item.id}`}
                          name="targetFolderId"
                          aria-label="Target library folder"
                          value={item.targetFolderId}
                          onChange={(e) => {
                            const nextFolderId = e.target.value;
                            updateItemAndPreview(item.id, (cur) => ({
                              ...cur,
                              targetFolderId: nextFolderId,
                            }));
                          }}
                          className="mt-1.5 w-full rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 font-mono text-xs text-stone-300 focus:border-amber-500 focus:outline-none"
                        >
                          {targetFolders.map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.fullPath}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>

                    <div className="md:col-span-8">
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-stone-400">
                          Destination Folder
                        </span>
                        <div className="flex items-center gap-2">
                          {item.manualTargetRelativePath && (
                            <button
                              type="button"
                              onClick={() => {
                                updateItemAndPreview(item.id, (cur) => ({
                                  ...cur,
                                  manualTargetRelativePath: null,
                                }));
                              }}
                              className="inline-flex items-center gap-1 text-[11px] text-amber-400 hover:text-amber-300"
                            >
                              <RotateCcw className="h-3 w-3" />
                              Reset to template
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => toggleEditingPath(item.id)}
                            className="inline-flex items-center gap-1 text-[11px] text-stone-400 hover:text-stone-200"
                          >
                            <Pencil className="h-3 w-3" />
                            {editingPath ? 'Done' : 'Edit Path'}
                          </button>
                        </div>
                      </div>

                      {editingPath ? (
                        <ClearableInput
                          id={`inbox-manual-path-${item.id}`}
                          name="manualTargetRelativePath"
                          aria-label="Manual destination relative path"
                          type="text"
                          clearSize="sm"
                          value={item.manualTargetRelativePath ?? item.targetRelativePath}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateItemAndPreview(
                              item.id,
                              (cur) => ({ ...cur, manualTargetRelativePath: val }),
                              350
                            );
                          }}
                          onClear={() => {
                            updateItemAndPreview(
                              item.id,
                              (cur) => ({ ...cur, manualTargetRelativePath: '' }),
                              350
                            );
                          }}
                          placeholder={item.schemaTargetRelativePath}
                          className="w-full rounded-lg border border-amber-500/40 bg-stone-900 px-2.5 py-1.5 font-mono text-xs text-stone-100 focus:border-amber-500 focus:outline-none"
                        />
                      ) : (
                        <div className="rounded-lg border border-stone-800 bg-stone-900/90 px-2.5 py-1.5 font-mono text-xs text-stone-200">
                          {selectedFolder && (
                            <span className="text-stone-500">{selectedFolder.fullPath}/</span>
                          )}
                          <span className="text-amber-300">{item.targetRelativePath}</span>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => toggleTracksExpanded(item.id)}
                        className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-stone-400 hover:text-stone-200"
                      >
                        {tracksExpanded ? (
                          <ChevronDown className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5" />
                        )}
                        Track filenames ({item.tracks.length})
                      </button>

                      {tracksExpanded && (
                        <div className="mt-1.5 max-h-36 space-y-1 overflow-y-auto rounded-lg border border-stone-800 bg-stone-900/70 p-2 font-mono text-[11px]">
                          {item.tracks.map((tr) => (
                            <div
                              key={tr.sourceRelativePath}
                              className="flex flex-wrap items-center gap-1.5 text-stone-400"
                            >
                              <span className="truncate">{tr.filename}</span>
                              <span className="text-stone-600">→</span>
                              <span className="truncate text-emerald-300">{tr.targetFilename}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Warnings & Conflicts */}
                  {item.status === 'conflict' && item.conflictReason && (
                    <div className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                      <span>{item.conflictReason}</span>
                    </div>
                  )}

                  {item.duplicate && (
                    <div className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-950/30 px-3 py-2 text-xs text-amber-200">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                      <span>
                        Possible duplicate:{' '}
                        {item.duplicate.bookId ? (
                          <Link
                            to={`/books/${encodeURIComponent(item.duplicate.bookId)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-semibold underline decoration-amber-400/60 underline-offset-2 hover:text-amber-100"
                          >
                            {item.duplicate.title}
                            <ExternalLink className="h-3 w-3 shrink-0" />
                          </Link>
                        ) : (
                          <strong>{item.duplicate.title}</strong>
                        )}
                        {item.duplicate.libraryName ? ` in ${item.duplicate.libraryName}` : ''} —{' '}
                        {item.duplicate.reason}
                      </span>
                    </div>
                  )}

                  {item.warnings.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {item.warnings.map((w, idx) => (
                        <span
                          key={idx}
                          className="rounded-full bg-stone-800 px-2.5 py-0.5 text-[11px] text-stone-300"
                        >
                          {w}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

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
          matchQueryTitle={matchQueryTitle}
          matchQueryAuthor={matchQueryAuthor}
          matchQueryAsin={matchQueryAsin}
          matchSearching={matchSearching}
          matchSearchError={matchSearchError}
          matchResults={matchResults}
          onTitleChange={setMatchQueryTitle}
          onAuthorChange={setMatchQueryAuthor}
          onAsinChange={setMatchQueryAsin}
          onSearch={() => void runAudibleSearch(matchQueryTitle, matchQueryAuthor, matchQueryAsin)}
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

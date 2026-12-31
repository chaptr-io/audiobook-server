import {
  AlertCircle,
  AlertTriangle,
  Check,
  FolderInput,
  Inbox,
  Loader2,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  type FormEvent,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { InboxHistorySection } from '../components/admin/InboxHistorySection';
import {
  InboxUploadModal,
  type PreparedInboxUploadFile,
} from '../components/admin/InboxUploadModal';
import { useTranslation } from 'react-i18next';
import { InboxConfigPanel } from '../components/inbox/InboxConfigPanel';
import {
  InboxDeleteConfirmModal,
  type InboxDeleteMode,
} from '../components/inbox/InboxDeleteConfirmModal';
import { InboxDirBrowserModal } from '../components/inbox/InboxDirBrowserModal';
import { InboxEbookPreviewModal } from '../components/inbox/InboxEbookPreviewModal';
import {
  type EmbeddedMetadataFieldKey,
  type EmbeddedMetadataSource,
  InboxEmbeddedMetadataModal,
} from '../components/inbox/InboxEmbeddedMetadataModal';
import { InboxImportConfirmModal } from '../components/inbox/InboxImportConfirmModal';
import {
  type InboxManualMatchFieldKey,
  InboxManualMatchModal,
} from '../components/inbox/InboxManualMatchModal';
import {
  InboxScanConfirmModal,
  type InboxScanConfirmOptions,
} from '../components/inbox/InboxScanConfirmModal';
import { InboxFolderGroup } from '../components/inbox/InboxFolderGroup';
import { InboxNarratorGroup } from '../components/inbox/InboxNarratorGroup';
import { InboxSeriesGroup } from '../components/inbox/InboxSeriesGroup';
import { renderInboxStagedItemCard } from '../components/inbox/InboxViewPrimitives';
import type { InboxItemSharedProps } from '../components/inbox/inbox-view-types';
import { useInboxAudioPreview } from '../components/inbox/useInboxAudioPreview';
import { sanitizeRoutingRules } from '../components/shared/SmartRoutingRulesEditor';
import { PageLoadingPlaceholder } from '../components/layout/PageLoadingBar';
import { ClearableInput } from '../components/ui/ClearableInput';
import { CoverLightbox } from '../components/ui/CoverLightbox';
import { Select } from '../components/ui/Select';
import { PageHeader } from '../components/ui/PageHeader';
import { usePlayerShallow } from '../context/PlayerContext';
import { releaseActivePlayerIfTargetingBooks } from '../context/player/release-audio-handle';
import { useQuickMatchProviderOptions } from '../hooks/useQuickMatchProviderOptions';
import { ApiError } from '../lib/api/client';
import { inboxApi } from '../lib/api/inbox';
import { librariesApi } from '../lib/api/libraries';
import { useAppRefresh } from '../lib/app-refresh';
import { writeStoredAudibleRegion } from '../lib/external-links';
import {
  type InboxGroupMode,
  type InboxSortBy,
  type InboxSortDirection,
  assignInboxLibraryToItems,
  filterInboxStagedItems,
  findSameFolderItemIds,
  findSameNarratorStandaloneItemIds,
  findSameSeriesItemIds,
  findSeriesSyncItemIds,
  groupInboxItems,
  reconcileInboxPreviewItems,
  sortInboxDisplayGroups,
  sortInboxStagedItems,
  summarizeSeriesLibraryState,
  toggleInboxItemsSelection,
} from '../lib/inbox-helpers';
import { filterTranslatorAuthors, normalizeAuthorNames } from '../lib/quick-match-fields';
import { isBatchJobRunning } from '../lib/toast-stack';
import { useVariableWindowVirtualizer } from '../lib/useWindowVirtualizer';
import type {
  AudibleBookMatch,
  AudibleMatchConfidence,
  AudibleRegion,
  AudibleSearchInfo,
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

const INBOX_GROUP_MODE_STORAGE_KEY = 'audiobook_inbox_group_mode';
const INBOX_SORT_BY_STORAGE_KEY = 'audiobook_inbox_sort_by';
const INBOX_SORT_DIR_STORAGE_KEY = 'audiobook_inbox_sort_dir';

const INBOX_GROUP_MODE_OPTIONS: ReadonlyArray<{ value: InboxGroupMode; label: string }> = [
  { value: 'author_series', label: 'Group: Series' },
  { value: 'series_narrator', label: 'Group: Series → Narrator' },
  { value: 'folder', label: 'Group: Folder' },
];

const INBOX_SORT_BY_OPTIONS: ReadonlyArray<{ value: InboxSortBy; label: string }> = [
  { value: 'author', label: 'Sort: Author' },
  { value: 'title_series', label: 'Sort: Title / Series' },
  { value: 'match_confidence', label: 'Sort: Match confidence' },
];

function readStoredInboxGroupMode(): InboxGroupMode {
  try {
    const raw = localStorage.getItem(INBOX_GROUP_MODE_STORAGE_KEY);
    if (raw === 'author_series' || raw === 'series_narrator' || raw === 'folder') {
      return raw;
    }
  } catch {
    // Ignore storage errors
  }
  return 'author_series';
}

function readStoredInboxSortBy(): InboxSortBy {
  try {
    const raw = localStorage.getItem(INBOX_SORT_BY_STORAGE_KEY);
    if (raw === 'author' || raw === 'title_series' || raw === 'match_confidence') {
      return raw;
    }
  } catch {
    // Ignore storage errors
  }
  return 'author';
}

function readStoredInboxSortDir(): InboxSortDirection {
  try {
    const raw = localStorage.getItem(INBOX_SORT_DIR_STORAGE_KEY);
    if (raw === 'asc' || raw === 'desc') {
      return raw;
    }
  } catch {
    // Ignore storage errors
  }
  return 'asc';
}

import { appQueryClient, useAppQueryClient } from '../lib/query-client';
import { queryKeys } from '../lib/query-keys';

export interface CachedInboxViewState {
  items: InboxStagedItem[];
  scannedAt: string | null;
  config: InboxConfigResponse | null;
}

const INBOX_VIEW_CACHE_KEY = [...queryKeys.inbox.all, 'view-state'] as const;

export function getCachedInboxViewState(): CachedInboxViewState | null {
  return appQueryClient.getQueryData<CachedInboxViewState>(INBOX_VIEW_CACHE_KEY) ?? null;
}

export function setCachedInboxViewState(next: CachedInboxViewState | null): void {
  if (next === null) {
    appQueryClient.removeQueries({ queryKey: INBOX_VIEW_CACHE_KEY });
  } else {
    appQueryClient.setQueryData(INBOX_VIEW_CACHE_KEY, next);
  }
}

export function clearInboxViewCache(): void {
  appQueryClient.removeQueries({ queryKey: queryKeys.inbox.all });
}

interface InboxPageProps {
  libraries: LibrarySummary[];
  librariesLoaded?: boolean;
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
  librariesLoaded = true,
  batchJobs,
  inboxCount,
  isUploading = false,
  onStartUpload,
  onBatchJobStarted,
  onLibrariesChanged,
  onInboxCountChanged,
}: InboxPageProps) {
  const { t } = useTranslation('inbox');
  const {
    customSearchLinks,
    searchLinksLayout,
    updatePreferences,
    isPlaying: isMainPlayerPlaying,
    togglePlay: toggleMainPlayerPlay,
  } = usePlayerShallow((s) => ({
    customSearchLinks: s.customSearchLinks,
    searchLinksLayout: s.searchLinksLayout,
    updatePreferences: s.updatePreferences,
    isPlaying: s.isPlaying,
    togglePlay: s.togglePlay,
  }));
  const queryClient = useAppQueryClient();
  const [linksRegionOverride, setLinksRegionOverride] = useState<AudibleRegion | null>(null);
  const handleLinksRegionChange = useCallback((nextRegion: AudibleRegion) => {
    setLinksRegionOverride(nextRegion);
    writeStoredAudibleRegion(nextRegion);
  }, []);

  const [config, setConfig] = useState<InboxConfigResponse | null>(
    () => getCachedInboxViewState()?.config ?? null
  );
  const [loadingConfig, setLoadingConfig] = useState(
    () => getCachedInboxViewState()?.config == null
  );
  const [initialLoadPending, setInitialLoadPending] = useState(
    () => getCachedInboxViewState()?.config == null
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);

  // Editable settings form state
  const [inboxPathInput, setInboxPathInput] = useState('');
  const [defaultLibraryIdInput, setDefaultLibraryIdInput] = useState('');
  const [regionInput, setRegionInput] = useState<AudibleRegion>('us');
  const [autoQuickMatchInput, setAutoQuickMatchInput] = useState(true);
  const [excludeTranslatorsInput, setExcludeTranslatorsInput] = useState(true);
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
  const [items, setItems] = useState<InboxStagedItem[]>(
    () => getCachedInboxViewState()?.items ?? []
  );
  const [scannedAt, setScannedAt] = useState<string | null>(
    () => getCachedInboxViewState()?.scannedAt ?? null
  );
  const [scanning, setScanning] = useState(false);
  const [scanConfirmOpen, setScanConfirmOpen] = useState(false);
  const [importConfirmOpen, setImportConfirmOpen] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  // Delete confirmation modal state
  const [deleteTargets, setDeleteTargets] = useState<InboxStagedItem[] | null>(null);
  const [embeddedMetadataItem, setEmbeddedMetadataItem] = useState<InboxStagedItem | null>(null);
  const [ebookPreviewItem, setEbookPreviewItem] = useState<InboxStagedItem | null>(null);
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

  useEffect(() => {
    if (ebookPreviewItem && !items.some((it) => it.id === ebookPreviewItem.id)) {
      setEbookPreviewItem(null);
    }
  }, [ebookPreviewItem, items]);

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

  const toggleMainPlayerPlayStable = useCallback(() => {
    void toggleMainPlayerPlay();
  }, [toggleMainPlayerPlay]);

  // Staged audio preview playback hook
  const {
    previewItemId,
    previewPlaying,
    previewLoading,
    previewTimeSec,
    previewError,
    stopItemPreview,
    handleToggleItemPreview,
    handleSeekItemPreview,
  } = useInboxAudioPreview({
    items,
    isMainPlayerPlaying,
    toggleMainPlayerPlay: toggleMainPlayerPlayStable,
  });

  // Search, grouping & sorting state
  const [searchQuery, setSearchQuery] = useState('');
  const [groupMode, setGroupModeState] = useState<InboxGroupMode>(readStoredInboxGroupMode);
  const [sortBy, setSortByState] = useState<InboxSortBy>(readStoredInboxSortBy);
  const [sortDir, setSortDirState] = useState<InboxSortDirection>(readStoredInboxSortDir);
  const inboxListRef = useRef<HTMLDivElement | null>(null);

  const handleSearchChange = (nextQuery: string) => {
    setSearchQuery(nextQuery);
  };

  const handleGroupModeChange = (nextMode: InboxGroupMode) => {
    setGroupModeState(nextMode);
    try {
      localStorage.setItem(INBOX_GROUP_MODE_STORAGE_KEY, nextMode);
    } catch {
      // Ignore storage errors
    }
  };

  const handleSortByChange = (nextSort: InboxSortBy) => {
    setSortByState(nextSort);
    try {
      localStorage.setItem(INBOX_SORT_BY_STORAGE_KEY, nextSort);
    } catch {
      // Ignore storage errors
    }
  };

  const handleToggleSortDir = () => {
    const nextDir: InboxSortDirection = sortDir === 'asc' ? 'desc' : 'asc';
    setSortDirState(nextDir);
    try {
      localStorage.setItem(INBOX_SORT_DIR_STORAGE_KEY, nextDir);
    } catch {
      // Ignore storage errors
    }
  };

  const libraryNameById = useMemo(
    () => new Map(libraries.map((lib) => [lib.id, lib.name])),
    [libraries]
  );
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const trimmedSearchQuery = deferredSearchQuery.trim();
  const sortedItems = useMemo(() => sortInboxStagedItems(items, groupMode), [items, groupMode]);
  const filteredItems = useMemo(
    () => filterInboxStagedItems(sortedItems, deferredSearchQuery, libraryNameById),
    [sortedItems, deferredSearchQuery, libraryNameById]
  );
  const groupedItems = useMemo(
    () => sortInboxDisplayGroups(groupInboxItems(filteredItems, groupMode, items), sortBy, sortDir),
    [filteredItems, groupMode, items, sortBy, sortDir]
  );

  // Precompute group membership & library summaries once per items/groupedItems change (O(N))
  const groupMetaByKey = useMemo(() => {
    const map = new Map<
      string,
      {
        groupItemsAll: InboxStagedItem[];
        cardGroupOptions: { libraryManagedByGroup: boolean; hideSuggestionBadge: boolean };
      }
    >();
    const itemById = new Map(items.map((it) => [it.id, it]));
    const matchPrimaryNarrator = groupMode === 'series_narrator';
    for (const group of groupedItems) {
      if (group.kind === 'standalone') continue;
      const firstId = group.items[0]?.id;
      let ids: string[] = [];
      if (firstId) {
        if (group.kind === 'folder') {
          ids = findSameFolderItemIds(items, firstId);
        } else if (group.kind === 'narrator') {
          ids = findSameNarratorStandaloneItemIds(items, firstId);
        } else {
          ids = findSameSeriesItemIds(items, firstId, { matchPrimaryNarrator });
        }
      }
      const groupItemsAll = ids
        .map((id) => itemById.get(id))
        .filter((it): it is InboxStagedItem => Boolean(it));
      const librarySummary = summarizeSeriesLibraryState(groupItemsAll);
      map.set(`${group.kind}-${group.key}`, {
        groupItemsAll,
        cardGroupOptions: {
          libraryManagedByGroup: !librarySummary.isMixedLibrary,
          hideSuggestionBadge: librarySummary.sharedSuggestion !== null,
        },
      });
    }
    return map;
  }, [groupedItems, groupMode, items]);

  type FlattenedInboxRow =
    | { kind: 'standalone'; key: string; item: InboxStagedItem }
    | {
        kind: 'group-header';
        key: string;
        groupKey: string;
        group: Exclude<(typeof groupedItems)[number], { kind: 'standalone' }>;
      }
    | {
        kind: 'group-item';
        key: string;
        groupKey: string;
        item: InboxStagedItem;
        isLastInGroup: boolean;
      };

  const virtualRows = useMemo<FlattenedInboxRow[]>(() => {
    const rows: FlattenedInboxRow[] = [];
    for (const group of groupedItems) {
      if (group.kind === 'standalone') {
        rows.push({ kind: 'standalone', key: group.item.id, item: group.item });
      } else {
        const groupKey = `${group.kind}-${group.key}`;
        rows.push({
          kind: 'group-header',
          key: `hdr:${groupKey}`,
          groupKey,
          group,
        });
        for (let i = 0; i < group.items.length; i++) {
          const item = group.items[i]!;
          rows.push({
            kind: 'group-item',
            key: `itm:${groupKey}:${item.id}`,
            groupKey,
            item,
            isLastInGroup: i === group.items.length - 1,
          });
        }
      }
    }
    return rows;
  }, [groupedItems]);

  const inboxVirtual = useVariableWindowVirtualizer({
    count: virtualRows.length,
    estimateSize: (index) => {
      const row = virtualRows[index];
      if (!row) return 260;
      return row.kind === 'group-header' ? 96 : 260;
    },
    containerRef: inboxListRef,
    overscan: 6,
    gap: 0,
    getItemKey: (index) => virtualRows[index]?.key ?? index,
    resetKey: `${groupMode}:${sortBy}:${sortDir}:${trimmedSearchQuery}`,
  });

  const findVirtualRowIndexForItem = useCallback(
    (targetItemId: string): number =>
      virtualRows.findIndex(
        (row) =>
          (row.kind === 'standalone' || row.kind === 'group-item') && row.item.id === targetItemId
      ),
    [virtualRows]
  );

  const handleJumpToItem = useCallback(
    (targetItemId: string) => {
      const rowIdx = findVirtualRowIndexForItem(targetItemId);
      if (rowIdx !== -1) {
        inboxVirtual.scrollToIndex(rowIdx, { align: 'center', behavior: 'smooth' });
        window.requestAnimationFrame(() => {
          const el = document.getElementById(`inbox-item-${targetItemId}`);
          if (el) {
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
        });
        highlightItem(targetItemId);
        return;
      }

      if (!sortedItems.some((item) => item.id === targetItemId)) return;
      setSearchQuery('');
      setPendingJumpItemId(targetItemId);
    },
    [findVirtualRowIndexForItem, highlightItem, inboxVirtual, sortedItems]
  );

  useEffect(() => {
    if (!pendingJumpItemId) return;
    const rowIdx = findVirtualRowIndexForItem(pendingJumpItemId);
    if (rowIdx === -1) return;
    inboxVirtual.scrollToIndex(rowIdx, { align: 'center', behavior: 'smooth' });
    window.requestAnimationFrame(() => {
      const el = document.getElementById(`inbox-item-${pendingJumpItemId}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
    highlightItem(pendingJumpItemId);
    setPendingJumpItemId(null);
  }, [pendingJumpItemId, findVirtualRowIndexForItem, highlightItem, inboxVirtual]);

  // Manual metadata search modal state
  const [matchingItem, setMatchingItem] = useState<InboxStagedItem | null>(null);
  const [matchMediaType, setMatchMediaType] = useState<'audiobook' | 'ebook'>('audiobook');
  const [matchProvider, setMatchProvider] = useState<QuickMatchProvider>('auto');
  const [matchRegion, setMatchRegion] = useState<AudibleRegion>('us');
  const matchProviderOptions = useQuickMatchProviderOptions(matchingItem !== null, matchMediaType);
  const [matchQueryTitle, setMatchQueryTitle] = useState('');
  const [matchQueryAuthor, setMatchQueryAuthor] = useState('');
  const [matchQueryNarrator, setMatchQueryNarrator] = useState('');
  const [matchQueryPublisher, setMatchQueryPublisher] = useState('');
  const [matchQuerySeries, setMatchQuerySeries] = useState('');
  const [matchQuerySeriesIndex, setMatchQuerySeriesIndex] = useState('');
  const [matchQueryAsin, setMatchQueryAsin] = useState('');
  const [matchResults, setMatchResults] = useState<AudibleBookMatch[]>([]);
  const [matchConfidences, setMatchConfidences] = useState<Record<string, AudibleMatchConfidence>>(
    {}
  );
  const [matchSearchInfo, setMatchSearchInfo] = useState<AudibleSearchInfo | null>(null);
  const [matchSearching, setMatchSearching] = useState(false);
  const [matchHasSearched, setMatchHasSearched] = useState(false);
  const [matchSearchError, setMatchSearchError] = useState<string | null>(null);
  const matchSearchSeqRef = useRef(0);
  const matchSearchAbortRef = useRef<AbortController | null>(null);

  const cancelInFlightMatchSearch = useCallback(() => {
    matchSearchSeqRef.current += 1;
    matchSearchAbortRef.current?.abort();
    matchSearchAbortRef.current = null;
    setMatchSearching(false);
  }, []);

  const closeAudibleSearchModal = useCallback(() => {
    cancelInFlightMatchSearch();
    setMatchingItem(null);
  }, [cancelInFlightMatchSearch]);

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
  const previewAbortRef = useRef<AbortController | null>(null);
  const previewRequestSeqRef = useRef(0);
  const previewIndicatorTimerRef = useRef<number | null>(null);
  const itemsRef = useRef<InboxStagedItem[]>(items);
  itemsRef.current = items;
  const pendingPreviewPatchesRef = useRef<Map<string, InboxStagedItem>>(new Map());
  const scanGenerationRef = useRef(0);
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

  const libraryById = useMemo(() => new Map(libraries.map((lib) => [lib.id, lib])), [libraries]);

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

  useEffect(() => {
    setCachedInboxViewState({ items, scannedAt, config });
  }, [items, scannedAt, config]);

  const loadConfig = useCallback(async () => {
    if (!getCachedInboxViewState()?.config) {
      setLoadingConfig(true);
    }
    setConfigError(null);
    try {
      const res = await queryClient.fetchQuery({
        queryKey: queryKeys.inbox.config(),
        queryFn: () => inboxApi.getInboxConfig(),
        staleTime: 0,
      });
      setConfig(res);
      setInboxPathInput(res.inboxPath ?? '');
      setDefaultLibraryIdInput(res.defaultLibraryId ?? '');
      setRegionInput(res.audibleRegion);
      setAutoQuickMatchInput(res.autoQuickMatch);
      setExcludeTranslatorsInput(res.excludeTranslators ?? true);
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
  }, [queryClient]);

  // Kick off cached scan result fetch in parallel with config on mount to avoid a waterfall
  const initialScanResultPromiseRef = useRef<Promise<InboxScanResponse | null> | null>(null);
  const initialScanPrefetchedRef = useRef(false);

  useEffect(() => {
    if (!initialScanPrefetchedRef.current) {
      initialScanPrefetchedRef.current = true;
      if (!activeScanJob && !activeImportJob && !activeDeleteJob && !activeSplitJob) {
        initialScanResultPromiseRef.current = inboxApi.getInboxScanResult().catch(() => null);
      }
    }
    void loadConfig();
  }, [activeDeleteJob, activeImportJob, activeScanJob, activeSplitJob, loadConfig]);

  useAppRefresh(loadConfig);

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
  ]);

  const clearPreviewIndicatorTimer = useCallback(() => {
    if (previewIndicatorTimerRef.current !== null) {
      window.clearTimeout(previewIndicatorTimerRef.current);
      previewIndicatorTimerRef.current = null;
    }
  }, []);

  const cancelInFlightPreview = useCallback(() => {
    previewRequestSeqRef.current += 1;
    previewAbortRef.current?.abort();
    previewAbortRef.current = null;
    clearPreviewIndicatorTimer();
    setPreviewing(false);
  }, [clearPreviewIndicatorTimer]);

  // Close mutating panels/modals, stop audio preview, and cancel pending previews while locked
  useEffect(() => {
    if (!isInboxLocked) return;
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    pendingPreviewItemsRef.current = null;
    pendingPreviewPatchesRef.current.clear();
    cancelInFlightPreview();
    if (previewItemId) {
      stopItemPreview();
    }
    setSettingsOpen(false);
    setUploadModalOpen(false);
    setScanConfirmOpen(false);
    setBrowsing(false);
    setEmbeddedMetadataItem(null);
    setEbookPreviewItem(null);
    cancelInFlightMatchSearch();
    setMatchingItem(null);
    if (!importing) {
      setImportConfirmOpen(false);
    }
    if (!deleting) {
      setDeleteTargets(null);
      setDeleteError(null);
    }
  }, [
    cancelInFlightMatchSearch,
    cancelInFlightPreview,
    deleting,
    importing,
    isInboxLocked,
    previewItemId,
    stopItemPreview,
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
      if (previewTimerRef.current !== null) {
        window.clearTimeout(previewTimerRef.current);
        previewTimerRef.current = null;
      }
      pendingPreviewItemsRef.current = null;
      pendingPreviewPatchesRef.current.clear();
      cancelInFlightPreview();
      if (previewItemId) {
        stopItemPreview();
      }
      setItems([]);
      setScannedAt(null);
      setExpandedTracksById(new Set());
      setSearchQuery('');
      setScanError(null);
    },
    [cancelInFlightPreview, items, previewItemId, scannedAt, stopItemPreview]
  );

  const restorePreScanSnapshot = useCallback(() => {
    const snapshot = preScanSnapshotRef.current;
    preScanSnapshotRef.current = null;
    if (!snapshot) return;
    setItems(snapshot.items);
    setScannedAt(snapshot.scannedAt);
    setLiveInboxCount(snapshot.items.length);
  }, []);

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
  }, [batchJobs, onInboxCountChanged, onLibrariesChanged, queryClient, restorePreScanSnapshot]);

  useEffect(() => {
    return () => {
      if (previewTimerRef.current !== null) {
        window.clearTimeout(previewTimerRef.current);
        previewTimerRef.current = null;
      }
      if (previewIndicatorTimerRef.current !== null) {
        window.clearTimeout(previewIndicatorTimerRef.current);
        previewIndicatorTimerRef.current = null;
      }
      previewAbortRef.current?.abort();
      previewAbortRef.current = null;
      matchSearchAbortRef.current?.abort();
      matchSearchAbortRef.current = null;
      const pending = pendingPreviewItemsRef.current;
      if (pending && pending.length > 0) {
        pendingPreviewItemsRef.current = null;
        void inboxApi.previewInbox(pending).catch(() => {});
      }
    };
  }, []);

  const loadDirectory = async (path?: string) => {
    setBrowseLoading(true);
    setBrowseError(null);
    try {
      const res = await librariesApi.browseFilesystem(path);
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
      const sanitizedRules = sanitizeRoutingRules(routingRulesInput);
      const updated = await inboxApi.updateInboxConfig({
        inboxPath: inboxPathInput.trim() || null,
        defaultLibraryId: defaultLibraryIdInput || null,
        audibleRegion: regionInput,
        autoQuickMatch: autoQuickMatchInput,
        excludeTranslators: excludeTranslatorsInput,
        analyzeLoudness: analyzeLoudnessInput,
        routingRules: sanitizedRules,
      });
      setConfig(updated);
      setInboxPathInput(updated.inboxPath ?? '');
      setDefaultLibraryIdInput(updated.defaultLibraryId ?? '');
      setRegionInput(updated.audibleRegion);
      setAutoQuickMatchInput(updated.autoQuickMatch);
      setExcludeTranslatorsInput(updated.excludeTranslators ?? true);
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

  const openScanConfirmModal = () => {
    if (isScanning || !config?.valid || isInboxLocked) return;
    setScanConfirmOpen(true);
  };

  const handleScanInbox = async (options: InboxScanConfirmOptions) => {
    if (isScanning) return;
    setScanConfirmOpen(false);
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    const pendingPreview = pendingPreviewItemsRef.current;
    pendingPreviewItemsRef.current = null;
    if (pendingPreview && pendingPreview.length > 0) {
      await inboxApi.previewInbox(pendingPreview).catch(() => {});
    }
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
  };

  const runPreview = useCallback(
    async (
      nextItems: InboxStagedItem[],
      changedPatches?: Array<Partial<InboxStagedItem> & { id: string }>,
      acknowledgedPatchRefs?: Map<string, InboxStagedItem>
    ) => {
      if (nextItems.length === 0) return;
      const gen = scanGenerationRef.current;
      previewAbortRef.current?.abort();
      const controller = new AbortController();
      previewAbortRef.current = controller;
      const reqSeq = ++previewRequestSeqRef.current;

      clearPreviewIndicatorTimer();
      previewIndicatorTimerRef.current = window.setTimeout(() => {
        previewIndicatorTimerRef.current = null;
        if (scanGenerationRef.current === gen && previewRequestSeqRef.current === reqSeq) {
          setPreviewing(true);
        }
      }, 150);

      try {
        const res = await inboxApi.previewInbox(nextItems, {
          signal: controller.signal,
          ...(changedPatches &&
          changedPatches.length > 0 &&
          changedPatches.length < nextItems.length
            ? { patches: changedPatches }
            : {}),
        });
        if (
          controller.signal.aborted ||
          scanGenerationRef.current !== gen ||
          previewRequestSeqRef.current !== reqSeq ||
          !res ||
          !Array.isArray(res.items)
        ) {
          return;
        }
        if (acknowledgedPatchRefs) {
          for (const [id, sentItem] of acknowledgedPatchRefs) {
            if (pendingPreviewPatchesRef.current.get(id) === sentItem) {
              pendingPreviewPatchesRef.current.delete(id);
            }
          }
        }
        setItems((prev) => reconcileInboxPreviewItems(prev, res.items));
      } catch (err) {
        if (
          controller.signal.aborted ||
          scanGenerationRef.current !== gen ||
          previewRequestSeqRef.current !== reqSeq
        ) {
          return;
        }
        setScanError(err instanceof ApiError ? err.message : 'Failed to preview inbox items');
      } finally {
        if (previewRequestSeqRef.current === reqSeq) {
          clearPreviewIndicatorTimer();
          if (previewAbortRef.current === controller) {
            previewAbortRef.current = null;
          }
          setPreviewing(false);
        }
      }
    },
    [clearPreviewIndicatorTimer]
  );

  const updateItemsAndPreview = useCallback(
    (updater: (prevItems: InboxStagedItem[]) => InboxStagedItem[], debounceMs = 0) => {
      if (isInboxLocked) return;
      cancelInFlightPreview();
      const prev = itemsRef.current;
      const next = updater(prev);
      itemsRef.current = next;
      setItems(next);

      if (next.length === prev.length) {
        const prevById = new Map(prev.map((it) => [it.id, it]));
        for (const item of next) {
          if (prevById.get(item.id) !== item) {
            pendingPreviewPatchesRef.current.set(item.id, item);
          }
        }
      } else {
        // Structural list change (e.g. split) — force full items preview
        pendingPreviewPatchesRef.current.clear();
      }

      const buildPatches = (): {
        patches?: Array<Partial<InboxStagedItem> & { id: string }>;
        snapshot?: Map<string, InboxStagedItem>;
      } => {
        if (pendingPreviewPatchesRef.current.size === 0) return {};
        const patches: Array<Partial<InboxStagedItem> & { id: string }> = [];
        const snapshot = new Map<string, InboxStagedItem>();
        for (const [id, item] of pendingPreviewPatchesRef.current.entries()) {
          // Omit heavy read-only fields (`embeddedMetadata`, `tracks`) when sending delta patches
          const { embeddedMetadata: _em, tracks: _tr, ...lightweight } = item;
          patches.push(lightweight);
          snapshot.set(id, item);
        }
        return { patches, snapshot };
      };

      if (previewTimerRef.current !== null) {
        window.clearTimeout(previewTimerRef.current);
        previewTimerRef.current = null;
      }
      if (debounceMs > 0) {
        pendingPreviewItemsRef.current = next;
        previewTimerRef.current = window.setTimeout(() => {
          previewTimerRef.current = null;
          pendingPreviewItemsRef.current = null;
          const { patches, snapshot } = buildPatches();
          void runPreview(next, patches, snapshot);
        }, debounceMs);
      } else {
        pendingPreviewItemsRef.current = null;
        const { patches, snapshot } = buildPatches();
        void runPreview(next, patches, snapshot);
      }
    },
    [cancelInFlightPreview, isInboxLocked, runPreview]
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

  const [splittingItemId, setSplittingItemId] = useState<string | null>(null);
  const splittingItemIdRef = useRef<string | null>(null);
  const initialMatchNarratorRef = useRef<string>('');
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
    ]
  );

  const selectedItems = useMemo(() => filteredItems.filter((it) => it.selected), [filteredItems]);
  const selectedReadyItems = useMemo(
    () => selectedItems.filter((it) => it.status === 'ready'),
    [selectedItems]
  );
  const allFilteredSelected = filteredItems.length > 0 && filteredItems.every((it) => it.selected);

  const handleToggleAll = () => {
    if (isInboxLocked || filteredItems.length === 0) return;
    updateItemsAndPreview((prev) => toggleInboxItemsSelection(prev, filteredItems), 250);
  };

  const handleBulkAssignLibrary = (libId: string) => {
    if (isInboxLocked || !libId || selectedItems.length === 0) return;
    const lib = libraryById.get(libId);
    const defaultFolderId = lib?.folders[0]?.id ?? '';
    const selectedIds = new Set(selectedItems.map((it) => it.id));
    updateItemsAndPreview((prev) =>
      assignInboxLibraryToItems(prev, selectedIds, libId, defaultFolderId)
    );
  };

  const handleImportSelected = async () => {
    if (selectedReadyItems.length === 0 || isInboxLocked) return;
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    pendingPreviewItemsRef.current = null;
    pendingPreviewPatchesRef.current.clear();
    cancelInFlightPreview();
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
  };

  const openAudibleSearchModal = useCallback(
    (item: InboxStagedItem) => {
      if (isInboxLocked) return;
      const initialNarrator = item.narrators.join(', ');
      initialMatchNarratorRef.current = initialNarrator;
      setMatchingItem(item);
      setMatchMediaType(item.mediaKind === 'ebook' ? 'ebook' : 'audiobook');
      setMatchProvider('auto');
      setMatchRegion(config?.audibleRegion ?? regionInput);
      setMatchQueryTitle(item.title);
      setMatchQueryAuthor(item.authors[0] ?? '');
      setMatchQueryNarrator(initialNarrator);
      setMatchQueryPublisher(item.publisher ?? '');
      setMatchQuerySeries(item.series ?? '');
      setMatchQuerySeriesIndex(item.seriesIndex ?? '');
      setMatchQueryAsin(item.asin ?? '');
      setMatchResults([]);
      setMatchConfidences({});
      setMatchSearchInfo(null);
      setMatchHasSearched(false);
      setMatchSearchError(null);
    },
    [config?.audibleRegion, isInboxLocked, regionInput]
  );

  const runAudibleSearch = async (
    title: string,
    author: string,
    asin: string,
    provider: QuickMatchProvider = matchProvider,
    itemContext: InboxStagedItem | null = matchingItem,
    narrator: string = matchQueryNarrator,
    region: AudibleRegion = matchRegion,
    publisher: string = matchQueryPublisher,
    series: string = matchQuerySeries,
    seriesIndex: string = matchQuerySeriesIndex,
    mediaType: 'audiobook' | 'ebook' = matchMediaType
  ) => {
    const effectiveMediaType: 'audiobook' | 'ebook' =
      itemContext?.mediaKind === 'ebook' ? 'ebook' : mediaType;
    const isEbookSearch = effectiveMediaType === 'ebook';
    if (
      !title.trim() &&
      !author.trim() &&
      !narrator.trim() &&
      !publisher.trim() &&
      !series.trim() &&
      !asin.trim() &&
      !itemContext?.isbn?.trim()
    )
      return;
    const seq = ++matchSearchSeqRef.current;
    matchSearchAbortRef.current?.abort();
    const controller = new AbortController();
    matchSearchAbortRef.current = controller;
    setMatchSearching(true);
    setMatchHasSearched(true);
    setMatchSearchError(null);
    const parsedNarrators = isEbookSearch
      ? []
      : narrator
          .split(/[,;]+/)
          .map((n) => n.trim())
          .filter(Boolean);
    const narratorExplicitlyEdited =
      parsedNarrators.length > 0 && narrator.trim() !== initialMatchNarratorRef.current.trim();
    try {
      const res = await inboxApi.searchInboxAudible(
        {
          title: title.trim() || undefined,
          author: author.trim() || undefined,
          publisher: publisher.trim() || undefined,
          series: series.trim() || undefined,
          seriesIndex: seriesIndex.trim() || undefined,
          asin: asin.trim() || undefined,
          isbn: itemContext?.isbn?.trim() || undefined,
          durationSec: isEbookSearch ? undefined : itemContext?.durationSec,
          narrators: parsedNarrators.length > 0 ? parsedNarrators : undefined,
          explicitNarrator: narratorExplicitlyEdited,
          relativePath: itemContext?.sourceRelativePath,
          region,
          provider,
          mediaType: isEbookSearch ? 'ebook' : undefined,
        },
        { signal: controller.signal }
      );
      if (seq !== matchSearchSeqRef.current || controller.signal.aborted) return;
      setMatchResults(res.items);
      setMatchConfidences(res.confidences ?? {});
      setMatchSearchInfo(res.searchInfo ?? null);
    } catch (err) {
      if (seq !== matchSearchSeqRef.current || controller.signal.aborted) return;
      setMatchSearchError(err instanceof ApiError ? err.message : 'Metadata search failed');
    } finally {
      if (seq === matchSearchSeqRef.current) {
        if (matchSearchAbortRef.current === controller) {
          matchSearchAbortRef.current = null;
        }
        setMatchSearching(false);
      }
    }
  };

  const applyAudibleMatch = (
    match: AudibleBookMatch,
    selectedFields?: Set<InboxManualMatchFieldKey>
  ) => {
    if (!matchingItem) return;
    const targetId = matchingItem.id;
    const useField = (key: InboxManualMatchFieldKey) => !selectedFields || selectedFields.has(key);
    closeAudibleSearchModal();
    const isEbookSupplementalCherryPick =
      matchMediaType === 'ebook' &&
      matchingItem.mediaKind !== 'ebook' &&
      matchingItem.matchStatus !== 'unmatched' &&
      Boolean(selectedFields && !selectedFields.has('title'));
    const useExcludeTranslators = config?.excludeTranslators ?? excludeTranslatorsInput;
    updateItemAndPreview(targetId, (item) => ({
      ...item,
      importAction: undefined,
      forceCreateNew: false,
      targetBookId: null,
      replaceExistingEbook: false,
      title: useField('title') ? match.title || item.title : item.title,
      subtitle: useField('subtitle') ? match.subtitle : item.subtitle,
      authors: useField('authors')
        ? useExcludeTranslators
          ? filterTranslatorAuthors(normalizeAuthorNames(match.authors))
          : normalizeAuthorNames(match.authors)
        : item.authors,
      narrators: useField('narrators') ? match.narrators : item.narrators,
      series: useField('series') ? (match.seriesList[0]?.name ?? null) : item.series,
      seriesIndex: useField('series') ? (match.seriesList[0]?.sequence ?? null) : item.seriesIndex,
      publishedYear: useField('published') ? match.publishedYear : item.publishedYear,
      publishedDate: useField('published') ? match.publishedDate : item.publishedDate,
      publisher: useField('publisher') ? match.publisher : item.publisher,
      description: useField('description') ? match.description : item.description,
      genres: useField('genres') ? match.genres : item.genres,
      tags: useField('tags') ? match.tags : item.tags,
      language: useField('language') ? match.language : item.language,
      asin: useField('asin') ? match.asin || null : item.asin,
      isbn: useField('isbn') ? match.isbn : item.isbn,
      explicit: useField('explicit') ? match.explicit : item.explicit,
      abridged: useField('abridged') ? match.abridged : item.abridged,
      dramatized: useField('dramatized') ? Boolean(match.dramatized) : item.dramatized,
      coverUrl: useField('cover') ? (match.coverUrl ?? item.coverUrl) : item.coverUrl,
      ...(isEbookSupplementalCherryPick
        ? {}
        : {
            matchStatus: 'manual' as const,
            matchConfidence: 100,
            matchBreakdown: 'Manually selected match',
            matchedSource:
              !match.source || match.source === 'audible' || match.source === 'audnexus'
                ? `audible:${match.region}`
                : match.source,
            matchedSourceUrl: match.sourceUrl?.trim() || null,
            matchedMethod: 'manual' as const,
            matchedAt: new Date().toISOString(),
          }),
    }));
  };

  const toggleTracksExpanded = useCallback((id: string) => {
    setExpandedTracksById((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const openDeleteModal = useCallback(
    (targets: InboxStagedItem[]) => {
      if (isInboxLocked || targets.length === 0) return;
      setDeleteError(null);
      setDeleteTargets(targets);
    },
    [isInboxLocked]
  );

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
  };

  const handleToggleItemPreviewStable = useCallback(
    (target: InboxStagedItem) => {
      if (isInboxLocked) return;
      void handleToggleItemPreview(target);
    },
    [handleToggleItemPreview, isInboxLocked]
  );

  const handleSeekItemPreviewStable = useCallback(
    (target: InboxStagedItem, deltaSec: number) => {
      if (isInboxLocked) return;
      handleSeekItemPreview(target, deltaSec);
    },
    [handleSeekItemPreview, isInboxLocked]
  );

  const handleSplitItemStable = useCallback(
    (it: InboxStagedItem) => {
      void handleSplitItem(it);
    },
    [handleSplitItem]
  );

  const handleOpenDeleteSingle = useCallback(
    (target: InboxStagedItem) => {
      openDeleteModal([target]);
    },
    [openDeleteModal]
  );

  const handleRevertEmbeddedFields = useCallback(
    (
      target: InboxStagedItem,
      fields: EmbeddedMetadataFieldKey[],
      source?: EmbeddedMetadataSource
    ) => {
      const emb = source ?? target.embeddedMetadata;
      if (!emb || fields.length === 0) return;
      const revertSet = new Set(fields);
      const bibliographicReverted =
        revertSet.has('title') ||
        revertSet.has('authors') ||
        revertSet.has('narrators') ||
        revertSet.has('series') ||
        revertSet.has('asin') ||
        revertSet.has('isbn');
      updateItemAndPreview(target.id, (cur) => ({
        ...cur,
        ...(bibliographicReverted
          ? {
              importAction: undefined,
              forceCreateNew: false,
              targetBookId: null,
              replaceExistingEbook: false,
            }
          : {}),
        ...(revertSet.has('title') ? { title: emb.title } : {}),
        ...(revertSet.has('subtitle') ? { subtitle: emb.subtitle } : {}),
        ...(revertSet.has('authors') ? { authors: [...emb.authors] } : {}),
        ...(revertSet.has('narrators') ? { narrators: [...emb.narrators] } : {}),
        ...(revertSet.has('series') ? { series: emb.series, seriesIndex: emb.seriesIndex } : {}),
        ...(revertSet.has('published')
          ? { publishedYear: emb.publishedYear, publishedDate: emb.publishedDate }
          : {}),
        ...(revertSet.has('publisher') ? { publisher: emb.publisher } : {}),
        ...(revertSet.has('description') ? { description: emb.description } : {}),
        ...(revertSet.has('genres') ? { genres: [...emb.genres] } : {}),
        ...(revertSet.has('tags') ? { tags: [...emb.tags] } : {}),
        ...(revertSet.has('language') ? { language: emb.language } : {}),
        ...(revertSet.has('asin') ? { asin: emb.asin } : {}),
        ...(revertSet.has('isbn') ? { isbn: emb.isbn } : {}),
        ...(revertSet.has('flags')
          ? {
              explicit: emb.explicit,
              abridged: emb.abridged,
              dramatized: emb.dramatized,
            }
          : {}),
      }));
    },
    [updateItemAndPreview]
  );

  const handleResetToEmbeddedMetadata = useCallback(
    (target: InboxStagedItem) => {
      const emb = target.embeddedMetadata;
      if (!emb) return;
      updateItemAndPreview(target.id, (cur) => ({
        ...cur,
        importAction: undefined,
        forceCreateNew: false,
        targetBookId: null,
        replaceExistingEbook: false,
        title: emb.title,
        subtitle: emb.subtitle,
        authors: [...emb.authors],
        narrators: [...emb.narrators],
        series: emb.series,
        seriesIndex: emb.seriesIndex,
        publishedYear: emb.publishedYear,
        publishedDate: emb.publishedDate,
        publisher: emb.publisher,
        description: emb.description,
        genres: [...emb.genres],
        tags: [...emb.tags],
        language: emb.language,
        asin: emb.asin,
        isbn: emb.isbn,
        explicit: emb.explicit,
        abridged: emb.abridged,
        dramatized: emb.dramatized,
        coverUrl: null,
        matchStatus: 'unmatched',
        matchConfidence: null,
        matchBreakdown: null,
        matchedSource: null,
        matchedSourceUrl: null,
        matchedMethod: null,
        matchedAt: null,
      }));
    },
    [updateItemAndPreview]
  );

  const getLinkedSeriesIds = useCallback(
    (itemId: string, mode: InboxGroupMode) => findSeriesSyncItemIds(itemsRef.current, itemId, mode),
    []
  );

  const handleCustomSearchLinksChange = useCallback(
    (links: CustomSearchLink[]) => {
      updatePreferences({ customSearchLinks: links });
    },
    [updatePreferences]
  );

  const resetConfigDrafts = useCallback(() => {
    if (!config) return;
    setInboxPathInput(config.inboxPath ?? '');
    setDefaultLibraryIdInput(config.defaultLibraryId ?? '');
    setRegionInput(config.audibleRegion);
    setAutoQuickMatchInput(config.autoQuickMatch);
    setExcludeTranslatorsInput(config.excludeTranslators ?? true);
    setAnalyzeLoudnessInput(config.analyzeLoudness ?? true);
    setRoutingRulesInput(config.routingRules ?? []);
    setConfigError(null);
  }, [config]);

  const isConfigDirty = useMemo(() => {
    if (!config) return false;
    return (
      inboxPathInput.trim() !== (config.inboxPath ?? '').trim() ||
      (defaultLibraryIdInput || '') !== (config.defaultLibraryId ?? '') ||
      regionInput !== config.audibleRegion ||
      autoQuickMatchInput !== config.autoQuickMatch ||
      excludeTranslatorsInput !== (config.excludeTranslators ?? true) ||
      analyzeLoudnessInput !== (config.analyzeLoudness ?? true) ||
      JSON.stringify(routingRulesInput) !== JSON.stringify(config.routingRules ?? [])
    );
  }, [
    analyzeLoudnessInput,
    autoQuickMatchInput,
    config,
    defaultLibraryIdInput,
    excludeTranslatorsInput,
    inboxPathInput,
    regionInput,
    routingRulesInput,
  ]);

  if (initialLoadPending || (!librariesLoaded && libraries.length === 0)) {
    return <PageLoadingPlaceholder active={true} variant="default" />;
  }

  return (
    <div className="space-y-3">
      {/* Page Header & Controls */}
      <PageHeader
        singleRow
        innerClassName="mx-auto max-w-6xl"
        left={
          <>
            <h1 className="truncate text-lg font-bold text-stone-100">{t('title')}</h1>
            {!loadingConfig && config && !config.valid && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300 ring-1 ring-amber-500/30">
                <AlertTriangle className="h-3 w-3" />
                {config.inboxPath ? t('status.invalidPath') : t('status.notConfigured')}
              </span>
            )}
          </>
        }
        controls={
          <>
            <button
              type="button"
              onClick={() => {
                if (!isInboxLocked) {
                  setSettingsOpen((prev) => {
                    if (prev) resetConfigDrafts();
                    return !prev;
                  });
                }
              }}
              disabled={isInboxLocked}
              aria-label={t('actions.configureAria')}
              title={t('actions.configure')}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:gap-1.5 sm:px-3 ${
                settingsOpen
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                  : 'border-stone-700 bg-stone-900 text-stone-200 hover:bg-stone-800'
              }`}
            >
              <Settings className="h-4 w-4 shrink-0 sm:h-3.5 sm:w-3.5" />
              <span className="hidden sm:inline">{t('actions.configure')}</span>
            </button>

            {onStartUpload && (
              <button
                type="button"
                onClick={() => setUploadModalOpen(true)}
                disabled={!config?.valid || isUploading || isInboxLocked}
                aria-label={isUploading ? t('actions.uploading') : t('actions.upload')}
                title={isUploading ? t('actions.uploading') : t('actions.upload')}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-stone-700 bg-stone-900 text-xs font-medium text-stone-200 transition hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:gap-1.5 sm:px-3"
              >
                {isUploading ? (
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-400 sm:h-3.5 sm:w-3.5" />
                ) : (
                  <Upload className="h-4 w-4 shrink-0 text-amber-400 sm:h-3.5 sm:w-3.5" />
                )}
                <span className="hidden sm:inline">
                  {isUploading ? t('actions.uploading') : t('actions.upload')}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={openScanConfirmModal}
              disabled={isScanning || !config?.valid || isInboxLocked}
              aria-label={isScanning ? t('actions.scanningAria') : t('actions.scan')}
              title={isScanning ? t('actions.scanning') : t('actions.scan')}
              className={`inline-flex h-9 items-center justify-center rounded-xl bg-amber-500 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:gap-1.5 sm:px-3 ${
                items.length > 0 ? 'w-9' : 'gap-1.5 px-2.5'
              }`}
            >
              {isScanning ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5 shrink-0" />
              )}
              {items.length === 0 && (
                <span className="sm:hidden">
                  {isScanning ? t('actions.scanning') : t('actions.scanShort')}
                </span>
              )}
              <span className="hidden sm:inline">
                {isScanning ? t('actions.scanning') : t('actions.scan')}
              </span>
            </button>

            {selectedItems.length > 0 && (
              <button
                type="button"
                onClick={() => openDeleteModal(selectedItems)}
                disabled={isScanning || isInboxLocked}
                aria-label={t('actions.deleteSelected', { count: selectedItems.length })}
                title={t('actions.deleteSelected', { count: selectedItems.length })}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-600 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-50 md:w-auto md:gap-1.5 md:px-3"
              >
                {isDeletingJob ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5 shrink-0" />
                )}
                <span className="hidden md:inline lg:hidden">
                  {t('actions.deleteShort', { count: selectedItems.length })}
                </span>
                <span className="hidden lg:inline">
                  {t('actions.deleteSelected', { count: selectedItems.length })}
                </span>
              </button>
            )}

            {items.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (selectedReadyItems.length > 0 && !isInboxLocked) {
                    setImportConfirmOpen(true);
                  }
                }}
                disabled={selectedReadyItems.length === 0 || isScanning || isInboxLocked}
                aria-label={t('actions.importSelected', { count: selectedReadyItems.length })}
                title={t('actions.importSelected', { count: selectedReadyItems.length })}
                className="theme-accent-2-solid inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50 sm:px-3 md:gap-2 md:px-3.5"
              >
                {isImporting ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                ) : (
                  <FolderInput className="h-3.5 w-3.5 shrink-0" />
                )}
                <span className="md:hidden">
                  {t('actions.importShort', { count: selectedReadyItems.length })}
                </span>
                <span className="hidden md:inline">
                  {t('actions.importSelected', { count: selectedReadyItems.length })}
                </span>
              </button>
            )}
          </>
        }
      />

      <div className="mx-auto max-w-6xl space-y-3">
        {config?.inboxPath && (
          <div className="flex items-center justify-between gap-3 px-0.5 text-[11px] text-stone-500">
            <span className="min-w-0 truncate font-mono">
              Inbox: <span className="text-stone-400">{config.inboxPath}</span>
            </span>
            {scannedAt && (
              <span className="shrink-0 tabular-nums">
                Scanned {new Date(scannedAt).toLocaleTimeString()}
              </span>
            )}
          </div>
        )}

        {uploadModalOpen && (
          <InboxUploadModal
            isOpen={uploadModalOpen}
            inboxPath={config?.inboxPath ?? null}
            isUploading={isUploading}
            onClose={() => setUploadModalOpen(false)}
            onStartUpload={(files, opts) => {
              onStartUpload?.(files, {
                autoScan: opts.autoScan,
                region: config?.audibleRegion ?? regionInput,
                autoQuickMatch: config?.autoQuickMatch ?? autoQuickMatchInput,
              });
            }}
          />
        )}

        {settingsOpen && (
          <InboxConfigPanel
            config={config}
            libraries={libraries}
            inboxPathInput={inboxPathInput}
            defaultLibraryIdInput={defaultLibraryIdInput}
            regionInput={regionInput}
            autoQuickMatchInput={autoQuickMatchInput}
            excludeTranslatorsInput={excludeTranslatorsInput}
            analyzeLoudnessInput={analyzeLoudnessInput}
            routingRulesInput={routingRulesInput}
            savingConfig={savingConfig}
            isDirty={isConfigDirty}
            configError={configError}
            onInboxPathChange={setInboxPathInput}
            onDefaultLibraryIdChange={setDefaultLibraryIdInput}
            onRegionChange={setRegionInput}
            onAutoQuickMatchChange={setAutoQuickMatchInput}
            onExcludeTranslatorsChange={setExcludeTranslatorsInput}
            onAnalyzeLoudnessChange={setAnalyzeLoudnessInput}
            onRoutingRulesChange={setRoutingRulesInput}
            onOpenFolderBrowser={openFolderBrowser}
            onSaveConfig={(e) => void handleSaveConfig(e)}
            onClose={() => {
              resetConfigDrafts();
              setSettingsOpen(false);
            }}
          />
        )}

        {scanError && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/40 px-4 py-3 text-sm text-rose-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <span>{scanError}</span>
          </div>
        )}

        {showLockBanner && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200"
          >
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-400" />
            <div className="min-w-0 flex-1 truncate">
              <span className="font-semibold text-amber-100">
                {isImporting
                  ? 'Importing books…'
                  : isDeletingJob
                    ? 'Deleting from inbox…'
                    : 'Scanning inbox…'}
              </span>{' '}
              {(() => {
                if (isImporting || isDeletingJob) {
                  const job = isImporting ? activeImportJob : activeDeleteJob;
                  if (job && job.totalBooks > 0) {
                    return (
                      <span>
                        ({job.completedBooks}/{job.totalBooks})
                        {job.currentBookTitle ? ` — ${job.currentBookTitle}` : ''} · Controls are
                        locked until this finishes.
                      </span>
                    );
                  }
                  return <span>Controls are locked until this finishes.</span>;
                }
                if (activeScanJob?.stage) {
                  return (
                    <span>
                      {activeScanJob.stage}
                      {activeScanJob.totalBooks > 0
                        ? ` (${activeScanJob.completedBooks}/${activeScanJob.totalBooks})`
                        : ''}
                      {activeScanJob.currentBookTitle ? ` — ${activeScanJob.currentBookTitle}` : ''}{' '}
                      · Controls are locked until this finishes.
                    </span>
                  );
                }
                return <span>Controls are locked until this finishes.</span>;
              })()}
            </div>
          </div>
        )}

        {/* Empty / Scanning / Waiting State */}
        {!loadingConfig && items.length === 0 && (
          <div className="rounded-2xl border border-dashed border-stone-800 bg-stone-900/40 px-6 py-12 text-center">
            {isScanning ? (
              <>
                <Loader2 className="mx-auto h-10 w-10 animate-spin text-amber-400" />
                <h2 className="mt-3 text-base font-semibold text-stone-200">Scanning inbox…</h2>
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
                <h2 className="mt-3 text-base font-semibold text-stone-200">
                  {liveInboxCount} audiobook{liveInboxCount === 1 ? '' : 's'} waiting in inbox
                </h2>
                <p className="mx-auto mt-1 max-w-md text-sm text-stone-400">
                  Scan your inbox to probe audio tags, match on Audible, and preview library
                  placement.
                </p>
                <button
                  type="button"
                  onClick={openScanConfirmModal}
                  disabled={isInboxLocked}
                  className="mt-4 inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <RefreshCw className="h-4 w-4" />
                  Scan Inbox
                </button>
              </>
            ) : (
              <>
                <Inbox className="mx-auto h-10 w-10 text-stone-600" />
                <h2 className="mt-3 text-base font-semibold text-stone-200">
                  {scannedAt ? 'No audiobooks in inbox' : 'Ready to scan your inbox'}
                </h2>
                <p className="mx-auto mt-1 max-w-md text-sm text-stone-400">
                  {config?.valid
                    ? `Drop .m4b, .mp3, .m4a, .opus, .ogg, or audio-only .mp4 audiobook files or folders into ${config.inboxPath} and click "Scan Inbox" to review and organize them.`
                    : 'Configure a valid inbox directory above to get started.'}
                </p>
              </>
            )}
          </div>
        )}

        {/* Bulk Actions & Search Toolbar */}
        {items.length > 0 && (
          <div className="space-y-2.5 rounded-2xl border border-stone-800/80 bg-stone-900/60 p-2.5 sm:p-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <ClearableInput
                  id="inbox-search"
                  name="inboxSearch"
                  type="search"
                  value={searchQuery}
                  onChange={(e) => handleSearchChange(e.target.value)}
                  onClear={() => handleSearchChange('')}
                  placeholder="Search title, author, narrator, series, path…"
                  aria-label="Search inbox audiobooks"
                  clearLabel="Clear search"
                  clearSize="sm"
                  wrapperClassName="min-w-0 flex-1"
                  leftAdornment={
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-500" />
                  }
                  className="min-h-9 w-full rounded-xl border border-stone-800 bg-stone-950/70 py-2 pl-8 text-xs leading-4 text-stone-100 placeholder:text-stone-500 focus:border-amber-500/60 focus:outline-none focus:ring-2 focus:ring-amber-500/15"
                />
                {trimmedSearchQuery && (
                  <span className="shrink-0 text-xs text-stone-400 tabular-nums">
                    {filteredItems.length} of {items.length}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                <Select
                  id="inbox-group-mode"
                  ariaLabel="Inbox grouping mode"
                  value={groupMode}
                  onChange={(val) => handleGroupModeChange(val as InboxGroupMode)}
                  options={INBOX_GROUP_MODE_OPTIONS.map((opt) => ({
                    value: opt.value,
                    label: opt.label,
                  }))}
                  size="sm"
                  variant="surface"
                  className="flex-1 sm:flex-initial sm:shrink-0"
                  triggerClassName="min-h-9 rounded-xl border-stone-800 bg-stone-950/70 text-xs font-medium text-stone-200"
                />
                <Select
                  id="inbox-sort-by"
                  ariaLabel="Inbox sort order"
                  value={sortBy}
                  onChange={(val) => handleSortByChange(val as InboxSortBy)}
                  onReselect={handleToggleSortDir}
                  options={INBOX_SORT_BY_OPTIONS.map((opt) => ({
                    value: opt.value,
                    label:
                      opt.value === sortBy
                        ? `${opt.label} ${sortDir === 'asc' ? '↑' : '↓'}`
                        : opt.label,
                    title:
                      opt.value === sortBy
                        ? `${opt.label} (${sortDir === 'asc' ? 'ascending' : 'descending'} — click again to reverse)`
                        : opt.label,
                  }))}
                  size="sm"
                  variant="surface"
                  className="flex-1 sm:flex-initial sm:shrink-0"
                  triggerClassName="min-h-9 rounded-xl border-stone-800 bg-stone-950/70 text-xs font-medium text-stone-200"
                />
              </div>
            </div>

            <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center md:justify-between md:gap-3">
              <div className="flex min-w-0 items-center gap-2 md:gap-3">
                <button
                  type="button"
                  onClick={handleToggleAll}
                  disabled={filteredItems.length === 0 || isInboxLocked}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-2.5 text-xs font-medium text-stone-200 hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-50 md:gap-2 md:px-3"
                >
                  <Check className="h-3.5 w-3.5 text-amber-400" />
                  {allFilteredSelected ? 'Deselect All' : 'Select All'}
                </button>

                <span className="min-w-0 truncate text-xs text-stone-400 tabular-nums">
                  {selectedItems.length} selected
                  {selectedItems.length > 0 &&
                    selectedReadyItems.length !== selectedItems.length && (
                      <>
                        {' · '}
                        <span className="text-emerald-400">{selectedReadyItems.length} ready</span>
                      </>
                    )}
                  {previewing && <span className="ml-1.5 text-amber-400">Updating…</span>}
                </span>
              </div>

              {selectedItems.length > 0 && libraries.length > 1 && (
                <div className="flex flex-wrap items-center justify-end gap-2 md:gap-2.5">
                  <Select
                    id="inbox-bulk-library"
                    value=""
                    placeholder="Assign library…"
                    disabled={isInboxLocked}
                    onChange={handleBulkAssignLibrary}
                    ariaLabel="Set library for selected items"
                    variant="surface"
                    className="min-w-0 flex-1 md:flex-initial"
                    triggerClassName="h-8 rounded-xl border-stone-700 md:px-3"
                    options={libraries.map((lib) => ({ value: lib.id, label: lib.name }))}
                  />
                </div>
              )}
            </div>
          </div>
        )}

        {/* Empty Search Results State */}
        {items.length > 0 && filteredItems.length === 0 && (
          <div className="rounded-2xl border border-dashed border-stone-800 bg-stone-900/40 px-6 py-10 text-center">
            <Search className="mx-auto h-8 w-8 text-stone-600" />
            <h2 className="mt-3 text-sm font-semibold text-stone-200">No matching audiobooks</h2>
            <p className="mx-auto mt-1 max-w-md text-xs text-stone-400">
              No staged audiobooks match “{trimmedSearchQuery}”.
            </p>
            <button
              type="button"
              onClick={() => handleSearchChange('')}
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-900 px-3.5 py-1.5 text-xs font-medium text-stone-200 transition hover:bg-stone-800"
            >
              Clear search
            </button>
          </div>
        )}

        {/* Staged Items View */}
        {groupedItems.length > 0 &&
          (() => {
            const sharedItemProps: InboxItemSharedProps = {
              allItems: items,
              getLinkedSeriesIds,
              groupMode,
              libraries,
              libraryById,
              inboxPath: config?.inboxPath,
              defaultAudibleRegion: config?.audibleRegion,
              linksRegionOverride,
              customSearchLinks,
              searchLinksLayout,
              expandedTracksById,
              previewItemId,
              previewPlaying,
              previewLoading,
              previewTimeSec,
              previewError,
              disableDelete: isScanning || isInboxLocked,
              locked: isInboxLocked,
              highlightedItemId,
              splittingItemId,
              onJumpToItem: handleJumpToItem,
              onSplitItem: handleSplitItemStable,
              onUpdateItemAndPreview: updateItemAndPreview,
              onUpdateItemsAndPreview: updateItemsAndPreview,
              onToggleTracksExpanded: toggleTracksExpanded,
              onToggleItemPreview: handleToggleItemPreviewStable,
              onSeekItemPreview: handleSeekItemPreviewStable,
              onOpenAudibleSearchModal: openAudibleSearchModal,
              onOpenEmbeddedMetadataModal: setEmbeddedMetadataItem,
              onOpenEbookPreview: setEbookPreviewItem,
              onOpenDeleteModal: handleOpenDeleteSingle,
              onOpenCoverLightbox: setCoverLightbox,
              onLinksRegionChange: handleLinksRegionChange,
              onCustomSearchLinksChange: handleCustomSearchLinksChange,
            };

            return (
              <div
                ref={inboxListRef}
                className="relative"
                style={{ height: inboxVirtual.totalSize }}
              >
                {inboxVirtual.virtualItems.map((virtualRow) => {
                  const row = virtualRows[virtualRow.index];
                  if (!row) return null;

                  let content: React.ReactNode;
                  if (row.kind === 'standalone') {
                    content = (
                      <div className="pb-4">
                        {renderInboxStagedItemCard(row.item, sharedItemProps)}
                      </div>
                    );
                  } else if (row.kind === 'group-header') {
                    const group = row.group;
                    const meta = groupMetaByKey.get(row.groupKey);
                    if (group.kind === 'folder') {
                      content = (
                        <InboxFolderGroup
                          folderPath={group.folderPath}
                          items={group.items}
                          groupItemsAll={meta?.groupItemsAll}
                          headerOnly
                          libraries={libraries}
                          libraryById={libraryById}
                          locked={isInboxLocked}
                          onUpdateItemsAndPreview={updateItemsAndPreview}
                        />
                      );
                    } else if (group.kind === 'narrator') {
                      content = (
                        <InboxNarratorGroup
                          narratorName={group.narratorName}
                          items={group.items}
                          groupItemsAll={meta?.groupItemsAll}
                          headerOnly
                          libraries={libraries}
                          libraryById={libraryById}
                          locked={isInboxLocked}
                          onUpdateItemsAndPreview={updateItemsAndPreview}
                        />
                      );
                    } else {
                      const matchPrimaryNarrator = groupMode === 'series_narrator';
                      content = (
                        <InboxSeriesGroup
                          seriesName={group.seriesName}
                          matchPrimaryNarrator={matchPrimaryNarrator}
                          items={group.items}
                          groupItemsAll={meta?.groupItemsAll}
                          headerOnly
                          libraries={libraries}
                          libraryById={libraryById}
                          locked={isInboxLocked}
                          onUpdateItemsAndPreview={updateItemsAndPreview}
                        />
                      );
                    }
                  } else {
                    const meta = groupMetaByKey.get(row.groupKey);
                    content = (
                      <div className={row.isLastInGroup ? 'pb-4' : undefined}>
                        <div
                          className={`border-x border-stone-800/80 bg-stone-950/35 px-2.5 pt-3 sm:px-3.5${
                            row.isLastInGroup ? ' rounded-b-2xl border-b pb-2.5 sm:pb-3.5' : ''
                          }`}
                        >
                          {renderInboxStagedItemCard(
                            row.item,
                            sharedItemProps,
                            meta?.cardGroupOptions
                          )}
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={virtualRow.key}
                      ref={inboxVirtual.measureElement}
                      data-index={virtualRow.index}
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        width: '100%',
                        transform: `translateY(${virtualRow.start - inboxVirtual.scrollMargin}px)`,
                      }}
                    >
                      {content}
                    </div>
                  );
                })}
              </div>
            );
          })()}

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
            matchRegion={matchRegion}
            matchMediaType={matchMediaType}
            onBatchJobStarted={onBatchJobStarted}
            providerOptions={matchProviderOptions}
            matchQueryTitle={matchQueryTitle}
            matchQueryAuthor={matchQueryAuthor}
            matchQueryNarrator={matchQueryNarrator}
            matchQueryPublisher={matchQueryPublisher}
            matchQuerySeries={matchQuerySeries}
            matchQuerySeriesIndex={matchQuerySeriesIndex}
            matchQueryAsin={matchQueryAsin}
            matchSearching={matchSearching}
            matchHasSearched={matchHasSearched}
            matchSearchError={matchSearchError}
            matchResults={matchResults}
            matchConfidences={matchConfidences}
            matchSearchInfo={matchSearchInfo}
            onMediaTypeChange={(nextMediaType) => {
              const nextProvider: QuickMatchProvider =
                nextMediaType === 'ebook' &&
                (matchProvider === 'audible' ||
                  matchProvider === 'librivox' ||
                  matchProvider === 'internet_archive')
                  ? 'auto'
                  : matchProvider;
              setMatchMediaType(nextMediaType);
              setMatchProvider(nextProvider);
              setMatchResults([]);
              setMatchConfidences({});
              setMatchSearchInfo(null);
              void runAudibleSearch(
                matchQueryTitle,
                matchQueryAuthor,
                matchQueryAsin,
                nextProvider,
                matchingItem,
                matchQueryNarrator,
                matchRegion,
                matchQueryPublisher,
                matchQuerySeries,
                matchQuerySeriesIndex,
                nextMediaType
              );
            }}
            onProviderChange={(nextProvider) => {
              setMatchProvider(nextProvider);
              if (matchHasSearched) {
                void runAudibleSearch(
                  matchQueryTitle,
                  matchQueryAuthor,
                  matchQueryAsin,
                  nextProvider,
                  matchingItem,
                  matchQueryNarrator,
                  matchRegion,
                  matchQueryPublisher,
                  matchQuerySeries,
                  matchQuerySeriesIndex
                );
              }
            }}
            onRegionChange={(nextRegion) => {
              setMatchRegion(nextRegion);
              if (matchHasSearched) {
                void runAudibleSearch(
                  matchQueryTitle,
                  matchQueryAuthor,
                  matchQueryAsin,
                  matchProvider,
                  matchingItem,
                  matchQueryNarrator,
                  nextRegion,
                  matchQueryPublisher,
                  matchQuerySeries,
                  matchQuerySeriesIndex
                );
              }
            }}
            onTitleChange={setMatchQueryTitle}
            onAuthorChange={setMatchQueryAuthor}
            onNarratorChange={setMatchQueryNarrator}
            onPublisherChange={setMatchQueryPublisher}
            onSeriesChange={setMatchQuerySeries}
            onSeriesIndexChange={setMatchQuerySeriesIndex}
            onAsinChange={setMatchQueryAsin}
            onSearch={(overrides) =>
              void runAudibleSearch(
                overrides?.title ?? matchQueryTitle,
                overrides?.author ?? matchQueryAuthor,
                overrides?.asin ?? matchQueryAsin,
                matchProvider,
                matchingItem,
                overrides?.narrator ?? matchQueryNarrator,
                matchRegion,
                overrides?.publisher ?? matchQueryPublisher,
                overrides?.series ?? matchQuerySeries,
                overrides?.seriesIndex ?? matchQuerySeriesIndex
              )
            }
            onApplyMatch={applyAudibleMatch}
            onApplyAudioCredits={(selection) => {
              if (!matchingItem || selection.fields.length === 0) return;
              updateItemAndPreview(matchingItem.id, (prev) => ({
                ...prev,
                ...(selection.title !== undefined ? { title: selection.title } : {}),
                ...(selection.authors !== undefined ? { authors: selection.authors } : {}),
                ...(selection.narrators !== undefined ? { narrators: selection.narrators } : {}),
                ...(selection.series !== undefined
                  ? {
                      series: selection.series.name,
                      seriesIndex: selection.series.sequence,
                    }
                  : {}),
                ...(selection.publisher !== undefined ? { publisher: selection.publisher } : {}),
                ...(selection.publishedYear !== undefined
                  ? { publishedYear: selection.publishedYear }
                  : {}),
                ...(selection.abridged !== undefined ? { abridged: selection.abridged } : {}),
                ...(selection.dramatized !== undefined ? { dramatized: selection.dramatized } : {}),
                audioTranscript: selection.transcript?.trim() || prev.audioTranscript || null,
              }));
            }}
            onAudioTranscriptDetected={(transcript) => {
              if (!matchingItem) return;
              updateItemAndPreview(matchingItem.id, (prev) => ({
                ...prev,
                audioTranscript: transcript,
              }));
            }}
            onPreviewCover={setCoverLightbox}
            previewActive={previewItemId === matchingItem.id}
            previewPlaying={previewPlaying}
            previewLoading={previewLoading}
            previewTimeSec={previewItemId === matchingItem.id ? previewTimeSec : 0}
            previewError={previewError?.itemId === matchingItem.id ? previewError.message : null}
            onTogglePreview={() => void handleToggleItemPreview(matchingItem)}
            onSeekPreview={(deltaSec) => handleSeekItemPreview(matchingItem, deltaSec)}
            onOpenEbookPreview={() => setEbookPreviewItem(matchingItem)}
            onClose={closeAudibleSearchModal}
          />
        )}

        {embeddedMetadataItem && (
          <InboxEmbeddedMetadataModal
            item={embeddedMetadataItem}
            locked={isInboxLocked}
            onResetToEmbedded={handleResetToEmbeddedMetadata}
            onRevertFields={handleRevertEmbeddedFields}
            onClose={() => setEmbeddedMetadataItem(null)}
          />
        )}

        {ebookPreviewItem && (
          <InboxEbookPreviewModal
            item={ebookPreviewItem}
            onClose={() => setEbookPreviewItem(null)}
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

        {scanConfirmOpen && (
          <InboxScanConfirmModal
            inboxPath={config?.inboxPath ?? null}
            region={config?.audibleRegion ?? regionInput}
            autoQuickMatch={config?.autoQuickMatch ?? autoQuickMatchInput}
            items={items}
            liveInboxCount={liveInboxCount}
            scannedAt={scannedAt}
            starting={scanning}
            onConfirm={(opts) => void handleScanInbox(opts)}
            onClose={() => setScanConfirmOpen(false)}
          />
        )}

        {importConfirmOpen && (
          <InboxImportConfirmModal
            items={selectedReadyItems}
            skippedSelectedCount={Math.max(0, selectedItems.length - selectedReadyItems.length)}
            libraryById={libraryById}
            analyzeLoudness={config?.analyzeLoudness ?? analyzeLoudnessInput}
            importing={importing}
            onConfirm={() => void handleImportSelected()}
            onClose={() => setImportConfirmOpen(false)}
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
    </div>
  );
}

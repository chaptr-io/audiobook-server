import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FolderInput,
  FolderSync,
  Loader2,
  Settings2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  type MatchFilter,
  OrganizeOptionsStrip,
  type OrganizePageSize,
  type OrganizeSortBy,
  type PreviewFilter,
} from '../components/batch/organize/OrganizeOptionsStrip';
import { OrganizePlanItemRow } from '../components/batch/organize/OrganizePlanItemRow';
import {
  QuickEditBookMetadataModal,
  type QuickEditBookTarget,
} from '../components/batch/organize/QuickEditBookMetadataModal';
import { StickyToolbar } from '../components/ui/StickyToolbar';
import { usePlayerActions, usePlayerState } from '../context/PlayerContext';
import { releasePlayerIfTargetingBooks } from '../context/player/release-audio-handle';
import { ApiError, api } from '../lib/api';
import { parseOrganizeSearchParams } from '../lib/organize-route';
import { DEFAULT_ORGANIZATION_CONFIG } from '../lib/organizer-preview';
import type {
  BatchJob,
  LibrarySummary,
  OrganizeBookPlanItem,
  OrganizeConflictBookRef,
  OrganizePlan,
  OrganizeRequestInput,
} from '../types/api';

const ORGANIZE_PAGE_SIZE_STORAGE_KEY = 'audiobook-organize-page-size';
const VALID_ORGANIZE_PAGE_SIZES = new Set<OrganizePageSize>([10, 25, 50, 100]);
const MAX_PREVIEW_CACHE_ENTRIES = 12;
const organizePreviewCache = new Map<string, OrganizePlan>();

function setCachedOrganizePreview(key: string, plan: OrganizePlan) {
  if (organizePreviewCache.has(key)) {
    organizePreviewCache.delete(key);
  } else if (organizePreviewCache.size >= MAX_PREVIEW_CACHE_ENTRIES) {
    const oldestKey = organizePreviewCache.keys().next().value;
    if (oldestKey !== undefined) organizePreviewCache.delete(oldestKey);
  }
  organizePreviewCache.set(key, plan);
}

function readStoredOrganizePageSize(): OrganizePageSize {
  try {
    const raw = window.localStorage.getItem(ORGANIZE_PAGE_SIZE_STORAGE_KEY);
    if (!raw) return 10;
    const parsed = Number(raw) as OrganizePageSize;
    return VALID_ORGANIZE_PAGE_SIZES.has(parsed) ? parsed : 10;
  } catch {
    return 10;
  }
}

interface OrganizeFilesPageProps {
  libraries: LibrarySummary[];
  activeLibraryId: string | null;
  onEditLibrarySchema?: (library: LibrarySummary) => void;
  onLibraryUpdated?: (library: LibrarySummary) => void;
  onBooksChanged?: () => void;
  onStarted: (job: BatchJob, wasSelection: boolean) => void;
}

export function OrganizeFilesPage({
  libraries,
  activeLibraryId,
  onEditLibrarySchema,
  onBooksChanged,
  onStarted,
}: OrganizeFilesPageProps) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { book: activePlayerBook } = usePlayerState();
  const { closePlayer } = usePlayerActions();
  const player = useMemo(
    () => ({ book: activePlayerBook, closePlayer }),
    [activePlayerBook, closePlayer]
  );

  const parsedScope = useMemo(() => parseOrganizeSearchParams(searchParams), [searchParams]);

  const resolvedLibraryId = useMemo<string | null>(() => {
    if (parsedScope.mode !== 'library') return null;
    if (parsedScope.libraryId && libraries.some((l) => l.id === parsedScope.libraryId)) {
      return parsedScope.libraryId;
    }
    if (activeLibraryId && libraries.some((l) => l.id === activeLibraryId)) {
      return activeLibraryId;
    }
    return libraries[0]?.id ?? parsedScope.libraryId ?? null;
  }, [activeLibraryId, libraries, parsedScope]);

  const handleBack = useCallback(() => {
    if (window.history.length > 1) {
      navigate(-1);
    } else if (resolvedLibraryId) {
      navigate(`/library/${resolvedLibraryId}`);
    } else {
      navigate('/');
    }
  }, [navigate, resolvedLibraryId]);

  const handleOpenConflictBook = useCallback(
    (bookId: string) => {
      navigate(`/books/${bookId}`);
    },
    [navigate]
  );

  const [plan, setPlan] = useState<OrganizePlan | null>(null);

  const sourceLibraryId = useMemo<string | null>(() => {
    if (parsedScope.mode === 'library') {
      return resolvedLibraryId;
    }
    if (parsedScope.mode === 'series' && parsedScope.libraryId) {
      return parsedScope.libraryId;
    }
    if (plan && plan.items.length > 0) {
      const libIds = new Set(plan.items.map((item) => item.libraryId).filter(Boolean));
      if (libIds.size === 1) return Array.from(libIds)[0]!;
    }
    return null;
  }, [parsedScope, plan, resolvedLibraryId]);

  const [selectedTargetLibraryId, setSelectedTargetLibraryId] = useState<string>(() => {
    if (parsedScope.mode !== 'library' && parsedScope.initialIntent === 'move') {
      const firstOther = libraries.find((l) => l.id !== sourceLibraryId);
      return firstOther?.id ?? '';
    }
    return '';
  });
  const [selectedTargetFolderId, setSelectedTargetFolderId] = useState<string>(() => {
    if (parsedScope.mode !== 'library' && parsedScope.initialIntent === 'move') {
      const firstOther = libraries.find((l) => l.id !== sourceLibraryId);
      return firstOther?.folders[0]?.id ?? '';
    }
    return '';
  });

  const selectedTargetLibrary = useMemo<LibrarySummary | null>(
    () =>
      selectedTargetLibraryId
        ? (libraries.find((l) => l.id === selectedTargetLibraryId) ?? null)
        : null,
    [libraries, selectedTargetLibraryId]
  );

  const singleLibrary = useMemo<LibrarySummary | null>(() => {
    if (selectedTargetLibrary) {
      return selectedTargetLibrary;
    }
    if (sourceLibraryId) {
      return libraries.find((l) => l.id === sourceLibraryId) ?? null;
    }
    return null;
  }, [libraries, selectedTargetLibrary, sourceLibraryId]);

  const baseOrgConfig = singleLibrary?.organization ?? DEFAULT_ORGANIZATION_CONFIG;
  const orgConfigKey = useMemo(() => JSON.stringify(baseOrgConfig), [baseOrgConfig]);

  const [renameAudioFiles, setRenameAudioFiles] = useState<boolean>(baseOrgConfig.renameAudioFiles);
  const [cleanEmptyFolders, setCleanEmptyFolders] = useState<boolean>(
    baseOrgConfig.cleanEmptyFolders
  );
  const [overridesDirty, setOverridesDirty] = useState(false);

  // Sync checkbox defaults when the underlying library schema is edited while modal stays open
  useEffect(() => {
    if (!overridesDirty) {
      setRenameAudioFiles(baseOrgConfig.renameAudioFiles);
      setCleanEmptyFolders(baseOrgConfig.cleanEmptyFolders);
    }
  }, [baseOrgConfig.cleanEmptyFolders, baseOrgConfig.renameAudioFiles, overridesDirty]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<PreviewFilter>('changes');
  const [sortBy, setSortBy] = useState<OrganizeSortBy>('series');
  const [matchFilter, setMatchFilter] = useState<MatchFilter>('matched');
  const [searchQuery, setSearchQuery] = useState('');
  const [checkedBookIds, setCheckedBookIds] = useState<Set<string>>(() => new Set());
  const [expandedTrackBookIds, setExpandedTrackBookIds] = useState<Set<string>>(() => new Set());

  const [editingMetadataBook, setEditingMetadataBook] = useState<QuickEditBookTarget | null>(null);
  const [pinningBookId, setPinningBookId] = useState<string | null>(null);

  const hasLoadedOnceRef = useRef(false);
  const prevMovableIdsRef = useRef<Set<string>>(new Set());
  const skipNextEffectPreviewRef = useRef(false);
  const pendingScrollToTopRef = useRef(false);
  const previewAbortRef = useRef<AbortController | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSizeState] = useState<OrganizePageSize>(readStoredOrganizePageSize);
  const setPageSize = useCallback((next: OrganizePageSize) => {
    setPageSizeState(next);
    try {
      window.localStorage.setItem(ORGANIZE_PAGE_SIZE_STORAGE_KEY, String(next));
    } catch {
      // Ignore storage write errors (e.g. private browsing / quota exceeded)
    }
  }, []);

  const buildRequestPayload = useCallback((): OrganizeRequestInput => {
    const options =
      singleLibrary || overridesDirty
        ? {
            renameAudioFiles,
            cleanEmptyFolders,
          }
        : undefined;

    const targetLocationParams = selectedTargetLibraryId
      ? {
          targetLibraryId: selectedTargetLibraryId,
          ...(selectedTargetFolderId ? { targetFolderId: selectedTargetFolderId } : {}),
        }
      : {};

    if (parsedScope.mode === 'library') {
      return {
        scope: 'library',
        libraryId: resolvedLibraryId ?? '',
        options,
      };
    }
    if (parsedScope.mode === 'series') {
      return {
        scope: 'series',
        seriesId: parsedScope.seriesId,
        libraryId: parsedScope.libraryId,
        ...targetLocationParams,
        options,
      };
    }
    if (parsedScope.mode === 'book') {
      return {
        scope: 'book',
        bookId: parsedScope.bookId,
        ...targetLocationParams,
        options,
      };
    }
    return {
      scope: 'books',
      bookIds: parsedScope.bookIds,
      ...targetLocationParams,
      options,
    };
  }, [
    cleanEmptyFolders,
    overridesDirty,
    parsedScope,
    renameAudioFiles,
    resolvedLibraryId,
    selectedTargetFolderId,
    selectedTargetLibraryId,
    singleLibrary,
  ]);

  const applyPreviewResult = useCallback(
    (result: OrganizePlan) => {
      setPlan(result);

      const movableIds = result.items.filter((i) => i.status === 'move').map((i) => i.bookId);
      const movableSet = new Set(movableIds);

      if (!hasLoadedOnceRef.current) {
        setCheckedBookIds(movableSet);
      } else {
        // Keep previously unchecked books unchecked, while auto-checking newly movable books
        const prevMovable = prevMovableIdsRef.current;
        setCheckedBookIds((prevChecked) => {
          const next = new Set<string>();
          for (const id of movableIds) {
            if (!prevMovable.has(id) || prevChecked.has(id)) {
              next.add(id);
            }
          }
          return next;
        });
      }
      prevMovableIdsRef.current = movableSet;

      // Auto-expand track diffs for single-book mode, track-only renames, or manual track overrides
      setExpandedTrackBookIds((prevExpanded) => {
        const next = new Set(hasLoadedOnceRef.current ? prevExpanded : []);
        for (const item of result.items) {
          if (
            (parsedScope.mode === 'book' && item.tracks.some((t) => t.changed)) ||
            (!item.folderChanged && item.trackRenameCount > 0) ||
            item.tracks.some((t) => t.hasManualOverride)
          ) {
            next.add(item.bookId);
          }
        }
        return next;
      });

      const pickDefaultTab = (): PreviewFilter => {
        if (result.willMoveCount > 0) return 'changes';
        if (result.conflictCount + result.skippedCount > 0) return 'conflicts';
        if (result.pinnedCount > 0 && result.totalBooks === result.pinnedCount) return 'pinned';
        return 'unchanged';
      };

      if (!hasLoadedOnceRef.current) {
        hasLoadedOnceRef.current = true;
        setFilter(pickDefaultTab());
      } else {
        // Keep current tab unless it just became empty (e.g., resolved last conflict or pinned last book)
        setFilter((cur) => {
          if (cur === 'conflicts' && result.conflictCount + result.skippedCount === 0) {
            return pickDefaultTab();
          }
          if (cur === 'pinned' && result.pinnedCount === 0) {
            return pickDefaultTab();
          }
          if (cur === 'unchanged' && result.unchangedCount === 0) {
            return pickDefaultTab();
          }
          return cur;
        });
      }
    },
    [parsedScope.mode]
  );

  const loadPreview = useCallback(
    async (options?: { force?: boolean }) => {
      previewAbortRef.current?.abort();
      if (parsedScope.mode === 'library' && !resolvedLibraryId) {
        previewAbortRef.current = null;
        setLoading(false);
        setRefreshing(false);
        setPlan(null);
        return;
      }
      const payload = buildRequestPayload();
      const cacheKey = JSON.stringify({ payload, orgConfigKey });
      const cached = options?.force ? undefined : organizePreviewCache.get(cacheKey);
      const controller = new AbortController();
      previewAbortRef.current = controller;
      setRefreshing(true);
      if (cached) {
        applyPreviewResult(cached);
        setLoading(false);
      } else if (!options?.force) {
        setLoading(true);
      }
      setError(null);
      try {
        const result = await api.previewOrganize(payload, {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setCachedOrganizePreview(cacheKey, result);
        applyPreviewResult(result);
      } catch (err) {
        if (
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === 'AbortError')
        ) {
          return;
        }
        setError(err instanceof ApiError ? err.message : 'Failed to generate organization preview');
        if (!cached && !options?.force) {
          setPlan(null);
        }
      } finally {
        if (previewAbortRef.current === controller) {
          previewAbortRef.current = null;
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [applyPreviewResult, buildRequestPayload, orgConfigKey, parsedScope.mode, resolvedLibraryId]
  );

  useEffect(() => {
    return () => {
      previewAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (skipNextEffectPreviewRef.current) {
      skipNextEffectPreviewRef.current = false;
      return;
    }
    void loadPreview();
  }, [loadPreview, orgConfigKey]);

  const libraryNameById = useMemo(() => new Map(libraries.map((l) => [l.id, l.name])), [libraries]);

  const isCrossLibraryMove = useMemo(() => {
    if (selectedTargetLibraryId && selectedTargetLibraryId !== sourceLibraryId) {
      return true;
    }
    return Boolean(plan?.items.some((item) => item.libraryChanged));
  }, [plan, selectedTargetLibraryId, sourceLibraryId]);

  const handleChangeTargetLibrary = (nextLibId: string) => {
    const nextLib = nextLibId ? libraries.find((l) => l.id === nextLibId) : undefined;
    setSelectedTargetLibraryId(nextLibId);
    setSelectedTargetFolderId(nextLib?.folders[0]?.id ?? '');
    setOverridesDirty(false);
  };

  const handleChangeTargetFolder = (nextFolderId: string) => {
    setSelectedTargetFolderId(nextFolderId);
  };

  const scopeTitle = useMemo(() => {
    let base: string;
    if (parsedScope.mode === 'library') {
      base = `Library: ${singleLibrary?.name ?? 'Library'}`;
    } else if (parsedScope.mode === 'series') {
      const seriesLabel = plan?.items[0]?.series;
      base = seriesLabel ? `Series: ${seriesLabel}` : 'Series';
    } else if (parsedScope.mode === 'book') {
      const bookLabel = plan?.items[0]?.title;
      base = bookLabel ? `Book: ${bookLabel}` : 'Book';
    } else {
      const count = parsedScope.bookIds.length;
      base = `${count} Selected ${count === 1 ? 'Book' : 'Books'}`;
    }

    if (selectedTargetLibrary && selectedTargetLibrary.id !== sourceLibraryId) {
      return `${base} → ${selectedTargetLibrary.name}`;
    }
    return base;
  }, [parsedScope, plan?.items, selectedTargetLibrary, singleLibrary?.name, sourceLibraryId]);

  const { matchedCount, unmatchedCount } = useMemo(() => {
    if (!plan) return { matchedCount: 0, unmatchedCount: 0 };
    let matched = 0;
    let unmatched = 0;
    for (const item of plan.items) {
      if (item.isMatched === false) unmatched += 1;
      else matched += 1;
    }
    return { matchedCount: matched, unmatchedCount: unmatched };
  }, [plan]);

  const effectivePlan = useMemo<OrganizePlan | null>(() => {
    if (!plan) return null;
    if (matchFilter === 'all') return plan;
    const items = plan.items.filter((item) =>
      matchFilter === 'matched' ? item.isMatched !== false : item.isMatched === false
    );
    let willMoveCount = 0;
    let unchangedCount = 0;
    let pinnedCount = 0;
    let conflictCount = 0;
    let skippedCount = 0;
    let totalTrackRenames = 0;
    for (const item of items) {
      if (item.status === 'move') {
        willMoveCount += 1;
        totalTrackRenames += item.trackRenameCount;
      } else if (item.status === 'unchanged') unchangedCount += 1;
      else if (item.status === 'pinned') pinnedCount += 1;
      else if (item.status === 'conflict') conflictCount += 1;
      else if (item.status === 'skipped') skippedCount += 1;
    }
    return {
      ...plan,
      items,
      totalBooks: items.length,
      willMoveCount,
      unchangedCount,
      pinnedCount,
      conflictCount,
      skippedCount,
      totalTrackRenames,
    };
  }, [matchFilter, plan]);

  const movableItems = useMemo(
    () => (effectivePlan?.items ?? []).filter((item) => item.status === 'move'),
    [effectivePlan]
  );

  const selectedMovableCount = useMemo(
    () => movableItems.filter((item) => checkedBookIds.has(item.bookId)).length,
    [checkedBookIds, movableItems]
  );

  const sharedConflictBlockers = useMemo(() => {
    if (!effectivePlan) return [];
    const byId = new Map<string, { book: OrganizeConflictBookRef; count: number }>();
    for (const item of effectivePlan.items) {
      if (item.status !== 'conflict' || !item.conflictBook) continue;
      const existing = byId.get(item.conflictBook.id);
      if (existing) {
        existing.count += 1;
      } else {
        byId.set(item.conflictBook.id, { book: item.conflictBook, count: 1 });
      }
    }
    return [...byId.values()].filter((entry) => entry.count >= 2).sort((a, b) => b.count - a.count);
  }, [effectivePlan]);

  const filteredItems = useMemo(() => {
    const all = effectivePlan?.items ?? [];
    const q = searchQuery.trim().toLowerCase();
    const filtered = all.filter((item) => {
      if (filter === 'changes' && item.status !== 'move') return false;
      if (filter === 'conflicts' && item.status !== 'conflict' && item.status !== 'skipped') {
        return false;
      }
      if (filter === 'pinned' && item.status !== 'pinned') return false;
      if (filter === 'unchanged' && item.status !== 'unchanged') return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        (item.author?.toLowerCase().includes(q) ?? false) ||
        (item.series?.toLowerCase().includes(q) ?? false) ||
        item.currentRelativePath.toLowerCase().includes(q) ||
        item.targetRelativePath.toLowerCase().includes(q) ||
        item.schemaTargetRelativePath.toLowerCase().includes(q)
      );
    });

    const compareNatural = (a: string, b: string) =>
      a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
    const parseSeq = (val: string | null) => {
      if (!val) return Number.POSITIVE_INFINITY;
      const n = Number.parseFloat(val);
      return Number.isFinite(n) ? n : Number.POSITIVE_INFINITY;
    };

    return [...filtered].sort((a, b) => {
      if (sortBy === 'series') {
        const aHasSeries = Boolean(a.series?.trim());
        const bHasSeries = Boolean(b.series?.trim());
        if (aHasSeries !== bHasSeries) return aHasSeries ? -1 : 1;
        if (aHasSeries && bHasSeries) {
          const seriesCmp = compareNatural(a.series!, b.series!);
          if (seriesCmp !== 0) return seriesCmp;
          const seqDiff = parseSeq(a.seriesIndex) - parseSeq(b.seriesIndex);
          if (seqDiff !== 0) return seqDiff;
        }
        return compareNatural(a.title, b.title);
      }
      if (sortBy === 'author') {
        const authorCmp = compareNatural(a.author ?? '', b.author ?? '');
        if (authorCmp !== 0) return authorCmp;
        const seriesCmp = compareNatural(a.series ?? '', b.series ?? '');
        if (seriesCmp !== 0) return seriesCmp;
        const seqDiff = parseSeq(a.seriesIndex) - parseSeq(b.seriesIndex);
        if (seqDiff !== 0) return seqDiff;
        return compareNatural(a.title, b.title);
      }
      return compareNatural(a.title, b.title);
    });
  }, [effectivePlan, filter, searchQuery, sortBy]);

  // Reset to page 1 when the visible list or page size changes
  useEffect(() => {
    setCurrentPage(1);
  }, [effectivePlan, filter, searchQuery, sortBy, pageSize]);

  // After an organize run finishes and the refreshed preview renders, jump back to the top book
  useEffect(() => {
    if (!pendingScrollToTopRef.current || loading || !effectivePlan) return;
    pendingScrollToTopRef.current = false;
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [effectivePlan, loading]);

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / pageSize));
  const clampedPage = Math.min(currentPage, totalPages);
  const pageStartIndex = (clampedPage - 1) * pageSize;
  const visibleItems = useMemo(
    () => filteredItems.slice(pageStartIndex, pageStartIndex + pageSize),
    [filteredItems, pageStartIndex, pageSize]
  );

  const pageMovableItems = useMemo(
    () => visibleItems.filter((item) => item.status === 'move'),
    [visibleItems]
  );

  const selectedPageMovableCount = useMemo(
    () => pageMovableItems.filter((item) => checkedBookIds.has(item.bookId)).length,
    [checkedBookIds, pageMovableItems]
  );

  // Select only the current page's movable books whenever the visible page changes
  useEffect(() => {
    setCheckedBookIds(new Set(pageMovableItems.map((item) => item.bookId)));
  }, [pageMovableItems]);

  const handlePageChange = useCallback(
    (nextPage: number) => {
      const clamped = Math.max(1, Math.min(nextPage, totalPages));
      setCurrentPage(clamped);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [totalPages]
  );

  const handleTogglePin = async (item: OrganizeBookPlanItem, nextPinned: boolean) => {
    setPinningBookId(item.bookId);
    setError(null);
    try {
      await api.setOrganizePathPinned(item.bookId, nextPinned);
      onBooksChanged?.();
      await loadPreview();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update pinned path status');
    } finally {
      setPinningBookId(null);
    }
  };

  const toggleBookChecked = (bookId: string) => {
    setCheckedBookIds((prev) => {
      const next = new Set(prev);
      if (next.has(bookId)) next.delete(bookId);
      else next.add(bookId);
      return next;
    });
  };

  const togglePageMovable = () => {
    if (selectedPageMovableCount === pageMovableItems.length) {
      setCheckedBookIds((prev) => {
        const next = new Set(prev);
        for (const item of pageMovableItems) next.delete(item.bookId);
        return next;
      });
    } else {
      setCheckedBookIds(new Set(pageMovableItems.map((i) => i.bookId)));
    }
  };

  const toggleAllMovable = () => {
    if (selectedMovableCount === movableItems.length) {
      setCheckedBookIds(new Set());
    } else {
      setCheckedBookIds(new Set(movableItems.map((i) => i.bookId)));
    }
  };

  const toggleTracksExpanded = (bookId: string) => {
    setExpandedTrackBookIds((prev) => {
      const next = new Set(prev);
      if (next.has(bookId)) next.delete(bookId);
      else next.add(bookId);
      return next;
    });
  };

  const handleEditMetadata = useCallback((item: OrganizeBookPlanItem) => {
    setEditingMetadataBook({
      bookId: item.bookId,
      title: item.title,
      author: item.author,
      series: item.series,
      seriesIndex: item.seriesIndex,
    });
  }, []);

  const handleExecute = async () => {
    if (!plan || selectedMovableCount === 0) return;
    setStarting(true);
    setError(null);
    try {
      const selectedMovableIds = movableItems
        .filter((item) => checkedBookIds.has(item.bookId))
        .map((item) => item.bookId);
      const totalPlanMovableCount = plan.items.filter((item) => item.status === 'move').length;
      const targetBookIds = new Set(selectedMovableIds);
      await releasePlayerIfTargetingBooks(player, targetBookIds);
      const payload = buildRequestPayload();
      const job = await api.executeOrganize({
        ...payload,
        selectedBookIds:
          selectedMovableIds.length < totalPlanMovableCount ? selectedMovableIds : undefined,
      });
      onStarted(job, parsedScope.mode === 'selection');
      pendingScrollToTopRef.current = true;
      setCheckedBookIds((prev) => {
        const next = new Set(prev);
        for (const id of selectedMovableIds) next.delete(id);
        return next;
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to start file organization');
    } finally {
      setStarting(false);
    }
  };

  return (
    <>
      <div className="space-y-4 pb-8">
        {/* Sticky Page Header + Action Bar */}
        <StickyToolbar
          singleRow
          left={
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                disabled={starting}
                onClick={handleBack}
                aria-label="Go back"
                title="Back"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-stone-800 bg-stone-900 text-stone-400 transition-colors hover:border-stone-700 hover:bg-stone-800 hover:text-amber-300 disabled:opacity-50"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
              <h1 className="truncate text-base font-bold text-stone-100 sm:text-lg">
                {isCrossLibraryMove ? 'Move to Library' : 'Organize Files'}
              </h1>
              <span
                className="hidden truncate rounded-full bg-stone-800 px-2.5 py-0.5 text-[11px] font-medium text-stone-300 sm:inline-block"
                title={scopeTitle}
              >
                {scopeTitle}
              </span>
            </div>
          }
          controls={
            <>
              {singleLibrary && onEditLibrarySchema && (
                <button
                  type="button"
                  disabled={starting}
                  onClick={() => onEditLibrarySchema(singleLibrary)}
                  aria-label="Edit schema"
                  title="Edit library organization schema"
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-2 py-1.5 text-xs font-medium text-stone-200 transition hover:border-amber-500/40 hover:text-amber-300 disabled:opacity-50 sm:px-2.5"
                >
                  <Settings2 className="h-3.5 w-3.5 text-amber-400" />
                  <span className="hidden sm:inline">Edit Schema</span>
                </button>
              )}
              <button
                type="button"
                disabled={loading || starting || selectedMovableCount === 0}
                onClick={() => void handleExecute()}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-amber-500 px-2.5 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-45 sm:px-3"
              >
                {starting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : isCrossLibraryMove ? (
                  <FolderInput className="h-3.5 w-3.5" />
                ) : (
                  <FolderSync className="h-3.5 w-3.5" />
                )}
                <span>
                  {starting
                    ? 'Starting…'
                    : selectedMovableCount === 0
                      ? isCrossLibraryMove
                        ? 'Nothing to Move'
                        : 'Nothing to Organize'
                      : isCrossLibraryMove && selectedTargetLibrary
                        ? `Move ${selectedMovableCount} to ${selectedTargetLibrary.name}`
                        : isCrossLibraryMove
                          ? `Move ${selectedMovableCount}`
                          : `Organize ${selectedMovableCount}`}
                </span>
              </button>
            </>
          }
        />

        {/* Options Strip */}
        <div className="overflow-hidden rounded-xl border border-stone-800/80">
          <OrganizeOptionsStrip
            showTargetLibraryPicker={parsedScope.mode !== 'library' && libraries.length > 1}
            libraries={libraries}
            sourceLibraryId={sourceLibraryId}
            selectedTargetLibraryId={selectedTargetLibraryId}
            selectedTargetLibrary={selectedTargetLibrary}
            selectedTargetFolderId={selectedTargetFolderId}
            onChangeTargetLibrary={handleChangeTargetLibrary}
            onChangeTargetFolder={handleChangeTargetFolder}
            renameAudioFiles={renameAudioFiles}
            cleanEmptyFolders={cleanEmptyFolders}
            matchFilter={matchFilter}
            matchedCount={matchedCount}
            unmatchedCount={unmatchedCount}
            onChangeRenameAudioFiles={(checked) => {
              setOverridesDirty(true);
              setRenameAudioFiles(checked);
            }}
            onChangeCleanEmptyFolders={(checked) => {
              setOverridesDirty(true);
              setCleanEmptyFolders(checked);
            }}
            onChangeMatchFilter={setMatchFilter}
            loading={loading}
            refreshing={refreshing}
            onRefresh={() => void loadPreview({ force: true })}
            starting={starting}
            plan={effectivePlan}
            filter={filter}
            onChangeFilter={setFilter}
            sortBy={sortBy}
            onChangeSortBy={setSortBy}
            pageSize={pageSize}
            onChangePageSize={setPageSize}
            searchQuery={searchQuery}
            onChangeSearchQuery={setSearchQuery}
          />
        </div>

        {/* Body */}
        <div>
          {error && (
            <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
              <button
                type="button"
                disabled={loading || starting}
                onClick={() => void loadPreview()}
                className="shrink-0 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[11px] font-medium text-rose-200 transition hover:bg-rose-500/25 disabled:opacity-50"
              >
                Retry
              </button>
            </div>
          )}

          {loading ? (
            <div className="flex h-48 flex-col items-center justify-center gap-2.5 text-xs text-stone-400">
              <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
              <span>Calculating dry-run file layout…</span>
            </div>
          ) : !plan ? null : plan.totalBooks === 0 ? (
            <div className="flex h-40 flex-col items-center justify-center text-center text-xs text-stone-400">
              No active audiobooks found for this selection.
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="flex h-40 flex-col items-center justify-center gap-2 text-center">
              {filter === 'changes' && plan.willMoveCount === 0 && plan.conflictCount === 0 ? (
                <>
                  <CheckCircle2 className="h-8 w-8 text-emerald-400" />
                  <p className="text-sm font-semibold text-stone-200">
                    Everything is already organized
                  </p>
                  <p className="max-w-sm text-xs text-stone-400">
                    {plan.pinnedCount > 0 ? (
                      <>
                        {plan.unchangedCount}{' '}
                        {plan.unchangedCount === 1 ? 'book matches' : 'books match'} the library
                        schema and {plan.pinnedCount}{' '}
                        {plan.pinnedCount === 1
                          ? 'has a pinned custom path'
                          : 'have pinned custom paths'}
                        .
                      </>
                    ) : (
                      <>
                        All {plan.unchangedCount}{' '}
                        {plan.unchangedCount === 1 ? 'audiobook matches' : 'audiobooks match'} this
                        library&apos;s organization schema.
                      </>
                    )}
                  </p>
                </>
              ) : (
                <p className="text-xs text-stone-500">No audiobooks match the current filter.</p>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              {pageMovableItems.length > 0 && filter === 'changes' && (
                <div className="flex flex-wrap items-center justify-between gap-2 pb-1 text-[11px] text-stone-400">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={togglePageMovable}
                      className="font-medium text-amber-400 transition hover:text-amber-300"
                    >
                      {selectedPageMovableCount === pageMovableItems.length
                        ? `Deselect page (${pageMovableItems.length})`
                        : `Select page (${pageMovableItems.length})`}
                    </button>
                    {movableItems.length > pageMovableItems.length && (
                      <button
                        type="button"
                        onClick={toggleAllMovable}
                        className="font-medium text-stone-400 transition hover:text-stone-200"
                      >
                        {selectedMovableCount === movableItems.length
                          ? `Deselect all (${movableItems.length})`
                          : `Select all (${movableItems.length})`}
                      </button>
                    )}
                  </div>
                  <span>
                    {selectedMovableCount} of {movableItems.length} selected
                  </span>
                </div>
              )}

              {sharedConflictBlockers.length > 0 && filter === 'conflicts' && (
                <div className="space-y-2">
                  {sharedConflictBlockers.map(({ book, count }) => (
                    <div
                      key={book.id}
                      className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-rose-500/35 bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-200"
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-2">
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                        <div className="min-w-0 space-y-0.5">
                          <p className="font-medium text-rose-100">
                            {count} books are blocked by &ldquo;{book.title}&rdquo;
                          </p>
                          <p className="break-words text-[11px] text-rose-200/80">
                            {book.missing
                              ? `Missing book at "${book.relativePath}" reserves this path — prune missing books first.`
                              : book.relation === 'ancestor'
                                ? `Their target paths are inside "${book.title}"'s folder (${book.relativePath}). Organize or move "${book.title}" into its own subfolder first.`
                                : `Folder "${book.relativePath}" overlaps with these target paths.`}
                          </p>
                        </div>
                      </div>
                      {!book.missing && (
                        <button
                          type="button"
                          onClick={() => handleOpenConflictBook(book.id)}
                          className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg border border-rose-400/40 bg-rose-500/15 px-3 py-1.5 text-[11px] font-medium text-rose-100 transition hover:bg-rose-500/25"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          Open &ldquo;{book.title}&rdquo;
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {visibleItems.map((item) => (
                <OrganizePlanItemRow
                  key={item.bookId}
                  item={item}
                  isChecked={item.status === 'move' && checkedBookIds.has(item.bookId)}
                  tracksExpanded={expandedTrackBookIds.has(item.bookId)}
                  isPinning={pinningBookId === item.bookId}
                  loading={loading}
                  starting={starting}
                  libraryNameById={libraryNameById}
                  onToggleChecked={toggleBookChecked}
                  onToggleTracksExpanded={toggleTracksExpanded}
                  onTogglePin={handleTogglePin}
                  onEditMetadata={handleEditMetadata}
                  onOpenConflictBook={handleOpenConflictBook}
                />
              ))}

              {totalPages > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-800/80 bg-stone-900/50 px-3 py-2.5">
                  <span className="text-xs text-stone-400">
                    Showing {pageStartIndex + 1}–
                    {Math.min(pageStartIndex + pageSize, filteredItems.length)} of{' '}
                    {filteredItems.length}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={clampedPage <= 1}
                      onClick={() => handlePageChange(clampedPage - 1)}
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-stone-200 transition hover:border-stone-600 hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                      Prev
                    </button>
                    <span className="px-2 text-xs font-medium text-stone-300">
                      Page {clampedPage} of {totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={clampedPage >= totalPages}
                      onClick={() => handlePageChange(clampedPage + 1)}
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-stone-200 transition hover:border-stone-600 hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Next
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {editingMetadataBook && (
        <QuickEditBookMetadataModal
          book={editingMetadataBook}
          onClose={() => setEditingMetadataBook(null)}
          onSaved={() => {
            setEditingMetadataBook(null);
            onBooksChanged?.();
            void loadPreview();
          }}
        />
      )}
    </>
  );
}

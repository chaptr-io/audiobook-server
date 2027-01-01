import {
  type CSSProperties,
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { SelectionBatchActions } from '../components/batch/SelectionManageMenu';
import { buildSmartRulesFromLibraryFilters } from '../components/collections/smart-collection-templates';
import { PageLoadingPlaceholder } from '../components/layout/PageLoadingBar';
import { BookCard } from '../components/library/BookCard';
import { buildLibraryDisplayEntries } from '../components/library/buildLibraryDisplayEntries';
import { CollapsedSeriesGridCard } from '../components/library/CollapsedSeriesGridCard';
import {
  buildFirstListRowIndexByLetter,
  LibraryAlphaRail,
} from '../components/library/LibraryAlphaRail';
import { type LibraryListRow, LibraryListTable } from '../components/library/LibraryListTable';
import {
  type AuthorMissingActions,
  type CustomManageMenuConfig,
  type LibraryScopeControlConfig,
  LibraryToolbar,
} from '../components/library/LibraryToolbar';
import { MissingSeriesBookCard } from '../components/library/MissingSeriesBookCard';
import { useLibraryFiltering } from '../components/library/useLibraryFiltering';
import { useIsOnline } from '../context/DownloadsContext';
import { usePlayerPreferences } from '../context/PlayerContext';
import { ApiError } from '../lib/api/client';
import { batchApi } from '../lib/api/batch';
import { booksApi } from '../lib/api/books';
import { browseApi } from '../lib/api/browse';
import { showFeedbackSonnerToast } from '../components/ui/AppToaster';
import {
  CARD_SIZE_STEPS,
  COMPACT_CARD_SIZE_THRESHOLD,
  readStoredCardSize,
  writeStoredCardSize,
} from '../lib/card-size';
import { readStoredAudibleRegion } from '../lib/external-links';
import {
  getBookSortMetaLine,
  getDisplayEntryAlphaKey,
  getSeriesSortMetaLine,
  type LibraryDisplayEntry,
} from '../lib/library-display';
import {
  DEFAULT_LIBRARY_STORAGE_KEY_PREFIX,
  libraryPaths,
  parseGroupSeriesParam,
  readStoredLibraryAllLibraries,
} from '../lib/library-routes';
import {
  ALL_LIBRARIES_SNAPSHOT_ID,
  type FullLibrarySnapshotRecord,
  getMemoryAllLibrariesSnapshot,
  readCachedFullLibrarySnapshot,
  setMemoryAllLibrariesSnapshot,
  writeCachedFullLibrarySnapshot,
} from '../lib/library-snapshot-idb';
import {
  buildAllLibrariesReleaseInputs,
  loadReleaseViewSettings,
  type ReleaseLibraryScope,
  type ReleaseWindowApiResponse,
  type ReleaseWindowDays,
  type SeriesMissingReleaseInput,
  saveReleaseViewSettings,
  type UpcomingReleaseWindowDays,
} from '../lib/release-window';
import { useAppQuery } from '../lib/query-client';
import { queryKeys } from '../lib/query-keys';
import type { AuthorMissingBookEntry } from '../lib/series-missing';
import { compareSeriesSequence, getAlphabetBucket, getBookPrimarySeries } from '../lib/sort';
import { buildLibraryNameMap } from '../lib/useAllLibrariesSearchData';
import { useUnmonitoredMissingBooks } from '../lib/useUnmonitoredMissingBooks';
import {
  computeGridColumnCount,
  useContainerWidth,
  useWindowVirtualizer,
} from '../lib/useWindowVirtualizer';
import type {
  BatchJob,
  BookSummary,
  LibrarySummary,
  Progress,
  SeriesSummary,
  TrackedBookSummary,
} from '../types/api';

type LibraryViewMode = 'grid' | 'list';

const LazyRecentUpcomingReleasesView = lazy(() =>
  import('../components/library/RecentUpcomingReleasesView').then((m) => ({
    default: m.RecentUpcomingReleasesView,
  }))
);
const LazyLibraryMissingBooksView = lazy(() =>
  import('../components/library/LibraryMissingBooksView').then((m) => ({
    default: m.LibraryMissingBooksView,
  }))
);
const LazySmartCollectionModal = lazy(() =>
  import('../components/collections/SmartCollectionModal').then((m) => ({
    default: m.SmartCollectionModal,
  }))
);

const LazyAuthorMissingBooksSection = lazy(() =>
  import('../components/library/AuthorMissingBooksSection').then((m) => ({
    default: m.AuthorMissingBooksSection,
  }))
);

const DEFAULT_STORAGE_KEY_PREFIX = DEFAULT_LIBRARY_STORAGE_KEY_PREFIX;
const VIEW_MODE_STORAGE_KEY = 'audiobook_library_view_mode';
const CARD_SIZE_STORAGE_KEY = 'audiobook_library_card_size';
const LIST_ROW_HEIGHT = 65;

export function getSeriesSelectionState(
  books: readonly BookSummary[],
  selectedIds: ReadonlySet<string>
): 'none' | 'some' | 'all' {
  if (books.length === 0) return 'none';
  let selectedCountInGroup = 0;
  for (const b of books) {
    if (selectedIds.has(b.id)) selectedCountInGroup++;
  }
  if (selectedCountInGroup === books.length) return 'all';
  return selectedCountInGroup > 0 ? 'some' : 'none';
}

export function getSelectedGroupedSeriesIds(
  displayEntries: readonly LibraryDisplayEntry[],
  selectedIds: ReadonlySet<string>,
  groupSeries: boolean
): string[] {
  if (!groupSeries || selectedIds.size === 0) return [];
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const entry of displayEntries) {
    if (
      entry.kind === 'series' &&
      entry.seriesId &&
      !seen.has(entry.seriesId) &&
      getSeriesSelectionState(entry.books, selectedIds) === 'all'
    ) {
      seen.add(entry.seriesId);
      ids.push(entry.seriesId);
    }
  }
  return ids;
}

interface LibraryPageProps {
  books: BookSummary[];
  catalogBooks?: BookSummary[];
  progressOverrides?: Record<string, Progress>;
  seriesList: SeriesSummary[];
  trackedBooks?: TrackedBookSummary[];
  onRemoveTrackedBook?: (id: string) => Promise<void> | void;
  libraryId: string | null;
  libraryName?: string | null;
  search?: string;
  isAdmin: boolean;
  coverVersions: Record<string, number>;
  activeBookId: string | null;
  isPlaying: boolean;
  onQuickPlay: (book: BookSummary) => void;
  selectedIds: Set<string>;
  selectionMode?: boolean;
  selectionBatchActions?: SelectionBatchActions;
  onToggleSelect: (book: BookSummary, orderedBooks: BookSummary[], shiftKey: boolean) => void;
  onToggleSelectBooks: (books: BookSummary[]) => void;
  onToggleSelectionMode?: () => void;
  onVisibleBooksChange: (books: BookSummary[]) => void;
  isCheckingFileMetadata?: boolean;
  onCheckFileMetadata?: (onlyUnchecked: boolean) => void;
  heading?: string;
  persistFilters?: boolean;
  hideAuthorFilter?: boolean;
  hideNarratorFilter?: boolean;
  storageKeyPrefix?: string;
  authorMissingBooks?: AuthorMissingBookEntry[];
  allowUnmonitorMissing?: boolean;
  enableMissingDiscoveryControls?: boolean;
  headerLeading?: ReactNode;
  headerTitleSuffix?: ReactNode;
  beforeContent?: ReactNode;
  customManageMenu?: CustomManageMenuConfig | null;
  authorMissingActions?: AuthorMissingActions;
  onBatchJobStarted?: (job: BatchJob) => void;
  emptyMessage?: string;
  allowMissingInLibrary?: boolean;
  allowAllLibraries?: boolean;
  libraries?: LibrarySummary[];
  libraryScopeControl?: LibraryScopeControlConfig;
  libraryNameMap?: ReadonlyMap<string, string>;
}

const EMPTY_BOOKS: BookSummary[] = [];
const EMPTY_SERIES: SeriesSummary[] = [];
const EMPTY_TRACKED: TrackedBookSummary[] = [];

export function LibraryPage({
  books,
  catalogBooks,
  progressOverrides,
  seriesList,
  trackedBooks = [],
  onRemoveTrackedBook,
  libraryId,
  libraryName = null,
  search = '',
  isAdmin,
  coverVersions,
  activeBookId,
  isPlaying,
  selectedIds,
  selectionMode: selectionModeProp,
  selectionBatchActions,
  onToggleSelect,
  onToggleSelectBooks,
  onVisibleBooksChange,
  isCheckingFileMetadata = false,
  onCheckFileMetadata,
  heading = 'Library',
  persistFilters = true,
  hideAuthorFilter = false,
  hideNarratorFilter = false,
  storageKeyPrefix = DEFAULT_STORAGE_KEY_PREFIX,
  authorMissingBooks = [],
  allowUnmonitorMissing = true,
  enableMissingDiscoveryControls = false,
  headerLeading,
  headerTitleSuffix,
  beforeContent,
  customManageMenu,
  authorMissingActions,
  onBatchJobStarted,
  emptyMessage = 'No audiobooks match your current filter.',
  allowMissingInLibrary = false,
  allowAllLibraries = false,
  libraries,
  libraryScopeControl,
  libraryNameMap,
}: LibraryPageProps) {
  const paths = useMemo(() => libraryPaths(libraryId), [libraryId]);
  const isOnline = useIsOnline();
  const { customSearchLinks } = usePlayerPreferences();
  const audibleRegion = useMemo(() => readStoredAudibleRegion(), []);

  const [showUnmonitoredMissing, setShowUnmonitoredMissing] = useState(false);
  const { unmonitoredKeys } = useUnmonitoredMissingBooks();

  const [viewMode, setViewMode] = useState<LibraryViewMode>(() => {
    try {
      return localStorage.getItem(VIEW_MODE_STORAGE_KEY) === 'list' ? 'list' : 'grid';
    } catch {
      return 'grid';
    }
  });

  const [cardSizePx, setCardSizePx] = useState<number>(() =>
    readStoredCardSize(CARD_SIZE_STORAGE_KEY)
  );

  const [searchParams, setSearchParams] = useSearchParams();
  const groupSeriesStorageKey = `${storageKeyPrefix}_group_series`;
  const [groupSeries, setGroupSeries] = useState<boolean>(() => {
    const paramValue = parseGroupSeriesParam(searchParams);
    if (paramValue !== null) return paramValue;
    try {
      return localStorage.getItem(groupSeriesStorageKey) !== 'false';
    } catch {
      return true;
    }
  });

  const showMissingStorageKey = `${storageKeyPrefix}_show_missing`;
  const [showMissingInLibrary, setShowMissingInLibrary] = useState<boolean>(() => {
    try {
      return localStorage.getItem(showMissingStorageKey) !== 'false';
    } catch {
      return true;
    }
  });
  const effectiveShowMissing = allowMissingInLibrary && showMissingInLibrary;

  useEffect(() => {
    try {
      localStorage.setItem(showMissingStorageKey, String(showMissingInLibrary));
    } catch {
      // ignore storage errors
    }
  }, [showMissingInLibrary, showMissingStorageKey]);

  const canShowAllLibraries = Boolean(allowAllLibraries && libraries && libraries.length > 1);
  const allLibrariesStorageKey = `${storageKeyPrefix}_all_libraries_v2`;
  const [showAllLibraries, setShowAllLibraries] = useState<boolean>(() =>
    readStoredLibraryAllLibraries(storageKeyPrefix)
  );
  const effectiveShowAllLibraries = canShowAllLibraries && showAllLibraries;
  const [cachedAllLibrariesSnapshot, setCachedAllLibrariesSnapshot] =
    useState<FullLibrarySnapshotRecord | null>(() => getMemoryAllLibrariesSnapshot());
  const [allLibrariesIdbChecked, setAllLibrariesIdbChecked] = useState<boolean>(
    () => getMemoryAllLibrariesSnapshot() !== null
  );

  const handleToggleShowAllLibraries = useCallback(() => {
    setShowAllLibraries((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(allLibrariesStorageKey, String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, [allLibrariesStorageKey]);

  const allLibrariesBooksQuery = useAppQuery({
    queryKey: queryKeys.books.list(null, !isAdmin),
    queryFn: ({ signal }) =>
      booksApi.listAllBooks(isAdmin ? { includeOrgStatus: false } : undefined, signal),
    enabled: effectiveShowAllLibraries,
  });
  const allLibrariesSeriesQuery = useAppQuery({
    queryKey: queryKeys.series.list(null),
    queryFn: ({ signal }) => browseApi.listSeries(undefined, undefined, signal),
    enabled: effectiveShowAllLibraries,
  });
  const allLibrariesTrackedQuery = useAppQuery({
    queryKey: queryKeys.books.tracked(null),
    queryFn: ({ signal }) => browseApi.listTrackedBooks(undefined, signal),
    enabled: effectiveShowAllLibraries,
  });
  const allLibrariesOrgStatusQuery = useAppQuery({
    queryKey: queryKeys.books.orgStatus(null),
    queryFn: ({ signal }) => booksApi.getBooksOrgStatus(undefined, signal),
    enabled: effectiveShowAllLibraries && isAdmin && Boolean(allLibrariesBooksQuery.data),
  });

  useEffect(() => {
    if (
      !effectiveShowAllLibraries ||
      (allLibrariesBooksQuery.data && allLibrariesSeriesQuery.data)
    ) {
      return;
    }
    let cancelled = false;
    void readCachedFullLibrarySnapshot(ALL_LIBRARIES_SNAPSHOT_ID)
      .then((snapshot) => {
        if (!cancelled && snapshot) {
          setMemoryAllLibrariesSnapshot(snapshot);
          setCachedAllLibrariesSnapshot(snapshot);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setAllLibrariesIdbChecked(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [effectiveShowAllLibraries, allLibrariesBooksQuery.data, allLibrariesSeriesQuery.data]);

  useEffect(() => {
    if (
      !effectiveShowAllLibraries ||
      !allLibrariesBooksQuery.data ||
      !allLibrariesSeriesQuery.data
    ) {
      return;
    }
    const booksToSave = allLibrariesOrgStatusQuery.data?.statuses
      ? allLibrariesBooksQuery.data.items.map((book) => {
          const nextStatus = allLibrariesOrgStatusQuery.data!.statuses[book.id] ?? null;
          return nextStatus === book.isOrganized ? book : { ...book, isOrganized: nextStatus };
        })
      : allLibrariesBooksQuery.data.items;
    const seriesToSave = allLibrariesSeriesQuery.data.items;
    const trackedToSave = allLibrariesTrackedQuery.data?.items;
    setMemoryAllLibrariesSnapshot({
      libraryId: ALL_LIBRARIES_SNAPSHOT_ID,
      books: booksToSave,
      seriesList: seriesToSave,
      ...(trackedToSave ? { trackedBooks: trackedToSave } : {}),
      savedAt: Date.now(),
    });
    let cancelled = false;
    const save = () => {
      if (cancelled) return;
      void writeCachedFullLibrarySnapshot(
        ALL_LIBRARIES_SNAPSHOT_ID,
        booksToSave,
        seriesToSave,
        trackedToSave
      );
    };
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      const idleId = window.requestIdleCallback(save, { timeout: 1500 });
      return () => {
        cancelled = true;
        window.cancelIdleCallback(idleId);
      };
    }
    const timer = setTimeout(save, 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    effectiveShowAllLibraries,
    allLibrariesBooksQuery.data,
    allLibrariesSeriesQuery.data,
    allLibrariesTrackedQuery.data,
    allLibrariesOrgStatusQuery.data,
  ]);

  const hasFreshAllLibrariesData = Boolean(
    allLibrariesBooksQuery.data && allLibrariesSeriesQuery.data
  );
  const rawAllLibrariesBooks = hasFreshAllLibrariesData
    ? allLibrariesBooksQuery.data!.items
    : (cachedAllLibrariesSnapshot?.books ?? null);
  const rawAllLibrariesSeries = hasFreshAllLibrariesData
    ? allLibrariesSeriesQuery.data!.items
    : (cachedAllLibrariesSnapshot?.seriesList ?? null);
  const rawAllLibrariesTracked =
    allLibrariesTrackedQuery.data?.items ?? cachedAllLibrariesSnapshot?.trackedBooks ?? null;
  const hasAllLibrariesData =
    effectiveShowAllLibraries && rawAllLibrariesBooks !== null && rawAllLibrariesSeries !== null;
  const hasAllLibrariesError = allLibrariesBooksQuery.isError || allLibrariesSeriesQuery.isError;
  const isWaitingForInitialAllLibraries =
    effectiveShowAllLibraries &&
    !hasAllLibrariesData &&
    (!allLibrariesIdbChecked ||
      (!hasAllLibrariesError &&
        (allLibrariesBooksQuery.isLoading || allLibrariesSeriesQuery.isLoading)));
  const isShowingAllLibrariesEffective =
    effectiveShowAllLibraries && (!hasAllLibrariesError || hasAllLibrariesData);

  const effectiveBooks = useMemo(() => {
    if (isWaitingForInitialAllLibraries) return [];
    if (!hasAllLibrariesData || !rawAllLibrariesBooks) return books;
    const currentById = new Map<string, BookSummary>();
    for (const b of books) {
      currentById.set(b.id, b);
    }
    const orgStatuses = allLibrariesOrgStatusQuery.data?.statuses;
    return rawAllLibrariesBooks.map((book) => {
      const current = currentById.get(book.id);
      const overrideProgress = progressOverrides?.[book.id];
      const nextProgress =
        overrideProgress !== undefined
          ? overrideProgress
          : current && current.progress !== book.progress
            ? current.progress
            : book.progress;
      const nextIsOrganized =
        orgStatuses !== undefined
          ? (orgStatuses[book.id] ?? null)
          : current && typeof current.isOrganized === 'boolean' && book.isOrganized === null
            ? current.isOrganized
            : book.isOrganized;
      if (nextProgress === book.progress && nextIsOrganized === book.isOrganized) {
        return book;
      }
      return { ...book, progress: nextProgress, isOrganized: nextIsOrganized };
    });
  }, [
    isWaitingForInitialAllLibraries,
    hasAllLibrariesData,
    rawAllLibrariesBooks,
    books,
    progressOverrides,
    allLibrariesOrgStatusQuery.data?.statuses,
  ]);

  const effectiveCatalogBooks = useMemo(() => {
    if (isWaitingForInitialAllLibraries) return EMPTY_BOOKS;
    if (!hasAllLibrariesData || !rawAllLibrariesBooks) return catalogBooks;
    const orgStatuses = allLibrariesOrgStatusQuery.data?.statuses;
    const currentById =
      orgStatuses === undefined
        ? new Map((catalogBooks ?? EMPTY_BOOKS).map((b) => [b.id, b]))
        : null;
    let changed = false;
    const merged = rawAllLibrariesBooks.map((book) => {
      const nextIsOrganized =
        orgStatuses !== undefined
          ? (orgStatuses[book.id] ?? null)
          : currentById
            ? (() => {
                const current = currentById.get(book.id);
                return current &&
                  typeof current.isOrganized === 'boolean' &&
                  book.isOrganized === null
                  ? current.isOrganized
                  : book.isOrganized;
              })()
            : book.isOrganized;
      if (nextIsOrganized === book.isOrganized) return book;
      changed = true;
      return { ...book, isOrganized: nextIsOrganized };
    });
    return changed ? merged : rawAllLibrariesBooks;
  }, [
    isWaitingForInitialAllLibraries,
    hasAllLibrariesData,
    rawAllLibrariesBooks,
    catalogBooks,
    allLibrariesOrgStatusQuery.data?.statuses,
  ]);
  const effectiveSeriesList = isWaitingForInitialAllLibraries
    ? EMPTY_SERIES
    : hasAllLibrariesData && rawAllLibrariesSeries
      ? rawAllLibrariesSeries
      : seriesList;
  const effectiveTrackedBooks = isWaitingForInitialAllLibraries
    ? EMPTY_TRACKED
    : hasAllLibrariesData
      ? (rawAllLibrariesTracked ?? EMPTY_TRACKED)
      : trackedBooks;
  const effectiveLibraryNameMap = useMemo(
    () =>
      libraryNameMap ??
      (isShowingAllLibrariesEffective && libraries ? buildLibraryNameMap(libraries) : undefined),
    [libraryNameMap, isShowingAllLibrariesEffective, libraries]
  );

  useEffect(() => {
    const paramValue = parseGroupSeriesParam(searchParams);
    if (paramValue === null) return;
    setGroupSeries(paramValue);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete('groupSeries');
        return next;
      },
      { replace: true }
    );
  }, [searchParams, setSearchParams]);

  const [expandedSeriesKeys, setExpandedSeriesKeys] = useState<Set<string>>(() => new Set());
  const [collapsedSeriesOverrides, setCollapsedSeriesOverrides] = useState<Set<string>>(
    () => new Set()
  );
  const [activeAlphaJump, setActiveAlphaJump] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(groupSeriesStorageKey, String(groupSeries));
    } catch {
      // ignore storage errors
    }
  }, [groupSeries, groupSeriesStorageKey]);

  useEffect(() => {
    try {
      localStorage.setItem(VIEW_MODE_STORAGE_KEY, viewMode);
    } catch {
      // ignore storage errors
    }
  }, [viewMode]);

  useEffect(() => {
    writeStoredCardSize(CARD_SIZE_STORAGE_KEY, cardSizePx);
  }, [cardSizePx]);

  const catalogBooksForSeriesLookup = effectiveCatalogBooks ?? books;
  const seriesLibraryIdById = useMemo(() => {
    const map = new Map<string, string>();
    const bookLibById = new Map<string, string>();
    for (const b of catalogBooksForSeriesLookup) {
      if (b.libraryId) bookLibById.set(b.id, b.libraryId);
    }
    for (const s of effectiveSeriesList) {
      if (libraryId && s.books.some((b) => bookLibById.get(b.id) === libraryId)) {
        map.set(s.id, libraryId);
        continue;
      }
      const firstBookLib = s.books.map((b) => bookLibById.get(b.id)).find(Boolean);
      if (firstBookLib) {
        map.set(s.id, firstBookLib);
      } else if (s.trackedLibraryId) {
        map.set(s.id, s.trackedLibraryId);
      }
    }
    return map;
  }, [catalogBooksForSeriesLookup, effectiveSeriesList, libraryId]);

  const resolveSeriesLibraryId = useCallback(
    (seriesId: string): string | null => {
      if (!effectiveShowAllLibraries) return libraryId;
      return seriesLibraryIdById.get(seriesId) ?? libraryId;
    },
    [effectiveShowAllLibraries, libraryId, seriesLibraryIdById]
  );

  const {
    seriesMissingReleasedCounts,
    seriesUpcomingReleaseDates,
    allMissingReleasedBooks,
    allUpcomingBooks,
    allMonitoredMissingEntries,
    totalUnmonitoredMissingCount,
    isShowingRecentUpcoming,
    isShowingMissingBooks,
    activeMissingPool,
    filteredMissingBooks,
    groupedMissingSeries,
    ungroupedMissingBooks,
    selectedType,
    selectedFormat,
    selectedRating,
    selectedMyRating,
    selectedAuthor,
    selectedAuthorId,
    selectedTag,
    selectedGenre,
    selectedNarrator,
    selectedMatch,
    selectedOrganization,
    selectedFileMetadata,
    selectedCodecs,
    selectedIssue,
    statusFilter,
    sort,
    sortDir,
    sortOptions,
    updateQueryParam,
    toggleCodecFilter,
    clearCodecFilters,
    applyExclusiveManageFilters,
    handleClearSecondaryFilters,
    clearAllFilters,
    handleSortChange,
    handleColumnSort,
    deferredSearch,
    typeOptions,
    formatOptions,
    ratingOptions,
    myRatingOptions,
    authorOptions,
    genreOptions,
    tagOptions,
    narratorOptions,
    matchOptions,
    organizationOptions,
    fileMetadataOptions,
    uncheckedFileMetadataCount,
    codecOptions,
    issueOptions,
    statusPills,
    ratingPrior,
    userRatingPrior,
    seriesBookCounts,
    filteredBooks,
    totalVisibleDurationSec,
    totalVisibleSizeBytes,
    seriesIdByName,
    hasCollapsibleSeries,
    autoExpandListSeries,
    hasSecondaryFilters,
    isFiltered,
  } = useLibraryFiltering({
    books: effectiveBooks,
    catalogBooks: effectiveCatalogBooks,
    seriesList: effectiveSeriesList,
    trackedBooks: effectiveTrackedBooks,
    libraryId,
    search,
    isAdmin,
    persistFilters,
    hideAuthorFilter,
    hideNarratorFilter,
    storageKeyPrefix,
    authorMissingBooks,
    audibleRegion,
    customSearchLinks,
    paths,
    resolveSeriesLibraryId,
    unmonitoredKeys,
    showUnmonitoredMissing,
    showMissingInLibrary: effectiveShowMissing,
  });

  const [removingTrackedBookId, setRemovingTrackedBookId] = useState<string | null>(null);
  const handleRemoveTrackedBook = useCallback(
    async (id: string) => {
      if (!onRemoveTrackedBook || removingTrackedBookId) return;
      setRemovingTrackedBookId(id);
      try {
        await onRemoveTrackedBook(id);
      } finally {
        setRemovingTrackedBookId(null);
      }
    },
    [onRemoveTrackedBook, removingTrackedBookId]
  );

  // Persisted settings for Recent & Upcoming Releases
  const [releaseLibraryScope, setReleaseLibraryScope] = useState<ReleaseLibraryScope>(
    () => loadReleaseViewSettings().libraryScope
  );
  const [releasePastDays, setReleasePastDays] = useState<ReleaseWindowDays>(
    () => loadReleaseViewSettings().pastDays
  );
  const [releaseFutureDays, setReleaseFutureDays] = useState<UpcomingReleaseWindowDays>(
    () => loadReleaseViewSettings().futureDays
  );
  const handleReleaseLibraryScopeChange = useCallback((next: ReleaseLibraryScope) => {
    setReleaseLibraryScope(next);
    saveReleaseViewSettings({ libraryScope: next });
  }, []);
  const handleReleasePastDaysChange = useCallback((days: ReleaseWindowDays) => {
    setReleasePastDays(days);
    saveReleaseViewSettings({ pastDays: days });
  }, []);
  const handleReleaseFutureDaysChange = useCallback((days: UpcomingReleaseWindowDays) => {
    setReleaseFutureDays(days);
    saveReleaseViewSettings({ futureDays: days });
  }, []);

  // Lazily fetch windowed all-libraries releases when libraryScope === 'all'
  const allLibrariesReleaseQuery = useAppQuery<ReleaseWindowApiResponse>({
    queryKey: queryKeys.home.releaseWindow(null, releasePastDays, releaseFutureDays),
    queryFn: ({ signal }) =>
      browseApi.getReleaseWindow(
        { pastDays: releasePastDays, futureDays: releaseFutureDays },
        signal
      ),
    enabled: isShowingRecentUpcoming && releaseLibraryScope === 'all',
  });
  const allLibrariesReleaseWindow: ReleaseWindowApiResponse | null =
    isShowingRecentUpcoming && releaseLibraryScope === 'all'
      ? (allLibrariesReleaseQuery.data ?? null)
      : null;

  const allLibrariesReleaseInputs = useMemo(() => {
    if (!isShowingRecentUpcoming || releaseLibraryScope !== 'all' || !allLibrariesReleaseWindow) {
      return null;
    }
    return buildAllLibrariesReleaseInputs(allLibrariesReleaseWindow, {
      libraryId: libraryId ?? null,
      audibleRegion,
      customSearchLinks,
    });
  }, [
    isShowingRecentUpcoming,
    releaseLibraryScope,
    allLibrariesReleaseWindow,
    libraryId,
    audibleRegion,
    customSearchLinks,
  ]);

  const useLocalReleaseFallback =
    releaseLibraryScope === 'all' && allLibrariesReleaseQuery.isError && !allLibrariesReleaseWindow;

  const seriesReleaseInputs = useMemo<SeriesMissingReleaseInput[]>(() => {
    if (!isShowingRecentUpcoming) return [];
    if (releaseLibraryScope === 'all' && !useLocalReleaseFallback) {
      return allLibrariesReleaseInputs?.seriesMissing ?? [];
    }
    const out: SeriesMissingReleaseInput[] = [];
    for (const entry of [...allMissingReleasedBooks, ...allUpcomingBooks]) {
      if (entry.trackedBookId || !entry.seriesId || !entry.seriesName || !entry.seriesHref) {
        continue;
      }
      if (libraryId && effectiveShowAllLibraries && !useLocalReleaseFallback) {
        const ownerLib = seriesLibraryIdById.get(entry.seriesId);
        if (ownerLib && ownerLib !== libraryId) continue;
      }
      out.push({
        key: entry.key,
        seriesId: entry.seriesId,
        seriesName: entry.seriesName,
        seriesHref: entry.seriesHref,
        missing: entry.missing,
      });
    }
    return out;
  }, [
    isShowingRecentUpcoming,
    releaseLibraryScope,
    useLocalReleaseFallback,
    allLibrariesReleaseInputs,
    allMissingReleasedBooks,
    allUpcomingBooks,
    libraryId,
    effectiveShowAllLibraries,
    seriesLibraryIdById,
  ]);

  const handleToggleShowUnmonitored = useCallback(() => {
    setShowUnmonitoredMissing((prev) => !prev);
  }, []);

  const visualOrderedBooksRef = useRef<BookSummary[]>(filteredBooks);

  const handleBookCardToggleSelect = useCallback(
    (e: { shiftKey: boolean }, book: BookSummary) => {
      onToggleSelect(book, visualOrderedBooksRef.current, e.shiftKey);
    },
    [onToggleSelect]
  );

  const visibleSelectableBooks = useMemo(() => {
    if (isShowingRecentUpcoming) return [];
    if (isShowingMissingBooks) {
      if (!groupSeries) return [];
      const seen = new Set<string>();
      const unique: BookSummary[] = [];
      for (const item of groupedMissingSeries) {
        for (const b of item.seriesGroup.books) {
          if (seen.has(b.id)) continue;
          seen.add(b.id);
          unique.push(b);
        }
      }
      return unique;
    }
    return filteredBooks;
  }, [
    filteredBooks,
    groupSeries,
    groupedMissingSeries,
    isShowingMissingBooks,
    isShowingRecentUpcoming,
  ]);

  // Keep SelectionActionBar in App.tsx synced with current visible books
  useEffect(() => {
    onVisibleBooksChange(visibleSelectableBooks);
  }, [visibleSelectableBooks, onVisibleBooksChange]);

  useEffect(() => {
    return () => onVisibleBooksChange([]);
  }, [onVisibleBooksChange]);

  // Build display list (series collapsed alongside standalone books, or flat individual books)
  const displayEntries: LibraryDisplayEntry[] = useMemo(
    () =>
      buildLibraryDisplayEntries({
        isShowingRecentUpcoming,
        effectiveShowMissing,
        allowMissingInLibrary,
        showMissingInLibrary,
        groupSeries,
        filteredBooks,
        seriesList: effectiveSeriesList,
        allMonitoredMissingEntries,
        seriesIdByName,
        seriesBookCounts,
        seriesMissingReleasedCounts,
        seriesUpcomingReleaseDates,
        ratingPrior,
        userRatingPrior,
        sort,
        sortDir,
        search: deferredSearch,
        selectedType,
        selectedFormat,
        selectedRating,
        selectedMyRating,
        selectedAuthor,
        selectedNarrator,
        selectedGenre,
        selectedTag,
        selectedMatch,
        selectedOrganization,
        selectedFileMetadata,
        selectedCodecsCount: selectedCodecs.length,
        selectedIssue,
        statusFilter,
      }),
    [
      allMonitoredMissingEntries,
      allowMissingInLibrary,
      deferredSearch,
      effectiveShowMissing,
      filteredBooks,
      groupSeries,
      isShowingRecentUpcoming,
      ratingPrior,
      userRatingPrior,
      selectedAuthor,
      selectedCodecs.length,
      selectedFileMetadata,
      selectedFormat,
      selectedGenre,
      selectedIssue,
      selectedMatch,
      selectedMyRating,
      selectedNarrator,
      selectedOrganization,
      selectedRating,
      selectedTag,
      selectedType,
      seriesBookCounts,
      seriesIdByName,
      effectiveSeriesList,
      seriesMissingReleasedCounts,
      seriesUpcomingReleaseDates,
      showMissingInLibrary,
      sort,
      sortDir,
      statusFilter,
    ]
  );

  useEffect(() => {
    setCollapsedSeriesOverrides(new Set());
  }, [autoExpandListSeries]);

  const handleToggleSeriesExpanded = useCallback(
    (seriesKey: string) => {
      if (autoExpandListSeries) {
        setCollapsedSeriesOverrides((prev) => {
          const next = new Set(prev);
          if (next.has(seriesKey)) next.delete(seriesKey);
          else next.add(seriesKey);
          return next;
        });
      } else {
        setExpandedSeriesKeys((prev) => {
          const next = new Set(prev);
          if (next.has(seriesKey)) next.delete(seriesKey);
          else next.add(seriesKey);
          return next;
        });
      }
    },
    [autoExpandListSeries]
  );

  const listRows: LibraryListRow[] = useMemo(() => {
    if (viewMode !== 'list') return [];
    const rows: LibraryListRow[] = [];
    for (const entry of displayEntries) {
      if (entry.kind === 'book') {
        rows.push({ kind: 'book', key: entry.key, book: entry.book, indented: false });
      } else if (entry.kind === 'missing') {
        rows.push({ kind: 'missing', key: entry.key, entry, indented: false });
      } else {
        const isExpanded = autoExpandListSeries
          ? !collapsedSeriesOverrides.has(entry.key)
          : expandedSeriesKeys.has(entry.key);
        rows.push({ kind: 'series', key: entry.key, group: entry, isExpanded });
        if (isExpanded) {
          const seriesMissing = entry.missingItems ?? [];
          if (seriesMissing.length > 0) {
            const mergedChildren: Array<{
              seq: string | null;
              title: string;
              row: LibraryListRow;
            }> = [
              ...entry.books.map((book) => ({
                seq: getBookPrimarySeries(book).sequence,
                title: book.title,
                row: {
                  kind: 'book' as const,
                  key: `${entry.key}:${book.id}`,
                  book,
                  indented: true,
                },
              })),
              ...seriesMissing.map((missingEntry) => ({
                seq: missingEntry.missing.sequence,
                title: missingEntry.missing.title,
                row: {
                  kind: 'missing' as const,
                  key: `${entry.key}:${missingEntry.key}`,
                  entry: missingEntry,
                  indented: true,
                },
              })),
            ];
            mergedChildren.sort((a, b) => compareSeriesSequence(a.seq, b.seq, a.title, b.title));
            for (const child of mergedChildren) {
              rows.push(child.row);
            }
          } else {
            for (const book of entry.books) {
              rows.push({
                kind: 'book',
                key: `${entry.key}:${book.id}`,
                book,
                indented: true,
              });
            }
          }
        }
      }
    }
    return rows;
  }, [
    autoExpandListSeries,
    collapsedSeriesOverrides,
    displayEntries,
    expandedSeriesKeys,
    viewMode,
  ]);

  const visualOrderedBooks = useMemo(() => {
    if (viewMode === 'list') {
      const seen = new Set<string>();
      const out: BookSummary[] = [];
      for (const row of listRows) {
        if (row.kind === 'book' && !seen.has(row.book.id)) {
          seen.add(row.book.id);
          out.push(row.book);
        }
      }
      return out;
    }
    const seen = new Set<string>();
    const out: BookSummary[] = [];
    for (const entry of displayEntries) {
      if (entry.kind === 'book' && !seen.has(entry.book.id)) {
        seen.add(entry.book.id);
        out.push(entry.book);
      } else if (entry.kind === 'series') {
        for (const b of entry.books) {
          if (!seen.has(b.id)) {
            seen.add(b.id);
            out.push(b);
          }
        }
      }
    }
    return out;
  }, [displayEntries, listRows, viewMode]);
  visualOrderedBooksRef.current = visualOrderedBooks;

  const gridContainerRef = useRef<HTMLDivElement | null>(null);
  const listContainerRef = useRef<HTMLTableSectionElement | null>(null);
  const { width: gridWidth, windowWidth } = useContainerWidth(gridContainerRef);
  const columnCount = useMemo(
    () => computeGridColumnCount(gridWidth, cardSizePx, 16, 640, windowWidth),
    [gridWidth, cardSizePx, windowWidth]
  );
  const colWidth = gridWidth > 0 ? (gridWidth - (columnCount - 1) * 16) / columnCount : cardSizePx;
  const compactCards = cardSizePx <= COMPACT_CARD_SIZE_THRESHOLD;
  const hasSortMetaLine =
    sort === 'size' ||
    sort === 'duration' ||
    sort === 'progress' ||
    sort === 'rating' ||
    sort === 'my_rating' ||
    sort === 'published' ||
    sort === 'recent' ||
    sort === 'last_played' ||
    sort === 'series_books' ||
    sort === 'missing_released';
  const gridRowHeight = Math.round(
    colWidth + (compactCards ? 62 : 72) + (hasSortMetaLine ? 18 : 0) + 16
  );
  const gridRowCount = Math.ceil(displayEntries.length / columnCount);

  const gridResetKey = `${sort}:${sortDir}:${groupSeries ? 1 : 0}:${showMissingInLibrary ? 1 : 0}:${effectiveShowAllLibraries ? 1 : 0}:${columnCount}:${displayEntries.length}:${displayEntries[0]?.key ?? ''}`;
  const listResetKey = `${sort}:${sortDir}:${groupSeries ? 1 : 0}:${showMissingInLibrary ? 1 : 0}:${effectiveShowAllLibraries ? 1 : 0}:${listRows.length}:${listRows[0]?.key ?? ''}`;

  const mainListVisible = !isShowingRecentUpcoming && !isShowingMissingBooks;

  const gridVirtual = useWindowVirtualizer({
    count: mainListVisible && viewMode === 'grid' && displayEntries.length > 0 ? gridRowCount : 0,
    rowHeight: gridRowHeight,
    containerRef: gridContainerRef,
    overscan: 4,
    resetKey: gridResetKey,
    rowGapPx: 16,
  });

  const listVirtual = useWindowVirtualizer({
    count: mainListVisible && viewMode === 'list' && listRows.length > 0 ? listRows.length : 0,
    rowHeight: LIST_ROW_HEIGHT,
    containerRef: listContainerRef,
    overscan: 8,
    resetKey: listResetKey,
    rowGapPx: 0,
  });

  // A–Z quick-jump buckets (active for alphabetical sorts when list is large enough)
  const isAlphabeticalSort = sort === 'title' || sort === 'author' || sort === 'author_last_first';

  const { firstEntryIndexByLetter, availableAlphaLetters } = useMemo(() => {
    const indexMap = new Map<string, number>();
    const available = new Set<string>();
    if (!isAlphabeticalSort || displayEntries.length < 8) {
      return { firstEntryIndexByLetter: indexMap, availableAlphaLetters: available };
    }

    for (let i = 0; i < displayEntries.length; i++) {
      const entry = displayEntries[i]!;
      const rawKey = getDisplayEntryAlphaKey(entry, sort);
      const letter = getAlphabetBucket(rawKey);
      if (!available.has(letter)) {
        available.add(letter);
        indexMap.set(letter, i);
      }
    }

    return { firstEntryIndexByLetter: indexMap, availableAlphaLetters: available };
  }, [displayEntries, isAlphabeticalSort, sort]);

  const firstListRowIndexByLetter = useMemo(
    () =>
      buildFirstListRowIndexByLetter({
        viewMode,
        isAlphabeticalSort,
        displayEntries,
        firstEntryIndexByLetter,
        listRows,
      }),
    [displayEntries, firstEntryIndexByLetter, isAlphabeticalSort, listRows, viewMode]
  );

  const showAlphaRail =
    isAlphabeticalSort && displayEntries.length >= 8 && availableAlphaLetters.size >= 2;

  const handleJumpToLetter = (letter: string) => {
    if (viewMode === 'grid') {
      const entryIdx = firstEntryIndexByLetter.get(letter);
      if (entryIdx === undefined) return;
      gridVirtual.scrollToIndex(Math.floor(entryIdx / columnCount), 'smooth');
    } else {
      const rowIdx = firstListRowIndexByLetter.get(letter);
      if (rowIdx === undefined) return;
      listVirtual.scrollToIndex(rowIdx, 'smooth');
    }
    setActiveAlphaJump(letter);
    window.setTimeout(() => {
      setActiveAlphaJump((prev) => (prev === letter ? null : prev));
    }, 1200);
  };

  const sizeStepIdx = CARD_SIZE_STEPS.indexOf(cardSizePx as (typeof CARD_SIZE_STEPS)[number]);
  const canShrink = sizeStepIdx > 0;
  const canGrow = sizeStepIdx !== -1 && sizeStepIdx < CARD_SIZE_STEPS.length - 1;
  const gridStyle = { '--book-card-size': `${cardSizePx}px` } as CSSProperties;
  const selectionMode = selectionModeProp ?? selectedIds.size > 0;

  const navigate = useNavigate();
  const [smartModalOpen, setSmartModalOpen] = useState(false);

  const smartCollectionDraft = useMemo(
    () =>
      buildSmartRulesFromLibraryFilters({
        libraryId: effectiveShowAllLibraries ? null : libraryId,
        statusFilter,
        selectedType,
        selectedGenre,
        selectedTag,
        selectedAuthor,
        selectedNarrator,
        selectedRating,
        selectedMyRating,
      }),
    [
      effectiveShowAllLibraries,
      libraryId,
      statusFilter,
      selectedType,
      selectedGenre,
      selectedTag,
      selectedAuthor,
      selectedNarrator,
      selectedRating,
      selectedMyRating,
    ]
  );

  const selectedGroupedSeriesIds = useMemo(
    () => getSelectedGroupedSeriesIds(displayEntries, selectedIds, groupSeries),
    [displayEntries, groupSeries, selectedIds]
  );

  const effectiveSelectionBatchActions = useMemo<SelectionBatchActions | undefined>(() => {
    if (!selectionBatchActions) return undefined;
    if (selectedGroupedSeriesIds.length === 0 || !selectionBatchActions.onRefreshRatings) {
      return selectionBatchActions;
    }
    return {
      ...selectionBatchActions,
      refreshRatingsLabel: 'Check Providers',
      refreshRatingsTitle:
        'Check selected series on Audible (and Hardcover audiobooks) for missing released books and update ratings for each book',
      onRefreshRatings: () => {
        if (selectedIds.size === 0) return;
        void batchApi
          .batchRefreshRatings({
            bookIds: Array.from(selectedIds),
            seriesIds: selectedGroupedSeriesIds,
            region: readStoredAudibleRegion(),
          })
          .then((job) => onBatchJobStarted?.(job))
          .catch((err) => {
            showFeedbackSonnerToast({
              title: err instanceof ApiError ? err.message : 'Failed to check providers',
              tone: 'error',
            });
          });
      },
    };
  }, [onBatchJobStarted, selectedGroupedSeriesIds, selectedIds, selectionBatchActions]);

  return (
    <section className="space-y-4">
      <LibraryToolbar
        heading={heading}
        headerLeading={headerLeading}
        headerTitleSuffix={headerTitleSuffix}
        beforeSummary={beforeContent}
        libraryId={libraryId}
        libraryName={libraryName}
        paths={paths}
        isAdmin={isAdmin}
        isOnline={isOnline}
        totalBookCount={effectiveBooks.length}
        seriesCount={effectiveSeriesList.length}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        cardSizePx={cardSizePx}
        canShrink={canShrink}
        canGrow={canGrow}
        onCardSizeChange={setCardSizePx}
        groupSeries={groupSeries}
        hasCollapsibleSeries={hasCollapsibleSeries}
        onToggleGroupSeries={() => setGroupSeries((prev) => !prev)}
        showMissing={showMissingInLibrary}
        hasMissingOrTrackedItems={
          allowMissingInLibrary &&
          (allMonitoredMissingEntries.length > 0 ||
            effectiveSeriesList.some((s) => s.tracked && s.bookCount === 0))
        }
        onToggleShowMissing={
          allowMissingInLibrary ? () => setShowMissingInLibrary((prev) => !prev) : undefined
        }
        showAllLibraries={isShowingAllLibrariesEffective}
        isLoadingAllLibraries={
          effectiveShowAllLibraries &&
          (allLibrariesBooksQuery.isFetching || allLibrariesSeriesQuery.isFetching)
        }
        onToggleShowAllLibraries={canShowAllLibraries ? handleToggleShowAllLibraries : undefined}
        isShowingMissingBooks={isShowingMissingBooks}
        filteredMissingCount={filteredMissingBooks.length}
        groupedMissingSeriesCount={groupedMissingSeries.length}
        activeMissingPoolCount={activeMissingPool.length}
        displayEntries={displayEntries}
        filteredBookCount={filteredBooks.length}
        isFiltered={isFiltered}
        totalVisibleDurationSec={totalVisibleDurationSec}
        totalVisibleSizeBytes={totalVisibleSizeBytes}
        selectionBatchActions={effectiveSelectionBatchActions}
        onBatchJobStarted={onBatchJobStarted}
        customManageMenu={customManageMenu}
        authorMissingActions={authorMissingActions}
        hideAuthorFilter={hideAuthorFilter}
        hideNarratorFilter={hideNarratorFilter}
        hasSecondaryFilters={hasSecondaryFilters}
        selectedType={selectedType}
        selectedFormat={selectedFormat}
        selectedRating={selectedRating}
        selectedMyRating={selectedMyRating}
        selectedAuthor={selectedAuthor}
        selectedAuthorId={selectedAuthorId}
        selectedGenre={selectedGenre}
        selectedTag={selectedTag}
        selectedNarrator={selectedNarrator}
        selectedMatch={selectedMatch}
        selectedOrganization={selectedOrganization}
        selectedFileMetadata={selectedFileMetadata}
        selectedCodecs={selectedCodecs}
        selectedIssue={selectedIssue}
        statusFilter={statusFilter}
        statusPills={statusPills}
        typeOptions={typeOptions}
        formatOptions={formatOptions}
        ratingOptions={ratingOptions}
        myRatingOptions={myRatingOptions}
        authorOptions={authorOptions}
        genreOptions={genreOptions}
        tagOptions={tagOptions}
        narratorOptions={narratorOptions}
        matchOptions={matchOptions}
        organizationOptions={organizationOptions}
        fileMetadataOptions={fileMetadataOptions}
        uncheckedFileMetadataCount={uncheckedFileMetadataCount}
        codecOptions={codecOptions}
        issueOptions={issueOptions}
        isCheckingFileMetadata={isCheckingFileMetadata}
        onCheckFileMetadata={onCheckFileMetadata}
        onUpdateQueryParam={updateQueryParam}
        onToggleCodec={toggleCodecFilter}
        onClearCodecs={clearCodecFilters}
        onApplyExclusiveManageFilters={applyExclusiveManageFilters}
        onClearSecondaryFilters={handleClearSecondaryFilters}
        onClearAllFilters={clearAllFilters}
        onSaveAsSmartCollection={smartCollectionDraft ? () => setSmartModalOpen(true) : undefined}
        sortOptions={sortOptions}
        sort={sort}
        sortDir={sortDir}
        onSortChange={handleSortChange}
        libraryScopeControl={libraryScopeControl}
      />

      {/* Main Content + Optional A-Z Quick-Jump Rail */}
      {isShowingRecentUpcoming ? (
        <Suspense fallback={<PageLoadingPlaceholder active={true} variant="grid" />}>
          <LazyRecentUpcomingReleasesView
            books={
              releaseLibraryScope === 'all' && !useLocalReleaseFallback
                ? (allLibrariesReleaseWindow?.books ?? [])
                : useLocalReleaseFallback
                  ? effectiveBooks
                  : books
            }
            seriesMissing={seriesReleaseInputs}
            trackedBooks={
              releaseLibraryScope === 'all' && !useLocalReleaseFallback
                ? (allLibrariesReleaseWindow?.trackedBooks ?? [])
                : useLocalReleaseFallback
                  ? effectiveTrackedBooks
                  : trackedBooks
            }
            libraryId={libraryId}
            customSearchLinks={customSearchLinks}
            removingTrackedBookId={removingTrackedBookId}
            onRemoveTrackedBook={
              isAdmin && onRemoveTrackedBook ? handleRemoveTrackedBook : undefined
            }
            libraryNamesById={
              releaseLibraryScope === 'all'
                ? (allLibrariesReleaseWindow?.libraryNames ??
                  (useLocalReleaseFallback && libraries
                    ? Object.fromEntries(libraries.map((l) => [l.id, l.name]))
                    : undefined))
                : undefined
            }
            pastDays={releasePastDays}
            onPastDaysChange={handleReleasePastDaysChange}
            futureDays={releaseFutureDays}
            onFutureDaysChange={handleReleaseFutureDaysChange}
            libraryScope={releaseLibraryScope}
            onLibraryScopeChange={handleReleaseLibraryScopeChange}
            search={search}
            selectedAuthor={selectedAuthor}
            viewMode={viewMode}
            cardSizePx={cardSizePx}
            isCompactCard={compactCards}
            coverVersions={coverVersions}
            isAdmin={isAdmin}
            unmonitoredKeys={unmonitoredKeys}
            showUnmonitoredMissing={showUnmonitoredMissing}
            onToggleShowUnmonitored={handleToggleShowUnmonitored}
          />
        </Suspense>
      ) : isShowingMissingBooks ? (
        <Suspense fallback={<PageLoadingPlaceholder active={true} variant="grid" />}>
          <LazyLibraryMissingBooksView
            libraryId={libraryId}
            resolveSeriesLibraryId={resolveSeriesLibraryId}
            isAdmin={isAdmin}
            viewMode={viewMode}
            groupSeries={groupSeries}
            cardSizePx={cardSizePx}
            compactCards={compactCards}
            gridStyle={gridStyle}
            sort={sort}
            sortDir={sortDir}
            activeMissingPoolCount={activeMissingPool.length}
            filteredMissingBooks={filteredMissingBooks}
            groupedMissingSeries={groupedMissingSeries}
            ungroupedMissingBooks={ungroupedMissingBooks}
            totalUnmonitoredMissingCount={totalUnmonitoredMissingCount}
            showUnmonitoredMissing={showUnmonitoredMissing}
            onToggleShowUnmonitored={() => setShowUnmonitoredMissing((prev) => !prev)}
            coverVersions={coverVersions}
            selectedIds={selectedIds}
            selectionMode={selectionMode}
            onToggleSelectBooks={onToggleSelectBooks}
            getSeriesSelectionState={getSeriesSelectionState}
            activeBookId={activeBookId}
            isPlaying={isPlaying}
          />
        </Suspense>
      ) : isWaitingForInitialAllLibraries ? (
        <PageLoadingPlaceholder active={true} variant="grid" />
      ) : displayEntries.length === 0 ? (
        <div className="rounded-2xl border border-stone-800/80 bg-stone-900/30 py-14 text-center text-sm text-stone-400">
          {emptyMessage}
        </div>
      ) : (
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            {viewMode === 'grid' ? (
              <div
                ref={gridContainerRef}
                style={{
                  ...gridStyle,
                  paddingTop: gridVirtual.topPadding,
                  paddingBottom: gridVirtual.bottomPadding,
                }}
              >
                {Array.from(
                  {
                    length: Math.max(0, gridVirtual.endIndex - gridVirtual.startIndex + 1),
                  },
                  (_, offset) => {
                    const rowIdx = gridVirtual.startIndex + offset;
                    const rowEntries = displayEntries.slice(
                      rowIdx * columnCount,
                      (rowIdx + 1) * columnCount
                    );
                    const rowKey = rowEntries[0]?.key ?? `row-${rowIdx}`;
                    return (
                      <div
                        key={rowKey}
                        style={{ gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))` }}
                        className={
                          rowIdx < gridRowCount - 1
                            ? 'mb-4 grid gap-4 overflow-visible'
                            : 'grid gap-4 overflow-visible'
                        }
                      >
                        {rowEntries.map((entry) => {
                          if (entry.kind === 'series') {
                            const selectionState = getSeriesSelectionState(
                              entry.books,
                              selectedIds
                            );
                            const seriesTargetLibraryId = effectiveShowAllLibraries
                              ? entry.books.some((b) => b.libraryId === libraryId)
                                ? libraryId
                                : (entry.books.find((b) => b.libraryId)?.libraryId ??
                                  (entry.seriesId
                                    ? resolveSeriesLibraryId(entry.seriesId)
                                    : libraryId))
                              : libraryId;
                            return (
                              <CollapsedSeriesGridCard
                                key={entry.key}
                                headingLevel="h2"
                                group={entry}
                                libraryId={seriesTargetLibraryId}
                                coverVersions={coverVersions}
                                compact={compactCards}
                                metaLine={getSeriesSortMetaLine(
                                  entry,
                                  sort,
                                  sortDir,
                                  seriesMissingReleasedCounts,
                                  seriesUpcomingReleaseDates
                                )}
                                selectionMode={selectionMode}
                                selectionState={selectionState}
                                onToggleSelectBooks={onToggleSelectBooks}
                                isActiveSeries={Boolean(
                                  activeBookId && entry.books.some((b) => b.id === activeBookId)
                                )}
                                isPlaying={isPlaying}
                                priority={rowIdx < 5}
                              />
                            );
                          }

                          if (entry.kind === 'missing') {
                            return (
                              <MissingSeriesBookCard
                                key={entry.key}
                                compact={compactCards}
                                item={entry.missing}
                                bookHref={
                                  entry.trackedBookId
                                    ? paths.trackedBookDetail(entry.trackedBookId)
                                    : undefined
                                }
                                seriesId={entry.seriesId}
                                seriesName={entry.seriesName ?? undefined}
                                seriesHref={entry.seriesHref ?? undefined}
                                trackedBookId={entry.trackedBookId ?? null}
                                isUnmonitored={Boolean(entry.missing.isUnmonitored)}
                              />
                            );
                          }

                          const book = entry.book;
                          const bookLibraryLabel = book.libraryId
                            ? effectiveLibraryNameMap?.get(book.libraryId)
                            : undefined;
                          return (
                            <BookCard
                              key={book.id}
                              headingLevel="h2"
                              book={book}
                              coverVersion={coverVersions[book.id] ?? 0}
                              libraryLabel={bookLibraryLabel}
                              metaLine={getBookSortMetaLine(
                                book,
                                sort,
                                seriesBookCounts,
                                seriesMissingReleasedCounts,
                                seriesUpcomingReleaseDates
                              )}
                              compact={compactCards}
                              selectionMode={selectionMode}
                              isSelected={selectedIds.has(book.id)}
                              onToggleSelect={handleBookCardToggleSelect}
                              priority={rowIdx < 5}
                            />
                          );
                        })}
                      </div>
                    );
                  }
                )}
              </div>
            ) : (
              /* Compact List / Table View */
              <LibraryListTable
                listContainerRef={listContainerRef}
                listVirtual={listVirtual}
                listRows={listRows}
                filteredBooks={visualOrderedBooks}
                sort={sort}
                sortDir={sortDir}
                hideAuthorFilter={hideAuthorFilter}
                onColumnSort={handleColumnSort}
                activeBookId={activeBookId}
                isPlaying={isPlaying}
                selectedIds={selectedIds}
                selectionMode={selectionMode}
                coverVersions={coverVersions}
                paths={paths}
                libraryId={libraryId}
                resolveSeriesLibraryId={resolveSeriesLibraryId}
                onToggleSelect={onToggleSelect}
                onToggleSelectBooks={onToggleSelectBooks}
                onToggleSeriesExpanded={handleToggleSeriesExpanded}
                isAdmin={isAdmin}
                removingTrackedBookId={removingTrackedBookId}
                libraryNameMap={effectiveLibraryNameMap}
                onRemoveTrackedBook={
                  isAdmin && onRemoveTrackedBook
                    ? (id) => {
                        void handleRemoveTrackedBook(id);
                      }
                    : undefined
                }
              />
            )}
          </div>

          {/* A-Z Quick-Jump Rail (desktop / tablet) */}
          {showAlphaRail && (
            <LibraryAlphaRail
              sortDir={sortDir}
              availableAlphaLetters={availableAlphaLetters}
              activeAlphaJump={activeAlphaJump}
              onJumpToLetter={handleJumpToLetter}
            />
          )}
        </div>
      )}

      {/* Author/Narrator Missing & Upcoming Books (all series + standalones, Collapse Series aware) */}
      {authorMissingBooks.length > 0 && (
        <Suspense fallback={null}>
          <LazyAuthorMissingBooksSection
            authorMissingBooks={authorMissingBooks}
            search={search}
            groupSeries={groupSeries}
            seriesIdByName={seriesIdByName}
            libraryId={libraryId}
            viewMode={viewMode}
            gridStyle={gridStyle}
            paths={paths}
            allowUnmonitor={allowUnmonitorMissing}
            enableDiscoveryControls={enableMissingDiscoveryControls}
            showUnmonitoredMissing={showUnmonitoredMissing}
            onToggleShowUnmonitored={() => setShowUnmonitoredMissing((prev) => !prev)}
          />
        </Suspense>
      )}
      {smartModalOpen && smartCollectionDraft && (
        <Suspense fallback={null}>
          <LazySmartCollectionModal
            isAdmin={isAdmin}
            initialDraft={smartCollectionDraft}
            onClose={() => setSmartModalOpen(false)}
            onSaved={(savedId) => {
              void navigate(`/collections/${savedId}`);
            }}
          />
        </Suspense>
      )}
    </section>
  );
}

import {
  ArrowDown,
  ArrowUp,
  BookDashed,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Eye,
  EyeOff,
  Layers,
  Loader2,
  Minus,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  UserRound,
  X,
} from 'lucide-react';
import {
  type CSSProperties,
  Fragment,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  type SelectionBatchActions,
  SelectionManageMenu,
} from '../components/batch/SelectionManageMenu';
import { BookCard, getBookSeriesSequence } from '../components/library/BookCard';
import { BookCover } from '../components/library/BookCover';
import { CollapsedSeriesGridCard } from '../components/library/CollapsedSeriesGridCard';
import {
  type FilterOptionCount,
  isValidLibraryFileMetadataFilter,
  isValidLibraryIssueFilter,
  isValidLibraryMatchFilter,
  isValidLibraryOrganizationFilter,
  isValidLibraryTypeFilter,
  LIBRARY_FILE_METADATA_LABELS,
  LIBRARY_ISSUE_LABELS,
  LIBRARY_MATCH_LABELS,
  LIBRARY_ORGANIZATION_LABELS,
  LIBRARY_TYPE_LABELS,
  type LibraryFileMetadataFilter,
  LibraryFilterPopover,
  type LibraryIssueFilter,
  type LibraryMatchFilter,
  type LibraryOrganizationFilter,
  type LibraryTypeFilter,
} from '../components/library/LibraryFilterPopover';
import { MissingSeriesBookCard } from '../components/library/MissingSeriesBookCard';
import {
  DownloadZipMenuItem,
  hasOfflineDownloadAction,
  OfflineDownloadMenuItem,
} from '../components/library/OfflineDownloadMenuItem';
import { SeriesBookCountBadge, SeriesCoverGrid } from '../components/library/SeriesCard';
import { CardSizeStepper } from '../components/ui/CardSizeStepper';
import { SortDropdown } from '../components/ui/SortDropdown';
import { StickyToolbar } from '../components/ui/StickyToolbar';
import { ToolbarMenu, ToolbarMenuSection } from '../components/ui/ToolbarMenu';
import { ViewModeToggle } from '../components/ui/ViewModeToggle';
import { useDownloads } from '../context/DownloadsContext';
import { usePlayerState } from '../context/PlayerContext';
import { api } from '../lib/api';
import { prefetchBookDetail } from '../lib/book-prefetch';
import {
  CARD_SIZE_STEPS,
  COMPACT_CARD_SIZE_THRESHOLD,
  readStoredCardSize,
  stepCardSize,
  writeStoredCardSize,
} from '../lib/card-size';
import { readStoredAudibleRegion } from '../lib/external-links';
import { matchesBookFileMetadataFilter } from '../lib/file-metadata-status';
import { formatBytes, formatDuration, formatPublishedDate } from '../lib/format';
import {
  ALPHABET_KEYS,
  type CollapsedSeriesGroup,
  compareDisplayEntries,
  formatLibraryHeaderCount,
  getBookSortMetaLine,
  getDisplayEntryAlphaKey,
  getSeriesProgressSummary,
  getSeriesSortMetaLine,
  LIBRARY_SORT_OPTIONS,
  type LibraryDisplayEntry,
  matchesBookIssue,
  type SingleBookEntry,
  shouldFlattenSingleBookSeries,
} from '../lib/library-display';
import {
  applyLibraryFiltersToSearchParams,
  extractLibraryFiltersFromSearchParams,
  hasAnyPersistedLibraryFilters,
  hasExplicitLibraryFilterParams,
  isLibraryFilterQueryKey,
  type LibraryStatusFilter,
  loadPersistedLibraryFilters,
  savePersistedLibraryFilters,
} from '../lib/library-filters';
import { libraryPaths } from '../lib/library-routes';
import { matchesBookMatchFilter } from '../lib/match-sources';
import { matchesBookOrganizationFilter } from '../lib/organization-status';
import { getBookProgressPct, isBookFinished, isBookInProgress } from '../lib/progress';
import type { SeriesDownloadSummary } from '../lib/series-downloads';
import {
  type AuthorMissingBookEntry,
  getMissingBookUnmonitorKey,
  type MissingSeriesBookItem,
  mergeSeriesBooksWithMissing,
} from '../lib/series-missing';
import {
  buildSeriesBookCountMap,
  compareBooks,
  compareSeriesSequence,
  detectSeriesSequenceGaps,
  getAlphabetBucket,
  getAuthorLastFirstKey,
  getBookLastPlayedKey,
  getBookPrimarySeries,
  getBookPublishedSortKey,
  isValidLibrarySort,
  LIBRARY_SORT_DEFAULTS,
  type LibrarySort,
  naturalCompare,
  type SortDirection,
} from '../lib/sort';
import { useUnmonitoredMissingBooks } from '../lib/useUnmonitoredMissingBooks';
import {
  computeGridColumnCount,
  useContainerWidth,
  useWindowVirtualizer,
} from '../lib/useWindowVirtualizer';
import type { BookSummary, SeriesSummary } from '../types/api';

type LibraryViewMode = 'grid' | 'list';

const DEFAULT_STORAGE_KEY_PREFIX = 'audiobook_library';
const VIEW_MODE_STORAGE_KEY = 'audiobook_library_view_mode';
const CARD_SIZE_STORAGE_KEY = 'audiobook_library_card_size';

interface LibraryPageProps {
  books: BookSummary[];
  seriesList: SeriesSummary[];
  libraryId: string | null;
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
  headerLeading?: ReactNode;
  headerTitleSuffix?: ReactNode;
  beforeContent?: ReactNode;
  customManageMenu?: ReactNode;
  authorMissingActions?: {
    checking: boolean;
    checkedAt: string | null;
    missingCount: number;
    upcomingCount?: number;
    showMissing: boolean;
    onCheckAudible: () => void;
    onToggleShowMissing: () => void;
    editing?: boolean;
    onToggleEdit?: () => void;
    matching?: boolean;
    onToggleMatch?: () => void;
    downloadSummary?: SeriesDownloadSummary | null;
    canDownload?: boolean;
    onOpenDownloadModal?: () => void;
    onCancelDownloads?: () => void;
  };
  emptyMessage?: string;
}

export function LibraryPage({
  books,
  seriesList,
  libraryId,
  search = '',
  isAdmin,
  coverVersions,
  activeBookId,
  isPlaying,
  onQuickPlay,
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
  headerLeading,
  headerTitleSuffix,
  beforeContent,
  customManageMenu,
  authorMissingActions,
  emptyMessage = 'No audiobooks match your current filter.',
}: LibraryPageProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const paths = useMemo(() => libraryPaths(libraryId), [libraryId]);
  const downloads = useDownloads();
  const { customSearchLinks } = usePlayerState();
  const audibleRegion = useMemo(() => readStoredAudibleRegion(), []);
  const [startingAudibleCheck, setStartingAudibleCheck] = useState(false);
  const [manageMenuOpen, setManageMenuOpen] = useState(false);

  const handleStartCheckSeriesAudible = useCallback(async () => {
    if (!isAdmin || !downloads.isOnline || startingAudibleCheck) return;
    setStartingAudibleCheck(true);
    try {
      await api.startCheckSeriesAudible({
        region: readStoredAudibleRegion(),
        libraryId: libraryId ?? undefined,
      });
    } catch {
      // Batch job toast or network error handles feedback
    } finally {
      setStartingAudibleCheck(false);
    }
  }, [isAdmin, downloads.isOnline, startingAudibleCheck, libraryId]);

  const [showUnmonitoredMissing, setShowUnmonitoredMissing] = useState(false);
  const { unmonitoredKeys, togglingKey, toggleUnmonitor } = useUnmonitoredMissingBooks();

  const {
    seriesMissingReleasedCounts,
    seriesUpcomingReleaseDates,
    allMissingReleasedBooks,
    allUpcomingBooks,
    totalUnmonitoredMissingCount,
  } = useMemo(() => {
    const counts = new Map<string, number>();
    const upcomingDates = new Map<string, string>();
    const bookAuthorBySeriesId = new Map<string, string>();
    for (const b of books) {
      const authorName = b.authors[0]?.name ?? b.author?.trim() ?? '';
      if (!authorName) continue;
      for (const s of b.seriesList) {
        if (s.id && !bookAuthorBySeriesId.has(s.id)) {
          bookAuthorBySeriesId.set(s.id, authorName);
        }
      }
    }

    const missingItems: Array<{
      key: string;
      seriesId: string;
      seriesName: string;
      seriesHref: string;
      seriesBookCount: number;
      seriesMissingCount: number;
      missing: MissingSeriesBookItem;
    }> = [];
    const upcomingItems: Array<{
      key: string;
      seriesId: string;
      seriesName: string;
      seriesHref: string;
      seriesBookCount: number;
      seriesMissingCount: number;
      missing: MissingSeriesBookItem;
    }> = [];

    let unmonitoredTotal = 0;

    for (const s of seriesList) {
      if (s.ignoreMissingReleased) continue;
      const missingSequences = detectSeriesSequenceGaps(s.books.map((b) => b.sequence));
      const merged = mergeSeriesBooksWithMissing(
        [],
        missingSequences,
        s.audibleMissingBooks ?? null,
        { name: s.name, author: bookAuthorBySeriesId.get(s.id) ?? null },
        audibleRegion,
        customSearchLinks,
        {
          seriesId: s.id,
          unmonitoredKeys,
          includeUnmonitored: showUnmonitoredMissing,
        }
      );
      unmonitoredTotal += merged.unmonitoredCount;
      const count = merged.missingCount;
      if (count > 0) {
        counts.set(s.id, count);
        const nameKey = `name:${s.name.trim().toLowerCase()}`;
        const existing = counts.get(nameKey) ?? 0;
        if (count > existing) counts.set(nameKey, count);
      }

      const seriesHref = paths.seriesDetail(s.id);
      for (const item of merged.items) {
        if (item.kind !== 'missing') continue;
        const entry = {
          key: `${s.id}:${item.missing.key}`,
          seriesId: s.id,
          seriesName: s.name,
          seriesHref,
          seriesBookCount: s.bookCount,
          seriesMissingCount: count,
          missing: item.missing,
        };
        if (item.missing.isUpcoming) {
          upcomingItems.push(entry);
          if (!item.missing.isUnmonitored) {
            const pub = item.missing.publishedDate?.trim() || null;
            if (pub) {
              const existingById = upcomingDates.get(s.id);
              if (!existingById || pub < existingById) upcomingDates.set(s.id, pub);
              const nameKey = `name:${s.name.trim().toLowerCase()}`;
              const existingByName = upcomingDates.get(nameKey);
              if (!existingByName || pub < existingByName) upcomingDates.set(nameKey, pub);
            }
          }
        } else if (count > 0 || item.missing.isUnmonitored) {
          missingItems.push(entry);
        }
      }
    }

    upcomingItems.sort((a, b) => {
      const da = a.missing.publishedDate ?? '9999-12-31';
      const db = b.missing.publishedDate ?? '9999-12-31';
      if (da !== db) return da.localeCompare(db);
      return a.missing.title.localeCompare(b.missing.title);
    });

    return {
      seriesMissingReleasedCounts: counts,
      seriesUpcomingReleaseDates: upcomingDates,
      allMissingReleasedBooks: missingItems,
      allUpcomingBooks: upcomingItems,
      totalUnmonitoredMissingCount: unmonitoredTotal,
    };
  }, [
    seriesList,
    books,
    audibleRegion,
    customSearchLinks,
    paths,
    unmonitoredKeys,
    showUnmonitoredMissing,
  ]);

  const sortFieldStorageKey = `${storageKeyPrefix}_sort_field`;
  const sortDirStorageKey = `${storageKeyPrefix}_sort_dir`;

  const [savedSort, setSavedSort] = useState<LibrarySort>(() => {
    try {
      const saved = localStorage.getItem(sortFieldStorageKey);
      const resolved =
        saved === 'duration_asc' ? 'duration' : isValidLibrarySort(saved) ? saved : 'title';
      if (hideAuthorFilter && (resolved === 'author' || resolved === 'author_last_first')) {
        return 'title';
      }
      return resolved;
    } catch {
      return 'title';
    }
  });

  const [savedSortDir, setSavedSortDir] = useState<SortDirection>(() => {
    try {
      const savedField = localStorage.getItem(sortFieldStorageKey);
      if (savedField === 'duration_asc') return 'asc';
      const field = isValidLibrarySort(savedField) ? savedField : 'title';
      if (hideAuthorFilter && (field === 'author' || field === 'author_last_first')) {
        return LIBRARY_SORT_DEFAULTS.title;
      }
      const savedDir = localStorage.getItem(sortDirStorageKey);
      if (savedDir === 'asc' || savedDir === 'desc') return savedDir;
      return LIBRARY_SORT_DEFAULTS[field];
    } catch {
      return 'asc';
    }
  });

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

  const groupSeriesStorageKey = `${storageKeyPrefix}_group_series`;
  const [groupSeries, setGroupSeries] = useState<boolean>(() => {
    try {
      return localStorage.getItem(groupSeriesStorageKey) !== 'false';
    } catch {
      return true;
    }
  });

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

  // URL-synced filters & sort
  const typeParam = searchParams.get('type');
  const selectedType: LibraryTypeFilter = isValidLibraryTypeFilter(typeParam) ? typeParam : 'all';
  const selectedAuthor = hideAuthorFilter ? '' : (searchParams.get('author') ?? '');
  const selectedTag = searchParams.get('tag') ?? '';
  const selectedGenre = searchParams.get('genre') ?? '';
  const selectedNarrator = hideNarratorFilter ? '' : (searchParams.get('narrator') ?? '');
  const matchParam = searchParams.get('matched');
  const selectedMatch: LibraryMatchFilter =
    isAdmin && isValidLibraryMatchFilter(matchParam) ? matchParam : '';
  const organizationParam = searchParams.get('organized');
  const selectedOrganization: LibraryOrganizationFilter =
    isAdmin && isValidLibraryOrganizationFilter(organizationParam) ? organizationParam : '';
  const fileMetaParam = searchParams.get('file_meta');
  const selectedFileMetadata: LibraryFileMetadataFilter =
    isAdmin && isValidLibraryFileMetadataFilter(fileMetaParam) ? fileMetaParam : '';
  const issueParam = searchParams.get('issue');
  const selectedIssue: LibraryIssueFilter =
    isAdmin && isValidLibraryIssueFilter(issueParam) ? issueParam : '';
  const filterParam = searchParams.get('filter');
  const statusFilter: LibraryStatusFilter =
    filterParam === 'in_progress' || filterParam === 'finished' || filterParam === 'unread'
      ? filterParam
      : 'all';

  const sortParam = searchParams.get('sort');
  const dirParam = searchParams.get('dir');
  const explicitDir: SortDirection | null =
    dirParam === 'asc' || dirParam === 'desc' ? dirParam : null;

  let sort: LibrarySort;
  let sortDir: SortDirection;
  if (sortParam === 'duration_asc') {
    sort = 'duration';
    sortDir = explicitDir ?? 'asc';
  } else if (isValidLibrarySort(sortParam)) {
    sort = sortParam;
    sortDir = explicitDir ?? LIBRARY_SORT_DEFAULTS[sortParam];
  } else if (explicitDir) {
    sort = 'title';
    sortDir = explicitDir;
  } else {
    sort = savedSort;
    sortDir = savedSortDir;
  }

  if (hideAuthorFilter && (sort === 'author' || sort === 'author_last_first')) {
    sort = 'title';
    sortDir = explicitDir ?? LIBRARY_SORT_DEFAULTS.title;
  }

  // Restore persisted library filters when landing on the library without explicit URL filter params
  useEffect(() => {
    if (!persistFilters) return;
    if (hasExplicitLibraryFilterParams(searchParams)) return;
    const saved = loadPersistedLibraryFilters(libraryId, isAdmin);
    if (!hasAnyPersistedLibraryFilters(saved)) return;
    const next = applyLibraryFiltersToSearchParams(searchParams, saved, isAdmin);
    setSearchParams(next, { replace: true });
  }, [isAdmin, libraryId, persistFilters, searchParams, setSearchParams]);

  const updateQueryParam = (key: string, value: string | null) => {
    updateQueryParams({ [key]: value });
  };

  const updateQueryParams = (updates: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    let hasFilterKey = false;
    for (const [key, value] of Object.entries(updates)) {
      if (!value || ((key === 'filter' || key === 'type') && value === 'all')) {
        next.delete(key);
      } else {
        next.set(key, value);
      }
      if (isLibraryFilterQueryKey(key)) {
        hasFilterKey = true;
      }
    }
    if (persistFilters && hasFilterKey) {
      savePersistedLibraryFilters(libraryId, extractLibraryFiltersFromSearchParams(next, isAdmin));
    }
    setSearchParams(next, { replace: true });
  };

  const applyExclusiveManageFilters = (updates: Record<string, string>) => {
    const next = new URLSearchParams(searchParams);
    next.delete('type');
    next.delete('filter');
    next.delete('author');
    next.delete('genre');
    next.delete('tag');
    next.delete('narrator');
    next.delete('matched');
    next.delete('organized');
    next.delete('file_meta');
    next.delete('issue');
    next.delete('q');
    for (const [key, value] of Object.entries(updates)) {
      next.set(key, value);
    }
    if (persistFilters) {
      savePersistedLibraryFilters(libraryId, extractLibraryFiltersFromSearchParams(next, isAdmin));
    }
    setSearchParams(next, { replace: true });
  };

  const handleClearSecondaryFilters = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('type');
    next.delete('author');
    next.delete('genre');
    next.delete('tag');
    next.delete('narrator');
    next.delete('matched');
    next.delete('organized');
    next.delete('file_meta');
    next.delete('issue');
    if (persistFilters) {
      savePersistedLibraryFilters(libraryId, extractLibraryFiltersFromSearchParams(next, isAdmin));
    }
    setSearchParams(next, { replace: true });
  };

  const handleSortChange = (nextSort: LibrarySort, nextDir: SortDirection) => {
    setSavedSort(nextSort);
    setSavedSortDir(nextDir);
    try {
      localStorage.setItem(sortFieldStorageKey, nextSort);
      localStorage.setItem(sortDirStorageKey, nextDir);
    } catch {
      // ignore storage errors
    }

    const next = new URLSearchParams(searchParams);
    if (nextSort === 'title' && nextDir === LIBRARY_SORT_DEFAULTS.title) {
      next.delete('sort');
      next.delete('dir');
    } else if (nextDir === LIBRARY_SORT_DEFAULTS[nextSort]) {
      next.set('sort', nextSort);
      next.delete('dir');
    } else {
      next.set('sort', nextSort);
      next.set('dir', nextDir);
    }
    setSearchParams(next, { replace: true });
  };

  const handleColumnSort = (field: LibrarySort) => {
    const effectiveField =
      field === 'author' && sort === 'author_last_first' ? 'author_last_first' : field;
    if (sort === effectiveField) {
      handleSortChange(effectiveField, sortDir === 'asc' ? 'desc' : 'asc');
    } else {
      handleSortChange(effectiveField, LIBRARY_SORT_DEFAULTS[effectiveField]);
    }
  };

  // Series-level hygiene issue lookup sets (Split Folders, Sequence Gaps)
  const seriesIssueSets = useMemo(() => {
    const splitFolders = new Set<string>();
    const sequenceGaps = new Set<string>();
    for (const s of seriesList) {
      const nameKey = `name:${s.name.trim().toLowerCase()}`;
      if (s.hasSplitFolders) {
        splitFolders.add(s.id);
        splitFolders.add(nameKey);
      }
      if (detectSeriesSequenceGaps(s.books.map((b) => b.sequence)).length > 0) {
        sequenceGaps.add(s.id);
        sequenceGaps.add(nameKey);
      }
    }
    return { splitFolders, sequenceGaps };
  }, [seriesList]);

  // Facet counts computed across all library books
  const {
    typeOptions,
    authorOptions,
    authorIdByName,
    genreOptions,
    tagOptions,
    narratorOptions,
    matchOptions,
    organizationOptions,
    matchedUnorganizedCount,
    fileMetadataOptions,
    uncheckedFileMetadataCount,
    issueOptions,
  } = useMemo(() => {
    const authorMap = new Map<string, { label: string; count: number }>();
    const authorIds = new Map<string, string>();
    const genreMap = new Map<string, { label: string; count: number }>();
    const tagMap = new Map<string, { label: string; count: number }>();
    const narratorMap = new Map<string, { label: string; count: number }>();
    const distinctSeriesKeys = new Set<string>();
    let standaloneCount = 0;
    let matchedCount = 0;
    let unmatchedCount = 0;
    let organizedCount = 0;
    let unorganizedCount = 0;
    let matchedUnorganizedCount = 0;
    let fileMetaOutOfSyncCount = 0;
    let fileMetaInSyncCount = 0;
    let fileMetaUncheckedCount = 0;
    let splitFoldersCount = 0;
    let sequenceGapsCount = 0;
    let missingSequenceCount = 0;
    let missingCover = 0;
    let noAsin = 0;
    let noSeries = 0;
    let noNarrator = 0;
    let noGenres = 0;
    let noChapters = 0;

    for (const b of books) {
      const seenA = new Set<string>();
      const bookAuthors =
        b.authors.length > 0
          ? b.authors.map((a) => {
              const key = a.name.trim().toLowerCase();
              if (key && !authorIds.has(key)) authorIds.set(key, a.id);
              return a.name;
            })
          : b.author
            ? [b.author]
            : [];
      for (const a of bookAuthors) {
        const key = a.trim().toLowerCase();
        if (!key || seenA.has(key)) continue;
        seenA.add(key);
        const existing = authorMap.get(key);
        if (existing) existing.count++;
        else authorMap.set(key, { label: a.trim(), count: 1 });
      }

      const seenG = new Set<string>();
      for (const g of b.genres) {
        const key = g.trim().toLowerCase();
        if (!key || seenG.has(key)) continue;
        seenG.add(key);
        const existing = genreMap.get(key);
        if (existing) existing.count++;
        else genreMap.set(key, { label: g.trim(), count: 1 });
      }

      const seenT = new Set<string>();
      for (const t of b.tags) {
        const key = t.trim().toLowerCase();
        if (!key || seenT.has(key)) continue;
        seenT.add(key);
        const existing = tagMap.get(key);
        if (existing) existing.count++;
        else tagMap.set(key, { label: t.trim(), count: 1 });
      }

      const seenN = new Set<string>();
      const bookNarrators =
        b.narrators.length > 0 ? b.narrators.map((n) => n.name) : b.narrator ? [b.narrator] : [];
      for (const n of bookNarrators) {
        const key = n.trim().toLowerCase();
        if (!key || seenN.has(key)) continue;
        seenN.add(key);
        const existing = narratorMap.get(key);
        if (existing) existing.count++;
        else narratorMap.set(key, { label: n.trim(), count: 1 });
      }

      const primarySeries = getBookPrimarySeries(b);
      if (primarySeries.name) {
        const seriesKey = primarySeries.id ?? `name:${primarySeries.name.toLowerCase()}`;
        distinctSeriesKeys.add(seriesKey);
        if (seriesIssueSets.splitFolders.has(seriesKey)) splitFoldersCount++;
        if (seriesIssueSets.sequenceGaps.has(seriesKey)) sequenceGapsCount++;
        if (!primarySeries.sequence?.trim()) missingSequenceCount++;
      } else {
        standaloneCount++;
      }

      if (b.isMatched) matchedCount++;
      else unmatchedCount++;
      if (b.isOrganized === true) organizedCount++;
      else if (b.isOrganized === false) {
        unorganizedCount++;
        if (b.isMatched) matchedUnorganizedCount++;
      }
      if (b.fileMetadataSynced === false) fileMetaOutOfSyncCount++;
      else if (b.fileMetadataSynced === true) fileMetaInSyncCount++;
      else fileMetaUncheckedCount++;
      if (!b.hasCover) missingCover++;
      if (!b.asin) noAsin++;
      if (b.seriesList.length === 0 && !b.series?.trim()) noSeries++;
      if (b.narrators.length === 0 && !b.narrator?.trim()) noNarrator++;
      if (b.genres.length === 0) noGenres++;
      if ((b.chapterCount ?? 0) === 0) noChapters++;
    }

    const toSortedList = (m: Map<string, { label: string; count: number }>): FilterOptionCount[] =>
      Array.from(m.values())
        .map((v) => ({ value: v.label, label: v.label, count: v.count }))
        .sort((a, b) => naturalCompare(a.label, b.label));

    return {
      typeOptions: [
        {
          value: 'series' as const,
          label: LIBRARY_TYPE_LABELS.series,
          count: distinctSeriesKeys.size,
        },
        {
          value: 'standalone' as const,
          label: LIBRARY_TYPE_LABELS.standalone,
          count: standaloneCount,
        },
      ],
      authorOptions: toSortedList(authorMap),
      authorIdByName: authorIds,
      genreOptions: toSortedList(genreMap),
      tagOptions: toSortedList(tagMap),
      narratorOptions: toSortedList(narratorMap),
      matchOptions: [
        {
          value: 'matched' as const,
          label: LIBRARY_MATCH_LABELS.matched,
          count: matchedCount,
        },
        {
          value: 'unmatched' as const,
          label: LIBRARY_MATCH_LABELS.unmatched,
          count: unmatchedCount,
        },
      ],
      organizationOptions: [
        {
          value: 'organized' as const,
          label: LIBRARY_ORGANIZATION_LABELS.organized,
          count: organizedCount,
        },
        {
          value: 'unorganized' as const,
          label: LIBRARY_ORGANIZATION_LABELS.unorganized,
          count: unorganizedCount,
        },
      ],
      matchedUnorganizedCount,
      fileMetadataOptions: [
        {
          value: 'out_of_sync' as const,
          label: LIBRARY_FILE_METADATA_LABELS.out_of_sync,
          count: fileMetaOutOfSyncCount,
        },
        {
          value: 'in_sync' as const,
          label: LIBRARY_FILE_METADATA_LABELS.in_sync,
          count: fileMetaInSyncCount,
        },
        {
          value: 'unchecked' as const,
          label: LIBRARY_FILE_METADATA_LABELS.unchecked,
          count: fileMetaUncheckedCount,
        },
      ],
      uncheckedFileMetadataCount: fileMetaUncheckedCount,
      issueOptions: [
        {
          value: 'missing_released' as const,
          label: LIBRARY_ISSUE_LABELS.missing_released,
          count: allMissingReleasedBooks.length,
        },
        {
          value: 'upcoming_releases' as const,
          label: LIBRARY_ISSUE_LABELS.upcoming_releases,
          count: allUpcomingBooks.length,
        },
        {
          value: 'split_folders' as const,
          label: LIBRARY_ISSUE_LABELS.split_folders,
          count: splitFoldersCount,
        },
        {
          value: 'sequence_gaps' as const,
          label: LIBRARY_ISSUE_LABELS.sequence_gaps,
          count: sequenceGapsCount,
        },
        {
          value: 'missing_sequence' as const,
          label: LIBRARY_ISSUE_LABELS.missing_sequence,
          count: missingSequenceCount,
        },
        {
          value: 'missing_cover' as const,
          label: LIBRARY_ISSUE_LABELS.missing_cover,
          count: missingCover,
        },
        { value: 'no_asin' as const, label: LIBRARY_ISSUE_LABELS.no_asin, count: noAsin },
        { value: 'no_series' as const, label: LIBRARY_ISSUE_LABELS.no_series, count: noSeries },
        {
          value: 'no_narrator' as const,
          label: LIBRARY_ISSUE_LABELS.no_narrator,
          count: noNarrator,
        },
        { value: 'no_genres' as const, label: LIBRARY_ISSUE_LABELS.no_genres, count: noGenres },
        {
          value: 'no_chapters' as const,
          label: LIBRARY_ISSUE_LABELS.no_chapters,
          count: noChapters,
        },
      ],
    };
  }, [
    books,
    allMissingReleasedBooks.length,
    allUpcomingBooks.length,
    seriesIssueSets,
    seriesMissingReleasedCounts,
  ]);

  const selectedAuthorId = selectedAuthor
    ? (authorIdByName.get(selectedAuthor.trim().toLowerCase()) ?? null)
    : null;

  const deferredSearch = useDeferredValue(search);
  const isShowingUpcomingBooks = selectedIssue === 'upcoming_releases';
  const isShowingMissingBooks = selectedIssue === 'missing_released' || isShowingUpcomingBooks;
  const activeMissingPool = isShowingUpcomingBooks ? allUpcomingBooks : allMissingReleasedBooks;

  const filteredMissingBooks = useMemo(() => {
    if (!isShowingMissingBooks) return [];
    const q = deferredSearch.trim().toLowerCase();
    const targetAuthor = selectedAuthor.trim().toLowerCase();

    const list = activeMissingPool.filter((entry) => {
      if (targetAuthor) {
        const author = (entry.missing.authorLabel ?? '').toLowerCase();
        if (!author.includes(targetAuthor)) return false;
      }
      if (!q) return true;
      const haystack =
        `${entry.missing.title} ${entry.missing.authorLabel ?? ''} ${entry.seriesName} ${entry.missing.asin ?? ''}`.toLowerCase();
      return haystack.includes(q);
    });

    const mult = sortDir === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      if (sort === 'title') {
        const cmp = naturalCompare(a.missing.title, b.missing.title);
        if (cmp !== 0) return cmp * mult;
      } else if (sort === 'author' || sort === 'author_last_first') {
        const rawA = a.missing.authorLabel?.trim() || null;
        const rawB = b.missing.authorLabel?.trim() || null;
        if (!rawA && !rawB) return naturalCompare(a.missing.title, b.missing.title);
        if (!rawA) return 1;
        if (!rawB) return -1;
        const keyA = sort === 'author_last_first' ? getAuthorLastFirstKey(rawA) : rawA;
        const keyB = sort === 'author_last_first' ? getAuthorLastFirstKey(rawB) : rawB;
        const cmp = naturalCompare(keyA, keyB);
        if (cmp !== 0) return cmp * mult;
      } else if (sort === 'published') {
        const yA = a.missing.publishedYear;
        const yB = b.missing.publishedYear;
        if (yA === null && yB === null) return naturalCompare(a.missing.title, b.missing.title);
        if (yA === null) return 1;
        if (yB === null) return -1;
        if (yA !== yB) return (yA - yB) * mult;
      } else if (sort === 'duration') {
        const dA = a.missing.durationSec ?? 0;
        const dB = b.missing.durationSec ?? 0;
        if (dA !== dB) return (dA - dB) * mult;
      } else if (sort === 'series_books') {
        if (a.seriesBookCount !== b.seriesBookCount) {
          return (a.seriesBookCount - b.seriesBookCount) * mult;
        }
      } else if (sort === 'missing_released') {
        if (a.seriesMissingCount !== b.seriesMissingCount) {
          return (a.seriesMissingCount - b.seriesMissingCount) * mult;
        }
      } else if (sort === 'upcoming_releases') {
        const dA = a.missing.publishedDate?.trim() || null;
        const dB = b.missing.publishedDate?.trim() || null;
        if (!dA && !dB) return naturalCompare(a.missing.title, b.missing.title);
        if (!dA) return 1;
        if (!dB) return -1;
        const cmp = dA.localeCompare(dB);
        if (cmp !== 0) return cmp * mult;
        return naturalCompare(a.missing.title, b.missing.title);
      }

      const seriesCmp = naturalCompare(a.seriesName, b.seriesName);
      if (seriesCmp !== 0) return seriesCmp;
      if (a.missing.sequenceSort !== b.missing.sequenceSort) {
        return a.missing.sequenceSort - b.missing.sequenceSort;
      }
      return naturalCompare(a.missing.title, b.missing.title);
    });

    return list;
  }, [isShowingMissingBooks, activeMissingPool, deferredSearch, selectedAuthor, sort, sortDir]);

  // Base-filtered books (everything except status pill, so status pill counts stay accurate for active facets/search)
  const baseFilteredBooks = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    const targetAuthor = selectedAuthor.trim().toLowerCase();
    const targetTag = selectedTag.trim().toLowerCase();
    const targetGenre = selectedGenre.trim().toLowerCase();
    const targetNarrator = selectedNarrator.trim().toLowerCase();

    return books.filter((b) => {
      if (selectedType !== 'all') {
        const hasSeries = Boolean(getBookPrimarySeries(b).name);
        if (selectedType === 'series' && !hasSeries) return false;
        if (selectedType === 'standalone' && hasSeries) return false;
      }
      if (targetAuthor) {
        const matchesRel = b.authors.some((a) => a.name.trim().toLowerCase() === targetAuthor);
        const matchesLegacy = (b.author ?? '').trim().toLowerCase() === targetAuthor;
        if (!matchesRel && !matchesLegacy) return false;
      }
      if (targetTag && !b.tags.some((t) => t.toLowerCase() === targetTag)) {
        return false;
      }
      if (targetGenre && !b.genres.some((g) => g.toLowerCase() === targetGenre)) {
        return false;
      }
      if (targetNarrator) {
        const matchesRel = b.narrators.some((n) => n.name.toLowerCase() === targetNarrator);
        const matchesLegacy = (b.narrator ?? '').trim().toLowerCase() === targetNarrator;
        if (!matchesRel && !matchesLegacy) return false;
      }
      if (selectedMatch && !matchesBookMatchFilter(b, selectedMatch)) {
        return false;
      }
      if (selectedOrganization && !matchesBookOrganizationFilter(b, selectedOrganization)) {
        return false;
      }
      if (selectedFileMetadata && !matchesBookFileMetadataFilter(b, selectedFileMetadata)) {
        return false;
      }
      if (
        selectedIssue &&
        !matchesBookIssue(b, selectedIssue, seriesMissingReleasedCounts, seriesIssueSets)
      ) {
        return false;
      }

      if (!q) return true;
      const seriesNames = b.seriesList.map((s) => s.name).join(' ');
      const haystack =
        `${b.title} ${b.subtitle ?? ''} ${b.author ?? ''} ${b.narrator ?? ''} ${b.publisher ?? ''} ${b.series ?? ''} ${seriesNames} ${b.genres.join(' ')} ${b.tags.join(' ')} ${b.asin ?? ''} ${b.isbn ?? ''}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [
    books,
    deferredSearch,
    selectedAuthor,
    selectedFileMetadata,
    selectedGenre,
    selectedIssue,
    selectedMatch,
    selectedNarrator,
    selectedOrganization,
    selectedTag,
    selectedType,
    seriesIssueSets,
    seriesMissingReleasedCounts,
  ]);

  const { statusCounts, statusFilteredBooks } = useMemo(() => {
    let inProgress = 0;
    let unread = 0;
    let finished = 0;
    const filtered: BookSummary[] = [];

    for (const b of baseFilteredBooks) {
      const isFin = isBookFinished(b);
      const isInProg = !isFin && isBookInProgress(b);
      if (isFin) {
        finished++;
        if (statusFilter === 'all' || statusFilter === 'finished') filtered.push(b);
      } else if (isInProg) {
        inProgress++;
        if (statusFilter === 'all' || statusFilter === 'in_progress') filtered.push(b);
      } else {
        unread++;
        if (statusFilter === 'all' || statusFilter === 'unread') filtered.push(b);
      }
    }
    return {
      statusCounts: {
        all: baseFilteredBooks.length,
        inProgress,
        unread,
        finished,
      },
      statusFilteredBooks: statusFilter === 'all' ? baseFilteredBooks : filtered,
    };
  }, [baseFilteredBooks, statusFilter]);

  const seriesBookCounts = useMemo(
    () => buildSeriesBookCountMap(statusFilteredBooks),
    [statusFilteredBooks]
  );

  const filteredBooks = useMemo(() => {
    const list = [...statusFilteredBooks];
    list.sort((a, b) =>
      compareBooks(
        a,
        b,
        sort,
        sortDir,
        seriesBookCounts,
        seriesMissingReleasedCounts,
        seriesUpcomingReleaseDates
      )
    );
    return list;
  }, [
    seriesBookCounts,
    seriesMissingReleasedCounts,
    seriesUpcomingReleaseDates,
    sort,
    sortDir,
    statusFilteredBooks,
  ]);

  const filteredBooksRef = useRef(filteredBooks);
  filteredBooksRef.current = filteredBooks;

  const handleBookCardToggleSelect = useCallback(
    (e: MouseEvent, book: BookSummary) => {
      onToggleSelect(book, filteredBooksRef.current, e.shiftKey);
    },
    [onToggleSelect]
  );

  // Keep SelectionActionBar in App.tsx synced with current visible books
  useEffect(() => {
    onVisibleBooksChange(filteredBooks);
  }, [filteredBooks, onVisibleBooksChange]);

  useEffect(() => {
    return () => onVisibleBooksChange([]);
  }, [onVisibleBooksChange]);

  const { totalVisibleDurationSec, totalVisibleSizeBytes } = useMemo(() => {
    let durationSec = 0;
    let sizeBytes = 0;
    for (const b of filteredBooks) {
      durationSec += b.durationSec || 0;
      sizeBytes += b.sizeBytes || 0;
    }
    return { totalVisibleDurationSec: durationSec, totalVisibleSizeBytes: sizeBytes };
  }, [filteredBooks]);

  const seriesIdByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of seriesList) {
      map.set(s.name.trim().toLowerCase(), s.id);
    }
    return map;
  }, [seriesList]);

  const hasCollapsibleSeries = useMemo(() => {
    const counts = new Map<string, number>();
    for (const b of books) {
      const primary = getBookPrimarySeries(b);
      if (!primary.name) continue;
      const key = primary.id ?? primary.name.toLowerCase();
      const next = (counts.get(key) ?? 0) + 1;
      if (next >= 2) return true;
      counts.set(key, next);
    }
    if (authorMissingBooks.length > 0) {
      for (const entry of authorMissingBooks) {
        if (!entry.seriesName) continue;
        const key =
          seriesIdByName.get(entry.seriesName.toLowerCase()) ?? entry.seriesName.toLowerCase();
        const next = (counts.get(key) ?? 0) + 1;
        if (next >= 2) return true;
        counts.set(key, next);
      }
    }
    return false;
  }, [books, authorMissingBooks, seriesIdByName]);

  const [expandedMissingSeriesKeys, setExpandedMissingSeriesKeys] = useState<Set<string>>(
    () => new Set()
  );

  const toggleMissingSeriesExpanded = useCallback((key: string) => {
    setExpandedMissingSeriesKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const authorUnmonitoredCount = useMemo(
    () => authorMissingBooks.filter((entry) => entry.missing.isUnmonitored).length,
    [authorMissingBooks]
  );

  const filteredAuthorMissingBooks = useMemo(() => {
    if (authorMissingBooks.length === 0) return [];
    const visible = showUnmonitoredMissing
      ? authorMissingBooks
      : authorMissingBooks.filter((entry) => !entry.missing.isUnmonitored);
    const q = search.trim().toLowerCase();
    if (!q) return visible;
    return visible.filter(
      (entry) =>
        entry.missing.title.toLowerCase().includes(q) ||
        (entry.seriesName?.toLowerCase().includes(q) ?? false) ||
        (entry.missing.authorLabel?.toLowerCase().includes(q) ?? false)
    );
  }, [authorMissingBooks, search, showUnmonitoredMissing]);

  const authorMissingCollapsed = useMemo(() => {
    if (filteredAuthorMissingBooks.length === 0) {
      return {
        groups: [] as Array<{
          key: string;
          seriesName: string;
          seriesId: string | null;
          items: AuthorMissingBookEntry[];
        }>,
        standalones: [] as AuthorMissingBookEntry[],
      };
    }
    if (!groupSeries) {
      return { groups: [], standalones: filteredAuthorMissingBooks };
    }
    const bySeries = new Map<
      string,
      {
        key: string;
        seriesName: string;
        seriesId: string | null;
        items: AuthorMissingBookEntry[];
      }
    >();
    const standalones: AuthorMissingBookEntry[] = [];
    for (const entry of filteredAuthorMissingBooks) {
      if (!entry.seriesName) {
        standalones.push(entry);
        continue;
      }
      const lower = entry.seriesName.toLowerCase();
      const seriesId = seriesIdByName.get(lower) ?? null;
      const key = seriesId ? `id:${seriesId}` : `name:${lower}`;
      const existing = bySeries.get(key);
      if (existing) {
        existing.items.push(entry);
      } else {
        bySeries.set(key, {
          key,
          seriesName: entry.seriesName,
          seriesId,
          items: [entry],
        });
      }
    }
    const groups = Array.from(bySeries.values()).sort((a, b) =>
      a.seriesName.localeCompare(b.seriesName)
    );
    return { groups, standalones };
  }, [filteredAuthorMissingBooks, groupSeries, seriesIdByName]);

  // Build display list (series collapsed alongside standalone books, or flat individual books)
  const displayEntries: LibraryDisplayEntry[] = useMemo(() => {
    if (!groupSeries) {
      return filteredBooks.map((book) => ({ kind: 'book', key: book.id, book }));
    }

    const groups = new Map<string, { id: string | null; name: string; books: BookSummary[] }>();
    const standalone: SingleBookEntry[] = [];

    for (const book of filteredBooks) {
      const primary = getBookPrimarySeries(book);
      if (!primary.name) {
        standalone.push({ kind: 'book', key: book.id, book });
        continue;
      }
      const key = primary.id ?? `name:${primary.name.toLowerCase()}`;
      const existing = groups.get(key);
      if (existing) {
        existing.books.push(book);
      } else {
        groups.set(key, {
          id: primary.id ?? seriesIdByName.get(primary.name.toLowerCase()) ?? null,
          name: primary.name,
          books: [book],
        });
      }
    }

    const combined: LibraryDisplayEntry[] = [...standalone];

    for (const [key, g] of groups.entries()) {
      // In default "All" view, 1-book series render directly as a book card to avoid an extra click.
      // When explicitly filtered to "Series" or sorting by "Missing Released Books",
      // keep 1-book series as series cards so they link straight to SeriesDetailView.
      if (g.books.length < 2 && shouldFlattenSingleBookSeries(selectedType, sort)) {
        const only = g.books[0]!;
        combined.push({ kind: 'book', key: only.id, book: only });
        continue;
      }

      const ordered = [...g.books].sort((a, b) => {
        const seqA = getBookPrimarySeries(a).sequence;
        const seqB = getBookPrimarySeries(b).sequence;
        return compareSeriesSequence(seqA, seqB, a.title, b.title);
      });

      let completedCount = 0;
      let totalDurationSec = 0;
      let totalSizeBytes = 0;
      let minCreatedAt = ordered[0]!.createdAt;
      let maxCreatedAt = ordered[0]!.createdAt;
      let minPublishedKey: string | null = null;
      let maxPublishedKey: string | null = null;
      let maxLastPlayedKey: string | null = null;
      const authorsSet = new Set<string>();

      for (const b of ordered) {
        if (b.progress?.isFinished) completedCount++;
        totalDurationSec += b.durationSec || 0;
        totalSizeBytes += b.sizeBytes || 0;
        if (b.createdAt < minCreatedAt) minCreatedAt = b.createdAt;
        if (b.createdAt > maxCreatedAt) maxCreatedAt = b.createdAt;
        const pub = getBookPublishedSortKey(b);
        if (pub) {
          if (!minPublishedKey || pub < minPublishedKey) minPublishedKey = pub;
          if (!maxPublishedKey || pub > maxPublishedKey) maxPublishedKey = pub;
        }
        const played = getBookLastPlayedKey(b);
        if (played && (!maxLastPlayedKey || played > maxLastPlayedKey)) {
          maxLastPlayedKey = played;
        }
        if (b.author?.trim()) authorsSet.add(b.author.trim());
      }

      const authorList = Array.from(authorsSet);
      const authorLabel =
        authorList.length === 1
          ? authorList[0]!
          : authorList.length > 1
            ? `${authorList[0]} +${authorList.length - 1}`
            : null;

      combined.push({
        kind: 'series',
        key: `series:${key}`,
        seriesId: g.id,
        name: g.name,
        author: authorLabel,
        books: ordered,
        completedCount,
        totalDurationSec,
        totalSizeBytes,
        minCreatedAt,
        maxCreatedAt,
        minPublishedKey,
        maxPublishedKey,
        maxLastPlayedKey,
      });
    }

    combined.sort((a, b) =>
      compareDisplayEntries(
        a,
        b,
        sort,
        sortDir,
        seriesBookCounts,
        seriesMissingReleasedCounts,
        seriesUpcomingReleaseDates
      )
    );
    return combined;
  }, [
    filteredBooks,
    groupSeries,
    selectedType,
    seriesBookCounts,
    seriesIdByName,
    seriesMissingReleasedCounts,
    seriesUpcomingReleaseDates,
    sort,
    sortDir,
  ]);

  // Auto-expand collapsed series in List view when searching or triaging book-level filters
  const autoExpandListSeries = Boolean(
    deferredSearch.trim() ||
      selectedMatch ||
      selectedOrganization ||
      selectedFileMetadata ||
      (selectedIssue &&
        selectedIssue !== 'missing_released' &&
        selectedIssue !== 'upcoming_releases' &&
        selectedIssue !== 'split_folders' &&
        selectedIssue !== 'sequence_gaps')
  );

  useEffect(() => {
    setCollapsedSeriesOverrides(new Set());
  }, [autoExpandListSeries]);

  type LibraryListRow =
    | { kind: 'book'; key: string; book: BookSummary; indented: boolean }
    | { kind: 'series'; key: string; group: CollapsedSeriesGroup; isExpanded: boolean };

  const listRows: LibraryListRow[] = useMemo(() => {
    if (viewMode !== 'list') return [];
    const rows: LibraryListRow[] = [];
    for (const entry of displayEntries) {
      if (entry.kind === 'book') {
        rows.push({ kind: 'book', key: entry.key, book: entry.book, indented: false });
      } else {
        const isExpanded = autoExpandListSeries
          ? !collapsedSeriesOverrides.has(entry.key)
          : expandedSeriesKeys.has(entry.key);
        rows.push({ kind: 'series', key: entry.key, group: entry, isExpanded });
        if (isExpanded) {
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
    return rows;
  }, [
    autoExpandListSeries,
    collapsedSeriesOverrides,
    displayEntries,
    expandedSeriesKeys,
    viewMode,
  ]);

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
    sort === 'published' ||
    sort === 'recent' ||
    sort === 'last_played' ||
    sort === 'series_books' ||
    sort === 'missing_released';
  const gridRowHeight = Math.round(
    colWidth + (compactCards ? 62 : 72) + (hasSortMetaLine ? 18 : 0) + 16
  );
  const gridRowCount = Math.ceil(displayEntries.length / columnCount);

  const gridVirtual = useWindowVirtualizer({
    count: viewMode === 'grid' && displayEntries.length > 0 ? gridRowCount : 0,
    rowHeight: gridRowHeight,
    containerRef: gridContainerRef,
    overscan: 4,
  });

  const LIST_ROW_HEIGHT = 65;
  const listVirtual = useWindowVirtualizer({
    count: viewMode === 'list' && listRows.length > 0 ? listRows.length : 0,
    rowHeight: LIST_ROW_HEIGHT,
    containerRef: listContainerRef,
    overscan: 8,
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

  const firstListRowIndexByLetter = useMemo(() => {
    const indexMap = new Map<string, number>();
    if (viewMode !== 'list' || !isAlphabeticalSort || displayEntries.length < 8) {
      return indexMap;
    }
    const entryKeyToLetter = new Map<string, string>();
    for (const [letter, entryIdx] of firstEntryIndexByLetter.entries()) {
      const entry = displayEntries[entryIdx];
      if (entry) entryKeyToLetter.set(entry.key, letter);
    }
    for (let i = 0; i < listRows.length; i++) {
      const row = listRows[i]!;
      if (row.kind === 'book' && row.indented) continue;
      const letter = entryKeyToLetter.get(row.key);
      if (letter && !indexMap.has(letter)) {
        indexMap.set(letter, i);
      }
    }
    return indexMap;
  }, [displayEntries, firstEntryIndexByLetter, isAlphabeticalSort, listRows, viewMode]);

  const showAlphaRail =
    isAlphabeticalSort && displayEntries.length >= 8 && availableAlphaLetters.size >= 2;
  const orderedAlphaKeys = useMemo(
    () => (sortDir === 'desc' ? [...ALPHABET_KEYS].reverse() : [...ALPHABET_KEYS]),
    [sortDir]
  );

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

  const sortOptions = useMemo(
    () =>
      hideAuthorFilter
        ? LIBRARY_SORT_OPTIONS.filter(
            (o) => o.value !== 'author' && o.value !== 'author_last_first'
          )
        : LIBRARY_SORT_OPTIONS,
    [hideAuthorFilter]
  );

  const selectionMode = selectionModeProp ?? selectedIds.size > 0;
  const hasSecondaryFilters = Boolean(
    selectedType !== 'all' ||
      selectedAuthor ||
      selectedGenre ||
      selectedTag ||
      selectedNarrator ||
      selectedMatch ||
      selectedOrganization ||
      selectedFileMetadata ||
      selectedIssue
  );
  const isFiltered = statusFilter !== 'all' || hasSecondaryFilters || search.trim().length > 0;

  const statusPills: Array<{ key: LibraryStatusFilter; label: string; count: number }> = [
    { key: 'all', label: 'All', count: statusCounts.all },
    ...(statusCounts.inProgress > 0 || statusFilter === 'in_progress'
      ? [{ key: 'in_progress' as const, label: 'In Progress', count: statusCounts.inProgress }]
      : []),
    { key: 'unread', label: 'Unread', count: statusCounts.unread },
    ...(statusCounts.finished > 0 || statusFilter === 'finished'
      ? [{ key: 'finished' as const, label: 'Finished', count: statusCounts.finished }]
      : []),
  ];

  const renderSortIcon = (field: LibrarySort) => {
    const matches = sort === field || (field === 'author' && sort === 'author_last_first');
    if (!matches) return null;
    return sortDir === 'asc' ? (
      <ArrowUp className="h-3 w-3 shrink-0 text-amber-400" />
    ) : (
      <ArrowDown className="h-3 w-3 shrink-0 text-amber-400" />
    );
  };

  const renderListBookRow = (
    book: BookSummary,
    opts?: { anchorId?: string; indented?: boolean; priority?: boolean }
  ) => {
    const isActiveBook = activeBookId === book.id;
    const isSelected = selectedIds.has(book.id);
    const isFinished = isBookFinished(book);
    const isInProgress = isBookInProgress(book);
    const pct = getBookProgressPct(book);
    const primarySeries = getBookPrimarySeries(book);
    const seq = getBookSeriesSequence(book);
    const primaryAuthorId = book.authors[0]?.id ?? null;

    return (
      <tr
        key={book.id}
        id={opts?.anchorId}
        className={`group scroll-mt-24 border-b border-stone-800/70 transition last:border-b-0 ${
          isSelected
            ? 'bg-amber-500/10'
            : opts?.indented
              ? 'bg-stone-950/40 hover:bg-stone-900/70'
              : 'hover:bg-stone-900/60'
        }`}
      >
        {/* Checkbox */}
        <td className="w-10 py-2.5 pl-3 pr-1">
          <button
            type="button"
            onClick={(e) => onToggleSelect(book, filteredBooks, e.shiftKey)}
            aria-label={isSelected ? `Deselect ${book.title}` : `Select ${book.title}`}
            aria-pressed={isSelected}
            className={`flex h-5 w-5 items-center justify-center rounded-md border transition ${
              isSelected
                ? 'border-amber-400 bg-amber-400 text-stone-950'
                : 'border-stone-700 bg-stone-900 text-transparent hover:border-amber-400'
            }`}
          >
            <Check className="h-3 w-3 stroke-[3]" />
          </button>
        </td>

        {/* Cover + Title */}
        <td className={`py-2.5 pr-3 ${opts?.indented ? 'pl-6' : 'pl-2'}`}>
          <div className="flex min-w-0 items-center gap-3">
            <div className="relative h-11 w-11 shrink-0 overflow-hidden bg-stone-950 shadow ring-1 ring-stone-800">
              <BookCover
                title={book.title}
                author={book.author}
                coverUrl={book.coverUrl}
                coverVersion={coverVersions[book.id] ?? 0}
                priority={opts?.priority}
              />
              {!selectionMode && (
                <button
                  type="button"
                  onClick={() => onQuickPlay(book)}
                  aria-label={
                    isActiveBook && isPlaying ? `Pause ${book.title}` : `Play ${book.title}`
                  }
                  className={`absolute inset-0 flex items-center justify-center bg-black/55 text-amber-400 transition ${
                    isActiveBook ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                  }`}
                >
                  {isActiveBook && isPlaying ? (
                    <Pause className="h-4 w-4 fill-current" />
                  ) : (
                    <Play className="ml-0.5 h-4 w-4 fill-current" />
                  )}
                </button>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <Link
                to={`/books/${book.id}`}
                state={{ bookSummary: book }}
                onPointerDown={() => {
                  if (!selectionMode) prefetchBookDetail(book.id);
                }}
                onFocus={() => {
                  if (!selectionMode) prefetchBookDetail(book.id);
                }}
                onClick={(e) => {
                  if (selectionMode || e.shiftKey) {
                    e.preventDefault();
                    onToggleSelect(book, filteredBooks, e.shiftKey);
                  }
                }}
                className="block truncate text-sm font-medium text-stone-100 hover:text-amber-300"
              >
                {book.title}
              </Link>
              <div className="mt-0.5 flex min-w-0 items-center gap-x-2 text-xs text-stone-400">
                {book.author && <span className="truncate sm:hidden">{book.author}</span>}
                {book.subtitle && (
                  <span className="hidden truncate text-[11px] text-stone-500 sm:inline">
                    {book.subtitle}
                  </span>
                )}
              </div>
            </div>
          </div>
        </td>

        {/* Author */}
        <td className="hidden max-w-[180px] px-3 py-2.5 text-xs text-stone-300 sm:table-cell">
          {book.author ? (
            primaryAuthorId ? (
              <Link
                to={paths.authorDetail(primaryAuthorId)}
                className="line-clamp-1 hover:text-amber-300"
              >
                {book.author}
              </Link>
            ) : (
              <span className="line-clamp-1">{book.author}</span>
            )
          ) : (
            <span className="text-stone-600">—</span>
          )}
        </td>

        {/* Series */}
        <td className="hidden max-w-[190px] px-3 py-2.5 text-xs text-stone-400 lg:table-cell">
          {primarySeries.name ? (
            <div className="flex items-center gap-1.5">
              {primarySeries.id ? (
                <Link
                  to={paths.seriesDetail(primarySeries.id)}
                  className="line-clamp-1 hover:text-amber-300"
                >
                  {primarySeries.name}
                </Link>
              ) : (
                <span className="line-clamp-1">{primarySeries.name}</span>
              )}
              {seq && (
                <span className="shrink-0 rounded-full bg-stone-800 px-1.5 py-0.5 text-[10px] font-medium text-stone-300">
                  #{seq}
                </span>
              )}
            </div>
          ) : (
            <span className="text-stone-600">—</span>
          )}
        </td>

        {/* Published Year */}
        <td className="hidden whitespace-nowrap px-3 py-2.5 text-xs tabular-nums text-stone-400 xl:table-cell">
          {book.publishedYear ?? <span className="text-stone-600">—</span>}
        </td>

        {/* Size */}
        <td
          className={`whitespace-nowrap py-2.5 pl-2 pr-3 text-right text-xs tabular-nums text-stone-400 ${
            sort === 'size' ? 'table-cell' : 'hidden xl:table-cell'
          }`}
        >
          {book.sizeBytes > 0 ? (
            formatBytes(book.sizeBytes)
          ) : (
            <span className="text-stone-600">—</span>
          )}
        </td>

        {/* Length */}
        <td className="whitespace-nowrap py-2.5 pl-2 pr-3 text-right text-xs tabular-nums text-stone-300">
          {book.durationSec > 0 ? formatDuration(book.durationSec) : '—'}
        </td>

        {/* Progress */}
        <td className="hidden w-32 py-2.5 pl-3 pr-4 md:table-cell">
          {isFinished ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
              <CheckCircle2 className="h-3 w-3" />
              Finished
            </span>
          ) : isInProgress ? (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-amber-300">
                <span>In progress</span>
                {pct > 0 && <span className="tabular-nums">{pct}%</span>}
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-stone-800">
                <div
                  className="h-full rounded-full bg-amber-400"
                  style={{ width: `${Math.max(2, pct)}%` }}
                />
              </div>
            </div>
          ) : (
            <span className="text-[11px] text-stone-500">Unread</span>
          )}
        </td>
      </tr>
    );
  };

  return (
    <section className="space-y-4">
      <StickyToolbar
        left={
          <>
            {headerLeading}
            <h1 className="text-lg font-bold text-stone-100">{heading}</h1>
            {headerTitleSuffix}
            <span className="text-xs font-medium text-stone-400">
              {isShowingMissingBooks ? (
                filteredMissingBooks.length !== activeMissingPool.length ? (
                  `${filteredMissingBooks.length} of ${activeMissingPool.length} ${isShowingUpcomingBooks ? 'Upcoming Releases' : 'Missing Books'}`
                ) : (
                  `${activeMissingPool.length} ${isShowingUpcomingBooks ? (activeMissingPool.length === 1 ? 'Upcoming Release' : 'Upcoming Releases') : activeMissingPool.length === 1 ? 'Missing Book' : 'Missing Books'}`
                )
              ) : (
                <>
                  {formatLibraryHeaderCount({
                    groupSeries,
                    displayEntries,
                    filteredBookCount: filteredBooks.length,
                    totalBookCount: books.length,
                    isFiltered,
                  })}
                  {totalVisibleDurationSec > 0 && ` · ${formatDuration(totalVisibleDurationSec)}`}
                  {sort === 'size' &&
                    totalVisibleSizeBytes > 0 &&
                    ` · ${formatBytes(totalVisibleSizeBytes)}`}
                </>
              )}
            </span>
          </>
        }
        controls={
          <>
            <ViewModeToggle value={viewMode} onChange={setViewMode} />

            {viewMode === 'grid' && (
              <CardSizeStepper
                value={cardSizePx}
                canShrink={canShrink}
                canGrow={canGrow}
                onShrink={() => setCardSizePx((prev) => stepCardSize(prev, -1))}
                onGrow={() => setCardSizePx((prev) => stepCardSize(prev, 1))}
                itemLabel="book"
              />
            )}

            {!isShowingMissingBooks && (hasCollapsibleSeries || selectedType === 'series') && (
              <button
                type="button"
                onClick={() => setGroupSeries((prev) => !prev)}
                aria-pressed={groupSeries}
                aria-label={groupSeries ? 'Ungroup series into individual books' : 'Group series'}
                title={
                  groupSeries
                    ? 'Series are grouped (click to show individual books)'
                    : 'Showing individual books (click to group series)'
                }
                className={`inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-2 py-2 text-xs font-medium transition sm:px-3 sm:py-1.5 ${
                  groupSeries
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/20'
                    : 'border-stone-800 bg-stone-900 text-stone-300 hover:border-stone-700 hover:bg-stone-800/80 hover:text-stone-100'
                }`}
              >
                <Layers
                  className={`h-3.5 w-3.5 shrink-0 ${groupSeries ? 'text-amber-400' : 'text-stone-400'}`}
                />
                <span className="hidden sm:inline">Group Series</span>
              </button>
            )}

            {/* Manage dropdown: switches to batch selection actions when items are selected */}
            {selectionBatchActions && selectionBatchActions.selectedCount > 0 ? (
              <SelectionManageMenu actions={selectionBatchActions} size="sm" />
            ) : customManageMenu !== undefined ? (
              customManageMenu
            ) : authorMissingActions || (isAdmin && seriesList.length > 0) ? (
              <ToolbarMenu
                open={manageMenuOpen}
                onOpenChange={setManageMenuOpen}
                label={
                  startingAudibleCheck || authorMissingActions?.checking
                    ? 'Checking…'
                    : authorMissingActions?.downloadSummary?.isDownloading
                      ? `Downloading ${authorMissingActions.downloadSummary.activePercent}%`
                      : 'Manage'
                }
                ariaLabel={
                  startingAudibleCheck || authorMissingActions?.checking
                    ? 'Checking Audible'
                    : authorMissingActions?.downloadSummary?.isDownloading
                      ? 'Downloading'
                      : 'Manage'
                }
                title="Manage"
                busy={Boolean(
                  startingAudibleCheck ||
                    authorMissingActions?.checking ||
                    authorMissingActions?.downloadSummary?.isDownloading
                )}
              >
                {authorMissingActions && (
                  <>
                    {authorMissingActions.downloadSummary &&
                      authorMissingActions.onOpenDownloadModal &&
                      authorMissingActions.onCancelDownloads &&
                      hasOfflineDownloadAction(
                        authorMissingActions.downloadSummary,
                        books.length,
                        Boolean(authorMissingActions.canDownload)
                      ) && (
                        <>
                          <ToolbarMenuSection label="Downloads" first />
                          <OfflineDownloadMenuItem
                            summary={authorMissingActions.downloadSummary}
                            isOnline={downloads.isOnline}
                            canDownload={Boolean(authorMissingActions.canDownload)}
                            entityLabel="Author"
                            onOpenModal={authorMissingActions.onOpenDownloadModal}
                            onCancelDownloads={authorMissingActions.onCancelDownloads}
                            onCloseMenu={() => setManageMenuOpen(false)}
                          />
                          <DownloadZipMenuItem
                            availableBookIds={authorMissingActions.downloadSummary.availableBooks.map(
                              (b) => b.id
                            )}
                            isOnline={downloads.isOnline}
                            canDownload={Boolean(authorMissingActions.canDownload)}
                            onCloseMenu={() => setManageMenuOpen(false)}
                          />
                        </>
                      )}
                    <ToolbarMenuSection
                      label="Metadata & Matching"
                      first={
                        !(
                          authorMissingActions.downloadSummary &&
                          authorMissingActions.onOpenDownloadModal &&
                          authorMissingActions.onCancelDownloads &&
                          hasOfflineDownloadAction(
                            authorMissingActions.downloadSummary,
                            books.length,
                            Boolean(authorMissingActions.canDownload)
                          )
                        )
                      }
                    />
                    <button
                      type="button"
                      role="menuitem"
                      disabled={authorMissingActions.checking || !downloads.isOnline}
                      onClick={() => {
                        setManageMenuOpen(false);
                        authorMissingActions.onCheckAudible();
                      }}
                      className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <span
                        aria-hidden="true"
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
                      >
                        {authorMissingActions.checking ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : authorMissingActions.checkedAt ? (
                          <RefreshCw className="h-3.5 w-3.5" />
                        ) : (
                          <BookDashed className="h-3.5 w-3.5" />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200">
                          {authorMissingActions.checking
                            ? 'Checking Audible…'
                            : authorMissingActions.checkedAt
                              ? 'Refresh Missing Books'
                              : 'Check Audible for Missing'}
                        </span>
                        <span className="block truncate text-[11px] text-stone-400">
                          {!downloads.isOnline
                            ? 'Reconnect to check Audible'
                            : authorMissingActions.checkedAt
                              ? `Last checked ${new Date(authorMissingActions.checkedAt).toLocaleDateString()}`
                              : 'Find missing series & standalone books'}
                        </span>
                      </span>
                    </button>

                    {(authorMissingActions.missingCount > 0 ||
                      (authorMissingActions.upcomingCount ?? 0) > 0) && (
                      <button
                        type="button"
                        role="menuitemcheckbox"
                        aria-checked={authorMissingActions.showMissing}
                        onClick={() => {
                          setManageMenuOpen(false);
                          authorMissingActions.onToggleShowMissing();
                        }}
                        className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none"
                      >
                        <span
                          aria-hidden="true"
                          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ring-1 ${
                            authorMissingActions.showMissing
                              ? 'bg-amber-500/20 text-amber-300 ring-amber-500/40'
                              : 'bg-stone-800/80 text-stone-400 ring-stone-700/80'
                          }`}
                        >
                          <BookDashed className="h-3.5 w-3.5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200">
                            {(() => {
                              const total =
                                authorMissingActions.missingCount +
                                (authorMissingActions.upcomingCount ?? 0);
                              const label =
                                authorMissingActions.missingCount > 0 ? 'Missing' : 'Upcoming';
                              return authorMissingActions.showMissing
                                ? `Hide ${label} (${total})`
                                : `Show ${label} (${total})`;
                            })()}
                          </span>
                          <span className="block truncate text-[11px] text-stone-400">
                            {authorMissingActions.showMissing
                              ? 'Currently showing missing & upcoming books below'
                              : 'Display cached missing & upcoming books on this page'}
                          </span>
                        </span>
                      </button>
                    )}

                    {(authorMissingActions.onToggleEdit || authorMissingActions.onToggleMatch) && (
                      <>
                        <div className="my-1 border-t border-stone-800/80" />
                        {authorMissingActions.onToggleEdit && (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setManageMenuOpen(false);
                              authorMissingActions.onToggleEdit?.();
                            }}
                            className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none"
                          >
                            <span
                              aria-hidden="true"
                              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ring-1 ${
                                authorMissingActions.editing
                                  ? 'bg-amber-500/20 text-amber-300 ring-amber-500/40'
                                  : 'bg-stone-800/80 text-stone-300 ring-stone-700/80'
                              }`}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200">
                                {authorMissingActions.editing
                                  ? 'Close Author Editor'
                                  : 'Edit Author'}
                              </span>
                              <span className="block truncate text-[11px] text-stone-400">
                                Edit name, bio, or portrait photo
                              </span>
                            </span>
                          </button>
                        )}
                        {authorMissingActions.onToggleMatch && (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setManageMenuOpen(false);
                              authorMissingActions.onToggleMatch?.();
                            }}
                            className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none"
                          >
                            <span
                              aria-hidden="true"
                              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ring-1 ${
                                authorMissingActions.matching
                                  ? 'bg-amber-500/20 text-amber-300 ring-amber-500/40'
                                  : 'bg-stone-800/80 text-stone-300 ring-stone-700/80'
                              }`}
                            >
                              <Sparkles className="h-3.5 w-3.5" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200">
                                {authorMissingActions.matching
                                  ? 'Close Audnexus Match'
                                  : 'Match Author'}
                              </span>
                              <span className="block truncate text-[11px] text-stone-400">
                                Fetch photo &amp; bio from Audnexus
                              </span>
                            </span>
                          </button>
                        )}
                      </>
                    )}
                  </>
                )}
                {!authorMissingActions && isAdmin && seriesList.length > 0 && (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={startingAudibleCheck || !downloads.isOnline}
                      title={
                        !downloads.isOnline
                          ? 'Reconnect to check series on Audible'
                          : 'Check all series on Audible for missing released books'
                      }
                      onClick={() => {
                        setManageMenuOpen(false);
                        void handleStartCheckSeriesAudible();
                      }}
                      className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
                    >
                      <span
                        aria-hidden="true"
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
                      >
                        {startingAudibleCheck ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Search className="h-3.5 w-3.5" />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200 group-disabled:text-stone-300">
                          {startingAudibleCheck ? 'Checking Audible…' : 'Check Audible'}
                        </span>
                        <span className="block truncate text-[11px] text-stone-400">
                          {!downloads.isOnline
                            ? 'Reconnect to check Audible'
                            : 'Find missing & newer books across all series'}
                        </span>
                      </span>
                    </button>

                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={isShowingUpcomingBooks}
                      onClick={() => {
                        setManageMenuOpen(false);
                        if (isShowingUpcomingBooks) {
                          updateQueryParam('issue', null);
                        } else {
                          applyExclusiveManageFilters({
                            issue: 'upcoming_releases',
                            sort: 'upcoming_releases',
                            dir: 'asc',
                          });
                        }
                      }}
                      className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none"
                    >
                      <span
                        aria-hidden="true"
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ring-1 ${
                          isShowingUpcomingBooks
                            ? 'bg-sky-500/20 text-sky-300 ring-sky-500/40'
                            : 'bg-sky-500/15 text-sky-400 ring-sky-500/25'
                        }`}
                      >
                        <CalendarClock className="h-3.5 w-3.5" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-sky-200">
                          Upcoming Releases
                          {allUpcomingBooks.length > 0 ? ` (${allUpcomingBooks.length})` : ''}
                        </span>
                        <span className="block truncate text-[11px] text-stone-400">
                          {isShowingUpcomingBooks
                            ? 'Showing future-dated releases (click to clear)'
                            : 'View future-dated releases across your series'}
                        </span>
                      </span>
                    </button>
                  </>
                )}
              </ToolbarMenu>
            ) : null}

            {/* Unified custom Filter popover */}
            <LibraryFilterPopover
              quickFilters={
                isAdmin
                  ? [
                      ...(seriesList.length > 0
                        ? [
                            {
                              id: 'missing_released',
                              label: 'Missing Released Books',
                              count:
                                issueOptions.find((opt) => opt.value === 'missing_released')
                                  ?.count ?? 0,
                              active: selectedIssue === 'missing_released',
                              onToggle: () => {
                                if (selectedIssue === 'missing_released') {
                                  updateQueryParam('issue', null);
                                } else {
                                  applyExclusiveManageFilters({ issue: 'missing_released' });
                                }
                              },
                            },
                          ]
                        : []),
                      {
                        id: 'organize_matched',
                        label: 'Organize Matched Books',
                        count: matchedUnorganizedCount,
                        active:
                          selectedMatch === 'matched' && selectedOrganization === 'unorganized',
                        onToggle: () => {
                          if (
                            selectedMatch === 'matched' &&
                            selectedOrganization === 'unorganized'
                          ) {
                            updateQueryParams({ matched: null, organized: null });
                          } else {
                            applyExclusiveManageFilters({
                              matched: 'matched',
                              organized: 'unorganized',
                            });
                          }
                        },
                      },
                    ]
                  : undefined
              }
              authors={hideAuthorFilter ? [] : authorOptions}
              genres={genreOptions}
              tags={tagOptions}
              narrators={hideNarratorFilter ? [] : narratorOptions}
              matchOptions={matchOptions}
              organizationOptions={organizationOptions}
              fileMetadataOptions={fileMetadataOptions}
              issues={issueOptions}
              selectedAuthor={hideAuthorFilter ? '' : selectedAuthor}
              selectedGenre={selectedGenre}
              selectedTag={selectedTag}
              selectedNarrator={hideNarratorFilter ? '' : selectedNarrator}
              selectedMatch={selectedMatch}
              selectedOrganization={selectedOrganization}
              selectedFileMetadata={selectedFileMetadata}
              selectedIssue={selectedIssue}
              isAdmin={isAdmin}
              isCheckingFileMetadata={isCheckingFileMetadata}
              onSelectAuthor={(v) => updateQueryParam('author', v)}
              onSelectGenre={(v) => updateQueryParam('genre', v)}
              onSelectTag={(v) => updateQueryParam('tag', v)}
              onSelectNarrator={(v) => updateQueryParam('narrator', v)}
              onSelectMatch={(v) => updateQueryParam('matched', v)}
              onSelectOrganization={(v) => updateQueryParam('organized', v)}
              onSelectFileMetadata={(v) => updateQueryParam('file_meta', v)}
              onSelectIssue={(v) => updateQueryParam('issue', v)}
              onCheckFileMetadata={onCheckFileMetadata}
              statusOptions={
                !isShowingMissingBooks && books.length > 0
                  ? statusPills
                      .filter((p) => p.key !== 'all')
                      .map((p) => ({ value: p.key, label: p.label, count: p.count }))
                  : undefined
              }
              selectedStatus={statusFilter}
              onSelectStatus={(v) => updateQueryParam('filter', v)}
              typeOptions={!isShowingMissingBooks && books.length > 0 ? typeOptions : undefined}
              selectedType={selectedType}
              onSelectType={(v) => updateQueryParam('type', v)}
              onClearAll={() => {
                handleClearSecondaryFilters();
                if (statusFilter !== 'all') updateQueryParam('filter', 'all');
              }}
            />

            {/* Click-twice-to-reverse Sort dropdown */}
            <SortDropdown
              options={sortOptions}
              value={sort}
              direction={sortDir}
              onChange={handleSortChange}
              ariaLabel="Sort books"
              className="min-w-0 flex-1 sm:flex-none"
              buttonClassName="w-full min-w-0 sm:w-auto sm:min-w-[175px]"
            />
          </>
        }
      />

      {/* Active secondary filter chips */}
      {hasSecondaryFilters && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-stone-500">Filtered by:</span>
          {selectedType !== 'all' && (
            <button
              type="button"
              onClick={() => updateQueryParam('type', null)}
              className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-1 font-medium text-amber-300 ring-1 ring-amber-500/30 hover:bg-amber-500/25"
            >
              {LIBRARY_TYPE_LABELS[selectedType]}
              <X className="h-3 w-3" />
            </button>
          )}
          {selectedAuthor && (
            <div className="inline-flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => updateQueryParam('author', null)}
                className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-1 font-medium text-amber-300 ring-1 ring-amber-500/30 hover:bg-amber-500/25"
              >
                Author: {selectedAuthor}
                <X className="h-3 w-3" />
              </button>
              {selectedAuthorId && (
                <Link
                  to={paths.authorDetail(selectedAuthorId)}
                  className="inline-flex items-center gap-1 rounded-full border border-stone-800 bg-stone-900 px-2.5 py-1 font-medium text-stone-300 transition hover:border-amber-500/40 hover:text-amber-300"
                >
                  <UserRound className="h-3 w-3" />
                  Author profile
                </Link>
              )}
            </div>
          )}
          {selectedGenre && (
            <button
              type="button"
              onClick={() => updateQueryParam('genre', null)}
              className="inline-flex items-center gap-1 rounded-full bg-stone-800 px-2.5 py-1 font-medium text-stone-200 ring-1 ring-stone-700 hover:bg-stone-700"
            >
              Genre: {selectedGenre}
              <X className="h-3 w-3" />
            </button>
          )}
          {selectedTag && (
            <button
              type="button"
              onClick={() => updateQueryParam('tag', null)}
              className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-1 font-medium text-amber-300 ring-1 ring-amber-500/30 hover:bg-amber-500/25"
            >
              #{selectedTag}
              <X className="h-3 w-3" />
            </button>
          )}
          {selectedNarrator && (
            <button
              type="button"
              onClick={() => updateQueryParam('narrator', null)}
              className="inline-flex items-center gap-1 rounded-full bg-stone-800 px-2.5 py-1 font-medium text-stone-200 ring-1 ring-stone-700 hover:bg-stone-700"
            >
              Narrator: {selectedNarrator}
              <X className="h-3 w-3" />
            </button>
          )}
          {selectedMatch && (
            <button
              type="button"
              onClick={() => updateQueryParam('matched', null)}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium ring-1 ${
                selectedMatch === 'matched'
                  ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30 hover:bg-emerald-500/25'
                  : 'bg-amber-500/15 text-amber-300 ring-amber-500/30 hover:bg-amber-500/25'
              }`}
            >
              {LIBRARY_MATCH_LABELS[selectedMatch]}
              <X className="h-3 w-3" />
            </button>
          )}
          {selectedOrganization && (
            <button
              type="button"
              onClick={() => updateQueryParam('organized', null)}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium ring-1 ${
                selectedOrganization === 'organized'
                  ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30 hover:bg-emerald-500/25'
                  : 'bg-amber-500/15 text-amber-300 ring-amber-500/30 hover:bg-amber-500/25'
              }`}
            >
              {LIBRARY_ORGANIZATION_LABELS[selectedOrganization]}
              <X className="h-3 w-3" />
            </button>
          )}
          {selectedFileMetadata && (
            <button
              type="button"
              onClick={() => updateQueryParam('file_meta', null)}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium ring-1 ${
                selectedFileMetadata === 'in_sync'
                  ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30 hover:bg-emerald-500/25'
                  : selectedFileMetadata === 'out_of_sync'
                    ? 'bg-amber-500/15 text-amber-300 ring-amber-500/30 hover:bg-amber-500/25'
                    : 'bg-stone-800 text-stone-300 ring-stone-700 hover:bg-stone-700'
              }`}
            >
              File Metadata: {LIBRARY_FILE_METADATA_LABELS[selectedFileMetadata]}
              <X className="h-3 w-3" />
            </button>
          )}
          {selectedIssue && (
            <button
              type="button"
              onClick={() => updateQueryParam('issue', null)}
              className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-1 font-medium text-rose-300 ring-1 ring-rose-500/30 hover:bg-rose-500/25"
            >
              {LIBRARY_ISSUE_LABELS[selectedIssue]}
              <X className="h-3 w-3" />
            </button>
          )}
          <button
            type="button"
            onClick={handleClearSecondaryFilters}
            className="text-xs font-medium text-stone-400 underline decoration-stone-700 underline-offset-2 hover:text-amber-300"
          >
            Clear all
          </button>
        </div>
      )}

      {/* Prompt to check unchecked books when filtering by File Metadata */}
      {isAdmin &&
        onCheckFileMetadata &&
        (selectedFileMetadata === 'out_of_sync' || selectedFileMetadata === 'unchecked') &&
        uncheckedFileMetadataCount > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-amber-500/25 bg-amber-500/[0.07] px-3.5 py-2 text-xs text-amber-200/90">
            <span>
              <strong className="font-semibold text-amber-200">{uncheckedFileMetadataCount}</strong>{' '}
              {uncheckedFileMetadataCount === 1
                ? "book hasn't had its embedded file metadata checked yet."
                : "books haven't had their embedded file metadata checked yet."}
            </span>
            <button
              type="button"
              disabled={isCheckingFileMetadata}
              onClick={() => onCheckFileMetadata(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/20 px-2.5 py-1 text-[11px] font-semibold text-amber-200 ring-1 ring-amber-500/35 transition hover:bg-amber-500/30 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isCheckingFileMetadata ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <RefreshCw className="h-3 w-3" />
              )}
              {isCheckingFileMetadata ? 'Checking…' : 'Check Unchecked Books'}
            </button>
          </div>
        )}

      {beforeContent}

      {/* Main Content + Optional A-Z Quick-Jump Rail */}
      {isShowingMissingBooks ? (
        filteredMissingBooks.length === 0 ? (
          <div className="rounded-2xl border border-stone-800/80 bg-stone-900/30 px-4 py-14 text-center text-sm text-stone-400">
            {activeMissingPool.length === 0 ? (
              <div className="space-y-2">
                <p>
                  {isShowingUpcomingBooks
                    ? 'No upcoming releases found across your series.'
                    : 'No missing released books found across your series.'}
                </p>
                {isAdmin && (
                  <p className="text-xs text-stone-500">
                    Use <strong className="text-stone-300">Manage → Check Audible</strong> to scan
                    all series for{' '}
                    {isShowingUpcomingBooks ? 'upcoming releases' : 'missing released books'}.
                  </p>
                )}
              </div>
            ) : isShowingUpcomingBooks ? (
              'No upcoming releases match your current search or author filter.'
            ) : (
              'No missing released books match your current search or author filter.'
            )}
          </div>
        ) : viewMode === 'grid' ? (
          <div className="space-y-3">
            {totalUnmonitoredMissingCount > 0 && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setShowUnmonitoredMissing((prev) => !prev)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition ${
                    showUnmonitoredMissing
                      ? 'border-stone-500 bg-stone-800 text-stone-100'
                      : 'border-stone-700/80 bg-stone-900/80 text-stone-400 hover:border-stone-600 hover:text-stone-200'
                  }`}
                >
                  <EyeOff className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {showUnmonitoredMissing ? 'Hide' : 'Show'} unmonitored (
                    {totalUnmonitoredMissingCount})
                  </span>
                </button>
              </div>
            )}
            <div
              style={gridStyle}
              className="grid grid-cols-2 gap-4 sm:grid-cols-[repeat(auto-fill,minmax(var(--book-card-size),1fr))]"
            >
              {filteredMissingBooks.map((entry) => {
                const unmonitorKey = getMissingBookUnmonitorKey(entry.missing, entry.seriesId);
                return (
                  <MissingSeriesBookCard
                    key={entry.key}
                    item={entry.missing}
                    seriesName={entry.seriesName}
                    seriesHref={entry.seriesHref}
                    isUnmonitored={Boolean(entry.missing.isUnmonitored)}
                    togglingUnmonitor={togglingKey === unmonitorKey}
                    onToggleUnmonitor={
                      isAdmin
                        ? () =>
                            void toggleUnmonitor(entry.missing, {
                              seriesId: entry.seriesId,
                              seriesName: entry.seriesName,
                            })
                        : undefined
                    }
                  />
                );
              })}
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-stone-800/80 bg-stone-900/40">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-stone-800/80 bg-stone-900/70 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                  <th className="py-2.5 pl-4 pr-3">Title</th>
                  <th className="hidden px-3 py-2.5 sm:table-cell">Author</th>
                  <th
                    className={`px-3 py-2.5 ${isShowingUpcomingBooks ? 'hidden sm:table-cell' : ''}`}
                  >
                    Series
                  </th>
                  <th
                    className={
                      isShowingUpcomingBooks
                        ? 'whitespace-nowrap px-3 py-2.5'
                        : 'hidden px-3 py-2.5 md:table-cell'
                    }
                  >
                    {isShowingUpcomingBooks ? 'Release Date' : 'Year'}
                  </th>
                  <th className="hidden px-3 py-2.5 lg:table-cell">Length</th>
                  <th className="py-2.5 pl-3 pr-4 text-right">Find</th>
                </tr>
              </thead>
              <tbody>
                {filteredMissingBooks.map((entry) => {
                  const { missing } = entry;
                  const releaseDateLabel = formatPublishedDate(
                    missing.publishedDate,
                    missing.publishedYear
                  );
                  return (
                    <tr
                      key={entry.key}
                      className="border-b border-stone-800/70 transition last:border-b-0 hover:bg-stone-900/60"
                    >
                      <td className="py-2.5 pl-4 pr-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-dashed border-amber-500/40 bg-stone-950/80">
                            {missing.coverUrl ? (
                              <img
                                src={missing.coverUrl}
                                alt={missing.title}
                                loading="lazy"
                                decoding="async"
                                className="h-full w-full object-cover opacity-70 saturate-50"
                              />
                            ) : (
                              <div className="flex h-full w-full items-center justify-center text-amber-400/75">
                                <BookDashed className="h-4 w-4" />
                              </div>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <a
                              href={missing.audibleUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="line-clamp-1 text-sm font-medium text-stone-100 hover:text-amber-300"
                            >
                              {missing.title}
                            </a>
                            {missing.authorLabel && (
                              <p className="truncate text-xs text-stone-400 sm:hidden">
                                {missing.authorLabel}
                              </p>
                            )}
                            {isShowingUpcomingBooks && (
                              <div className="mt-0.5 flex items-center gap-1.5 text-[11px] sm:hidden">
                                <Link
                                  to={entry.seriesHref}
                                  className="truncate text-amber-400/90 hover:text-amber-300"
                                >
                                  {entry.seriesName}
                                </Link>
                                {missing.sequence && (
                                  <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 ring-1 ring-amber-500/30">
                                    #{missing.sequence}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="hidden max-w-[180px] px-3 py-2.5 text-xs text-stone-300 sm:table-cell">
                        <span className="line-clamp-1">{missing.authorLabel ?? '—'}</span>
                      </td>
                      <td
                        className={`max-w-[200px] px-3 py-2.5 text-xs text-stone-300 ${
                          isShowingUpcomingBooks ? 'hidden sm:table-cell' : ''
                        }`}
                      >
                        <div className="flex items-center gap-1.5">
                          <Link
                            to={entry.seriesHref}
                            className="line-clamp-1 text-amber-400/90 hover:text-amber-300"
                          >
                            {entry.seriesName}
                          </Link>
                          {missing.sequence && (
                            <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 ring-1 ring-amber-500/30">
                              #{missing.sequence}
                            </span>
                          )}
                        </div>
                      </td>
                      <td
                        className={
                          isShowingUpcomingBooks
                            ? `whitespace-nowrap px-3 py-2.5 text-xs tabular-nums ${
                                releaseDateLabel ? 'text-sky-300/90' : 'text-stone-500'
                              }`
                            : 'hidden whitespace-nowrap px-3 py-2.5 text-xs text-stone-400 md:table-cell'
                        }
                      >
                        {isShowingUpcomingBooks
                          ? (releaseDateLabel ?? '—')
                          : (missing.publishedYear ?? '—')}
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-2.5 text-xs text-stone-400 lg:table-cell">
                        {missing.durationSec && missing.durationSec > 0
                          ? formatDuration(missing.durationSec)
                          : '—'}
                      </td>
                      <td className="whitespace-nowrap py-2.5 pl-3 pr-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <a
                            href={missing.audibleUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-stone-950/80 px-2.5 py-1 text-[11px] font-semibold text-amber-300 transition hover:border-amber-400 hover:bg-amber-500/15 hover:text-amber-200"
                          >
                            <span>Audible</span>
                            <ExternalLink className="h-3 w-3 shrink-0" />
                          </a>
                          {missing.customSearchLinks.map((custom) => (
                            <a
                              key={custom.id}
                              href={custom.href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex max-w-[7.5rem] items-center gap-1 rounded-full border border-stone-700 bg-stone-950/80 px-2.5 py-1 text-[11px] font-semibold text-stone-200 transition hover:border-stone-500 hover:bg-stone-800 hover:text-white"
                            >
                              <span className="truncate">{custom.label}</span>
                              <ExternalLink className="h-3 w-3 shrink-0" />
                            </a>
                          ))}
                          {isAdmin &&
                            (() => {
                              const unmonitorKey = getMissingBookUnmonitorKey(
                                missing,
                                entry.seriesId
                              );
                              const isUnmonitored = Boolean(missing.isUnmonitored);
                              const isBusy = togglingKey === unmonitorKey;
                              return (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void toggleUnmonitor(missing, {
                                      seriesId: entry.seriesId,
                                      seriesName: entry.seriesName,
                                    })
                                  }
                                  aria-label={
                                    isUnmonitored
                                      ? `Re-monitor ${missing.title}`
                                      : `Unmonitor ${missing.title}`
                                  }
                                  title={
                                    isUnmonitored
                                      ? 'Re-monitor this missing book'
                                      : 'Unmonitor this missing book'
                                  }
                                  className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border transition disabled:opacity-50 ${
                                    isUnmonitored
                                      ? 'border-amber-500/40 bg-amber-500/10 text-amber-300 hover:border-amber-400/70'
                                      : 'border-stone-700 bg-stone-950/80 text-stone-400 hover:border-stone-500 hover:text-stone-100'
                                  }`}
                                >
                                  {isBusy ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : isUnmonitored ? (
                                    <Eye className="h-3.5 w-3.5" />
                                  ) : (
                                    <EyeOff className="h-3.5 w-3.5" />
                                  )}
                                </button>
                              );
                            })()}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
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
                            let selectedCountInGroup = 0;
                            for (const b of entry.books) {
                              if (selectedIds.has(b.id)) selectedCountInGroup++;
                            }
                            const selectionState: 'none' | 'some' | 'all' =
                              entry.books.length > 0 && selectedCountInGroup === entry.books.length
                                ? 'all'
                                : selectedCountInGroup > 0
                                  ? 'some'
                                  : 'none';
                            return (
                              <CollapsedSeriesGridCard
                                key={entry.key}
                                group={entry}
                                libraryId={libraryId}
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

                          const book = entry.book;
                          const isActiveBook = activeBookId === book.id;
                          return (
                            <BookCard
                              key={book.id}
                              book={book}
                              coverVersion={coverVersions[book.id] ?? 0}
                              isActiveBook={isActiveBook}
                              isPlaying={isActiveBook && isPlaying}
                              onQuickPlay={onQuickPlay}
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
              <div className="overflow-hidden rounded-2xl border border-stone-800/80 bg-stone-900/30">
                <table className="w-full table-fixed border-collapse text-left">
                  <thead>
                    <tr className="border-b border-stone-800 bg-stone-900/80 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                      <th className="w-10 py-2.5 pl-3 pr-1">
                        <span className="sr-only">Select</span>
                      </th>
                      <th className="py-2.5 pl-2 pr-3">
                        <button
                          type="button"
                          onClick={() => handleColumnSort('title')}
                          className="inline-flex items-center gap-1 hover:text-stone-100"
                        >
                          <span>Title</span>
                          {renderSortIcon('title')}
                        </button>
                      </th>
                      <th className="hidden w-40 px-3 py-2.5 sm:table-cell lg:w-44">
                        {hideAuthorFilter ? (
                          <span>Author</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleColumnSort('author')}
                            className="inline-flex items-center gap-1 hover:text-stone-100"
                          >
                            <span>Author</span>
                            {renderSortIcon('author')}
                          </button>
                        )}
                      </th>
                      <th className="hidden w-44 px-3 py-2.5 lg:table-cell xl:w-48">
                        <span>Series</span>
                      </th>
                      <th className="hidden w-20 px-3 py-2.5 xl:table-cell">
                        <button
                          type="button"
                          onClick={() => handleColumnSort('published')}
                          className="inline-flex items-center gap-1 hover:text-stone-100"
                        >
                          <span>Year</span>
                          {renderSortIcon('published')}
                        </button>
                      </th>
                      <th
                        className={`w-20 py-2.5 pl-2 pr-3 text-right sm:w-24 ${
                          sort === 'size' ? 'table-cell' : 'hidden xl:table-cell'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleColumnSort('size')}
                          className="inline-flex items-center gap-1 hover:text-stone-100"
                        >
                          <span>Size</span>
                          {renderSortIcon('size')}
                        </button>
                      </th>
                      <th className="w-[5.5rem] py-2.5 pl-2 pr-3 text-right sm:w-24">
                        <button
                          type="button"
                          onClick={() => handleColumnSort('duration')}
                          className="inline-flex items-center gap-1 hover:text-stone-100"
                        >
                          <span>Length</span>
                          {renderSortIcon('duration')}
                        </button>
                      </th>
                      <th className="hidden w-32 py-2.5 pl-3 pr-4 md:table-cell">Progress</th>
                    </tr>
                  </thead>
                  <tbody ref={listContainerRef}>
                    {listVirtual.topPadding > 0 && (
                      <tr aria-hidden="true">
                        <td className="p-0" style={{ height: listVirtual.topPadding }} />
                      </tr>
                    )}
                    {listRows
                      .slice(listVirtual.startIndex, listVirtual.endIndex + 1)
                      .map((row, offset) => {
                        const rowIdx = listVirtual.startIndex + offset;
                        if (row.kind === 'book') {
                          return renderListBookRow(row.book, {
                            indented: row.indented,
                            priority: rowIdx < 12,
                          });
                        }

                        const entry = row.group;
                        const isExpanded = row.isExpanded;
                        const allSelected = entry.books.every((b) => selectedIds.has(b.id));
                        const someSelected =
                          !allSelected && entry.books.some((b) => selectedIds.has(b.id));
                        const isActiveSeries = Boolean(
                          activeBookId && entry.books.some((b) => b.id === activeBookId)
                        );
                        const progress = getSeriesProgressSummary(entry.books);
                        const targetUrl = entry.seriesId
                          ? paths.seriesDetail(entry.seriesId)
                          : paths.series;

                        const toggleSeriesExpanded = () => {
                          if (autoExpandListSeries) {
                            setCollapsedSeriesOverrides((prev) => {
                              const next = new Set(prev);
                              if (next.has(entry.key)) next.delete(entry.key);
                              else next.add(entry.key);
                              return next;
                            });
                          } else {
                            setExpandedSeriesKeys((prev) => {
                              const next = new Set(prev);
                              if (next.has(entry.key)) next.delete(entry.key);
                              else next.add(entry.key);
                              return next;
                            });
                          }
                        };

                        return (
                          <tr
                            key={row.key}
                            onClick={toggleSeriesExpanded}
                            className={`cursor-pointer scroll-mt-24 border-b border-stone-800/70 transition last:border-b-0 ${
                              allSelected
                                ? 'bg-amber-500/10'
                                : 'bg-stone-900/40 hover:bg-stone-900/80'
                            }`}
                          >
                            <td className="w-10 py-2.5 pl-3 pr-1">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onToggleSelectBooks(entry.books);
                                }}
                                aria-label={
                                  allSelected
                                    ? `Deselect all books in ${entry.name}`
                                    : `Select all books in ${entry.name}`
                                }
                                className={`flex h-5 w-5 items-center justify-center rounded-md border transition ${
                                  allSelected
                                    ? 'border-amber-400 bg-amber-400 text-stone-950'
                                    : someSelected
                                      ? 'border-amber-400 bg-stone-900 text-amber-400'
                                      : 'border-stone-700 bg-stone-900 text-transparent hover:border-amber-400'
                                }`}
                              >
                                {someSelected ? (
                                  <Minus className="h-3 w-3 stroke-[3]" />
                                ) : (
                                  <Check className="h-3 w-3 stroke-[3]" />
                                )}
                              </button>
                            </td>
                            <td className="py-2.5 pl-2 pr-3">
                              <div className="flex min-w-0 items-center gap-2.5">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleSeriesExpanded();
                                  }}
                                  aria-expanded={isExpanded}
                                  aria-label={isExpanded ? 'Collapse series' : 'Expand series'}
                                  className="shrink-0 rounded-md p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-100"
                                >
                                  {isExpanded ? (
                                    <ChevronDown className="h-4 w-4" />
                                  ) : (
                                    <ChevronRight className="h-4 w-4" />
                                  )}
                                </button>
                                <div className="relative h-11 w-11 shrink-0 overflow-hidden bg-stone-950 shadow ring-1 ring-amber-500/30">
                                  <SeriesCoverGrid
                                    books={entry.books}
                                    coverVersions={coverVersions}
                                    compact
                                    priority={rowIdx < 12}
                                  />
                                  <SeriesBookCountBadge
                                    count={entry.books.length}
                                    size="xs"
                                    className="pointer-events-none absolute bottom-0.5 right-0.5"
                                  />
                                </div>
                                <div className="min-w-0 flex-1">
                                  <Link
                                    to={targetUrl}
                                    onClick={(e) => e.stopPropagation()}
                                    className="flex min-w-0 items-center gap-1.5 text-sm font-semibold text-stone-100 hover:text-amber-300"
                                  >
                                    <Layers className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                                    <span className="truncate">{entry.name}</span>
                                    {isActiveSeries && (
                                      <span className="inline-flex shrink-0 items-center rounded-full bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                                        {isPlaying ? 'Playing' : 'Paused'}
                                      </span>
                                    )}
                                  </Link>
                                  <p className="mt-0.5 truncate text-[11px] text-stone-400">
                                    Series ·{' '}
                                    {entry.books.length === 1
                                      ? '1 book'
                                      : `${entry.books.length} books`}
                                  </p>
                                </div>
                              </div>
                            </td>
                            <td className="hidden max-w-[180px] px-3 py-2.5 text-xs text-stone-300 sm:table-cell">
                              <span className="line-clamp-1">{entry.author ?? '—'}</span>
                            </td>
                            <td className="hidden px-3 py-2.5 lg:table-cell">
                              <SeriesBookCountBadge count={entry.books.length} surface="inline" />
                            </td>
                            <td className="hidden whitespace-nowrap px-3 py-2.5 text-xs tabular-nums text-stone-400 xl:table-cell">
                              {entry.minPublishedKey && entry.maxPublishedKey
                                ? entry.minPublishedKey.slice(0, 4) ===
                                  entry.maxPublishedKey.slice(0, 4)
                                  ? entry.minPublishedKey.slice(0, 4)
                                  : `${entry.minPublishedKey.slice(0, 4)}–${entry.maxPublishedKey.slice(0, 4)}`
                                : '—'}
                            </td>
                            <td
                              className={`whitespace-nowrap py-2.5 pl-2 pr-3 text-right text-xs tabular-nums text-stone-400 ${
                                sort === 'size' ? 'table-cell' : 'hidden xl:table-cell'
                              }`}
                            >
                              {entry.totalSizeBytes > 0 ? formatBytes(entry.totalSizeBytes) : '—'}
                            </td>
                            <td className="whitespace-nowrap py-2.5 pl-2 pr-3 text-right text-xs tabular-nums text-stone-300">
                              {entry.totalDurationSec > 0
                                ? formatDuration(entry.totalDurationSec)
                                : '—'}
                            </td>
                            <td className="hidden w-32 py-2.5 pl-3 pr-4 md:table-cell">
                              {progress.isComplete ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                                  <CheckCircle2 className="h-3 w-3" />
                                  Complete
                                </span>
                              ) : progress.hasProgress ? (
                                <div className="space-y-1">
                                  <div className="flex items-center justify-between text-[11px] text-amber-300">
                                    <span>
                                      {progress.completedCount}/{entry.books.length}
                                    </span>
                                    <span className="tabular-nums">{progress.percent}%</span>
                                  </div>
                                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-stone-800">
                                    <div
                                      className="h-full rounded-full bg-amber-400"
                                      style={{ width: `${progress.percent}%` }}
                                    />
                                  </div>
                                </div>
                              ) : (
                                <span className="text-[11px] text-stone-500">
                                  0/{entry.books.length}
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    {listVirtual.bottomPadding > 0 && (
                      <tr aria-hidden="true">
                        <td className="p-0" style={{ height: listVirtual.bottomPadding }} />
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* A-Z Quick-Jump Rail (desktop / tablet) */}
          {showAlphaRail && (
            <nav
              aria-label="Jump to letter"
              className="sticky top-[calc(var(--app-header-height,65px)+1.5rem)] hidden shrink-0 flex-col items-center rounded-xl border border-stone-800/70 bg-stone-900/60 px-1 py-1.5 backdrop-blur md:flex"
            >
              {orderedAlphaKeys.map((letter) => {
                const hasItems = availableAlphaLetters.has(letter);
                const isActive = activeAlphaJump === letter;
                return (
                  <button
                    key={letter}
                    type="button"
                    disabled={!hasItems}
                    onClick={() => handleJumpToLetter(letter)}
                    title={hasItems ? `Jump to ${letter}` : undefined}
                    className={`flex h-5 w-5 items-center justify-center rounded text-[10px] font-semibold transition ${
                      isActive
                        ? 'bg-amber-500 text-stone-950'
                        : hasItems
                          ? 'text-stone-300 hover:bg-stone-800 hover:text-amber-300'
                          : 'cursor-default text-stone-700'
                    }`}
                  >
                    {letter}
                  </button>
                );
              })}
            </nav>
          )}
        </div>
      )}

      {/* Author-wide Missing Books (all series + standalones, Collapse Series aware) */}
      {(filteredAuthorMissingBooks.length > 0 || authorUnmonitoredCount > 0) && (
        <div className="space-y-4 border-t border-stone-800/70 pt-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-amber-300">
              <BookDashed className="h-4 w-4" />
              <span>Missing from Library ({filteredAuthorMissingBooks.length})</span>
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              {authorUnmonitoredCount > 0 && (
                <button
                  type="button"
                  onClick={() => setShowUnmonitoredMissing((prev) => !prev)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium transition ${
                    showUnmonitoredMissing
                      ? 'border-stone-500 bg-stone-800 text-stone-100'
                      : 'border-stone-700/80 bg-stone-900/80 text-stone-400 hover:border-stone-600 hover:text-stone-200'
                  }`}
                >
                  <EyeOff className="h-3 w-3 shrink-0" />
                  <span>
                    {showUnmonitoredMissing ? 'Hide' : 'Show'} unmonitored ({authorUnmonitoredCount}
                    )
                  </span>
                </button>
              )}
              {authorMissingCollapsed.groups.length > 0 && (
                <span className="text-xs text-stone-400">
                  {authorMissingCollapsed.groups.length}{' '}
                  {authorMissingCollapsed.groups.length === 1 ? 'series' : 'series'} collapsed
                  {authorMissingCollapsed.standalones.length > 0 &&
                    ` • ${authorMissingCollapsed.standalones.length} standalone`}
                </span>
              )}
            </div>
          </div>

          {viewMode === 'grid' ? (
            <div className="space-y-4">
              {authorMissingCollapsed.groups.length > 0 && (
                <div className="space-y-4">
                  <div
                    style={gridStyle}
                    className="grid grid-cols-2 gap-4 sm:grid-cols-[repeat(auto-fill,minmax(var(--book-card-size),1fr))]"
                  >
                    {authorMissingCollapsed.groups.map((group) => {
                      const isExpanded = expandedMissingSeriesKeys.has(group.key);
                      const covers = group.items
                        .map((e) => e.missing.coverUrl)
                        .filter((u): u is string => Boolean(u))
                        .slice(0, 4);
                      return (
                        <Fragment key={group.key}>
                          <button
                            type="button"
                            onClick={() => toggleMissingSeriesExpanded(group.key)}
                            aria-expanded={isExpanded}
                            className={`group flex flex-col overflow-hidden rounded-2xl border border-dashed text-left transition ${
                              isExpanded
                                ? 'border-amber-400 bg-amber-500/10'
                                : 'border-amber-500/40 bg-stone-900/40 hover:border-amber-400/70 hover:bg-stone-900/70'
                            }`}
                          >
                            <div className="relative aspect-square w-full overflow-hidden bg-stone-950/70">
                              {covers.length > 0 ? (
                                <div
                                  className={`grid h-full w-full ${
                                    covers.length === 1 ? 'grid-cols-1' : 'grid-cols-2 grid-rows-2'
                                  }`}
                                >
                                  {covers.map((src, idx) => (
                                    <img
                                      key={`${group.key}-cov-${idx}`}
                                      src={src}
                                      alt=""
                                      loading="lazy"
                                      className="h-full w-full object-cover opacity-65 saturate-50 transition group-hover:opacity-85"
                                    />
                                  ))}
                                </div>
                              ) : (
                                <div className="flex h-full w-full items-center justify-center">
                                  <BookDashed className="h-8 w-8 text-amber-400/60" />
                                </div>
                              )}
                              <div className="pointer-events-none absolute left-2 top-2 rounded-full border border-amber-500/40 bg-stone-950/85 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-300 shadow">
                                {group.items.length} Missing
                              </div>
                              <div className="pointer-events-none absolute bottom-2 right-2 flex h-6 w-6 items-center justify-center rounded-full bg-stone-950/85 text-amber-300 shadow">
                                {isExpanded ? (
                                  <ChevronDown className="h-3.5 w-3.5" />
                                ) : (
                                  <ChevronRight className="h-3.5 w-3.5" />
                                )}
                              </div>
                            </div>
                            <div className="flex flex-1 flex-col gap-0.5 p-2.5">
                              <p className="line-clamp-2 text-xs font-semibold text-stone-100 group-hover:text-amber-200">
                                {group.seriesName}
                              </p>
                              <p className="text-[11px] text-stone-400">
                                {group.seriesId
                                  ? 'Partially owned series'
                                  : 'Series not in library'}
                              </p>
                            </div>
                          </button>

                          {isExpanded && (
                            <div className="col-span-full space-y-3 rounded-2xl border border-dashed border-amber-500/35 bg-stone-900/40 p-4">
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <h4 className="text-sm font-semibold text-amber-200">
                                    {group.seriesName}
                                  </h4>
                                  <span className="text-xs text-stone-400">
                                    ({group.items.length} missing)
                                  </span>
                                  {group.seriesId && (
                                    <Link
                                      to={paths.seriesDetail(group.seriesId)}
                                      className="text-xs font-medium text-amber-400 hover:underline"
                                    >
                                      Open Series →
                                    </Link>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => toggleMissingSeriesExpanded(group.key)}
                                  className="rounded-lg px-2 py-1 text-xs text-stone-400 hover:bg-stone-800 hover:text-stone-200"
                                >
                                  Collapse
                                </button>
                              </div>
                              <div
                                style={gridStyle}
                                className="grid grid-cols-2 gap-4 sm:grid-cols-[repeat(auto-fill,minmax(var(--book-card-size),1fr))]"
                              >
                                {group.items.map((entry) => {
                                  const unmonitorKey = getMissingBookUnmonitorKey(
                                    entry.missing,
                                    group.seriesId
                                  );
                                  return (
                                    <MissingSeriesBookCard
                                      key={entry.key}
                                      item={entry.missing}
                                      seriesName={entry.seriesName ?? undefined}
                                      seriesHref={
                                        group.seriesId
                                          ? paths.seriesDetail(group.seriesId)
                                          : undefined
                                      }
                                      isUnmonitored={Boolean(entry.missing.isUnmonitored)}
                                      togglingUnmonitor={togglingKey === unmonitorKey}
                                      onToggleUnmonitor={
                                        isAdmin
                                          ? () =>
                                              void toggleUnmonitor(entry.missing, {
                                                seriesId: group.seriesId,
                                                seriesName: entry.seriesName,
                                              })
                                          : undefined
                                      }
                                    />
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </Fragment>
                      );
                    })}
                  </div>
                </div>
              )}

              {authorMissingCollapsed.standalones.length > 0 && (
                <div
                  style={gridStyle}
                  className="grid grid-cols-2 gap-4 sm:grid-cols-[repeat(auto-fill,minmax(var(--book-card-size),1fr))]"
                >
                  {authorMissingCollapsed.standalones.map((entry) => {
                    const matchedSeriesId = entry.seriesName
                      ? (seriesIdByName.get(entry.seriesName.toLowerCase()) ?? null)
                      : null;
                    const unmonitorKey = getMissingBookUnmonitorKey(entry.missing, matchedSeriesId);
                    return (
                      <MissingSeriesBookCard
                        key={entry.key}
                        item={entry.missing}
                        seriesName={entry.seriesName ?? undefined}
                        seriesHref={
                          matchedSeriesId ? paths.seriesDetail(matchedSeriesId) : undefined
                        }
                        isUnmonitored={Boolean(entry.missing.isUnmonitored)}
                        togglingUnmonitor={togglingKey === unmonitorKey}
                        onToggleUnmonitor={
                          isAdmin
                            ? () =>
                                void toggleUnmonitor(entry.missing, {
                                  seriesId: matchedSeriesId,
                                  seriesName: entry.seriesName,
                                })
                            : undefined
                        }
                      />
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-dashed border-amber-500/30 bg-stone-900/30">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-stone-800/80 bg-stone-900/70 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                    <th className="py-2.5 pl-4 pr-3">Title</th>
                    <th className="hidden px-3 py-2.5 sm:table-cell">Series</th>
                    <th className="whitespace-nowrap px-3 py-2.5">Release Date</th>
                    <th className="hidden px-3 py-2.5 lg:table-cell">Length</th>
                    <th className="py-2.5 pl-3 pr-4 text-right">Find</th>
                  </tr>
                </thead>
                <tbody>
                  {authorMissingCollapsed.groups.map((group) => {
                    const isExpanded = expandedMissingSeriesKeys.has(group.key);
                    return [
                      <tr
                        key={`group-row-${group.key}`}
                        onClick={() => toggleMissingSeriesExpanded(group.key)}
                        className="cursor-pointer border-b border-stone-800/70 bg-stone-900/50 transition hover:bg-stone-800/60"
                      >
                        <td className="py-2.5 pl-4 pr-3 font-semibold text-amber-200">
                          <span className="inline-flex items-center gap-2">
                            {isExpanded ? (
                              <ChevronDown className="h-4 w-4 text-amber-400" />
                            ) : (
                              <ChevronRight className="h-4 w-4 text-amber-400" />
                            )}
                            <span>{group.seriesName}</span>
                            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                              {group.items.length} missing
                            </span>
                          </span>
                        </td>
                        <td className="hidden px-3 py-2.5 sm:table-cell" />
                        <td className="px-3 py-2.5" />
                        <td className="hidden px-3 py-2.5 lg:table-cell" />
                        <td className="py-2.5 pl-3 pr-4 text-right text-xs text-stone-400">
                          {group.seriesId ? (
                            <Link
                              to={paths.seriesDetail(group.seriesId)}
                              onClick={(e) => e.stopPropagation()}
                              className="text-amber-400 hover:underline"
                            >
                              Series →
                            </Link>
                          ) : (
                            'Not in library'
                          )}
                        </td>
                      </tr>,
                      ...(isExpanded
                        ? group.items.map((entry) => {
                            const releaseDateLabel = formatPublishedDate(
                              entry.missing.publishedDate,
                              entry.missing.publishedYear
                            );
                            return (
                              <tr
                                key={`group-item-${entry.key}`}
                                className="border-b border-stone-800/50 bg-stone-950/30 transition hover:bg-stone-900/50"
                              >
                                <td className="py-2 pl-10 pr-3 text-stone-200">
                                  <div>{entry.missing.title}</div>
                                  {entry.missing.sequence && (
                                    <div className="text-[11px] text-stone-400 sm:hidden">
                                      #{entry.missing.sequence}
                                    </div>
                                  )}
                                </td>
                                <td className="hidden px-3 py-2 text-xs text-stone-400 sm:table-cell">
                                  {entry.missing.sequence ? `#${entry.missing.sequence}` : '—'}
                                </td>
                                <td
                                  className={`whitespace-nowrap px-3 py-2 text-xs tabular-nums ${
                                    entry.missing.isUpcoming && releaseDateLabel
                                      ? 'text-sky-300/90'
                                      : 'text-stone-400'
                                  }`}
                                >
                                  {releaseDateLabel ?? '—'}
                                </td>
                                <td className="hidden px-3 py-2 text-xs text-stone-400 lg:table-cell">
                                  {entry.missing.durationSec
                                    ? formatDuration(entry.missing.durationSec)
                                    : '—'}
                                </td>
                                <td className="py-2 pl-3 pr-4 text-right">
                                  <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                                    <a
                                      href={entry.missing.audibleUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-stone-950/80 px-2.5 py-0.5 text-xs font-medium text-amber-300 hover:bg-amber-500/20"
                                    >
                                      <span>Audible</span>
                                      <ExternalLink className="h-3 w-3" />
                                    </a>
                                    {entry.missing.customSearchLinks.map((custom) => (
                                      <a
                                        key={custom.id}
                                        href={custom.href}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex max-w-[8rem] items-center gap-1 rounded-full border border-stone-600/70 bg-stone-950/80 px-2.5 py-0.5 text-xs font-medium text-stone-200 hover:border-stone-400 hover:bg-stone-800 hover:text-white"
                                      >
                                        <span className="truncate">{custom.label}</span>
                                        <ExternalLink className="h-3 w-3 shrink-0" />
                                      </a>
                                    ))}
                                  </div>
                                </td>
                              </tr>
                            );
                          })
                        : []),
                    ];
                  })}

                  {authorMissingCollapsed.standalones.map((entry) => {
                    const releaseDateLabel = formatPublishedDate(
                      entry.missing.publishedDate,
                      entry.missing.publishedYear
                    );
                    const seriesLabel = entry.seriesName
                      ? `${entry.seriesName}${entry.missing.sequence ? ` #${entry.missing.sequence}` : ''}`
                      : 'Standalone';
                    return (
                      <tr
                        key={`missing-row-${entry.key}`}
                        className="border-b border-stone-800/70 transition last:border-b-0 hover:bg-stone-900/60"
                      >
                        <td className="py-2.5 pl-4 pr-3 font-medium text-stone-200">
                          <div>{entry.missing.title}</div>
                          <div className="text-[11px] font-normal text-stone-400 sm:hidden">
                            {seriesLabel}
                          </div>
                        </td>
                        <td className="hidden px-3 py-2.5 text-xs text-stone-400 sm:table-cell">
                          {seriesLabel}
                        </td>
                        <td
                          className={`whitespace-nowrap px-3 py-2.5 text-xs tabular-nums ${
                            entry.missing.isUpcoming && releaseDateLabel
                              ? 'text-sky-300/90'
                              : 'text-stone-400'
                          }`}
                        >
                          {releaseDateLabel ?? '—'}
                        </td>
                        <td className="hidden px-3 py-2.5 text-xs text-stone-400 lg:table-cell">
                          {entry.missing.durationSec
                            ? formatDuration(entry.missing.durationSec)
                            : '—'}
                        </td>
                        <td className="py-2.5 pl-3 pr-4 text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            <a
                              href={entry.missing.audibleUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-stone-950/80 px-2.5 py-0.5 text-xs font-medium text-amber-300 hover:bg-amber-500/20"
                            >
                              <span>Audible</span>
                              <ExternalLink className="h-3 w-3" />
                            </a>
                            {entry.missing.customSearchLinks.map((custom) => (
                              <a
                                key={custom.id}
                                href={custom.href}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex max-w-[8rem] items-center gap-1 rounded-full border border-stone-600/70 bg-stone-950/80 px-2.5 py-0.5 text-xs font-medium text-stone-200 hover:border-stone-400 hover:bg-stone-800 hover:text-white"
                              >
                                <span className="truncate">{custom.label}</span>
                                <ExternalLink className="h-3 w-3 shrink-0" />
                              </a>
                            ))}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

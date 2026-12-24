import { BookDashed, Eye, EyeOff, Loader2 } from 'lucide-react';
import {
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { SelectionBatchActions } from '../components/batch/SelectionManageMenu';
import { AuthorMissingBooksSection } from '../components/library/AuthorMissingBooksSection';
import { BookCard } from '../components/library/BookCard';
import { CollapsedSeriesGridCard } from '../components/library/CollapsedSeriesGridCard';
import {
  buildFirstListRowIndexByLetter,
  LibraryAlphaRail,
} from '../components/library/LibraryAlphaRail';
import { type LibraryListRow, LibraryListTable } from '../components/library/LibraryListTable';
import {
  type AuthorMissingActions,
  type CustomManageMenuConfig,
  LibraryToolbar,
} from '../components/library/LibraryToolbar';
import { MissingBookInlineLinks } from '../components/library/MissingBookSearchLinksMenu';
import { MissingSeriesBookCard } from '../components/library/MissingSeriesBookCard';
import { RecentUpcomingReleasesView } from '../components/library/RecentUpcomingReleasesView';
import { useLibraryFiltering } from '../components/library/useLibraryFiltering';
import { useDownloads } from '../context/DownloadsContext';
import { usePlayerState } from '../context/PlayerContext';
import { api } from '../lib/api';
import {
  CARD_SIZE_STEPS,
  COMPACT_CARD_SIZE_THRESHOLD,
  readStoredCardSize,
  writeStoredCardSize,
} from '../lib/card-size';
import { readStoredAudibleRegion } from '../lib/external-links';
import { formatDuration, formatPublishedDate } from '../lib/format';
import {
  buildCollapsedSeriesCoverBooks,
  compareDisplayEntries,
  computeSeriesRatingStats,
  getBookSortMetaLine,
  getDisplayEntryAlphaKey,
  getMissingSeriesMetaLine,
  getSeriesSortMetaLine,
  type LibraryDisplayEntry,
  type MissingBookEntry,
  normalizeMissingPublishedSortKey,
  type SingleBookEntry,
  shouldFlattenSingleBookSeries,
} from '../lib/library-display';
import { matchesBookRatingFilter } from '../lib/library-filters';
import { libraryPaths, parseGroupSeriesParam } from '../lib/library-routes';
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
import {
  type AuthorMissingBookEntry,
  buildMissingBookDetailHref,
  buildMissingBookDetailPreview,
  getMissingBookUnmonitorKey,
} from '../lib/series-missing';
import {
  compareSeriesSequence,
  getAlphabetBucket,
  getBookLastPlayedKey,
  getBookPrimarySeries,
  getBookPublishedSortKey,
} from '../lib/sort';
import { useUnmonitoredMissingBooks } from '../lib/useUnmonitoredMissingBooks';
import {
  computeGridColumnCount,
  useContainerWidth,
  useWindowVirtualizer,
} from '../lib/useWindowVirtualizer';
import type { BatchJob, BookSummary, SeriesSummary, TrackedBookSummary } from '../types/api';

type LibraryViewMode = 'grid' | 'list';

const DEFAULT_STORAGE_KEY_PREFIX = 'audiobook_library';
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
  headerLeading?: ReactNode;
  headerTitleSuffix?: ReactNode;
  beforeContent?: ReactNode;
  customManageMenu?: CustomManageMenuConfig | null;
  authorMissingActions?: AuthorMissingActions;
  onBatchJobStarted?: (job: BatchJob) => void;
  emptyMessage?: string;
  allowMissingInLibrary?: boolean;
}

export function LibraryPage({
  books,
  catalogBooks,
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
  headerLeading,
  headerTitleSuffix,
  beforeContent,
  customManageMenu,
  authorMissingActions,
  onBatchJobStarted,
  emptyMessage = 'No audiobooks match your current filter.',
  allowMissingInLibrary = false,
}: LibraryPageProps) {
  const paths = useMemo(() => libraryPaths(libraryId), [libraryId]);
  const downloads = useDownloads();
  const { customSearchLinks } = usePlayerState();
  const audibleRegion = useMemo(() => readStoredAudibleRegion(), []);

  const [showUnmonitoredMissing, setShowUnmonitoredMissing] = useState(false);
  const { unmonitoredKeys, togglingKey, toggleUnmonitor } = useUnmonitoredMissingBooks();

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

  useEffect(() => {
    const paramValue = parseGroupSeriesParam(searchParams);
    if (paramValue === null) return;
    setGroupSeries(paramValue);
    const next = new URLSearchParams(searchParams);
    next.delete('groupSeries');
    setSearchParams(next, { replace: true });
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
    handleSortChange,
    handleColumnSort,
    typeOptions,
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
    books,
    catalogBooks,
    seriesList,
    trackedBooks,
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
  const [allLibrariesReleaseWindow, setAllLibrariesReleaseWindow] =
    useState<ReleaseWindowApiResponse | null>(null);

  useEffect(() => {
    if (!isShowingRecentUpcoming || releaseLibraryScope !== 'all') return;
    const controller = new AbortController();
    api
      .getReleaseWindow(
        { pastDays: releasePastDays, futureDays: releaseFutureDays },
        controller.signal
      )
      .then((res) => {
        if (controller.signal.aborted) return;
        setAllLibrariesReleaseWindow(res);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setAllLibrariesReleaseWindow({
          books: [],
          seriesMissing: [],
          authorMissing: [],
          libraryNames: {},
        });
      });
    return () => {
      controller.abort();
    };
  }, [isShowingRecentUpcoming, releaseLibraryScope, releasePastDays, releaseFutureDays]);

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

  const seriesReleaseInputs = useMemo<SeriesMissingReleaseInput[]>(() => {
    if (!isShowingRecentUpcoming) return [];
    if (releaseLibraryScope === 'all') {
      return allLibrariesReleaseInputs?.seriesMissing ?? [];
    }
    const out: SeriesMissingReleaseInput[] = [];
    for (const entry of [...allMissingReleasedBooks, ...allUpcomingBooks]) {
      if (entry.trackedBookId || !entry.seriesId || !entry.seriesName || !entry.seriesHref) {
        continue;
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
    allLibrariesReleaseInputs,
    allMissingReleasedBooks,
    allUpcomingBooks,
  ]);

  const handleToggleShowUnmonitored = useCallback(() => {
    setShowUnmonitoredMissing((prev) => !prev);
  }, []);

  const handleToggleUnmonitorRelease = useCallback(
    (item: Parameters<typeof toggleUnmonitor>[0], meta: Parameters<typeof toggleUnmonitor>[1]) => {
      void toggleUnmonitor(item, meta);
    },
    [toggleUnmonitor]
  );

  const filteredBooksRef = useRef(filteredBooks);
  filteredBooksRef.current = filteredBooks;

  const handleBookCardToggleSelect = useCallback(
    (e: MouseEvent, book: BookSummary) => {
      onToggleSelect(book, filteredBooksRef.current, e.shiftKey);
    },
    [onToggleSelect]
  );

  const visibleSelectableBooks = useMemo(() => {
    if (isShowingRecentUpcoming) return [];
    if (isShowingMissingBooks) {
      return groupSeries ? groupedMissingSeries.flatMap((item) => item.seriesGroup.books) : [];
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
  const displayEntries: LibraryDisplayEntry[] = useMemo(() => {
    if (isShowingRecentUpcoming) return [];

    const canIncludeMissingInMainView =
      effectiveShowMissing &&
      !selectedIssue &&
      statusFilter === 'all' &&
      !selectedGenre &&
      !selectedTag &&
      !selectedMatch &&
      !selectedOrganization &&
      !selectedFileMetadata &&
      selectedCodecs.length === 0;

    const searchLower = search.trim().toLowerCase();
    const authorFilterLower = selectedAuthor.trim().toLowerCase();
    const narratorFilterLower = selectedNarrator.trim().toLowerCase();

    const monitoredEntries: MissingBookEntry[] = allMonitoredMissingEntries.map((entry) => ({
      kind: 'missing',
      key: entry.key,
      seriesId: entry.seriesId,
      seriesName: entry.seriesName,
      seriesHref: entry.seriesHref,
      seriesBookCount: entry.seriesBookCount,
      seriesMissingCount: entry.seriesMissingCount,
      trackedBookId: entry.trackedBookId,
      createdAt: entry.createdAt,
      missing: entry.missing,
    }));

    const monitoredMissingBySeriesId = new Map<string, MissingBookEntry[]>();
    for (const entry of monitoredEntries) {
      if (!entry.seriesId) continue;
      const list = monitoredMissingBySeriesId.get(entry.seriesId);
      if (list) list.push(entry);
      else monitoredMissingBySeriesId.set(entry.seriesId, [entry]);
    }

    const matchesMissingEntryFilters = (entry: MissingBookEntry): boolean => {
      const hasSeries = Boolean(entry.seriesId || entry.seriesName);
      if (selectedType === 'series' && !hasSeries) return false;
      if (selectedType === 'standalone' && hasSeries) return false;
      if (
        selectedRating &&
        !matchesBookRatingFilter({ rating: entry.missing.rating }, selectedRating)
      ) {
        return false;
      }
      if (authorFilterLower) {
        const authors = (entry.missing.authorLabel ?? '')
          .split(/,\s*/)
          .map((a) => a.trim().toLowerCase())
          .filter(Boolean);
        const matchesAuthor =
          (entry.missing.authorLabel ?? '').trim().toLowerCase() === authorFilterLower ||
          authors.includes(authorFilterLower);
        if (!matchesAuthor) return false;
      }
      if (narratorFilterLower) {
        const matchesNarrator = Boolean(
          entry.missing.narrators?.some((n) => n.trim().toLowerCase() === narratorFilterLower)
        );
        if (!matchesNarrator) return false;
      }
      if (searchLower) {
        const hay = [
          entry.missing.title,
          entry.missing.authorLabel ?? '',
          entry.seriesName ?? '',
          entry.missing.asin ?? '',
          (entry.missing.narrators ?? []).join(' '),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    };

    const dedupeMissingEntries = (entries: MissingBookEntry[]): MissingBookEntry[] => {
      const out: MissingBookEntry[] = [];
      const indexByAsin = new Map<string, number>();
      for (const entry of entries) {
        const asin = entry.missing.asin?.trim().toUpperCase();
        if (!asin) {
          out.push(entry);
          continue;
        }
        const existingIdx = indexByAsin.get(asin);
        if (existingIdx === undefined) {
          indexByAsin.set(asin, out.length);
          out.push(entry);
        } else if (!out[existingIdx]!.trackedBookId && entry.trackedBookId) {
          out[existingIdx] = entry;
        }
      }
      return out;
    };

    const buildEmptyTrackedSeriesEntry = (
      s: Pick<SeriesSummary, 'id' | 'name' | 'tracked' | 'trackedAuthorHint' | 'createdAt'>,
      seriesMissingEntries: MissingBookEntry[]
    ): LibraryDisplayEntry | null => {
      const derivedAuthor =
        s.trackedAuthorHint?.trim() ||
        seriesMissingEntries.find((m) => m.missing.authorLabel?.trim())?.missing.authorLabel ||
        null;

      if (searchLower) {
        const hayParts = [s.name, derivedAuthor ?? ''];
        for (const m of seriesMissingEntries) {
          hayParts.push(m.missing.title, m.missing.authorLabel ?? '');
        }
        if (!hayParts.join(' ').toLowerCase().includes(searchLower)) return null;
      }
      if (authorFilterLower) {
        const authorMatches =
          derivedAuthor?.toLowerCase() === authorFilterLower ||
          seriesMissingEntries.some((m) =>
            (m.missing.authorLabel ?? '')
              .split(/,\s*/)
              .some((a) => a.trim().toLowerCase() === authorFilterLower)
          );
        if (!authorMatches) return null;
      }
      if (narratorFilterLower) {
        const narratorMatches = seriesMissingEntries.some((m) =>
          m.missing.narrators?.some((n) => n.trim().toLowerCase() === narratorFilterLower)
        );
        if (!narratorMatches) return null;
      }

      const { avgRating, weightedRating, totalRatingCount } = computeSeriesRatingStats(
        [],
        seriesMissingEntries.map((e) => e.missing)
      );
      if (selectedRating && !matchesBookRatingFilter({ rating: avgRating }, selectedRating)) {
        return null;
      }

      let minPublishedKey: string | null = null;
      let maxPublishedKey: string | null = null;
      let missingCount = 0;
      let upcomingCount = 0;
      for (const m of seriesMissingEntries) {
        if (m.missing.isUpcoming) upcomingCount++;
        else missingCount++;
        const pub = normalizeMissingPublishedSortKey(
          m.missing.publishedDate,
          m.missing.publishedYear
        );
        if (pub) {
          if (!minPublishedKey || pub < minPublishedKey) minPublishedKey = pub;
          if (!maxPublishedKey || pub > maxPublishedKey) maxPublishedKey = pub;
        }
      }

      const coverBooks = buildCollapsedSeriesCoverBooks(
        [],
        seriesMissingEntries.map((e) => ({
          asin: e.missing.asin,
          key: e.key,
          title: e.missing.title,
          coverUrl: e.missing.coverUrl,
          authorLabel: e.missing.authorLabel,
          sequence: e.missing.sequence,
        }))
      );

      return {
        kind: 'series',
        key: `series:${s.id}`,
        seriesId: s.id,
        name: s.name,
        author: derivedAuthor,
        tracked: Boolean(s.tracked),
        books: [],
        coverBooks,
        missingItems: seriesMissingEntries.length > 0 ? seriesMissingEntries : undefined,
        missingCount,
        upcomingCount,
        completedCount: 0,
        totalDurationSec: 0,
        totalSizeBytes: 0,
        minCreatedAt: s.createdAt,
        maxCreatedAt: s.createdAt,
        minPublishedKey,
        maxPublishedKey,
        maxLastPlayedKey: null,
        avgRating,
        weightedRating,
        totalRatingCount,
      };
    };

    if (!groupSeries) {
      const flatBooks: LibraryDisplayEntry[] = filteredBooks.map((book) => ({
        kind: 'book',
        key: book.id,
        book,
      }));
      if (!canIncludeMissingInMainView) {
        return flatBooks;
      }

      const combined: LibraryDisplayEntry[] = [
        ...flatBooks,
        ...dedupeMissingEntries(monitoredEntries.filter(matchesMissingEntryFilters)),
      ];

      if (selectedType !== 'standalone') {
        for (const s of seriesList) {
          if (!s.tracked || s.bookCount > 0) continue;
          const seriesMissing = monitoredMissingBySeriesId.get(s.id) ?? [];
          if (seriesMissing.length > 0) continue;
          const emptySeriesEntry = buildEmptyTrackedSeriesEntry(s, []);
          if (emptySeriesEntry) combined.push(emptySeriesEntry);
        }
      }

      combined.sort((a, b) =>
        compareDisplayEntries(
          a,
          b,
          sort,
          sortDir,
          seriesBookCounts,
          seriesMissingReleasedCounts,
          seriesUpcomingReleaseDates,
          ratingPrior
        )
      );
      return combined;
    }

    const includeMissingForSeries = !allowMissingInLibrary || showMissingInLibrary;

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
      const seriesMissingEntries =
        g.id && includeMissingForSeries ? (monitoredMissingBySeriesId.get(g.id) ?? []) : [];
      const hasMissingBooks = seriesMissingEntries.length > 0;
      // In default "All" view, 1-book series render directly as a book card to avoid an extra click,
      // unless the series has monitored missing books (so it groups as a series card linking to SeriesDetailView).
      // When explicitly filtered to "Series" or sorting by "Missing Released Books",
      // keep 1-book series as series cards so they link straight to SeriesDetailView.
      if (
        g.books.length < 2 &&
        shouldFlattenSingleBookSeries(selectedType, sort, hasMissingBooks)
      ) {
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

      let missingCount = 0;
      let upcomingCount = 0;
      for (const m of seriesMissingEntries) {
        if (m.missing.isUpcoming) upcomingCount++;
        else missingCount++;
      }

      const { avgRating, weightedRating, totalRatingCount } = computeSeriesRatingStats(
        ordered,
        seriesMissingEntries.map((e) => e.missing)
      );
      const coverBooks = buildCollapsedSeriesCoverBooks(
        ordered,
        seriesMissingEntries.map((e) => ({
          asin: e.missing.asin,
          key: e.key,
          title: e.missing.title,
          coverUrl: e.missing.coverUrl,
          authorLabel: e.missing.authorLabel,
          sequence: e.missing.sequence,
        }))
      );

      combined.push({
        kind: 'series',
        key: `series:${key}`,
        seriesId: g.id,
        name: g.name,
        author: authorLabel,
        books: ordered,
        coverBooks,
        missingItems:
          canIncludeMissingInMainView && seriesMissingEntries.length > 0
            ? seriesMissingEntries
            : undefined,
        missingCount: canIncludeMissingInMainView ? missingCount : undefined,
        upcomingCount: canIncludeMissingInMainView ? upcomingCount : undefined,
        completedCount,
        totalDurationSec,
        totalSizeBytes,
        minCreatedAt,
        maxCreatedAt,
        minPublishedKey,
        maxPublishedKey,
        maxLastPlayedKey,
        avgRating,
        weightedRating,
        totalRatingCount,
      });
    }

    if (canIncludeMissingInMainView) {
      const representedSeriesIds = new Set<string>();
      for (const entry of combined) {
        if (entry.kind === 'series' && entry.seriesId) {
          representedSeriesIds.add(entry.seriesId);
        }
      }

      if (selectedType !== 'standalone') {
        for (const s of seriesList) {
          if (!s.tracked || s.bookCount > 0 || representedSeriesIds.has(s.id)) continue;
          const seriesMissing = monitoredMissingBySeriesId.get(s.id) ?? [];
          const emptyEntry = buildEmptyTrackedSeriesEntry(s, seriesMissing);
          if (emptyEntry) {
            combined.push(emptyEntry);
            representedSeriesIds.add(s.id);
          }
        }
      }

      const standaloneOrUnrepresented = dedupeMissingEntries(
        monitoredEntries.filter(
          (entry) =>
            (!entry.seriesId || !representedSeriesIds.has(entry.seriesId)) &&
            matchesMissingEntryFilters(entry)
        )
      );

      if (selectedType === 'standalone') {
        combined.push(...standaloneOrUnrepresented);
      } else {
        const seriesById = new Map<string, SeriesSummary>();
        for (const s of seriesList) {
          seriesById.set(s.id, s);
        }
        const unrepresentedBySeriesId = new Map<string, MissingBookEntry[]>();
        const ungroupedMissing: MissingBookEntry[] = [];

        for (const entry of standaloneOrUnrepresented) {
          if (!entry.seriesId) {
            ungroupedMissing.push(entry);
            continue;
          }
          const list = unrepresentedBySeriesId.get(entry.seriesId);
          if (list) list.push(entry);
          else unrepresentedBySeriesId.set(entry.seriesId, [entry]);
        }

        for (const [seriesId, entries] of unrepresentedBySeriesId.entries()) {
          // Group unrepresented series (e.g. secondary series whose owned books live under
          // another primary series) into a collapsed series card when there are 2+ missing
          // books, or when explicitly filtered to Series.
          if (entries.length < 2 && selectedType !== 'series') {
            ungroupedMissing.push(...entries);
            continue;
          }
          const meta = seriesById.get(seriesId);
          const ownedInSeries = filteredBooks
            .filter((b) => b.seriesList.some((s) => s.id === seriesId))
            .sort((a, b) => {
              const seqA = a.seriesList.find((s) => s.id === seriesId)?.sequence ?? null;
              const seqB = b.seriesList.find((s) => s.id === seriesId)?.sequence ?? null;
              return compareSeriesSequence(seqA, seqB, a.title, b.title);
            });

          if (ownedInSeries.length > 0) {
            let completedCount = 0;
            let totalDurationSec = 0;
            let totalSizeBytes = 0;
            let minCreatedAt = ownedInSeries[0]!.createdAt;
            let maxCreatedAt = ownedInSeries[0]!.createdAt;
            let minPublishedKey: string | null = null;
            let maxPublishedKey: string | null = null;
            let maxLastPlayedKey: string | null = null;
            const authorsSet = new Set<string>();

            for (const b of ownedInSeries) {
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

            let missingCount = 0;
            let upcomingCount = 0;
            for (const m of entries) {
              if (m.missing.isUpcoming) upcomingCount++;
              else missingCount++;
            }

            const { avgRating, weightedRating, totalRatingCount } = computeSeriesRatingStats(
              ownedInSeries,
              entries.map((e) => e.missing)
            );
            const coverBooks = buildCollapsedSeriesCoverBooks(
              ownedInSeries,
              entries.map((e) => ({
                asin: e.missing.asin,
                key: e.key,
                title: e.missing.title,
                coverUrl: e.missing.coverUrl,
                authorLabel: e.missing.authorLabel,
                sequence: e.missing.sequence,
              }))
            );

            combined.push({
              kind: 'series',
              key: `series:${seriesId}`,
              seriesId,
              name: meta?.name ?? entries[0]!.seriesName ?? 'Unknown Series',
              author: authorLabel,
              books: ownedInSeries,
              coverBooks,
              missingItems: entries,
              missingCount,
              upcomingCount,
              completedCount,
              totalDurationSec,
              totalSizeBytes,
              minCreatedAt,
              maxCreatedAt,
              minPublishedKey,
              maxPublishedKey,
              maxLastPlayedKey,
              avgRating,
              weightedRating,
              totalRatingCount,
            });
            representedSeriesIds.add(seriesId);
            continue;
          }

          const seriesStub = meta ?? {
            id: seriesId,
            name: entries[0]!.seriesName ?? 'Unknown Series',
            tracked: false,
            trackedAuthorHint: null,
            createdAt: entries[0]!.createdAt ?? '',
          };
          const groupedEntry = buildEmptyTrackedSeriesEntry(seriesStub, entries);
          if (groupedEntry) {
            combined.push(groupedEntry);
            representedSeriesIds.add(seriesId);
          } else {
            ungroupedMissing.push(...entries);
          }
        }

        combined.push(...ungroupedMissing);
      }
    }

    combined.sort((a, b) =>
      compareDisplayEntries(
        a,
        b,
        sort,
        sortDir,
        seriesBookCounts,
        seriesMissingReleasedCounts,
        seriesUpcomingReleaseDates,
        ratingPrior
      )
    );
    return combined;
  }, [
    allMonitoredMissingEntries,
    allowMissingInLibrary,
    effectiveShowMissing,
    filteredBooks,
    groupSeries,
    isShowingRecentUpcoming,
    ratingPrior,
    search,
    selectedAuthor,
    selectedCodecs.length,
    selectedFileMetadata,
    selectedGenre,
    selectedIssue,
    selectedMatch,
    selectedNarrator,
    selectedOrganization,
    selectedRating,
    selectedTag,
    selectedType,
    seriesBookCounts,
    seriesIdByName,
    seriesList,
    seriesMissingReleasedCounts,
    seriesUpcomingReleaseDates,
    showMissingInLibrary,
    sort,
    sortDir,
    statusFilter,
  ]);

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

  const gridResetKey = `${sort}:${sortDir}:${groupSeries ? 1 : 0}:${showMissingInLibrary ? 1 : 0}:${columnCount}:${displayEntries.length}:${displayEntries[0]?.key ?? ''}`;
  const listResetKey = `${sort}:${sortDir}:${groupSeries ? 1 : 0}:${showMissingInLibrary ? 1 : 0}:${listRows.length}:${listRows[0]?.key ?? ''}`;

  const gridVirtual = useWindowVirtualizer({
    count: viewMode === 'grid' && displayEntries.length > 0 ? gridRowCount : 0,
    rowHeight: gridRowHeight,
    containerRef: gridContainerRef,
    overscan: 4,
    resetKey: gridResetKey,
    rowGapPx: 16,
  });

  const listVirtual = useWindowVirtualizer({
    count: viewMode === 'list' && listRows.length > 0 ? listRows.length : 0,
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
      refreshRatingsTitle:
        'Check selected series on Audible for missing released books and update ratings for each book',
      onRefreshRatings: () => {
        if (selectedIds.size === 0) return;
        void api
          .batchRefreshRatings({
            bookIds: Array.from(selectedIds),
            seriesIds: selectedGroupedSeriesIds,
            region: readStoredAudibleRegion(),
          })
          .then((job) => onBatchJobStarted?.(job))
          .catch(() => {});
      },
    };
  }, [onBatchJobStarted, selectedGroupedSeriesIds, selectedIds, selectionBatchActions]);

  return (
    <section className="space-y-4">
      <LibraryToolbar
        heading={heading}
        headerLeading={headerLeading}
        headerTitleSuffix={headerTitleSuffix}
        libraryId={libraryId}
        libraryName={libraryName}
        paths={paths}
        isAdmin={isAdmin}
        isOnline={downloads.isOnline}
        totalBookCount={books.length}
        seriesCount={seriesList.length}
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
            seriesList.some((s) => s.tracked && s.bookCount === 0))
        }
        onToggleShowMissing={
          allowMissingInLibrary ? () => setShowMissingInLibrary((prev) => !prev) : undefined
        }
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
        sortOptions={sortOptions}
        sort={sort}
        sortDir={sortDir}
        onSortChange={handleSortChange}
      />

      {beforeContent}

      {/* Main Content + Optional A-Z Quick-Jump Rail */}
      {isShowingRecentUpcoming ? (
        <RecentUpcomingReleasesView
          books={releaseLibraryScope === 'all' ? (allLibrariesReleaseWindow?.books ?? []) : books}
          seriesMissing={seriesReleaseInputs}
          trackedBooks={
            releaseLibraryScope === 'all'
              ? (allLibrariesReleaseWindow?.trackedBooks ?? [])
              : trackedBooks
          }
          libraryId={libraryId}
          customSearchLinks={customSearchLinks}
          removingTrackedBookId={removingTrackedBookId}
          onRemoveTrackedBook={isAdmin && onRemoveTrackedBook ? handleRemoveTrackedBook : undefined}
          libraryNamesById={
            releaseLibraryScope === 'all' ? allLibrariesReleaseWindow?.libraryNames : undefined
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
          togglingKey={togglingKey}
          onToggleUnmonitor={handleToggleUnmonitorRelease}
        />
      ) : isShowingMissingBooks ? (
        filteredMissingBooks.length === 0 ? (
          <div className="rounded-2xl border border-stone-800/80 bg-stone-900/30 px-4 py-14 text-center text-sm text-stone-400">
            {activeMissingPool.length === 0 ? (
              <div className="space-y-2">
                <p>No missing released books found across your series.</p>
                {isAdmin && (
                  <p className="text-xs text-stone-500">
                    Use <strong className="text-stone-300">Manage → Check Audible</strong> to scan
                    all series for missing released books.
                  </p>
                )}
              </div>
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
              {groupSeries ? (
                <>
                  {groupedMissingSeries.map((item, idx) => (
                    <CollapsedSeriesGridCard
                      key={item.seriesGroup.key}
                      group={item.seriesGroup}
                      libraryId={libraryId}
                      coverVersions={coverVersions}
                      compact={compactCards}
                      metaLine={getMissingSeriesMetaLine(item, sort, sortDir, false)}
                      selectionMode={selectionMode}
                      selectionState={getSeriesSelectionState(item.seriesGroup.books, selectedIds)}
                      onToggleSelectBooks={onToggleSelectBooks}
                      isActiveSeries={Boolean(
                        activeBookId && item.seriesGroup.books.some((b) => b.id === activeBookId)
                      )}
                      isPlaying={isPlaying}
                      priority={idx < 10}
                    />
                  ))}
                  {ungroupedMissingBooks.map((entry) => {
                    const unmonitorKey = getMissingBookUnmonitorKey(entry.missing, entry.seriesId);
                    return (
                      <MissingSeriesBookCard
                        key={entry.key}
                        item={entry.missing}
                        bookHref={
                          entry.trackedBookId ? `/tracked-books/${entry.trackedBookId}` : undefined
                        }
                        seriesId={entry.seriesId}
                        seriesName={entry.seriesName ?? undefined}
                        seriesHref={entry.seriesHref ?? undefined}
                        libraryId={libraryId}
                        trackedBookId={entry.trackedBookId ?? null}
                        removingTrackedBook={
                          Boolean(entry.trackedBookId) &&
                          removingTrackedBookId === entry.trackedBookId
                        }
                        onRemoveTrackedBook={
                          isAdmin && onRemoveTrackedBook && entry.trackedBookId
                            ? () => void handleRemoveTrackedBook(entry.trackedBookId!)
                            : undefined
                        }
                        isUnmonitored={Boolean(entry.missing.isUnmonitored)}
                        togglingUnmonitor={togglingKey === unmonitorKey}
                        onToggleUnmonitor={
                          isAdmin && !entry.trackedBookId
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
                </>
              ) : (
                filteredMissingBooks.map((entry) => {
                  const unmonitorKey = getMissingBookUnmonitorKey(entry.missing, entry.seriesId);
                  return (
                    <MissingSeriesBookCard
                      key={entry.key}
                      item={entry.missing}
                      bookHref={
                        entry.trackedBookId ? `/tracked-books/${entry.trackedBookId}` : undefined
                      }
                      seriesId={entry.seriesId}
                      seriesName={entry.seriesName ?? undefined}
                      seriesHref={entry.seriesHref ?? undefined}
                      libraryId={libraryId}
                      trackedBookId={entry.trackedBookId ?? null}
                      removingTrackedBook={
                        Boolean(entry.trackedBookId) &&
                        removingTrackedBookId === entry.trackedBookId
                      }
                      onRemoveTrackedBook={
                        isAdmin && onRemoveTrackedBook && entry.trackedBookId
                          ? () => void handleRemoveTrackedBook(entry.trackedBookId!)
                          : undefined
                      }
                      isUnmonitored={Boolean(entry.missing.isUnmonitored)}
                      togglingUnmonitor={togglingKey === unmonitorKey}
                      onToggleUnmonitor={
                        isAdmin && !entry.trackedBookId
                          ? () =>
                              void toggleUnmonitor(entry.missing, {
                                seriesId: entry.seriesId,
                                seriesName: entry.seriesName,
                              })
                          : undefined
                      }
                    />
                  );
                })
              )}
            </div>
          </div>
        ) : groupSeries ? (
          <div className="overflow-hidden rounded-2xl border border-stone-800/80 bg-stone-900/40">
            <table className="w-full table-fixed text-left text-sm">
              <thead>
                <tr className="border-b border-stone-800/80 bg-stone-900/70 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                  <th className="py-2.5 pl-4 pr-3">Series</th>
                  <th className="hidden w-48 px-3 py-2.5 sm:table-cell">Author</th>
                  <th className="w-28 whitespace-nowrap px-3 py-2.5">Missing</th>
                  <th className="hidden w-32 whitespace-nowrap px-3 py-2.5 md:table-cell">
                    Release Date
                  </th>
                </tr>
              </thead>
              <tbody>
                {groupedMissingSeries.map((item) => {
                  const date =
                    sortDir === 'asc' ? item.earliestReleaseDate : item.latestReleaseDate;
                  const year = sortDir === 'asc' ? item.earliestYear : item.latestYear;
                  const releaseDateLabel = formatPublishedDate(date, year);
                  return (
                    <tr
                      key={item.seriesGroup.key}
                      className="border-b border-stone-800/70 transition last:border-b-0 hover:bg-stone-900/60"
                    >
                      <td className="py-2.5 pl-4 pr-3">
                        <Link
                          to={item.seriesHref}
                          className="block truncate font-medium text-stone-100 hover:text-amber-300"
                        >
                          {item.seriesName}
                        </Link>
                      </td>
                      <td className="hidden truncate px-3 py-2.5 text-stone-400 sm:table-cell">
                        {item.author ?? '—'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-medium text-amber-300">
                        {item.missingCount} missing
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-2.5 text-stone-400 md:table-cell">
                        {releaseDateLabel ?? '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-hidden rounded-2xl border border-stone-800/80 bg-stone-900/40">
            <table className="w-full table-fixed text-left text-sm">
              <thead>
                <tr className="border-b border-stone-800/80 bg-stone-900/70 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                  <th className="py-2.5 pl-4 pr-3">Title</th>
                  <th className="hidden w-40 px-3 py-2.5 sm:table-cell">Author</th>
                  <th className="w-36 px-3 py-2.5">Series</th>
                  <th className="hidden w-24 px-3 py-2.5 md:table-cell">Year</th>
                  <th className="hidden w-24 px-3 py-2.5 lg:table-cell">Length</th>
                  <th className="w-20 py-2.5 pl-3 pr-4 text-right">Find</th>
                </tr>
              </thead>
              <tbody>
                {filteredMissingBooks.map((entry) => {
                  const { missing } = entry;
                  const detailHref = buildMissingBookDetailHref({
                    trackedBookId: entry.trackedBookId,
                    asin: missing.asin,
                    seriesId: entry.seriesId,
                    sequence: missing.sequence,
                    libraryId,
                  });
                  const detailState =
                    detailHref && !entry.trackedBookId
                      ? {
                          missingPreview: buildMissingBookDetailPreview(missing, {
                            seriesId: entry.seriesId,
                            seriesName: entry.seriesName,
                          }),
                        }
                      : undefined;
                  return (
                    <tr
                      key={entry.key}
                      className="border-b border-stone-800/70 transition last:border-b-0 hover:bg-stone-900/60"
                    >
                      <td className="py-2.5 pl-4 pr-3">
                        <div className="flex min-w-0 items-center gap-3">
                          {detailHref ? (
                            <Link
                              to={detailHref}
                              state={detailState}
                              aria-label={`Open ${missing.title}`}
                              className="relative block h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-dashed border-amber-500/40 bg-stone-950/80"
                            >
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
                            </Link>
                          ) : (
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
                          )}
                          <div className="min-w-0 flex-1">
                            {detailHref ? (
                              <Link
                                to={detailHref}
                                state={detailState}
                                className="line-clamp-1 text-sm font-medium text-stone-100 hover:text-amber-300"
                              >
                                {missing.title}
                              </Link>
                            ) : (
                              <a
                                href={missing.audibleUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="line-clamp-1 text-sm font-medium text-stone-100 hover:text-amber-300"
                              >
                                {missing.title}
                              </a>
                            )}
                            {missing.authorLabel && (
                              <p className="truncate text-xs text-stone-400 sm:hidden">
                                {missing.authorLabel}
                              </p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="hidden max-w-[180px] px-3 py-2.5 text-xs text-stone-300 sm:table-cell">
                        <span className="line-clamp-1">{missing.authorLabel ?? '—'}</span>
                      </td>
                      <td className="max-w-[200px] px-3 py-2.5 text-xs text-stone-300">
                        <div className="flex items-center gap-1.5">
                          {entry.seriesName && entry.seriesHref ? (
                            <Link
                              to={entry.seriesHref}
                              className="line-clamp-1 text-amber-400/90 hover:text-amber-300"
                            >
                              {entry.seriesName}
                            </Link>
                          ) : entry.seriesName ? (
                            <span className="line-clamp-1 text-amber-400/90">
                              {entry.seriesName}
                            </span>
                          ) : (
                            <span className="text-stone-500">Standalone</span>
                          )}
                          {missing.sequence && (
                            <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 ring-1 ring-amber-500/30">
                              #{missing.sequence}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-2.5 text-xs text-stone-400 md:table-cell">
                        {missing.publishedYear ?? '—'}
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-2.5 text-xs text-stone-400 lg:table-cell">
                        {missing.durationSec && missing.durationSec > 0
                          ? formatDuration(missing.durationSec)
                          : '—'}
                      </td>
                      <td className="py-2.5 pl-3 pr-4 text-right">
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <MissingBookInlineLinks
                            item={missing}
                            seriesName={entry.seriesName}
                            align="end"
                          />
                          {isAdmin &&
                            !entry.trackedBookId &&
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
                            const selectionState = getSeriesSelectionState(
                              entry.books,
                              selectedIds
                            );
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

                          if (entry.kind === 'missing') {
                            const unmonitorKey = getMissingBookUnmonitorKey(
                              entry.missing,
                              entry.seriesId
                            );
                            return (
                              <MissingSeriesBookCard
                                key={entry.key}
                                compact={compactCards}
                                item={entry.missing}
                                bookHref={
                                  entry.trackedBookId
                                    ? `/tracked-books/${entry.trackedBookId}`
                                    : undefined
                                }
                                seriesId={entry.seriesId}
                                seriesName={entry.seriesName ?? undefined}
                                seriesHref={entry.seriesHref ?? undefined}
                                trackedBookId={entry.trackedBookId ?? null}
                                removingTrackedBook={
                                  Boolean(entry.trackedBookId) &&
                                  removingTrackedBookId === entry.trackedBookId
                                }
                                onRemoveTrackedBook={
                                  isAdmin && onRemoveTrackedBook && entry.trackedBookId
                                    ? () => void handleRemoveTrackedBook(entry.trackedBookId!)
                                    : undefined
                                }
                                isUnmonitored={Boolean(entry.missing.isUnmonitored)}
                                togglingUnmonitor={togglingKey === unmonitorKey}
                                onToggleUnmonitor={
                                  isAdmin && !entry.trackedBookId
                                    ? () =>
                                        void toggleUnmonitor(entry.missing, {
                                          seriesId: entry.seriesId,
                                          seriesName: entry.seriesName,
                                        })
                                    : undefined
                                }
                              />
                            );
                          }

                          const book = entry.book;
                          return (
                            <BookCard
                              key={book.id}
                              book={book}
                              coverVersion={coverVersions[book.id] ?? 0}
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
                filteredBooks={filteredBooks}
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
                onToggleSelect={onToggleSelect}
                onToggleSelectBooks={onToggleSelectBooks}
                onToggleSeriesExpanded={handleToggleSeriesExpanded}
                isAdmin={isAdmin}
                togglingKey={togglingKey}
                removingTrackedBookId={removingTrackedBookId}
                onToggleUnmonitor={
                  isAdmin
                    ? (item, meta) => {
                        void toggleUnmonitor(item, meta);
                      }
                    : undefined
                }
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

      {/* Author-wide Missing Books (all series + standalones, Collapse Series aware) */}
      <AuthorMissingBooksSection
        authorMissingBooks={authorMissingBooks}
        search={search}
        groupSeries={groupSeries}
        seriesIdByName={seriesIdByName}
        viewMode={viewMode}
        gridStyle={gridStyle}
        paths={paths}
        isAdmin={isAdmin}
        showUnmonitoredMissing={showUnmonitoredMissing}
        onToggleShowUnmonitored={() => setShowUnmonitoredMissing((prev) => !prev)}
        togglingKey={togglingKey}
        onToggleUnmonitor={toggleUnmonitor}
      />
    </section>
  );
}

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigationType, useSearchParams } from 'react-router-dom';
import {
  matchesAllSearchTokens,
  normalizeSearchText,
  tokenizeSearchQuery,
} from '../../lib/text-search';
import {
  bookSupportsEmbeddedFileMetadata,
  matchesBookFileMetadataFilter,
} from '../../lib/file-metadata-status';
import {
  groupAndSortMissingBooksBySeries,
  LIBRARY_SORT_OPTIONS,
  matchesBookIssue,
  normalizeMissingPublishedSortKey,
} from '../../lib/library-display';
import {
  applyLibraryFiltersToSearchParams,
  extractLibraryFiltersFromSearchParams,
  formatLibraryCodecFilterParam,
  hasAnyPersistedLibraryFilters,
  hasExplicitLibraryFilterParams,
  isLibraryFilterQueryKey,
  isValidLibraryFormatFilter,
  isValidLibraryMyRatingFilter,
  isValidLibraryRatingFilter,
  isValidLibraryStatusFilter,
  LIBRARY_FORMAT_LABELS,
  LIBRARY_MY_RATING_LABELS,
  LIBRARY_MY_RATING_ORDER,
  LIBRARY_RATING_LABELS,
  LIBRARY_RATING_ORDER,
  type LibraryFormatFilter,
  type LibraryMyRatingFilter,
  type LibraryRatingFilter,
  type LibraryStatusFilter,
  loadPersistedLibraryFilters,
  matchesBookCodecFilter,
  matchesBookFormatFilter,
  matchesBookMyRatingFilter,
  matchesBookRatingFilter,
  normalizeLibraryCodecKey,
  parseLibraryCodecFilterParam,
  savePersistedLibraryFilters,
} from '../../lib/library-filters';
import { libraryPaths } from '../../lib/library-routes';
import { matchesBookMatchFilter } from '../../lib/match-sources';
import { matchesBookOrganizationFilter } from '../../lib/organization-status';
import { isBookFinished, isBookInProgress } from '../../lib/progress';
import { formatAudioCodecLabel } from '../../lib/series-metadata';
import {
  type AuthorMissingBookEntry,
  buildTrackedBookMissingItem,
  type MissingSeriesBookItem,
  mergeSeriesBooksWithMissing,
} from '../../lib/series-missing';
import {
  buildSeriesBookCountMap,
  compareBayesianRatings,
  compareBooks,
  computeRatingSortPrior,
  computeUserRatingSortPrior,
  detectSeriesSequenceGaps,
  getAuthorLastFirstKey,
  getBookPrimarySeries,
  getBookRatingValue,
  isValidLibrarySort,
  LIBRARY_SORT_DEFAULTS,
  type LibrarySort,
  naturalCompare,
  type SortDirection,
} from '../../lib/sort';
import { computeUpNextInSeries } from '../../lib/up-next';
import type {
  AudibleRegion,
  BookSummary,
  CustomSearchLink,
  SeriesSummary,
  TrackedBookSummary,
} from '../../types/api';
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
  type LibraryIssueFilter,
  type LibraryMatchFilter,
  type LibraryOrganizationFilter,
  type LibraryTypeFilter,
} from './LibraryFilterPopover';

export interface MissingBookPoolEntry {
  key: string;
  seriesId: string | null;
  seriesName: string | null;
  seriesHref: string | null;
  seriesBookCount: number;
  seriesMissingCount: number;
  trackedBookId?: string | null;
  createdAt?: string | null;
  missing: MissingSeriesBookItem;
}

export interface UseLibraryFilteringOptions {
  books: BookSummary[];
  /**
   * Optional catalog-only book array whose reference remains stable across 30s playback
   * progress ticks. Non-progress memos (missing books, facet counts, rating prior,
   * collapsible series, metadata filters/sorts) depend on this instead of `books`.
   */
  catalogBooks?: BookSummary[];
  seriesList: SeriesSummary[];
  trackedBooks?: TrackedBookSummary[];
  libraryId: string | null;
  search: string;
  isAdmin: boolean;
  persistFilters: boolean;
  hideAuthorFilter: boolean;
  hideNarratorFilter: boolean;
  storageKeyPrefix: string;
  authorMissingBooks: AuthorMissingBookEntry[];
  audibleRegion: AudibleRegion;
  customSearchLinks: CustomSearchLink[];
  paths: ReturnType<typeof libraryPaths>;
  resolveSeriesLibraryId?: (seriesId: string) => string | null;
  unmonitoredKeys: Set<string>;
  showUnmonitoredMissing: boolean;
  showMissingInLibrary?: boolean;
}

const EMPTY_TRACKED_BOOKS: TrackedBookSummary[] = [];
const SECONDARY_FILTER_QUERY_KEYS = [
  'type',
  'format',
  'rating',
  'myRating',
  'author',
  'genre',
  'tag',
  'narrator',
  'matched',
  'organized',
  'file_meta',
  'codec',
  'issue',
] as const;

export function useLibraryFiltering({
  books,
  catalogBooks,
  seriesList,
  trackedBooks = EMPTY_TRACKED_BOOKS,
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
  resolveSeriesLibraryId,
  unmonitoredKeys,
  showUnmonitoredMissing,
  showMissingInLibrary = false,
}: UseLibraryFilteringOptions) {
  const stableCatalogBooks = catalogBooks ?? books;
  const navigationType = useNavigationType();
  const [searchParams, setSearchParams] = useSearchParams();

  const sortFieldStorageKey = `${storageKeyPrefix}_sort_field`;
  const sortDirStorageKey = `${storageKeyPrefix}_sort_dir`;

  const readSavedSort = (fieldKey: string, hideAuthor: boolean): LibrarySort => {
    try {
      const saved = localStorage.getItem(fieldKey);
      const resolved =
        saved === 'duration_asc' ? 'duration' : isValidLibrarySort(saved) ? saved : 'title';
      if (hideAuthor && (resolved === 'author' || resolved === 'author_last_first')) {
        return 'title';
      }
      return resolved;
    } catch {
      return 'title';
    }
  };

  const readSavedSortDir = (
    fieldKey: string,
    dirKey: string,
    hideAuthor: boolean
  ): SortDirection => {
    try {
      const savedField = localStorage.getItem(fieldKey);
      if (savedField === 'duration_asc') return 'asc';
      const field = isValidLibrarySort(savedField) ? savedField : 'title';
      if (hideAuthor && (field === 'author' || field === 'author_last_first')) {
        return LIBRARY_SORT_DEFAULTS.title;
      }
      const savedDir = localStorage.getItem(dirKey);
      if (savedDir === 'asc' || savedDir === 'desc') return savedDir;
      return LIBRARY_SORT_DEFAULTS[field];
    } catch {
      return 'asc';
    }
  };

  const [savedSort, setSavedSort] = useState<LibrarySort>(() =>
    readSavedSort(sortFieldStorageKey, hideAuthorFilter)
  );

  const [savedSortDir, setSavedSortDir] = useState<SortDirection>(() =>
    readSavedSortDir(sortFieldStorageKey, sortDirStorageKey, hideAuthorFilter)
  );

  useEffect(() => {
    setSavedSort(readSavedSort(sortFieldStorageKey, hideAuthorFilter));
    setSavedSortDir(readSavedSortDir(sortFieldStorageKey, sortDirStorageKey, hideAuthorFilter));
  }, [hideAuthorFilter, sortDirStorageKey, sortFieldStorageKey]);

  // Compute effective search params synchronously on initial entry for a library scope
  // so persisted filters (and persisted non-default sort) apply immediately without flashing,
  // while allowing subsequent Back/POP navigation to an empty URL to stay unfiltered / default title asc.
  // On in-app PUSH/REPLACE navigations to a bare library URL (e.g. clicking the Library nav link
  // while already on the library page), filters clear as requested while the user's saved sort is preserved.
  const restoredScopeRef = useRef<string | null>(null);
  const scopeKey = libraryId ?? '__default__';
  const isInitialScopeEntry = restoredScopeRef.current !== scopeKey;
  const effectiveSearchParams = useMemo(() => {
    let next = searchParams;
    if (isInitialScopeEntry && persistFilters && !hasExplicitLibraryFilterParams(next)) {
      const saved = loadPersistedLibraryFilters(libraryId, isAdmin);
      if (hasAnyPersistedLibraryFilters(saved)) {
        next = applyLibraryFiltersToSearchParams(next, saved, isAdmin);
      }
    }
    const shouldRestoreSavedSort = isInitialScopeEntry || navigationType !== 'POP';
    if (shouldRestoreSavedSort && !next.get('sort') && !next.get('dir')) {
      const effectiveSavedSort =
        hideAuthorFilter && (savedSort === 'author' || savedSort === 'author_last_first')
          ? 'title'
          : savedSort;
      if (effectiveSavedSort !== 'title' || savedSortDir !== LIBRARY_SORT_DEFAULTS.title) {
        next = new URLSearchParams(next);
        if (effectiveSavedSort !== 'title') {
          next.set('sort', effectiveSavedSort);
        }
        if (savedSortDir !== LIBRARY_SORT_DEFAULTS[effectiveSavedSort]) {
          next.set('dir', savedSortDir);
        }
      }
    }
    return next;
  }, [
    hideAuthorFilter,
    isAdmin,
    isInitialScopeEntry,
    libraryId,
    navigationType,
    persistFilters,
    savedSort,
    savedSortDir,
    searchParams,
  ]);

  const includeUnmonitoredInPool =
    showUnmonitoredMissing || effectiveSearchParams.get('issue') === 'recent_upcoming';

  const {
    seriesMissingReleasedCounts,
    seriesUpcomingReleaseDates,
    allMissingReleasedBooks,
    allUpcomingBooks,
    allMonitoredMissingEntries,
    totalUnmonitoredMissingCount,
  } = useMemo(() => {
    const counts = new Map<string, number>();
    const upcomingDates = new Map<string, string>();
    const bookAuthorBySeriesId = new Map<string, string>();
    for (const b of stableCatalogBooks) {
      const authorName = b.authors[0]?.name ?? b.author?.trim() ?? '';
      if (!authorName) continue;
      for (const s of b.seriesList) {
        if (s.id && !bookAuthorBySeriesId.has(s.id)) {
          bookAuthorBySeriesId.set(s.id, authorName);
        }
      }
    }

    const missingItems: MissingBookPoolEntry[] = [];
    const upcomingItems: MissingBookPoolEntry[] = [];

    let unmonitoredTotal = 0;

    const trackedBySeriesId = new Map<string, TrackedBookSummary[]>();
    const trackedBySeriesName = new Map<string, TrackedBookSummary[]>();
    for (const tb of trackedBooks) {
      if (tb.existingSeriesId) {
        const list = trackedBySeriesId.get(tb.existingSeriesId);
        if (list) list.push(tb);
        else trackedBySeriesId.set(tb.existingSeriesId, [tb]);
      }
      const nameKey = tb.seriesName?.trim().toLowerCase();
      if (nameKey) {
        const list = trackedBySeriesName.get(nameKey);
        if (list) list.push(tb);
        else trackedBySeriesName.set(nameKey, [tb]);
      }
    }

    for (const s of seriesList) {
      if (s.ignoreMissingReleased) continue;
      const missingSequences = detectSeriesSequenceGaps(s.books.map((b) => b.sequence));
      const seriesNameLower = s.name.trim().toLowerCase();
      const seriesTrackedById = trackedBySeriesId.get(s.id) ?? [];
      const seriesTrackedByName = trackedBySeriesName.get(seriesNameLower) ?? [];
      const seriesTracked =
        seriesTrackedById.length === 0
          ? seriesTrackedByName
          : seriesTrackedByName.length === 0
            ? seriesTrackedById
            : Array.from(
                new Map(
                  [...seriesTrackedById, ...seriesTrackedByName].map((tb) => [tb.id, tb])
                ).values()
              );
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
          includeUnmonitored: includeUnmonitoredInPool,
          trackedBooks: seriesTracked,
        }
      );
      unmonitoredTotal += merged.unmonitoredCount;
      const count = merged.missingCount;
      if (count > 0) {
        counts.set(s.id, count);
        const nameKey = `name:${seriesNameLower}`;
        const existing = counts.get(nameKey) ?? 0;
        if (count > existing) counts.set(nameKey, count);
      }

      const targetSeriesLibId = resolveSeriesLibraryId?.(s.id) ?? libraryId;
      const seriesHref = libraryPaths(targetSeriesLibId).seriesDetail(s.id);
      const seriesCreatedAt = s.audibleCheckedAt ?? s.createdAt ?? null;
      const seriesTrackedByKey =
        seriesTracked.length > 0 ? new Map(seriesTracked.map((tb) => [tb.id, tb])) : null;
      for (const item of merged.items) {
        if (item.kind !== 'missing') continue;
        const trackedId = item.missing.trackedBookId ?? null;
        const matchedTracked = trackedId ? seriesTrackedByKey?.get(trackedId) : undefined;
        const entry: MissingBookPoolEntry = {
          key: `${s.id}:${item.missing.key}`,
          seriesId: s.id,
          seriesName: s.name,
          seriesHref,
          seriesBookCount: s.bookCount,
          seriesMissingCount: count,
          trackedBookId: trackedId,
          createdAt: matchedTracked?.createdAt ?? seriesCreatedAt,
          missing: item.missing,
        };
        if (item.missing.isUpcoming) {
          upcomingItems.push(entry);
          if (!item.missing.isUnmonitored) {
            const pub = item.missing.publishedDate?.trim() || null;
            if (pub) {
              const existingById = upcomingDates.get(s.id);
              if (!existingById || pub < existingById) upcomingDates.set(s.id, pub);
              const nameKey = `name:${seriesNameLower}`;
              const existingByName = upcomingDates.get(nameKey);
              if (!existingByName || pub < existingByName) upcomingDates.set(nameKey, pub);
            }
          }
        } else if (count > 0 || item.missing.isUnmonitored) {
          missingItems.push(entry);
        }
      }
    }

    // Merge tracked standalone & single series books (enriching matching series missing entries)
    if (trackedBooks.length > 0) {
      const byTrackedId = new Map<string, { list: MissingBookPoolEntry[]; index: number }>();
      const byAsin = new Map<string, { list: MissingBookPoolEntry[]; index: number }>();
      const byTitleAuthor = new Map<string, { list: MissingBookPoolEntry[]; index: number }>();
      const normKey = (v: string | null | undefined) =>
        (v ?? '')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, ' ')
          .trim();
      const indexEntry = (list: MissingBookPoolEntry[], index: number) => {
        const existing = list[index]!;
        const trackedId = existing.trackedBookId ?? existing.missing.trackedBookId;
        if (trackedId && !byTrackedId.has(trackedId)) byTrackedId.set(trackedId, { list, index });
        const asin = existing.missing.asin?.trim().toUpperCase();
        if (asin && !byAsin.has(asin)) byAsin.set(asin, { list, index });
        const ta = `${normKey(existing.missing.title)}|${normKey(existing.missing.authorLabel)}`;
        if (ta !== '|' && !byTitleAuthor.has(ta)) byTitleAuthor.set(ta, { list, index });
      };
      for (let i = 0; i < missingItems.length; i++) indexEntry(missingItems, i);
      for (let i = 0; i < upcomingItems.length; i++) indexEntry(upcomingItems, i);
      const seriesByNameLower = new Map(seriesList.map((s) => [s.name.trim().toLowerCase(), s]));

      for (const tb of trackedBooks) {
        const asin = tb.asin?.trim().toUpperCase() || null;
        const authorLabel = tb.authors.length > 0 ? tb.authors.join(', ') : null;
        const ta = `${normKey(tb.title)}|${normKey(authorLabel)}`;
        const match =
          byTrackedId.get(tb.id) ??
          (asin ? byAsin.get(asin) : undefined) ??
          (ta !== '|' ? byTitleAuthor.get(ta) : undefined);
        if (match) {
          const existing = match.list[match.index]!;
          match.list[match.index] = {
            ...existing,
            trackedBookId: existing.trackedBookId ?? tb.id,
            createdAt: tb.createdAt ?? existing.createdAt ?? null,
            missing: {
              ...existing.missing,
              trackedBookId: existing.missing.trackedBookId ?? tb.id,
              narrators: existing.missing.narrators?.length
                ? existing.missing.narrators
                : tb.narrators,
            },
          };
          continue;
        }

        const missingItem = buildTrackedBookMissingItem(tb, customSearchLinks);
        const matchedSeries = tb.seriesName
          ? seriesByNameLower.get(tb.seriesName.trim().toLowerCase())
          : undefined;
        const resolvedSeriesId = matchedSeries?.id ?? tb.existingSeriesId ?? null;
        const resolvedSeriesName = matchedSeries?.name ?? tb.seriesName ?? null;
        const entry: MissingBookPoolEntry = {
          key: `tracked-book:${tb.id}`,
          seriesId: resolvedSeriesId,
          seriesName: resolvedSeriesName,
          seriesHref: resolvedSeriesId
            ? libraryPaths(resolveSeriesLibraryId?.(resolvedSeriesId) ?? libraryId).seriesDetail(
                resolvedSeriesId
              )
            : null,
          seriesBookCount: matchedSeries?.bookCount ?? 0,
          seriesMissingCount: 1,
          trackedBookId: tb.id,
          createdAt: tb.createdAt ?? null,
          missing: missingItem,
        };
        if (missingItem.isUpcoming) {
          upcomingItems.push(entry);
          indexEntry(upcomingItems, upcomingItems.length - 1);
        } else {
          missingItems.push(entry);
          indexEntry(missingItems, missingItems.length - 1);
        }
      }
    }

    upcomingItems.sort((a, b) => {
      const da = a.missing.publishedDate ?? '9999-12-31';
      const db = b.missing.publishedDate ?? '9999-12-31';
      if (da !== db) return da.localeCompare(db);
      return a.missing.title.localeCompare(b.missing.title);
    });

    const monitoredEntries = [...missingItems, ...upcomingItems].filter(
      (entry) => !entry.missing.isUnmonitored
    );

    return {
      seriesMissingReleasedCounts: counts,
      seriesUpcomingReleaseDates: upcomingDates,
      allMissingReleasedBooks: missingItems,
      allUpcomingBooks: upcomingItems,
      allMonitoredMissingEntries: monitoredEntries,
      totalUnmonitoredMissingCount: unmonitoredTotal,
    };
  }, [
    seriesList,
    trackedBooks,
    stableCatalogBooks,
    audibleRegion,
    customSearchLinks,
    libraryId,
    resolveSeriesLibraryId,
    unmonitoredKeys,
    includeUnmonitoredInPool,
  ]);

  // URL-synced filters & sort
  const typeParam = effectiveSearchParams.get('type');
  const selectedType: LibraryTypeFilter = isValidLibraryTypeFilter(typeParam) ? typeParam : 'all';
  const formatParam = effectiveSearchParams.get('format');
  const selectedFormat: LibraryFormatFilter = isValidLibraryFormatFilter(formatParam)
    ? formatParam
    : 'all';
  const ratingParam = effectiveSearchParams.get('rating');
  const selectedRating: LibraryRatingFilter = isValidLibraryRatingFilter(ratingParam)
    ? ratingParam
    : '';
  const myRatingParam = effectiveSearchParams.get('myRating');
  const selectedMyRating: LibraryMyRatingFilter = isValidLibraryMyRatingFilter(myRatingParam)
    ? myRatingParam
    : '';
  const selectedAuthor = hideAuthorFilter ? '' : (effectiveSearchParams.get('author') ?? '');
  const selectedTag = effectiveSearchParams.get('tag') ?? '';
  const selectedGenre = effectiveSearchParams.get('genre') ?? '';
  const selectedNarrator = hideNarratorFilter ? '' : (effectiveSearchParams.get('narrator') ?? '');
  const matchParam = effectiveSearchParams.get('matched');
  const selectedMatch: LibraryMatchFilter =
    isAdmin && isValidLibraryMatchFilter(matchParam) ? matchParam : '';
  const organizationParam = effectiveSearchParams.get('organized');
  const selectedOrganization: LibraryOrganizationFilter =
    isAdmin && isValidLibraryOrganizationFilter(organizationParam) ? organizationParam : '';
  const fileMetaParam = effectiveSearchParams.get('file_meta');
  const selectedFileMetadata: LibraryFileMetadataFilter =
    isAdmin && isValidLibraryFileMetadataFilter(fileMetaParam) ? fileMetaParam : '';
  const codecParam = effectiveSearchParams.get('codec');
  const selectedCodecs = useMemo(
    () => (isAdmin ? parseLibraryCodecFilterParam(codecParam) : []),
    [codecParam, isAdmin]
  );
  const issueParam = effectiveSearchParams.get('issue');
  const selectedIssue: LibraryIssueFilter =
    isValidLibraryIssueFilter(issueParam) && (isAdmin || issueParam === 'recent_upcoming')
      ? issueParam
      : '';
  const filterParam = effectiveSearchParams.get('filter');
  const statusFilter: LibraryStatusFilter = isValidLibraryStatusFilter(filterParam)
    ? filterParam
    : 'all';

  const sortParam = effectiveSearchParams.get('sort');
  const dirParam = effectiveSearchParams.get('dir');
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
    // Empty URL after initial scope entry means default title/asc so Browser Back pops cleanly
    sort = 'title';
    sortDir = LIBRARY_SORT_DEFAULTS.title;
  }

  if (hideAuthorFilter && (sort === 'author' || sort === 'author_last_first')) {
    sort = 'title';
    sortDir = explicitDir ?? LIBRARY_SORT_DEFAULTS.title;
  }

  // Sync restored persisted library filters/sort into the URL on initial entry for a scope;
  // on subsequent searchParams changes (including Back/POP), keep persisted filters in sync
  // without clobbering saved sort preferences on unsorted in-app navigations.
  useEffect(() => {
    const isInitialScope = restoredScopeRef.current !== scopeKey;
    restoredScopeRef.current = scopeKey;
    if (effectiveSearchParams !== searchParams) {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(effectiveSearchParams);
          if (!prev.has('groupSeries')) {
            next.delete('groupSeries');
          }
          return next;
        },
        { replace: true }
      );
      return;
    }
    if (!isInitialScope && persistFilters) {
      savePersistedLibraryFilters(
        libraryId,
        extractLibraryFiltersFromSearchParams(searchParams, isAdmin)
      );
    }
  }, [
    effectiveSearchParams,
    isAdmin,
    libraryId,
    persistFilters,
    scopeKey,
    searchParams,
    setSearchParams,
  ]);

  const updateQueryParams = useCallback(
    (updates: Record<string, string | null>) => {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        let hasFilterKey = false;
        for (const [key, value] of Object.entries(updates)) {
          if (
            !value ||
            ((key === 'filter' || key === 'type' || key === 'format') && value === 'all')
          ) {
            next.delete(key);
          } else {
            next.set(key, value);
          }
          if (isLibraryFilterQueryKey(key)) {
            hasFilterKey = true;
          }
        }
        if (persistFilters && hasFilterKey) {
          savePersistedLibraryFilters(
            libraryId,
            extractLibraryFiltersFromSearchParams(next, isAdmin)
          );
        }
        return next;
      });
    },
    [isAdmin, libraryId, persistFilters, setSearchParams]
  );

  const updateQueryParam = useCallback(
    (key: string, value: string | null) => {
      updateQueryParams({ [key]: value });
    },
    [updateQueryParams]
  );

  const toggleCodecFilter = useCallback(
    (codec: string) => {
      const normalized = normalizeLibraryCodecKey(codec);
      const nextCodecs = selectedCodecs.includes(normalized)
        ? selectedCodecs.filter((c) => c !== normalized)
        : [...selectedCodecs, normalized];
      updateQueryParam('codec', formatLibraryCodecFilterParam(nextCodecs));
    },
    [selectedCodecs, updateQueryParam]
  );

  const clearCodecFilters = useCallback(() => {
    updateQueryParam('codec', null);
  }, [updateQueryParam]);

  const applyExclusiveManageFilters = useCallback(
    (updates: Record<string, string>) => {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.delete('filter');
        next.delete('q');
        for (const key of SECONDARY_FILTER_QUERY_KEYS) {
          next.delete(key);
        }
        for (const [key, value] of Object.entries(updates)) {
          next.set(key, value);
        }
        if (persistFilters) {
          savePersistedLibraryFilters(
            libraryId,
            extractLibraryFiltersFromSearchParams(next, isAdmin)
          );
        }
        return next;
      });
    },
    [isAdmin, libraryId, persistFilters, setSearchParams]
  );

  const handleClearSecondaryFilters = useCallback(() => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      for (const key of SECONDARY_FILTER_QUERY_KEYS) {
        next.delete(key);
      }
      if (persistFilters) {
        savePersistedLibraryFilters(
          libraryId,
          extractLibraryFiltersFromSearchParams(next, isAdmin)
        );
      }
      return next;
    });
  }, [isAdmin, libraryId, persistFilters, setSearchParams]);

  const clearAllFilters = useCallback(() => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('filter');
      for (const key of SECONDARY_FILTER_QUERY_KEYS) {
        next.delete(key);
      }
      if (persistFilters) {
        savePersistedLibraryFilters(
          libraryId,
          extractLibraryFiltersFromSearchParams(next, isAdmin)
        );
      }
      return next;
    });
  }, [isAdmin, libraryId, persistFilters, setSearchParams]);

  const handleSortChange = useCallback(
    (nextSort: LibrarySort, nextDir: SortDirection) => {
      setSavedSort(nextSort);
      setSavedSortDir(nextDir);
      try {
        localStorage.setItem(sortFieldStorageKey, nextSort);
        localStorage.setItem(sortDirStorageKey, nextDir);
      } catch {
        // ignore storage errors
      }

      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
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
        return next;
      });
    },
    [setSearchParams, sortDirStorageKey, sortFieldStorageKey]
  );

  const handleColumnSort = useCallback(
    (field: LibrarySort) => {
      const effectiveField =
        field === 'author' && sort === 'author_last_first' ? 'author_last_first' : field;
      if (sort === effectiveField) {
        handleSortChange(effectiveField, sortDir === 'asc' ? 'desc' : 'asc');
      } else {
        handleSortChange(effectiveField, LIBRARY_SORT_DEFAULTS[effectiveField]);
      }
    },
    [handleSortChange, sort, sortDir]
  );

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
    formatOptions,
    ratingOptions,
    myRatingOptions,
    authorOptions,
    authorIdByName,
    genreOptions,
    tagOptions,
    narratorOptions,
    matchOptions,
    organizationOptions,
    fileMetadataOptions,
    uncheckedFileMetadataCount,
    codecOptions,
    issueOptions,
  } = useMemo(() => {
    const authorMap = new Map<string, { label: string; count: number }>();
    const authorIds = new Map<string, string>();
    const genreMap = new Map<string, { label: string; count: number }>();
    const tagMap = new Map<string, { label: string; count: number }>();
    const narratorMap = new Map<string, { label: string; count: number }>();
    const codecMap = new Map<string, number>();
    const distinctSeriesKeys = new Set<string>();
    let standaloneCount = 0;
    const ratingCounts: Record<Exclude<LibraryRatingFilter, ''>, number> = {
      '4.5_plus': 0,
      '4_plus': 0,
      '3.5_plus': 0,
      '3_plus': 0,
      below_3: 0,
      unrated: 0,
    };
    const myRatingCounts: Record<Exclude<LibraryMyRatingFilter, ''>, number> = {
      rated: 0,
      unrated: 0,
      has_review: 0,
      '5': 0,
      '4_plus': 0,
      '3_plus': 0,
      '2_plus': 0,
      '1_plus': 0,
    };
    let matchedCount = 0;
    let unmatchedCount = 0;
    let organizedCount = 0;
    let unorganizedCount = 0;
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

    for (const b of stableCatalogBooks) {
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
      else if (b.isOrganized === false) unorganizedCount++;
      if (bookSupportsEmbeddedFileMetadata(b)) {
        if (b.fileMetadataSynced === false) fileMetaOutOfSyncCount++;
        else if (b.fileMetadataSynced === true) fileMetaInSyncCount++;
        else fileMetaUncheckedCount++;
      }
      const codecKey = normalizeLibraryCodecKey(b.audioCodec);
      codecMap.set(codecKey, (codecMap.get(codecKey) ?? 0) + 1);
      if (!b.hasCover) missingCover++;
      if (!b.asin) noAsin++;
      if (b.seriesList.length === 0 && !b.series?.trim()) noSeries++;
      if (b.narrators.length === 0 && !b.narrator?.trim()) noNarrator++;
      if (b.genres.length === 0) noGenres++;
      if ((b.chapterCount ?? 0) === 0) noChapters++;
      for (const bucket of LIBRARY_RATING_ORDER) {
        if (matchesBookRatingFilter(b, bucket)) ratingCounts[bucket]++;
      }
      for (const bucket of LIBRARY_MY_RATING_ORDER) {
        if (matchesBookMyRatingFilter(b, bucket)) myRatingCounts[bucket]++;
      }
    }

    if (showMissingInLibrary) {
      const missingSeriesIdsWithEntries = new Set<string>();
      for (const entry of allMonitoredMissingEntries) {
        if (entry.seriesId) missingSeriesIdsWithEntries.add(entry.seriesId);
      }

      for (const s of seriesList) {
        if (!s.tracked || s.bookCount > 0) continue;
        distinctSeriesKeys.add(s.id);
        if (missingSeriesIdsWithEntries.has(s.id)) continue;
        const hintAuthor = s.trackedAuthorHint?.trim();
        if (hintAuthor) {
          const key = hintAuthor.toLowerCase();
          const existing = authorMap.get(key);
          if (existing) existing.count++;
          else authorMap.set(key, { label: hintAuthor, count: 1 });
        }
      }

      const seenMissingRatingAsins = new Set<string>();
      for (const entry of allMonitoredMissingEntries) {
        if (!entry.seriesId && !entry.seriesName) {
          standaloneCount++;
        }
        const asinKey = entry.missing.asin?.trim().toUpperCase();
        if (!asinKey || !seenMissingRatingAsins.has(asinKey)) {
          if (asinKey) seenMissingRatingAsins.add(asinKey);
          for (const bucket of LIBRARY_RATING_ORDER) {
            if (matchesBookRatingFilter({ rating: entry.missing.rating }, bucket)) {
              ratingCounts[bucket]++;
            }
          }
        }
        const seenA = new Set<string>();
        const authorNames = (entry.missing.authorLabel ?? '')
          .split(/,\s*/)
          .map((a) => a.trim())
          .filter(Boolean);
        for (const a of authorNames) {
          const key = a.toLowerCase();
          if (!key || seenA.has(key)) continue;
          seenA.add(key);
          const existing = authorMap.get(key);
          if (existing) existing.count++;
          else authorMap.set(key, { label: a, count: 1 });
        }

        const seenN = new Set<string>();
        for (const n of entry.missing.narrators ?? []) {
          const cleaned = n.trim();
          const key = cleaned.toLowerCase();
          if (!key || seenN.has(key)) continue;
          seenN.add(key);
          const existing = narratorMap.get(key);
          if (existing) existing.count++;
          else narratorMap.set(key, { label: cleaned, count: 1 });
        }
      }
    }

    const toSortedList = (m: Map<string, { label: string; count: number }>): FilterOptionCount[] =>
      Array.from(m.values())
        .map((v) => ({ value: v.label, label: v.label, count: v.count }))
        .sort((a, b) => naturalCompare(a.label, b.label));

    const formatCounts: Record<Exclude<LibraryFormatFilter, 'all'>, number> = {
      audio: 0,
      ebook: 0,
      hybrid: 0,
      ebook_only: 0,
      audio_only: 0,
    };
    for (const b of stableCatalogBooks) {
      if (matchesBookFormatFilter(b, 'audio')) formatCounts.audio++;
      if (matchesBookFormatFilter(b, 'ebook')) formatCounts.ebook++;
      if (matchesBookFormatFilter(b, 'hybrid')) formatCounts.hybrid++;
      if (matchesBookFormatFilter(b, 'ebook_only')) formatCounts.ebook_only++;
      if (matchesBookFormatFilter(b, 'audio_only')) formatCounts.audio_only++;
    }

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
      formatOptions: (['audio', 'ebook', 'hybrid', 'ebook_only', 'audio_only'] as const)
        .filter((value) => formatCounts[value] > 0)
        .map((value) => ({
          value,
          label: LIBRARY_FORMAT_LABELS[value],
          count: formatCounts[value],
        })),
      ratingOptions: LIBRARY_RATING_ORDER.map((value) => ({
        value,
        label: LIBRARY_RATING_LABELS[value],
        count: ratingCounts[value],
      })),
      myRatingOptions: LIBRARY_MY_RATING_ORDER.map((value) => ({
        value,
        label: LIBRARY_MY_RATING_LABELS[value],
        count: myRatingCounts[value],
      })),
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
      codecOptions: Array.from(codecMap.entries())
        .map(([value, count]) => ({
          value,
          label: formatAudioCodecLabel(value),
          count,
        }))
        .sort((a, b) => {
          if (a.value === 'unknown' && b.value !== 'unknown') return 1;
          if (b.value === 'unknown' && a.value !== 'unknown') return -1;
          if (b.count !== a.count) return b.count - a.count;
          return naturalCompare(a.label, b.label);
        }),
      issueOptions: [
        {
          value: 'missing_released' as const,
          label: LIBRARY_ISSUE_LABELS.missing_released,
          count: showUnmonitoredMissing
            ? allMissingReleasedBooks.length
            : allMissingReleasedBooks.filter((e) => !e.missing.isUnmonitored).length,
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
    stableCatalogBooks,
    allMissingReleasedBooks,
    showUnmonitoredMissing,
    allMonitoredMissingEntries,
    seriesIssueSets,
    seriesList,
    showMissingInLibrary,
  ]);

  const selectedAuthorId = selectedAuthor
    ? (authorIdByName.get(selectedAuthor.trim().toLowerCase()) ?? null)
    : null;

  const deferredSearch = useDeferredValue(search);
  const isShowingRecentUpcoming = selectedIssue === 'recent_upcoming';
  const isShowingMissingBooks = selectedIssue === 'missing_released';
  const activeMissingPool = allMissingReleasedBooks;

  const ratingPrior = useMemo(
    () => computeRatingSortPrior(stableCatalogBooks),
    [stableCatalogBooks]
  );

  const userRatingPrior = useMemo(
    () => computeUserRatingSortPrior(stableCatalogBooks),
    [stableCatalogBooks]
  );

  const filteredMissingBooks = useMemo(() => {
    if (!isShowingMissingBooks) return [];
    const searchTokens = tokenizeSearchQuery(deferredSearch);
    const targetAuthor = selectedAuthor.trim().toLowerCase();
    const targetNarrator = selectedNarrator.trim().toLowerCase();

    const list = activeMissingPool.filter((entry) => {
      if (targetAuthor) {
        const authors = (entry.missing.authorLabel ?? '')
          .split(/,\s*/)
          .map((a) => a.trim().toLowerCase())
          .filter(Boolean);
        if (!authors.includes(targetAuthor)) return false;
      }
      if (targetNarrator) {
        const narrators = entry.missing.narrators ?? [];
        if (!narrators.some((n) => n.trim().toLowerCase() === targetNarrator)) return false;
      }
      if (
        selectedRating &&
        !matchesBookRatingFilter({ rating: entry.missing.rating }, selectedRating)
      ) {
        return false;
      }
      if (searchTokens.length === 0) return true;
      const narratorsStr = (entry.missing.narrators ?? []).join(' ');
      const haystack = normalizeSearchText(
        `${entry.missing.title} ${entry.missing.authorLabel ?? ''} ${entry.seriesName ?? ''} ${entry.missing.asin ?? ''} ${narratorsStr}`
      );
      return matchesAllSearchTokens(haystack, searchTokens);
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
        const pubA = normalizeMissingPublishedSortKey(
          a.missing.publishedDate,
          a.missing.publishedYear
        );
        const pubB = normalizeMissingPublishedSortKey(
          b.missing.publishedDate,
          b.missing.publishedYear
        );
        if (pubA == null && pubB == null) return naturalCompare(a.missing.title, b.missing.title);
        if (pubA == null) return 1;
        if (pubB == null) return -1;
        const cmp = pubA.localeCompare(pubB);
        if (cmp !== 0) return cmp * mult;
      } else if (sort === 'duration') {
        const dA = a.missing.durationSec ?? 0;
        const dB = b.missing.durationSec ?? 0;
        if (dA !== dB) return (dA - dB) * mult;
      } else if (sort === 'rating') {
        const cmp = compareBayesianRatings(
          getBookRatingValue({ rating: a.missing.rating ?? null }),
          a.missing.ratingCount,
          getBookRatingValue({ rating: b.missing.rating ?? null }),
          b.missing.ratingCount,
          sortDir,
          ratingPrior
        );
        if (cmp !== 0) return cmp;
      } else if (sort === 'recent') {
        const cA = a.createdAt ?? '';
        const cB = b.createdAt ?? '';
        if (cA !== cB) return cA.localeCompare(cB) * mult;
      } else if (sort === 'series_books' || sort === 'missing_released') {
        if (a.seriesMissingCount !== b.seriesMissingCount) {
          return (a.seriesMissingCount - b.seriesMissingCount) * mult;
        }
      }

      const seriesCmp = naturalCompare(a.seriesName ?? '', b.seriesName ?? '');
      if (seriesCmp !== 0) return seriesCmp;
      if (a.missing.sequenceSort !== b.missing.sequenceSort) {
        return a.missing.sequenceSort - b.missing.sequenceSort;
      }
      return naturalCompare(a.missing.title, b.missing.title);
    });

    return list;
  }, [
    isShowingMissingBooks,
    activeMissingPool,
    deferredSearch,
    selectedAuthor,
    selectedNarrator,
    selectedRating,
    sort,
    sortDir,
    ratingPrior,
  ]);

  // Base-filtered catalog books (everything except status pill, independent of 30s progress ticks)
  const baseFilteredCatalogBooks = useMemo(() => {
    const searchTokens = tokenizeSearchQuery(deferredSearch);
    const targetAuthor = selectedAuthor.trim().toLowerCase();
    const targetTag = selectedTag.trim().toLowerCase();
    const targetGenre = selectedGenre.trim().toLowerCase();
    const targetNarrator = selectedNarrator.trim().toLowerCase();

    return stableCatalogBooks.filter((b) => {
      if (selectedType !== 'all') {
        const hasSeries = Boolean(getBookPrimarySeries(b).name);
        if (selectedType === 'series' && !hasSeries) return false;
        if (selectedType === 'standalone' && hasSeries) return false;
      }
      if (selectedFormat !== 'all' && !matchesBookFormatFilter(b, selectedFormat)) {
        return false;
      }
      if (selectedRating && !matchesBookRatingFilter(b, selectedRating)) {
        return false;
      }
      if (selectedMyRating && !matchesBookMyRatingFilter(b, selectedMyRating)) {
        return false;
      }
      if (targetAuthor) {
        const matchesRel = b.authors.some((a) => a.name.trim().toLowerCase() === targetAuthor);
        const matchesLegacy = (b.author ?? '').trim().toLowerCase() === targetAuthor;
        if (!matchesRel && !matchesLegacy) return false;
      }
      if (targetTag && !b.tags.some((t) => t.trim().toLowerCase() === targetTag)) {
        return false;
      }
      if (targetGenre && !b.genres.some((g) => g.trim().toLowerCase() === targetGenre)) {
        return false;
      }
      if (targetNarrator) {
        const matchesRel = b.narrators.some((n) => n.name.trim().toLowerCase() === targetNarrator);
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
      if (selectedCodecs.length > 0 && !matchesBookCodecFilter(b, selectedCodecs)) {
        return false;
      }
      if (
        selectedIssue &&
        !matchesBookIssue(b, selectedIssue, seriesMissingReleasedCounts, seriesIssueSets)
      ) {
        return false;
      }

      if (searchTokens.length === 0) return true;
      const seriesNames = b.seriesList.map((s) => s.name).join(' ');
      const haystack = normalizeSearchText(
        `${b.title} ${b.subtitle ?? ''} ${b.author ?? ''} ${b.narrator ?? ''} ${b.publisher ?? ''} ${b.series ?? ''} ${seriesNames} ${b.genres.join(' ')} ${b.tags.join(' ')} ${b.asin ?? ''} ${b.isbn ?? ''}`
      );
      return matchesAllSearchTokens(haystack, searchTokens);
    });
  }, [
    stableCatalogBooks,
    deferredSearch,
    selectedAuthor,
    selectedCodecs,
    selectedFileMetadata,
    selectedGenre,
    selectedIssue,
    selectedMatch,
    selectedNarrator,
    selectedOrganization,
    selectedMyRating,
    selectedRating,
    selectedTag,
    selectedType,
    selectedFormat,
    seriesIssueSets,
    seriesMissingReleasedCounts,
  ]);

  const liveBookById = useMemo(() => {
    if (books === stableCatalogBooks) return null;
    const map = new Map<string, BookSummary>();
    for (const b of books) {
      map.set(b.id, b);
    }
    return map;
  }, [books, stableCatalogBooks]);

  // Base-filtered books with live progress attached for status counts and cards
  const baseFilteredBooks = useMemo(() => {
    if (!liveBookById) return baseFilteredCatalogBooks;
    return baseFilteredCatalogBooks.map((b) => liveBookById.get(b.id) ?? b);
  }, [baseFilteredCatalogBooks, liveBookById]);

  const upNextBookIds = useMemo(() => {
    const bookById = liveBookById ?? new Map(books.map((b) => [b.id, b]));
    const items = computeUpNextInSeries(seriesList, bookById);
    return new Set(items.map((item) => item.book.id));
  }, [books, liveBookById, seriesList]);

  const { statusCounts, statusFilteredBooks, statusFilteredIdSet } = useMemo(() => {
    let inProgress = 0;
    let upNext = 0;
    let unread = 0;
    let finished = 0;
    const filtered: BookSummary[] = [];
    const filteredIds = statusFilter === 'all' ? null : new Set<string>();

    for (const b of baseFilteredBooks) {
      const isFin = isBookFinished(b);
      const isInProg = !isFin && isBookInProgress(b);
      const isUpNext = upNextBookIds.has(b.id);
      if (isUpNext) {
        upNext++;
      }
      if (isFin) {
        finished++;
        if (statusFilter === 'all' || statusFilter === 'finished') {
          filtered.push(b);
          filteredIds?.add(b.id);
        }
      } else if (isInProg) {
        inProgress++;
        if (statusFilter === 'all' || statusFilter === 'in_progress') {
          filtered.push(b);
          filteredIds?.add(b.id);
        }
      } else {
        unread++;
        if (
          statusFilter === 'all' ||
          statusFilter === 'unread' ||
          (statusFilter === 'up_next' && isUpNext)
        ) {
          filtered.push(b);
          filteredIds?.add(b.id);
        }
      }
    }
    return {
      statusCounts: {
        all: baseFilteredBooks.length,
        inProgress,
        upNext,
        unread,
        finished,
      },
      statusFilteredBooks: statusFilter === 'all' ? baseFilteredBooks : filtered,
      statusFilteredIdSet: filteredIds,
    };
  }, [baseFilteredBooks, statusFilter, upNextBookIds]);

  const catalogSeriesBookCounts = useMemo(
    () => buildSeriesBookCountMap(baseFilteredCatalogBooks),
    [baseFilteredCatalogBooks]
  );

  const seriesBookCounts = useMemo(
    () =>
      statusFilter === 'all'
        ? catalogSeriesBookCounts
        : buildSeriesBookCountMap(statusFilteredBooks),
    [catalogSeriesBookCounts, statusFilter, statusFilteredBooks]
  );

  const isProgressSort = sort === 'progress' || sort === 'last_played';
  const canUseCatalogSort = !isProgressSort && (statusFilter === 'all' || sort !== 'series_books');

  const sortedBaseCatalogBooks = useMemo(() => {
    if (!canUseCatalogSort) return null;
    const list = [...baseFilteredCatalogBooks];
    list.sort((a, b) =>
      compareBooks(
        a,
        b,
        sort,
        sortDir,
        catalogSeriesBookCounts,
        seriesMissingReleasedCounts,
        seriesUpcomingReleaseDates,
        ratingPrior
      )
    );
    return list;
  }, [
    canUseCatalogSort,
    baseFilteredCatalogBooks,
    catalogSeriesBookCounts,
    ratingPrior,
    seriesMissingReleasedCounts,
    seriesUpcomingReleaseDates,
    sort,
    sortDir,
  ]);

  const filteredBooks = useMemo(() => {
    if (sortedBaseCatalogBooks) {
      if (statusFilter === 'all') {
        if (!liveBookById) return sortedBaseCatalogBooks;
        return sortedBaseCatalogBooks.map((b) => liveBookById.get(b.id) ?? b);
      }
      const next: BookSummary[] = [];
      for (const b of sortedBaseCatalogBooks) {
        if (statusFilteredIdSet?.has(b.id)) {
          next.push(liveBookById ? (liveBookById.get(b.id) ?? b) : b);
        }
      }
      return next;
    }

    const list = [...statusFilteredBooks];
    list.sort((a, b) =>
      compareBooks(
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
    return list;
  }, [
    liveBookById,
    ratingPrior,
    seriesBookCounts,
    seriesMissingReleasedCounts,
    seriesUpcomingReleaseDates,
    sort,
    sortDir,
    sortedBaseCatalogBooks,
    statusFilter,
    statusFilteredBooks,
    statusFilteredIdSet,
  ]);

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
    if (showMissingInLibrary) {
      if (seriesList.some((s) => s.tracked && s.bookCount === 0)) return true;
      if (allMonitoredMissingEntries.some((entry) => Boolean(entry.seriesId))) return true;
    }
    const counts = new Map<string, number>();
    for (const b of stableCatalogBooks) {
      const primary = getBookPrimarySeries(b);
      if (!primary.name) continue;
      const key = primary.id ?? primary.name.toLowerCase();
      const next = (counts.get(key) ?? 0) + 1;
      if (next >= 2) return true;
      counts.set(key, next);
    }
    for (const entry of authorMissingBooks) {
      if (!entry.seriesName) continue;
      const key =
        seriesIdByName.get(entry.seriesName.toLowerCase()) ?? entry.seriesName.toLowerCase();
      const next = (counts.get(key) ?? 0) + 1;
      if (next >= 2) return true;
      counts.set(key, next);
    }
    return false;
  }, [
    stableCatalogBooks,
    authorMissingBooks,
    seriesIdByName,
    showMissingInLibrary,
    seriesList,
    allMonitoredMissingEntries,
  ]);

  // Auto-expand collapsed series in List view when searching or triaging book-level filters
  const autoExpandListSeries = Boolean(
    deferredSearch.trim() ||
    selectedMatch ||
    selectedOrganization ||
    selectedFileMetadata ||
    selectedCodecs.length > 0 ||
    (selectedIssue &&
      selectedIssue !== 'missing_released' &&
      selectedIssue !== 'split_folders' &&
      selectedIssue !== 'sequence_gaps')
  );

  const { groupedMissingSeries, ungroupedMissingBooks } = useMemo(() => {
    if (!isShowingMissingBooks) {
      return { groupedMissingSeries: [], ungroupedMissingBooks: [] as MissingBookPoolEntry[] };
    }
    const seriesEntries: Array<
      MissingBookPoolEntry & { seriesId: string; seriesName: string; seriesHref: string }
    > = [];
    const ungrouped: MissingBookPoolEntry[] = [];
    for (const entry of filteredMissingBooks) {
      if (entry.seriesId && entry.seriesName && entry.seriesHref) {
        seriesEntries.push({
          ...entry,
          seriesId: entry.seriesId,
          seriesName: entry.seriesName,
          seriesHref: entry.seriesHref,
        });
      } else {
        ungrouped.push(entry);
      }
    }
    return {
      groupedMissingSeries: groupAndSortMissingBooksBySeries(
        seriesEntries,
        books,
        sort,
        sortDir,
        ratingPrior
      ),
      ungroupedMissingBooks: ungrouped,
    };
  }, [isShowingMissingBooks, filteredMissingBooks, books, sort, sortDir, ratingPrior]);

  const sortOptions = useMemo(() => {
    const base = hideAuthorFilter
      ? LIBRARY_SORT_OPTIONS.filter((o) => o.value !== 'author' && o.value !== 'author_last_first')
      : LIBRARY_SORT_OPTIONS;
    if (!isShowingMissingBooks) return base;
    return base.map((o) => {
      if (o.value === 'series_books') {
        return { ...o, label: 'Missing Books' };
      }
      return o;
    });
  }, [hideAuthorFilter, isShowingMissingBooks]);

  const hasSecondaryFilters = Boolean(
    selectedType !== 'all' ||
    selectedFormat !== 'all' ||
    selectedRating ||
    selectedMyRating ||
    selectedAuthor ||
    selectedGenre ||
    selectedTag ||
    selectedNarrator ||
    selectedMatch ||
    selectedOrganization ||
    selectedFileMetadata ||
    selectedCodecs.length > 0 ||
    selectedIssue
  );
  const isFiltered =
    statusFilter !== 'all' || hasSecondaryFilters || deferredSearch.trim().length > 0;

  const statusPills = useMemo<Array<{ key: LibraryStatusFilter; label: string; count: number }>>(
    () => [
      { key: 'all', label: 'All', count: statusCounts.all },
      ...(statusCounts.inProgress > 0 || statusFilter === 'in_progress'
        ? [{ key: 'in_progress' as const, label: 'In Progress', count: statusCounts.inProgress }]
        : []),
      ...(statusCounts.upNext > 0 || statusFilter === 'up_next'
        ? [{ key: 'up_next' as const, label: 'Up Next', count: statusCounts.upNext }]
        : []),
      { key: 'unread', label: 'Unread', count: statusCounts.unread },
      ...(statusCounts.finished > 0 || statusFilter === 'finished'
        ? [{ key: 'finished' as const, label: 'Finished', count: statusCounts.finished }]
        : []),
    ],
    [
      statusCounts.all,
      statusCounts.finished,
      statusCounts.inProgress,
      statusCounts.unread,
      statusCounts.upNext,
      statusFilter,
    ]
  );

  return {
    // Missing & upcoming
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
    // URL-synced filters & sort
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
    // Query param actions
    updateQueryParam,
    updateQueryParams,
    toggleCodecFilter,
    clearCodecFilters,
    applyExclusiveManageFilters,
    handleClearSecondaryFilters,
    clearAllFilters,
    handleSortChange,
    handleColumnSort,
    deferredSearch,
    // Facet options & counts
    seriesIssueSets,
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
    // Filtered book lists & totals
    baseFilteredBooks,
    upNextBookIds,
    statusPills,
    ratingPrior,
    userRatingPrior,
    seriesBookCounts,
    filteredBooks,
    totalVisibleDurationSec,
    totalVisibleSizeBytes,
    // Series helpers & flags
    seriesIdByName,
    hasCollapsibleSeries,
    autoExpandListSeries,
    hasSecondaryFilters,
    isFiltered,
  };
}

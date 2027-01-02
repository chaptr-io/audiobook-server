import { useDeferredValue, useMemo } from 'react';
import type { libraryPaths } from '../../lib/library-routes';
import type { AuthorMissingBookEntry } from '../../lib/series-missing';
import { buildSeriesBookCountMap } from '../../lib/sort';
import type {
  AudibleRegion,
  BookSummary,
  CustomSearchLink,
  SeriesSummary,
  TrackedBookSummary,
} from '../../types/api';
import {
  computeAutoExpandListSeries,
  computeHasCollapsibleSeries,
  computeLibraryRatingPriors,
  computeLibrarySortOptions,
  computeSeriesIdByName,
  computeStatusFilteredBooks,
  computeStatusPills,
  computeUpNextBookIds,
  computeVisibleTotals,
  filterAndSortMissingBooks,
  filterCatalogBooks,
  groupMissingEntries,
  mergeSortedCatalogWithLiveBooks,
  sortCatalogBooks,
} from './library-book-pipeline';
import {
  computeLibraryFacetOptions,
  computeMissingBookPool,
  computeSeriesIssueSets,
  type MissingBookPoolEntry,
} from './library-series-issues';
import { useLibraryFilterParams } from './useLibraryFilterParams';

export type { MissingBookPoolEntry };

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
const EMPTY_GROUPED_MISSING = {
  groupedMissingSeries: [],
  ungroupedMissingBooks: [] as MissingBookPoolEntry[],
};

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
  const params = useLibraryFilterParams({
    libraryId,
    isAdmin,
    persistFilters,
    hideAuthorFilter,
    hideNarratorFilter,
    storageKeyPrefix,
  });

  const includeUnmonitoredInPool =
    showUnmonitoredMissing || params.selectedIssue === 'recent_upcoming';

  const missingPool = useMemo(
    () =>
      computeMissingBookPool({
        seriesList,
        trackedBooks,
        catalogBooks: stableCatalogBooks,
        audibleRegion,
        customSearchLinks,
        libraryId,
        resolveSeriesLibraryId,
        unmonitoredKeys,
        includeUnmonitoredInPool,
      }),
    [
      seriesList,
      trackedBooks,
      stableCatalogBooks,
      audibleRegion,
      customSearchLinks,
      libraryId,
      resolveSeriesLibraryId,
      unmonitoredKeys,
      includeUnmonitoredInPool,
    ]
  );

  const seriesIssueSets = useMemo(() => computeSeriesIssueSets(seriesList), [seriesList]);

  const facets = useMemo(
    () =>
      computeLibraryFacetOptions({
        catalogBooks: stableCatalogBooks,
        allMissingReleasedBooks: missingPool.allMissingReleasedBooks,
        showUnmonitoredMissing,
        allMonitoredMissingEntries: missingPool.allMonitoredMissingEntries,
        seriesIssueSets,
        seriesList,
        showMissingInLibrary,
      }),
    [
      stableCatalogBooks,
      missingPool.allMissingReleasedBooks,
      showUnmonitoredMissing,
      missingPool.allMonitoredMissingEntries,
      seriesIssueSets,
      seriesList,
      showMissingInLibrary,
    ]
  );

  const selectedAuthorId = params.selectedAuthor
    ? (facets.authorIdByName.get(params.selectedAuthor.trim().toLowerCase()) ?? null)
    : null;

  const deferredSearch = useDeferredValue(search);
  const isShowingRecentUpcoming = params.selectedIssue === 'recent_upcoming';
  const isShowingMissingBooks = params.selectedIssue === 'missing_released';
  const activeMissingPool = missingPool.allMissingReleasedBooks;

  const { ratingPrior, userRatingPrior } = useMemo(
    () => computeLibraryRatingPriors(stableCatalogBooks),
    [stableCatalogBooks]
  );

  const filteredMissingBooks = useMemo(
    () =>
      isShowingMissingBooks
        ? filterAndSortMissingBooks({
            activeMissingPool,
            deferredSearch,
            selectedAuthor: params.selectedAuthor,
            selectedNarrator: params.selectedNarrator,
            selectedRating: params.selectedRating,
            sort: params.sort,
            sortDir: params.sortDir,
            ratingPrior,
          })
        : [],
    [
      isShowingMissingBooks,
      activeMissingPool,
      deferredSearch,
      params.selectedAuthor,
      params.selectedNarrator,
      params.selectedRating,
      params.sort,
      params.sortDir,
      ratingPrior,
    ]
  );

  const baseFilteredCatalogBooks = useMemo(
    () =>
      filterCatalogBooks({
        catalogBooks: stableCatalogBooks,
        deferredSearch,
        selectedType: params.selectedType,
        selectedFormat: params.selectedFormat,
        selectedRating: params.selectedRating,
        selectedMyRating: params.selectedMyRating,
        selectedAuthor: params.selectedAuthor,
        selectedTag: params.selectedTag,
        selectedGenre: params.selectedGenre,
        selectedNarrator: params.selectedNarrator,
        selectedMatch: params.selectedMatch,
        selectedOrganization: params.selectedOrganization,
        selectedFileMetadata: params.selectedFileMetadata,
        selectedCodecs: params.selectedCodecs,
        selectedIssue: params.selectedIssue,
        seriesMissingReleasedCounts: missingPool.seriesMissingReleasedCounts,
        seriesIssueSets,
      }),
    [
      stableCatalogBooks,
      deferredSearch,
      params.selectedAuthor,
      params.selectedCodecs,
      params.selectedFileMetadata,
      params.selectedGenre,
      params.selectedIssue,
      params.selectedMatch,
      params.selectedNarrator,
      params.selectedOrganization,
      params.selectedMyRating,
      params.selectedRating,
      params.selectedTag,
      params.selectedType,
      params.selectedFormat,
      seriesIssueSets,
      missingPool.seriesMissingReleasedCounts,
    ]
  );

  const liveBookById = useMemo(() => {
    if (books === stableCatalogBooks) return null;
    const map = new Map<string, BookSummary>();
    for (const b of books) map.set(b.id, b);
    return map;
  }, [books, stableCatalogBooks]);

  const baseFilteredBooks = useMemo(() => {
    if (!liveBookById) return baseFilteredCatalogBooks;
    return baseFilteredCatalogBooks.map((b) => liveBookById.get(b.id) ?? b);
  }, [baseFilteredCatalogBooks, liveBookById]);

  const upNextBookIds = useMemo(
    () => computeUpNextBookIds(seriesList, books, liveBookById),
    [books, liveBookById, seriesList]
  );

  const { statusCounts, statusFilteredBooks, statusFilteredIdSet } = useMemo(
    () => computeStatusFilteredBooks(baseFilteredBooks, params.statusFilter, upNextBookIds),
    [baseFilteredBooks, params.statusFilter, upNextBookIds]
  );

  const catalogSeriesBookCounts = useMemo(
    () => buildSeriesBookCountMap(baseFilteredCatalogBooks),
    [baseFilteredCatalogBooks]
  );

  const seriesBookCounts = useMemo(
    () =>
      params.statusFilter === 'all'
        ? catalogSeriesBookCounts
        : buildSeriesBookCountMap(statusFilteredBooks),
    [catalogSeriesBookCounts, params.statusFilter, statusFilteredBooks]
  );

  const isProgressSort = params.sort === 'progress' || params.sort === 'last_played';
  const canUseCatalogSort =
    !isProgressSort && (params.statusFilter === 'all' || params.sort !== 'series_books');

  const sortedBaseCatalogBooks = useMemo(
    () =>
      canUseCatalogSort
        ? sortCatalogBooks(
            baseFilteredCatalogBooks,
            params.sort,
            params.sortDir,
            catalogSeriesBookCounts,
            missingPool.seriesMissingReleasedCounts,
            missingPool.seriesUpcomingReleaseDates,
            ratingPrior
          )
        : null,
    [
      canUseCatalogSort,
      baseFilteredCatalogBooks,
      catalogSeriesBookCounts,
      ratingPrior,
      missingPool.seriesMissingReleasedCounts,
      missingPool.seriesUpcomingReleaseDates,
      params.sort,
      params.sortDir,
    ]
  );

  const filteredBooks = useMemo(
    () =>
      sortedBaseCatalogBooks
        ? mergeSortedCatalogWithLiveBooks(
            sortedBaseCatalogBooks,
            params.statusFilter,
            statusFilteredIdSet,
            liveBookById
          )
        : sortCatalogBooks(
            statusFilteredBooks,
            params.sort,
            params.sortDir,
            seriesBookCounts,
            missingPool.seriesMissingReleasedCounts,
            missingPool.seriesUpcomingReleaseDates,
            ratingPrior
          ),
    [
      liveBookById,
      ratingPrior,
      seriesBookCounts,
      missingPool.seriesMissingReleasedCounts,
      missingPool.seriesUpcomingReleaseDates,
      params.sort,
      params.sortDir,
      sortedBaseCatalogBooks,
      params.statusFilter,
      statusFilteredBooks,
      statusFilteredIdSet,
    ]
  );

  const { totalVisibleDurationSec, totalVisibleSizeBytes } = useMemo(
    () => computeVisibleTotals(filteredBooks),
    [filteredBooks]
  );

  const seriesIdByName = useMemo(() => computeSeriesIdByName(seriesList), [seriesList]);

  const hasCollapsibleSeries = useMemo(
    () =>
      computeHasCollapsibleSeries({
        catalogBooks: stableCatalogBooks,
        authorMissingBooks,
        seriesIdByName,
        showMissingInLibrary,
        seriesList,
        allMonitoredMissingEntries: missingPool.allMonitoredMissingEntries,
      }),
    [
      stableCatalogBooks,
      authorMissingBooks,
      seriesIdByName,
      showMissingInLibrary,
      seriesList,
      missingPool.allMonitoredMissingEntries,
    ]
  );

  const autoExpandListSeries = computeAutoExpandListSeries({
    deferredSearch,
    selectedMatch: params.selectedMatch,
    selectedOrganization: params.selectedOrganization,
    selectedFileMetadata: params.selectedFileMetadata,
    selectedCodecsCount: params.selectedCodecs.length,
    selectedIssue: params.selectedIssue,
  });

  const { groupedMissingSeries, ungroupedMissingBooks } = useMemo(
    () =>
      isShowingMissingBooks
        ? groupMissingEntries({
            filteredMissingBooks,
            books,
            sort: params.sort,
            sortDir: params.sortDir,
            ratingPrior,
          })
        : EMPTY_GROUPED_MISSING,
    [isShowingMissingBooks, filteredMissingBooks, books, params.sort, params.sortDir, ratingPrior]
  );

  const sortOptions = useMemo(
    () => computeLibrarySortOptions(hideAuthorFilter, isShowingMissingBooks),
    [hideAuthorFilter, isShowingMissingBooks]
  );

  const isFiltered =
    params.statusFilter !== 'all' || params.hasSecondaryFilters || deferredSearch.trim().length > 0;

  const statusPills = useMemo(
    () => computeStatusPills(statusCounts, params.statusFilter),
    [statusCounts, params.statusFilter]
  );

  return {
    ...missingPool,
    isShowingRecentUpcoming,
    isShowingMissingBooks,
    activeMissingPool,
    filteredMissingBooks,
    groupedMissingSeries,
    ungroupedMissingBooks,
    ...params,
    selectedAuthorId,
    sortOptions,
    deferredSearch,
    seriesIssueSets,
    typeOptions: facets.typeOptions,
    formatOptions: facets.formatOptions,
    ratingOptions: facets.ratingOptions,
    myRatingOptions: facets.myRatingOptions,
    authorOptions: facets.authorOptions,
    genreOptions: facets.genreOptions,
    tagOptions: facets.tagOptions,
    narratorOptions: facets.narratorOptions,
    matchOptions: facets.matchOptions,
    organizationOptions: facets.organizationOptions,
    fileMetadataOptions: facets.fileMetadataOptions,
    uncheckedFileMetadataCount: facets.uncheckedFileMetadataCount,
    codecOptions: facets.codecOptions,
    issueOptions: facets.issueOptions,
    baseFilteredBooks,
    upNextBookIds,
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
    isFiltered,
  };
}

import {
  matchesBookFileMetadataFilter,
  type LibraryFileMetadataFilter,
} from '../../lib/file-metadata-status';
import {
  groupAndSortMissingBooksBySeries,
  LIBRARY_SORT_OPTIONS,
  matchesBookIssue,
  normalizeMissingPublishedSortKey,
} from '../../lib/library-display';
import {
  type LibraryFormatFilter,
  type LibraryIssueFilter,
  type LibraryMyRatingFilter,
  type LibraryRatingFilter,
  type LibraryStatusFilter,
  type LibraryTypeFilter,
  matchesBookCodecFilter,
  matchesBookFormatFilter,
  matchesBookMyRatingFilter,
  matchesBookRatingFilter,
} from '../../lib/library-filters';
import { matchesBookMatchFilter, type LibraryMatchFilter } from '../../lib/match-sources';
import {
  matchesBookOrganizationFilter,
  type LibraryOrganizationFilter,
} from '../../lib/organization-status';
import { isBookFinished, isBookInProgress } from '../../lib/progress';
import type { AuthorMissingBookEntry } from '../../lib/series-missing';
import {
  compareBayesianRatings,
  compareBooks,
  computeRatingSortPrior,
  computeUserRatingSortPrior,
  getAuthorLastFirstKey,
  getBookPrimarySeries,
  getBookRatingValue,
  type LibrarySort,
  naturalCompare,
  type RatingSortPrior,
  type SortDirection,
} from '../../lib/sort';
import {
  matchesAllSearchTokens,
  normalizeSearchText,
  tokenizeSearchQuery,
} from '../../lib/text-search';
import { computeUpNextInSeries } from '../../lib/up-next';
import type { BookSummary, SeriesSummary } from '../../types/api';
import type { MissingBookPoolEntry, SeriesIssueSets } from './library-series-issues';

export interface FilterAndSortMissingBooksInput {
  activeMissingPool: MissingBookPoolEntry[];
  deferredSearch: string;
  selectedAuthor: string;
  selectedNarrator: string;
  selectedRating: LibraryRatingFilter;
  sort: LibrarySort;
  sortDir: SortDirection;
  ratingPrior: RatingSortPrior;
}

export function filterAndSortMissingBooks({
  activeMissingPool,
  deferredSearch,
  selectedAuthor,
  selectedNarrator,
  selectedRating,
  sort,
  sortDir,
  ratingPrior,
}: FilterAndSortMissingBooksInput): MissingBookPoolEntry[] {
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
}

export interface FilterCatalogBooksInput {
  catalogBooks: BookSummary[];
  deferredSearch: string;
  selectedType: LibraryTypeFilter;
  selectedFormat: LibraryFormatFilter;
  selectedRating: LibraryRatingFilter;
  selectedMyRating: LibraryMyRatingFilter;
  selectedAuthor: string;
  selectedTag: string;
  selectedGenre: string;
  selectedNarrator: string;
  selectedMatch: LibraryMatchFilter;
  selectedOrganization: LibraryOrganizationFilter;
  selectedFileMetadata: LibraryFileMetadataFilter;
  selectedCodecs: string[];
  selectedIssue: LibraryIssueFilter;
  seriesMissingReleasedCounts: Map<string, number>;
  seriesIssueSets: SeriesIssueSets;
}

export function filterCatalogBooks({
  catalogBooks,
  deferredSearch,
  selectedType,
  selectedFormat,
  selectedRating,
  selectedMyRating,
  selectedAuthor,
  selectedTag,
  selectedGenre,
  selectedNarrator,
  selectedMatch,
  selectedOrganization,
  selectedFileMetadata,
  selectedCodecs,
  selectedIssue,
  seriesMissingReleasedCounts,
  seriesIssueSets,
}: FilterCatalogBooksInput): BookSummary[] {
  const searchTokens = tokenizeSearchQuery(deferredSearch);
  const targetAuthor = selectedAuthor.trim().toLowerCase();
  const targetTag = selectedTag.trim().toLowerCase();
  const targetGenre = selectedGenre.trim().toLowerCase();
  const targetNarrator = selectedNarrator.trim().toLowerCase();

  return catalogBooks.filter((b) => {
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
}

export function computeUpNextBookIds(
  seriesList: SeriesSummary[],
  books: BookSummary[],
  liveBookById: Map<string, BookSummary> | null
): Set<string> {
  const bookById = liveBookById ?? new Map(books.map((b) => [b.id, b]));
  const items = computeUpNextInSeries(seriesList, bookById);
  return new Set(items.map((item) => item.book.id));
}

export interface LibraryStatusCounts {
  all: number;
  inProgress: number;
  upNext: number;
  unread: number;
  finished: number;
}

export interface StatusFilteredBooksResult {
  statusCounts: LibraryStatusCounts;
  statusFilteredBooks: BookSummary[];
  statusFilteredIdSet: Set<string> | null;
}

export function computeStatusFilteredBooks(
  baseFilteredBooks: BookSummary[],
  statusFilter: LibraryStatusFilter,
  upNextBookIds: Set<string>
): StatusFilteredBooksResult {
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
}

/** Wires shared Bayesian rating prior helpers from `lib/sort` for catalog rating sorts. */
export function computeLibraryRatingPriors(catalogBooks: BookSummary[]): {
  ratingPrior: RatingSortPrior;
  userRatingPrior: RatingSortPrior;
} {
  return {
    ratingPrior: computeRatingSortPrior(catalogBooks),
    userRatingPrior: computeUserRatingSortPrior(catalogBooks),
  };
}

export function sortCatalogBooks(
  books: BookSummary[],
  sort: LibrarySort,
  sortDir: SortDirection,
  seriesBookCounts: Map<string, number>,
  seriesMissingReleasedCounts: Map<string, number>,
  seriesUpcomingReleaseDates: Map<string, string>,
  ratingPrior: RatingSortPrior
): BookSummary[] {
  const list = [...books];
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
}

export function mergeSortedCatalogWithLiveBooks(
  sortedBaseCatalogBooks: BookSummary[],
  statusFilter: LibraryStatusFilter,
  statusFilteredIdSet: Set<string> | null,
  liveBookById: Map<string, BookSummary> | null
): BookSummary[] {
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

export function computeVisibleTotals(filteredBooks: BookSummary[]): {
  totalVisibleDurationSec: number;
  totalVisibleSizeBytes: number;
} {
  let durationSec = 0;
  let sizeBytes = 0;
  for (const b of filteredBooks) {
    durationSec += b.durationSec || 0;
    sizeBytes += b.sizeBytes || 0;
  }
  return { totalVisibleDurationSec: durationSec, totalVisibleSizeBytes: sizeBytes };
}

export function computeSeriesIdByName(seriesList: SeriesSummary[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const s of seriesList) {
    map.set(s.name.trim().toLowerCase(), s.id);
  }
  return map;
}

export interface HasCollapsibleSeriesInput {
  catalogBooks: BookSummary[];
  authorMissingBooks: AuthorMissingBookEntry[];
  seriesIdByName: Map<string, string>;
  showMissingInLibrary: boolean;
  seriesList: SeriesSummary[];
  allMonitoredMissingEntries: MissingBookPoolEntry[];
}

export function computeHasCollapsibleSeries({
  catalogBooks,
  authorMissingBooks,
  seriesIdByName,
  showMissingInLibrary,
  seriesList,
  allMonitoredMissingEntries,
}: HasCollapsibleSeriesInput): boolean {
  if (showMissingInLibrary) {
    if (seriesList.some((s) => s.tracked && s.bookCount === 0)) return true;
    if (allMonitoredMissingEntries.some((entry) => Boolean(entry.seriesId))) return true;
  }
  const counts = new Map<string, number>();
  for (const b of catalogBooks) {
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
}

export function computeAutoExpandListSeries(input: {
  deferredSearch: string;
  selectedMatch: LibraryMatchFilter;
  selectedOrganization: LibraryOrganizationFilter;
  selectedFileMetadata: LibraryFileMetadataFilter;
  selectedCodecsCount: number;
  selectedIssue: LibraryIssueFilter;
}): boolean {
  return Boolean(
    input.deferredSearch.trim() ||
    input.selectedMatch ||
    input.selectedOrganization ||
    input.selectedFileMetadata ||
    input.selectedCodecsCount > 0 ||
    (input.selectedIssue &&
      input.selectedIssue !== 'missing_released' &&
      input.selectedIssue !== 'split_folders' &&
      input.selectedIssue !== 'sequence_gaps')
  );
}

export interface GroupMissingEntriesInput {
  filteredMissingBooks: MissingBookPoolEntry[];
  books: BookSummary[];
  sort: LibrarySort;
  sortDir: SortDirection;
  ratingPrior: RatingSortPrior;
}

export function groupMissingEntries({
  filteredMissingBooks,
  books,
  sort,
  sortDir,
  ratingPrior,
}: GroupMissingEntriesInput) {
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
}

export function computeLibrarySortOptions(
  hideAuthorFilter: boolean,
  isShowingMissingBooks: boolean
) {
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
}

export function computeStatusPills(
  statusCounts: LibraryStatusCounts,
  statusFilter: LibraryStatusFilter
): Array<{ key: LibraryStatusFilter; label: string; count: number }> {
  return [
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
  ];
}

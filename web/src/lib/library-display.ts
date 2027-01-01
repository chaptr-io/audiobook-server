import type { AudibleMissingBook, BookSummary } from '../types/api';
import type { MissingSeriesBookItem } from './series-missing';
import {
  formatBytes,
  formatDuration,
  formatPublishedDate,
  formatRatingCount,
  formatRelativeTime,
  formatShortDate,
} from './format';

export { formatShortDate };
import type { LibraryIssueFilter, LibraryTypeFilter } from './library-filters';
import {
  getBookOverallPositionSec,
  getBookProgressPct,
  isBookFinished,
  isBookInProgress,
} from './progress';
import {
  compareBayesianRatings,
  compareBooks,
  compareProgressRatios,
  compareSeriesSequence,
  computeRatingSortPrior,
  computeUserRatingSortPrior,
  DEFAULT_RATING_SORT_PRIOR,
  DEFAULT_USER_RATING_SORT_PRIOR,
  getAuthorLastFirstKey,
  getBookLastPlayedKey,
  getBookPrimarySeries,
  getBookProgressRatio,
  getBookPublishedSortKey,
  getBookRatingValue,
  getBookSeriesKey,
  type LibrarySort,
  naturalCompare,
  type RatingSortPrior,
  type SortDirection,
  type SortDropdownOption,
} from './sort';

export const LIBRARY_SORT_OPTIONS: Array<SortDropdownOption<LibrarySort>> = [
  { value: 'title', label: 'Title', defaultDirection: 'asc' },
  { value: 'author', label: 'Author (First Last)', defaultDirection: 'asc' },
  { value: 'author_last_first', label: 'Author (Last, First)', defaultDirection: 'asc' },
  { value: 'series_books', label: 'Books in Series', defaultDirection: 'desc' },
  { value: 'rating', label: 'Rating', defaultDirection: 'desc' },
  { value: 'my_rating', label: 'My Rating', defaultDirection: 'desc' },
  { value: 'published', label: 'Publish Date', defaultDirection: 'desc' },
  { value: 'size', label: 'Size', defaultDirection: 'desc' },
  { value: 'duration', label: 'Length', defaultDirection: 'desc' },
  { value: 'progress', label: 'Progress', defaultDirection: 'desc' },
  { value: 'last_played', label: 'Last Played', defaultDirection: 'desc' },
  { value: 'recent', label: 'Added At', defaultDirection: 'desc' },
];

export const ALPHABET_KEYS = [
  '#',
  'A',
  'B',
  'C',
  'D',
  'E',
  'F',
  'G',
  'H',
  'I',
  'J',
  'K',
  'L',
  'M',
  'N',
  'O',
  'P',
  'Q',
  'R',
  'S',
  'T',
  'U',
  'V',
  'W',
  'X',
  'Y',
  'Z',
] as const;

export interface MissingBookEntry {
  kind: 'missing';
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

export interface CollapsedSeriesGroup {
  kind: 'series';
  key: string;
  seriesId: string | null;
  name: string;
  author: string | null;
  tracked?: boolean;
  books: BookSummary[];
  coverBooks?: SeriesCoverTile[];
  missingItems?: MissingBookEntry[];
  missingCount?: number;
  upcomingCount?: number;
  completedCount: number;
  totalDurationSec: number;
  totalSizeBytes: number;
  minCreatedAt: string;
  maxCreatedAt: string;
  minPublishedKey: string | null;
  maxPublishedKey: string | null;
  maxLastPlayedKey: string | null;
  avgRating: number | null;
  weightedRating?: number | null;
  totalRatingCount: number;
  avgUserRating?: number | null;
  userRatedCount?: number;
}

export interface SeriesCoverTile {
  id: string;
  title: string;
  coverUrl: string | null;
  author?: string | null;
  isMissing?: boolean;
}

export type CollapsibleMissingCoverInput =
  | AudibleMissingBook
  | {
      asin?: string | null;
      key?: string;
      title: string;
      coverUrl?: string | null;
      authors?: string[];
      authorLabel?: string | null;
      sequence?: string | null;
    };

export function buildCollapsedSeriesCoverBooks(
  ownedBooks: readonly BookSummary[],
  missingBooks?: readonly CollapsibleMissingCoverInput[] | null
): SeriesCoverTile[] | undefined {
  if (ownedBooks.length >= 4 || !missingBooks || missingBooks.length === 0) {
    return undefined;
  }

  const combined: Array<{
    tile: SeriesCoverTile;
    sequence: string | null;
  }> = [
    ...ownedBooks.map((book) => ({
      tile: {
        id: book.id,
        title: book.title,
        coverUrl: book.coverUrl,
        author: book.author,
      },
      sequence: getBookPrimarySeries(book).sequence,
    })),
    ...missingBooks.map((missing) => {
      const id = missing.asin
        ? `missing:${missing.asin}`
        : `missing:${'key' in missing && missing.key ? missing.key : missing.title}`;
      const author =
        missing.authors?.[0] ?? ('authorLabel' in missing ? (missing.authorLabel ?? null) : null);
      return {
        tile: {
          id,
          title: missing.title,
          coverUrl: missing.coverUrl ?? null,
          author,
          isMissing: true,
        },
        sequence: missing.sequence ?? null,
      };
    }),
  ];

  combined.sort((a, b) =>
    compareSeriesSequence(a.sequence, b.sequence, a.tile.title, b.tile.title)
  );
  return combined.slice(0, 4).map((entry) => entry.tile);
}

export interface SeriesRatedItem {
  rating?: number | null;
  ratingCount?: number | null;
}

export function computeSeriesRatingStats(
  books: readonly BookSummary[],
  missingBooks?: readonly SeriesRatedItem[] | null
): {
  avgRating: number | null;
  weightedRating: number | null;
  ratedCount: number;
  totalRatingCount: number;
  avgUserRating: number | null;
  userRatedCount: number;
} {
  let ratingSum = 0;
  let weightedSum = 0;
  let effectiveWeightSum = 0;
  let ratedCount = 0;
  let totalRatingCount = 0;
  let userRatingSum = 0;
  let userRatedCount = 0;
  const addRatedItem = (rating: number, rawCount: number | null | undefined) => {
    ratingSum += rating;
    ratedCount++;
    const count =
      typeof rawCount === 'number' && Number.isFinite(rawCount) && rawCount > 0 ? rawCount : 0;
    if (count > 0) {
      weightedSum += rating * count;
      effectiveWeightSum += count;
      totalRatingCount += count;
    } else {
      // Preserve rated items that lack a review count with minimal weight=1 so they
      // are not silently dropped when mixed with items that have ratingCount > 0.
      weightedSum += rating;
      effectiveWeightSum += 1;
    }
  };
  for (const book of books) {
    const rating = getBookRatingValue(book);
    if (rating !== null) {
      addRatedItem(rating, book.ratingCount);
    }
    if (
      typeof book.userRating === 'number' &&
      Number.isFinite(book.userRating) &&
      book.userRating > 0
    ) {
      userRatingSum += book.userRating;
      userRatedCount++;
    }
  }
  if (missingBooks) {
    for (const missing of missingBooks) {
      const rating = missing.rating;
      if (typeof rating === 'number' && Number.isFinite(rating) && rating > 0) {
        addRatedItem(rating, missing.ratingCount);
      }
    }
  }
  const avgRating = ratedCount > 0 ? ratingSum / ratedCount : null;
  const weightedRating =
    totalRatingCount > 0 && effectiveWeightSum > 0 ? weightedSum / effectiveWeightSum : avgRating;
  const avgUserRating = userRatedCount > 0 ? userRatingSum / userRatedCount : null;
  return {
    avgRating,
    weightedRating,
    ratedCount,
    totalRatingCount,
    avgUserRating,
    userRatedCount,
  };
}

export interface SingleBookEntry {
  kind: 'book';
  key: string;
  book: BookSummary;
}

export type LibraryDisplayEntry = SingleBookEntry | CollapsedSeriesGroup | MissingBookEntry;

export function getBookSortMetaLine(
  book: BookSummary,
  sort: LibrarySort,
  seriesBookCounts?: ReadonlyMap<string, number>,
  seriesMissingReleasedCounts?: ReadonlyMap<string, number>,
  _seriesUpcomingReleaseDates?: ReadonlyMap<string, string>
): string | null {
  if (sort === 'size') {
    return book.sizeBytes > 0 ? formatBytes(book.sizeBytes) : null;
  }
  if (sort === 'duration') {
    return book.durationSec > 0 ? formatDuration(book.durationSec) : null;
  }
  if (sort === 'progress') {
    const pct = getBookProgressPct(book);
    return pct > 0 ? `${pct}% complete` : null;
  }
  if (sort === 'rating') {
    const rating = getBookRatingValue(book);
    if (rating === null) return null;
    const count =
      typeof book.ratingCount === 'number' &&
      Number.isFinite(book.ratingCount) &&
      book.ratingCount > 0
        ? ` (${formatRatingCount(book.ratingCount)})`
        : '';
    return `★ ${rating.toFixed(1)}${count}`;
  }
  if (sort === 'my_rating') {
    const ur = book.userRating;
    if (typeof ur !== 'number' || !Number.isFinite(ur) || ur <= 0) return null;
    return `★ ${ur.toFixed(1)}`;
  }
  if (sort === 'published') {
    return formatPublishedDate(book.publishedDate, book.publishedYear);
  }
  if (sort === 'recent') {
    const label = formatShortDate(book.createdAt);
    return label ? `Added ${label}` : null;
  }
  if (sort === 'last_played') {
    const lastPlayed = getBookLastPlayedKey(book);
    if (!lastPlayed) return null;
    const rel = formatRelativeTime(lastPlayed);
    return rel ? `Played ${rel}` : null;
  }
  if (sort === 'series_books') {
    const series = getBookPrimarySeries(book);
    if (!series.name) return null;
    const key = series.id ?? `name:${series.name.toLowerCase()}`;
    const count = seriesBookCounts?.get(key) ?? 1;
    return `${series.name} · ${count} ${count === 1 ? 'book' : 'books'}`;
  }
  if (sort === 'missing_released') {
    const series = getBookPrimarySeries(book);
    if (!series.name) return null;
    const key = series.id ?? `name:${series.name.toLowerCase()}`;
    const missing = seriesMissingReleasedCounts?.get(key) ?? 0;
    if (missing <= 0) return null;
    return `${series.name} · ${missing} missing`;
  }
  return null;
}

function formatPublishedSortKey(key: string | null): string | null {
  if (!key) return null;
  if (/^\d{4}-00-00$/.test(key)) return key.slice(0, 4);
  if (/^\d{4}-\d{2}-00$/.test(key)) return formatPublishedDate(key.slice(0, 7), null);
  return formatPublishedDate(key, null);
}

function getCollapsedSeriesProgressRatio(group: CollapsedSeriesGroup): number {
  const bookCount = group.books.length;
  if (bookCount === 0) return 0;
  if (group.completedCount >= bookCount) return 1;
  let weightedSum = 0;
  for (const b of group.books) {
    if (isBookFinished(b)) {
      weightedSum += 1;
    } else if (isBookInProgress(b)) {
      if (b.durationSec > 0) {
        weightedSum += Math.min(1, Math.max(0, getBookOverallPositionSec(b) / b.durationSec));
      } else {
        weightedSum += Math.min(1, Math.max(0, getBookProgressPct(b) / 100));
      }
    }
  }
  return Math.min(0.999, weightedSum / bookCount);
}

export function shouldFlattenSingleBookSeries(
  selectedType: LibraryTypeFilter,
  sort: LibrarySort,
  hasMissingBooks = false
): boolean {
  return selectedType !== 'series' && sort !== 'missing_released' && !hasMissingBooks;
}

export function getCollapsedSeriesMissingReleasedCount(
  group: Pick<CollapsedSeriesGroup, 'seriesId' | 'name'>,
  seriesMissingReleasedCounts?: ReadonlyMap<string, number>
): number {
  if (!seriesMissingReleasedCounts) return 0;
  if (group.seriesId) {
    const byId = seriesMissingReleasedCounts.get(group.seriesId);
    if (byId !== undefined) return byId;
  }
  return seriesMissingReleasedCounts.get(`name:${group.name.trim().toLowerCase()}`) ?? 0;
}

export function getSeriesSortMetaLine(
  group: CollapsedSeriesGroup,
  sort: LibrarySort,
  direction: SortDirection,
  seriesMissingReleasedCounts?: ReadonlyMap<string, number>,
  _seriesUpcomingReleaseDates?: ReadonlyMap<string, string>
): string | null {
  if (sort === 'series_books') {
    return `${group.books.length} ${group.books.length === 1 ? 'book' : 'books'}`;
  }
  if (sort === 'missing_released') {
    const missing = getCollapsedSeriesMissingReleasedCount(group, seriesMissingReleasedCounts);
    return missing > 0 ? `${missing} missing` : null;
  }
  if (sort === 'size') {
    return group.totalSizeBytes > 0 ? formatBytes(group.totalSizeBytes) : null;
  }
  if (sort === 'duration') {
    return group.totalDurationSec > 0 ? formatDuration(group.totalDurationSec) : null;
  }
  if (sort === 'progress') {
    const ratio = getCollapsedSeriesProgressRatio(group);
    if (ratio <= 0) return null;
    const pct = ratio >= 1 ? 100 : Math.min(99, Math.max(1, Math.round(ratio * 100)));
    return `${pct}% complete`;
  }
  if (sort === 'rating') {
    const displayRating = group.weightedRating ?? group.avgRating;
    if (displayRating === null) return null;
    const count =
      group.totalRatingCount > 0 ? ` (${formatRatingCount(group.totalRatingCount)})` : '';
    return `★ ${displayRating.toFixed(1)} avg${count}`;
  }
  if (sort === 'my_rating') {
    if (group.avgUserRating == null) return null;
    const count =
      group.userRatedCount && group.userRatedCount > 0 ? ` (${group.userRatedCount})` : '';
    return `★ ${group.avgUserRating.toFixed(1)} avg${count}`;
  }
  if (sort === 'published') {
    const key = direction === 'asc' ? group.minPublishedKey : group.maxPublishedKey;
    return formatPublishedSortKey(key);
  }
  if (sort === 'recent') {
    const iso = direction === 'asc' ? group.minCreatedAt : group.maxCreatedAt;
    const label = formatShortDate(iso);
    return label ? `Added ${label}` : null;
  }
  if (sort === 'last_played') {
    if (!group.maxLastPlayedKey) return null;
    const rel = formatRelativeTime(group.maxLastPlayedKey);
    return rel ? `Played ${rel}` : null;
  }
  return null;
}

export function getDisplayEntryAlphaKey(
  entry: LibraryDisplayEntry,
  sort: LibrarySort
): string | null {
  if (entry.kind === 'series') {
    if (sort === 'author') return entry.author;
    if (sort === 'author_last_first') {
      return entry.author ? getAuthorLastFirstKey(entry.author) : null;
    }
    return entry.name;
  }

  if (entry.kind === 'missing') {
    const author = entry.missing.authorLabel;
    if (sort === 'author') return author;
    if (sort === 'author_last_first') {
      return author ? getAuthorLastFirstKey(author) : null;
    }
    return entry.missing.title;
  }

  const b = entry.book;
  if (sort === 'author') return b.author;
  if (sort === 'author_last_first') return b.author ? getAuthorLastFirstKey(b.author) : null;
  return b.title;
}

export function normalizeMissingPublishedSortKey(
  publishedDate: string | null | undefined,
  publishedYear: number | null | undefined
): string | null {
  const raw = publishedDate?.trim();
  if (raw) {
    const match = raw.match(/^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/);
    if (match) {
      const year = match[1]!;
      const month = match[2] ?? '01';
      const day = match[3] ?? '01';
      return `${year}-${month}-${day}`;
    }
  }
  if (typeof publishedYear === 'number' && Number.isFinite(publishedYear)) {
    return `${String(Math.trunc(publishedYear)).padStart(4, '0')}-01-01`;
  }
  return null;
}

function getEntryLabel(entry: LibraryDisplayEntry): string {
  if (entry.kind === 'series') return entry.name;
  if (entry.kind === 'missing') return entry.missing.title;
  return entry.book.title;
}

function getEntryAuthor(entry: LibraryDisplayEntry): string | null {
  if (entry.kind === 'series') return entry.author;
  if (entry.kind === 'missing') return entry.missing.authorLabel?.trim() || null;
  return entry.book.author?.trim() || null;
}

function getEntrySeriesBooksCount(
  entry: LibraryDisplayEntry,
  seriesBookCounts?: ReadonlyMap<string, number>
): number | null {
  if (entry.kind === 'series') return entry.books.length;
  if (entry.kind === 'missing') {
    return entry.seriesId || entry.seriesName ? entry.seriesBookCount : null;
  }
  const key = getBookSeriesKey(entry.book);
  return key ? (seriesBookCounts?.get(key) ?? 1) : null;
}

function getEntrySeriesSortName(entry: LibraryDisplayEntry, fallbackLabel: string): string {
  if (entry.kind === 'series') return entry.name;
  if (entry.kind === 'missing') return entry.seriesName ?? fallbackLabel;
  return getBookPrimarySeries(entry.book).name ?? fallbackLabel;
}

function getEntryMissingReleasedCount(
  entry: LibraryDisplayEntry,
  seriesMissingReleasedCounts?: ReadonlyMap<string, number>
): number {
  if (entry.kind === 'series') {
    return getCollapsedSeriesMissingReleasedCount(entry, seriesMissingReleasedCounts);
  }
  if (entry.kind === 'missing') {
    return entry.seriesMissingCount || (entry.missing.isUpcoming ? 0 : 1);
  }
  const key = getBookSeriesKey(entry.book);
  return key ? (seriesMissingReleasedCounts?.get(key) ?? 0) : 0;
}

function getEntryPublishedKey(entry: LibraryDisplayEntry, direction: SortDirection): string | null {
  if (entry.kind === 'series') {
    return direction === 'asc' ? entry.minPublishedKey : entry.maxPublishedKey;
  }
  if (entry.kind === 'missing') {
    return normalizeMissingPublishedSortKey(
      entry.missing.publishedDate,
      entry.missing.publishedYear
    );
  }
  return getBookPublishedSortKey(entry.book);
}

function getEntryCreatedAt(entry: LibraryDisplayEntry, direction: SortDirection): string {
  if (entry.kind === 'series') {
    return direction === 'asc' ? entry.minCreatedAt : entry.maxCreatedAt;
  }
  if (entry.kind === 'missing') return entry.createdAt ?? '';
  return entry.book.createdAt;
}

function getEntryRating(entry: LibraryDisplayEntry): {
  rating: number | null;
  count: number | null | undefined;
} {
  if (entry.kind === 'series') {
    return {
      rating: entry.weightedRating ?? entry.avgRating,
      count: entry.totalRatingCount,
    };
  }
  if (entry.kind === 'missing') {
    const raw = entry.missing.rating;
    return {
      rating: typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : null,
      count: entry.missing.ratingCount,
    };
  }
  return {
    rating: getBookRatingValue(entry.book),
    count: entry.book.ratingCount,
  };
}

function getEntryUserRating(entry: LibraryDisplayEntry): {
  rating: number | null;
  count: number;
} {
  if (entry.kind === 'series') {
    if (entry.avgUserRating !== undefined) {
      if (
        typeof entry.avgUserRating === 'number' &&
        Number.isFinite(entry.avgUserRating) &&
        entry.avgUserRating > 0
      ) {
        return {
          rating: entry.avgUserRating,
          count: entry.userRatedCount && entry.userRatedCount > 0 ? entry.userRatedCount : 1,
        };
      }
      return { rating: null, count: 0 };
    }
    const stats = computeSeriesRatingStats(entry.books);
    return {
      rating: stats.avgUserRating,
      count: stats.userRatedCount,
    };
  }
  if (entry.kind === 'missing') {
    return { rating: null, count: 0 };
  }
  const ur = entry.book.userRating;
  return typeof ur === 'number' && Number.isFinite(ur) && ur > 0
    ? { rating: ur, count: 1 }
    : { rating: null, count: 0 };
}

export function compareDisplayEntries(
  a: LibraryDisplayEntry,
  b: LibraryDisplayEntry,
  sort: LibrarySort,
  direction: SortDirection,
  seriesBookCounts?: ReadonlyMap<string, number>,
  seriesMissingReleasedCounts?: ReadonlyMap<string, number>,
  seriesUpcomingReleaseDates?: ReadonlyMap<string, string>,
  ratingPrior: RatingSortPrior = DEFAULT_RATING_SORT_PRIOR,
  userRatingPrior: RatingSortPrior = DEFAULT_USER_RATING_SORT_PRIOR
): number {
  if (a.kind === 'book' && b.kind === 'book') {
    return compareBooks(
      a.book,
      b.book,
      sort,
      direction,
      seriesBookCounts,
      seriesMissingReleasedCounts,
      seriesUpcomingReleaseDates,
      ratingPrior
    );
  }

  const mult = direction === 'asc' ? 1 : -1;
  const labelA = getEntryLabel(a);
  const labelB = getEntryLabel(b);

  if (sort === 'author' || sort === 'author_last_first') {
    const rawA = getEntryAuthor(a);
    const rawB = getEntryAuthor(b);
    if (!rawA && !rawB) return naturalCompare(labelA, labelB);
    if (!rawA) return 1;
    if (!rawB) return -1;
    const keyA = sort === 'author_last_first' ? getAuthorLastFirstKey(rawA) : rawA;
    const keyB = sort === 'author_last_first' ? getAuthorLastFirstKey(rawB) : rawB;
    const cmp = naturalCompare(keyA, keyB);
    if (cmp !== 0) return cmp * mult;
    return naturalCompare(labelA, labelB);
  }

  if (sort === 'series_books') {
    const countA = getEntrySeriesBooksCount(a, seriesBookCounts);
    const countB = getEntrySeriesBooksCount(b, seriesBookCounts);
    if (countA === null && countB === null) return naturalCompare(labelA, labelB);
    if (countA === null) return 1;
    if (countB === null) return -1;
    if (countA !== countB) return (countA - countB) * mult;
    const nameA = getEntrySeriesSortName(a, labelA);
    const nameB = getEntrySeriesSortName(b, labelB);
    const cmp = naturalCompare(nameA, nameB);
    if (cmp !== 0) return cmp;
    return naturalCompare(labelA, labelB);
  }

  if (sort === 'missing_released') {
    const countA = getEntryMissingReleasedCount(a, seriesMissingReleasedCounts);
    const countB = getEntryMissingReleasedCount(b, seriesMissingReleasedCounts);
    if (countA === 0 && countB === 0) return naturalCompare(labelA, labelB);
    if (countA === 0) return 1;
    if (countB === 0) return -1;
    if (countA !== countB) return (countA - countB) * mult;
    const nameA = getEntrySeriesSortName(a, labelA);
    const nameB = getEntrySeriesSortName(b, labelB);
    const cmp = naturalCompare(nameA, nameB);
    if (cmp !== 0) return cmp;
    return naturalCompare(labelA, labelB);
  }

  if (sort === 'size') {
    const sizeA =
      a.kind === 'series' ? a.totalSizeBytes : a.kind === 'book' ? a.book.sizeBytes || 0 : 0;
    const sizeB =
      b.kind === 'series' ? b.totalSizeBytes : b.kind === 'book' ? b.book.sizeBytes || 0 : 0;
    if (sizeA !== sizeB) return (sizeA - sizeB) * mult;
    return naturalCompare(labelA, labelB);
  }

  if (sort === 'duration') {
    const durA =
      a.kind === 'series'
        ? a.totalDurationSec
        : a.kind === 'missing'
          ? (a.missing.durationSec ?? 0)
          : a.book.durationSec;
    const durB =
      b.kind === 'series'
        ? b.totalDurationSec
        : b.kind === 'missing'
          ? (b.missing.durationSec ?? 0)
          : b.book.durationSec;
    if (durA !== durB) return (durA - durB) * mult;
    return naturalCompare(labelA, labelB);
  }

  if (sort === 'progress') {
    const ratioA =
      a.kind === 'series'
        ? getCollapsedSeriesProgressRatio(a)
        : a.kind === 'missing'
          ? 0
          : getBookProgressRatio(a.book);
    const ratioB =
      b.kind === 'series'
        ? getCollapsedSeriesProgressRatio(b)
        : b.kind === 'missing'
          ? 0
          : getBookProgressRatio(b.book);
    const cmp = compareProgressRatios(ratioA, ratioB, direction);
    if (cmp !== 0) return cmp;
    return naturalCompare(labelA, labelB);
  }

  if (sort === 'rating') {
    const rA = getEntryRating(a);
    const rB = getEntryRating(b);
    const cmp = compareBayesianRatings(
      rA.rating,
      rA.count,
      rB.rating,
      rB.count,
      direction,
      ratingPrior
    );
    if (cmp !== 0) return cmp;
    return naturalCompare(labelA, labelB);
  }

  if (sort === 'my_rating') {
    const rA = getEntryUserRating(a);
    const rB = getEntryUserRating(b);
    const cmp = compareBayesianRatings(
      rA.rating,
      rA.count,
      rB.rating,
      rB.count,
      direction,
      userRatingPrior
    );
    if (cmp !== 0) return cmp;
    return naturalCompare(labelA, labelB);
  }

  if (sort === 'published') {
    const pubA = getEntryPublishedKey(a, direction);
    const pubB = getEntryPublishedKey(b, direction);
    if (!pubA && !pubB) return naturalCompare(labelA, labelB);
    if (!pubA) return 1;
    if (!pubB) return -1;
    const cmp = pubA.localeCompare(pubB);
    if (cmp !== 0) return cmp * mult;
    return naturalCompare(labelA, labelB);
  }

  if (sort === 'last_played') {
    const playA =
      a.kind === 'series'
        ? a.maxLastPlayedKey
        : a.kind === 'missing'
          ? null
          : getBookLastPlayedKey(a.book);
    const playB =
      b.kind === 'series'
        ? b.maxLastPlayedKey
        : b.kind === 'missing'
          ? null
          : getBookLastPlayedKey(b.book);
    if (!playA && !playB) return naturalCompare(labelA, labelB);
    if (!playA) return 1;
    if (!playB) return -1;
    const cmp = playA.localeCompare(playB);
    if (cmp !== 0) return cmp * mult;
    return naturalCompare(labelA, labelB);
  }

  if (sort === 'recent') {
    const dateA = getEntryCreatedAt(a, direction);
    const dateB = getEntryCreatedAt(b, direction);
    const cmp = dateA.localeCompare(dateB);
    if (cmp !== 0) return cmp * mult;
    return naturalCompare(labelA, labelB);
  }

  // 'title'
  return naturalCompare(labelA, labelB) * mult;
}

export interface SeriesIssueSets {
  splitFolders?: ReadonlySet<string>;
  sequenceGaps?: ReadonlySet<string>;
}

export function matchesBookIssue(
  book: BookSummary,
  issue: LibraryIssueFilter,
  seriesMissingReleasedCounts?: ReadonlyMap<string, number>,
  seriesIssueSets?: SeriesIssueSets
): boolean {
  if (!issue) return true;
  if (issue === 'missing_released') {
    const key = getBookSeriesKey(book);
    return key ? (seriesMissingReleasedCounts?.get(key) ?? 0) > 0 : false;
  }
  if (issue === 'split_folders') {
    const key = getBookSeriesKey(book);
    return key ? Boolean(seriesIssueSets?.splitFolders?.has(key)) : false;
  }
  if (issue === 'sequence_gaps') {
    const key = getBookSeriesKey(book);
    return key ? Boolean(seriesIssueSets?.sequenceGaps?.has(key)) : false;
  }
  if (issue === 'missing_sequence') {
    const primary = getBookPrimarySeries(book);
    return Boolean(primary.name) && !primary.sequence?.trim();
  }
  if (issue === 'missing_cover') return !book.hasCover;
  if (issue === 'no_asin') return !book.asin;
  if (issue === 'no_series') return book.seriesList.length === 0 && !book.series?.trim();
  if (issue === 'no_narrator') return book.narrators.length === 0 && !book.narrator?.trim();
  if (issue === 'no_genres') return book.genres.length === 0;
  if (issue === 'no_chapters') return (book.chapterCount ?? 0) === 0;
  return true;
}

export interface LibraryHeaderCountInput {
  groupSeries: boolean;
  displayEntries: ReadonlyArray<Pick<LibraryDisplayEntry, 'kind'>>;
  filteredBookCount: number;
  totalBookCount: number;
  isFiltered: boolean;
}

export function formatLibraryHeaderCount({
  groupSeries,
  displayEntries,
  filteredBookCount,
  totalBookCount,
  isFiltered,
}: LibraryHeaderCountInput): string {
  let seriesCount = 0;
  let standaloneCount = 0;
  let missingCount = 0;
  for (const entry of displayEntries) {
    if (entry.kind === 'series') seriesCount++;
    else if (entry.kind === 'missing') missingCount++;
    else standaloneCount++;
  }

  const baseBookCount = isFiltered
    ? `${filteredBookCount} of ${totalBookCount}`
    : `${totalBookCount} ${totalBookCount === 1 ? 'Book' : 'Books'}`;

  if (groupSeries) {
    if (seriesCount > 0) {
      const parts = [`${seriesCount} Series`];
      if (standaloneCount > 0) parts.push(`${standaloneCount} Standalone`);
      if (missingCount > 0) parts.push(`${missingCount} Missing`);
      const bookSummary = isFiltered
        ? `${filteredBookCount} of ${totalBookCount} books`
        : `${totalBookCount} ${totalBookCount === 1 ? 'book' : 'books'}`;
      return `${parts.join(' · ')} (${bookSummary})`;
    }
    if (missingCount > 0) {
      return totalBookCount === 0 && !isFiltered
        ? `${missingCount} Missing`
        : `${baseBookCount} · ${missingCount} Missing`;
    }
    return baseBookCount;
  }

  if (missingCount === 0 && seriesCount === 0) {
    return baseBookCount;
  }

  const parts: string[] = [];
  if (totalBookCount > 0 || isFiltered) {
    parts.push(baseBookCount);
  }
  if (missingCount > 0) {
    parts.push(`${missingCount} Missing`);
  }
  if (seriesCount > 0) {
    parts.push(`${seriesCount} Tracked Series`);
  }
  return parts.join(' · ');
}

export interface SeriesProgressSummary {
  completedCount: number;
  inProgressCount: number;
  hasProgress: boolean;
  isComplete: boolean;
  percent: number;
  activeProgressLabel: string | null;
}

export function getSeriesProgressSummary(books: readonly BookSummary[]): SeriesProgressSummary {
  const total = books.length;
  if (total === 0) {
    return {
      completedCount: 0,
      inProgressCount: 0,
      hasProgress: false,
      isComplete: false,
      percent: 0,
      activeProgressLabel: null,
    };
  }

  let completedCount = 0;
  let inProgressCount = 0;
  let weightedSum = 0;
  let activeBook: BookSummary | null = null;
  let activeBookPlayedKey: string | null = null;
  let activeBookPct = 0;

  for (const book of books) {
    if (isBookFinished(book)) {
      completedCount++;
      weightedSum += 1;
      continue;
    }

    if (isBookInProgress(book)) {
      inProgressCount++;
      const fraction =
        book.durationSec > 0
          ? Math.min(1, Math.max(0, getBookOverallPositionSec(book) / book.durationSec))
          : Math.min(1, Math.max(0, getBookProgressPct(book) / 100));
      weightedSum += fraction;

      const playedKey = getBookLastPlayedKey(book);
      const shouldReplace =
        !activeBook ||
        (playedKey !== null && (activeBookPlayedKey === null || playedKey > activeBookPlayedKey));
      if (shouldReplace) {
        activeBook = book;
        activeBookPlayedKey = playedKey;
        activeBookPct = fraction > 0 ? Math.min(99, Math.max(1, Math.round(fraction * 100))) : 0;
      }
    }
  }

  const isComplete = completedCount === total;
  const hasProgress = completedCount > 0 || inProgressCount > 0;
  const percent = isComplete
    ? 100
    : !hasProgress
      ? 0
      : Math.min(99, Math.max(1, Math.round((weightedSum / total) * 100)));

  let activeProgressLabel: string | null = null;
  if (activeBook) {
    const seq = getBookPrimarySeries(activeBook).sequence?.trim() || null;
    const prefix = seq ? `Book ${seq}` : 'In progress';
    activeProgressLabel = activeBookPct > 0 ? `${prefix} · ${activeBookPct}%` : prefix;
  }

  return {
    completedCount,
    inProgressCount,
    hasProgress,
    isComplete,
    percent,
    activeProgressLabel,
  };
}

export interface MissingSeriesBookInput {
  key?: string;
  seriesId: string;
  seriesName: string;
  seriesHref: string;
  missing: {
    asin?: string | null;
    title?: string | null;
    coverUrl?: string | null;
    authorLabel: string | null;
    publishedDate: string | null;
    publishedYear: number | null;
    durationSec: number | null;
    rating?: number | null;
    ratingCount?: number | null;
  };
}

export interface MissingSeriesGroupItem {
  seriesId: string;
  seriesName: string;
  seriesHref: string;
  author: string | null;
  missingCount: number;
  earliestReleaseDate: string | null;
  latestReleaseDate: string | null;
  earliestYear: number | null;
  latestYear: number | null;
  totalMissingDurationSec: number;
  seriesGroup: CollapsedSeriesGroup;
}

export function groupAndSortMissingBooksBySeries(
  entries: ReadonlyArray<MissingSeriesBookInput>,
  libraryBooks: ReadonlyArray<BookSummary>,
  sort: LibrarySort,
  sortDir: SortDirection,
  ratingPrior?: RatingSortPrior
): MissingSeriesGroupItem[] {
  if (entries.length === 0) return [];

  const ownedBooksBySeriesId = new Map<string, BookSummary[]>();
  for (const book of libraryBooks) {
    for (const s of book.seriesList) {
      if (!s.id) continue;
      const list = ownedBooksBySeriesId.get(s.id);
      if (list) list.push(book);
      else ownedBooksBySeriesId.set(s.id, [book]);
    }
  }

  const grouped = new Map<
    string,
    {
      seriesId: string;
      seriesName: string;
      seriesHref: string;
      author: string | null;
      missingCount: number;
      earliestReleaseDate: string | null;
      latestReleaseDate: string | null;
      earliestYear: number | null;
      latestYear: number | null;
      totalMissingDurationSec: number;
      missingBooks: SeriesRatedItem[];
      missingCoverTiles: SeriesCoverTile[];
    }
  >();

  for (const entry of entries) {
    const rawDate = entry.missing.publishedDate?.trim() || null;
    const year = entry.missing.publishedYear;
    const normalizedPubKey = normalizeMissingPublishedSortKey(rawDate, year);
    const duration = entry.missing.durationSec ?? 0;
    const author = entry.missing.authorLabel?.trim() || null;
    const coverTile: SeriesCoverTile | null = entry.missing.coverUrl
      ? {
          id: `missing:${entry.missing.asin ?? entry.key ?? entry.seriesId}`,
          title: entry.missing.title ?? entry.seriesName,
          coverUrl: entry.missing.coverUrl,
          author,
          isMissing: true,
        }
      : null;

    const existing = grouped.get(entry.seriesId);
    if (!existing) {
      grouped.set(entry.seriesId, {
        seriesId: entry.seriesId,
        seriesName: entry.seriesName,
        seriesHref: entry.seriesHref,
        author,
        missingCount: 1,
        earliestReleaseDate: normalizedPubKey,
        latestReleaseDate: normalizedPubKey,
        earliestYear: year,
        latestYear: year,
        totalMissingDurationSec: duration,
        missingBooks: [entry.missing],
        missingCoverTiles: coverTile ? [coverTile] : [],
      });
    } else {
      existing.missingCount += 1;
      existing.missingBooks.push(entry.missing);
      if (coverTile && existing.missingCoverTiles.length < 4) {
        existing.missingCoverTiles.push(coverTile);
      }
      if (!existing.author && author) existing.author = author;
      if (normalizedPubKey) {
        if (!existing.earliestReleaseDate || normalizedPubKey < existing.earliestReleaseDate) {
          existing.earliestReleaseDate = normalizedPubKey;
        }
        if (!existing.latestReleaseDate || normalizedPubKey > existing.latestReleaseDate) {
          existing.latestReleaseDate = normalizedPubKey;
        }
      }
      if (year !== null) {
        if (existing.earliestYear === null || year < existing.earliestYear) {
          existing.earliestYear = year;
        }
        if (existing.latestYear === null || year > existing.latestYear) {
          existing.latestYear = year;
        }
      }
      existing.totalMissingDurationSec += duration;
    }
  }

  const result: MissingSeriesGroupItem[] = [];
  for (const item of grouped.values()) {
    const owned = ownedBooksBySeriesId.get(item.seriesId) ?? [];
    let completedCount = 0;
    let totalDurationSec = 0;
    let totalSizeBytes = 0;
    let minCreatedAt = '';
    let maxCreatedAt = '';
    let minPublishedKey: string | null = null;
    let maxPublishedKey: string | null = null;
    let maxLastPlayedKey: string | null = null;
    let ownedAuthor: string | null = null;

    for (const book of owned) {
      if (isBookFinished(book)) completedCount++;
      totalDurationSec += book.durationSec;
      totalSizeBytes += book.sizeBytes;
      if (!minCreatedAt || book.createdAt < minCreatedAt) minCreatedAt = book.createdAt;
      if (!maxCreatedAt || book.createdAt > maxCreatedAt) maxCreatedAt = book.createdAt;
      const pubKey = getBookPublishedSortKey(book);
      if (pubKey) {
        if (!minPublishedKey || pubKey < minPublishedKey) minPublishedKey = pubKey;
        if (!maxPublishedKey || pubKey > maxPublishedKey) maxPublishedKey = pubKey;
      }
      const playedKey = getBookLastPlayedKey(book);
      if (playedKey && (!maxLastPlayedKey || playedKey > maxLastPlayedKey)) {
        maxLastPlayedKey = playedKey;
      }
      if (!ownedAuthor) {
        ownedAuthor = book.authors[0]?.name ?? book.author ?? null;
      }
    }

    const author = ownedAuthor ?? item.author;
    const { avgRating, weightedRating, totalRatingCount, avgUserRating, userRatedCount } =
      computeSeriesRatingStats(owned, item.missingBooks);
    const { missingBooks: _missingBooks, missingCoverTiles, ...groupFields } = item;
    result.push({
      ...groupFields,
      author,
      seriesGroup: {
        kind: 'series',
        key: `missing-series:${item.seriesId}`,
        seriesId: item.seriesId,
        name: item.seriesName,
        author,
        tracked: owned.length === 0,
        books: owned,
        coverBooks:
          owned.length === 0 && missingCoverTiles.length > 0 ? missingCoverTiles : undefined,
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
        avgUserRating,
        userRatedCount,
      },
    });
  }

  const effectiveRatingPrior =
    sort === 'rating' ? (ratingPrior ?? computeRatingSortPrior(libraryBooks)) : undefined;
  const effectiveUserRatingPrior =
    sort === 'my_rating' ? computeUserRatingSortPrior(libraryBooks) : undefined;
  const mult = sortDir === 'asc' ? 1 : -1;
  result.sort((a, b) => {
    if (sort === 'series_books' || sort === 'missing_released') {
      if (a.missingCount !== b.missingCount) {
        return (a.missingCount - b.missingCount) * mult;
      }
    } else if (sort === 'rating') {
      const cmp = compareBayesianRatings(
        a.seriesGroup.weightedRating ?? a.seriesGroup.avgRating,
        a.seriesGroup.totalRatingCount,
        b.seriesGroup.weightedRating ?? b.seriesGroup.avgRating,
        b.seriesGroup.totalRatingCount,
        sortDir,
        effectiveRatingPrior
      );
      if (cmp !== 0) return cmp;
    } else if (sort === 'my_rating') {
      const cmp = compareBayesianRatings(
        a.seriesGroup.avgUserRating ?? null,
        a.seriesGroup.userRatedCount ?? 0,
        b.seriesGroup.avgUserRating ?? null,
        b.seriesGroup.userRatedCount ?? 0,
        sortDir,
        effectiveUserRatingPrior
      );
      if (cmp !== 0) return cmp;
    } else if (sort === 'author' || sort === 'author_last_first') {
      const rawA = a.author?.trim() || null;
      const rawB = b.author?.trim() || null;
      if (!rawA && !rawB) return naturalCompare(a.seriesName, b.seriesName);
      if (!rawA) return 1;
      if (!rawB) return -1;
      const keyA = sort === 'author_last_first' ? getAuthorLastFirstKey(rawA) : rawA;
      const keyB = sort === 'author_last_first' ? getAuthorLastFirstKey(rawB) : rawB;
      const cmp = naturalCompare(keyA, keyB);
      if (cmp !== 0) return cmp * mult;
    } else if (sort === 'published') {
      const pubA = normalizeMissingPublishedSortKey(
        sortDir === 'asc' ? a.earliestReleaseDate : a.latestReleaseDate,
        sortDir === 'asc' ? a.earliestYear : a.latestYear
      );
      const pubB = normalizeMissingPublishedSortKey(
        sortDir === 'asc' ? b.earliestReleaseDate : b.latestReleaseDate,
        sortDir === 'asc' ? b.earliestYear : b.latestYear
      );
      if (pubA === null && pubB === null) return naturalCompare(a.seriesName, b.seriesName);
      if (pubA === null) return 1;
      if (pubB === null) return -1;
      const cmp = pubA.localeCompare(pubB);
      if (cmp !== 0) return cmp * mult;
    } else if (sort === 'duration') {
      if (a.totalMissingDurationSec !== b.totalMissingDurationSec) {
        return (a.totalMissingDurationSec - b.totalMissingDurationSec) * mult;
      }
    } else if (sort === 'title') {
      const cmp = naturalCompare(a.seriesName, b.seriesName);
      if (cmp !== 0) return cmp * mult;
    }
    return naturalCompare(a.seriesName, b.seriesName);
  });

  return result;
}

export function getMissingSeriesMetaLine(
  group: MissingSeriesGroupItem,
  _sort: LibrarySort,
  _sortDir: SortDirection,
  isUpcoming: boolean
): string {
  return `${group.missingCount} ${isUpcoming ? 'upcoming' : 'missing'}`;
}

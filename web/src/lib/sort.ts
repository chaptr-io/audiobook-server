import { getActiveResolvedLocale, onActiveLocaleChange } from '../i18n';
import type { AuthorSummary, BookSummary, NarratorSummary } from '../types/api';
import { getBookOverallPositionSec, isBookFinished, isBookInProgress } from './progress';

export type SortDirection = 'asc' | 'desc';

export interface SortDropdownOption<T extends string> {
  value: T;
  label: string;
  defaultDirection: SortDirection;
}

export type LibrarySort =
  | 'title'
  | 'author'
  | 'author_last_first'
  | 'series_books'
  | 'missing_released'
  | 'rating'
  | 'my_rating'
  | 'published'
  | 'size'
  | 'duration'
  | 'progress'
  | 'last_played'
  | 'recent';

export const LIBRARY_SORT_DEFAULTS: Record<LibrarySort, SortDirection> = {
  title: 'asc',
  author: 'asc',
  author_last_first: 'asc',
  series_books: 'desc',
  missing_released: 'desc',
  rating: 'desc',
  my_rating: 'desc',
  published: 'desc',
  size: 'desc',
  duration: 'desc',
  progress: 'desc',
  last_played: 'desc',
  recent: 'desc',
};

export function isValidLibrarySort(val: string | null): val is LibrarySort {
  return (
    val === 'title' ||
    val === 'author' ||
    val === 'author_last_first' ||
    val === 'series_books' ||
    val === 'missing_released' ||
    val === 'rating' ||
    val === 'my_rating' ||
    val === 'published' ||
    val === 'size' ||
    val === 'duration' ||
    val === 'progress' ||
    val === 'last_played' ||
    val === 'recent'
  );
}

export type AuthorSortField = 'name' | 'last_first' | 'books' | 'duration' | 'added' | 'updated';

let collatorLocale = getActiveResolvedLocale();
let naturalCollator = new Intl.Collator(collatorLocale, {
  numeric: true,
  sensitivity: 'base',
});

onActiveLocaleChange((nextLocale) => {
  if (nextLocale === collatorLocale) return;
  collatorLocale = nextLocale;
  naturalCollator = new Intl.Collator(nextLocale, {
    numeric: true,
    sensitivity: 'base',
  });
});

export function naturalCompare(a: string, b: string): number {
  return naturalCollator.compare(a, b);
}

export function compareSeriesSequence(
  seqA: string | null,
  seqB: string | null,
  titleA: string,
  titleB: string
): number {
  const numA = seqA ? Number.parseFloat(seqA.replace(/^#/, '')) : Number.NaN;
  const numB = seqB ? Number.parseFloat(seqB.replace(/^#/, '')) : Number.NaN;
  const validA = Number.isFinite(numA);
  const validB = Number.isFinite(numB);

  if (validA && validB && numA !== numB) return numA - numB;
  if (validA && !validB) return -1;
  if (!validA && validB) return 1;
  if (seqA && seqB && seqA !== seqB) return naturalCompare(seqA, seqB);
  return naturalCompare(titleA, titleB);
}

export function getBookPrimarySeries(book: BookSummary): {
  id: string | null;
  name: string | null;
  sequence: string | null;
} {
  const first = book.seriesList[0];
  const id = first?.id ?? null;
  const name = first?.name.trim() || book.series?.trim() || null;
  const sequence = first?.sequence ?? book.seriesIndex ?? null;
  return { id, name, sequence };
}

export function getBookSeriesKey(book: BookSummary): string | null {
  const primary = getBookPrimarySeries(book);
  if (!primary.name) return null;
  return primary.id ?? `name:${primary.name.toLowerCase()}`;
}

export function buildSeriesBookCountMap(books: readonly BookSummary[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const book of books) {
    const key = getBookSeriesKey(book);
    if (!key) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export function getBookRatingValue(book: Pick<BookSummary, 'rating'>): number | null {
  return typeof book.rating === 'number' && Number.isFinite(book.rating) && book.rating > 0
    ? book.rating
    : null;
}

const BAYESIAN_RATING_EPSILON = 1e-9;

export interface RatingSortPrior {
  /** Baseline mean rating (C) to shrink low-review items toward. */
  mean: number;
  /** Confidence weight (m): number of prior "average" reviews blended in. */
  weight: number;
}

export const DEFAULT_RATING_SORT_PRIOR: RatingSortPrior = {
  mean: 4.3,
  weight: 50,
};

const MIN_RATING_PRIOR_WEIGHT = 20;
const MAX_RATING_PRIOR_WEIGHT = 100;

export const DEFAULT_USER_RATING_SORT_PRIOR: RatingSortPrior = {
  mean: 4.0,
  weight: 2,
};

/**
 * Derives a library-calibrated Bayesian prior (C, m) from user-rated books.
 * - C (mean): unweighted mean userRating across user-rated books (fallback 4.0 when < 3 rated books).
 * - m (weight): constant smoothing weight (2 books) so a 1-book series doesn't outrank a multi-book series.
 */
export function computeUserRatingSortPrior(
  books: ReadonlyArray<Pick<BookSummary, 'userRating'>>
): RatingSortPrior {
  let sum = 0;
  let count = 0;
  for (const book of books) {
    if (
      typeof book.userRating === 'number' &&
      Number.isFinite(book.userRating) &&
      book.userRating > 0
    ) {
      sum += book.userRating;
      count++;
    }
  }
  const mean = count >= 3 ? sum / count : DEFAULT_USER_RATING_SORT_PRIOR.mean;
  return { mean, weight: DEFAULT_USER_RATING_SORT_PRIOR.weight };
}

/**
 * Derives a library-calibrated Bayesian prior (C, m) from rated books.
 * - C (mean): unweighted mean rating across rated books (fallback 4.3 when < 3 rated books).
 * - m (weight): 25th percentile of positive review counts clamped to [20, 100]
 *   (fallback 50 when < 5 books have review counts).
 */
export function computeRatingSortPrior(
  books: ReadonlyArray<Pick<BookSummary, 'rating' | 'ratingCount'>>
): RatingSortPrior {
  let ratingSum = 0;
  let ratedCount = 0;
  const counts: number[] = [];

  for (const book of books) {
    const rating = getBookRatingValue(book);
    if (rating === null) continue;
    ratingSum += rating;
    ratedCount++;
    if (
      typeof book.ratingCount === 'number' &&
      Number.isFinite(book.ratingCount) &&
      book.ratingCount > 0
    ) {
      counts.push(book.ratingCount);
    }
  }

  const mean = ratedCount >= 3 ? ratingSum / ratedCount : DEFAULT_RATING_SORT_PRIOR.mean;

  let weight = DEFAULT_RATING_SORT_PRIOR.weight;
  if (counts.length >= 5) {
    counts.sort((a, b) => a - b);
    const p25Index = Math.floor((counts.length - 1) * 0.25);
    const p25 = counts[p25Index]!;
    weight = Math.min(MAX_RATING_PRIOR_WEIGHT, Math.max(MIN_RATING_PRIOR_WEIGHT, Math.round(p25)));
  }

  return { mean, weight };
}

/**
 * Computes the IMDb-style Bayesian weighted rating:
 *   W = (v * R + m * C) / (v + m)
 * Returns null for unrated items (rating <= 0 or null).
 * Items with missing/zero ratingCount use v = 0, pulling them to the prior mean C.
 */
export function computeBayesianRating(
  rating: number | null | undefined,
  ratingCount: number | null | undefined,
  prior: RatingSortPrior = DEFAULT_RATING_SORT_PRIOR
): number | null {
  if (typeof rating !== 'number' || !Number.isFinite(rating) || rating <= 0) {
    return null;
  }
  const v =
    typeof ratingCount === 'number' && Number.isFinite(ratingCount) && ratingCount > 0
      ? ratingCount
      : 0;
  const m = prior.weight > 0 ? prior.weight : DEFAULT_RATING_SORT_PRIOR.weight;
  return (v * rating + m * prior.mean) / (v + m);
}

/**
 * Compares two rated items using Bayesian weighted scores.
 * Unrated items always sort last regardless of direction.
 * Ties break by ratingCount descending, then raw rating, then 0 (caller breaks by title).
 */
export function compareBayesianRatings(
  ratingA: number | null,
  countA: number | null | undefined,
  ratingB: number | null,
  countB: number | null | undefined,
  direction: SortDirection,
  prior: RatingSortPrior = DEFAULT_RATING_SORT_PRIOR
): number {
  const scoreA = computeBayesianRating(ratingA, countA, prior);
  const scoreB = computeBayesianRating(ratingB, countB, prior);
  if (scoreA === null && scoreB === null) return 0;
  if (scoreA === null) return 1;
  if (scoreB === null) return -1;

  const mult = direction === 'asc' ? 1 : -1;
  if (Math.abs(scoreA - scoreB) > BAYESIAN_RATING_EPSILON) {
    return (scoreA - scoreB) * mult;
  }

  const safeCountA =
    typeof countA === 'number' && Number.isFinite(countA) && countA > 0 ? countA : 0;
  const safeCountB =
    typeof countB === 'number' && Number.isFinite(countB) && countB > 0 ? countB : 0;
  if (safeCountA !== safeCountB) return safeCountB - safeCountA;

  if (
    ratingA !== null &&
    ratingB !== null &&
    Math.abs(ratingA - ratingB) > BAYESIAN_RATING_EPSILON
  ) {
    return (ratingA - ratingB) * mult;
  }

  return 0;
}

export function getBookPublishedSortKey(book: BookSummary): string | null {
  const rawDate = book.publishedDate?.trim();
  if (rawDate) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) return rawDate;
    if (/^\d{4}-\d{2}$/.test(rawDate)) return `${rawDate}-00`;
    if (/^\d{4}$/.test(rawDate)) return `${rawDate}-00-00`;
    return rawDate;
  }
  if (book.publishedYear !== null && Number.isFinite(book.publishedYear)) {
    return `${String(book.publishedYear).padStart(4, '0')}-00-00`;
  }
  return null;
}

export function getBookLastPlayedKey(book: BookSummary): string | null {
  if (!isBookFinished(book) && !isBookInProgress(book)) return null;
  const audioTs = book.progress?.serverUpdatedAt || book.progress?.clientUpdatedAt || null;
  const readingTs = book.readingProgressSummary?.serverUpdatedAt || null;
  if (audioTs && readingTs) {
    return Date.parse(readingTs) > Date.parse(audioTs) ? readingTs : audioTs;
  }
  return audioTs || readingTs || null;
}

export function getBookProgressRatio(book: BookSummary): number {
  if (isBookFinished(book)) return 1;
  if (!isBookInProgress(book)) return 0;
  const durationSec = Math.max(0, book.durationSec || 0);
  const posSec = getBookOverallPositionSec(book);
  const audioRatio = durationSec > 0 && posSec > 0 ? Math.min(0.999, posSec / durationSec) : 0;
  const readingFrac = book.readingProgressSummary?.fraction ?? 0;
  const readingRatio =
    typeof readingFrac === 'number' && Number.isFinite(readingFrac) && readingFrac > 0
      ? Math.min(0.999, readingFrac)
      : 0;
  return Math.max(audioRatio, readingRatio);
}

/**
 * Compares listening progress ratios in [0, 1].
 * - Descending (default): in-progress (99% -> 1%) first, then 100% completed, then 0% unstarted.
 * - Ascending: 0% unstarted -> 1% -> 99% -> 100% completed.
 */
export function compareProgressRatios(
  ratioA: number,
  ratioB: number,
  direction: SortDirection
): number {
  if (direction === 'asc') {
    return Math.abs(ratioA - ratioB) > 0.0001 ? ratioA - ratioB : 0;
  }
  const bucket = (r: number) => (r > 0 && r < 1 ? 0 : r >= 1 ? 1 : 2);
  const bucketDiff = bucket(ratioA) - bucket(ratioB);
  if (bucketDiff !== 0) return bucketDiff;
  return Math.abs(ratioA - ratioB) > 0.0001 ? ratioB - ratioA : 0;
}

export function getAlphabetBucket(raw: string | null | undefined): string {
  const trimmed = raw?.trim();
  if (!trimmed) return '#';
  const normalized = trimmed.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const first = normalized[0]?.toUpperCase() ?? '';
  return first >= 'A' && first <= 'Z' ? first : '#';
}

const NAME_SUFFIX_RE = /^(?:jr\.?|sr\.?|ii|iii|iv|v|phd|ph\.d\.?|md|m\.d\.?|esq\.?)$/i;

/**
 * Computes a "Last, First" sort key for an author name without requiring a DB column.
 * Handles existing "Last, First" strings, single-word pen names, and suffixes like Jr./III/PhD.
 */
export function getAuthorLastFirstKey(rawName: string): string {
  const trimmed = rawName.trim();
  if (!trimmed) return '';
  if (trimmed.includes(',')) return trimmed;

  const parts = trimmed.split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return trimmed;

  let surnameIdx = parts.length - 1;
  while (surnameIdx > 0 && NAME_SUFFIX_RE.test(parts[surnameIdx]!)) {
    surnameIdx--;
  }

  const last = parts[surnameIdx]!;
  const rest = [...parts.slice(0, surnameIdx), ...parts.slice(surnameIdx + 1)].join(' ');
  return rest ? `${last}, ${rest}` : last;
}

export function compareBooks(
  a: BookSummary,
  b: BookSummary,
  sort: LibrarySort,
  direction: SortDirection = LIBRARY_SORT_DEFAULTS[sort],
  seriesBookCounts?: ReadonlyMap<string, number>,
  seriesMissingReleasedCounts?: ReadonlyMap<string, number>,
  _seriesUpcomingReleaseDates?: ReadonlyMap<string, string>,
  ratingPrior: RatingSortPrior = DEFAULT_RATING_SORT_PRIOR
): number {
  const mult = direction === 'asc' ? 1 : -1;

  if (sort === 'author' || sort === 'author_last_first') {
    const rawA = a.author?.trim() || null;
    const rawB = b.author?.trim() || null;
    if (!rawA && !rawB) return naturalCompare(a.title, b.title);
    if (!rawA) return 1;
    if (!rawB) return -1;

    const keyA = sort === 'author_last_first' ? getAuthorLastFirstKey(rawA) : rawA;
    const keyB = sort === 'author_last_first' ? getAuthorLastFirstKey(rawB) : rawB;
    const authorCmp = naturalCompare(keyA, keyB);
    if (authorCmp !== 0) return authorCmp * mult;
    return naturalCompare(a.title, b.title);
  }

  if (sort === 'series_books') {
    const seriesA = getBookPrimarySeries(a);
    const seriesB = getBookPrimarySeries(b);

    if (!seriesA.name && !seriesB.name) return naturalCompare(a.title, b.title);
    if (!seriesA.name) return 1;
    if (!seriesB.name) return -1;

    const keyA = seriesA.id ?? `name:${seriesA.name.toLowerCase()}`;
    const keyB = seriesB.id ?? `name:${seriesB.name.toLowerCase()}`;
    const countA = seriesBookCounts?.get(keyA) ?? 1;
    const countB = seriesBookCounts?.get(keyB) ?? 1;
    if (countA !== countB) return (countA - countB) * mult;

    const seriesCmp = naturalCompare(seriesA.name, seriesB.name);
    if (seriesCmp !== 0) return seriesCmp;

    return compareSeriesSequence(seriesA.sequence, seriesB.sequence, a.title, b.title);
  }

  if (sort === 'missing_released') {
    const seriesA = getBookPrimarySeries(a);
    const seriesB = getBookPrimarySeries(b);
    const keyA = seriesA.name ? (seriesA.id ?? `name:${seriesA.name.toLowerCase()}`) : null;
    const keyB = seriesB.name ? (seriesB.id ?? `name:${seriesB.name.toLowerCase()}`) : null;
    const countA = keyA ? (seriesMissingReleasedCounts?.get(keyA) ?? 0) : 0;
    const countB = keyB ? (seriesMissingReleasedCounts?.get(keyB) ?? 0) : 0;

    if (countA === 0 && countB === 0) return naturalCompare(a.title, b.title);
    if (countA === 0) return 1;
    if (countB === 0) return -1;
    if (countA !== countB) return (countA - countB) * mult;

    const seriesCmp = naturalCompare(seriesA.name ?? a.title, seriesB.name ?? b.title);
    if (seriesCmp !== 0) return seriesCmp;

    return compareSeriesSequence(seriesA.sequence, seriesB.sequence, a.title, b.title);
  }

  if (sort === 'rating') {
    const cmp = compareBayesianRatings(
      getBookRatingValue(a),
      a.ratingCount,
      getBookRatingValue(b),
      b.ratingCount,
      direction,
      ratingPrior
    );
    if (cmp !== 0) return cmp;
    return naturalCompare(a.title, b.title);
  }

  if (sort === 'my_rating') {
    const rA =
      typeof a.userRating === 'number' && Number.isFinite(a.userRating) && a.userRating > 0
        ? a.userRating
        : null;
    const rB =
      typeof b.userRating === 'number' && Number.isFinite(b.userRating) && b.userRating > 0
        ? b.userRating
        : null;
    if (rA === null && rB === null) return naturalCompare(a.title, b.title);
    if (rA === null) return 1;
    if (rB === null) return -1;
    if (rA !== rB) return (rA - rB) * mult;
    return naturalCompare(a.title, b.title);
  }

  if (sort === 'published') {
    const pubA = getBookPublishedSortKey(a);
    const pubB = getBookPublishedSortKey(b);
    if (!pubA && !pubB) return naturalCompare(a.title, b.title);
    if (!pubA) return 1;
    if (!pubB) return -1;

    const cmp = pubA.localeCompare(pubB);
    if (cmp !== 0) return cmp * mult;
    return naturalCompare(a.title, b.title);
  }

  if (sort === 'last_played') {
    const playA = getBookLastPlayedKey(a);
    const playB = getBookLastPlayedKey(b);
    if (!playA && !playB) return naturalCompare(a.title, b.title);
    if (!playA) return 1;
    if (!playB) return -1;

    const cmp = playA.localeCompare(playB);
    if (cmp !== 0) return cmp * mult;
    return naturalCompare(a.title, b.title);
  }

  if (sort === 'recent') {
    const cmp = a.createdAt.localeCompare(b.createdAt);
    if (cmp !== 0) return cmp * mult;
    return naturalCompare(a.title, b.title);
  }

  if (sort === 'size') {
    const cmp = (a.sizeBytes || 0) - (b.sizeBytes || 0);
    if (cmp !== 0) return cmp * mult;
    return naturalCompare(a.title, b.title);
  }

  if (sort === 'duration') {
    const cmp = a.durationSec - b.durationSec;
    if (cmp !== 0) return cmp * mult;
    return naturalCompare(a.title, b.title);
  }

  if (sort === 'progress') {
    const cmp = compareProgressRatios(getBookProgressRatio(a), getBookProgressRatio(b), direction);
    if (cmp !== 0) return cmp;
    return naturalCompare(a.title, b.title);
  }

  return naturalCompare(a.title, b.title) * mult;
}

export function compareAuthors(
  a: AuthorSummary,
  b: AuthorSummary,
  field: AuthorSortField,
  direction: SortDirection
): number {
  const mult = direction === 'asc' ? 1 : -1;
  let cmp = 0;

  switch (field) {
    case 'name':
      cmp = naturalCompare(a.name, b.name);
      break;
    case 'last_first':
      cmp = naturalCompare(getAuthorLastFirstKey(a.name), getAuthorLastFirstKey(b.name));
      break;
    case 'books':
      cmp = a.bookCount - b.bookCount;
      break;
    case 'duration':
      cmp = a.totalDurationSec - b.totalDurationSec;
      break;
    case 'added':
      cmp = a.createdAt.localeCompare(b.createdAt);
      break;
    case 'updated':
      cmp = a.updatedAt.localeCompare(b.updatedAt);
      break;
  }

  if (cmp !== 0) return cmp * mult;
  return naturalCompare(a.name, b.name);
}

export type NarratorSortField = 'name' | 'last_first' | 'books' | 'duration';

export function compareNarrators(
  a: NarratorSummary,
  b: NarratorSummary,
  field: NarratorSortField,
  direction: SortDirection
): number {
  const mult = direction === 'asc' ? 1 : -1;
  let cmp = 0;

  switch (field) {
    case 'name':
      cmp = naturalCompare(a.name, b.name);
      break;
    case 'last_first':
      cmp = naturalCompare(getAuthorLastFirstKey(a.name), getAuthorLastFirstKey(b.name));
      break;
    case 'books':
      cmp = a.bookCount - b.bookCount;
      break;
    case 'duration':
      cmp = a.totalDurationSec - b.totalDurationSec;
      break;
  }

  if (cmp !== 0) return cmp * mult;
  return naturalCompare(a.name, b.name);
}

/**
 * Detects missing integer book numbers in a series (e.g. having #1, #2, #4 -> [3]).
 * Handles omnibus ranges like "1-3" or "1–3", ignores decimal novellas (0.5, 2.5)
 * as gap anchors, and ignores implausible sequence numbers (>= 150) such as years.
 */
export function detectSeriesSequenceGaps(sequences: Array<string | null | undefined>): number[] {
  const covered = new Set<number>();
  let maxInt = 0;

  for (const raw of sequences) {
    if (!raw) continue;
    const cleaned = raw
      .trim()
      .replace(/^#/, '')
      .replace(/^book\s*/i, '')
      .trim();
    if (!cleaned) continue;

    // Omnibus range like "1-3" or "1–3"
    const rangeMatch = cleaned.match(/^(\d+)\s*[-–]\s*(\d+)$/);
    if (rangeMatch) {
      const start = Number.parseInt(rangeMatch[1]!, 10);
      const end = Number.parseInt(rangeMatch[2]!, 10);
      if (start >= 1 && end >= start && end <= 150 && end - start <= 50) {
        for (let n = start; n <= end; n++) {
          covered.add(n);
        }
        if (end > maxInt) maxInt = end;
      }
      continue;
    }

    // Pure integer sequence like "1", "02", "10"
    if (/^\d+$/.test(cleaned)) {
      const num = Number.parseInt(cleaned, 10);
      if (num >= 1 && num <= 150) {
        covered.add(num);
        if (num > maxInt) maxInt = num;
      }
    }
  }

  if (maxInt <= 1 || covered.size === 0) return [];

  const missing: number[] = [];
  for (let n = 1; n <= maxInt; n++) {
    if (!covered.has(n)) missing.push(n);
  }
  return missing;
}

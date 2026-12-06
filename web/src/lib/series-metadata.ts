import type { BookSummary } from '../types/api';

export type SeriesBookLike = Pick<
  BookSummary,
  'id' | 'title' | 'isMatched' | 'isOrganized' | 'loudness'
> & {
  sequence?: string | null;
  narrators?: Array<{ id: string; name: string }>;
  genres?: string[];
  publishedYear?: number | null;
  publishedDate?: string | null;
  sizeBytes?: number | null;
  fileMetadataSynced?: boolean | null;
};

export interface SeriesBookStatusSummary<T extends SeriesBookLike = SeriesBookLike> {
  totalCount: number;
  unmatchedBooks: T[];
  organizationConfigured: boolean;
  unorganizedBooks: T[];
  unanalyzedLoudnessBooks: T[];
  unsyncedFileMetadataBooks: T[];
  narrators: Array<{ id: string; name: string }>;
  genres: string[];
  publishedRange: string | null;
  totalSizeBytes: number;
}

function extractPublishedYear(
  book: Pick<SeriesBookLike, 'publishedYear' | 'publishedDate'>
): number | null {
  if (
    typeof book.publishedYear === 'number' &&
    Number.isFinite(book.publishedYear) &&
    book.publishedYear > 0
  ) {
    return Math.trunc(book.publishedYear);
  }
  if (book.publishedDate) {
    const match = book.publishedDate.match(/^(\d{4})/);
    if (match?.[1]) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  return null;
}

export function summarizeSeriesBookStatus<T extends SeriesBookLike>(
  books: readonly T[]
): SeriesBookStatusSummary<T> {
  const unmatchedBooks: T[] = [];
  const unorganizedBooks: T[] = [];
  const unanalyzedLoudnessBooks: T[] = [];
  const unsyncedFileMetadataBooks: T[] = [];
  let organizationConfigured = false;

  const narratorMap = new Map<string, { id: string; name: string }>();
  const genreSet = new Set<string>();
  let minYear: number | null = null;
  let maxYear: number | null = null;
  let totalSizeBytes = 0;

  for (const book of books) {
    if (!book.isMatched) {
      unmatchedBooks.push(book);
    }
    if (book.isOrganized !== null && book.isOrganized !== undefined) {
      organizationConfigured = true;
      if (book.isOrganized === false) {
        unorganizedBooks.push(book);
      }
    }
    if (!book.loudness) {
      unanalyzedLoudnessBooks.push(book);
    }
    if (book.fileMetadataSynced === false) {
      unsyncedFileMetadataBooks.push(book);
    }
    if (Array.isArray(book.narrators)) {
      for (const narrator of book.narrators) {
        if (narrator.id && !narratorMap.has(narrator.id)) {
          narratorMap.set(narrator.id, { id: narrator.id, name: narrator.name });
        }
      }
    }
    if (Array.isArray(book.genres)) {
      for (const genre of book.genres) {
        const trimmed = genre.trim();
        if (trimmed) genreSet.add(trimmed);
      }
    }
    const year = extractPublishedYear(book);
    if (year !== null) {
      if (minYear === null || year < minYear) minYear = year;
      if (maxYear === null || year > maxYear) maxYear = year;
    }
    if (
      typeof book.sizeBytes === 'number' &&
      Number.isFinite(book.sizeBytes) &&
      book.sizeBytes > 0
    ) {
      totalSizeBytes += book.sizeBytes;
    }
  }

  const publishedRange =
    minYear === null ? null : minYear === maxYear ? String(minYear) : `${minYear} – ${maxYear}`;

  const genres = Array.from(genreSet).sort((a, b) => a.localeCompare(b));

  return {
    totalCount: books.length,
    unmatchedBooks,
    organizationConfigured,
    unorganizedBooks,
    unanalyzedLoudnessBooks,
    unsyncedFileMetadataBooks,
    narrators: Array.from(narratorMap.values()),
    genres,
    publishedRange,
    totalSizeBytes,
  };
}

export function formatSeriesBookRef(book: { title: string; sequence?: string | null }): string {
  const seq = book.sequence?.trim();
  if (!seq) return book.title;
  const normalizedSeq = seq.startsWith('#') ? seq : `#${seq}`;
  return `${normalizedSeq} ${book.title}`;
}

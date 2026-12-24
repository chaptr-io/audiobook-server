import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import { type Book, bookSeries, books, series } from '../../db/schema';
import { naturalCompare } from '../../lib/natural-sort';
import { extractSequenceMaxInt } from '../../lib/organizer-template';
import {
  type BookRelationsDTO,
  compareSeriesSequence,
  loadBookRelationsMap,
  splitNames,
} from '../relations';
import type { SeriesAggregateStats } from './types';

/**
 * Computes per-series max sequence integer and canonical primary author across
 * ALL active books in a library so organizing a single book, single series, or
 * entire library always produces identical padding and multi-author grouping.
 */
export type SeriesStatsBookRow = Pick<
  Book,
  'id' | 'title' | 'author' | 'series' | 'seriesIndex' | 'missingAt'
>;

export function computeSeriesStatsFromBooks(
  libBooks: ReadonlyArray<SeriesStatsBookRow>,
  relMap: ReadonlyMap<string, BookRelationsDTO>,
  filterSeriesKeys?: ReadonlySet<string>
): Map<string, SeriesAggregateStats> {
  if (libBooks.length === 0 || (filterSeriesKeys && filterSeriesKeys.size === 0)) {
    return new Map();
  }

  const buckets = new Map<
    string,
    Array<{ title: string; sequence: string | null; primaryAuthor: string | null }>
  >();

  for (const book of libBooks) {
    if (book.missingAt !== null) continue;
    const rel = relMap.get(book.id);
    const primarySeries =
      rel && rel.seriesList.length > 0
        ? rel.seriesList[0]!
        : book.series
          ? { name: book.series, sequence: book.seriesIndex }
          : null;

    if (!primarySeries?.name.trim()) continue;
    const key = primarySeries.name.trim().toLowerCase();
    if (filterSeriesKeys && !filterSeriesKeys.has(key)) continue;
    const primaryAuthor =
      rel && rel.authors.length > 0 ? rel.authors[0]!.name : (splitNames(book.author)[0] ?? null);

    const list = buckets.get(key) ?? [];
    list.push({
      title: book.title,
      sequence: primarySeries.sequence ?? null,
      primaryAuthor,
    });
    buckets.set(key, list);
  }

  const stats = new Map<string, SeriesAggregateStats>();

  for (const [seriesKey, entries] of buckets.entries()) {
    entries.sort((a, b) => compareSeriesSequence(a.sequence, b.sequence, a.title, b.title));

    let maxSequenceInt = 0;
    const authorCounts = new Map<string, { name: string; count: number; earliestRank: number }>();

    for (let rank = 0; rank < entries.length; rank++) {
      const entry = entries[rank]!;
      const seqMax = extractSequenceMaxInt(entry.sequence);
      if (seqMax !== null && seqMax > maxSequenceInt) {
        maxSequenceInt = seqMax;
      }

      if (entry.primaryAuthor) {
        const aKey = entry.primaryAuthor.trim().toLowerCase();
        const existing = authorCounts.get(aKey);
        if (existing) {
          existing.count += 1;
        } else {
          authorCounts.set(aKey, {
            name: entry.primaryAuthor.trim(),
            count: 1,
            earliestRank: rank,
          });
        }
      }
    }

    let canonicalAuthor: string | null = null;
    if (authorCounts.size > 0) {
      const ranked = Array.from(authorCounts.values()).sort((a, b) => {
        if (b.count !== a.count) return b.count - a.count;
        if (a.earliestRank !== b.earliestRank) return a.earliestRank - b.earliestRank;
        return naturalCompare(a.name, b.name);
      });
      canonicalAuthor = ranked[0]!.name;
    }

    stats.set(seriesKey, {
      maxSequenceInt,
      canonicalAuthor,
    });
  }

  return stats;
}

export function computeLibrarySeriesStats(
  db: AppDatabase,
  libraryId: string,
  extraBooks: Book[] = [],
  filterSeriesKeys?: ReadonlySet<string>
): Map<string, SeriesAggregateStats> {
  if (filterSeriesKeys && filterSeriesKeys.size === 0) {
    return new Map();
  }

  let existingLibBooks: SeriesStatsBookRow[];
  if (filterSeriesKeys) {
    const targetKeys = Array.from(filterSeriesKeys);
    const linkedBooks = db
      .select({
        id: books.id,
        title: books.title,
        author: books.author,
        series: books.series,
        seriesIndex: books.seriesIndex,
        missingAt: books.missingAt,
      })
      .from(books)
      .innerJoin(bookSeries, eq(bookSeries.bookId, books.id))
      .innerJoin(series, eq(series.id, bookSeries.seriesId))
      .where(
        and(
          eq(books.libraryId, libraryId),
          isNull(books.missingAt),
          inArray(series.nameLower, targetKeys)
        )
      )
      .all();

    const legacyBooks = db
      .select({
        id: books.id,
        title: books.title,
        author: books.author,
        series: books.series,
        seriesIndex: books.seriesIndex,
        missingAt: books.missingAt,
      })
      .from(books)
      .where(
        and(
          eq(books.libraryId, libraryId),
          isNull(books.missingAt),
          inArray(sql`lower(trim(${books.series}))`, targetKeys)
        )
      )
      .all();

    existingLibBooks = [...linkedBooks, ...legacyBooks];
  } else {
    existingLibBooks = db
      .select({
        id: books.id,
        title: books.title,
        author: books.author,
        series: books.series,
        seriesIndex: books.seriesIndex,
        missingAt: books.missingAt,
      })
      .from(books)
      .where(and(eq(books.libraryId, libraryId), isNull(books.missingAt)))
      .all();
  }

  const mergedById = new Map<string, SeriesStatsBookRow>();
  for (const b of existingLibBooks) {
    mergedById.set(b.id, b);
  }
  for (const b of extraBooks) {
    if (b.missingAt === null && !mergedById.has(b.id)) {
      mergedById.set(b.id, b);
    }
  }
  const libBooks = Array.from(mergedById.values());

  if (libBooks.length === 0) {
    return new Map();
  }

  const relMap = loadBookRelationsMap(
    db,
    libBooks.map((b) => b.id),
    { includeMediaStats: false }
  );

  return computeSeriesStatsFromBooks(libBooks, relMap, filterSeriesKeys);
}

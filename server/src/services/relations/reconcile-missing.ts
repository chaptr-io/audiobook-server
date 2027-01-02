import { and, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import {
  authors,
  bookAuthors,
  bookNarrators,
  bookSeries,
  books,
  narrators,
  series,
  trackedBooks,
} from '../../db/schema';
import {
  type AudibleAuthorBookItem,
  type AudibleSeriesBookItem,
  countReleasedMissingBooks,
  filterMissingAudibleAuthorBooks,
  filterMissingAudibleSeriesBooks,
} from '../../lib/audible';
import { buildTitleAuthorKey, normalizeAsinKey, normalizeIsbnKey } from '../../lib/book-discovery';
import { chunkArray, queryInChunks } from '../../lib/sql-chunks';
import { loadBookRelationsMap } from './loaders';

/**
 * Runs batched Audible missing-books & tracked-books reconciliation once after a bulk loop
 * that invoked `syncBookRelations(..., { deferReconcile: true })`.
 */
export function reconcileDeferredBookRelations(
  db: AppDatabase,
  touched: {
    seriesIds?: Iterable<string>;
    authorIds?: Iterable<string>;
    bookIds?: Iterable<string>;
  }
): void {
  const seriesIds = touched.seriesIds ? Array.from(new Set(touched.seriesIds)) : [];
  const authorIds = touched.authorIds ? Array.from(new Set(touched.authorIds)) : [];
  const bookIds = touched.bookIds ? Array.from(new Set(touched.bookIds)) : [];
  if (seriesIds.length > 0) {
    reconcileSeriesAudibleMissing(db, seriesIds);
  }
  if (authorIds.length > 0) {
    reconcileAuthorAudibleMissing(db, authorIds);
  }
  if (bookIds.length > 0) {
    reconcileTrackedBooksForOwnedBooks(db, bookIds);
  }
}

/**
 * Re-filters cached Audible missing books (`audibleMissingJson` / `audibleMissingCount`)
 * on the given series against their currently owned (non-missing, non-trashed) books.
 * Purely local (no network calls) and a no-op for series that have not been checked on Audible.
 */
export function reconcileSeriesAudibleMissing(db: AppDatabase, seriesIds: Iterable<string>): void {
  const uniqueIds = Array.from(new Set(seriesIds)).filter(Boolean);
  if (uniqueIds.length === 0) return;

  const seriesRows = db
    .select({
      id: series.id,
      audibleMissingJson: series.audibleMissingJson,
      audibleMissingCount: series.audibleMissingCount,
    })
    .from(series)
    .where(and(inArray(series.id, uniqueIds), isNotNull(series.audibleMissingJson)))
    .all();

  if (seriesRows.length === 0) return;

  for (const s of seriesRows) {
    if (!s.audibleMissingJson) continue;
    let cachedMissing: AudibleSeriesBookItem[];
    try {
      const parsed = JSON.parse(s.audibleMissingJson);
      if (!Array.isArray(parsed) || parsed.length === 0) continue;
      cachedMissing = parsed as AudibleSeriesBookItem[];
    } catch {
      continue;
    }

    const ownedBooks = db
      .select({
        asin: books.asin,
        sequence: bookSeries.sequence,
        title: books.title,
      })
      .from(bookSeries)
      .innerJoin(books, eq(books.id, bookSeries.bookId))
      .where(and(eq(bookSeries.seriesId, s.id), isNull(books.missingAt), isNull(books.trashedAt)))
      .all();

    const nextMissing = filterMissingAudibleSeriesBooks(cachedMissing, ownedBooks);
    const nextCount = countReleasedMissingBooks(nextMissing);

    if (nextMissing.length !== cachedMissing.length || nextCount !== s.audibleMissingCount) {
      const nowIso = new Date().toISOString();
      db.update(series)
        .set({
          audibleMissingJson: JSON.stringify(nextMissing),
          audibleMissingCount: nextCount,
          updatedAt: nowIso,
        })
        .where(eq(series.id, s.id))
        .run();
    }
  }
}

/**
 * Re-filters cached Audible missing books (`audibleMissingJson` / `audibleMissingCount`)
 * on the given authors against their currently owned (non-missing, non-trashed) books.
 * Purely local (no network calls) and a no-op for authors that have not been checked on Audible.
 */
export function reconcileAuthorAudibleMissing(db: AppDatabase, authorIds: Iterable<string>): void {
  const uniqueIds = Array.from(new Set(authorIds)).filter(Boolean);
  if (uniqueIds.length === 0) return;

  const authorRows = db
    .select({
      id: authors.id,
      audibleMissingJson: authors.audibleMissingJson,
      audibleMissingCount: authors.audibleMissingCount,
    })
    .from(authors)
    .where(and(inArray(authors.id, uniqueIds), isNotNull(authors.audibleMissingJson)))
    .all();

  if (authorRows.length === 0) return;

  for (const a of authorRows) {
    if (!a.audibleMissingJson) continue;
    let cachedMissing: AudibleAuthorBookItem[];
    try {
      const parsed = JSON.parse(a.audibleMissingJson);
      if (!Array.isArray(parsed) || parsed.length === 0) continue;
      cachedMissing = parsed as AudibleAuthorBookItem[];
    } catch {
      continue;
    }

    const ownedRows = db
      .select({
        id: books.id,
        asin: books.asin,
        title: books.title,
      })
      .from(bookAuthors)
      .innerJoin(books, eq(books.id, bookAuthors.bookId))
      .where(and(eq(bookAuthors.authorId, a.id), isNull(books.missingAt), isNull(books.trashedAt)))
      .all();

    const relMap = loadBookRelationsMap(
      db,
      ownedRows.map((b) => b.id)
    );
    const ownedBooks = ownedRows.map((b) => ({
      asin: b.asin,
      title: b.title,
      series: (relMap.get(b.id)?.seriesList ?? []).map((s) => ({
        name: s.name,
        sequence: s.sequence,
      })),
    }));

    const nextMissing = filterMissingAudibleAuthorBooks(cachedMissing, ownedBooks);
    const nextCount = countReleasedMissingBooks(nextMissing);

    if (nextMissing.length !== cachedMissing.length || nextCount !== a.audibleMissingCount) {
      const nowIso = new Date().toISOString();
      db.update(authors)
        .set({
          audibleMissingJson: JSON.stringify(nextMissing),
          audibleMissingCount: nextCount,
          updatedAt: nowIso,
        })
        .where(eq(authors.id, a.id))
        .run();
    }
  }
}

/**
 * Re-filters cached Audible/Hardcover missing books (`audibleMissingJson` / `audibleMissingCount`)
 * for the given narrator IDs against currently owned books so newly imported/edited books
 * disappear from the narrator's cached discovery list automatically.
 */
export function reconcileNarratorAudibleMissing(
  db: AppDatabase,
  narratorIds: Iterable<string>
): void {
  const uniqueIds = Array.from(new Set(narratorIds)).filter(Boolean);
  if (uniqueIds.length === 0) return;

  const narratorRows = db
    .select({
      id: narrators.id,
      audibleMissingJson: narrators.audibleMissingJson,
      audibleMissingCount: narrators.audibleMissingCount,
    })
    .from(narrators)
    .where(and(inArray(narrators.id, uniqueIds), isNotNull(narrators.audibleMissingJson)))
    .all();

  if (narratorRows.length === 0) return;

  for (const n of narratorRows) {
    if (!n.audibleMissingJson) continue;
    let cachedMissing: AudibleAuthorBookItem[];
    try {
      const parsed = JSON.parse(n.audibleMissingJson);
      if (!Array.isArray(parsed) || parsed.length === 0) continue;
      cachedMissing = parsed as AudibleAuthorBookItem[];
    } catch {
      continue;
    }

    const ownedRows = db
      .select({
        id: books.id,
        asin: books.asin,
        title: books.title,
      })
      .from(bookNarrators)
      .innerJoin(books, eq(books.id, bookNarrators.bookId))
      .where(
        and(eq(bookNarrators.narratorId, n.id), isNull(books.missingAt), isNull(books.trashedAt))
      )
      .all();

    const relMap = loadBookRelationsMap(
      db,
      ownedRows.map((b) => b.id)
    );
    const ownedBooks = ownedRows.map((b) => ({
      asin: b.asin,
      title: b.title,
      series: (relMap.get(b.id)?.seriesList ?? []).map((s) => ({
        name: s.name,
        sequence: s.sequence,
      })),
    }));

    const nextMissing = filterMissingAudibleAuthorBooks(cachedMissing, ownedBooks);
    const nextCount = countReleasedMissingBooks(nextMissing);

    if (nextMissing.length !== cachedMissing.length || nextCount !== n.audibleMissingCount) {
      const nowIso = new Date().toISOString();
      db.update(narrators)
        .set({
          audibleMissingJson: JSON.stringify(nextMissing),
          audibleMissingCount: nextCount,
          updatedAt: nowIso,
        })
        .where(eq(narrators.id, n.id))
        .run();
    }
  }
}

/**
 * Reconciles cached Audible missing books for all series, authors, and narrators linked to `bookId`,
 * and removes any manually tracked single book that now matches `bookId`.
 */
export function reconcileBookSeriesAudibleMissing(db: AppDatabase, bookId: string): void {
  const seriesRows = db
    .select({ seriesId: bookSeries.seriesId })
    .from(bookSeries)
    .where(eq(bookSeries.bookId, bookId))
    .all();
  if (seriesRows.length > 0) {
    reconcileSeriesAudibleMissing(
      db,
      seriesRows.map((r) => r.seriesId)
    );
  }
  const authorRows = db
    .select({ authorId: bookAuthors.authorId })
    .from(bookAuthors)
    .where(eq(bookAuthors.bookId, bookId))
    .all();
  if (authorRows.length > 0) {
    reconcileAuthorAudibleMissing(
      db,
      authorRows.map((r) => r.authorId)
    );
  }
  const narratorRows = db
    .select({ narratorId: bookNarrators.narratorId })
    .from(bookNarrators)
    .where(eq(bookNarrators.bookId, bookId))
    .all();
  if (narratorRows.length > 0) {
    reconcileNarratorAudibleMissing(
      db,
      narratorRows.map((r) => r.narratorId)
    );
  }
  reconcileTrackedBooksForOwnedBook(db, bookId);
}

/**
 * Removes any `tracked_books` entries fulfilled by one or more owned (non-missing, non-trashed) books,
 * scanning `tracked_books` only once for the entire batch.
 */
function reconcileTrackedBooksForOwnedBooks(db: AppDatabase, bookIds: string[]): void {
  const uniqueIds = Array.from(new Set(bookIds));
  if (uniqueIds.length === 0) return;

  const trackedRows = db.select().from(trackedBooks).all();
  if (trackedRows.length === 0) return;

  const ownedRows = queryInChunks(uniqueIds, (chunk) =>
    db
      .select({
        id: books.id,
        asin: books.asin,
        isbn: books.isbn,
        title: books.title,
        author: books.author,
        seriesIndex: books.seriesIndex,
      })
      .from(books)
      .where(and(inArray(books.id, chunk), isNull(books.missingAt), isNull(books.trashedAt)))
      .all()
  );
  if (ownedRows.length === 0) return;

  const parsedTracked = trackedRows.map((row) => {
    let rowFirstAuthor: string | null = null;
    try {
      const parsed = JSON.parse(row.authorsJson);
      if (Array.isArray(parsed) && typeof parsed[0] === 'string') {
        rowFirstAuthor = parsed[0];
      }
    } catch {
      // ignore malformed json
    }
    return {
      id: row.id,
      asin: normalizeAsinKey(row.asin),
      isbn: normalizeIsbnKey(row.isbn),
      seq: row.seriesSequence?.trim().toLowerCase() || '',
      taKey: buildTitleAuthorKey(row.title, rowFirstAuthor),
    };
  });

  const idsToDelete = new Set<string>();
  for (const owned of ownedRows) {
    const ownedAsin = normalizeAsinKey(owned.asin);
    const ownedIsbn = normalizeIsbnKey(owned.isbn);
    const ownedFirstAuthor = owned.author?.split(/[,;]+/)[0]?.trim() || null;
    const ownedTaKey = buildTitleAuthorKey(owned.title, ownedFirstAuthor);
    const ownedSeq = owned.seriesIndex?.trim().toLowerCase() || '';

    for (const row of parsedTracked) {
      if (idsToDelete.has(row.id)) continue;
      if (ownedAsin && row.asin && ownedAsin === row.asin) {
        idsToDelete.add(row.id);
        continue;
      }
      if (ownedIsbn && row.isbn && ownedIsbn === row.isbn) {
        if (!(ownedAsin && row.asin && ownedAsin !== row.asin)) {
          idsToDelete.add(row.id);
        }
        continue;
      }
      if (ownedAsin && row.asin && ownedAsin !== row.asin) {
        continue;
      }
      if (ownedTaKey && row.taKey && row.taKey === ownedTaKey) {
        if (ownedSeq && row.seq && ownedSeq !== row.seq) {
          continue;
        }
        idsToDelete.add(row.id);
      }
    }
  }

  if (idsToDelete.size > 0) {
    for (const chunk of chunkArray(Array.from(idsToDelete))) {
      db.delete(trackedBooks).where(inArray(trackedBooks.id, chunk)).run();
    }
  }
}

/**
 * Removes any `tracked_books` entries fulfilled by the owned (non-missing, non-trashed) book `bookId`.
 */
export function reconcileTrackedBooksForOwnedBook(db: AppDatabase, bookId: string): void {
  reconcileTrackedBooksForOwnedBooks(db, [bookId]);
}

/**
 * Removes empty authors (without custom bio/image), narrators, and series that have no remaining books.
 */
export function cleanupOrphanedEntities(db: AppDatabase): void {
  db.delete(authors)
    .where(
      and(
        or(isNull(authors.bio), eq(authors.bio, '')),
        or(isNull(authors.imagePath), eq(authors.imagePath, '')),
        sql`NOT EXISTS (SELECT 1 FROM ${bookAuthors} WHERE ${bookAuthors.authorId} = ${authors.id})`
      )
    )
    .run();

  db.delete(narrators)
    .where(
      sql`NOT EXISTS (SELECT 1 FROM ${bookNarrators} WHERE ${bookNarrators.narratorId} = ${narrators.id})`
    )
    .run();

  db.delete(series)
    .where(
      and(
        eq(series.tracked, false),
        sql`NOT EXISTS (SELECT 1 FROM ${bookSeries} WHERE ${bookSeries.seriesId} = ${series.id})`
      )
    )
    .run();
}

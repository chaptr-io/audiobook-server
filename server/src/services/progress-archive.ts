import { randomUUID } from 'node:crypto';
import { and, eq, inArray, isNull, or, type SQL } from 'drizzle-orm';
import type { AppDatabase } from '../db';
import {
  type ArchivedBookBookmark,
  type ArchivedBookProgress,
  archivedBookBookmarks,
  archivedBookProgress,
  archivedUserBookRatings,
  bookmarks,
  books,
  progress,
  tracks,
  userBookRatings,
} from '../db/schema';

const SQLITE_CHUNK_SIZE = 400;

export interface ArchiveBookIdentity {
  id: string;
  asin: string | null;
  isbn: string | null;
  title: string;
  author: string | null;
  relativePath: string;
  durationSec: number;
}

export interface RestoreTrackRef {
  id: string;
  trackIndex: number;
}

export function normalizeIdentityText(value: string | null | undefined): string | null {
  if (!value) return null;
  const normalized = value.trim().replace(/\s+/g, ' ').toLowerCase();
  return normalized.length > 0 ? normalized : null;
}

export function normalizeIdentifier(value: string | null | undefined): string | null {
  if (!value) return null;
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : null;
}

export function durationsMatch(a: number, b: number): boolean {
  if (a <= 0 || b <= 0) return true;
  const tolerance = Math.max(5, Math.max(a, b) * 0.01);
  return Math.abs(a - b) <= tolerance;
}

import { chunkArray } from '../lib/sql-chunks';

/**
 * Snapshots all per-user progress and bookmarks for the given book IDs into
 * `archived_book_progress` and `archived_book_bookmarks`.
 * Call this inside the same SQLite transaction immediately before deleting
 * libraries, library folders, or books.
 */
export function archiveBooksUserData(
  db: AppDatabase,
  bookIds: string[]
): { archivedProgress: number; archivedBookmarks: number; archivedRatings: number } {
  const uniqueBookIds = [...new Set(bookIds.filter((id) => id.length > 0))];
  if (uniqueBookIds.length === 0) {
    return { archivedProgress: 0, archivedBookmarks: 0, archivedRatings: 0 };
  }

  const bookById = new Map<string, ArchiveBookIdentity>();
  const progressRows: Array<typeof progress.$inferSelect> = [];
  const bookmarkRows: Array<typeof bookmarks.$inferSelect> = [];
  const ratingRows: Array<typeof userBookRatings.$inferSelect> = [];
  const trackIndexById = new Map<string, number>();

  for (const chunk of chunkArray(uniqueBookIds, SQLITE_CHUNK_SIZE)) {
    const bookRows = db
      .select({
        id: books.id,
        asin: books.asin,
        isbn: books.isbn,
        title: books.title,
        author: books.author,
        relativePath: books.relativePath,
        trashedOriginalRelativePath: books.trashedOriginalRelativePath,
        durationSec: books.durationSec,
      })
      .from(books)
      .where(inArray(books.id, chunk))
      .all();
    for (const b of bookRows) {
      bookById.set(b.id, {
        id: b.id,
        asin: b.asin,
        isbn: b.isbn,
        title: b.title,
        author: b.author,
        relativePath: b.trashedOriginalRelativePath ?? b.relativePath,
        durationSec: b.durationSec,
      });
    }

    const pRows = db.select().from(progress).where(inArray(progress.bookId, chunk)).all();
    progressRows.push(...pRows);

    const bRows = db.select().from(bookmarks).where(inArray(bookmarks.bookId, chunk)).all();
    bookmarkRows.push(...bRows);

    const rRows = db
      .select()
      .from(userBookRatings)
      .where(inArray(userBookRatings.bookId, chunk))
      .all();
    ratingRows.push(...rRows);
  }

  if (progressRows.length === 0 && bookmarkRows.length === 0 && ratingRows.length === 0) {
    return { archivedProgress: 0, archivedBookmarks: 0, archivedRatings: 0 };
  }

  const neededTrackIds = [
    ...new Set([
      ...progressRows.map((p) => p.trackId).filter((id): id is string => Boolean(id)),
      ...bookmarkRows.map((b) => b.trackId).filter((id): id is string => Boolean(id)),
    ]),
  ];

  for (const chunk of chunkArray(neededTrackIds, SQLITE_CHUNK_SIZE)) {
    const tRows = db
      .select({ id: tracks.id, trackIndex: tracks.trackIndex })
      .from(tracks)
      .where(inArray(tracks.id, chunk))
      .all();
    for (const t of tRows) {
      trackIndexById.set(t.id, t.trackIndex);
    }
  }

  const nowIso = new Date().toISOString();
  let archivedProgress = 0;
  let archivedBookmarks = 0;
  let archivedRatings = 0;

  for (const p of progressRows) {
    const book = bookById.get(p.bookId);
    if (!book) continue;
    const normalizedTitle = normalizeIdentityText(book.title) ?? book.relativePath.toLowerCase();
    const normalizedAuthor = normalizeIdentityText(book.author);
    const asin = normalizeIdentifier(book.asin);
    const isbn = normalizeIdentifier(book.isbn);

    db.insert(archivedBookProgress)
      .values({
        id: randomUUID(),
        userId: p.userId,
        asin,
        isbn,
        normalizedTitle,
        normalizedAuthor,
        relativePath: book.relativePath,
        durationSec: book.durationSec,
        trackIndex: p.trackId ? (trackIndexById.get(p.trackId) ?? null) : null,
        positionSec: p.positionSec,
        isFinished: p.isFinished,
        finishedAt: p.finishedAt,
        creditDuration: p.creditDuration,
        playbackRate: p.playbackRate,
        volumeBoostDb: p.volumeBoostDb,
        autoNormalizeEnabled: p.autoNormalizeEnabled,
        drcEnabled: p.drcEnabled,
        eqPreset: p.eqPreset,
        eqBands: p.eqBands,
        clientUpdatedAt: p.clientUpdatedAt,
        serverUpdatedAt: p.serverUpdatedAt,
        archivedAt: nowIso,
      })
      .run();
    archivedProgress++;
  }

  for (const b of bookmarkRows) {
    const book = bookById.get(b.bookId);
    if (!book) continue;
    const normalizedTitle = normalizeIdentityText(book.title) ?? book.relativePath.toLowerCase();
    const normalizedAuthor = normalizeIdentityText(book.author);
    const asin = normalizeIdentifier(book.asin);
    const isbn = normalizeIdentifier(book.isbn);

    db.insert(archivedBookBookmarks)
      .values({
        id: randomUUID(),
        userId: b.userId,
        asin,
        isbn,
        normalizedTitle,
        normalizedAuthor,
        relativePath: book.relativePath,
        durationSec: book.durationSec,
        trackIndex: b.trackId ? (trackIndexById.get(b.trackId) ?? null) : null,
        positionSec: b.positionSec,
        timeSec: b.timeSec,
        title: b.title,
        createdAt: b.createdAt,
        updatedAt: b.updatedAt,
        archivedAt: nowIso,
      })
      .run();
    archivedBookmarks++;
  }

  for (const r of ratingRows) {
    const book = bookById.get(r.bookId);
    if (!book) continue;
    const normalizedTitle = normalizeIdentityText(book.title) ?? book.relativePath.toLowerCase();
    const normalizedAuthor = normalizeIdentityText(book.author);
    const asin = normalizeIdentifier(book.asin);
    const isbn = normalizeIdentifier(book.isbn);

    db.insert(archivedUserBookRatings)
      .values({
        id: randomUUID(),
        userId: r.userId,
        asin,
        isbn,
        normalizedTitle,
        normalizedAuthor,
        relativePath: book.relativePath,
        durationSec: book.durationSec,
        rating: r.rating,
        review: r.review,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        archivedAt: nowIso,
      })
      .run();
    archivedRatings++;
  }

  return { archivedProgress, archivedBookmarks, archivedRatings };
}

function getMatchTier(
  candidate: {
    asin: string | null;
    isbn: string | null;
    normalizedTitle: string;
    normalizedAuthor: string | null;
    relativePath: string;
    durationSec: number;
  },
  target: {
    asin: string | null;
    isbn: string | null;
    normalizedTitle: string;
    normalizedAuthor: string | null;
    relativePath: string;
    durationSec: number;
  }
): number | null {
  if (target.asin && candidate.asin && target.asin === candidate.asin) {
    return 1;
  }
  if (target.isbn && candidate.isbn && target.isbn === candidate.isbn) {
    return 2;
  }
  if (
    target.relativePath === candidate.relativePath &&
    durationsMatch(target.durationSec, candidate.durationSec)
  ) {
    return 3;
  }
  if (
    target.normalizedTitle === candidate.normalizedTitle &&
    target.normalizedAuthor === candidate.normalizedAuthor &&
    durationsMatch(target.durationSec, candidate.durationSec)
  ) {
    return 4;
  }
  return null;
}

function buildMatchCondition(
  table:
    | typeof archivedBookProgress
    | typeof archivedBookBookmarks
    | typeof archivedUserBookRatings,
  target: {
    asin: string | null;
    isbn: string | null;
    normalizedTitle: string;
    normalizedAuthor: string | null;
    relativePath: string;
  }
): SQL | undefined {
  const clauses: SQL[] = [eq(table.relativePath, target.relativePath)];
  if (target.asin) {
    clauses.push(eq(table.asin, target.asin));
  }
  if (target.isbn) {
    clauses.push(eq(table.isbn, target.isbn));
  }
  if (target.normalizedAuthor !== null) {
    const titleAuthor = and(
      eq(table.normalizedTitle, target.normalizedTitle),
      eq(table.normalizedAuthor, target.normalizedAuthor)
    );
    if (titleAuthor) clauses.push(titleAuthor);
  } else {
    const titleNullAuthor = and(
      eq(table.normalizedTitle, target.normalizedTitle),
      isNull(table.normalizedAuthor)
    );
    if (titleNullAuthor) clauses.push(titleNullAuthor);
  }
  return or(...clauses);
}

/**
 * Restores any archived per-user progress and bookmarks that match a newly scanned book.
 * Call this inside the scanner's per-book transaction after inserting the book and its tracks.
 */
export function restoreArchivedUserDataForBook(
  db: AppDatabase,
  book: ArchiveBookIdentity,
  bookTracks: RestoreTrackRef[]
): { restoredProgress: number; restoredBookmarks: number; restoredRatings: number } {
  const target = {
    asin: normalizeIdentifier(book.asin),
    isbn: normalizeIdentifier(book.isbn),
    normalizedTitle: normalizeIdentityText(book.title) ?? book.relativePath.toLowerCase(),
    normalizedAuthor: normalizeIdentityText(book.author),
    relativePath: book.relativePath,
    durationSec: book.durationSec,
  };

  const trackIdByIndex = new Map<number, string>();
  for (const t of bookTracks) {
    trackIdByIndex.set(t.trackIndex, t.id);
  }

  let restoredProgress = 0;
  let restoredBookmarks = 0;
  let restoredRatings = 0;

  // 1. Restore progress
  const progressCondition = buildMatchCondition(archivedBookProgress, target);
  if (progressCondition) {
    const candidates = db.select().from(archivedBookProgress).where(progressCondition).all();
    const matchedByUser = new Map<
      string,
      { best: ArchivedBookProgress; bestTier: number; allIds: string[] }
    >();

    for (const row of candidates) {
      const tier = getMatchTier(row, target);
      if (tier === null) continue;
      const existing = matchedByUser.get(row.userId);
      if (!existing) {
        matchedByUser.set(row.userId, { best: row, bestTier: tier, allIds: [row.id] });
      } else {
        existing.allIds.push(row.id);
        if (
          tier < existing.bestTier ||
          (tier === existing.bestTier && row.serverUpdatedAt > existing.best.serverUpdatedAt)
        ) {
          existing.best = row;
          existing.bestTier = tier;
        }
      }
    }

    const consumedProgressIds: string[] = [];
    for (const { best, allIds } of matchedByUser.values()) {
      const trackId =
        best.trackIndex !== null ? (trackIdByIndex.get(best.trackIndex) ?? null) : null;
      const inserted = db
        .insert(progress)
        .values({
          userId: best.userId,
          bookId: book.id,
          trackId,
          positionSec: best.positionSec,
          isFinished: best.isFinished,
          finishedAt: best.finishedAt,
          creditDuration: best.creditDuration,
          playbackRate: best.playbackRate,
          volumeBoostDb: best.volumeBoostDb,
          autoNormalizeEnabled: best.autoNormalizeEnabled,
          drcEnabled: best.drcEnabled,
          eqPreset: best.eqPreset,
          eqBands: best.eqBands,
          clientUpdatedAt: best.clientUpdatedAt,
          serverUpdatedAt: best.serverUpdatedAt,
        })
        .onConflictDoNothing()
        .returning({ userId: progress.userId })
        .get();
      if (inserted) {
        restoredProgress++;
      }
      consumedProgressIds.push(...allIds);
    }

    for (const chunk of chunkArray(consumedProgressIds, SQLITE_CHUNK_SIZE)) {
      db.delete(archivedBookProgress).where(inArray(archivedBookProgress.id, chunk)).run();
    }
  }

  // 2. Restore bookmarks
  const bookmarkCondition = buildMatchCondition(archivedBookBookmarks, target);
  if (bookmarkCondition) {
    const candidates = db.select().from(archivedBookBookmarks).where(bookmarkCondition).all();
    const matchedBookmarks: ArchivedBookBookmark[] = [];
    for (const row of candidates) {
      if (getMatchTier(row, target) !== null) {
        matchedBookmarks.push(row);
      }
    }

    if (matchedBookmarks.length > 0) {
      const seenKeys = new Set<string>();
      const consumedBookmarkIds: string[] = [];

      for (const row of matchedBookmarks) {
        consumedBookmarkIds.push(row.id);
        const dedupKey = `${row.userId}:${row.timeSec}:${row.title}`;
        if (seenKeys.has(dedupKey)) continue;
        seenKeys.add(dedupKey);

        const trackId =
          row.trackIndex !== null ? (trackIdByIndex.get(row.trackIndex) ?? null) : null;
        const inserted = db
          .insert(bookmarks)
          .values({
            id: randomUUID(),
            userId: row.userId,
            bookId: book.id,
            trackId,
            positionSec: row.positionSec,
            timeSec: row.timeSec,
            title: row.title,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
          })
          .onConflictDoNothing()
          .returning({ id: bookmarks.id })
          .get();
        if (inserted) {
          restoredBookmarks++;
        }
      }

      for (const chunk of chunkArray(consumedBookmarkIds, SQLITE_CHUNK_SIZE)) {
        db.delete(archivedBookBookmarks).where(inArray(archivedBookBookmarks.id, chunk)).run();
      }
    }
  }

  // 3. Restore user ratings & reviews
  const ratingCondition = buildMatchCondition(archivedUserBookRatings, target);
  if (ratingCondition) {
    const candidates = db.select().from(archivedUserBookRatings).where(ratingCondition).all();
    const matchedByUser = new Map<
      string,
      {
        best: typeof archivedUserBookRatings.$inferSelect;
        bestTier: number;
        allIds: string[];
      }
    >();

    for (const row of candidates) {
      const tier = getMatchTier(row, target);
      if (tier === null) continue;
      const existing = matchedByUser.get(row.userId);
      if (!existing) {
        matchedByUser.set(row.userId, { best: row, bestTier: tier, allIds: [row.id] });
      } else {
        existing.allIds.push(row.id);
        if (
          tier < existing.bestTier ||
          (tier === existing.bestTier && row.updatedAt > existing.best.updatedAt)
        ) {
          existing.best = row;
          existing.bestTier = tier;
        }
      }
    }

    const consumedRatingIds: string[] = [];
    for (const { best, allIds } of matchedByUser.values()) {
      const inserted = db
        .insert(userBookRatings)
        .values({
          userId: best.userId,
          bookId: book.id,
          rating: best.rating,
          review: best.review,
          createdAt: best.createdAt,
          updatedAt: best.updatedAt,
        })
        .onConflictDoNothing()
        .returning({ userId: userBookRatings.userId })
        .get();
      if (inserted) {
        restoredRatings++;
      }
      consumedRatingIds.push(...allIds);
    }

    for (const chunk of chunkArray(consumedRatingIds, SQLITE_CHUNK_SIZE)) {
      db.delete(archivedUserBookRatings).where(inArray(archivedUserBookRatings.id, chunk)).run();
    }
  }

  return { restoredProgress, restoredBookmarks, restoredRatings };
}

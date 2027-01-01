import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNull, or, type SQL } from 'drizzle-orm';
import type { AppDatabase } from '../db';
import {
  type ArchivedBookBookmark,
  type ArchivedBookProgress,
  archivedBookBookmarks,
  archivedBookCollections,
  archivedBookProgress,
  archivedReadingProgress,
  archivedUserBookRatings,
  archivedUserHardcoverBooks,
  bookEbooks,
  bookmarks,
  books,
  bookVersions,
  collectionBooks,
  collections,
  progress,
  readingProgress,
  tracks,
  userBookRatings,
  userHardcoverBooks,
} from '../db/schema';
import { chunkArray } from '../lib/sql-chunks';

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
  durationSec?: number;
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

function mapOverallToTracks(
  orderedTracks: ReadonlyArray<{ id: string; trackIndex: number; durationSec: number }>,
  overallSec: number
): { trackId: string | null; positionSec: number } {
  if (orderedTracks.length === 0) {
    return { trackId: null, positionSec: Math.max(0, overallSec) };
  }
  const clamped = Math.max(0, overallSec);
  let elapsed = 0;
  for (let i = 0; i < orderedTracks.length; i++) {
    const t = orderedTracks[i]!;
    const dur = Math.max(0, t.durationSec);
    if (i === orderedTracks.length - 1 || (dur > 0 && clamped < elapsed + dur)) {
      const localPos = Math.max(0, clamped - elapsed);
      return {
        trackId: t.id,
        positionSec: dur > 0 ? Math.min(dur, localPos) : localPos,
      };
    }
    elapsed += dur;
  }
  const last = orderedTracks[orderedTracks.length - 1]!;
  return { trackId: last.id, positionSec: Math.max(0, last.durationSec) };
}

/**
 * Snapshots all per-user progress, bookmarks, ratings, collection memberships,
 * and Hardcover mappings for the given book IDs into `archived_*` tables.
 * Call this inside the same SQLite transaction immediately before deleting
 * libraries, library folders, or books.
 */
export function archiveBooksUserData(
  db: AppDatabase,
  bookIds: string[]
): {
  archivedProgress: number;
  archivedBookmarks: number;
  archivedRatings: number;
  archivedCollections: number;
  archivedHardcoverBooks: number;
} {
  const uniqueBookIds = [...new Set(bookIds.filter((id) => id.length > 0))];
  if (uniqueBookIds.length === 0) {
    return {
      archivedProgress: 0,
      archivedBookmarks: 0,
      archivedRatings: 0,
      archivedCollections: 0,
      archivedHardcoverBooks: 0,
    };
  }

  const bookById = new Map<string, ArchiveBookIdentity>();
  const progressRows: Array<typeof progress.$inferSelect> = [];
  const bookmarkRows: Array<typeof bookmarks.$inferSelect> = [];
  const ratingRows: Array<typeof userBookRatings.$inferSelect> = [];
  const collectionRows: Array<{
    userId: string;
    collectionId: string;
    bookId: string;
    sortOrder: number;
    addedAt: string;
  }> = [];
  const hardcoverRows: Array<typeof userHardcoverBooks.$inferSelect> = [];
  const readingRows: Array<typeof readingProgress.$inferSelect> = [];
  const trackIndexById = new Map<string, number>();
  const trackStartOffsetById = new Map<string, number>();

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

    progressRows.push(...db.select().from(progress).where(inArray(progress.bookId, chunk)).all());
    bookmarkRows.push(...db.select().from(bookmarks).where(inArray(bookmarks.bookId, chunk)).all());
    ratingRows.push(
      ...db.select().from(userBookRatings).where(inArray(userBookRatings.bookId, chunk)).all()
    );
    collectionRows.push(
      ...db
        .select({
          userId: collections.userId,
          collectionId: collectionBooks.collectionId,
          bookId: collectionBooks.bookId,
          sortOrder: collectionBooks.sortOrder,
          addedAt: collectionBooks.addedAt,
        })
        .from(collectionBooks)
        .innerJoin(collections, eq(collectionBooks.collectionId, collections.id))
        .where(inArray(collectionBooks.bookId, chunk))
        .all()
    );
    hardcoverRows.push(
      ...db.select().from(userHardcoverBooks).where(inArray(userHardcoverBooks.bookId, chunk)).all()
    );
    readingRows.push(
      ...db.select().from(readingProgress).where(inArray(readingProgress.bookId, chunk)).all()
    );
  }

  if (
    progressRows.length === 0 &&
    bookmarkRows.length === 0 &&
    ratingRows.length === 0 &&
    collectionRows.length === 0 &&
    hardcoverRows.length === 0 &&
    readingRows.length === 0
  ) {
    return {
      archivedProgress: 0,
      archivedBookmarks: 0,
      archivedRatings: 0,
      archivedCollections: 0,
      archivedHardcoverBooks: 0,
    };
  }

  // Load tracks for books with progress or bookmarks so we can record both trackIndex
  // AND cumulative overallPositionSec (for MP3 <-> M4B cross-format restore).
  const booksNeedingTrackOffsets = [
    ...new Set([...progressRows.map((p) => p.bookId), ...bookmarkRows.map((b) => b.bookId)]),
  ];
  if (booksNeedingTrackOffsets.length > 0) {
    const allBookTracks: Array<{
      id: string;
      bookId: string;
      versionId: string | null;
      trackIndex: number;
      durationSec: number;
    }> = [];
    for (const chunk of chunkArray(booksNeedingTrackOffsets, SQLITE_CHUNK_SIZE)) {
      allBookTracks.push(
        ...db
          .select({
            id: tracks.id,
            bookId: tracks.bookId,
            versionId: tracks.versionId,
            trackIndex: tracks.trackIndex,
            durationSec: tracks.durationSec,
          })
          .from(tracks)
          .where(inArray(tracks.bookId, chunk))
          .orderBy(asc(tracks.trackIndex))
          .all()
      );
    }
    const grouped = new Map<string, typeof allBookTracks>();
    for (const t of allBookTracks) {
      trackIndexById.set(t.id, t.trackIndex);
      const groupKey = `${t.bookId}::${t.versionId ?? 'default'}`;
      const list = grouped.get(groupKey);
      if (list) list.push(t);
      else grouped.set(groupKey, [t]);
    }
    for (const list of grouped.values()) {
      list.sort((a, b) => a.trackIndex - b.trackIndex);
      let offset = 0;
      for (const t of list) {
        trackStartOffsetById.set(t.id, offset);
        offset += Math.max(0, t.durationSec);
      }
    }
  }

  const nowIso = new Date().toISOString();
  let archivedProgress = 0;
  let archivedBookmarks = 0;
  let archivedRatings = 0;
  let archivedCollections = 0;
  let archivedHardcoverBooks = 0;

  for (const p of progressRows) {
    const book = bookById.get(p.bookId);
    if (!book) continue;
    const normalizedTitle = normalizeIdentityText(book.title) ?? book.relativePath.toLowerCase();
    const normalizedAuthor = normalizeIdentityText(book.author);
    const asin = normalizeIdentifier(book.asin);
    const isbn = normalizeIdentifier(book.isbn);
    const overallPositionSec = p.trackId
      ? (trackStartOffsetById.get(p.trackId) ?? 0) + Math.max(0, p.positionSec)
      : Math.max(0, p.positionSec);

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
        overallPositionSec,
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

  const readingEbookIds = Array.from(new Set(readingRows.map((rp) => rp.ebookId).filter(Boolean)));
  const ebookMetaById = new Map<string, { sha256: string; filename: string }>();
  for (const chunk of chunkArray(readingEbookIds, SQLITE_CHUNK_SIZE)) {
    const rows = db
      .select({ id: bookEbooks.id, sha256: bookEbooks.sha256, filename: bookEbooks.filename })
      .from(bookEbooks)
      .where(inArray(bookEbooks.id, chunk))
      .all();
    for (const r of rows) {
      ebookMetaById.set(r.id, { sha256: r.sha256, filename: r.filename });
    }
  }

  for (const rp of readingRows) {
    const book = bookById.get(rp.bookId);
    if (!book) continue;
    const ebookMeta = ebookMetaById.get(rp.ebookId);
    const titleNorm = normalizeIdentityText(book.title) ?? book.relativePath.toLowerCase();
    const authorNorm = normalizeIdentityText(book.author);
    const asin = normalizeIdentifier(book.asin);
    const isbn = normalizeIdentifier(book.isbn);
    db.insert(archivedReadingProgress)
      .values({
        id: randomUUID(),
        userId: rp.userId,
        asin,
        isbn,
        ebookSha256: rp.ebookSha256 ?? ebookMeta?.sha256 ?? null,
        ebookFilename: ebookMeta?.filename ?? null,
        titleNorm,
        authorNorm,
        relativePathNorm: book.relativePath.toLowerCase(),
        cfi: rp.cfi,
        fraction: rp.fraction,
        chapterIndex: rp.chapterIndex,
        chapterTitle: rp.chapterTitle,
        chapterFraction: rp.chapterFraction,
        clientUpdatedAt: rp.clientUpdatedAt,
        serverUpdatedAt: rp.serverUpdatedAt,
        archivedAt: nowIso,
      })
      .run();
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

  for (const c of collectionRows) {
    const book = bookById.get(c.bookId);
    if (!book) continue;
    const normalizedTitle = normalizeIdentityText(book.title) ?? book.relativePath.toLowerCase();
    const normalizedAuthor = normalizeIdentityText(book.author);
    const asin = normalizeIdentifier(book.asin);
    const isbn = normalizeIdentifier(book.isbn);

    db.insert(archivedBookCollections)
      .values({
        id: randomUUID(),
        userId: c.userId,
        collectionId: c.collectionId,
        sortOrder: c.sortOrder,
        addedAt: c.addedAt,
        asin,
        isbn,
        normalizedTitle,
        normalizedAuthor,
        relativePath: book.relativePath,
        durationSec: book.durationSec,
        archivedAt: nowIso,
      })
      .run();
    archivedCollections++;
  }

  for (const hc of hardcoverRows) {
    const book = bookById.get(hc.bookId);
    if (!book) continue;
    const normalizedTitle = normalizeIdentityText(book.title) ?? book.relativePath.toLowerCase();
    const normalizedAuthor = normalizeIdentityText(book.author);
    const asin = normalizeIdentifier(book.asin);
    const isbn = normalizeIdentifier(book.isbn);

    db.insert(archivedUserHardcoverBooks)
      .values({
        id: randomUUID(),
        userId: hc.userId,
        asin,
        isbn,
        normalizedTitle,
        normalizedAuthor,
        relativePath: book.relativePath,
        durationSec: book.durationSec,
        hardcoverBookId: hc.hardcoverBookId,
        hardcoverEditionId: hc.hardcoverEditionId,
        hardcoverSlug: hc.hardcoverSlug,
        hardcoverTitle: hc.hardcoverTitle,
        hardcoverUserBookId: hc.hardcoverUserBookId,
        hardcoverReadId: hc.hardcoverReadId,
        matchMethod: hc.matchMethod,
        editionAudioSeconds: hc.editionAudioSeconds,
        editionPages: hc.editionPages,
        lastSyncedPositionSec: hc.lastSyncedPositionSec,
        lastSyncedFinished: hc.lastSyncedFinished,
        lastSyncedRating: hc.lastSyncedRating,
        lastSyncedReview: hc.lastSyncedReview,
        lastSyncedAt: hc.lastSyncedAt,
        createdAt: hc.createdAt,
        updatedAt: hc.updatedAt,
        archivedAt: nowIso,
      })
      .run();
    archivedHardcoverBooks++;
  }

  return {
    archivedProgress,
    archivedBookmarks,
    archivedRatings,
    archivedCollections,
    archivedHardcoverBooks,
  };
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
    | typeof archivedUserBookRatings
    | typeof archivedBookCollections
    | typeof archivedUserHardcoverBooks,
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
 * Restores any archived per-user progress, bookmarks, ratings, collection memberships,
 * and Hardcover mappings that match a newly scanned book.
 * Call this inside the scanner's per-book transaction after inserting the book and its tracks.
 */
export function restoreArchivedUserDataForBook(
  db: AppDatabase,
  book: ArchiveBookIdentity,
  bookTracks: RestoreTrackRef[]
): {
  restoredProgress: number;
  restoredBookmarks: number;
  restoredRatings: number;
  restoredCollections: number;
  restoredHardcoverBooks: number;
} {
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

  // Lazy-load track durations from DB if callers only passed `{ id, trackIndex }`
  let orderedTracksWithDur: Array<{ id: string; trackIndex: number; durationSec: number }> | null =
    null;
  const getOrderedTracksWithDur = () => {
    if (orderedTracksWithDur) return orderedTracksWithDur;
    const allHaveDur = bookTracks.every((t) => typeof t.durationSec === 'number');
    if (allHaveDur && bookTracks.length > 0) {
      orderedTracksWithDur = [...bookTracks]
        .sort((a, b) => a.trackIndex - b.trackIndex)
        .map((t) => ({ id: t.id, trackIndex: t.trackIndex, durationSec: t.durationSec! }));
      return orderedTracksWithDur;
    }
    const primaryVer = db
      .select({ id: bookVersions.id })
      .from(bookVersions)
      .where(
        and(
          eq(bookVersions.bookId, book.id),
          eq(bookVersions.isPrimary, true),
          isNull(bookVersions.trashedAt)
        )
      )
      .get();
    const dbTracks = db
      .select({ id: tracks.id, trackIndex: tracks.trackIndex, durationSec: tracks.durationSec })
      .from(tracks)
      .where(
        primaryVer
          ? and(
              eq(tracks.bookId, book.id),
              eq(tracks.versionId, primaryVer.id),
              isNull(tracks.missingAt)
            )
          : and(eq(tracks.bookId, book.id), isNull(tracks.missingAt))
      )
      .orderBy(asc(tracks.trackIndex))
      .all();
    if (dbTracks.length > 0) {
      orderedTracksWithDur = dbTracks;
    } else {
      orderedTracksWithDur = [...bookTracks]
        .sort((a, b) => a.trackIndex - b.trackIndex)
        .map((t) => ({ id: t.id, trackIndex: t.trackIndex, durationSec: t.durationSec ?? 0 }));
    }
    return orderedTracksWithDur;
  };

  let restoredProgress = 0;
  let restoredBookmarks = 0;
  let restoredRatings = 0;
  let restoredCollections = 0;
  let restoredHardcoverBooks = 0;

  // 1. Restore progress (with overallPositionSec timeline remapping for MP3 <-> M4B replacements)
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
      let trackId = best.trackIndex !== null ? (trackIdByIndex.get(best.trackIndex) ?? null) : null;
      let positionSec = best.positionSec;
      const isUnstartedReset =
        !best.isFinished &&
        best.trackIndex === null &&
        best.positionSec <= 0 &&
        (best.overallPositionSec === null ||
          best.overallPositionSec === undefined ||
          best.overallPositionSec <= 0);

      if (isUnstartedReset) {
        trackId = null;
        positionSec = 0;
      } else if (best.overallPositionSec !== null && best.overallPositionSec !== undefined) {
        const ordered = getOrderedTracksWithDur();
        if (ordered.length > 0) {
          let directOffsetMatches = false;
          if (trackId !== null) {
            let offset = 0;
            for (const t of ordered) {
              if (t.id === trackId) {
                const directOverall = offset + Math.max(0, best.positionSec);
                const fitsTrack = t.durationSec <= 0 || best.positionSec <= t.durationSec + 2;
                if (fitsTrack && Math.abs(directOverall - best.overallPositionSec) <= 2) {
                  directOffsetMatches = true;
                }
                break;
              }
              offset += Math.max(0, t.durationSec);
            }
          }
          if (!directOffsetMatches) {
            const mapped = mapOverallToTracks(ordered, best.overallPositionSec);
            trackId = mapped.trackId;
            positionSec = mapped.positionSec;
          }
        }
      }

      const inserted = db
        .insert(progress)
        .values({
          userId: best.userId,
          bookId: book.id,
          trackId,
          positionSec,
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

        let trackId = row.trackIndex !== null ? (trackIdByIndex.get(row.trackIndex) ?? null) : null;
        let positionSec = row.positionSec;
        if (row.timeSec >= 0) {
          const ordered = getOrderedTracksWithDur();
          if (ordered.length > 0) {
            let directOffsetMatches = false;
            if (trackId !== null) {
              let offset = 0;
              for (const t of ordered) {
                if (t.id === trackId) {
                  const directOverall = offset + Math.max(0, row.positionSec);
                  const fitsTrack = t.durationSec <= 0 || row.positionSec <= t.durationSec + 2;
                  if (fitsTrack && Math.abs(directOverall - row.timeSec) <= 2) {
                    directOffsetMatches = true;
                  }
                  break;
                }
                offset += Math.max(0, t.durationSec);
              }
            }
            if (!directOffsetMatches) {
              const mapped = mapOverallToTracks(ordered, row.timeSec);
              trackId = mapped.trackId;
              positionSec = mapped.positionSec;
            }
          }
        }

        const inserted = db
          .insert(bookmarks)
          .values({
            id: randomUUID(),
            userId: row.userId,
            bookId: book.id,
            trackId,
            positionSec,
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

  // 4. Restore collection memberships (if the collection still exists)
  const colCondition = buildMatchCondition(archivedBookCollections, target);
  if (colCondition) {
    const candidates = db.select().from(archivedBookCollections).where(colCondition).all();
    const matchedByCollection = new Map<
      string,
      {
        best: typeof archivedBookCollections.$inferSelect;
        bestTier: number;
        allIds: string[];
      }
    >();

    for (const row of candidates) {
      const tier = getMatchTier(row, target);
      if (tier === null) continue;
      const existing = matchedByCollection.get(row.collectionId);
      if (!existing) {
        matchedByCollection.set(row.collectionId, { best: row, bestTier: tier, allIds: [row.id] });
      } else {
        existing.allIds.push(row.id);
        if (
          tier < existing.bestTier ||
          (tier === existing.bestTier && row.archivedAt > existing.best.archivedAt)
        ) {
          existing.best = row;
          existing.bestTier = tier;
        }
      }
    }

    if (matchedByCollection.size > 0) {
      const existingColIds = new Set(
        db
          .select({ id: collections.id })
          .from(collections)
          .where(inArray(collections.id, Array.from(matchedByCollection.keys())))
          .all()
          .map((c) => c.id)
      );
      const consumedColIds: string[] = [];
      for (const { best, allIds } of matchedByCollection.values()) {
        consumedColIds.push(...allIds);
        if (!existingColIds.has(best.collectionId)) continue;
        const inserted = db
          .insert(collectionBooks)
          .values({
            collectionId: best.collectionId,
            bookId: book.id,
            sortOrder: best.sortOrder,
            addedAt: best.addedAt,
          })
          .onConflictDoNothing()
          .returning({ collectionId: collectionBooks.collectionId })
          .get();
        if (inserted) {
          restoredCollections++;
        }
      }
      for (const chunk of chunkArray(consumedColIds, SQLITE_CHUNK_SIZE)) {
        db.delete(archivedBookCollections).where(inArray(archivedBookCollections.id, chunk)).run();
      }
    }
  }

  // 5. Restore Hardcover book mappings
  const hcCondition = buildMatchCondition(archivedUserHardcoverBooks, target);
  if (hcCondition) {
    const candidates = db.select().from(archivedUserHardcoverBooks).where(hcCondition).all();
    const matchedByUser = new Map<
      string,
      {
        best: typeof archivedUserHardcoverBooks.$inferSelect;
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

    const consumedHcIds: string[] = [];
    for (const { best, allIds } of matchedByUser.values()) {
      const inserted = db
        .insert(userHardcoverBooks)
        .values({
          id: randomUUID(),
          userId: best.userId,
          bookId: book.id,
          hardcoverBookId: best.hardcoverBookId,
          hardcoverEditionId: best.hardcoverEditionId,
          hardcoverSlug: best.hardcoverSlug,
          hardcoverTitle: best.hardcoverTitle,
          hardcoverUserBookId: best.hardcoverUserBookId,
          hardcoverReadId: best.hardcoverReadId,
          matchMethod: best.matchMethod,
          editionAudioSeconds: best.editionAudioSeconds,
          editionPages: best.editionPages,
          lastSyncedPositionSec: best.lastSyncedPositionSec,
          lastSyncedFinished: best.lastSyncedFinished,
          lastSyncedRating: best.lastSyncedRating,
          lastSyncedReview: best.lastSyncedReview,
          lastSyncedAt: best.lastSyncedAt,
          createdAt: best.createdAt,
          updatedAt: best.updatedAt,
        })
        .onConflictDoNothing()
        .returning({ userId: userHardcoverBooks.userId })
        .get();
      if (inserted) {
        restoredHardcoverBooks++;
      }
      consumedHcIds.push(...allIds);
    }

    for (const chunk of chunkArray(consumedHcIds, SQLITE_CHUNK_SIZE)) {
      db.delete(archivedUserHardcoverBooks)
        .where(inArray(archivedUserHardcoverBooks.id, chunk))
        .run();
    }
  }

  // Restore archived reading_progress when book_ebooks rows already exist.
  // (Scanners also invoke `restoreArchivedReadingProgressForBook` right after `syncScannedBookEbooks`.)
  restoreArchivedReadingProgressForBook(db, book);

  return {
    restoredProgress,
    restoredBookmarks,
    restoredRatings,
    restoredCollections,
    restoredHardcoverBooks,
  };
}

/**
 * Restores archived `reading_progress` entries onto a book's attached `book_ebooks` rows.
 * Must run AFTER `syncScannedBookEbooks` (or `saveBookEbookBytesAsync`) so target `ebook_id`
 * rows exist to satisfy the `reading_progress.ebook_id` foreign key.
 */
export function restoreArchivedReadingProgressForBook(
  db: AppDatabase,
  book: Pick<ArchiveBookIdentity, 'id' | 'asin' | 'isbn' | 'title' | 'author' | 'relativePath'>
): number {
  const attachedEbooks = db
    .select()
    .from(bookEbooks)
    .where(eq(bookEbooks.bookId, book.id))
    .orderBy(desc(bookEbooks.isPrimary), asc(bookEbooks.createdAt))
    .all();
  if (attachedEbooks.length === 0) return 0;

  const targetAsin = normalizeIdentifier(book.asin);
  const targetIsbn = normalizeIdentifier(book.isbn);
  const targetTitle = normalizeIdentityText(book.title) ?? book.relativePath.toLowerCase();
  const targetAuthor = normalizeIdentityText(book.author);
  const targetRelPathNorm = book.relativePath.toLowerCase();

  const ebookBySha = new Map<string, typeof bookEbooks.$inferSelect>();
  const ebookByFilenameLower = new Map<string, typeof bookEbooks.$inferSelect>();
  for (const eb of attachedEbooks) {
    if (eb.sha256 && !ebookBySha.has(eb.sha256)) ebookBySha.set(eb.sha256, eb);
    const fnameLower = eb.filename.toLowerCase();
    if (!ebookByFilenameLower.has(fnameLower)) ebookByFilenameLower.set(fnameLower, eb);
  }
  const primaryEbook = attachedEbooks.find((e) => e.isPrimary) ?? attachedEbooks[0]!;
  const bookEbookShas = Array.from(ebookBySha.keys());

  const rpConditions: SQL[] = [eq(archivedReadingProgress.relativePathNorm, targetRelPathNorm)];
  if (bookEbookShas.length > 0) {
    rpConditions.push(inArray(archivedReadingProgress.ebookSha256, bookEbookShas));
  }
  if (targetAsin) rpConditions.push(eq(archivedReadingProgress.asin, targetAsin));
  if (targetIsbn) rpConditions.push(eq(archivedReadingProgress.isbn, targetIsbn));
  rpConditions.push(
    targetAuthor !== null
      ? and(
          eq(archivedReadingProgress.titleNorm, targetTitle),
          eq(archivedReadingProgress.authorNorm, targetAuthor)
        )!
      : and(
          eq(archivedReadingProgress.titleNorm, targetTitle),
          isNull(archivedReadingProgress.authorNorm)
        )!
  );

  const rpCandidates = db
    .select()
    .from(archivedReadingProgress)
    .where(or(...rpConditions))
    .all();
  if (rpCandidates.length === 0) return 0;

  const getMatchInfo = (
    row: typeof archivedReadingProgress.$inferSelect
  ): { ebook: typeof bookEbooks.$inferSelect; tier: number } | null => {
    const bookIdentityTier = (() => {
      if (targetAsin && row.asin && targetAsin === row.asin) return 2;
      if (targetIsbn && row.isbn && targetIsbn === row.isbn) return 3;
      if (row.relativePathNorm === targetRelPathNorm) return 4;
      if (row.titleNorm === targetTitle && row.authorNorm === targetAuthor) return 5;
      return null;
    })();

    if (row.ebookSha256) {
      const shaMatch = ebookBySha.get(row.ebookSha256);
      if (shaMatch) {
        return { ebook: shaMatch, tier: bookIdentityTier !== null ? 0 : 1 };
      }
    }
    if (bookIdentityTier === null) return null;

    if (row.ebookFilename) {
      const nameMatch = ebookByFilenameLower.get(row.ebookFilename.toLowerCase());
      if (nameMatch) return { ebook: nameMatch, tier: bookIdentityTier };
      // Different filename and non-matching sha256 -> keep archived for when that specific ebook arrives
      return null;
    }
    // If archived row specifies a sha256 that doesn't match any current ebook AND the book has
    // multiple ebooks, wait for a matching ebook rather than overwriting an unrelated format.
    if (row.ebookSha256 && attachedEbooks.length > 1) {
      return null;
    }
    return { ebook: primaryEbook, tier: bookIdentityTier + 10 };
  };

  const bestByUserEbook = new Map<
    string,
    {
      ebook: typeof bookEbooks.$inferSelect;
      best: typeof archivedReadingProgress.$inferSelect;
      bestTier: number;
      allIds: string[];
    }
  >();

  for (const row of rpCandidates) {
    const match = getMatchInfo(row);
    if (!match) continue;
    const key = `${row.userId}:${match.ebook.id}`;
    const existing = bestByUserEbook.get(key);
    if (!existing) {
      bestByUserEbook.set(key, {
        ebook: match.ebook,
        best: row,
        bestTier: match.tier,
        allIds: [row.id],
      });
    } else {
      existing.allIds.push(row.id);
      if (
        match.tier < existing.bestTier ||
        (match.tier === existing.bestTier && row.serverUpdatedAt > existing.best.serverUpdatedAt)
      ) {
        existing.best = row;
        existing.bestTier = match.tier;
      }
    }
  }

  let restored = 0;
  const consumedIds: string[] = [];
  for (const { ebook, best, allIds } of bestByUserEbook.values()) {
    const inserted = db
      .insert(readingProgress)
      .values({
        userId: best.userId,
        bookId: book.id,
        ebookId: ebook.id,
        cfi: best.cfi,
        fraction: best.fraction,
        chapterIndex: best.chapterIndex,
        chapterTitle: best.chapterTitle,
        chapterFraction: best.chapterFraction,
        ebookSha256: best.ebookSha256 ?? ebook.sha256,
        clientUpdatedAt: best.clientUpdatedAt,
        serverUpdatedAt: best.serverUpdatedAt,
      })
      .onConflictDoNothing()
      .returning({ ebookId: readingProgress.ebookId })
      .get();
    if (inserted) restored++;
    consumedIds.push(...allIds);
  }

  for (const chunk of chunkArray(consumedIds, SQLITE_CHUNK_SIZE)) {
    db.delete(archivedReadingProgress).where(inArray(archivedReadingProgress.id, chunk)).run();
  }
  return restored;
}

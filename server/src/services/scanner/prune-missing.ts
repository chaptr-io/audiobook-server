import type { Database } from 'bun:sqlite';
import { rmSync } from 'node:fs';
import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import type { AppConfig } from '../../config';
import type { AppDatabase } from '../../db';
import { books, tracks } from '../../db/schema';
import { invalidateCoverThumbnail } from '../../lib/cover-thumbs';
import { removeManagedEbookDir } from '../../lib/ebook-files';
import { resolveCoverPath } from '../../lib/path-safety';
import { chunkArray, queryInChunks } from '../../lib/sql-chunks';
import { getNonPrimaryVersionIds } from '../book-versions';
import { archiveBooksUserData } from '../progress-archive';
import { cleanupOrphanedEntities } from '../relations';

export interface PruneContext {
  config: AppConfig;
  db: AppDatabase;
  sqlite: Database;
}

export function pruneMissingEntries(
  ctx: PruneContext,
  libraryId?: string
): { booksPruned: number; tracksPruned: number } {
  const missingBooks = ctx.db
    .select()
    .from(books)
    .where(
      libraryId
        ? and(eq(books.libraryId, libraryId), isNotNull(books.missingAt), isNull(books.trashedAt))
        : and(isNotNull(books.missingAt), isNull(books.trashedAt))
    )
    .all();

  const nonTrashedBookIds = ctx.db
    .select({ id: books.id })
    .from(books)
    .where(
      libraryId
        ? and(eq(books.libraryId, libraryId), isNull(books.trashedAt))
        : isNull(books.trashedAt)
    )
    .all()
    .map((b) => b.id);

  const missingTracks = queryInChunks(nonTrashedBookIds, (chunk) =>
    ctx.db
      .select()
      .from(tracks)
      .where(and(inArray(tracks.bookId, chunk), isNotNull(tracks.missingAt)))
      .all()
  );

  const missingBookIds = missingBooks.map((b) => b.id);
  const missingTrackIds = missingTracks.map((t) => t.id);

  const tx = ctx.sqlite.transaction(() => {
    // Archive user progress/bookmarks BEFORE deleting missing tracks so ON DELETE SET NULL
    // does not wipe trackId/trackIndex before archiveBooksUserData snapshots them.
    if (missingBookIds.length > 0) {
      archiveBooksUserData(ctx.db, missingBookIds);
      for (const chunk of chunkArray(missingBookIds)) {
        ctx.db.delete(books).where(inArray(books.id, chunk)).run();
      }
    }
    if (missingTrackIds.length > 0) {
      for (const chunk of chunkArray(missingTrackIds)) {
        ctx.db.delete(tracks).where(inArray(tracks.id, chunk)).run();
      }
    }
    cleanupOrphanedEntities(ctx.db);
  });
  tx();

  // Clean up cached cover files for pruned books
  for (const b of missingBooks) {
    const coverAbs = resolveCoverPath(ctx.config.coversDir, b.coverPath);
    if (coverAbs) {
      try {
        rmSync(coverAbs, { force: true });
      } catch {
        // ignore cleanup failure
      }
    }
    invalidateCoverThumbnail(ctx.config.coversDir, b.id);
    removeManagedEbookDir(ctx.config, b.id);
  }

  // Recompute duration only for active books that actually had missing tracks pruned
  const missingBookIdSet = new Set(missingBookIds);
  const affectedBookIds = Array.from(
    new Set(missingTracks.map((t) => t.bookId).filter((bookId) => !missingBookIdSet.has(bookId)))
  );

  if (affectedBookIds.length > 0) {
    const affectedBooks = queryInChunks(affectedBookIds, (chunk) =>
      ctx.db
        .select({ id: books.id, durationSec: books.durationSec })
        .from(books)
        .where(and(inArray(books.id, chunk), isNull(books.missingAt)))
        .all()
    );

    if (affectedBooks.length > 0) {
      const nowIso = new Date().toISOString();
      const updateDurationsTx = ctx.sqlite.transaction(() => {
        for (const b of affectedBooks) {
          const nonPrimaryVersionIds = getNonPrimaryVersionIds(ctx.db, b.id);
          const activeTracks = ctx.db
            .select({ durationSec: tracks.durationSec, versionId: tracks.versionId })
            .from(tracks)
            .where(and(eq(tracks.bookId, b.id), isNull(tracks.missingAt)))
            .all()
            .filter((t) => !t.versionId || !nonPrimaryVersionIds.has(t.versionId));
          const total = activeTracks.reduce((sum, t) => sum + t.durationSec, 0);
          if (Math.abs(total - b.durationSec) > 0.01) {
            ctx.db
              .update(books)
              .set({ durationSec: total, updatedAt: nowIso })
              .where(eq(books.id, b.id))
              .run();
          }
        }
      });
      updateDurationsTx();
    }
  }

  return {
    booksPruned: missingBooks.length,
    tracksPruned: missingTracks.length,
  };
}

export function pruneMissingSingleBook(
  ctx: PruneContext,
  bookId: string
): { booksPruned: number; tracksPruned: number } | null {
  const book = ctx.db
    .select()
    .from(books)
    .where(and(eq(books.id, bookId), isNotNull(books.missingAt), isNull(books.trashedAt)))
    .get();

  if (!book) {
    return null;
  }

  const bookTracks = ctx.db
    .select({ id: tracks.id })
    .from(tracks)
    .where(eq(tracks.bookId, bookId))
    .all();

  const tx = ctx.sqlite.transaction(() => {
    archiveBooksUserData(ctx.db, [bookId]);
    ctx.db.delete(books).where(eq(books.id, bookId)).run();
    cleanupOrphanedEntities(ctx.db);
  });
  tx();

  const bookCoverAbs = resolveCoverPath(ctx.config.coversDir, book.coverPath);
  if (bookCoverAbs) {
    try {
      rmSync(bookCoverAbs, { force: true });
    } catch {
      // ignore cleanup failure
    }
  }
  invalidateCoverThumbnail(ctx.config.coversDir, book.id);
  removeManagedEbookDir(ctx.config, book.id);

  return {
    booksPruned: 1,
    tracksPruned: bookTracks.length,
  };
}

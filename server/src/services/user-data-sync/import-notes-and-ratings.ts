import { eq } from 'drizzle-orm';
import { readingProgress, userBookRatings, userNotes } from '../../db/schema';
import { parseIsoMs } from './book-matching';
import { type ImportCoreContext } from './import-core-context';

export function importPersonalNotesCategory(ctx: ImportCoreContext): void {
  const { deps, userId, mode, dryRun, categorySet, snapshot, stats, pushChange } = ctx;

  // 7. Personal Notes
  if (categorySet.has('notes') && snapshot.notes) {
    const existingNote = deps.db.select().from(userNotes).where(eq(userNotes.userId, userId)).get();
    const srcMs = parseIsoMs(snapshot.notes.updatedAt);
    const dstMs = parseIsoMs(existingNote?.updatedAt);
    if (existingNote && mode === 'merge' && existingNote.content === snapshot.notes.content) {
      stats.notes.skipped++;
    } else {
      const shouldApply = !existingNote || mode === 'overwrite' || (srcMs > 0 && srcMs > dstMs);

      if (shouldApply) {
        if (existingNote) {
          stats.notes.updated++;
          pushChange({
            category: 'notes',
            action: 'updated',
            label: 'Personal Notes',
            detail: `${snapshot.notes.content.length} chars`,
          });
          if (!dryRun) {
            deps.db
              .update(userNotes)
              .set({
                content: snapshot.notes.content,
                updatedAt: snapshot.notes.updatedAt,
              })
              .where(eq(userNotes.userId, userId))
              .run();
          }
        } else {
          stats.notes.created++;
          pushChange({
            category: 'notes',
            action: 'created',
            label: 'Personal Notes',
            detail: `${snapshot.notes.content.length} chars`,
          });
          if (!dryRun) {
            deps.db
              .insert(userNotes)
              .values({
                userId,
                content: snapshot.notes.content,
                updatedAt: snapshot.notes.updatedAt,
              })
              .run();
          }
        }
      } else {
        stats.notes.skipped++;
      }
    }
  }
}

export function importReadingProgressAndRatingsCategories(ctx: ImportCoreContext): void {
  const { deps, userId, mode, dryRun, categorySet, snapshot, bookMap, stats, pushChange } = ctx;

  // 8. Personal Book Ratings & Reviews
  if (categorySet.has('readingProgress') && snapshot.readingProgress) {
    const existingRows = deps.db
      .select()
      .from(readingProgress)
      .where(eq(readingProgress.userId, userId))
      .all();
    const existingByBookId = new Map(existingRows.map((r) => [r.bookId, r]));

    for (const entry of snapshot.readingProgress) {
      const matched = bookMap.get(entry.bookKey);
      if (!matched) {
        stats.readingProgress.unmatched++;
        continue;
      }
      const localBookId = matched.bookId;
      const bookLabel = snapshot.books[entry.bookKey]?.title ?? localBookId;
      const existing = existingByBookId.get(localBookId);
      const srcMs = Math.max(parseIsoMs(entry.clientUpdatedAt), parseIsoMs(entry.serverUpdatedAt));
      const dstMs = Math.max(
        parseIsoMs(existing?.clientUpdatedAt),
        parseIsoMs(existing?.serverUpdatedAt)
      );

      if (
        existing &&
        mode === 'merge' &&
        existing.cfi === entry.cfi &&
        Math.abs(existing.fraction - entry.fraction) < 0.0001
      ) {
        stats.readingProgress.skipped++;
        continue;
      }

      const shouldApply = !existing || mode === 'overwrite' || (srcMs > 0 && srcMs > dstMs);
      if (!shouldApply) {
        stats.readingProgress.skipped++;
        continue;
      }

      const pctLabel = `${Math.round(entry.fraction * 100)}%`;
      if (existing) {
        stats.readingProgress.updated++;
        pushChange({
          category: 'readingProgress',
          action: 'updated',
          label: bookLabel,
          detail: entry.chapterTitle ? `${entry.chapterTitle} (${pctLabel})` : pctLabel,
          bookId: localBookId,
        });
      } else {
        stats.readingProgress.created++;
        pushChange({
          category: 'readingProgress',
          action: 'created',
          label: bookLabel,
          detail: entry.chapterTitle ? `${entry.chapterTitle} (${pctLabel})` : pctLabel,
          bookId: localBookId,
        });
      }

      if (!dryRun) {
        deps.db
          .insert(readingProgress)
          .values({
            userId,
            bookId: localBookId,
            cfi: entry.cfi ?? null,
            fraction: entry.fraction,
            chapterIndex: entry.chapterIndex ?? null,
            chapterTitle: entry.chapterTitle ?? null,
            chapterFraction: entry.chapterFraction ?? null,
            ebookSha256: entry.ebookSha256 ?? null,
            clientUpdatedAt: entry.clientUpdatedAt,
            serverUpdatedAt: entry.serverUpdatedAt,
          })
          .onConflictDoUpdate({
            target: [readingProgress.userId, readingProgress.bookId],
            set: {
              cfi: entry.cfi ?? null,
              fraction: entry.fraction,
              chapterIndex: entry.chapterIndex ?? null,
              chapterTitle: entry.chapterTitle ?? null,
              chapterFraction: entry.chapterFraction ?? null,
              ebookSha256: entry.ebookSha256 ?? null,
              clientUpdatedAt: entry.clientUpdatedAt,
              serverUpdatedAt: entry.serverUpdatedAt,
            },
          })
          .run();
      }
    }
  }

  if (categorySet.has('userRatings') && snapshot.userRatings) {
    const existingRows = deps.db
      .select()
      .from(userBookRatings)
      .where(eq(userBookRatings.userId, userId))
      .all();
    const existingByBookId = new Map(existingRows.map((r) => [r.bookId, r]));

    for (const entry of snapshot.userRatings) {
      const matched = bookMap.get(entry.bookKey);
      if (!matched) {
        stats.userRatings.unmatched++;
        continue;
      }
      const localBookId = matched.bookId;
      const bookLabel = snapshot.books[entry.bookKey]?.title ?? localBookId;
      const existing = existingByBookId.get(localBookId);
      const srcMs = parseIsoMs(entry.updatedAt);
      const dstMs = parseIsoMs(existing?.updatedAt);

      if (
        existing &&
        mode === 'merge' &&
        existing.rating === entry.rating &&
        existing.review === entry.review
      ) {
        stats.userRatings.skipped++;
        continue;
      }

      const shouldApply = !existing || mode === 'overwrite' || (srcMs > 0 && srcMs > dstMs);
      if (!shouldApply) {
        stats.userRatings.skipped++;
        continue;
      }

      if (existing) {
        stats.userRatings.updated++;
        pushChange({
          category: 'userRatings',
          action: 'updated',
          label: bookLabel,
          detail: entry.rating != null ? `${entry.rating}★` : 'Review',
          bookId: localBookId,
        });
      } else {
        stats.userRatings.created++;
        pushChange({
          category: 'userRatings',
          action: 'created',
          label: bookLabel,
          detail: entry.rating != null ? `${entry.rating}★` : 'Review',
          bookId: localBookId,
        });
      }

      if (!dryRun) {
        deps.db
          .insert(userBookRatings)
          .values({
            userId,
            bookId: localBookId,
            rating: entry.rating,
            review: entry.review,
            createdAt: entry.createdAt,
            updatedAt: entry.updatedAt,
          })
          .onConflictDoUpdate({
            target: [userBookRatings.userId, userBookRatings.bookId],
            set: {
              rating: entry.rating,
              review: entry.review,
              updatedAt: entry.updatedAt,
            },
          })
          .run();
      }
    }
  }
}

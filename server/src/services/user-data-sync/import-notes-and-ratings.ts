import { randomUUID } from 'node:crypto';
import { asc, desc, eq } from 'drizzle-orm';
import {
  archivedReadingProgress,
  bookEbooks,
  books,
  readingProgress,
  userBookRatings,
  userNotes,
} from '../../db/schema';
import { normalizeIdentityText } from '../progress-archive';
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
    const existingByEbookId = new Map(existingRows.map((r) => [r.ebookId, r]));

    const allLocalEbooks = deps.db
      .select()
      .from(bookEbooks)
      .orderBy(desc(bookEbooks.isPrimary), asc(bookEbooks.createdAt))
      .all();
    const localEbooksByBookId = new Map<string, typeof allLocalEbooks>();
    for (const eb of allLocalEbooks) {
      const list = localEbooksByBookId.get(eb.bookId);
      if (list) list.push(eb);
      else localEbooksByBookId.set(eb.bookId, [eb]);
    }

    const localBooksById = new Map(
      deps.db
        .select({
          id: books.id,
          asin: books.asin,
          isbn: books.isbn,
          title: books.title,
          author: books.author,
          relativePath: books.relativePath,
        })
        .from(books)
        .all()
        .map((b) => [b.id, b])
    );

    for (const entry of snapshot.readingProgress) {
      const matched = bookMap.get(entry.bookKey);
      if (!matched) {
        stats.readingProgress.unmatched++;
        continue;
      }
      const localBookId = matched.bookId;
      const bookLabel = snapshot.books[entry.bookKey]?.title ?? localBookId;
      const bookEbooksList = localEbooksByBookId.get(localBookId) ?? [];

      const targetEbook =
        (entry.ebookSha256
          ? bookEbooksList.find((eb) => eb.sha256 === entry.ebookSha256)
          : undefined) ??
        (entry.ebookFilename
          ? bookEbooksList.find(
              (eb) => eb.filename.toLowerCase() === entry.ebookFilename!.toLowerCase()
            )
          : undefined) ??
        (bookEbooksList.length === 1 || !entry.ebookSha256 ? bookEbooksList[0] : undefined) ??
        null;

      // If the matching ebook has not arrived yet (e.g., managed ebook pending Phase 2 transfer),
      // stage into archived_reading_progress so `writeSyncBookEbookBytes` restores it automatically.
      if (!targetEbook) {
        const localBook = localBooksById.get(localBookId);
        if (!localBook) {
          stats.readingProgress.unmatched++;
          continue;
        }
        const pctLabel = `${Math.round(entry.fraction * 100)}%`;
        stats.readingProgress.created++;
        pushChange({
          category: 'readingProgress',
          action: 'created',
          label: bookLabel,
          detail: entry.chapterTitle ? `${entry.chapterTitle} (${pctLabel})` : pctLabel,
          bookId: localBookId,
        });
        if (!dryRun) {
          deps.db
            .insert(archivedReadingProgress)
            .values({
              id: randomUUID(),
              userId,
              asin: localBook.asin?.trim().toUpperCase() || null,
              isbn: localBook.isbn?.trim().toUpperCase() || null,
              ebookSha256: entry.ebookSha256 ?? null,
              ebookFilename: entry.ebookFilename ?? null,
              titleNorm:
                normalizeIdentityText(localBook.title) ?? localBook.relativePath.toLowerCase(),
              authorNorm: normalizeIdentityText(localBook.author),
              relativePathNorm: localBook.relativePath.toLowerCase(),
              cfi: entry.cfi ?? null,
              fraction: entry.fraction,
              chapterIndex: entry.chapterIndex ?? null,
              chapterTitle: entry.chapterTitle ?? null,
              chapterFraction: entry.chapterFraction ?? null,
              clientUpdatedAt: entry.clientUpdatedAt,
              serverUpdatedAt: entry.serverUpdatedAt,
              archivedAt: new Date().toISOString(),
            })
            .run();
        }
        continue;
      }

      const existing = existingByEbookId.get(targetEbook.id);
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
        const nextRow = {
          userId,
          bookId: localBookId,
          ebookId: targetEbook.id,
          cfi: entry.cfi ?? null,
          fraction: entry.fraction,
          chapterIndex: entry.chapterIndex ?? null,
          chapterTitle: entry.chapterTitle ?? null,
          chapterFraction: entry.chapterFraction ?? null,
          ebookSha256: entry.ebookSha256 ?? targetEbook.sha256,
          clientUpdatedAt: entry.clientUpdatedAt,
          serverUpdatedAt: entry.serverUpdatedAt,
        };
        deps.db
          .insert(readingProgress)
          .values(nextRow)
          .onConflictDoUpdate({
            target: [readingProgress.userId, readingProgress.ebookId],
            set: {
              bookId: localBookId,
              cfi: nextRow.cfi,
              fraction: nextRow.fraction,
              chapterIndex: nextRow.chapterIndex,
              chapterTitle: nextRow.chapterTitle,
              chapterFraction: nextRow.chapterFraction,
              ebookSha256: nextRow.ebookSha256,
              clientUpdatedAt: nextRow.clientUpdatedAt,
              serverUpdatedAt: nextRow.serverUpdatedAt,
            },
          })
          .run();
        existingByEbookId.set(targetEbook.id, nextRow);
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

import type { Database } from 'bun:sqlite';
import { and, eq, inArray } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import {
  authors,
  bookAuthors,
  bookNarrators,
  bookSeries,
  books,
  narrators,
  series,
  unmonitoredMissingBooks,
} from '../../db/schema';
import {
  detectDramatizedMetadata,
  hasDramatizedSeriesSuffix,
  stripDramatizedFromTitle,
  stripDramatizedSeriesSuffix,
} from '../../lib/dramatized';
import { queryInChunks } from '../../lib/sql-chunks';
import { type BookHistoryActor, recordBookDiff } from '../book-history';
import { loadBookRelationsMap } from './loaders';
import { normalizeEntityTypography } from './normalize';
import { reconcileAuthorAudibleMissing } from './reconcile-missing';

interface RefreshBookSummariesHistoryOptions {
  actor?: BookHistoryActor | null;
  summary?: string;
}

/**
 * Refreshes denormalized books.author/narrator/series columns after a global entity rename,
 * merge, or delete, and records `relation_rename` book history entries for changed books.
 */
export function refreshBookSummaries(
  db: AppDatabase,
  affectedBookIds: string[],
  nowIso = new Date().toISOString(),
  history: RefreshBookSummariesHistoryOptions | false = {}
): void {
  if (affectedBookIds.length === 0) return;
  const relMap = loadBookRelationsMap(db, affectedBookIds, { includeMediaStats: false });
  const existingBooks =
    history !== false
      ? new Map(
          queryInChunks(affectedBookIds, (chunk) =>
            db.select().from(books).where(inArray(books.id, chunk)).all()
          ).map((b) => [b.id, b])
        )
      : null;

  for (const bookId of affectedBookIds) {
    const rel = relMap.get(bookId) ?? { authors: [], narrators: [], seriesList: [] };
    const nextAuthor = rel.authors.length > 0 ? rel.authors.map((a) => a.name).join(', ') : null;
    const nextNarrator =
      rel.narrators.length > 0 ? rel.narrators.map((n) => n.name).join(', ') : null;
    const nextSeries = rel.seriesList[0]?.name ?? null;
    const nextSeriesIndex = rel.seriesList[0]?.sequence ?? null;
    const nextAllSeriesText =
      rel.seriesList.length > 0 ? rel.seriesList.map((s) => s.name).join(' | ') : null;

    db.update(books)
      .set({
        author: nextAuthor,
        narrator: nextNarrator,
        series: nextSeries,
        seriesIndex: nextSeriesIndex,
        allSeriesText: nextAllSeriesText,
        metadataUpdatedAt: nowIso,
        updatedAt: nowIso,
      })
      .where(eq(books.id, bookId))
      .run();

    if (history !== false && existingBooks) {
      const before = existingBooks.get(bookId);
      if (before) {
        recordBookDiff(db, {
          before,
          after: {
            ...before,
            author: nextAuthor,
            narrator: nextNarrator,
            series: nextSeries,
            seriesIndex: nextSeriesIndex,
            updatedAt: nowIso,
          },
          action: 'relation_rename',
          source: 'relation',
          summary: history.summary,
          actor: history.actor,
        });
      }
    }
  }
}

const TYPOGRAPHIC_PUNCT_RE = /[\u2018\u2019\u02BC\u2032`\u201C\u201D]/;

/**
 * Idempotent startup deduplication: normalizes typographic apostrophes/quotes
 * on existing series, authors, and narrators, and merges any duplicates whose
 * normalized `name_lower` values collide.
 */
export function dedupeTypographicEntities(
  db: AppDatabase,
  sqlite: Database
): {
  mergedSeries: number;
  mergedAuthors: number;
  mergedNarrators: number;
  affectedBookIds: string[];
} {
  const allSeries = db.select().from(series).all();
  const allAuthors = db.select().from(authors).all();
  const allNarrators = db.select().from(narrators).all();

  const hasTypographicSeries = allSeries.some((s) => TYPOGRAPHIC_PUNCT_RE.test(s.name));
  const hasTypographicAuthors = allAuthors.some((a) => TYPOGRAPHIC_PUNCT_RE.test(a.name));
  const hasTypographicNarrators = allNarrators.some((n) => TYPOGRAPHIC_PUNCT_RE.test(n.name));

  if (!hasTypographicSeries && !hasTypographicAuthors && !hasTypographicNarrators) {
    return { mergedSeries: 0, mergedAuthors: 0, mergedNarrators: 0, affectedBookIds: [] };
  }

  const nowIso = new Date().toISOString();
  const affectedBookIds = new Set<string>();
  let mergedSeries = 0;
  let mergedAuthors = 0;
  let mergedNarrators = 0;

  const tx = sqlite.transaction(() => {
    // 1. Series
    if (hasTypographicSeries) {
      const seriesGroups = new Map<string, typeof allSeries>();
      for (const s of allSeries) {
        const key = normalizeEntityTypography(s.name).toLowerCase();
        const list = seriesGroups.get(key);
        if (list) list.push(s);
        else seriesGroups.set(key, [s]);
      }

      const allBookSeries = db.select().from(bookSeries).all();
      const bookCountBySeries = new Map<string, number>();
      for (const bs of allBookSeries) {
        bookCountBySeries.set(bs.seriesId, (bookCountBySeries.get(bs.seriesId) ?? 0) + 1);
      }

      for (const [normLower, group] of seriesGroups) {
        const needsWork =
          group.length > 1 || group.some((s) => normalizeEntityTypography(s.name) !== s.name);
        if (!needsWork) continue;

        group.sort((a, b) => {
          const countDiff = (bookCountBySeries.get(b.id) ?? 0) - (bookCountBySeries.get(a.id) ?? 0);
          if (countDiff !== 0) return countDiff;
          const aClean = normalizeEntityTypography(a.name) === a.name ? 0 : 1;
          const bClean = normalizeEntityTypography(b.name) === b.name ? 0 : 1;
          if (aClean !== bClean) return aClean - bClean;
          return a.createdAt.localeCompare(b.createdAt);
        });

        const winner = group[0]!;
        const winnerName = normalizeEntityTypography(winner.name);
        const winnerLinks = db
          .select({ bookId: bookSeries.bookId })
          .from(bookSeries)
          .where(eq(bookSeries.seriesId, winner.id))
          .all();
        const winnerBookIds = new Set(winnerLinks.map((r) => r.bookId));
        for (const bid of winnerBookIds) affectedBookIds.add(bid);

        let description = winner.description;
        let audibleMissingCount = winner.audibleMissingCount;
        let audibleMissingJson = winner.audibleMissingJson;
        let audibleCheckedAt = winner.audibleCheckedAt;
        let audibleCheckedRegion = winner.audibleCheckedRegion;

        for (const loser of group.slice(1)) {
          mergedSeries++;
          if (!description && loser.description) description = loser.description;
          if (!audibleMissingJson && loser.audibleMissingJson) {
            audibleMissingCount = loser.audibleMissingCount;
            audibleMissingJson = loser.audibleMissingJson;
            audibleCheckedAt = loser.audibleCheckedAt;
            audibleCheckedRegion = loser.audibleCheckedRegion;
          }

          const loserLinks = db
            .select()
            .from(bookSeries)
            .where(eq(bookSeries.seriesId, loser.id))
            .all();
          for (const link of loserLinks) {
            affectedBookIds.add(link.bookId);
            if (winnerBookIds.has(link.bookId)) {
              db.delete(bookSeries)
                .where(and(eq(bookSeries.bookId, link.bookId), eq(bookSeries.seriesId, loser.id)))
                .run();
            } else {
              db.update(bookSeries)
                .set({ seriesId: winner.id })
                .where(and(eq(bookSeries.bookId, link.bookId), eq(bookSeries.seriesId, loser.id)))
                .run();
              winnerBookIds.add(link.bookId);
            }
          }

          // Reassign unmonitored missing books pointing to the duplicate series
          db.update(unmonitoredMissingBooks)
            .set({ seriesId: winner.id })
            .where(eq(unmonitoredMissingBooks.seriesId, loser.id))
            .run();

          db.delete(series).where(eq(series.id, loser.id)).run();
        }

        db.update(series)
          .set({
            name: winnerName,
            nameLower: normLower,
            description,
            audibleMissingCount,
            audibleMissingJson,
            audibleCheckedAt,
            audibleCheckedRegion,
            updatedAt: nowIso,
          })
          .where(eq(series.id, winner.id))
          .run();
      }
    }

    // 2. Authors
    if (hasTypographicAuthors) {
      const authorGroups = new Map<string, typeof allAuthors>();
      for (const a of allAuthors) {
        const key = normalizeEntityTypography(a.name).toLowerCase();
        const list = authorGroups.get(key);
        if (list) list.push(a);
        else authorGroups.set(key, [a]);
      }

      const allBookAuthors = db.select().from(bookAuthors).all();
      const bookCountByAuthor = new Map<string, number>();
      for (const ba of allBookAuthors) {
        bookCountByAuthor.set(ba.authorId, (bookCountByAuthor.get(ba.authorId) ?? 0) + 1);
      }

      const mergedAuthorWinnerIds: string[] = [];
      for (const [normLower, group] of authorGroups) {
        const needsWork =
          group.length > 1 || group.some((a) => normalizeEntityTypography(a.name) !== a.name);
        if (!needsWork) continue;

        group.sort((a, b) => {
          const countDiff = (bookCountByAuthor.get(b.id) ?? 0) - (bookCountByAuthor.get(a.id) ?? 0);
          if (countDiff !== 0) return countDiff;
          const aClean = normalizeEntityTypography(a.name) === a.name ? 0 : 1;
          const bClean = normalizeEntityTypography(b.name) === b.name ? 0 : 1;
          if (aClean !== bClean) return aClean - bClean;
          return a.createdAt.localeCompare(b.createdAt);
        });

        const winner = group[0]!;
        const winnerName = normalizeEntityTypography(winner.name);
        const winnerLinks = db
          .select({ bookId: bookAuthors.bookId })
          .from(bookAuthors)
          .where(eq(bookAuthors.authorId, winner.id))
          .all();
        const winnerBookIds = new Set(winnerLinks.map((r) => r.bookId));
        for (const bid of winnerBookIds) affectedBookIds.add(bid);

        let bio = winner.bio;
        let imagePath = winner.imagePath;
        let imageHash = winner.imageHash;

        for (const loser of group.slice(1)) {
          mergedAuthors++;
          if (!bio && loser.bio) bio = loser.bio;
          if (!imagePath && loser.imagePath) {
            imagePath = loser.imagePath;
            imageHash = loser.imageHash;
          }

          const loserLinks = db
            .select()
            .from(bookAuthors)
            .where(eq(bookAuthors.authorId, loser.id))
            .all();
          for (const link of loserLinks) {
            affectedBookIds.add(link.bookId);
            if (winnerBookIds.has(link.bookId)) {
              db.delete(bookAuthors)
                .where(and(eq(bookAuthors.bookId, link.bookId), eq(bookAuthors.authorId, loser.id)))
                .run();
            } else {
              db.update(bookAuthors)
                .set({ authorId: winner.id })
                .where(and(eq(bookAuthors.bookId, link.bookId), eq(bookAuthors.authorId, loser.id)))
                .run();
              winnerBookIds.add(link.bookId);
            }
          }

          db.delete(authors).where(eq(authors.id, loser.id)).run();
        }

        db.update(authors)
          .set({
            name: winnerName,
            nameLower: normLower,
            bio,
            imagePath,
            imageHash,
            updatedAt: nowIso,
          })
          .where(eq(authors.id, winner.id))
          .run();
        if (group.length > 1) {
          mergedAuthorWinnerIds.push(winner.id);
        }
      }
      if (mergedAuthorWinnerIds.length > 0) {
        reconcileAuthorAudibleMissing(db, mergedAuthorWinnerIds);
      }
    }

    // 3. Narrators
    if (hasTypographicNarrators) {
      const narratorGroups = new Map<string, typeof allNarrators>();
      for (const n of allNarrators) {
        const key = normalizeEntityTypography(n.name).toLowerCase();
        const list = narratorGroups.get(key);
        if (list) list.push(n);
        else narratorGroups.set(key, [n]);
      }

      const allBookNarrators = db.select().from(bookNarrators).all();
      const bookCountByNarrator = new Map<string, number>();
      for (const bn of allBookNarrators) {
        bookCountByNarrator.set(bn.narratorId, (bookCountByNarrator.get(bn.narratorId) ?? 0) + 1);
      }

      for (const [normLower, group] of narratorGroups) {
        const needsWork =
          group.length > 1 || group.some((n) => normalizeEntityTypography(n.name) !== n.name);
        if (!needsWork) continue;

        group.sort((a, b) => {
          const countDiff =
            (bookCountByNarrator.get(b.id) ?? 0) - (bookCountByNarrator.get(a.id) ?? 0);
          if (countDiff !== 0) return countDiff;
          const aClean = normalizeEntityTypography(a.name) === a.name ? 0 : 1;
          const bClean = normalizeEntityTypography(b.name) === b.name ? 0 : 1;
          if (aClean !== bClean) return aClean - bClean;
          return a.createdAt.localeCompare(b.createdAt);
        });

        const winner = group[0]!;
        const winnerName = normalizeEntityTypography(winner.name);
        const winnerLinks = db
          .select({ bookId: bookNarrators.bookId })
          .from(bookNarrators)
          .where(eq(bookNarrators.narratorId, winner.id))
          .all();
        const winnerBookIds = new Set(winnerLinks.map((r) => r.bookId));
        for (const bid of winnerBookIds) affectedBookIds.add(bid);

        for (const loser of group.slice(1)) {
          mergedNarrators++;
          const loserLinks = db
            .select()
            .from(bookNarrators)
            .where(eq(bookNarrators.narratorId, loser.id))
            .all();
          for (const link of loserLinks) {
            affectedBookIds.add(link.bookId);
            if (winnerBookIds.has(link.bookId)) {
              db.delete(bookNarrators)
                .where(
                  and(eq(bookNarrators.bookId, link.bookId), eq(bookNarrators.narratorId, loser.id))
                )
                .run();
            } else {
              db.update(bookNarrators)
                .set({ narratorId: winner.id })
                .where(
                  and(eq(bookNarrators.bookId, link.bookId), eq(bookNarrators.narratorId, loser.id))
                )
                .run();
              winnerBookIds.add(link.bookId);
            }
          }

          db.delete(narrators).where(eq(narrators.id, loser.id)).run();
        }

        db.update(narrators)
          .set({
            name: winnerName,
            nameLower: normLower,
            updatedAt: nowIso,
          })
          .where(eq(narrators.id, winner.id))
          .run();
      }
    }

    if (affectedBookIds.size > 0) {
      refreshBookSummaries(db, Array.from(affectedBookIds), nowIso);
    }
  });

  tx();
  return {
    mergedSeries,
    mergedAuthors,
    mergedNarrators,
    affectedBookIds: Array.from(affectedBookIds),
  };
}

/**
 * Idempotent startup migration that replaces legacy `(Dramatized)` / `[Dramatized Adaptation]`
 * series-name suffixes with the first-class `books.dramatized` boolean, merges dramatized
 * series into their canonical base series, and backfills `dramatized = true` on books whose
 * metadata indicates a dramatized/GraphicAudio edition.
 */
export function migrateDramatizedSeriesAndBooks(
  db: AppDatabase,
  sqlite: Database
): {
  mergedSeries: number;
  renamedSeries: number;
  updatedBooks: number;
  affectedBookIds: string[];
} {
  const allSeries = db.select().from(series).all();
  const dramatizedSeriesList = allSeries.filter((s) => hasDramatizedSeriesSuffix(s.name));

  const unsetBooks = db
    .select({
      id: books.id,
      title: books.title,
      subtitle: books.subtitle,
      publisher: books.publisher,
      narrator: books.narrator,
      dramatized: books.dramatized,
    })
    .from(books)
    .where(eq(books.dramatized, false))
    .all();

  const candidateBooksToFlag = unsetBooks.filter((b) =>
    detectDramatizedMetadata({
      title: b.title,
      subtitle: b.subtitle,
      publisher: b.publisher,
      narrator: b.narrator,
    })
  );

  if (dramatizedSeriesList.length === 0 && candidateBooksToFlag.length === 0) {
    return { mergedSeries: 0, renamedSeries: 0, updatedBooks: 0, affectedBookIds: [] };
  }

  const nowIso = new Date().toISOString();
  const affectedBookIds = new Set<string>();
  const booksMarkedDramatized = new Set<string>();
  let mergedSeries = 0;
  let renamedSeries = 0;

  const tx = sqlite.transaction(() => {
    const seriesByLower = new Map<string, (typeof allSeries)[number]>();
    for (const s of allSeries) {
      seriesByLower.set(s.nameLower, s);
    }

    for (const dramSeries of dramatizedSeriesList) {
      const stripped = stripDramatizedSeriesSuffix(dramSeries.name);
      if (!stripped) continue;
      const baseName = normalizeEntityTypography(stripped);
      const baseLower = baseName.toLowerCase();

      const links = db
        .select()
        .from(bookSeries)
        .where(eq(bookSeries.seriesId, dramSeries.id))
        .all();

      for (const link of links) {
        affectedBookIds.add(link.bookId);
        booksMarkedDramatized.add(link.bookId);
      }

      const existingBase = seriesByLower.get(baseLower);
      if (existingBase && existingBase.id !== dramSeries.id) {
        mergedSeries++;
        const baseLinks = db
          .select({ bookId: bookSeries.bookId })
          .from(bookSeries)
          .where(eq(bookSeries.seriesId, existingBase.id))
          .all();
        const baseBookIds = new Set(baseLinks.map((r) => r.bookId));

        for (const link of links) {
          if (baseBookIds.has(link.bookId)) {
            db.delete(bookSeries)
              .where(
                and(eq(bookSeries.bookId, link.bookId), eq(bookSeries.seriesId, dramSeries.id))
              )
              .run();
          } else {
            db.update(bookSeries)
              .set({ seriesId: existingBase.id })
              .where(
                and(eq(bookSeries.bookId, link.bookId), eq(bookSeries.seriesId, dramSeries.id))
              )
              .run();
            baseBookIds.add(link.bookId);
          }
        }

        db.update(unmonitoredMissingBooks)
          .set({ seriesId: existingBase.id })
          .where(eq(unmonitoredMissingBooks.seriesId, dramSeries.id))
          .run();

        db.delete(series).where(eq(series.id, dramSeries.id)).run();
        seriesByLower.delete(dramSeries.nameLower);

        if (!existingBase.description && dramSeries.description) {
          db.update(series)
            .set({ description: dramSeries.description, updatedAt: nowIso })
            .where(eq(series.id, existingBase.id))
            .run();
        }
      } else {
        renamedSeries++;
        let updatedMissingJson = dramSeries.audibleMissingJson;
        if (updatedMissingJson) {
          try {
            const parsed = JSON.parse(updatedMissingJson) as Array<Record<string, unknown>>;
            if (Array.isArray(parsed)) {
              updatedMissingJson = JSON.stringify(
                parsed.map((item) => ({ ...item, dramatized: true }))
              );
            }
          } catch {
            // Keep as-is if malformed
          }
        }
        db.update(series)
          .set({
            name: baseName,
            nameLower: baseLower,
            audibleMissingJson: updatedMissingJson,
            updatedAt: nowIso,
          })
          .where(eq(series.id, dramSeries.id))
          .run();
        seriesByLower.delete(dramSeries.nameLower);
        seriesByLower.set(baseLower, {
          ...dramSeries,
          name: baseName,
          nameLower: baseLower,
          audibleMissingJson: updatedMissingJson,
        });
      }
    }

    for (const b of candidateBooksToFlag) {
      booksMarkedDramatized.add(b.id);
      affectedBookIds.add(b.id);
    }

    if (booksMarkedDramatized.size > 0) {
      const targetBooks = queryInChunks(Array.from(booksMarkedDramatized), (chunk) =>
        db
          .select({ id: books.id, title: books.title, dramatized: books.dramatized })
          .from(books)
          .where(inArray(books.id, chunk))
          .all()
      );
      for (const b of targetBooks) {
        const cleanedTitle = stripDramatizedFromTitle(b.title);
        if (!b.dramatized || cleanedTitle !== b.title) {
          db.update(books)
            .set({
              dramatized: true,
              title: cleanedTitle,
              updatedAt: nowIso,
            })
            .where(eq(books.id, b.id))
            .run();
        }
      }
    }

    if (affectedBookIds.size > 0) {
      refreshBookSummaries(db, Array.from(affectedBookIds), nowIso);
    }
  });

  tx();
  return {
    mergedSeries,
    renamedSeries,
    updatedBooks: booksMarkedDramatized.size,
    affectedBookIds: Array.from(affectedBookIds),
  };
}

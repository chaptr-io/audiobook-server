import { and, eq, isNull } from 'drizzle-orm';
import {
  authors,
  bookAuthors,
  bookNarrators,
  bookSeries,
  books,
  libraries,
  narrators,
  series,
  trackedBooks,
  unmonitoredMissingBooks,
} from '../../db/schema';
import {
  type AudibleAuthorBookItem,
  type AudibleSeriesBookItem,
  countReleasedMissingBooks,
  filterMissingAudibleAuthorBooks,
  filterMissingAudibleSeriesBooks,
} from '../../lib/audible/missing-books';
import { buildTitleAuthorKey, normalizeAsinKey, normalizeIsbnKey } from '../../lib/book-discovery';
import { generateId } from '../../lib/crypto';
import { loadBookRelationsMap } from '../relations';
import type { ImportExtendedContext } from '../user-data-sync-catalog';
import { parseIsoMs } from './book-matching';

export function importMissingAndUpcomingCategory(ctx: ImportExtendedContext): void {
  const { deps, mode, dryRun, nowIso, categorySet, snapshot, stats, pushChange } = ctx;

  // 10. Missing & Upcoming Books (Series + Authors + Unmonitored)
  if (categorySet.has('missingAndUpcoming') && snapshot.missingAndUpcoming) {
    const localSeriesRows = deps.db.select().from(series).all();
    const seriesByNameLower = new Map(localSeriesRows.map((s) => [s.nameLower, s]));
    const localLibraryIdByNameLower = new Map(
      deps.db
        .select({ id: libraries.id, name: libraries.name })
        .from(libraries)
        .all()
        .map((l) => [l.name.trim().toLowerCase(), l.id])
    );

    // Preload owned books per series for local re-filtering
    const seriesOwnedMap = new Map<
      string,
      Array<{ asin: string | null; sequence: string | null; title: string }>
    >();
    if (snapshot.missingAndUpcoming.series.length > 0) {
      const joined = deps.db
        .select({
          seriesId: bookSeries.seriesId,
          sequence: bookSeries.sequence,
          title: books.title,
          asin: books.asin,
        })
        .from(bookSeries)
        .innerJoin(
          books,
          and(eq(bookSeries.bookId, books.id), isNull(books.missingAt), isNull(books.trashedAt))
        )
        .all();
      for (const r of joined) {
        const list = seriesOwnedMap.get(r.seriesId);
        const item = { asin: r.asin ?? null, sequence: r.sequence ?? null, title: r.title };
        if (list) list.push(item);
        else seriesOwnedMap.set(r.seriesId, [item]);
      }
    }

    for (const srcSeries of snapshot.missingAndUpcoming.series) {
      const target = seriesByNameLower.get(srcSeries.nameLower);
      const resolvedTrackedLibraryId = srcSeries.trackedLibraryName
        ? (localLibraryIdByNameLower.get(srcSeries.trackedLibraryName.trim().toLowerCase()) ?? null)
        : null;

      if (!target) {
        if (!srcSeries.tracked) {
          stats.missingAndUpcoming.unmatched++;
          continue;
        }

        const newId = generateId();
        const nowIso = new Date().toISOString();
        const createdAt = srcSeries.updatedAt || nowIso;
        stats.missingAndUpcoming.created++;
        pushChange({
          category: 'missingAndUpcoming',
          action: 'created',
          label: `Series: ${srcSeries.name}`,
          detail: 'Added tracked series',
        });

        if (!dryRun) {
          deps.db
            .insert(series)
            .values({
              id: newId,
              name: srcSeries.name,
              nameLower: srcSeries.nameLower,
              audibleMissingCount: srcSeries.audibleMissingCount ?? null,
              audibleMissingJson: srcSeries.audibleMissingJson ?? null,
              audibleCheckedAt: srcSeries.audibleCheckedAt ?? null,
              audibleCheckedRegion: srcSeries.audibleCheckedRegion ?? null,
              ignoreMissingReleased: Boolean(srcSeries.ignoreMissingReleased),
              tracked: true,
              trackedLibraryId: resolvedTrackedLibraryId,
              trackedAuthorHint: srcSeries.trackedAuthorHint ?? null,
              createdAt,
              updatedAt: srcSeries.updatedAt || nowIso,
            })
            .run();
          const inserted = deps.db.select().from(series).where(eq(series.id, newId)).get();
          if (inserted) {
            seriesByNameLower.set(inserted.nameLower, inserted);
          }
        }
        continue;
      }

      const srcCheckedMs = parseIsoMs(srcSeries.audibleCheckedAt);
      const dstCheckedMs = parseIsoMs(target.audibleCheckedAt);
      const shouldUpdateCheck =
        Boolean(srcSeries.audibleCheckedAt) &&
        (mode === 'overwrite' || !target.audibleCheckedAt || srcCheckedMs > dstCheckedMs);

      const srcUpdatedMs = parseIsoMs(srcSeries.updatedAt);
      const dstUpdatedMs = parseIsoMs(target.updatedAt);
      const ignoreDiffers =
        Boolean(target.ignoreMissingReleased) !== Boolean(srcSeries.ignoreMissingReleased);
      const shouldUpdateIgnore =
        ignoreDiffers && (mode === 'overwrite' || srcUpdatedMs > dstUpdatedMs);

      const nextTrackedCandidate = Boolean(srcSeries.tracked);
      const trackedDiffers = Boolean(target.tracked) !== nextTrackedCandidate;
      const shouldUpdateTracked =
        trackedDiffers && (mode === 'overwrite' || srcUpdatedMs > dstUpdatedMs);
      const nextAuthorHintCandidate = srcSeries.trackedAuthorHint ?? null;
      const shouldUpdateAuthorHint =
        target.trackedAuthorHint !== nextAuthorHintCandidate &&
        (mode === 'overwrite' ||
          (!target.trackedAuthorHint && Boolean(nextAuthorHintCandidate)) ||
          srcUpdatedMs > dstUpdatedMs);
      // Preserve target's trackedLibraryId if source named a library that does not exist on target
      const nextTrackedLibraryId = srcSeries.trackedLibraryName
        ? (resolvedTrackedLibraryId ?? target.trackedLibraryId)
        : null;
      const shouldUpdateTrackedLib =
        target.trackedLibraryId !== nextTrackedLibraryId &&
        (mode === 'overwrite' ||
          (!target.trackedLibraryId && Boolean(nextTrackedLibraryId)) ||
          srcUpdatedMs > dstUpdatedMs);

      if (
        !shouldUpdateCheck &&
        !shouldUpdateIgnore &&
        !shouldUpdateTracked &&
        !shouldUpdateAuthorHint &&
        !shouldUpdateTrackedLib
      ) {
        stats.missingAndUpcoming.skipped++;
        continue;
      }

      let nextJson = target.audibleMissingJson;
      let nextCount = target.audibleMissingCount;
      let nextCheckedAt = target.audibleCheckedAt;
      let nextRegion = target.audibleCheckedRegion;

      if (shouldUpdateCheck) {
        nextCheckedAt = srcSeries.audibleCheckedAt ?? null;
        nextRegion = srcSeries.audibleCheckedRegion ?? null;
        if (srcSeries.audibleMissingJson) {
          try {
            const parsed = JSON.parse(srcSeries.audibleMissingJson) as AudibleSeriesBookItem[];
            if (Array.isArray(parsed)) {
              const owned = seriesOwnedMap.get(target.id) ?? [];
              const filtered = filterMissingAudibleSeriesBooks(parsed, owned);
              nextJson = JSON.stringify(filtered);
              nextCount = countReleasedMissingBooks(filtered);
            } else {
              nextJson = srcSeries.audibleMissingJson;
              nextCount = srcSeries.audibleMissingCount ?? null;
            }
          } catch {
            nextJson = srcSeries.audibleMissingJson;
            nextCount = srcSeries.audibleMissingCount ?? null;
          }
        } else {
          nextJson = null;
          nextCount = srcSeries.audibleMissingCount ?? null;
        }
      }

      const nextIgnore = shouldUpdateIgnore
        ? Boolean(srcSeries.ignoreMissingReleased)
        : Boolean(target.ignoreMissingReleased);
      const nextUpdatedAt =
        mode === 'merge' && srcUpdatedMs > dstUpdatedMs ? srcSeries.updatedAt : target.updatedAt;

      const isCreated = !target.audibleCheckedAt && shouldUpdateCheck;
      if (isCreated) stats.missingAndUpcoming.created++;
      else stats.missingAndUpcoming.updated++;

      pushChange({
        category: 'missingAndUpcoming',
        action: isCreated ? 'created' : 'updated',
        label: `Series: ${target.name}`,
        detail:
          nextCount !== null
            ? `${nextCount} missing released${nextIgnore ? ' (ignored)' : ''}`
            : nextIgnore
              ? 'Ignored missing releases'
              : 'Updated check',
      });

      if (!dryRun) {
        deps.db
          .update(series)
          .set({
            audibleMissingCount: nextCount,
            audibleMissingJson: nextJson,
            audibleCheckedAt: nextCheckedAt,
            audibleCheckedRegion: nextRegion,
            ignoreMissingReleased: nextIgnore,
            tracked: shouldUpdateTracked ? nextTrackedCandidate : Boolean(target.tracked),
            trackedLibraryId: shouldUpdateTrackedLib
              ? resolvedTrackedLibraryId
              : target.trackedLibraryId,
            trackedAuthorHint: shouldUpdateAuthorHint
              ? nextAuthorHintCandidate
              : target.trackedAuthorHint,
            updatedAt: nextUpdatedAt,
          })
          .where(eq(series.id, target.id))
          .run();
      }
    }

    // Authors missing & upcoming
    const localAuthorRows = deps.db.select().from(authors).all();
    const authorByNameLower = new Map(localAuthorRows.map((a) => [a.nameLower, a]));

    const authorOwnedMap = new Map<
      string,
      Array<{ asin: string | null; title: string; bookId: string }>
    >();
    const authorBookIds = new Set<string>();
    if (snapshot.missingAndUpcoming.authors.length > 0) {
      const joined = deps.db
        .select({
          authorId: bookAuthors.authorId,
          bookId: books.id,
          title: books.title,
          asin: books.asin,
        })
        .from(bookAuthors)
        .innerJoin(
          books,
          and(eq(bookAuthors.bookId, books.id), isNull(books.missingAt), isNull(books.trashedAt))
        )
        .all();
      for (const r of joined) {
        authorBookIds.add(r.bookId);
        const list = authorOwnedMap.get(r.authorId);
        const item = { asin: r.asin ?? null, title: r.title, bookId: r.bookId };
        if (list) list.push(item);
        else authorOwnedMap.set(r.authorId, [item]);
      }
    }
    const authorRelMap =
      authorBookIds.size > 0
        ? loadBookRelationsMap(deps.db, Array.from(authorBookIds), { includeMediaStats: false })
        : new Map();

    for (const srcAuthor of snapshot.missingAndUpcoming.authors) {
      const target = authorByNameLower.get(srcAuthor.nameLower);
      if (!target) {
        stats.missingAndUpcoming.unmatched++;
        continue;
      }

      const srcCheckedMs = parseIsoMs(srcAuthor.audibleCheckedAt);
      const dstCheckedMs = parseIsoMs(target.audibleCheckedAt);
      const shouldUpdate =
        Boolean(srcAuthor.audibleCheckedAt) &&
        (mode === 'overwrite' || !target.audibleCheckedAt || srcCheckedMs > dstCheckedMs);

      if (!shouldUpdate) {
        stats.missingAndUpcoming.skipped++;
        continue;
      }

      let nextJson = srcAuthor.audibleMissingJson ?? null;
      let nextCount = srcAuthor.audibleMissingCount ?? null;
      if (srcAuthor.audibleMissingJson) {
        try {
          const parsed = JSON.parse(srcAuthor.audibleMissingJson) as AudibleAuthorBookItem[];
          if (Array.isArray(parsed)) {
            const owned = (authorOwnedMap.get(target.id) ?? []).map((b) => ({
              asin: b.asin,
              title: b.title,
              series: (authorRelMap.get(b.bookId)?.seriesList ?? []).map(
                (s: { name: string; sequence: string | null }) => ({
                  name: s.name,
                  sequence: s.sequence,
                })
              ),
            }));
            const filtered = filterMissingAudibleAuthorBooks(parsed, owned);
            nextJson = JSON.stringify(filtered);
            nextCount = countReleasedMissingBooks(filtered);
          }
        } catch {
          // keep source json/count
        }
      }

      const isCreated = !target.audibleCheckedAt;
      if (isCreated) stats.missingAndUpcoming.created++;
      else stats.missingAndUpcoming.updated++;

      pushChange({
        category: 'missingAndUpcoming',
        action: isCreated ? 'created' : 'updated',
        label: `Author: ${target.name}`,
        detail: nextCount !== null ? `${nextCount} missing released` : 'Updated check',
      });

      if (!dryRun) {
        deps.db
          .update(authors)
          .set({
            audibleMissingCount: nextCount,
            audibleMissingJson: nextJson,
            audibleCheckedAt: srcAuthor.audibleCheckedAt ?? null,
            audibleCheckedRegion: srcAuthor.audibleCheckedRegion ?? null,
          })
          .where(eq(authors.id, target.id))
          .run();
      }
    }

    // Narrators
    const srcNarrators = snapshot.missingAndUpcoming.narrators ?? [];
    if (srcNarrators.length > 0) {
      const allNarrators = deps.db.select().from(narrators).all();
      const narratorByNameLower = new Map(allNarrators.map((n) => [n.nameLower, n]));
      const narratorOwnedRows = deps.db
        .select({
          narratorId: bookNarrators.narratorId,
          bookId: books.id,
          asin: books.asin,
          title: books.title,
        })
        .from(bookNarrators)
        .innerJoin(books, eq(books.id, bookNarrators.bookId))
        .where(and(isNull(books.missingAt), isNull(books.trashedAt)))
        .all();
      const narratorOwnedMap = new Map<
        string,
        Array<{ bookId: string; asin: string | null; title: string }>
      >();
      const narratorBookIds = new Set<string>();
      for (const r of narratorOwnedRows) {
        narratorBookIds.add(r.bookId);
        const arr = narratorOwnedMap.get(r.narratorId);
        if (arr) arr.push({ bookId: r.bookId, asin: r.asin, title: r.title });
        else
          narratorOwnedMap.set(r.narratorId, [{ bookId: r.bookId, asin: r.asin, title: r.title }]);
      }
      const narratorRelMap =
        narratorBookIds.size > 0
          ? loadBookRelationsMap(deps.db, Array.from(narratorBookIds), {
              includeMediaStats: false,
            })
          : new Map();

      for (const srcNarrator of srcNarrators) {
        const target = narratorByNameLower.get(srcNarrator.nameLower);
        if (!target) {
          stats.missingAndUpcoming.unmatched++;
          continue;
        }

        const srcCheckedMs = parseIsoMs(srcNarrator.audibleCheckedAt);
        const dstCheckedMs = parseIsoMs(target.audibleCheckedAt);
        const shouldUpdate =
          Boolean(srcNarrator.audibleCheckedAt) &&
          (mode === 'overwrite' || !target.audibleCheckedAt || srcCheckedMs > dstCheckedMs);

        if (!shouldUpdate) {
          stats.missingAndUpcoming.skipped++;
          continue;
        }

        let nextJson = srcNarrator.audibleMissingJson ?? null;
        let nextCount = srcNarrator.audibleMissingCount ?? null;
        if (srcNarrator.audibleMissingJson) {
          try {
            const parsed = JSON.parse(srcNarrator.audibleMissingJson) as AudibleAuthorBookItem[];
            if (Array.isArray(parsed)) {
              const owned = (narratorOwnedMap.get(target.id) ?? []).map((b) => ({
                asin: b.asin,
                title: b.title,
                series: (narratorRelMap.get(b.bookId)?.seriesList ?? []).map(
                  (s: { name: string; sequence: string | null }) => ({
                    name: s.name,
                    sequence: s.sequence,
                  })
                ),
              }));
              const filtered = filterMissingAudibleAuthorBooks(parsed, owned);
              nextJson = JSON.stringify(filtered);
              nextCount = countReleasedMissingBooks(filtered);
            }
          } catch {
            // keep source json/count
          }
        }

        const isCreated = !target.audibleCheckedAt;
        if (isCreated) stats.missingAndUpcoming.created++;
        else stats.missingAndUpcoming.updated++;

        pushChange({
          category: 'missingAndUpcoming',
          action: isCreated ? 'created' : 'updated',
          label: `Narrator: ${target.name}`,
          detail: nextCount !== null ? `${nextCount} missing released` : 'Updated check',
        });

        if (!dryRun) {
          deps.db
            .update(narrators)
            .set({
              audibleMissingCount: nextCount,
              audibleMissingJson: nextJson,
              audibleCheckedAt: srcNarrator.audibleCheckedAt ?? null,
              audibleCheckedRegion: srcNarrator.audibleCheckedRegion ?? null,
              audibleIncludeHardcover: srcNarrator.audibleIncludeHardcover ?? null,
            })
            .where(eq(narrators.id, target.id))
            .run();
        }
      }
    }

    // Unmonitored missing books
    const existingUnmonitored = deps.db.select().from(unmonitoredMissingBooks).all();
    const existingUnmonitoredKeys = new Set(existingUnmonitored.map((u) => u.key));

    for (const srcItem of snapshot.missingAndUpcoming.unmonitored) {
      const targetSeriesId = srcItem.seriesName
        ? (seriesByNameLower.get(srcItem.seriesName.trim().toLowerCase())?.id ?? null)
        : null;

      if (!existingUnmonitoredKeys.has(srcItem.key)) {
        stats.missingAndUpcoming.created++;
        existingUnmonitoredKeys.add(srcItem.key);
        pushChange({
          category: 'missingAndUpcoming',
          action: 'created',
          label: srcItem.title,
          detail: 'Unmonitored release',
        });
        if (!dryRun) {
          deps.db
            .insert(unmonitoredMissingBooks)
            .values({
              key: srcItem.key,
              asin: srcItem.asin ?? null,
              seriesId: targetSeriesId,
              sequence: srcItem.sequence ?? null,
              title: srcItem.title,
              authorLabel: srcItem.authorLabel ?? null,
              seriesName: srcItem.seriesName ?? null,
              createdAt: srcItem.createdAt,
            })
            .onConflictDoNothing()
            .run();
        }
      } else if (mode === 'overwrite') {
        stats.missingAndUpcoming.updated++;
        pushChange({
          category: 'missingAndUpcoming',
          action: 'updated',
          label: srcItem.title,
          detail: 'Updated unmonitored release',
        });
        if (!dryRun) {
          deps.db
            .update(unmonitoredMissingBooks)
            .set({
              asin: srcItem.asin ?? null,
              seriesId: targetSeriesId,
              sequence: srcItem.sequence ?? null,
              title: srcItem.title,
              authorLabel: srcItem.authorLabel ?? null,
              seriesName: srcItem.seriesName ?? null,
            })
            .where(eq(unmonitoredMissingBooks.key, srcItem.key))
            .run();
        }
      } else {
        stats.missingAndUpcoming.skipped++;
      }
    }

    // Tracked standalone & single series books
    const existingTrackedBooks = deps.db.select().from(trackedBooks).all();
    const matchExistingTracked = (src: {
      asin?: string | null;
      isbn?: string | null;
      externalId?: string | null;
      title: string;
      authors: string[];
    }) => {
      const asinKey = normalizeAsinKey(src.asin);
      const isbnKey = normalizeIsbnKey(src.isbn);
      const extKey = src.externalId?.trim() || null;
      const taKey = buildTitleAuthorKey(src.title, src.authors[0]);
      return existingTrackedBooks.find((row) => {
        if (asinKey && normalizeAsinKey(row.asin) === asinKey) return true;
        if (isbnKey && normalizeIsbnKey(row.isbn) === isbnKey) return true;
        if (extKey && row.externalId && row.externalId.trim() === extKey) return true;
        if (taKey) {
          let rowFirstAuthor: string | null = null;
          try {
            const parsed = JSON.parse(row.authorsJson);
            if (Array.isArray(parsed) && typeof parsed[0] === 'string') {
              rowFirstAuthor = parsed[0];
            }
          } catch {
            // ignore
          }
          const rowTa = buildTitleAuthorKey(row.title, rowFirstAuthor);
          if (rowTa && rowTa === taKey) return true;
        }
        return false;
      });
    };

    for (const srcTb of snapshot.missingAndUpcoming.trackedBooks ?? []) {
      const targetLibId = srcTb.libraryName
        ? (localLibraryIdByNameLower.get(srcTb.libraryName.trim().toLowerCase()) ?? null)
        : null;
      const existing = matchExistingTracked(srcTb);

      if (!existing) {
        stats.missingAndUpcoming.created++;
        pushChange({
          category: 'missingAndUpcoming',
          action: 'created',
          label: `Tracked Book: ${srcTb.title}`,
          detail: srcTb.seriesName
            ? `${srcTb.seriesName}${srcTb.seriesSequence ? ` #${srcTb.seriesSequence}` : ''}`
            : 'Tracked standalone book',
        });
        if (!dryRun) {
          const inserted = {
            id: generateId(),
            libraryId: targetLibId,
            title: srcTb.title,
            subtitle: srcTb.subtitle ?? null,
            authorsJson: JSON.stringify(srcTb.authors),
            narratorsJson: JSON.stringify(srcTb.narrators),
            seriesName: srcTb.seriesName ?? null,
            seriesSequence: srcTb.seriesSequence ?? null,
            description: srcTb.description ?? null,
            publishedDate: srcTb.publishedDate ?? null,
            publishedYear: srcTb.publishedYear ?? null,
            durationSec: srcTb.durationSec ?? null,
            coverUrl: srcTb.coverUrl ?? null,
            asin: srcTb.asin ?? null,
            isbn: srcTb.isbn ?? null,
            audibleUrl: srcTb.audibleUrl ?? null,
            region: srcTb.region || 'us',
            source: srcTb.source || 'audible',
            externalId: srcTb.externalId ?? null,
            rating: srcTb.rating ?? null,
            ratingCount: srcTb.ratingCount ?? null,
            createdAt: srcTb.createdAt,
            updatedAt: srcTb.updatedAt,
          };
          deps.db.insert(trackedBooks).values(inserted).run();
          existingTrackedBooks.push(inserted);
        }
      } else {
        const srcMs = parseIsoMs(srcTb.updatedAt);
        const dstMs = parseIsoMs(existing.updatedAt);
        const shouldUpdate = mode === 'overwrite' || srcMs > dstMs;
        if (shouldUpdate) {
          stats.missingAndUpcoming.updated++;
          pushChange({
            category: 'missingAndUpcoming',
            action: 'updated',
            label: `Tracked Book: ${srcTb.title}`,
            detail: 'Updated tracked book metadata',
          });
          if (!dryRun) {
            deps.db
              .update(trackedBooks)
              .set({
                libraryId: srcTb.libraryName === null ? null : (targetLibId ?? existing.libraryId),
                title: srcTb.title,
                subtitle: srcTb.subtitle ?? null,
                authorsJson: JSON.stringify(srcTb.authors),
                narratorsJson: JSON.stringify(srcTb.narrators),
                seriesName: srcTb.seriesName ?? null,
                seriesSequence: srcTb.seriesSequence ?? null,
                description: srcTb.description ?? null,
                publishedDate: srcTb.publishedDate ?? null,
                publishedYear: srcTb.publishedYear ?? null,
                durationSec: srcTb.durationSec ?? null,
                coverUrl: srcTb.coverUrl ?? null,
                asin: srcTb.asin ?? null,
                isbn: srcTb.isbn ?? null,
                audibleUrl: srcTb.audibleUrl ?? null,
                region: srcTb.region || existing.region,
                source: srcTb.source || existing.source,
                externalId: srcTb.externalId ?? null,
                rating: srcTb.rating ?? null,
                ratingCount: srcTb.ratingCount ?? null,
                updatedAt: mode === 'merge' ? srcTb.updatedAt : nowIso,
              })
              .where(eq(trackedBooks.id, existing.id))
              .run();
          }
        } else {
          stats.missingAndUpcoming.skipped++;
        }
      }
    }
  }
}

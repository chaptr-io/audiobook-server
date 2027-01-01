import { and, eq, inArray, isNull } from 'drizzle-orm';
import { books, bookVersions, chapters, tracks } from '../../db/schema';
import { mapBookChaptersToTracks } from '../../lib/chapters';
import { generateId } from '../../lib/crypto';
import { normalizeMatchSourceUrl } from '../../lib/match-status';
import { queryInChunks } from '../../lib/sql-chunks';
import {
  cleanupOrphanedEntities,
  loadBookRelationsMap,
  reconcileDeferredBookRelations,
  syncBookRelations,
} from '../relations';
import type { ImportExtendedContext } from '../user-data-sync-catalog';
import { selectPrimaryTracksForBook, toGlobalBookChapters } from '../user-data-sync-catalog-export';
import { parseIsoMs } from './book-matching';

export type TargetBookRowMap = Map<string, typeof books.$inferSelect>;

function normalizeChaptersFingerprint(
  list: ReadonlyArray<{ title: string; startSec: number; endSec: number }>
): string {
  return list
    .map((c) => `${c.title.trim()}|${c.startSec.toFixed(2)}|${c.endSec.toFixed(2)}`)
    .join('\n');
}

export function importAudibleRatingsCategory(
  ctx: ImportExtendedContext,
  targetBookRowById: TargetBookRowMap
): void {
  const {
    deps,
    mode,
    dryRun,
    nowIso,
    categorySet,
    snapshot,
    bookMap,
    stats,
    pushChange,
    sidecarSyncTargets,
  } = ctx;

  // 11. Audible Ratings
  if (categorySet.has('ratings') && snapshot.ratings) {
    for (const entry of snapshot.ratings) {
      const matched = bookMap.get(entry.bookKey);
      if (!matched) {
        stats.ratings.unmatched++;
        continue;
      }
      const target = targetBookRowById.get(matched.bookId);
      if (!target) {
        stats.ratings.unmatched++;
        continue;
      }

      const identical =
        (target.rating ?? null) === (entry.rating ?? null) &&
        (target.ratingCount ?? null) === (entry.ratingCount ?? null) &&
        (target.ratingSource ?? null) === (entry.ratingSource ?? null) &&
        (target.ratingCheckedAt ?? null) === (entry.ratingCheckedAt ?? null);
      if (identical) {
        stats.ratings.skipped++;
        continue;
      }

      const srcMs = parseIsoMs(entry.ratingCheckedAt);
      const dstMs = parseIsoMs(target.ratingCheckedAt);
      const shouldApply =
        mode === 'overwrite' ||
        (target.rating === null && entry.rating !== null) ||
        (srcMs > 0 && srcMs > dstMs);

      if (!shouldApply) {
        stats.ratings.skipped++;
        continue;
      }

      const isCreated = target.rating === null && entry.rating !== null;
      if (isCreated) stats.ratings.created++;
      else stats.ratings.updated++;

      pushChange({
        category: 'ratings',
        action: isCreated ? 'created' : 'updated',
        label: target.title,
        bookId: target.id,
        detail:
          entry.rating !== null
            ? `${entry.rating.toFixed(1)}★ (${entry.ratingCount ?? 0})`
            : 'Updated rating',
      });

      if (!dryRun) {
        deps.db
          .update(books)
          .set({
            rating: entry.rating ?? null,
            ratingCount: entry.ratingCount ?? null,
            ratingSource: entry.ratingSource ?? null,
            ratingCheckedAt: entry.ratingCheckedAt ?? null,
            updatedAt: nowIso,
          })
          .where(eq(books.id, target.id))
          .run();
        sidecarSyncTargets?.metadataBookIds.add(target.id);
      }
    }
  }
}

export function importLoudnessCategory(
  ctx: ImportExtendedContext,
  targetBookRowById: TargetBookRowMap
): void {
  const {
    deps,
    mode,
    dryRun,
    nowIso,
    categorySet,
    snapshot,
    bookMap,
    stats,
    pushChange,
    sidecarSyncTargets,
  } = ctx;

  // 12. Loudness Analysis
  if (categorySet.has('loudness') && snapshot.loudness) {
    for (const entry of snapshot.loudness) {
      const matched = bookMap.get(entry.bookKey);
      if (!matched) {
        stats.loudness.unmatched++;
        continue;
      }
      const target = targetBookRowById.get(matched.bookId);
      if (!target) {
        stats.loudness.unmatched++;
        continue;
      }

      const identical =
        target.loudnessI === entry.loudnessI &&
        (target.loudnessTp ?? null) === (entry.loudnessTp ?? null) &&
        (target.loudnessLra ?? null) === (entry.loudnessLra ?? null);
      if (identical) {
        stats.loudness.skipped++;
        continue;
      }

      const srcMs = parseIsoMs(entry.loudnessAnalyzedAt);
      const dstMs = parseIsoMs(target.loudnessAnalyzedAt);
      const shouldApply =
        mode === 'overwrite' || target.loudnessI === null || (srcMs > 0 && srcMs > dstMs);

      if (!shouldApply) {
        stats.loudness.skipped++;
        continue;
      }

      const isCreated = target.loudnessI === null;
      if (isCreated) stats.loudness.created++;
      else stats.loudness.updated++;

      pushChange({
        category: 'loudness',
        action: isCreated ? 'created' : 'updated',
        label: target.title,
        bookId: target.id,
        detail: `${entry.loudnessI.toFixed(1)} LUFS`,
      });

      if (!dryRun) {
        deps.db
          .update(books)
          .set({
            loudnessI: entry.loudnessI,
            loudnessTp: entry.loudnessTp ?? null,
            loudnessLra: entry.loudnessLra ?? null,
            loudnessAnalyzedAt: entry.loudnessAnalyzedAt ?? null,
            updatedAt: nowIso,
          })
          .where(eq(books.id, target.id))
          .run();
        sidecarSyncTargets?.loudnessBookIds.add(target.id);
      }
    }
  }
}

export function importBookMetadataCategory(
  ctx: ImportExtendedContext,
  targetBookRowById: TargetBookRowMap
): void {
  const {
    deps,
    mode,
    dryRun,
    nowIso,
    categorySet,
    snapshot,
    bookMap,
    stats,
    pushChange,
    sidecarSyncTargets,
  } = ctx;

  // 13. Book Metadata & Match Status
  if (categorySet.has('bookMetadata') && snapshot.bookMetadata) {
    const targetIds = Array.from(targetBookRowById.keys());
    const targetRelMap = loadBookRelationsMap(deps.db, targetIds, { includeMediaStats: false });
    const deferredAuthorIds = new Set<string>();
    const deferredSeriesIds = new Set<string>();
    const deferredBookIds = new Set<string>();

    for (const entry of snapshot.bookMetadata) {
      const matched = bookMap.get(entry.bookKey);
      if (!matched) {
        stats.bookMetadata.unmatched++;
        continue;
      }
      const target = targetBookRowById.get(matched.bookId);
      if (!target) {
        stats.bookMetadata.unmatched++;
        continue;
      }

      const srcMs = parseIsoMs(entry.updatedAt);
      const dstMs = parseIsoMs(target.updatedAt);
      const srcCuratedMs = parseIsoMs(entry.metadataUpdatedAt ?? entry.matchedAt ?? null);
      const dstCuratedMs = parseIsoMs(target.metadataUpdatedAt ?? target.matchedAt ?? null);
      if (mode === 'merge') {
        if (srcCuratedMs === 0 && dstCuratedMs > 0) {
          // Never allow an uncurated raw scan to overwrite curated/matched metadata
          stats.bookMetadata.skipped++;
          continue;
        }
        if (srcCuratedMs > 0 && dstCuratedMs > 0) {
          if (srcCuratedMs <= dstCuratedMs) {
            stats.bookMetadata.skipped++;
            continue;
          }
        } else if (srcCuratedMs === 0 && dstCuratedMs === 0 && srcMs <= dstMs) {
          stats.bookMetadata.skipped++;
          continue;
        }
      }

      const rel = targetRelMap.get(target.id);
      const nextGenresJson = JSON.stringify(entry.genres);
      const nextTagsJson = JSON.stringify(entry.tags);
      const curSeriesKey = (rel?.seriesList ?? [])
        .map((s) => `${s.name}::${s.sequence ?? ''}`)
        .join('|');
      const nextSeriesKey = entry.series.map((s) => `${s.name}::${s.sequence ?? ''}`).join('|');

      const incomingMatchedSourceUrl =
        entry.matchedSourceUrl !== undefined
          ? normalizeMatchSourceUrl(entry.matchedSourceUrl)
          : undefined;
      const nextMatchedSourceUrl =
        incomingMatchedSourceUrl !== undefined
          ? incomingMatchedSourceUrl
          : mode === 'overwrite' || (target.matchedSource ?? null) !== (entry.matchedSource ?? null)
            ? null
            : (target.matchedSourceUrl ?? null);

      const differs =
        target.title !== entry.title ||
        (target.subtitle ?? null) !== (entry.subtitle ?? null) ||
        (target.publisher ?? null) !== (entry.publisher ?? null) ||
        (target.description ?? null) !== (entry.description ?? null) ||
        (target.publishedYear ?? null) !== (entry.publishedYear ?? null) ||
        (target.publishedDate ?? null) !== (entry.publishedDate ?? null) ||
        target.genresJson !== nextGenresJson ||
        target.tagsJson !== nextTagsJson ||
        (target.language ?? null) !== (entry.language ?? null) ||
        (target.asin ?? null) !== (entry.asin ?? null) ||
        (target.isbn ?? null) !== (entry.isbn ?? null) ||
        Boolean(target.explicit) !== entry.explicit ||
        Boolean(target.abridged) !== entry.abridged ||
        Boolean(target.dramatized) !== entry.dramatized ||
        (target.matchedSource ?? null) !== (entry.matchedSource ?? null) ||
        (target.matchedSourceUrl ?? null) !== nextMatchedSourceUrl ||
        (target.matchedMethod ?? null) !== (entry.matchedMethod ?? null) ||
        (target.matchedAt ?? null) !== (entry.matchedAt ?? null) ||
        ((entry.audioTranscript !== undefined || mode === 'overwrite') &&
          (target.audioTranscript ?? null) !== (entry.audioTranscript ?? null)) ||
        (rel?.authors.map((a) => a.name) ?? []).join('|') !== entry.authors.join('|') ||
        (rel?.narrators.map((n) => n.name) ?? []).join('|') !== entry.narrators.join('|') ||
        curSeriesKey !== nextSeriesKey;

      if (!differs) {
        stats.bookMetadata.skipped++;
        continue;
      }

      stats.bookMetadata.updated++;
      pushChange({
        category: 'bookMetadata',
        action: 'updated',
        label: entry.title,
        bookId: target.id,
        detail: entry.matchedSource ? `Metadata (${entry.matchedSource})` : 'Updated metadata',
      });

      if (!dryRun) {
        const preservedUpdatedAt = mode === 'merge' ? entry.updatedAt : nowIso;
        const syncedRel = syncBookRelations(
          deps.db,
          target.id,
          {
            authors: entry.authors,
            narrators: entry.narrators,
            series: entry.series.map((s) => ({
              name: s.name,
              sequence: s.sequence ?? null,
            })),
          },
          preservedUpdatedAt,
          { updateEntityCasing: true, deferReconcile: true }
        );
        for (const aid of syncedRel.touchedAuthorIds) deferredAuthorIds.add(aid);
        for (const sid of syncedRel.touchedSeriesIds) deferredSeriesIds.add(sid);
        for (const sibId of syncedRel.siblingBookIds) {
          sidecarSyncTargets?.metadataBookIds.add(sibId);
        }
        sidecarSyncTargets?.metadataBookIds.add(target.id);
        deferredBookIds.add(target.id);

        deps.db
          .update(books)
          .set({
            title: entry.title,
            subtitle: entry.subtitle ?? null,
            author: syncedRel.authorSummary,
            narrator: syncedRel.narratorSummary,
            series: syncedRel.seriesSummary,
            seriesIndex: syncedRel.seriesIndexSummary,
            publisher: entry.publisher ?? null,
            description: entry.description ?? null,
            publishedYear: entry.publishedYear ?? null,
            publishedDate: entry.publishedDate ?? null,
            genresJson: nextGenresJson,
            tagsJson: nextTagsJson,
            language: entry.language ?? null,
            asin: entry.asin ?? null,
            isbn: entry.isbn ?? null,
            explicit: entry.explicit,
            abridged: entry.abridged,
            dramatized: entry.dramatized,
            matchedSource: entry.matchedSource ?? null,
            matchedSourceUrl: nextMatchedSourceUrl,
            matchedMethod: entry.matchedMethod ?? null,
            matchedAt: entry.matchedAt ?? null,
            audioTranscript:
              entry.audioTranscript !== undefined
                ? entry.audioTranscript
                : mode === 'overwrite'
                  ? null
                  : (target.audioTranscript ?? null),
            metadataUpdatedAt:
              entry.metadataUpdatedAt ?? entry.matchedAt ?? (mode === 'overwrite' ? nowIso : null),
            updatedAt: preservedUpdatedAt,
          })
          .where(eq(books.id, target.id))
          .run();
      }
    }
    if (
      !dryRun &&
      (deferredAuthorIds.size > 0 || deferredSeriesIds.size > 0 || deferredBookIds.size > 0)
    ) {
      reconcileDeferredBookRelations(deps.db, {
        authorIds: deferredAuthorIds,
        seriesIds: deferredSeriesIds,
        bookIds: deferredBookIds,
      });
      cleanupOrphanedEntities(deps.db);
    }
  }
}

export function importBookChaptersCategory(
  ctx: ImportExtendedContext,
  targetBookRowById: TargetBookRowMap
): void {
  const {
    deps,
    mode,
    dryRun,
    nowIso,
    categorySet,
    snapshot,
    bookMap,
    stats,
    pushChange,
    sidecarSyncTargets,
  } = ctx;

  // 14. Book Chapters
  if (categorySet.has('chapters') && snapshot.chapters && snapshot.chapters.length > 0) {
    const matchedIds = Array.from(
      new Set(
        snapshot.chapters
          .map((c) => bookMap.get(c.bookKey)?.bookId)
          .filter((id): id is string => Boolean(id))
      )
    );

    const allTargetTracks = queryInChunks(matchedIds, (chunk) =>
      deps.db
        .select({
          id: tracks.id,
          bookId: tracks.bookId,
          versionId: tracks.versionId,
          trackIndex: tracks.trackIndex,
          durationSec: tracks.durationSec,
          missingAt: tracks.missingAt,
        })
        .from(tracks)
        .where(inArray(tracks.bookId, chunk))
        .all()
    );
    const allTargetVersions = queryInChunks(matchedIds, (chunk) =>
      deps.db
        .select({
          id: bookVersions.id,
          bookId: bookVersions.bookId,
          isPrimary: bookVersions.isPrimary,
        })
        .from(bookVersions)
        .where(and(inArray(bookVersions.bookId, chunk), isNull(bookVersions.trashedAt)))
        .all()
    );
    const primaryVersionByBook = new Map<string, string>();
    const activeVersionIdsByBook = new Map<string, string[]>();
    for (const v of allTargetVersions) {
      if (v.isPrimary) primaryVersionByBook.set(v.bookId, v.id);
      const list = activeVersionIdsByBook.get(v.bookId);
      if (list) list.push(v.id);
      else activeVersionIdsByBook.set(v.bookId, [v.id]);
    }
    const tracksByBook = new Map<string, typeof allTargetTracks>();
    for (const t of allTargetTracks) {
      const list = tracksByBook.get(t.bookId);
      if (list) list.push(t);
      else tracksByBook.set(t.bookId, [t]);
    }

    const existingChapters = queryInChunks(matchedIds, (chunk) =>
      deps.db
        .select({
          bookId: chapters.bookId,
          trackId: chapters.trackId,
          chapterIndex: chapters.chapterIndex,
          title: chapters.title,
          startSec: chapters.startSec,
          endSec: chapters.endSec,
        })
        .from(chapters)
        .where(inArray(chapters.bookId, chunk))
        .all()
    );
    const chaptersByBook = new Map<string, typeof existingChapters>();
    for (const ch of existingChapters) {
      const list = chaptersByBook.get(ch.bookId);
      if (list) list.push(ch);
      else chaptersByBook.set(ch.bookId, [ch]);
    }

    for (const entry of snapshot.chapters) {
      const matched = bookMap.get(entry.bookKey);
      if (!matched) {
        stats.chapters.unmatched++;
        continue;
      }
      const target = targetBookRowById.get(matched.bookId);
      if (!target) {
        stats.chapters.unmatched++;
        continue;
      }
      const primaryTracks = selectPrimaryTracksForBook(
        tracksByBook.get(target.id) ?? [],
        primaryVersionByBook.get(target.id) ?? null
      );
      if (primaryTracks.length === 0 || entry.chapters.length === 0) {
        stats.chapters.skipped++;
        continue;
      }

      const curGlobal = toGlobalBookChapters(primaryTracks, chaptersByBook.get(target.id) ?? []);
      const mapped = mapBookChaptersToTracks(
        entry.chapters.map((c) => ({ title: c.title, startSec: c.startSec, endSec: c.endSec })),
        primaryTracks.map((t) => ({
          id: t.id,
          trackIndex: t.trackIndex,
          durationSec: t.durationSec,
        }))
      );

      const curFp = normalizeChaptersFingerprint(curGlobal);
      const nextFp = normalizeChaptersFingerprint(mapped.normalizedBookChapters);
      if (curFp === nextFp) {
        stats.chapters.skipped++;
        continue;
      }

      const srcMs = parseIsoMs(entry.updatedAt);
      const dstMs = parseIsoMs(target.updatedAt);
      const srcChaptersMs = parseIsoMs(entry.chaptersUpdatedAt ?? null);
      const dstChaptersMs = parseIsoMs(target.chaptersUpdatedAt ?? null);
      let shouldApply = curGlobal.length === 0 || mode === 'overwrite';
      if (!shouldApply) {
        if (srcChaptersMs === 0 && dstChaptersMs > 0) {
          shouldApply = false;
        } else if (srcChaptersMs > 0) {
          shouldApply = dstChaptersMs === 0 || srcChaptersMs > dstChaptersMs;
        } else {
          shouldApply = srcMs > 0 && srcMs > dstMs;
        }
      }
      if (!shouldApply) {
        stats.chapters.skipped++;
        continue;
      }

      const isCreated = curGlobal.length === 0;
      if (isCreated) stats.chapters.created++;
      else stats.chapters.updated++;

      pushChange({
        category: 'chapters',
        action: isCreated ? 'created' : 'updated',
        label: target.title,
        bookId: target.id,
        detail: `${mapped.mapped.length} chapters`,
      });

      if (!dryRun) {
        // Apply synced chapters across ALL active versions (primary + alternate versions) so
        // listeners playing an alternate version receive the same synced chapters.
        const allBookTracks = (tracksByBook.get(target.id) ?? []).filter((t) => !t.missingAt);
        const primaryVerId = primaryVersionByBook.get(target.id) ?? null;
        const altVersionIds = (activeVersionIdsByBook.get(target.id) ?? []).filter(
          (vid) => vid !== primaryVerId
        );

        const mappedAll = [...mapped.mapped];
        const trackIdsToReplace = new Set<string>(primaryTracks.map((t) => t.id));
        for (const altVerId of altVersionIds) {
          const altTracks = allBookTracks
            .filter((t) => t.versionId === altVerId)
            .sort((a, b) => a.trackIndex - b.trackIndex);
          if (altTracks.length === 0) continue;
          for (const t of altTracks) trackIdsToReplace.add(t.id);
          const altMapped = mapBookChaptersToTracks(
            entry.chapters.map((c) => ({ title: c.title, startSec: c.startSec, endSec: c.endSec })),
            altTracks.map((t) => ({
              id: t.id,
              trackIndex: t.trackIndex,
              durationSec: t.durationSec,
            }))
          );
          mappedAll.push(...altMapped.mapped);
        }

        const replaceIds = Array.from(trackIdsToReplace);
        if (replaceIds.length > 0) {
          deps.db
            .delete(chapters)
            .where(and(eq(chapters.bookId, target.id), inArray(chapters.trackId, replaceIds)))
            .run();
        } else {
          deps.db.delete(chapters).where(eq(chapters.bookId, target.id)).run();
        }
        for (const ch of mappedAll) {
          deps.db
            .insert(chapters)
            .values({
              id: generateId(),
              bookId: target.id,
              trackId: ch.trackId,
              chapterIndex: ch.chapterIndex,
              title: ch.title,
              startSec: ch.startSec,
              endSec: ch.endSec,
            })
            .run();
        }
        const nextChaptersUpdatedAt =
          entry.chaptersUpdatedAt ?? (mode === 'overwrite' ? nowIso : entry.updatedAt);
        const currentUpdatedRow = deps.db
          .select({ updatedAt: books.updatedAt })
          .from(books)
          .where(eq(books.id, target.id))
          .get();
        const preservedUpdatedAt =
          currentUpdatedRow?.updatedAt &&
          parseIsoMs(currentUpdatedRow.updatedAt) > parseIsoMs(nextChaptersUpdatedAt)
            ? currentUpdatedRow.updatedAt
            : nextChaptersUpdatedAt;
        deps.db
          .update(books)
          .set({
            chaptersUpdatedAt: nextChaptersUpdatedAt,
            updatedAt: preservedUpdatedAt,
          })
          .where(eq(books.id, target.id))
          .run();
        sidecarSyncTargets?.chapterBookIds.add(target.id);
      }
    }
  }
}

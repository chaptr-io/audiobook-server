import { existsSync } from 'node:fs';
import type { OpenAPIHono } from '@hono/zod-openapi';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { books, bookVersions, type Progress, progress, tracks } from '../../db/schema';
import {
  normalizeStringList,
  parsePublishedDateString,
  parseStringListJson,
  serializeStringListJson,
} from '../../lib/metadata-utils';
import { canAccessBook } from '../../lib/permissions';
import { computeProgressTrackOffsets } from '../../lib/progress-offset';
import { resolveSidecarMetadataPath, writeSidecarMetadata } from '../../lib/sidecar';
import { chunkArray, queryInChunks } from '../../lib/sql-chunks';
import { recordBookDiff } from '../../services/book-history';
import { getBookRootDir } from '../../services/libraries';
import { evaluateBooksOrganizationStatus } from '../../services/organizer';
import {
  cleanupOrphanedEntities,
  loadBookRelationsMap,
  reconcileDeferredBookRelations,
  type SeriesEntryInput,
  splitNames,
  syncBookRelations,
} from '../../services/relations';
import type { AppDependencies, HonoEnv } from '../../types';
import { serializeBookSummary, serializeProgress } from '../books';
import { syncBookSidecars } from '../browse/shared';
import { batchManualMatchRoute, batchMetadataRoute, batchProgressRoute } from './schemas';

export function applyStringListPatch(
  existing: string[],
  patch: { mode: 'replace' | 'add' | 'remove'; values: string[] }
): string[] {
  const normalizedIncoming = normalizeStringList(patch.values);
  if (patch.mode === 'replace') {
    return normalizedIncoming;
  }
  if (patch.mode === 'add') {
    return normalizeStringList([...existing, ...normalizedIncoming]);
  }
  const removeSet = new Set(normalizedIncoming.map((v) => v.toLowerCase()));
  return existing.filter((v) => !removeSet.has(v.toLowerCase()));
}

export function applySeriesPatch(
  existing: SeriesEntryInput[],
  patch: { mode: 'replace' | 'add' | 'remove'; name: string | null }
): SeriesEntryInput[] {
  const cleanName = patch.name?.trim() || null;

  if (patch.mode === 'replace') {
    if (!cleanName) return [];
    // Preserve this book's existing sequence if it already has one
    const matchingExisting = existing.find((s) => s.name.toLowerCase() === cleanName.toLowerCase());
    const preservedSequence = matchingExisting?.sequence ?? existing[0]?.sequence ?? null;
    return [{ name: cleanName, sequence: preservedSequence }];
  }

  if (patch.mode === 'add') {
    if (!cleanName) return existing;
    if (existing.some((s) => s.name.toLowerCase() === cleanName.toLowerCase())) {
      return existing;
    }
    return [...existing, { name: cleanName, sequence: null }];
  }

  // remove
  if (!cleanName) return [];
  const target = cleanName.toLowerCase();
  return existing.filter((s) => s.name.toLowerCase() !== target);
}

export function registerBatchEditRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
  // 1. Batch Progress (Mark Finished / Unfinished) - any authenticated user
  router.openapi(batchProgressRoute, (c) => {
    const auth = c.get('auth');
    const body = c.req.valid('json');
    const uniqueIds = Array.from(new Set(body.bookIds));

    const foundBooks = queryInChunks(uniqueIds, (chunk) =>
      deps.db
        .select()
        .from(books)
        .where(and(inArray(books.id, chunk), isNull(books.missingAt), isNull(books.trashedAt)))
        .all()
    ).filter((b) => canAccessBook(auth, b));

    if (foundBooks.length === 0) {
      return c.json({ updatedCount: 0, items: [] }, 200);
    }

    const foundIds = foundBooks.map((b) => b.id);
    const nonPrimaryVersionRows = queryInChunks(foundIds, (chunk) =>
      deps.db
        .select({ id: bookVersions.id })
        .from(bookVersions)
        .where(and(inArray(bookVersions.bookId, chunk), eq(bookVersions.isPrimary, false)))
        .all()
    );
    const nonPrimaryVersionIds = new Set(nonPrimaryVersionRows.map((v) => v.id));

    const allTracks = queryInChunks(foundIds, (chunk) =>
      deps.db
        .select()
        .from(tracks)
        .where(and(inArray(tracks.bookId, chunk), isNull(tracks.missingAt)))
        .orderBy(asc(tracks.trackIndex))
        .all()
    );

    const primaryTracksByBook = new Map<string, typeof allTracks>();
    const tracksByBookAndVersion = new Map<string, typeof allTracks>();
    for (const t of allTracks) {
      if (t.versionId) {
        const vk = `${t.bookId}:${t.versionId}`;
        const vList = tracksByBookAndVersion.get(vk) ?? [];
        vList.push(t);
        tracksByBookAndVersion.set(vk, vList);
      }
      if (!t.versionId || !nonPrimaryVersionIds.has(t.versionId)) {
        const list = primaryTracksByBook.get(t.bookId) ?? [];
        list.push(t);
        primaryTracksByBook.set(t.bookId, list);
      }
    }

    const existingRows = queryInChunks(foundIds, (chunk) =>
      deps.db
        .select()
        .from(progress)
        .where(and(eq(progress.userId, auth.userId), inArray(progress.bookId, chunk)))
        .all()
    );
    const existingByBook = new Map<string, Progress>();
    for (const row of existingRows) {
      existingByBook.set(row.bookId, row);
    }

    const nowIso = new Date().toISOString();
    const updatedRows: Progress[] = [];

    const tx = deps.sqlite.transaction(() => {
      for (const b of foundBooks) {
        const existing = existingByBook.get(b.id);
        const preferredTracks = existing?.preferredVersionId
          ? tracksByBookAndVersion.get(`${b.id}:${existing.preferredVersionId}`)
          : undefined;
        const bookTracks =
          preferredTracks && preferredTracks.length > 0
            ? preferredTracks
            : (primaryTracksByBook.get(b.id) ?? []);
        const lastTrack = bookTracks[bookTracks.length - 1];

        const parsedBatchFinishedAt =
          body.isFinished && body.finishedAt && Number.isFinite(Date.parse(body.finishedAt))
            ? new Date(Date.parse(body.finishedAt)).toISOString()
            : null;

        const nextRow: Progress = {
          userId: auth.userId,
          bookId: b.id,
          trackId: body.isFinished ? (lastTrack?.id ?? existing?.trackId ?? null) : null,
          preferredVersionId: existing?.preferredVersionId ?? null,
          positionSec: body.isFinished ? (lastTrack?.durationSec ?? b.durationSec ?? 0) : 0,
          isFinished: body.isFinished,
          finishedAt: body.isFinished
            ? (parsedBatchFinishedAt ?? existing?.finishedAt ?? nowIso)
            : null,
          creditDuration: body.isFinished,
          playbackRate: existing?.playbackRate ?? null,
          volumeBoostDb: existing?.volumeBoostDb ?? null,
          autoNormalizeEnabled: existing?.autoNormalizeEnabled ?? null,
          drcEnabled: existing?.drcEnabled ?? null,
          eqPreset: existing?.eqPreset ?? null,
          eqBands: existing?.eqBands ?? null,
          clientUpdatedAt: nowIso,
          serverUpdatedAt: nowIso,
        };

        if (existing) {
          deps.db
            .update(progress)
            .set({
              trackId: nextRow.trackId,
              positionSec: nextRow.positionSec,
              isFinished: nextRow.isFinished,
              finishedAt: nextRow.finishedAt,
              creditDuration: nextRow.creditDuration,
              clientUpdatedAt: nextRow.clientUpdatedAt,
              serverUpdatedAt: nextRow.serverUpdatedAt,
            })
            .where(and(eq(progress.userId, auth.userId), eq(progress.bookId, b.id)))
            .run();
        } else {
          deps.db.insert(progress).values(nextRow).run();
        }
        updatedRows.push(nextRow);
      }
    });
    tx();

    const progressOffsets = computeProgressTrackOffsets(deps.db, updatedRows);
    const serialized = updatedRows
      .map((r) => serializeProgress(r, progressOffsets.get(r.bookId) ?? 0))
      .filter((r): r is NonNullable<ReturnType<typeof serializeProgress>> => r !== null);

    for (const p of serialized) {
      deps.events.emitProgress(auth.userId, auth.sessionId, p);
    }

    return c.json({ updatedCount: serialized.length, items: serialized }, 200);
  });

  // 2. Batch Edit Metadata (Admin only)
  router.openapi(batchMetadataRoute, (c) => {
    const auth = c.get('auth');
    const body = c.req.valid('json');
    const uniqueIds = Array.from(new Set(body.bookIds));
    const fields = body.fields;

    const existingBooks = queryInChunks(uniqueIds, (chunk) =>
      deps.db.select().from(books).where(inArray(books.id, chunk)).all()
    );

    if (existingBooks.length === 0) {
      return c.json({ updatedCount: 0, sidecarsWritten: 0, items: [] }, 200);
    }

    const foundIds = existingBooks.map((b) => b.id);
    const existingRelMap = loadBookRelationsMap(deps.db, foundIds);
    const nowIso = new Date().toISOString();
    const siblingBookIds = new Set<string>();
    const deferredAuthorIds = new Set<string>();
    const deferredSeriesIds = new Set<string>();

    const tx = deps.sqlite.transaction(() => {
      for (const existing of existingBooks) {
        const existingRel = existingRelMap.get(existing.id);

        const currentAuthors =
          existingRel && existingRel.authors.length > 0
            ? existingRel.authors.map((a) => a.name)
            : splitNames(existing.author);
        const currentNarrators =
          existingRel && existingRel.narrators.length > 0
            ? existingRel.narrators.map((n) => n.name)
            : splitNames(existing.narrator);
        const currentSeries: SeriesEntryInput[] =
          existingRel && existingRel.seriesList.length > 0
            ? existingRel.seriesList.map((s) => ({ name: s.name, sequence: s.sequence }))
            : existing.series
              ? [{ name: existing.series, sequence: existing.seriesIndex }]
              : [];

        const nextAuthors = fields.authors
          ? applyStringListPatch(currentAuthors, fields.authors)
          : currentAuthors;
        const nextNarrators = fields.narrators
          ? applyStringListPatch(currentNarrators, fields.narrators)
          : currentNarrators;
        const nextSeries = fields.series
          ? applySeriesPatch(currentSeries, fields.series)
          : currentSeries;

        const nextGenres = fields.genres
          ? applyStringListPatch(parseStringListJson(existing.genresJson), fields.genres)
          : parseStringListJson(existing.genresJson);
        const nextTags = fields.tags
          ? applyStringListPatch(parseStringListJson(existing.tagsJson), fields.tags)
          : parseStringListJson(existing.tagsJson);

        let nextPublishedDate = existing.publishedDate;
        let nextPublishedYear = existing.publishedYear;
        if (fields.publishedDate !== undefined) {
          const parsed = parsePublishedDateString(fields.publishedDate);
          nextPublishedDate = parsed.publishedDate;
          if (fields.publishedYear === undefined && parsed.publishedYear !== null) {
            nextPublishedYear = parsed.publishedYear;
          }
        }
        if (fields.publishedYear !== undefined) {
          nextPublishedYear = fields.publishedYear;
        }

        const summaries = syncBookRelations(
          deps.db,
          existing.id,
          {
            authors: nextAuthors,
            narrators: nextNarrators,
            series: nextSeries,
          },
          nowIso,
          { updateEntityCasing: true, deferReconcile: true }
        );
        for (const sid of summaries.siblingBookIds) {
          siblingBookIds.add(sid);
        }
        for (const aid of summaries.touchedAuthorIds) deferredAuthorIds.add(aid);
        for (const sid of summaries.touchedSeriesIds) deferredSeriesIds.add(sid);

        deps.db
          .update(books)
          .set({
            author: summaries.authorSummary,
            narrator: summaries.narratorSummary,
            series: summaries.seriesSummary,
            seriesIndex: summaries.seriesIndexSummary,
            publisher: fields.publisher !== undefined ? fields.publisher : existing.publisher,
            publishedYear: nextPublishedYear,
            publishedDate: nextPublishedDate,
            genresJson: serializeStringListJson(nextGenres),
            tagsJson: serializeStringListJson(nextTags),
            language: fields.language !== undefined ? fields.language : existing.language,
            explicit: fields.explicit !== undefined ? fields.explicit : existing.explicit,
            abridged: fields.abridged !== undefined ? fields.abridged : existing.abridged,
            metadataUpdatedAt: nowIso,
            updatedAt: nowIso,
          })
          .where(eq(books.id, existing.id))
          .run();
      }

      cleanupOrphanedEntities(deps.db);
      reconcileDeferredBookRelations(deps.db, {
        authorIds: deferredAuthorIds,
        seriesIds: deferredSeriesIds,
        bookIds: foundIds,
      });
    });
    tx();

    const externalSiblingIds = Array.from(siblingBookIds).filter((sid) => !foundIds.includes(sid));
    if (externalSiblingIds.length > 0) {
      syncBookSidecars(deps, externalSiblingIds);
    }

    const updatedBooks = queryInChunks(foundIds, (chunk) =>
      deps.db.select().from(books).where(inArray(books.id, chunk)).all()
    );
    const updatedRelMap = loadBookRelationsMap(deps.db, foundIds);

    const existingById = new Map(existingBooks.map((b) => [b.id, b]));
    for (const updated of updatedBooks) {
      const before = existingById.get(updated.id);
      if (before) {
        recordBookDiff(deps.db, {
          before,
          after: updated,
          action: 'batch_edit',
          source: 'batch',
          actor: { userId: auth.userId, username: auth.username },
        });
      }
    }

    let sidecarsWritten = 0;
    if (body.writeSidecar) {
      for (const updated of updatedBooks) {
        const rel = updatedRelMap.get(updated.id);
        const rootDir = getBookRootDir(deps.db, deps.config, updated);
        const sidecarPath = resolveSidecarMetadataPath(rootDir, updated.relativePath);
        if (sidecarPath) {
          const ok = writeSidecarMetadata(sidecarPath, {
            title: updated.title,
            subtitle: updated.subtitle,
            author: updated.author,
            narrator: updated.narrator,
            series: updated.series,
            seriesIndex: updated.seriesIndex,
            seriesList: (rel?.seriesList ?? []).map((s) => ({
              name: s.name,
              sequence: s.sequence,
            })),
            publisher: updated.publisher,
            description: updated.description,
            publishedYear: updated.publishedYear,
            publishedDate: updated.publishedDate,
            genres: parseStringListJson(updated.genresJson),
            tags: parseStringListJson(updated.tagsJson),
            language: updated.language,
            asin: updated.asin,
            isbn: updated.isbn,
            explicit: updated.explicit,
            abridged: updated.abridged,
            matchedSource: updated.matchedSource,
            matchedMethod: updated.matchedMethod,
            matchedAt: updated.matchedAt,
          });
          if (ok) sidecarsWritten++;
        }
      }
    }

    const userProgressRows = queryInChunks(foundIds, (chunk) =>
      deps.db
        .select()
        .from(progress)
        .where(and(eq(progress.userId, auth.userId), inArray(progress.bookId, chunk)))
        .all()
    );
    const progressByBook = new Map<string, Progress>();
    for (const p of userProgressRows) progressByBook.set(p.bookId, p);

    deps.events.emitLibraryUpdated('book_updated');

    const orgStatusMap = evaluateBooksOrganizationStatus(deps.db, updatedBooks, updatedRelMap);
    const trackOffsets = computeProgressTrackOffsets(
      deps.db,
      updatedBooks.map((b) => progressByBook.get(b.id))
    );

    return c.json(
      {
        updatedCount: updatedBooks.length,
        sidecarsWritten,
        items: updatedBooks.map((b) =>
          serializeBookSummary(
            b,
            progressByBook.get(b.id),
            updatedRelMap.get(b.id),
            orgStatusMap.get(b.id) ?? null,
            undefined,
            { trackOffsetSec: trackOffsets.get(b.id) ?? 0 }
          )
        ),
      },
      200
    );
  });

  // 3. Batch Manual Match (Mark as Manually Verified / Clear Match Status) - Admin only
  router.openapi(batchManualMatchRoute, (c) => {
    const auth = c.get('auth');
    const body = c.req.valid('json');
    const uniqueIds = Array.from(new Set(body.bookIds));

    const existingBooks = queryInChunks(uniqueIds, (chunk) =>
      deps.db
        .select()
        .from(books)
        .where(and(inArray(books.id, chunk), isNull(books.missingAt), isNull(books.trashedAt)))
        .all()
    );

    if (existingBooks.length === 0) {
      return c.json({ updatedCount: 0, skippedCount: 0, sidecarsWritten: 0, items: [] }, 200);
    }

    const toUpdate = existingBooks.filter((book) => {
      const isMatched = Boolean(book.matchedAt || book.matchedSource);
      const isManual = book.matchedSource === 'manual';
      const isProviderMatched = isMatched && !isManual;

      if (body.action === 'mark') {
        if (!isMatched) return true;
        if (isManual) return false;
        return body.includeProviderMatched && isProviderMatched;
      }

      // action === 'clear'
      if (!isMatched) return false;
      if (isManual) return true;
      return body.includeProviderMatched && isProviderMatched;
    });

    const skippedCount = existingBooks.length - toUpdate.length;
    if (toUpdate.length === 0) {
      return c.json({ updatedCount: 0, skippedCount, sidecarsWritten: 0, items: [] }, 200);
    }

    const updateIds = toUpdate.map((b) => b.id);
    const nowIso = new Date().toISOString();

    const tx = deps.sqlite.transaction(() => {
      const nextValues =
        body.action === 'mark'
          ? {
              matchedSource: 'manual',
              matchedMethod: 'manual',
              matchedAt: nowIso,
              metadataUpdatedAt: nowIso,
              updatedAt: nowIso,
            }
          : {
              matchedSource: null,
              matchedMethod: null,
              matchedAt: null,
              metadataUpdatedAt: nowIso,
              updatedAt: nowIso,
            };

      for (const chunk of chunkArray(updateIds)) {
        deps.db.update(books).set(nextValues).where(inArray(books.id, chunk)).run();
      }
    });
    tx();

    const updatedBooks = queryInChunks(updateIds, (chunk) =>
      deps.db.select().from(books).where(inArray(books.id, chunk)).all()
    );
    const updatedRelMap = loadBookRelationsMap(deps.db, updateIds);

    const existingById = new Map(toUpdate.map((b) => [b.id, b]));
    const historySummary =
      body.action === 'mark' ? 'Marked book as manually verified' : 'Cleared metadata match';

    for (const updated of updatedBooks) {
      const before = existingById.get(updated.id);
      if (before) {
        recordBookDiff(deps.db, {
          before,
          after: updated,
          action: 'batch_edit',
          source: 'batch',
          summary: historySummary,
          actor: { userId: auth.userId, username: auth.username },
        });
      }
    }

    let sidecarsWritten = 0;
    if (body.writeSidecar) {
      for (const updated of updatedBooks) {
        const rel = updatedRelMap.get(updated.id);
        const rootDir = getBookRootDir(deps.db, deps.config, updated);
        const sidecarPath = resolveSidecarMetadataPath(rootDir, updated.relativePath);
        if (!sidecarPath) continue;
        // On clear, only update an existing sidecar (avoid creating new sidecars just to clear match)
        if (body.action === 'clear' && !existsSync(sidecarPath)) continue;

        const ok = writeSidecarMetadata(sidecarPath, {
          title: updated.title,
          subtitle: updated.subtitle,
          author: updated.author,
          narrator: updated.narrator,
          series: updated.series,
          seriesIndex: updated.seriesIndex,
          seriesList: (rel?.seriesList ?? []).map((s) => ({
            name: s.name,
            sequence: s.sequence,
          })),
          publisher: updated.publisher,
          description: updated.description,
          publishedYear: updated.publishedYear,
          publishedDate: updated.publishedDate,
          genres: parseStringListJson(updated.genresJson),
          tags: parseStringListJson(updated.tagsJson),
          language: updated.language,
          asin: updated.asin,
          isbn: updated.isbn,
          explicit: updated.explicit,
          abridged: updated.abridged,
          matchedSource: updated.matchedSource,
          matchedMethod: updated.matchedMethod,
          matchedAt: updated.matchedAt,
        });
        if (ok) sidecarsWritten++;
      }
    }

    const userProgressRows = queryInChunks(updateIds, (chunk) =>
      deps.db
        .select()
        .from(progress)
        .where(and(eq(progress.userId, auth.userId), inArray(progress.bookId, chunk)))
        .all()
    );
    const progressByBook = new Map<string, Progress>();
    for (const p of userProgressRows) progressByBook.set(p.bookId, p);

    deps.events.emitLibraryUpdated('book_updated');

    const orgStatusMap = evaluateBooksOrganizationStatus(deps.db, updatedBooks, updatedRelMap);
    const trackOffsets = computeProgressTrackOffsets(
      deps.db,
      updatedBooks.map((b) => progressByBook.get(b.id))
    );

    return c.json(
      {
        updatedCount: updatedBooks.length,
        skippedCount,
        sidecarsWritten,
        items: updatedBooks.map((b) =>
          serializeBookSummary(
            b,
            progressByBook.get(b.id),
            updatedRelMap.get(b.id),
            orgStatusMap.get(b.id) ?? null,
            undefined,
            { trackOffsetSec: trackOffsets.get(b.id) ?? 0 }
          )
        ),
      },
      200
    );
  });
}

import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import {
  bookHistory,
  bookPathHistory,
  books,
  chapters,
  libraries,
  progress,
  tracks,
} from '../db/schema';
import {
  getBookHistoryEnabled,
  getWriteSidecarCover,
  getWriteSidecarMetadata,
} from '../lib/app-settings';
import { type MappedTrackChapter, mapBookChaptersToTracks } from '../lib/chapters';
import { tolerateOptionalJsonBody } from '../middleware/optional-json-body';
import {
  archiveBookCover,
  cleanupBookCoverHistory,
  hasArchivedBookCover,
  resolveArchivedBookCoverPath,
} from '../lib/cover-history';
import { extractCoverPaletteJsonFromFile } from '../lib/cover-palette';
import { invalidateCoverThumbnail } from '../lib/cover-thumbs';
import { generateId } from '../lib/crypto';
import { inspectImageFile } from '../lib/image-info';
import { normalizeStringList, serializeStringListJson } from '../lib/metadata-utils';
import { resolveCoverPath } from '../lib/path-safety';
import { toCoverHashToken } from '../lib/serializers';
import {
  deleteSidecarCover,
  resolveSidecarMetadataPath,
  writeSidecarChaptersAsync,
  writeSidecarCoverAsync,
} from '../lib/sidecar';
import { requireAdmin } from '../middleware/auth';
import { listBookVersions, pickBookVersion } from '../services/book-versions';
import {
  type BookChapterSnapshot,
  type BookHistoryChange,
  chaptersSnapshotsEqual,
  clearBookHistory,
  diffBookSnapshots,
  getBookHistoryPage,
  parseBookHistoryChanges,
  REVERTIBLE_BOOK_FIELDS,
  recordBookHistory,
  snapshotBook,
  snapshotBookChapters,
} from '../services/book-history';
import { getBookRootDir } from '../services/libraries';
import { evaluateBooksOrganizationStatus } from '../services/organizer';
import {
  cleanupOrphanedEntities,
  loadBookRelationsMap,
  splitNames,
  syncBookRelations,
} from '../services/relations';
import type { AppDependencies, HonoEnv } from '../types';
import { serializeBookSummary } from '../lib/serializers';
import { syncBookSidecars } from '../services/sidecar-sync';
import {
  BookHistoryResponseSchema,
  BookPathHistoryResponseSchema,
  BookSummarySchema,
  ErrorSchema,
  RevertBookHistorySchema,
} from './schemas';

const getBookHistoryRoute = createRoute({
  method: 'get',
  path: '/{id}/history',
  tags: ['Books'],
  summary: 'List change history for a book (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({ id: z.string().uuid() }),
    query: z.object({
      limit: z.coerce.number().int().min(1).max(200).optional().default(50),
      offset: z.coerce.number().int().min(0).optional().default(0),
    }),
  },
  responses: {
    200: {
      description: 'Book change history',
      content: { 'application/json': { schema: BookHistoryResponseSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorSchema } } },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getBookPathHistoryRoute = createRoute({
  method: 'get',
  path: '/{id}/path-history',
  tags: ['Books'],
  summary: 'List path and filename organization history for a book (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({ id: z.string().uuid() }),
  },
  responses: {
    200: {
      description: 'Book path and filename history',
      content: { 'application/json': { schema: BookPathHistoryResponseSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorSchema } } },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getBookHistoryCoverRoute = createRoute({
  method: 'get',
  path: '/{id}/history/covers/{hash}',
  tags: ['Books'],
  summary: 'Get an archived cover image from book change history (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
      hash: z.string().regex(/^[a-f0-9]{8,64}$/i),
    }),
  },
  responses: {
    200: {
      description: 'Archived cover image',
      content: { 'image/jpeg': { schema: z.string().openapi({ format: 'binary' }) } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorSchema } } },
    404: { description: 'Not found', content: { 'application/json': { schema: ErrorSchema } } },
  },
});

const clearBookHistoryRoute = createRoute({
  method: 'delete',
  path: '/{id}/history',
  tags: ['Books'],
  summary: 'Clear change history for a book (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({ id: z.string().uuid() }),
  },
  responses: {
    200: {
      description: 'Book history cleared',
      content: {
        'application/json': {
          schema: z.object({ deletedCount: z.number().int().nonnegative() }),
        },
      },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorSchema } } },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const revertBookHistoryRoute = createRoute({
  method: 'post',
  path: '/{id}/history/{entryId}/revert',
  tags: ['Books'],
  summary: 'Revert metadata fields from a book history entry (admin only)',
  security: [{ BearerAuth: [] }],
  middleware: [tolerateOptionalJsonBody] as const,
  request: {
    params: z.object({
      id: z.string().uuid(),
      entryId: z.string().uuid(),
    }),
    body: {
      content: { 'application/json': { schema: RevertBookHistorySchema } },
      required: false,
    },
  },
  responses: {
    200: {
      description: 'Book metadata reverted',
      content: {
        'application/json': {
          schema: z.object({
            book: BookSummarySchema,
            revertedFields: z.array(z.string()),
            sidecarWritten: z.boolean(),
          }),
        },
      },
    },
    400: {
      description: 'Invalid revert request',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorSchema } } },
    404: { description: 'Not found', content: { 'application/json': { schema: ErrorSchema } } },
    409: {
      description: 'Conflicting job or mutation in progress for this book',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function registerBookHistoryRoutes(
  router: OpenAPIHono<HonoEnv>,
  deps: AppDependencies
): void {
  router.use('/:id/history', requireAdmin);
  router.use('/:id/history/*', requireAdmin);
  router.use('/:id/path-history', requireAdmin);

  router.openapi(getBookHistoryRoute, (c) => {
    const { id } = c.req.valid('param');
    const { limit, offset } = c.req.valid('query');
    const existing = deps.db.select({ id: books.id }).from(books).where(eq(books.id, id)).get();
    if (!existing) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const { entries, total } = getBookHistoryPage(deps.db, id, limit, offset);
    const parsedEntries = entries.map((row) => ({
      row,
      changes: parseBookHistoryChanges(row.changesJson),
    }));

    // Resolve libraryId UUIDs to human-readable library names
    const referencedLibraryIds = new Set<string>();
    for (const { changes } of parsedEntries) {
      for (const ch of changes) {
        if (ch.field !== 'libraryId') continue;
        if (typeof ch.before === 'string' && ch.before) referencedLibraryIds.add(ch.before);
        if (typeof ch.after === 'string' && ch.after) referencedLibraryIds.add(ch.after);
      }
    }
    const libraryNameById = new Map<string, string>();
    if (referencedLibraryIds.size > 0) {
      const libRows = deps.db
        .select({ id: libraries.id, name: libraries.name })
        .from(libraries)
        .where(inArray(libraries.id, Array.from(referencedLibraryIds)))
        .all();
      for (const lib of libRows) {
        libraryNameById.set(lib.id, lib.name);
      }
    }

    return c.json(
      {
        enabled: getBookHistoryEnabled(deps.db),
        entries: parsedEntries.map(({ row, changes }) => {
          const resolvedSummary = row.summary;
          const resolvedChanges = changes.map((ch) => {
            if (ch.field === 'coverHash') {
              return {
                ...ch,
                revertible:
                  ch.before === null || hasArchivedBookCover(deps.config.coversDir, id, ch.before),
              };
            }
            if (ch.field !== 'libraryId') return ch;
            return {
              ...ch,
              before:
                typeof ch.before === 'string'
                  ? (libraryNameById.get(ch.before) ?? ch.before)
                  : ch.before,
              after:
                typeof ch.after === 'string'
                  ? (libraryNameById.get(ch.after) ?? ch.after)
                  : ch.after,
            };
          });

          return {
            id: row.id,
            bookId: row.bookId,
            action: row.action,
            source: row.source,
            summary: resolvedSummary,
            changes: resolvedChanges,
            actorUserId: row.actorUserId,
            actorUsername: row.actorUsername,
            scanRunId: row.scanRunId ?? null,
            createdAt: row.createdAt,
          };
        }),
        total,
        limit,
        offset,
      },
      200
    );
  });

  router.openapi(getBookHistoryCoverRoute, async (c) => {
    const { id, hash } = c.req.valid('param');
    const archivedPath = resolveArchivedBookCoverPath(deps.config.coversDir, id, hash);
    if (!archivedPath) {
      return c.json({ error: 'Archived cover not found' }, 404);
    }
    const file = Bun.file(archivedPath);
    if (!(await file.exists())) {
      return c.json({ error: 'Archived cover not found' }, 404);
    }
    return new Response(file, {
      status: 200,
      headers: {
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'private, max-age=31536000, immutable',
      },
    });
  });

  router.openapi(clearBookHistoryRoute, (c) => {
    const { id } = c.req.valid('param');
    const existing = deps.db.select({ id: books.id }).from(books).where(eq(books.id, id)).get();
    if (!existing) {
      return c.json({ error: 'Book not found' }, 404);
    }
    const deletedCount = clearBookHistory(deps.db, id);
    cleanupBookCoverHistory(deps.config.coversDir, id);
    return c.json({ deletedCount }, 200);
  });

  router.openapi(revertBookHistoryRoute, async (c) => {
    const auth = c.get('auth');
    const { id, entryId } = c.req.valid('param');
    const body = c.req.valid('json');
    const fieldsFilter = body?.fields;
    const writeSidecar = body?.writeSidecar ?? true;

    const existing = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!existing) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const entry = deps.db
      .select()
      .from(bookHistory)
      .where(and(eq(bookHistory.id, entryId), eq(bookHistory.bookId, id)))
      .get();
    if (!entry) {
      return c.json({ error: 'History entry not found' }, 404);
    }

    const allChanges = parseBookHistoryChanges(entry.changesJson);
    const requestedSet = fieldsFilter && fieldsFilter.length > 0 ? new Set(fieldsFilter) : null;
    const isChangeRevertible = (ch: BookHistoryChange): boolean => {
      if (!REVERTIBLE_BOOK_FIELDS.has(ch.field)) return false;
      if (ch.field === 'coverHash') {
        return ch.before === null || hasArchivedBookCover(deps.config.coversDir, id, ch.before);
      }
      return ch.revertible;
    };
    const targetChanges = allChanges.filter(
      (ch) => isChangeRevertible(ch) && (!requestedSet || requestedSet.has(ch.field))
    );

    if (targetChanges.length === 0) {
      return c.json({ error: 'No revertible metadata fields selected' }, 400);
    }

    const patch: Partial<typeof books.$inferInsert> = {};
    const existingRel = loadBookRelationsMap(deps.db, [id]).get(id);
    let nextAuthors = existingRel?.authors.map((a) => a.name) ?? splitNames(existing.author);
    let nextNarrators = existingRel?.narrators.map((n) => n.name) ?? splitNames(existing.narrator);
    let nextSeries = (existingRel?.seriesList ?? []).map((s) => ({
      name: s.name,
      sequence: s.sequence,
    }));
    let relationsTouched = false;
    let chaptersRevertTarget: Array<{ title: string; startSec: number; endSec?: number }> | null =
      null;
    let coverRevertTarget: { apply: boolean; beforeHash: string | null } = {
      apply: false,
      beforeHash: null,
    };
    const revertedFields: string[] = [];

    for (const ch of targetChanges) {
      const val = ch.before;
      revertedFields.push(ch.field);
      switch (ch.field) {
        case 'title':
          if (typeof val === 'string' && val.trim().length > 0) patch.title = val;
          break;
        case 'subtitle':
          patch.subtitle = typeof val === 'string' ? val : null;
          break;
        case 'author':
          nextAuthors = typeof val === 'string' ? splitNames(val) : [];
          relationsTouched = true;
          break;
        case 'narrator':
          nextNarrators = typeof val === 'string' ? splitNames(val) : [];
          relationsTouched = true;
          break;
        case 'series': {
          const seriesName = typeof val === 'string' ? val.trim() : '';
          if (!seriesName) {
            nextSeries = [];
          } else {
            const seq = nextSeries[0]?.sequence ?? existing.seriesIndex ?? null;
            nextSeries = [{ name: seriesName, sequence: seq }];
          }
          relationsTouched = true;
          break;
        }
        case 'seriesIndex': {
          const seq = typeof val === 'string' && val.trim().length > 0 ? val.trim() : null;
          if (nextSeries.length > 0 && nextSeries[0]) {
            nextSeries = [{ name: nextSeries[0].name, sequence: seq }, ...nextSeries.slice(1)];
            relationsTouched = true;
          } else {
            patch.seriesIndex = seq;
          }
          break;
        }
        case 'publisher':
          patch.publisher = typeof val === 'string' ? val : null;
          break;
        case 'description':
          patch.description = typeof val === 'string' ? val : null;
          break;
        case 'publishedYear':
          patch.publishedYear = typeof val === 'number' ? val : null;
          break;
        case 'publishedDate':
          patch.publishedDate = typeof val === 'string' ? val : null;
          break;
        case 'genres':
          patch.genresJson = serializeStringListJson(
            Array.isArray(val)
              ? normalizeStringList(val.filter((v): v is string => typeof v === 'string'))
              : []
          );
          break;
        case 'tags':
          patch.tagsJson = serializeStringListJson(
            Array.isArray(val)
              ? normalizeStringList(val.filter((v): v is string => typeof v === 'string'))
              : []
          );
          break;
        case 'language':
          patch.language = typeof val === 'string' ? val : null;
          break;
        case 'asin':
          patch.asin = typeof val === 'string' ? val : null;
          break;
        case 'isbn':
          patch.isbn = typeof val === 'string' ? val : null;
          break;
        case 'explicit':
          patch.explicit = Boolean(val);
          break;
        case 'abridged':
          patch.abridged = Boolean(val);
          break;
        case 'dramatized':
          patch.dramatized = Boolean(val);
          break;
        case 'chapters': {
          const list = Array.isArray(val) ? val : [];
          chaptersRevertTarget = list
            .filter(
              (item): item is { title?: unknown; startSec?: unknown; endSec?: unknown } =>
                Boolean(item) && typeof item === 'object'
            )
            .map((item) => ({
              title: typeof item.title === 'string' ? item.title : 'Untitled Chapter',
              startSec:
                typeof item.startSec === 'number' && Number.isFinite(item.startSec)
                  ? Math.max(0, item.startSec)
                  : 0,
              endSec:
                typeof item.endSec === 'number' && Number.isFinite(item.endSec)
                  ? Math.max(0, item.endSec)
                  : undefined,
            }));
          break;
        }
        case 'coverHash': {
          coverRevertTarget = {
            apply: true,
            beforeHash: typeof val === 'string' && val.length > 0 ? val : null,
          };
          break;
        }
      }
    }

    let beforeChapters: BookChapterSnapshot[] | null = null;
    let revertedNormalizedChapters: BookChapterSnapshot[] | null = null;
    let mappedChaptersToInsert: ReturnType<typeof mapBookChaptersToTracks>['mapped'] | null = null;
    let replaceChapterTrackIds: string[] = [];

    if (chaptersRevertTarget !== null) {
      const allBookTracks = deps.db
        .select()
        .from(tracks)
        .where(and(eq(tracks.bookId, id), isNull(tracks.missingAt)))
        .orderBy(asc(tracks.trackIndex))
        .all();
      if (allBookTracks.length === 0) {
        return c.json({ error: 'Book has no active audio tracks to restore chapters' }, 400);
      }
      const activeVersions = listBookVersions(deps.db, id, { includeTrashed: false });
      const primaryVersion = pickBookVersion(activeVersions, {});
      const primaryVersionTracks = primaryVersion
        ? allBookTracks.filter((t) => t.versionId === primaryVersion.id)
        : [];
      const primaryTracks = primaryVersionTracks.length > 0 ? primaryVersionTracks : allBookTracks;

      const existingChapters = deps.db.select().from(chapters).where(eq(chapters.bookId, id)).all();
      beforeChapters = snapshotBookChapters(primaryTracks, existingChapters);
      const result = mapBookChaptersToTracks(
        chaptersRevertTarget,
        primaryTracks.map((t) => ({ id: t.id, durationSec: t.durationSec }))
      );
      const allMapped: MappedTrackChapter[] = [...result.mapped];
      const activeAltTrackIds: string[] = [];
      if (primaryVersion) {
        for (const ver of activeVersions) {
          if (ver.id === primaryVersion.id) continue;
          const verTracks = allBookTracks.filter((t) => t.versionId === ver.id);
          if (verTracks.length === 0) continue;
          activeAltTrackIds.push(...verTracks.map((t) => t.id));
          const altResult = mapBookChaptersToTracks(
            chaptersRevertTarget,
            verTracks.map((t) => ({ id: t.id, durationSec: t.durationSec }))
          );
          allMapped.push(...altResult.mapped);
        }
      }
      replaceChapterTrackIds = Array.from(
        new Set([...primaryTracks.map((t) => t.id), ...activeAltTrackIds])
      );
      mappedChaptersToInsert = allMapped;
      revertedNormalizedChapters = result.normalizedBookChapters;
    }

    let coverSidecarWritten = false;
    const lock = deps.batchJobs.tryAcquireSyncMutation({
      kind: 'book_history_revert',
      bookId: existing.id,
      libraryId: existing.libraryId,
    });
    if (!lock.ok) {
      return c.json({ error: lock.reason }, 409);
    }

    try {
      if (coverRevertTarget.apply) {
        const historyEnabled = getBookHistoryEnabled(deps.db);
        if (historyEnabled) {
          archiveBookCover(deps.config.coversDir, id, existing.coverPath, existing.coverHash);
        }

        if (coverRevertTarget.beforeHash) {
          const archivedPath = resolveArchivedBookCoverPath(
            deps.config.coversDir,
            id,
            coverRevertTarget.beforeHash
          );
          if (!archivedPath || !existsSync(archivedPath)) {
            return c.json({ error: 'Previous cover image is no longer archived' }, 400);
          }
          const coverFilename = `${id}.jpg`;
          const cachedDestPath = join(deps.config.coversDir, coverFilename);
          mkdirSync(dirname(cachedDestPath), { recursive: true });
          copyFileSync(archivedPath, cachedDestPath);
          invalidateCoverThumbnail(deps.config.coversDir, id);

          const cachedMeta = inspectImageFile(cachedDestPath);
          const restoredHash = toCoverHashToken(cachedMeta?.sha256) ?? coverRevertTarget.beforeHash;
          patch.coverPath = coverFilename;
          patch.coverMime = cachedMeta?.mimeType ?? 'image/jpeg';
          patch.coverHash = restoredHash;
          patch.coverPaletteJson = await extractCoverPaletteJsonFromFile(cachedDestPath);

          if (writeSidecar && getWriteSidecarCover(deps.db)) {
            const bookRootDir = getBookRootDir(deps.db, deps.config, existing);
            coverSidecarWritten =
              (await writeSidecarCoverAsync(
                bookRootDir,
                existing.relativePath,
                '.jpg',
                readFileSync(cachedDestPath),
                cachedDestPath
              )) !== null;
          }
        } else {
          const existingCoverPath = resolveCoverPath(deps.config.coversDir, existing.coverPath);
          if (existingCoverPath && existsSync(existingCoverPath)) {
            rmSync(existingCoverPath, { force: true });
          }
          if (writeSidecar && getWriteSidecarCover(deps.db)) {
            const bookRootDir = getBookRootDir(deps.db, deps.config, existing);
            deleteSidecarCover(bookRootDir, existing.relativePath);
          }
          invalidateCoverThumbnail(deps.config.coversDir, id);
          patch.coverPath = null;
          patch.coverMime = null;
          patch.coverHash = null;
          patch.coverPaletteJson = null;
        }
      }

      const nowIso = new Date().toISOString();
      let siblingBookIds: string[] = [];
      const tx = deps.sqlite.transaction(() => {
        if (relationsTouched) {
          const summaries = syncBookRelations(
            deps.db,
            id,
            {
              authors: nextAuthors,
              narrators: nextNarrators,
              series: nextSeries,
            },
            nowIso,
            { updateEntityCasing: true }
          );
          siblingBookIds = summaries.siblingBookIds;
          patch.author = summaries.authorSummary;
          patch.narrator = summaries.narratorSummary;
          patch.series = summaries.seriesSummary;
          patch.seriesIndex = summaries.seriesIndexSummary;
        }

        if (mappedChaptersToInsert !== null) {
          if (replaceChapterTrackIds.length > 0) {
            deps.db
              .delete(chapters)
              .where(
                and(eq(chapters.bookId, id), inArray(chapters.trackId, replaceChapterTrackIds))
              )
              .run();
          }
          for (const ch of mappedChaptersToInsert) {
            deps.db
              .insert(chapters)
              .values({
                id: generateId(),
                bookId: id,
                trackId: ch.trackId,
                chapterIndex: ch.chapterIndex,
                title: ch.title,
                startSec: ch.startSec,
                endSec: ch.endSec,
              })
              .run();
          }
          patch.chaptersUpdatedAt = nowIso;
        }

        if (coverRevertTarget.apply) {
          patch.coverUpdatedAt = nowIso;
        }
        const revertedOnlyCoverOrChapters =
          !relationsTouched &&
          Object.keys(patch).every((k) =>
            [
              'coverPath',
              'coverMime',
              'coverHash',
              'coverPaletteJson',
              'coverUpdatedAt',
              'chaptersUpdatedAt',
            ].includes(k)
          );
        if (!revertedOnlyCoverOrChapters) {
          patch.metadataUpdatedAt = nowIso;
        }

        patch.updatedAt = nowIso;
        deps.db.update(books).set(patch).where(eq(books.id, id)).run();
        if (relationsTouched) {
          cleanupOrphanedEntities(deps.db);
        }
      });
      tx();

      if (siblingBookIds.length > 0) {
        await syncBookSidecars(deps, siblingBookIds);
      }

      if (revertedNormalizedChapters !== null) {
        deps.batchJobs.clearSilenceDetectResultsForBook(id);
      }

      const updatedBook = deps.db.select().from(books).where(eq(books.id, id)).get()!;
      const revertChanges = diffBookSnapshots(snapshotBook(existing), snapshotBook(updatedBook));
      if (
        beforeChapters !== null &&
        revertedNormalizedChapters !== null &&
        !chaptersSnapshotsEqual(beforeChapters, revertedNormalizedChapters)
      ) {
        revertChanges.push({
          field: 'chapters',
          before: beforeChapters,
          after: revertedNormalizedChapters,
          revertible: true,
        });
      }
      recordBookHistory(deps.db, {
        bookId: id,
        action: 'revert',
        source: 'revert',
        changes: revertChanges,
        actor: { userId: auth.userId, username: auth.username },
      });

      const updatedRel = loadBookRelationsMap(deps.db, [id]).get(id);
      let sidecarWritten = coverSidecarWritten;
      if (writeSidecar && getWriteSidecarMetadata(deps.db)) {
        sidecarWritten = (await syncBookSidecars(deps, [id])) > 0 || sidecarWritten;
        if (revertedNormalizedChapters !== null) {
          const bookRootDir = getBookRootDir(deps.db, deps.config, updatedBook);
          const sidecarPath = resolveSidecarMetadataPath(bookRootDir, updatedBook.relativePath);
          if (sidecarPath) {
            const chaptersSidecarWritten = await writeSidecarChaptersAsync(
              sidecarPath,
              revertedNormalizedChapters
            );
            sidecarWritten = sidecarWritten || chaptersSidecarWritten;
          }
        }
      }

      const userProgress = deps.db
        .select()
        .from(progress)
        .where(and(eq(progress.userId, auth.userId), eq(progress.bookId, id)))
        .get();

      deps.events.emitLibraryUpdated('book_updated', id);
      if (coverRevertTarget.apply) {
        deps.events.emitLibraryUpdated('cover_updated', id);
      }

      const orgStatusMap = evaluateBooksOrganizationStatus(
        deps.db,
        [updatedBook],
        updatedRel ? new Map([[updatedBook.id, updatedRel]]) : undefined
      );

      return c.json(
        {
          book: serializeBookSummary(
            updatedBook,
            userProgress,
            updatedRel,
            orgStatusMap.get(updatedBook.id) ?? null
          ),
          revertedFields,
          sidecarWritten,
        },
        200
      );
    } finally {
      lock.release();
    }
  });

  router.openapi(getBookPathHistoryRoute, (c) => {
    const { id } = c.req.valid('param');
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const currentTracks = deps.db
      .select({
        relativePath: tracks.relativePath,
        filename: tracks.filename,
      })
      .from(tracks)
      .where(eq(tracks.bookId, id))
      .orderBy(asc(tracks.trackIndex), asc(tracks.filename))
      .all();

    const pathRows = deps.db
      .select()
      .from(bookPathHistory)
      .where(eq(bookPathHistory.bookId, id))
      .orderBy(desc(bookPathHistory.createdAt), desc(bookPathHistory.id))
      .all();

    const entries: Array<{
      id: string;
      action: string;
      previousRelativePath: string | null;
      newRelativePath: string;
      trackChanges: Array<{ before: string; after: string }>;
      actorUsername: string | null;
      createdAt: string;
    }> = [];

    for (const row of pathRows) {
      let trackChanges: Array<{ before: string; after: string }> = [];
      try {
        const parsed: unknown = JSON.parse(row.trackChangesJson);
        if (Array.isArray(parsed)) {
          trackChanges = parsed.filter(
            (item): item is { before: string; after: string } =>
              Boolean(item) &&
              typeof item === 'object' &&
              typeof (item as Record<string, unknown>).before === 'string' &&
              typeof (item as Record<string, unknown>).after === 'string'
          );
        }
      } catch {
        trackChanges = [];
      }

      entries.push({
        id: row.id,
        action: row.action,
        previousRelativePath: row.previousRelativePath,
        newRelativePath: row.newRelativePath,
        trackChanges,
        actorUsername: row.actorUsername,
        createdAt: row.createdAt,
      });
    }

    return c.json(
      {
        currentRelativePath: book.relativePath,
        currentTracks,
        entries,
      },
      200
    );
  });
}

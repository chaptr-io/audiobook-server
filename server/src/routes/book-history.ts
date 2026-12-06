import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import {
  bookHistory,
  bookPathHistory,
  books,
  chapters,
  libraries,
  progress,
  scanRunItems,
  tracks,
} from '../db/schema';
import { getBookHistoryEnabled } from '../lib/app-settings';
import { mapBookChaptersToTracks } from '../lib/chapters';
import { generateId } from '../lib/crypto';
import {
  normalizeStringList,
  parseStringListJson,
  serializeStringListJson,
} from '../lib/metadata-utils';
import {
  resolveSidecarMetadataPath,
  writeSidecarChapters,
  writeSidecarMetadata,
} from '../lib/sidecar';
import { requireAdmin } from '../middleware/auth';
import {
  type BookChapterSnapshot,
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
import { serializeBookSummary } from './books';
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

    // Backfill clear scan details for legacy scan_update entries that recorded empty changes
    const legacyScanRunIds = Array.from(
      new Set(
        parsedEntries
          .filter(
            ({ row, changes }) =>
              row.action === 'scan_update' && changes.length === 0 && Boolean(row.scanRunId)
          )
          .map(({ row }) => row.scanRunId as string)
      )
    );
    const scanReasonsByRunId = new Map<string, string[]>();
    if (legacyScanRunIds.length > 0) {
      const scanRows = deps.db
        .select({
          scanRunId: scanRunItems.scanRunId,
          reasonsJson: scanRunItems.reasonsJson,
        })
        .from(scanRunItems)
        .where(and(eq(scanRunItems.bookId, id), inArray(scanRunItems.scanRunId, legacyScanRunIds)))
        .all();
      for (const scanRow of scanRows) {
        const reasons = parseStringListJson(scanRow.reasonsJson);
        if (reasons.length > 0) {
          scanReasonsByRunId.set(scanRow.scanRunId, reasons);
        }
      }
    }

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
          let resolvedSummary = row.summary;
          let resolvedChanges = changes.map((ch) => {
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

          if (row.action === 'scan_update' && resolvedChanges.length === 0) {
            const legacyReasons = row.scanRunId ? scanReasonsByRunId.get(row.scanRunId) : undefined;
            if (legacyReasons && legacyReasons.length > 0) {
              resolvedSummary = `Scanner updated book: ${legacyReasons.join(', ')}`;
              resolvedChanges = [
                {
                  field: 'scanReasons',
                  before: null,
                  after: legacyReasons,
                  revertible: false,
                },
              ];
            } else if (resolvedSummary === 'Updated book') {
              resolvedSummary = 'Scanner refreshed book files (no metadata changes recorded)';
            }
          }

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

  router.openapi(clearBookHistoryRoute, (c) => {
    const { id } = c.req.valid('param');
    const existing = deps.db.select({ id: books.id }).from(books).where(eq(books.id, id)).get();
    if (!existing) {
      return c.json({ error: 'Book not found' }, 404);
    }
    const deletedCount = clearBookHistory(deps.db, id);
    return c.json({ deletedCount }, 200);
  });

  router.openapi(revertBookHistoryRoute, async (c) => {
    const auth = c.get('auth');
    const { id, entryId } = c.req.valid('param');
    let fieldsFilter: string[] | undefined;
    let writeSidecar = true;
    const contentType = c.req.header('content-type') ?? '';
    if (contentType.includes('application/json')) {
      try {
        const raw = (await c.req.json()) as { fields?: string[]; writeSidecar?: boolean };
        if (Array.isArray(raw.fields)) fieldsFilter = raw.fields;
        if (typeof raw.writeSidecar === 'boolean') writeSidecar = raw.writeSidecar;
      } catch {
        // empty body is fine
      }
    }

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
    const targetChanges = allChanges.filter(
      (ch) =>
        ch.revertible &&
        REVERTIBLE_BOOK_FIELDS.has(ch.field) &&
        (!requestedSet || requestedSet.has(ch.field))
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
        case 'organizePathPinned':
          patch.organizePathPinned = Boolean(val);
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
      }
    }

    let beforeChapters: BookChapterSnapshot[] | null = null;
    let revertedNormalizedChapters: BookChapterSnapshot[] | null = null;
    let mappedChaptersToInsert: ReturnType<typeof mapBookChaptersToTracks>['mapped'] | null = null;

    if (chaptersRevertTarget !== null) {
      const bookTracks = deps.db
        .select()
        .from(tracks)
        .where(and(eq(tracks.bookId, id), isNull(tracks.missingAt)))
        .orderBy(asc(tracks.trackIndex))
        .all();
      if (bookTracks.length === 0) {
        return c.json({ error: 'Book has no active audio tracks to restore chapters' }, 400);
      }
      const existingChapters = deps.db.select().from(chapters).where(eq(chapters.bookId, id)).all();
      beforeChapters = snapshotBookChapters(bookTracks, existingChapters);
      const result = mapBookChaptersToTracks(
        chaptersRevertTarget,
        bookTracks.map((t) => ({ id: t.id, durationSec: t.durationSec }))
      );
      mappedChaptersToInsert = result.mapped;
      revertedNormalizedChapters = result.normalizedBookChapters;
    }

    const nowIso = new Date().toISOString();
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
        patch.author = summaries.authorSummary;
        patch.narrator = summaries.narratorSummary;
        patch.series = summaries.seriesSummary;
        patch.seriesIndex = summaries.seriesIndexSummary;
      }

      if (mappedChaptersToInsert !== null) {
        deps.db.delete(chapters).where(eq(chapters.bookId, id)).run();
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
      }

      patch.updatedAt = nowIso;
      deps.db.update(books).set(patch).where(eq(books.id, id)).run();
      if (relationsTouched) {
        cleanupOrphanedEntities(deps.db);
      }
    });
    tx();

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
    let sidecarWritten = false;
    if (writeSidecar) {
      const bookRootDir = getBookRootDir(deps.db, deps.config, updatedBook);
      const sidecarPath = resolveSidecarMetadataPath(bookRootDir, updatedBook.relativePath);
      if (sidecarPath) {
        sidecarWritten = writeSidecarMetadata(sidecarPath, {
          title: updatedBook.title,
          subtitle: updatedBook.subtitle,
          author: updatedBook.author,
          narrator: updatedBook.narrator,
          series: updatedBook.series,
          seriesIndex: updatedBook.seriesIndex,
          seriesList: (updatedRel?.seriesList ?? []).map((s) => ({
            name: s.name,
            sequence: s.sequence,
          })),
          publisher: updatedBook.publisher,
          description: updatedBook.description,
          publishedYear: updatedBook.publishedYear,
          publishedDate: updatedBook.publishedDate,
          genres: parseStringListJson(updatedBook.genresJson),
          tags: parseStringListJson(updatedBook.tagsJson),
          language: updatedBook.language,
          asin: updatedBook.asin,
          isbn: updatedBook.isbn,
          explicit: updatedBook.explicit,
          abridged: updatedBook.abridged,
          matchedSource: updatedBook.matchedSource,
          matchedMethod: updatedBook.matchedMethod,
          matchedAt: updatedBook.matchedAt,
        });
        if (revertedNormalizedChapters !== null) {
          const chaptersSidecarWritten = writeSidecarChapters(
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

    // Merge legacy book_history entries that predate book_path_history
    const legacyRows = deps.db
      .select()
      .from(bookHistory)
      .where(eq(bookHistory.bookId, id))
      .orderBy(desc(bookHistory.createdAt), desc(bookHistory.id))
      .all();

    for (const row of legacyRows) {
      const changes = parseBookHistoryChanges(row.changesJson);
      const relChange = changes.find((ch) => ch.field === 'relativePath');
      if (!relChange) continue;

      const prevPath = typeof relChange.before === 'string' ? relChange.before : null;
      const nextPath = typeof relChange.after === 'string' ? relChange.after : null;
      if (!nextPath) continue;

      const rowMs = Date.parse(row.createdAt);
      const isDuplicate = entries.some((e) => {
        if (e.newRelativePath !== nextPath || e.previousRelativePath !== prevPath) return false;
        const eMs = Date.parse(e.createdAt);
        return Number.isFinite(rowMs) && Number.isFinite(eMs) && Math.abs(rowMs - eMs) <= 5000;
      });
      if (isDuplicate) continue;

      entries.push({
        id: `legacy-${row.id}`,
        action: row.action,
        previousRelativePath: prevPath,
        newRelativePath: nextPath,
        trackChanges: [],
        actorUsername: row.actorUsername,
        createdAt: row.createdAt,
      });
    }

    entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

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

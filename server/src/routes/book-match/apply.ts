import { existsSync } from 'node:fs';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, eq } from 'drizzle-orm';
import type { Context, Next } from 'hono';
import { books, progress } from '../../db/schema';
import { fetchAudibleCoverImage, fetchRemoteImage } from '../../lib/audible';
import { normalizeMatchSourceUrl } from '../../lib/match-status';
import {
  filterTranslatorAuthors,
  normalizeAuthorNames,
  normalizeStringList,
  parsePublishedDateString,
  parseStringListJson,
  serializeStringListJson,
} from '../../lib/metadata-utils';
import { serializeBookSummary } from '../../lib/serializers';
import { resolveSidecarMetadataPath } from '../../lib/sidecar';
import { activateBookCoverFromBytes } from '../../services/book-cover-service';
import { recordBookDiff } from '../../services/book-history';
import { getBookRootDir } from '../../services/libraries';
import { evaluateBooksOrganizationStatus } from '../../services/organizer';
import {
  cleanupOrphanedEntities,
  loadBookRelationsMap,
  reconcileBookSeriesAudibleMissing,
  type SeriesEntryInput,
  splitNames,
  syncBookRelations,
} from '../../services/relations';
import { syncBookSidecars } from '../../services/sidecar-sync';
import type { AppDependencies, HonoEnv } from '../../types';
import {
  BookSummarySchema,
  EmbedJobSchema,
  ErrorSchema,
  MetadataProviderSchema,
  nullableRef,
  UpdateBookMetadataSchema,
} from '../schemas';

export const ApplyAudibleMatchSchema = UpdateBookMetadataSchema.extend({
  coverUrl: z.string().url().max(2000).nullable().optional(),
  embedAudio: z.boolean().optional().default(false),
  excludeTranslators: z.boolean().optional(),
  source: MetadataProviderSchema.optional().default('audible'),
  sourceUrl: z.string().url().max(2000).nullable().optional(),
  rating: z.number().min(0).max(5).nullable().optional(),
  ratingCount: z.number().int().nonnegative().nullable().optional(),
}).openapi('ApplyAudibleMatchRequest');

const applyAudibleMatchRoute = createRoute({
  method: 'post',
  path: '/{id}/audible/apply',
  tags: ['Books'],
  summary:
    'Apply selected Audible metadata fields (and optional cover/sidecar/embed) to a book (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    body: {
      content: { 'application/json': { schema: ApplyAudibleMatchSchema } },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Applied Audible metadata',
      content: {
        'application/json': {
          schema: z.object({
            book: BookSummarySchema,
            sidecarWritten: z.boolean(),
            coverUpdated: z.boolean(),
            coverError: z.string().nullable(),
            embedJob: nullableRef(EmbedJobSchema),
          }),
        },
      },
    },
    400: {
      description: 'Invalid request',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Conflict with active library scan or file job',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const clearBookMatchRoute = createRoute({
  method: 'delete',
  path: '/{id}/match',
  tags: ['Books'],
  summary: 'Clear match tracking status for a book (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    query: z.object({
      writeSidecar: z.enum(['true', 'false']).optional().default('true'),
    }),
  },
  responses: {
    200: {
      description: 'Cleared book match status',
      content: {
        'application/json': {
          schema: z.object({
            book: BookSummarySchema,
            sidecarWritten: z.boolean(),
          }),
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const markBookManualMatchRoute = createRoute({
  method: 'post',
  path: '/{id}/match/manual',
  tags: ['Books'],
  summary: 'Mark a book as manually verified without an external metadata provider (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    query: z.object({
      writeSidecar: z.enum(['true', 'false']).optional().default('true'),
    }),
  },
  responses: {
    200: {
      description: 'Marked book as manually verified',
      content: {
        'application/json': {
          schema: z.object({
            book: BookSummarySchema,
            sidecarWritten: z.boolean(),
          }),
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function registerBookMatchApplyRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
  const acquireBookMatchLock = async (c: Context<HonoEnv>, next: Next) => {
    const lock = deps.batchJobs.tryAcquireSyncMutation({
      kind: 'book_match',
      bookId: c.req.param('id'),
    });
    if (!lock.ok) {
      return c.json({ error: lock.reason }, 409);
    }
    try {
      await next();
    } finally {
      lock.release();
    }
  };
  router.use('/:id/match', async (c, next) =>
    c.req.method === 'DELETE' ? acquireBookMatchLock(c, next) : next()
  );
  router.use('/:id/match/manual', async (c, next) =>
    c.req.method === 'POST' ? acquireBookMatchLock(c, next) : next()
  );
  router.use('/:id/audible/apply', async (c, next) =>
    c.req.method === 'POST' ? acquireBookMatchLock(c, next) : next()
  );

  router.openapi(clearBookMatchRoute, async (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const { writeSidecar } = c.req.valid('query');

    const existing = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!existing) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const nowIso = new Date().toISOString();
    deps.db
      .update(books)
      .set({
        matchedSource: null,
        matchedSourceUrl: null,
        matchedMethod: null,
        matchedAt: null,
        metadataUpdatedAt: nowIso,
        updatedAt: nowIso,
      })
      .where(eq(books.id, id))
      .run();

    const updatedBook = deps.db.select().from(books).where(eq(books.id, id)).get()!;
    recordBookDiff(deps.db, {
      before: existing,
      after: updatedBook,
      action: 'edit',
      source: 'manual',
      summary: 'Cleared metadata match',
      actor: { userId: auth.userId, username: auth.username },
    });
    const updatedRel = loadBookRelationsMap(deps.db, [id]).get(id);

    let sidecarWritten = false;
    if (writeSidecar === 'true') {
      const bookRootDir = getBookRootDir(deps.db, deps.config, existing);
      const sidecarPath = resolveSidecarMetadataPath(bookRootDir, existing.relativePath);
      if (sidecarPath && existsSync(sidecarPath)) {
        sidecarWritten = (await syncBookSidecars(deps, [id])) > 0;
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
        sidecarWritten,
      },
      200
    );
  });

  router.openapi(markBookManualMatchRoute, async (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const { writeSidecar } = c.req.valid('query');

    const existing = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!existing) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const nowIso = new Date().toISOString();
    deps.db
      .update(books)
      .set({
        matchedSource: 'manual',
        matchedSourceUrl: null,
        matchedMethod: 'manual',
        matchedAt: nowIso,
        metadataUpdatedAt: nowIso,
        updatedAt: nowIso,
      })
      .where(eq(books.id, id))
      .run();

    const updatedBook = deps.db.select().from(books).where(eq(books.id, id)).get()!;
    recordBookDiff(deps.db, {
      before: existing,
      after: updatedBook,
      action: 'edit',
      source: 'manual',
      summary: 'Marked book as manually verified',
      actor: { userId: auth.userId, username: auth.username },
    });
    const updatedRel = loadBookRelationsMap(deps.db, [id]).get(id);

    let sidecarWritten = false;
    if (writeSidecar === 'true') {
      sidecarWritten = (await syncBookSidecars(deps, [id])) > 0;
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
        sidecarWritten,
      },
      200
    );
  });

  router.openapi(applyAudibleMatchRoute, async (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');

    const existing = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!existing) {
      return c.json({ error: 'Book not found' }, 404);
    }

    // Conflict checks (scan, organize, embedder, conflicting batch jobs, active sync mutations)
    // are already enforced by `acquireBookMatchLock` middleware before entering this handler.

    const existingRel = loadBookRelationsMap(deps.db, [id]).get(id);
    const nowIso = new Date().toISOString();

    const rawIncomingAuthors =
      body.authors !== undefined
        ? body.authors
        : body.author !== undefined
          ? splitNames(body.author)
          : null;
    const nextAuthors =
      rawIncomingAuthors !== null
        ? normalizeAuthorNames(
            body.excludeTranslators === true
              ? filterTranslatorAuthors(rawIncomingAuthors)
              : rawIncomingAuthors
          )
        : existingRel && existingRel.authors.length > 0
          ? existingRel.authors.map((a) => a.name)
          : splitNames(existing.author);

    const nextNarrators =
      body.narrators !== undefined
        ? body.narrators
        : body.narrator !== undefined
          ? splitNames(body.narrator)
          : existingRel && existingRel.narrators.length > 0
            ? existingRel.narrators.map((n) => n.name)
            : splitNames(existing.narrator);

    let nextSeries: SeriesEntryInput[];
    if (body.seriesList !== undefined) {
      nextSeries = body.seriesList.map((s) => ({
        name: s.name,
        sequence: s.sequence ?? null,
      }));
    } else if (body.series !== undefined || body.seriesIndex !== undefined) {
      const seriesName = body.series !== undefined ? body.series : existing.series;
      const seriesIdx = body.seriesIndex !== undefined ? body.seriesIndex : existing.seriesIndex;
      nextSeries = seriesName ? [{ name: seriesName, sequence: seriesIdx }] : [];
    } else if (existingRel && existingRel.seriesList.length > 0) {
      nextSeries = existingRel.seriesList.map((s) => ({
        name: s.name,
        sequence: s.sequence,
      }));
    } else {
      nextSeries = existing.series
        ? [{ name: existing.series, sequence: existing.seriesIndex }]
        : [];
    }

    let nextPublishedDate = existing.publishedDate;
    let nextPublishedYear = existing.publishedYear;
    if (body.publishedDate !== undefined) {
      const parsed = parsePublishedDateString(body.publishedDate);
      nextPublishedDate = parsed.publishedDate;
      if (body.publishedYear === undefined && parsed.publishedYear !== null) {
        nextPublishedYear = parsed.publishedYear;
      }
    }
    if (body.publishedYear !== undefined) {
      nextPublishedYear = body.publishedYear;
    }

    const nextGenres =
      body.genres !== undefined
        ? normalizeStringList(body.genres)
        : parseStringListJson(existing.genresJson);
    const nextTags =
      body.tags !== undefined
        ? normalizeStringList(body.tags)
        : parseStringListJson(existing.tagsJson);

    let siblingBookIds: string[] = [];
    const tx = deps.sqlite.transaction(() => {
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

      deps.db
        .update(books)
        .set({
          title: body.title ?? existing.title,
          subtitle: body.subtitle !== undefined ? body.subtitle : existing.subtitle,
          author: summaries.authorSummary,
          narrator: summaries.narratorSummary,
          series: summaries.seriesSummary,
          seriesIndex: summaries.seriesIndexSummary,
          publisher: body.publisher !== undefined ? body.publisher : existing.publisher,
          description: body.description !== undefined ? body.description : existing.description,
          publishedYear: nextPublishedYear,
          publishedDate: nextPublishedDate,
          genresJson: serializeStringListJson(nextGenres),
          tagsJson: serializeStringListJson(nextTags),
          language: body.language !== undefined ? body.language : existing.language,
          asin: body.asin !== undefined ? body.asin : existing.asin,
          isbn: body.isbn !== undefined ? body.isbn : existing.isbn,
          explicit: body.explicit !== undefined ? body.explicit : existing.explicit,
          abridged: body.abridged !== undefined ? body.abridged : existing.abridged,
          dramatized: body.dramatized !== undefined ? body.dramatized : existing.dramatized,
          matchedSource: body.source ?? 'audible',
          matchedSourceUrl: normalizeMatchSourceUrl(body.sourceUrl),
          matchedMethod: 'manual',
          matchedAt: nowIso,
          metadataUpdatedAt: nowIso,
          ...(body.rating !== undefined && body.rating !== null && body.rating > 0
            ? {
                rating: Math.round(body.rating * 100) / 100,
                ratingCount:
                  body.ratingCount !== undefined &&
                  body.ratingCount !== null &&
                  body.ratingCount > 0
                    ? Math.round(body.ratingCount)
                    : null,
                ratingSource: body.source ?? 'audible',
                ratingCheckedAt: nowIso,
              }
            : {}),
          updatedAt: nowIso,
        })
        .where(eq(books.id, id))
        .run();

      if (
        body.title !== undefined ||
        body.asin !== undefined ||
        body.isbn !== undefined ||
        body.author !== undefined ||
        body.authors !== undefined ||
        body.series !== undefined ||
        body.seriesList !== undefined
      ) {
        reconcileBookSeriesAudibleMissing(deps.db, id);
      }

      cleanupOrphanedEntities(deps.db);
    });
    tx();

    if (siblingBookIds.length > 0) {
      await syncBookSidecars(deps, siblingBookIds);
    }

    // Optionally download & cache remote cover image
    let coverUpdated = false;
    let coverError: string | null = null;
    if (body.coverUrl) {
      try {
        const matchSource = body.source ?? 'audible';
        const { bytes, ext } =
          matchSource === 'audible'
            ? await fetchAudibleCoverImage(body.coverUrl, deps.fetchFn ?? fetch, c.req.raw.signal)
            : await fetchRemoteImage(body.coverUrl, deps.fetchFn ?? fetch, c.req.raw.signal);
        const activated = await activateBookCoverFromBytes({
          deps,
          book: existing,
          imageBytes: bytes,
          ext,
          tempPrefix: 'match-cover',
          writeSidecar: true,
          emitEvent: false,
        });
        if (!activated) {
          throw new Error('Failed to process downloaded cover image.');
        }
        coverUpdated = true;
      } catch (err) {
        coverError = err instanceof Error ? err.message : 'Failed to download Audible cover';
      }
    }

    const updatedBook = deps.db.select().from(books).where(eq(books.id, id)).get()!;
    recordBookDiff(deps.db, {
      before: existing,
      after: updatedBook,
      action: 'match',
      source: body.source ?? 'audible',
      actor: { userId: auth.userId, username: auth.username },
    });
    const updatedRel = loadBookRelationsMap(deps.db, [id]).get(id);

    let sidecarWritten = false;
    if (body.writeSidecar) {
      sidecarWritten = (await syncBookSidecars(deps, [id])) > 0;
    }

    let embedJob = null;
    if (body.embedAudio) {
      const embedResult = deps.embedder.startEmbed(id, { embedCover: true });
      if (embedResult.status === 'started' || embedResult.status === 'already_running') {
        embedJob = embedResult.job;
      }
    }

    const userProgress = deps.db
      .select()
      .from(progress)
      .where(and(eq(progress.userId, auth.userId), eq(progress.bookId, id)))
      .get();

    deps.events.emitLibraryUpdated(coverUpdated ? 'cover_updated' : 'book_updated', id);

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
        sidecarWritten,
        coverUpdated,
        coverError,
        embedJob,
      },
      200
    );
  });
}

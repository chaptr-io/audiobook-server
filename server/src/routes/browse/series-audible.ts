import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { bookSeries, books, series } from '../../db/schema';
import { safeClientError } from '../../lib/error-response';
import {
  buildAccessibleBooksConditions,
  canAccessTrackedSeries,
  isContentRestricted,
} from '../../lib/permissions';
import { tolerateOptionalJsonBody } from '../../middleware/optional-json-body';
import { checkSeriesAudibleMissing } from '../../services/audible-missing-check';
import { getUserHardcoverToken } from '../../services/hardcover-sync';
import type { AppDependencies, HonoEnv } from '../../types';
import {
  AudibleRegionSchema,
  BatchJobSchema,
  ErrorSchema,
  SeriesAudibleMissingResponseSchema,
} from '../schemas';
import { idParam } from './shared';

const batchCheckSeriesAudibleRoute = createRoute({
  method: 'post',
  path: '/series/batch/check-audible',
  tags: ['Browse'],
  summary: 'Check all or unchecked series on Audible for missing released books (admin only)',
  security: [{ BearerAuth: [] }],
  middleware: [tolerateOptionalJsonBody] as const,
  request: {
    body: {
      required: false,
      content: {
        'application/json': {
          schema: z.object({
            region: AudibleRegionSchema.optional().default('us'),
            libraryId: z.string().uuid().optional(),
            onlyUnchecked: z.boolean().optional().default(false),
            seriesIds: z.array(z.string().uuid()).min(1).optional(),
          }),
        },
      },
    },
  },
  responses: {
    202: {
      description: 'Batch job queued',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    400: {
      description: 'No series to check',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getSeriesAudibleMissingRoute = createRoute({
  method: 'get',
  path: '/series/{id}/audible-missing',
  tags: ['Browse'],
  summary: 'Look up missing books in a series on Audible (read-only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: idParam,
    query: z.object({
      region: AudibleRegionSchema.optional().default('us'),
      libraryId: z.string().uuid().optional(),
      edition: z.enum(['standard', 'dramatized']).optional(),
    }),
  },
  responses: {
    200: {
      description: 'Missing books found on Audible',
      content: { 'application/json': { schema: SeriesAudibleMissingResponseSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    404: {
      description: 'Series not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    502: {
      description: 'Upstream Audible lookup failed',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const refreshSeriesAudibleMissingRoute = createRoute({
  method: 'post',
  path: '/series/{id}/audible-missing/refresh',
  tags: ['Browse'],
  summary:
    'Look up and persist missing Audible books, ratings, and tracked books for a series (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: idParam,
    query: z.object({
      region: AudibleRegionSchema.optional().default('us'),
      libraryId: z.string().uuid().optional(),
      edition: z.enum(['standard', 'dramatized']).optional(),
    }),
  },
  responses: {
    200: {
      description: 'Missing books found and persisted on Audible',
      content: { 'application/json': { schema: SeriesAudibleMissingResponseSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Series not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    502: {
      description: 'Upstream Audible lookup failed',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function registerSeriesBatchAudibleRoutes(
  router: OpenAPIHono<HonoEnv>,
  deps: AppDependencies
) {
  router.openapi(batchCheckSeriesAudibleRoute, async (c) => {
    const auth = c.get('auth');
    if (auth.role !== 'admin') {
      return c.json({ error: 'Admin privileges required' }, 403);
    }
    const body = c.req.valid('json') ?? { region: 'us' as const, onlyUnchecked: false };
    const region = body.region ?? 'us';
    const onlyUnchecked = body.onlyUnchecked ?? false;
    const scope = buildAccessibleBooksConditions(auth, body.libraryId);
    if (scope.impossible) {
      return c.json({ error: 'No series found to check' }, 400);
    }

    const bookJoinCond = and(
      eq(bookSeries.bookId, books.id),
      isNull(books.missingAt),
      ...scope.conditions
    );
    const linkedSeriesRows = deps.db
      .select({ seriesId: bookSeries.seriesId })
      .from(bookSeries)
      .innerJoin(books, bookJoinCond)
      .all();

    const requestedSeriesIds = body.seriesIds ? new Set(body.seriesIds) : null;
    const activeSeriesIds = new Set(linkedSeriesRows.map((r) => r.seriesId));
    const allSeries = deps.db.select().from(series).orderBy(asc(series.nameLower)).all();
    for (const s of allSeries) {
      if (s.tracked && canAccessTrackedSeries(auth, s.trackedLibraryId, body.libraryId)) {
        activeSeriesIds.add(s.id);
      }
    }
    const targetIds = allSeries
      .filter((s) => activeSeriesIds.has(s.id))
      .filter((s) => (requestedSeriesIds ? requestedSeriesIds.has(s.id) : !s.ignoreMissingReleased))
      .filter((s) => !(onlyUnchecked && s.audibleCheckedAt && s.audibleCheckedRegion === region))
      .map((s) => s.id);

    if (targetIds.length === 0) {
      return c.json({ error: 'No series to check' }, 400);
    }

    const hardcoverToken = getUserHardcoverToken(deps.db, deps.config, auth.userId);
    const job = deps.batchJobs.startBatchCheckSeriesAudible(targetIds, {
      region,
      onlyUnchecked,
      hardcoverToken,
    });
    return c.json(job, 202);
  });
}

export function registerSeriesAudibleRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
  const handleSeriesAudibleMissing = async (
    c: import('hono').Context<HonoEnv>,
    params: {
      id: string;
      region: z.infer<typeof AudibleRegionSchema>;
      libraryId?: string;
      edition?: 'standard' | 'dramatized';
      persist: boolean;
    }
  ) => {
    const auth = c.get('auth');
    const { id, region, libraryId, edition, persist } = params;

    const s = deps.db.select().from(series).where(eq(series.id, id)).get();
    if (!s) return c.json({ error: 'Series not found' }, 404);

    const scope = buildAccessibleBooksConditions(auth, libraryId);
    if (scope.impossible) {
      return c.json({ error: 'Series not found' }, 404);
    }

    const bookJoinCond = and(
      eq(bookSeries.bookId, books.id),
      isNull(books.missingAt),
      ...scope.conditions
    );
    const rows = deps.db
      .select({
        sequence: bookSeries.sequence,
        book: {
          id: books.id,
          libraryId: books.libraryId,
          title: books.title,
          asin: books.asin,
          author: books.author,
          language: books.language,
          rating: books.rating,
          dramatized: books.dramatized,
        },
      })
      .from(bookSeries)
      .innerJoin(books, bookJoinCond)
      .where(eq(bookSeries.seriesId, id))
      .all();

    if (rows.length === 0) {
      const allowedEmptyTracked =
        Boolean(s.tracked) && canAccessTrackedSeries(auth, s.trackedLibraryId, libraryId);
      if (!allowedEmptyTracked && isContentRestricted(auth)) {
        return c.json({ error: 'Series not found' }, 404);
      }
    }

    const shouldPersist = persist && auth.role === 'admin';
    const hardcoverToken = shouldPersist
      ? getUserHardcoverToken(deps.db, deps.config, auth.userId)
      : null;
    const lookupSignal = AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(12_000)]);

    let result;
    try {
      result = await checkSeriesAudibleMissing(deps, {
        seriesRow: s,
        ownedRows: rows,
        region,
        edition,
        libraryId,
        persist: shouldPersist,
        updateOwnedRatings: shouldPersist,
        hardcoverToken,
        signal: lookupSignal,
      });
    } catch (err) {
      return c.json(
        {
          error: safeClientError(err, 'Audible lookup failed', {
            logContext: 'series-audible-missing',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        502
      );
    }

    return c.json(
      {
        seriesId: s.id,
        seriesName: s.name,
        region,
        items: result.missing,
      },
      200
    );
  };

  router.openapi(getSeriesAudibleMissingRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { region, libraryId, edition } = c.req.valid('query');
    return handleSeriesAudibleMissing(c, { id, region, libraryId, edition, persist: false });
  });

  router.openapi(refreshSeriesAudibleMissingRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { region, libraryId, edition } = c.req.valid('query');
    return handleSeriesAudibleMissing(c, { id, region, libraryId, edition, persist: true });
  });

  registerSeriesBatchAudibleRoutes(router, deps);
}

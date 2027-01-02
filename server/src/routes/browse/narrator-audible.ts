import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { bookNarrators, books, narrators } from '../../db/schema';
import { safeClientError } from '../../lib/error-response';
import { buildAccessibleBooksConditions, isContentRestricted } from '../../lib/permissions';
import { tolerateOptionalJsonBody } from '../../middleware/optional-json-body';
import {
  attachTrackedBookIdsByAsin,
  checkNarratorAudibleMissing,
} from '../../services/audible-missing-check';
import { getUserHardcoverToken } from '../../services/hardcover-sync';
import type { AppDependencies, HonoEnv } from '../../types';
import {
  AudibleRegionSchema,
  BatchJobSchema,
  ErrorSchema,
  NarratorAudibleMissingResponseSchema,
} from '../schemas';
import { idParam } from './shared';

const narratorDiscoveryQuery = z.object({
  region: AudibleRegionSchema.optional().default('us'),
  libraryId: z.string().uuid().optional(),
  includeHardcover: z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) => v === 'true' || v === '1'),
});

const getNarratorAudibleMissingRoute = createRoute({
  method: 'get',
  path: '/narrators/{id}/audible-missing',
  tags: ['Browse'],
  summary: 'Look up missing and upcoming books for a narrator (read-only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: idParam,
    query: narratorDiscoveryQuery,
  },
  responses: {
    200: {
      description: 'Missing and upcoming books found for this narrator',
      content: { 'application/json': { schema: NarratorAudibleMissingResponseSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    404: {
      description: 'Narrator not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    502: {
      description: 'Audible lookup failed',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const refreshNarratorAudibleMissingRoute = createRoute({
  method: 'post',
  path: '/narrators/{id}/audible-missing/refresh',
  tags: ['Browse'],
  summary: 'Look up and persist missing and upcoming books for a narrator',
  security: [{ BearerAuth: [] }],
  request: {
    params: idParam,
    query: narratorDiscoveryQuery,
  },
  responses: {
    200: {
      description: 'Missing and upcoming books found and persisted for this narrator',
      content: { 'application/json': { schema: NarratorAudibleMissingResponseSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin access required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Narrator not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    502: {
      description: 'Audible lookup failed',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const batchCheckNarratorsAudibleRoute = createRoute({
  method: 'post',
  path: '/narrators/batch/check-audible',
  tags: ['Browse'],
  summary: 'Queue sequential Audible missing-book checks for multiple narrators (admin only)',
  security: [{ BearerAuth: [] }],
  middleware: [tolerateOptionalJsonBody] as const,
  request: {
    body: {
      required: false,
      content: {
        'application/json': {
          schema: z.object({
            narratorIds: z.array(z.string().uuid()).min(1).max(2000).optional(),
            libraryId: z.string().uuid().optional(),
            region: AudibleRegionSchema.optional().default('us'),
            onlyUnchecked: z.boolean().optional().default(false),
          }),
        },
      },
    },
  },
  responses: {
    202: {
      description: 'Batch narrator Audible check job started',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    400: {
      description: 'No narrators to check',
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
  },
});

export function registerNarratorAudibleRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
  const handleNarratorAudibleMissing = async (
    c: Parameters<Parameters<typeof router.openapi<typeof getNarratorAudibleMissingRoute>>[1]>[0],
    options: {
      id: string;
      region: z.infer<typeof AudibleRegionSchema>;
      libraryId?: string;
      includeHardcover: boolean;
      persist: boolean;
    }
  ) => {
    const auth = c.get('auth');
    const { id, region, libraryId, includeHardcover, persist } = options;

    const n = deps.db.select().from(narrators).where(eq(narrators.id, id)).get();
    if (!n) return c.json({ error: 'Narrator not found' }, 404);

    const scope = buildAccessibleBooksConditions(auth, libraryId);
    if (scope.impossible) {
      return c.json({ error: 'Narrator not found' }, 404);
    }

    const bookJoinCond = and(
      eq(bookNarrators.bookId, books.id),
      isNull(books.missingAt),
      ...scope.conditions
    );
    const narratorOwnedRows = deps.db
      .select({ book: books })
      .from(bookNarrators)
      .innerJoin(books, bookJoinCond)
      .where(eq(bookNarrators.narratorId, id))
      .all()
      .map((r) => r.book);

    if (narratorOwnedRows.length === 0 && isContentRestricted(auth)) {
      return c.json({ error: 'Narrator not found' }, 404);
    }

    const accessibleAsinRows = deps.db
      .select({ id: books.id, asin: books.asin })
      .from(books)
      .where(and(isNull(books.missingAt), isNotNull(books.asin), ...scope.conditions))
      .all();

    const hardcoverToken = includeHardcover
      ? getUserHardcoverToken(deps.db, deps.config, auth.userId)
      : null;
    const lookupSignal = AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(12_000)]);

    let result;
    try {
      result = await checkNarratorAudibleMissing(deps, {
        narratorRow: n,
        ownedRows: narratorOwnedRows,
        accessibleAsinRows,
        region,
        includeHardcover,
        hardcoverToken,
        libraryId,
        persist: persist && auth.role === 'admin',
        signal: lookupSignal,
      });
    } catch (err) {
      return c.json(
        {
          error: safeClientError(err, 'Audible lookup failed', {
            logContext: 'narrator-audible-missing',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        502
      );
    }

    const itemsWithTracking = attachTrackedBookIdsByAsin(deps.db, result.missing, auth, libraryId);

    return c.json(
      {
        narratorId: n.id,
        narratorName: n.name,
        region,
        checkedAt: result.checkedAt,
        includeHardcover: result.usedHardcover,
        missingCount: result.missingCount,
        upcomingCount: result.upcomingCount,
        items: itemsWithTracking,
      },
      200
    );
  };

  router.openapi(batchCheckNarratorsAudibleRoute, (c) => {
    const body = c.req.valid('json') ?? {};
    const region = body.region ?? 'us';
    const onlyUnchecked = body.onlyUnchecked ?? false;

    let targetNarratorIds: string[];
    if (body.narratorIds && body.narratorIds.length > 0) {
      targetNarratorIds = Array.from(new Set(body.narratorIds));
    } else if (body.libraryId) {
      const rows = deps.db
        .selectDistinct({ narratorId: bookNarrators.narratorId })
        .from(bookNarrators)
        .innerJoin(
          books,
          and(
            eq(bookNarrators.bookId, books.id),
            eq(books.libraryId, body.libraryId),
            isNull(books.missingAt),
            isNull(books.trashedAt)
          )
        )
        .all();
      targetNarratorIds = rows.map((r) => r.narratorId);
    } else {
      const rows = deps.db
        .selectDistinct({ narratorId: bookNarrators.narratorId })
        .from(bookNarrators)
        .innerJoin(
          books,
          and(eq(bookNarrators.bookId, books.id), isNull(books.missingAt), isNull(books.trashedAt))
        )
        .all();
      targetNarratorIds = rows.map((r) => r.narratorId);
    }

    if (targetNarratorIds.length === 0) {
      return c.json({ error: 'No narrators found to check' }, 400);
    }

    const job = deps.batchJobs.startBatchCheckNarratorsAudible(targetNarratorIds, {
      region,
      onlyUnchecked,
    });
    return c.json(job, 202);
  });

  router.openapi(getNarratorAudibleMissingRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { region, libraryId, includeHardcover } = c.req.valid('query');
    return handleNarratorAudibleMissing(c, {
      id,
      region,
      libraryId,
      includeHardcover: Boolean(includeHardcover),
      persist: false,
    });
  });

  router.openapi(refreshNarratorAudibleMissingRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { region, libraryId, includeHardcover } = c.req.valid('query');
    return handleNarratorAudibleMissing(c, {
      id,
      region,
      libraryId,
      includeHardcover: Boolean(includeHardcover),
      persist: true,
    });
  });
}

import { basename } from 'node:path';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { books, type Progress, progress, tracks } from '../db/schema';
import { computeProgressTrackOffsets } from '../lib/progress-offset';
import { getBookHistoryChangesByScanRun } from '../services/book-history';
import { loadBookRelationsMap } from '../services/relations';
import type { AppDependencies, HonoEnv } from '../types';
import { serializeBookSummary } from './books';
import {
  ErrorSchema,
  MissingBookSummarySchema,
  ScanHistoryResponseSchema,
  ScanRunItemsResponseSchema,
  ScanRunSchema,
} from './schemas';

const triggerScanRoute = createRoute({
  method: 'post',
  path: '/scan',
  tags: ['Admin'],
  summary: 'Trigger an incremental library scan (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      libraryId: z.string().uuid().optional(),
      force: z.enum(['true', 'false']).optional().default('false'),
      async: z.enum(['true', 'false']).optional().default('false'),
      mode: z.enum(['quick', 'full']).optional().default('full'),
    }),
  },
  responses: {
    200: {
      description: 'Scan finished',
      content: { 'application/json': { schema: ScanRunSchema } },
    },
    202: {
      description: 'Scan started in background',
      content: { 'application/json': { schema: ScanRunSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'A library scan or file organization job is already running',
      content: {
        'application/json': {
          schema: z.object({
            error: z.string(),
            run: ScanRunSchema.optional(),
          }),
        },
      },
    },
    422: {
      description: 'Scan aborted by safety guardrail (e.g. empty/missing media mount)',
      content: {
        'application/json': {
          schema: z.object({
            error: z.string(),
            run: ScanRunSchema,
          }),
        },
      },
    },
  },
});

const scanStatusRoute = createRoute({
  method: 'get',
  path: '/scan',
  tags: ['Admin'],
  summary: 'Get current scan state and most recent scan run (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      libraryId: z.string().uuid().optional(),
    }),
  },
  responses: {
    200: {
      description: 'Scan status',
      content: {
        'application/json': {
          schema: z.object({
            isRunning: z.boolean(),
            runningLibraryIds: z.array(z.string().uuid()),
            latestRun: ScanRunSchema.nullable(),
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
  },
});

const getScanHistoryRoute = createRoute({
  method: 'get',
  path: '/scan/history',
  tags: ['Admin'],
  summary: 'List past library scan runs (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      libraryId: z.string().uuid().optional(),
      status: z.enum(['running', 'completed', 'failed', 'aborted', 'cancelled']).optional(),
      limit: z.coerce.number().int().min(1).max(200).optional().default(30),
      offset: z.coerce.number().int().min(0).optional().default(0),
    }),
  },
  responses: {
    200: {
      description: 'Scan history',
      content: { 'application/json': { schema: ScanHistoryResponseSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const clearScanHistoryRoute = createRoute({
  method: 'delete',
  path: '/scan/history',
  tags: ['Admin'],
  summary: 'Clear completed/past scan runs (preserves any currently running scan)',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'Scan history cleared',
      content: {
        'application/json': {
          schema: z.object({
            deletedCount: z.number().int().nonnegative(),
          }),
        },
      },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const scanRunItemsRoute = createRoute({
  method: 'get',
  path: '/scan/{runId}/items',
  tags: ['Admin'],
  summary: 'List books added, updated, or marked missing during a scan run (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      runId: z.string().uuid(),
    }),
    query: z.object({
      action: z.enum(['added', 'updated', 'missing']).optional(),
    }),
  },
  responses: {
    200: {
      description: 'Changed books recorded for this scan run',
      content: {
        'application/json': {
          schema: ScanRunItemsResponseSchema,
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
      description: 'Scan run not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const cancelScanRoute = createRoute({
  method: 'post',
  path: '/scan/{runId}/cancel',
  tags: ['Admin'],
  summary: 'Cancel an in-progress library scan (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      runId: z.string().uuid(),
    }),
  },
  responses: {
    200: {
      description: 'Scan cancelled',
      content: { 'application/json': { schema: ScanRunSchema } },
    },
    202: {
      description: 'Scan cancellation requested and stopping',
      content: { 'application/json': { schema: ScanRunSchema } },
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
      description: 'Scan run not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Scan run is not currently running',
      content: {
        'application/json': {
          schema: z.object({
            error: z.string(),
            run: ScanRunSchema,
          }),
        },
      },
    },
  },
});

const listMissingRoute = createRoute({
  method: 'get',
  path: '/library/missing',
  tags: ['Admin'],
  summary: 'List soft-deleted (missing) audiobooks and orphaned missing track count (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      libraryId: z.string().uuid().optional(),
    }),
  },
  responses: {
    200: {
      description: 'Soft-deleted books and orphaned missing track count',
      content: {
        'application/json': {
          schema: z.object({
            total: z.number().int().nonnegative(),
            orphanedTracksCount: z.number().int().nonnegative(),
            items: z.array(MissingBookSummarySchema),
            booksWithMissingTracks: z.array(
              z.object({
                bookId: z.string().uuid(),
                title: z.string(),
                author: z.string().nullable(),
                coverUrl: z.string().nullable(),
                missingTracks: z.array(
                  z.object({
                    id: z.string().uuid(),
                    relativePath: z.string(),
                    filename: z.string(),
                    durationSec: z.number(),
                    missingAt: z.string(),
                  })
                ),
              })
            ),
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
  },
});

const pruneMissingRoute = createRoute({
  method: 'delete',
  path: '/library/missing',
  tags: ['Admin'],
  summary: 'Permanently delete soft-deleted (missing) books and tracks (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      libraryId: z.string().uuid().optional(),
    }),
  },
  responses: {
    200: {
      description: 'Pruned missing items',
      content: {
        'application/json': {
          schema: z.object({
            booksPruned: z.number().int(),
            tracksPruned: z.number().int(),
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
  },
});

const pruneMissingBookRoute = createRoute({
  method: 'delete',
  path: '/library/missing/{id}',
  tags: ['Admin'],
  summary: 'Permanently delete a single soft-deleted (missing) book (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
  },
  responses: {
    200: {
      description: 'Pruned missing book',
      content: {
        'application/json': {
          schema: z.object({
            booksPruned: z.number().int(),
            tracksPruned: z.number().int(),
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
      description: 'Missing book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function registerAdminScanRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
  router.openapi(triggerScanRoute, async (c) => {
    const auth = c.get('auth');
    const { libraryId, force, async: isAsync } = c.req.valid('query');

    if (deps.batchJobs.hasScanConflictingJob(libraryId)) {
      return c.json(
        { error: 'Cannot scan library while a conflicting batch job is in progress' },
        409
      );
    }

    const scanOpts = {
      libraryId,
      triggeredBy: auth.userId,
      triggerSource: 'manual' as const,
      force: force === 'true',
    };

    if (isAsync === 'true') {
      const started = deps.scanner.startScan(scanOpts);
      if (started.alreadyRunning) {
        return c.json(
          {
            error: 'A library scan is already in progress',
            run: started.run,
          },
          409
        );
      }
      void started.promise.catch(() => {});
      return c.json(started.run, 202);
    }

    const outcome = await deps.scanner.scan(scanOpts);

    if (outcome.alreadyRunning) {
      return c.json(
        {
          error: 'A library scan is already in progress',
          run: outcome.run,
        },
        409
      );
    }

    if (outcome.run.status === 'aborted') {
      return c.json(
        {
          error: outcome.run.error ?? 'Library scan aborted',
          run: outcome.run,
        },
        422
      );
    }

    return c.json(outcome.run, 200);
  });

  router.openapi(scanStatusRoute, (c) => {
    const { libraryId } = c.req.valid('query');
    return c.json(
      {
        isRunning: deps.scanner.isRunning(libraryId),
        runningLibraryIds: Array.from(deps.scanner.getRunningLibraryIds()),
        latestRun: deps.scanner.getLatestRun(libraryId),
      },
      200
    );
  });

  router.openapi(getScanHistoryRoute, (c) => {
    const { libraryId, status, limit, offset } = c.req.valid('query');
    const { runs, total } = deps.scanner.getScanHistory({ libraryId, status, limit, offset });
    return c.json({ runs, total, limit, offset }, 200);
  });

  router.openapi(clearScanHistoryRoute, (c) => {
    const deletedCount = deps.scanner.clearScanHistory();
    return c.json({ deletedCount }, 200);
  });

  router.openapi(scanRunItemsRoute, (c) => {
    const { runId } = c.req.valid('param');
    const { action } = c.req.valid('query');
    const items = deps.scanner.getScanRunItems(runId, action);
    if (!items) {
      return c.json({ error: 'Scan run not found' }, 404);
    }
    const changesByBook = getBookHistoryChangesByScanRun(deps.db, runId);
    const enriched = items.map((item) => ({
      ...item,
      ...(item.bookId && changesByBook.has(item.bookId)
        ? { changes: changesByBook.get(item.bookId) }
        : {}),
    }));
    return c.json(
      {
        runId,
        total: enriched.length,
        items: enriched,
      },
      200
    );
  });

  router.openapi(cancelScanRoute, async (c) => {
    const { runId } = c.req.valid('param');
    const result = await deps.scanner.cancelScan({ runId });
    if (result.outcome === 'not_found') {
      return c.json({ error: 'Scan run not found' }, 404);
    }
    if (result.outcome === 'not_running') {
      return c.json(
        {
          error: 'Scan run is not currently running',
          run: result.run,
        },
        409
      );
    }
    if (result.outcome === 'cancelling') {
      return c.json(result.run, 202);
    }
    return c.json(result.run, 200);
  });

  router.openapi(listMissingRoute, (c) => {
    const auth = c.get('auth');
    const { libraryId } = c.req.valid('query');
    const missingBooks = deps.db
      .select()
      .from(books)
      .where(
        libraryId
          ? and(eq(books.libraryId, libraryId), isNotNull(books.missingAt), isNull(books.trashedAt))
          : and(isNotNull(books.missingAt), isNull(books.trashedAt))
      )
      .orderBy(desc(books.missingAt), asc(books.title))
      .all();

    const missingBookIds = new Set(missingBooks.map((b) => b.id));
    const nonTrashedBookIds = deps.db
      .select({ id: books.id })
      .from(books)
      .where(
        libraryId
          ? and(eq(books.libraryId, libraryId), isNull(books.trashedAt))
          : isNull(books.trashedAt)
      )
      .all()
      .map((b) => b.id);
    const missingTracks =
      nonTrashedBookIds.length > 0
        ? deps.db
            .select({
              id: tracks.id,
              bookId: tracks.bookId,
              relativePath: tracks.relativePath,
              durationSec: tracks.durationSec,
              missingAt: tracks.missingAt,
            })
            .from(tracks)
            .where(and(inArray(tracks.bookId, nonTrashedBookIds), isNotNull(tracks.missingAt)))
            .orderBy(asc(tracks.relativePath))
            .all()
        : [];

    const missingTrackCountByBook = new Map<string, number>();
    const orphanedTracksByBook = new Map<
      string,
      Array<{
        id: string;
        relativePath: string;
        filename: string;
        durationSec: number;
        missingAt: string;
      }>
    >();
    let orphanedTracksCount = 0;
    for (const t of missingTracks) {
      if (missingBookIds.has(t.bookId)) {
        missingTrackCountByBook.set(t.bookId, (missingTrackCountByBook.get(t.bookId) ?? 0) + 1);
      } else {
        orphanedTracksCount++;
        const entry = {
          id: t.id,
          relativePath: t.relativePath,
          filename: basename(t.relativePath),
          durationSec: t.durationSec,
          missingAt: t.missingAt ?? new Date().toISOString(),
        };
        const list = orphanedTracksByBook.get(t.bookId);
        if (list) {
          list.push(entry);
        } else {
          orphanedTracksByBook.set(t.bookId, [entry]);
        }
      }
    }

    const orphanedBookIds = Array.from(orphanedTracksByBook.keys());
    const activeBooksWithMissingTracks =
      orphanedBookIds.length > 0
        ? deps.db
            .select()
            .from(books)
            .where(inArray(books.id, orphanedBookIds))
            .orderBy(asc(books.title))
            .all()
        : [];
    const booksWithMissingTracks = activeBooksWithMissingTracks.map((b) => ({
      bookId: b.id,
      title: b.title,
      author: b.author,
      coverUrl: serializeBookSummary(b, undefined).coverUrl,
      missingTracks: orphanedTracksByBook.get(b.id) ?? [],
    }));

    const relMap = loadBookRelationsMap(
      deps.db,
      missingBooks.map((b) => b.id)
    );
    const userProgressRows = deps.db
      .select()
      .from(progress)
      .where(eq(progress.userId, auth.userId))
      .all();
    const progressByBook = new Map<string, Progress>();
    for (const p of userProgressRows) {
      progressByBook.set(p.bookId, p);
    }

    const trackOffsets = computeProgressTrackOffsets(
      deps.db,
      missingBooks.map((b) => progressByBook.get(b.id))
    );

    return c.json(
      {
        total: missingBooks.length,
        orphanedTracksCount,
        booksWithMissingTracks,
        items: missingBooks.map((b) => ({
          ...serializeBookSummary(
            b,
            progressByBook.get(b.id),
            relMap.get(b.id),
            undefined,
            undefined,
            {
              trackOffsetSec: trackOffsets.get(b.id) ?? 0,
            }
          ),
          relativePath: b.relativePath,
          missingTrackCount: missingTrackCountByBook.get(b.id) ?? 0,
        })),
      },
      200
    );
  });

  router.openapi(pruneMissingRoute, (c) => {
    const { libraryId } = c.req.valid('query');
    if (deps.scanner.isRunning() || (libraryId && deps.batchJobs.isOrganizingLibrary(libraryId))) {
      return c.json(
        { error: 'Cannot prune missing items while a library scan or file mutation is running' },
        409 as never
      );
    }
    const result = deps.scanner.pruneMissing(libraryId);
    if (result.booksPruned > 0 || result.tracksPruned > 0) {
      deps.events.emitLibraryUpdated('prune', undefined, libraryId);
    }
    return c.json(result, 200);
  });

  const startPruneMissingRoute = createRoute({
    method: 'post',
    path: '/library/missing/prune/start',
    tags: ['Admin'],
    summary: 'Start an asynchronous missing-items purge job (admin only)',
    security: [{ BearerAuth: [] }],
    request: {
      query: z.object({ libraryId: z.string().uuid().optional() }),
    },
    responses: {
      202: { description: 'Missing-items purge job started' },
    },
  });

  router.openapi(startPruneMissingRoute, (c) => {
    const { libraryId } = c.req.valid('query');
    const job = deps.batchJobs.startPruneMissingJob(libraryId);
    return c.json(job, 202);
  });

  router.openapi(pruneMissingBookRoute, (c) => {
    const { id } = c.req.valid('param');
    if (deps.scanner.isRunning()) {
      return c.json(
        { error: 'Cannot prune missing book while a library scan is running' },
        409 as never
      );
    }
    const result = deps.scanner.pruneMissingBook(id);
    if (!result) {
      return c.json({ error: 'Missing book not found' }, 404);
    }
    deps.events.emitLibraryUpdated('prune', id);
    return c.json(result, 200);
  });
}

import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { bookNarrators, books, narrators, progress } from '../../db/schema';
import { compareSemver, extractAndroidAppVersion } from '../../lib/android-client-version';
import { computeWeakEtag, isNotModified } from '../../lib/etag';
import { naturalCompare } from '../../lib/natural-sort';
import {
  buildAccessibleBooksConditions,
  getAccessScopeEtagKey,
  isContentRestricted,
} from '../../lib/permissions';
import { computeProgressTrackOffsets } from '../../lib/progress-offset';
import { buildBookCoverUrl, serializeBookSummary } from '../../lib/serializers';
import { queryInChunks } from '../../lib/sql-chunks';
import {
  matchesAllSearchTokens,
  normalizeSearchText,
  tokenizeSearchQuery,
} from '../../lib/text-search';
import { attachTrackedBookIdsByAsin } from '../../services/audible-missing-check';
import { MergeEntityError, mergeNarratorGroup } from '../../services/merge-entities';
import { loadBookRelationsMap, refreshBookSummaries } from '../../services/relations';
import { syncBookSidecars } from '../../services/sidecar-sync';
import type { AppDependencies, HonoEnv } from '../../types';
import {
  BatchJobSchema,
  ErrorSchema,
  NarratorDetailSchema,
  NarratorSummarySchema,
} from '../schemas';
import { registerNarratorAudibleRoutes } from './narrator-audible';
import {
  countMonitoredReleasedMissingBooks,
  getUserProgressMap,
  idParam,
  libraryFilterQuery,
  loadUnmonitoredMissingKeySet,
  parseCachedAudibleMissingBooks,
  searchQuery,
} from './shared';

// ─── Narrator Routes ──────────────────────────────────────────────────────────

const listNarratorsRoute = createRoute({
  method: 'get',
  path: '/narrators',
  tags: ['Browse'],
  summary: 'List all narrators with book counts and preview covers',
  security: [{ BearerAuth: [] }],
  request: { query: searchQuery },
  responses: {
    200: {
      description: 'All narrators',
      content: {
        'application/json': { schema: z.object({ items: z.array(NarratorSummarySchema) }) },
      },
    },
    304: { description: 'Not Modified' },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
  },
});

const getNarratorRoute = createRoute({
  method: 'get',
  path: '/narrators/{id}',
  tags: ['Browse'],
  summary: 'Get narrator detail and all audiobooks they narrate',
  security: [{ BearerAuth: [] }],
  request: { params: idParam, query: libraryFilterQuery },
  responses: {
    200: {
      description: 'Narrator detail',
      content: { 'application/json': { schema: NarratorDetailSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    404: {
      description: 'Narrator not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const updateNarratorRoute = createRoute({
  method: 'patch',
  path: '/narrators/{id}',
  tags: ['Browse'],
  summary: 'Rename a narrator globally (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: idParam,
    body: {
      required: true,
      content: {
        'application/json': {
          schema: z.object({
            name: z.string().trim().min(1).max(300),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Updated narrator',
      content: {
        'application/json': { schema: z.object({ id: z.string().uuid(), name: z.string() }) },
      },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Narrator not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Narrator name already exists',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const mergeNarratorsRoute = createRoute({
  method: 'post',
  path: '/narrators/merge',
  tags: ['Browse'],
  summary: 'Merge one or more duplicate narrators into a target narrator (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: z.object({
            targetNarratorId: z.string().uuid(),
            sourceNarratorIds: z.array(z.string().uuid()).min(1).max(100),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Narrators merged',
      content: {
        'application/json': {
          schema: z.object({
            targetNarratorId: z.string().uuid(),
            mergedNarratorIds: z.array(z.string().uuid()),
            affectedBookCount: z.number().int().nonnegative(),
          }),
        },
      },
    },
    400: {
      description: 'Invalid merge request',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Narrator not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const batchMergeNarratorsRoute = createRoute({
  method: 'post',
  path: '/narrators/merge/batch',
  tags: ['Browse'],
  summary:
    'Start a background batch job to merge one or more duplicate narrator groups (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      content: {
        'application/json': {
          schema: z.object({
            merges: z
              .array(
                z.object({
                  targetNarratorId: z.string().uuid(),
                  sourceNarratorIds: z.array(z.string().uuid()).min(1),
                })
              )
              .min(1)
              .max(500),
          }),
        },
      },
      required: true,
    },
  },
  responses: {
    202: {
      description: 'Batch narrator merge job started',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    400: {
      description: 'Invalid request',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function registerNarratorBrowseRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
  router.openapi(listNarratorsRoute, (c) => {
    const auth = c.get('auth');
    const { search, libraryId } = c.req.valid('query');
    const q = search?.toLowerCase() ?? '';
    const scope = buildAccessibleBooksConditions(auth, libraryId);
    if (scope.impossible) {
      return c.json({ items: [] }, 200);
    }

    const etagStamps = deps.db
      .select({
        narratorsCount: sql<number>`(select count(*) from ${narrators})`,
        narratorsMaxUpdated: sql<string>`(select coalesce(max(${narrators.updatedAt}), '') from ${narrators})`,
        booksCount: sql<number>`(select count(*) from ${books} where ${books.missingAt} is null)`,
        booksMaxUpdated: sql<string>`(select coalesce(max(${books.updatedAt}), '') from ${books})`,
        progressCount: sql<number>`(select count(*) from ${progress} where ${progress.userId} = ${auth.userId} and ${progress.isFinished} = 1)`,
        progressMaxUpdated: sql<string>`(select coalesce(max(${progress.serverUpdatedAt}), '') from ${progress} where ${progress.userId} = ${auth.userId})`,
      })
      .from(sql`(select 1)`)
      .get();

    const etag = computeWeakEtag([
      'narrators-list-v1',
      auth.userId,
      getAccessScopeEtagKey(auth),
      libraryId ?? '',
      q,
      etagStamps?.narratorsCount ?? 0,
      etagStamps?.narratorsMaxUpdated ?? '',
      etagStamps?.booksCount ?? 0,
      etagStamps?.booksMaxUpdated ?? '',
      etagStamps?.progressCount ?? 0,
      etagStamps?.progressMaxUpdated ?? '',
    ]);
    c.header('ETag', etag);
    c.header('Cache-Control', 'private, no-cache');
    if (isNotModified(c.req.header('if-none-match'), etag)) {
      return c.body(null, 304);
    }

    const allNarrators = deps.db
      .select({
        id: narrators.id,
        name: narrators.name,
        nameLower: narrators.nameLower,
      })
      .from(narrators)
      .orderBy(asc(narrators.nameLower))
      .all();
    const searchTokens = tokenizeSearchQuery(q);
    const filteredNarrators =
      searchTokens.length > 0
        ? allNarrators.filter((n) =>
            matchesAllSearchTokens(normalizeSearchText(n.name), searchTokens)
          )
        : allNarrators;
    const filteredNarratorIds = filteredNarrators.map((n) => n.id);

    const bookJoinCond = and(
      eq(bookNarrators.bookId, books.id),
      isNull(books.missingAt),
      ...scope.conditions
    );
    const links =
      searchTokens.length > 0
        ? filteredNarratorIds.length > 0
          ? queryInChunks(filteredNarratorIds, (chunk) =>
              deps.db
                .select({
                  narratorId: bookNarrators.narratorId,
                  book: {
                    id: books.id,
                    title: books.title,
                    coverPath: books.coverPath,
                    coverHash: books.coverHash,
                    updatedAt: books.updatedAt,
                    durationSec: books.durationSec,
                  },
                })
                .from(bookNarrators)
                .innerJoin(books, bookJoinCond)
                .where(inArray(bookNarrators.narratorId, chunk))
                .all()
            )
          : []
        : deps.db
            .select({
              narratorId: bookNarrators.narratorId,
              book: {
                id: books.id,
                title: books.title,
                coverPath: books.coverPath,
                coverHash: books.coverHash,
                updatedAt: books.updatedAt,
                durationSec: books.durationSec,
              },
            })
            .from(bookNarrators)
            .innerJoin(books, bookJoinCond)
            .all();

    const finishedBookIds = new Set(
      deps.db
        .select({ bookId: progress.bookId })
        .from(progress)
        .where(and(eq(progress.userId, auth.userId), eq(progress.isFinished, true)))
        .all()
        .map((r) => r.bookId)
    );
    const byNarrator = new Map<string, Array<(typeof links)[number]['book']>>();
    for (const row of links) {
      const list = byNarrator.get(row.narratorId) ?? [];
      list.push(row.book);
      byNarrator.set(row.narratorId, list);
    }

    const items = [];
    for (const n of filteredNarrators) {
      const narratorBooks = byNarrator.get(n.id) ?? [];
      if (narratorBooks.length === 0) continue;

      narratorBooks.sort((x, y) => naturalCompare(x.title, y.title));
      const totalDurationSec = narratorBooks.reduce((sum, b) => sum + b.durationSec, 0);

      items.push({
        id: n.id,
        name: n.name,
        bookCount: narratorBooks.length,
        totalDurationSec,
        previewBooks: narratorBooks.slice(0, 4).map((b) => ({
          id: b.id,
          title: b.title,
          coverUrl: buildBookCoverUrl(b.id, b.coverPath, b.coverHash, b.updatedAt),
          durationSec: b.durationSec,
          isFinished: finishedBookIds.has(b.id),
        })),
      });
    }

    items.sort((a, b) => naturalCompare(a.name, b.name));
    return c.json({ items }, 200);
  });

  // Register static /narrators/batch/check-audible (and missing routes) before /narrators/{id}.
  registerNarratorAudibleRoutes(router, deps);

  router.openapi(getNarratorRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const { libraryId } = c.req.valid('query');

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
    const narratorBooks = deps.db
      .select({ book: books })
      .from(bookNarrators)
      .innerJoin(books, bookJoinCond)
      .where(eq(bookNarrators.narratorId, id))
      .all()
      .map((r) => r.book);

    if (narratorBooks.length === 0 && isContentRestricted(auth)) {
      return c.json({ error: 'Narrator not found' }, 404);
    }

    const relMap = loadBookRelationsMap(
      deps.db,
      narratorBooks.map((b) => b.id)
    );

    // COMPAT(android < 1.22.0): Older Android APKs expect playable audio tracks on
    // narrator detail books; omit 0-track ebook-only books for those clients.
    const androidVersion = extractAndroidAppVersion(
      c.req.header('user-agent'),
      c.req.header('x-app-version')
    );
    const legacyAndroidAudioOnly =
      androidVersion !== null && compareSemver(androidVersion, '1.22.0') < 0;
    const visibleNarratorBooks = legacyAndroidAudioOnly
      ? narratorBooks.filter((b) => (relMap.get(b.id)?.trackCount ?? 0) > 0)
      : narratorBooks;

    visibleNarratorBooks.sort((x, y) => naturalCompare(x.title, y.title));
    const progressMap = getUserProgressMap(
      deps,
      auth.userId,
      visibleNarratorBooks.map((b) => b.id)
    );

    const narratorTrackOffsets = computeProgressTrackOffsets(
      deps.db,
      visibleNarratorBooks.map((b) => progressMap.get(b.id))
    );
    const totalDurationSec = visibleNarratorBooks.reduce((sum, b) => sum + b.durationSec, 0);

    const parsedCachedMissing = parseCachedAudibleMissingBooks(n.audibleMissingJson, {
      includeSeriesName: true,
    });
    const audibleMissingBooks = parsedCachedMissing
      ? attachTrackedBookIdsByAsin(deps.db, parsedCachedMissing, auth, libraryId)
      : null;
    const unmonitoredKeys = loadUnmonitoredMissingKeySet(deps.db);

    return c.json(
      {
        id: n.id,
        name: n.name,
        bookCount: visibleNarratorBooks.length,
        totalDurationSec,
        audibleMissingCount: audibleMissingBooks
          ? countMonitoredReleasedMissingBooks(audibleMissingBooks, unmonitoredKeys)
          : (n.audibleMissingCount ?? null),
        audibleCheckedAt: n.audibleCheckedAt ?? null,
        audibleCheckedRegion: n.audibleCheckedRegion ?? null,
        audibleIncludeHardcover:
          n.audibleIncludeHardcover === null || n.audibleIncludeHardcover === undefined
            ? null
            : Boolean(n.audibleIncludeHardcover),
        audibleMissingBooks,
        books: visibleNarratorBooks.map((b) =>
          serializeBookSummary(b, progressMap.get(b.id), relMap.get(b.id), undefined, undefined, {
            trackOffsetSec: narratorTrackOffsets.get(b.id) ?? 0,
          })
        ),
      },
      200
    );
  });

  router.openapi(updateNarratorRoute, async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const existing = deps.db.select().from(narrators).where(eq(narrators.id, id)).get();
    if (!existing) return c.json({ error: 'Narrator not found' }, 404);

    const nextLower = body.name.toLowerCase();
    if (nextLower !== existing.nameLower) {
      const collision = deps.db
        .select({ id: narrators.id })
        .from(narrators)
        .where(and(eq(narrators.nameLower, nextLower), ne(narrators.id, id)))
        .get();
      if (collision) {
        return c.json({ error: 'A narrator with that name already exists' }, 409);
      }
    }

    const nowIso = new Date().toISOString();
    let affectedBookIds: string[] = [];
    const tx = deps.sqlite.transaction(() => {
      deps.db
        .update(narrators)
        .set({ name: body.name, nameLower: nextLower, updatedAt: nowIso })
        .where(eq(narrators.id, id))
        .run();

      if (body.name !== existing.name) {
        affectedBookIds = deps.db
          .select({ bookId: bookNarrators.bookId })
          .from(bookNarrators)
          .where(eq(bookNarrators.narratorId, id))
          .all()
          .map((r) => r.bookId);
        const auth = c.get('auth');
        refreshBookSummaries(deps.db, affectedBookIds, nowIso, {
          actor: auth ? { userId: auth.userId, username: auth.username } : null,
          summary: `Renamed narrator "${existing.name}" → "${body.name}"`,
        });
      }
    });
    tx();

    await syncBookSidecars(deps, affectedBookIds);

    deps.events.emitLibraryUpdated('entity_updated');
    return c.json({ id, name: body.name }, 200);
  });

  router.openapi(mergeNarratorsRoute, async (c) => {
    const body = c.req.valid('json');
    const auth = c.get('auth');
    try {
      const result = await mergeNarratorGroup(
        { db: deps.db, sqlite: deps.sqlite, config: deps.config },
        body,
        { actor: auth ? { userId: auth.userId, username: auth.username } : null }
      );
      deps.events.emitLibraryUpdated('entity_updated');
      return c.json(
        {
          targetNarratorId: result.targetNarratorId,
          mergedNarratorIds: result.mergedNarratorIds,
          affectedBookCount: result.affectedBookCount,
        },
        200
      );
    } catch (err) {
      if (err instanceof MergeEntityError) {
        return c.json({ error: err.message }, err.status);
      }
      throw err;
    }
  });

  router.openapi(batchMergeNarratorsRoute, (c) => {
    const body = c.req.valid('json');
    const auth = c.get('auth');
    const job = deps.batchJobs.startBatchMergeNarrators(
      body.merges,
      auth ? { userId: auth.userId, username: auth.username } : null
    );
    return c.json(job, 202);
  });

  return router;
}

import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, eq, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import {
  authors,
  bookAuthors,
  bookNarrators,
  books,
  bookSeries,
  narrators,
  progress,
  series,
  trackedBooks,
  unmonitoredMissingBooks,
} from '../../db/schema';
import { computeWeakEtag, isNotModified } from '../../lib/etag';
import {
  countReleasedMissingBooks,
  filterMissingAudibleAuthorBooks,
  inferPreferredLanguage,
  mergeHardcoverAuthorBooks,
  searchAudibleNarratorBooks,
} from '../../lib/audible';
import { safeClientError } from '../../lib/error-response';
import { getSharedHardcoverClient } from '../../lib/hardcover-pool';
import { naturalCompare } from '../../lib/natural-sort';
import { queryInChunks } from '../../lib/sql-chunks';
import {
  matchesAllSearchTokens,
  normalizeSearchText,
  tokenizeSearchQuery,
} from '../../lib/text-search';
import {
  buildAccessibleBooksConditions,
  canAccessTrackedSeries,
  getAccessScopeEtagKey,
  isContentRestricted,
} from '../../lib/permissions';
import { computeProgressTrackOffsets } from '../../lib/progress-offset';
import { buildBookCoverUrl, serializeBookSummary } from '../../lib/serializers';
import { tolerateOptionalJsonBody } from '../../middleware/optional-json-body';
import { getUserHardcoverToken } from '../../services/hardcover-sync';
import { MergeEntityError, mergeNarratorGroup } from '../../services/merge-entities';
import { loadBookRelationsMap, refreshBookSummaries } from '../../services/relations';
import { syncBookSidecars } from '../../services/sidecar-sync';
import type { AppDependencies, HonoEnv } from '../../types';
import {
  AudibleRegionSchema,
  BatchJobSchema,
  CreateUnmonitoredMissingBookSchema,
  ErrorSchema,
  NarratorAudibleMissingResponseSchema,
  NarratorDetailSchema,
  NarratorSummarySchema,
  UnmonitoredMissingBookSchema,
  UnmonitoredMissingBooksResponseSchema,
} from '../schemas';

import {
  getUserProgressMap,
  idParam,
  libraryFilterQuery,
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

const listUnmonitoredMissingBooksRoute = createRoute({
  method: 'get',
  path: '/missing-books/unmonitored',
  tags: ['Browse'],
  summary: 'List unmonitored missing books',
  responses: {
    200: {
      description: 'List of unmonitored missing books and their keys',
      content: { 'application/json': { schema: UnmonitoredMissingBooksResponseSchema } },
    },
  },
});

const createUnmonitoredMissingBookRoute = createRoute({
  method: 'post',
  path: '/missing-books/unmonitored',
  tags: ['Browse'],
  summary: 'Unmonitor a specific missing book (admin only)',
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: CreateUnmonitoredMissingBookSchema } },
    },
  },
  responses: {
    200: {
      description: 'Unmonitored missing book record',
      content: { 'application/json': { schema: UnmonitoredMissingBookSchema } },
    },
    400: {
      description: 'Invalid request',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const deleteUnmonitoredMissingBookRoute = createRoute({
  method: 'delete',
  path: '/missing-books/unmonitored/{key}',
  tags: ['Browse'],
  summary: 'Re-monitor a specific missing book (admin only)',
  request: {
    params: z.object({ key: z.string().min(1) }),
  },
  responses: {
    200: {
      description: 'Re-monitored missing book',
      content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } },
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

    narratorBooks.sort((x, y) => naturalCompare(x.title, y.title));
    const progressMap = getUserProgressMap(
      deps,
      auth.userId,
      narratorBooks.map((b) => b.id)
    );
    const relMap = loadBookRelationsMap(
      deps.db,
      narratorBooks.map((b) => b.id)
    );

    const narratorTrackOffsets = computeProgressTrackOffsets(
      deps.db,
      narratorBooks.map((b) => progressMap.get(b.id))
    );
    const totalDurationSec = narratorBooks.reduce((sum, b) => sum + b.durationSec, 0);

    const parsedCachedMissing = parseCachedAudibleMissingBooks(n.audibleMissingJson, {
      includeSeriesName: true,
    });
    let audibleMissingBooks = parsedCachedMissing;
    if (audibleMissingBooks && audibleMissingBooks.length > 0) {
      const trackedRows = deps.db
        .select({
          id: trackedBooks.id,
          asin: trackedBooks.asin,
          libraryId: trackedBooks.libraryId,
        })
        .from(trackedBooks)
        .where(isNotNull(trackedBooks.asin))
        .all();
      const trackedBookIdByAsin = new Map<string, string>();
      for (const row of trackedRows) {
        if (!row.asin || !canAccessTrackedSeries(auth, row.libraryId, libraryId)) continue;
        trackedBookIdByAsin.set(row.asin.trim().toUpperCase(), row.id);
      }
      audibleMissingBooks = audibleMissingBooks.map((item) => {
        const trackedBookId = trackedBookIdByAsin.get(item.asin.trim().toUpperCase()) ?? null;
        return trackedBookId ? { ...item, trackedBookId } : item;
      });
    }

    return c.json(
      {
        id: n.id,
        name: n.name,
        bookCount: narratorBooks.length,
        totalDurationSec,
        audibleMissingCount: n.audibleMissingCount ?? null,
        audibleCheckedAt: n.audibleCheckedAt ?? null,
        audibleCheckedRegion: n.audibleCheckedRegion ?? null,
        audibleIncludeHardcover:
          n.audibleIncludeHardcover === null || n.audibleIncludeHardcover === undefined
            ? null
            : Boolean(n.audibleIncludeHardcover),
        audibleMissingBooks,
        books: narratorBooks.map((b) =>
          serializeBookSummary(b, progressMap.get(b.id), relMap.get(b.id), undefined, undefined, {
            trackOffsetSec: narratorTrackOffsets.get(b.id) ?? 0,
          })
        ),
      },
      200
    );
  });

  const handleNarratorAudibleMissing = async (
    c: Parameters<Parameters<typeof router.openapi<typeof getNarratorAudibleMissingRoute>>[1]>[0],
    options: {
      id: string;
      region: 'us' | 'uk' | 'ca' | 'au' | 'de' | 'fr' | 'jp' | 'it' | 'in' | 'es';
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

    const preferredLanguage = inferPreferredLanguage(
      narratorOwnedRows.map((b) => b.language),
      region
    );

    const lookupSignal = AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(12_000)]);

    const hardcoverToken = includeHardcover
      ? getUserHardcoverToken(deps.db, deps.config, auth.userId)
      : null;
    const usedHardcover = Boolean(includeHardcover && hardcoverToken);
    const hardcoverPromise = hardcoverToken
      ? getSharedHardcoverClient(hardcoverToken, deps.fetchFn)
          .searchNarratorBooks(n.name, lookupSignal)
          .catch(() => [])
      : Promise.resolve([]);

    let audibleBooks;
    try {
      audibleBooks = await searchAudibleNarratorBooks({
        narratorName: n.name,
        region,
        language: preferredLanguage,
        fetchFn: deps.fetchFn,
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

    const hardcoverBooks = await hardcoverPromise;
    const combinedBooks =
      hardcoverBooks.length > 0
        ? mergeHardcoverAuthorBooks(audibleBooks, hardcoverBooks, region)
        : audibleBooks;

    const relMap = loadBookRelationsMap(
      deps.db,
      narratorOwnedRows.map((b) => b.id)
    );

    const narratorOwnedIds = new Set(narratorOwnedRows.map((b) => b.id));
    const ownedForFilter: Array<{
      asin?: string | null;
      title: string;
      series?: Array<{ name: string; sequence?: string | null }>;
    }> = narratorOwnedRows.map((b) => ({
      asin: b.asin,
      title: b.title,
      series: (relMap.get(b.id)?.seriesList ?? []).map((s) => ({
        name: s.name,
        sequence: s.sequence,
      })),
    }));

    // Exclude exact owned ASINs across the accessible library (even if not yet tagged
    // with this narrator), while keeping alternate-narrator editions of the same title visible.
    const accessibleAsinRows = deps.db
      .select({ id: books.id, asin: books.asin })
      .from(books)
      .where(and(isNull(books.missingAt), isNotNull(books.asin), ...scope.conditions))
      .all();
    for (const row of accessibleAsinRows) {
      if (!row.asin || narratorOwnedIds.has(row.id)) continue;
      ownedForFilter.push({ asin: row.asin, title: '' });
    }

    const missing = filterMissingAudibleAuthorBooks(combinedBooks, ownedForFilter);

    const trackedRows = deps.db
      .select({
        id: trackedBooks.id,
        asin: trackedBooks.asin,
        libraryId: trackedBooks.libraryId,
      })
      .from(trackedBooks)
      .where(isNotNull(trackedBooks.asin))
      .all();
    const trackedBookIdByAsin = new Map<string, string>();
    for (const row of trackedRows) {
      if (!row.asin || !canAccessTrackedSeries(auth, row.libraryId, libraryId)) continue;
      trackedBookIdByAsin.set(row.asin.trim().toUpperCase(), row.id);
    }

    const itemsWithTracking = missing.map((item) => {
      const trackedBookId = trackedBookIdByAsin.get(item.asin.trim().toUpperCase()) ?? null;
      return trackedBookId ? { ...item, trackedBookId } : item;
    });

    const checkedAt = new Date().toISOString();
    const missingCount = countReleasedMissingBooks(missing, checkedAt.slice(0, 10));
    const upcomingCount = Math.max(0, missing.length - missingCount);

    if (persist && auth.role === 'admin') {
      let cacheMissing = missing;
      let cacheReleasedCount = missingCount;
      if (libraryId) {
        const allNarratorOwnedRows = deps.db
          .select({ book: books })
          .from(bookNarrators)
          .innerJoin(
            books,
            and(
              eq(bookNarrators.bookId, books.id),
              isNull(books.missingAt),
              isNull(books.trashedAt)
            )
          )
          .where(eq(bookNarrators.narratorId, id))
          .all()
          .map((r) => r.book);
        const allRelMap = loadBookRelationsMap(
          deps.db,
          allNarratorOwnedRows.map((b) => b.id)
        );
        const allOwnedIds = new Set(allNarratorOwnedRows.map((b) => b.id));
        const allOwnedForFilter: Array<{
          asin?: string | null;
          title: string;
          series?: Array<{ name: string; sequence?: string | null }>;
        }> = allNarratorOwnedRows.map((b) => ({
          asin: b.asin,
          title: b.title,
          series: (allRelMap.get(b.id)?.seriesList ?? []).map((s) => ({
            name: s.name,
            sequence: s.sequence,
          })),
        }));
        const allAsinRows = deps.db
          .select({ id: books.id, asin: books.asin })
          .from(books)
          .where(and(isNull(books.missingAt), isNull(books.trashedAt), isNotNull(books.asin)))
          .all();
        for (const row of allAsinRows) {
          if (!row.asin || allOwnedIds.has(row.id)) continue;
          allOwnedForFilter.push({ asin: row.asin, title: '' });
        }
        cacheMissing = filterMissingAudibleAuthorBooks(combinedBooks, allOwnedForFilter);
        cacheReleasedCount = countReleasedMissingBooks(cacheMissing, checkedAt.slice(0, 10));
      }

      deps.db
        .update(narrators)
        .set({
          audibleMissingCount: cacheReleasedCount,
          audibleMissingJson: JSON.stringify(cacheMissing),
          audibleCheckedAt: checkedAt,
          audibleCheckedRegion: region,
          audibleIncludeHardcover: usedHardcover,
          updatedAt: checkedAt,
        })
        .where(eq(narrators.id, id))
        .run();
    }

    return c.json(
      {
        narratorId: n.id,
        narratorName: n.name,
        region,
        checkedAt,
        includeHardcover: usedHardcover,
        missingCount,
        upcomingCount,
        items: itemsWithTracking,
      },
      200
    );
  };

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

  router.openapi(listUnmonitoredMissingBooksRoute, async (c) => {
    const auth = c.get('auth');
    const allRows = deps.db
      .select()
      .from(unmonitoredMissingBooks)
      .orderBy(asc(unmonitoredMissingBooks.createdAt))
      .all();

    let rows = allRows;
    if (isContentRestricted(auth) && allRows.length > 0) {
      const access = buildAccessibleBooksConditions(auth);
      const accessibleSeriesIds = new Set<string>();
      const accessibleAuthorMissingAsins = new Set<string>();

      if (!access.impossible) {
        const seriesWithAccessibleBooks = deps.db
          .select({ seriesId: bookSeries.seriesId })
          .from(bookSeries)
          .innerJoin(books, eq(bookSeries.bookId, books.id))
          .where(and(isNull(books.missingAt), isNull(books.trashedAt), ...access.conditions))
          .all();
        for (const row of seriesWithAccessibleBooks) {
          accessibleSeriesIds.add(row.seriesId);
        }

        const authorsWithAccessibleBooks = deps.db
          .select({ audibleMissingJson: authors.audibleMissingJson })
          .from(authors)
          .innerJoin(bookAuthors, eq(bookAuthors.authorId, authors.id))
          .innerJoin(books, eq(bookAuthors.bookId, books.id))
          .where(and(isNull(books.missingAt), isNull(books.trashedAt), ...access.conditions))
          .all();
        for (const row of authorsWithAccessibleBooks) {
          if (!row.audibleMissingJson) continue;
          try {
            const parsed = JSON.parse(row.audibleMissingJson) as unknown;
            if (!Array.isArray(parsed)) continue;
            for (const entry of parsed) {
              const asin =
                entry &&
                typeof entry === 'object' &&
                'asin' in entry &&
                typeof entry.asin === 'string'
                  ? entry.asin.trim().toUpperCase()
                  : '';
              if (asin) accessibleAuthorMissingAsins.add(asin);
            }
          } catch {
            // ignore malformed JSON
          }
        }
        const narratorsWithAccessibleBooks = deps.db
          .select({ audibleMissingJson: narrators.audibleMissingJson })
          .from(narrators)
          .innerJoin(bookNarrators, eq(bookNarrators.narratorId, narrators.id))
          .innerJoin(books, eq(bookNarrators.bookId, books.id))
          .where(and(isNull(books.missingAt), isNull(books.trashedAt), ...access.conditions))
          .all();
        for (const row of narratorsWithAccessibleBooks) {
          if (!row.audibleMissingJson) continue;
          try {
            const parsed = JSON.parse(row.audibleMissingJson) as unknown;
            if (!Array.isArray(parsed)) continue;
            for (const entry of parsed) {
              const asin =
                entry &&
                typeof entry === 'object' &&
                'asin' in entry &&
                typeof entry.asin === 'string'
                  ? entry.asin.trim().toUpperCase()
                  : '';
              if (asin) accessibleAuthorMissingAsins.add(asin);
            }
          } catch {
            // ignore malformed JSON
          }
        }
      }

      const trackedSeriesRows = deps.db
        .select({ id: series.id, trackedLibraryId: series.trackedLibraryId })
        .from(series)
        .where(or(eq(series.tracked, true), isNotNull(series.trackedLibraryId)))
        .all();
      for (const s of trackedSeriesRows) {
        if (!accessibleSeriesIds.has(s.id) && canAccessTrackedSeries(auth, s.trackedLibraryId)) {
          accessibleSeriesIds.add(s.id);
        }
      }

      const trackedBookRows = deps.db
        .select({ asin: trackedBooks.asin, libraryId: trackedBooks.libraryId })
        .from(trackedBooks)
        .where(isNotNull(trackedBooks.asin))
        .all();
      for (const tb of trackedBookRows) {
        if (tb.asin && canAccessTrackedSeries(auth, tb.libraryId)) {
          accessibleAuthorMissingAsins.add(tb.asin.trim().toUpperCase());
        }
      }

      rows = allRows.filter((row) => {
        if (row.seriesId && accessibleSeriesIds.has(row.seriesId)) {
          return true;
        }
        if (row.asin && accessibleAuthorMissingAsins.has(row.asin.trim().toUpperCase())) {
          return true;
        }
        return false;
      });
    }

    return c.json(
      {
        items: rows,
        keys: rows.map((r) => r.key),
      },
      200
    );
  });

  router.openapi(createUnmonitoredMissingBookRoute, async (c) => {
    const body = c.req.valid('json');
    const nowIso = new Date().toISOString();
    const record = {
      key: body.key,
      asin: body.asin ?? null,
      seriesId: body.seriesId ?? null,
      sequence: body.sequence ?? null,
      title: body.title,
      authorLabel: body.authorLabel ?? null,
      seriesName: body.seriesName ?? null,
      createdAt: nowIso,
    };

    deps.db
      .insert(unmonitoredMissingBooks)
      .values(record)
      .onConflictDoUpdate({
        target: unmonitoredMissingBooks.key,
        set: {
          asin: record.asin,
          seriesId: record.seriesId,
          sequence: record.sequence,
          title: record.title,
          authorLabel: record.authorLabel,
          seriesName: record.seriesName,
        },
      })
      .run();

    deps.events.emitLibraryUpdated('entity_updated');
    return c.json(record, 200);
  });

  router.openapi(deleteUnmonitoredMissingBookRoute, async (c) => {
    const { key } = c.req.valid('param');
    deps.db.delete(unmonitoredMissingBooks).where(eq(unmonitoredMissingBooks.key, key)).run();
    deps.events.emitLibraryUpdated('entity_updated');
    return c.json({ ok: true }, 200);
  });

  return router;
}

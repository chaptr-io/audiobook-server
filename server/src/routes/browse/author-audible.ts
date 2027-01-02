import { rmSync } from 'node:fs';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, eq, isNull, ne } from 'drizzle-orm';
import { authors, bookAuthors, books } from '../../db/schema';
import {
  fetchRemoteImage,
  filterMissingAudibleAuthorBooks,
  inferPreferredLanguage,
  mergeHardcoverAuthorBooks,
  searchAudibleAuthorBooks,
  searchAudnexusAuthors,
} from '../../lib/audible';
import { invalidateCoverThumbnail } from '../../lib/cover-thumbs';
import { safeClientError } from '../../lib/error-response';
import { getSharedHardcoverClient } from '../../lib/hardcover-pool';
import { buildAccessibleBooksConditions, isContentRestricted } from '../../lib/permissions';
import { getUserHardcoverToken } from '../../services/hardcover-sync';
import { tolerateOptionalJsonBody } from '../../middleware/optional-json-body';
import { loadBookRelationsMap, refreshBookSummaries } from '../../services/relations';
import type { AppDependencies, HonoEnv } from '../../types';
import {
  AudibleRegionSchema,
  AudnexusAuthorMatchSchema,
  AuthorAudibleMissingResponseSchema,
  BatchJobSchema,
  ErrorSchema,
} from '../schemas';
import { saveAuthorPortraitBytes } from './author-images';
import {
  countMonitoredReleasedMissingBooks,
  idParam,
  loadUnmonitoredMissingKeySet,
  resolveAuthorImageFullPath,
} from './shared';
import { syncBookSidecars } from '../../services/sidecar-sync';

const getAuthorAudibleMissingRoute = createRoute({
  method: 'get',
  path: '/authors/{id}/audible-missing',
  tags: ['Browse'],
  summary: 'Look up missing books for an author on Audible (read-only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: idParam,
    query: z.object({
      region: AudibleRegionSchema.optional().default('us'),
      libraryId: z.string().uuid().optional(),
    }),
  },
  responses: {
    200: {
      description: 'Missing books found on Audible for this author',
      content: { 'application/json': { schema: AuthorAudibleMissingResponseSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    404: {
      description: 'Author not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    502: {
      description: 'Audible lookup failed',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const refreshAuthorAudibleMissingRoute = createRoute({
  method: 'post',
  path: '/authors/{id}/audible-missing/refresh',
  tags: ['Browse'],
  summary: 'Look up and persist missing Audible books for an author (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: idParam,
    query: z.object({
      region: AudibleRegionSchema.optional().default('us'),
      libraryId: z.string().uuid().optional(),
    }),
  },
  responses: {
    200: {
      description: 'Missing books found and cached for this author',
      content: { 'application/json': { schema: AuthorAudibleMissingResponseSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Author not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    502: {
      description: 'Audible lookup failed',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const searchAudnexusAuthorsRoute = createRoute({
  method: 'get',
  path: '/authors/audnexus/search',
  tags: ['Browse'],
  summary: 'Search Audnexus for author portraits and bios (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      name: z.string().trim().optional(),
      asin: z.string().trim().optional(),
      region: AudibleRegionSchema.optional(),
    }),
  },
  responses: {
    200: {
      description: 'Matching Audnexus author profiles',
      content: {
        'application/json': {
          schema: z.object({ items: z.array(AudnexusAuthorMatchSchema) }),
        },
      },
    },
    400: { description: 'Invalid query', content: { 'application/json': { schema: ErrorSchema } } },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const batchMatchAuthorsRoute = createRoute({
  method: 'post',
  path: '/authors/batch/match',
  tags: ['Browse'],
  summary: 'Queue sequential Audnexus photo & bio matching for multiple authors (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: z.object({
            authorIds: z.array(z.string().uuid()).min(1).max(2000).optional(),
            libraryId: z.string().uuid().optional(),
            region: AudibleRegionSchema.optional().default('us'),
            overwriteImage: z.boolean().optional().default(false),
            overwriteBio: z.boolean().optional().default(false),
          }),
        },
      },
    },
  },
  responses: {
    202: {
      description: 'Batch author match job started',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    400: {
      description: 'No authors to match',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const batchCheckAuthorsAudibleRoute = createRoute({
  method: 'post',
  path: '/authors/batch/check-audible',
  tags: ['Browse'],
  summary: 'Queue sequential Audible missing-book checks for multiple authors (admin only)',
  security: [{ BearerAuth: [] }],
  middleware: [tolerateOptionalJsonBody] as const,
  request: {
    body: {
      required: false,
      content: {
        'application/json': {
          schema: z.object({
            authorIds: z.array(z.string().uuid()).min(1).max(2000).optional(),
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
      description: 'Batch author Audible check job started',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    400: {
      description: 'No authors to check',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const applyAudnexusAuthorRoute = createRoute({
  method: 'post',
  path: '/authors/{id}/audnexus/apply',
  tags: ['Browse'],
  summary: 'Apply Audnexus author bio, name, and/or portrait image (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: idParam,
    body: {
      required: true,
      content: {
        'application/json': {
          schema: z.object({
            name: z.string().trim().min(1).max(300).optional(),
            bio: z.string().max(10000).nullable().optional(),
            imageUrl: z.string().trim().url().nullable().optional(),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Applied author metadata',
      content: {
        'application/json': {
          schema: z.object({
            author: z.object({
              id: z.string().uuid(),
              name: z.string(),
              bio: z.string().nullable(),
              imageUrl: z.string().nullable(),
              updatedAt: z.string().datetime(),
            }),
            imageUpdated: z.boolean(),
            imageError: z.string().nullable(),
          }),
        },
      },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Author not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Author name already exists',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const AUTHOR_MISSING_CACHE_TTL_MS = 2 * 60_000;
const AUTHOR_MISSING_CACHE_MAX_ENTRIES = 60;
const authorMissingResponseCache = new Map<
  string,
  { payload: Record<string, unknown>; expiresAtMs: number }
>();

export function registerAuthorAudibleRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
  router.openapi(searchAudnexusAuthorsRoute, async (c) => {
    const { name, asin, region } = c.req.valid('query');
    if (!name && !asin) {
      return c.json({ error: 'Provide an author name or ASIN to search' }, 400);
    }
    const items = await searchAudnexusAuthors(
      { name, asin, region: region ?? 'us' },
      deps.fetchFn,
      c.req.raw.signal
    );
    return c.json({ items }, 200);
  });

  router.openapi(batchMatchAuthorsRoute, (c) => {
    const body = c.req.valid('json');
    let targetIds = body.authorIds ? Array.from(new Set(body.authorIds)) : [];

    if (targetIds.length === 0) {
      const bookJoinCond = body.libraryId
        ? and(
            eq(bookAuthors.bookId, books.id),
            isNull(books.missingAt),
            isNull(books.trashedAt),
            eq(books.libraryId, body.libraryId)
          )
        : and(eq(bookAuthors.bookId, books.id), isNull(books.missingAt), isNull(books.trashedAt));
      const rows = deps.db
        .select({ authorId: bookAuthors.authorId })
        .from(bookAuthors)
        .innerJoin(books, bookJoinCond)
        .all();
      targetIds = Array.from(new Set(rows.map((r) => r.authorId)));
    }

    if (targetIds.length === 0) {
      return c.json({ error: 'No authors found to match' }, 400);
    }

    const job = deps.batchJobs.startBatchMatchAuthors(targetIds, {
      region: body.region,
      overwriteImage: body.overwriteImage,
      overwriteBio: body.overwriteBio,
    });
    return c.json(job, 202);
  });

  router.openapi(batchCheckAuthorsAudibleRoute, async (c) => {
    const auth = c.get('auth');
    if (auth.role !== 'admin') {
      return c.json({ error: 'Admin privileges required' }, 403);
    }
    const body = c.req.valid('json') ?? { region: 'us' as const, onlyUnchecked: false };
    const region = body.region ?? 'us';
    const onlyUnchecked = body.onlyUnchecked ?? false;
    const scope = buildAccessibleBooksConditions(auth, body.libraryId);
    if (scope.impossible) {
      return c.json({ error: 'No authors found to check' }, 400);
    }

    const bookJoinCond = and(
      eq(bookAuthors.bookId, books.id),
      isNull(books.missingAt),
      ...scope.conditions
    );
    const linkedAuthorRows = deps.db
      .select({ authorId: bookAuthors.authorId })
      .from(bookAuthors)
      .innerJoin(books, bookJoinCond)
      .all();

    const requestedAuthorIds = body.authorIds ? new Set(body.authorIds) : null;
    const activeAuthorIds = new Set(linkedAuthorRows.map((r) => r.authorId));
    const allAuthors = deps.db.select().from(authors).orderBy(asc(authors.nameLower)).all();
    const targetIds = allAuthors
      .filter((a) => activeAuthorIds.has(a.id))
      .filter((a) => (requestedAuthorIds ? requestedAuthorIds.has(a.id) : true))
      .filter((a) => !(onlyUnchecked && a.audibleCheckedAt && a.audibleCheckedRegion === region))
      .map((a) => a.id);

    if (targetIds.length === 0) {
      return c.json({ error: 'No authors to check' }, 400);
    }

    const job = deps.batchJobs.startBatchCheckAuthorsAudible(targetIds, {
      region,
      onlyUnchecked,
    });
    return c.json(job, 202);
  });

  const handleAuthorAudibleMissing = async (
    c: import('hono').Context<HonoEnv>,
    params: {
      id: string;
      region: z.infer<typeof AudibleRegionSchema>;
      libraryId?: string;
      persist: boolean;
    }
  ) => {
    const auth = c.get('auth');
    const { id, region, libraryId, persist } = params;

    const a = deps.db.select().from(authors).where(eq(authors.id, id)).get();
    if (!a) return c.json({ error: 'Author not found' }, 404);

    const scope = buildAccessibleBooksConditions(auth, libraryId);
    if (scope.impossible) {
      return c.json({ error: 'Author not found' }, 404);
    }

    const bookJoinCond = and(
      eq(bookAuthors.bookId, books.id),
      isNull(books.missingAt),
      ...scope.conditions
    );
    const ownedRows = deps.db
      .select({ book: books })
      .from(bookAuthors)
      .innerJoin(books, bookJoinCond)
      .where(eq(bookAuthors.authorId, id))
      .all()
      .map((r) => r.book);

    if (ownedRows.length === 0 && isContentRestricted(auth)) {
      return c.json({ error: 'Author not found' }, 404);
    }

    const useResponseCache = !persist && (!deps.fetchFn || deps.fetchFn === fetch);
    const cacheKey = `${auth.userId}:${id}:${region}:${libraryId ?? 'all'}`;
    if (useResponseCache) {
      const cached = authorMissingResponseCache.get(cacheKey);
      if (cached && cached.expiresAtMs > Date.now()) {
        return c.json(cached.payload as never, 200);
      }
      if (cached) authorMissingResponseCache.delete(cacheKey);
    }

    const relMap = loadBookRelationsMap(
      deps.db,
      ownedRows.map((b) => b.id)
    );

    const preferredLanguage = inferPreferredLanguage(
      ownedRows.map((b) => b.language),
      region
    );

    const lookupSignal = AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(12_000)]);

    const hardcoverToken = getUserHardcoverToken(deps.db, deps.config, auth.userId);
    const hardcoverPromise = hardcoverToken
      ? getSharedHardcoverClient(hardcoverToken, deps.fetchFn)
          .searchAuthorBooks(a.name, lookupSignal)
          .catch(() => [])
      : Promise.resolve([]);

    let audibleBooks;
    try {
      audibleBooks = await searchAudibleAuthorBooks({
        authorName: a.name,
        region,
        language: preferredLanguage,
        fetchFn: deps.fetchFn,
        signal: lookupSignal,
      });
    } catch (err) {
      return c.json(
        {
          error: safeClientError(err, 'Audible lookup failed', {
            logContext: 'author-audible-missing',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        502
      );
    }

    const hardcoverBooks = await hardcoverPromise;
    const combinedBooks = mergeHardcoverAuthorBooks(audibleBooks, hardcoverBooks, region);

    const ownedForFilter = ownedRows.map((b) => ({
      asin: b.asin,
      title: b.title,
      series: (relMap.get(b.id)?.seriesList ?? []).map((s) => ({
        name: s.name,
        sequence: s.sequence,
      })),
    }));

    const missing = filterMissingAudibleAuthorBooks(combinedBooks, ownedForFilter);
    const unmonitoredKeys = loadUnmonitoredMissingKeySet(deps.db);
    const releasedCount = countMonitoredReleasedMissingBooks(missing, unmonitoredKeys);
    const checkedAt = new Date().toISOString();

    if (persist && auth.role === 'admin') {
      let cacheMissing = missing;
      let cacheReleasedCount = releasedCount;
      if (libraryId) {
        const allOwnedRows = deps.db
          .select({ book: books })
          .from(bookAuthors)
          .innerJoin(
            books,
            and(eq(bookAuthors.bookId, books.id), isNull(books.missingAt), isNull(books.trashedAt))
          )
          .where(eq(bookAuthors.authorId, id))
          .all()
          .map((r) => r.book);
        const allRelMap = loadBookRelationsMap(
          deps.db,
          allOwnedRows.map((b) => b.id)
        );
        const allOwnedForFilter = allOwnedRows.map((b) => ({
          asin: b.asin,
          title: b.title,
          series: (allRelMap.get(b.id)?.seriesList ?? []).map((s) => ({
            name: s.name,
            sequence: s.sequence,
          })),
        }));
        cacheMissing = filterMissingAudibleAuthorBooks(combinedBooks, allOwnedForFilter);
        cacheReleasedCount = countMonitoredReleasedMissingBooks(cacheMissing, unmonitoredKeys);
      }

      deps.db
        .update(authors)
        .set({
          audibleMissingCount: cacheReleasedCount,
          audibleMissingJson: JSON.stringify(cacheMissing),
          audibleCheckedAt: checkedAt,
          audibleCheckedRegion: region,
          updatedAt: checkedAt,
        })
        .where(eq(authors.id, id))
        .run();
    }

    const responsePayload = {
      authorId: a.id,
      authorName: a.name,
      region,
      checkedAt,
      missingCount: releasedCount,
      items: missing,
    };

    if (useResponseCache) {
      if (authorMissingResponseCache.size >= AUTHOR_MISSING_CACHE_MAX_ENTRIES) {
        const oldestKey = authorMissingResponseCache.keys().next().value;
        if (oldestKey !== undefined) authorMissingResponseCache.delete(oldestKey);
      }
      authorMissingResponseCache.set(cacheKey, {
        payload: responsePayload,
        expiresAtMs: Date.now() + AUTHOR_MISSING_CACHE_TTL_MS,
      });
    }

    return c.json(responsePayload, 200);
  };

  router.openapi(getAuthorAudibleMissingRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { region, libraryId } = c.req.valid('query');
    return handleAuthorAudibleMissing(c, { id, region, libraryId, persist: false });
  });

  router.openapi(refreshAuthorAudibleMissingRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { region, libraryId } = c.req.valid('query');
    return handleAuthorAudibleMissing(c, { id, region, libraryId, persist: true });
  });

  router.openapi(applyAudnexusAuthorRoute, async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const existing = deps.db.select().from(authors).where(eq(authors.id, id)).get();
    if (!existing) return c.json({ error: 'Author not found' }, 404);

    const nextName = body.name ?? existing.name;
    const nextLower = nextName.toLowerCase();

    if (nextLower !== existing.nameLower) {
      const collision = deps.db
        .select({ id: authors.id })
        .from(authors)
        .where(and(eq(authors.nameLower, nextLower), ne(authors.id, id)))
        .get();
      if (collision) {
        return c.json({ error: 'An author with that name already exists' }, 409);
      }
    }

    let nextImagePath = existing.imagePath;
    let nextImageHash = existing.imageHash;
    let imageUpdated = false;
    let imageError: string | null = null;

    if (body.imageUrl) {
      try {
        const downloaded = await fetchRemoteImage(body.imageUrl, deps.fetchFn, c.req.raw.signal);
        const saved = await saveAuthorPortraitBytes(
          deps.config.coversDir,
          existing.id,
          downloaded.bytes,
          downloaded.ext
        );
        nextImagePath = saved.relImagePath;
        nextImageHash = saved.imageHash;
        invalidateCoverThumbnail(deps.config.coversDir, `author-${existing.id}`);
        if (existing.imagePath && existing.imagePath !== saved.relImagePath) {
          const oldPath = resolveAuthorImageFullPath(deps.config.coversDir, existing.imagePath);
          if (oldPath) {
            try {
              rmSync(oldPath, { force: true });
            } catch {
              // ignore cleanup errors
            }
          }
        }
        imageUpdated = true;
      } catch (err) {
        imageError = err instanceof Error ? err.message : 'Failed to download author portrait';
      }
    }

    const nextBio = body.bio !== undefined ? body.bio : existing.bio;
    const nowIso = new Date().toISOString();

    let affectedBookIds: string[] = [];
    const tx = deps.sqlite.transaction(() => {
      deps.db
        .update(authors)
        .set({
          name: nextName,
          nameLower: nextLower,
          bio: nextBio,
          imagePath: nextImagePath,
          imageHash: nextImageHash,
          updatedAt: nowIso,
        })
        .where(eq(authors.id, id))
        .run();

      if (nextName !== existing.name) {
        affectedBookIds = deps.db
          .select({ bookId: bookAuthors.bookId })
          .from(bookAuthors)
          .where(eq(bookAuthors.authorId, id))
          .all()
          .map((r) => r.bookId);
        const auth = c.get('auth');
        refreshBookSummaries(deps.db, affectedBookIds, nowIso, {
          actor: auth ? { userId: auth.userId, username: auth.username } : null,
          summary: `Renamed author "${existing.name}" → "${nextName}"`,
        });
      }
    });
    tx();

    await syncBookSidecars(deps, affectedBookIds);

    deps.events.emitLibraryUpdated('entity_updated');
    return c.json(
      {
        author: {
          id,
          name: nextName,
          bio: nextBio,
          imageUrl: nextImagePath ? `/api/authors/${id}/image` : null,
          updatedAt: nowIso,
        },
        imageUpdated,
        imageError,
      },
      200
    );
  });
}

import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, eq } from 'drizzle-orm';
import { books, userHardcoverBooks } from '../../db/schema';
import { cleanString, fetchAudibleBookReviews, type FetchLike } from '../../lib/audible';
import { type HardcoverClient, scoreBookMatch } from '../../lib/hardcover';
import { getSharedHardcoverClient } from '../../lib/hardcover-pool';
import { canAccessBook } from '../../lib/permissions';
import { getUserHardcoverToken } from '../../services/hardcover-sync';
import type { AppDependencies, HonoEnv } from '../../types';
import { AudibleRegionSchema, ErrorSchema } from '../schemas';

const BookReviewsResponseSchema = z
  .object({
    source: z.string().nullable(),
    availableProviders: z.array(z.enum(['audible', 'hardcover'])),
    region: AudibleRegionSchema,
    sourceUrl: z.string().nullable(),
    overallRating: z.number().nullable(),
    performanceRating: z.number().nullable(),
    storyRating: z.number().nullable(),
    ratingCount: z.number().int().nullable(),
    starCounts: z
      .object({
        1: z.number().int().nonnegative(),
        2: z.number().int().nonnegative(),
        3: z.number().int().nonnegative(),
        4: z.number().int().nonnegative(),
        5: z.number().int().nonnegative(),
      })
      .nullable(),
    page: z.number().int().min(1),
    hasMore: z.boolean(),
    reviews: z.array(
      z.object({
        id: z.string(),
        title: z.string().nullable(),
        body: z.string(),
        authorName: z.string(),
        submissionDate: z.string().nullable(),
        overallRating: z.number().nullable(),
        performanceRating: z.number().nullable(),
        storyRating: z.number().nullable(),
        helpfulCount: z.number().int().nullable(),
      })
    ),
  })
  .openapi('BookReviewsResponse');

const getBookReviewsRoute = createRoute({
  method: 'get',
  path: '/{id}/reviews',
  tags: ['Books'],
  summary: 'Fetch customer reviews and rating breakdown for a book from Audible',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({ id: z.string().uuid() }),
    query: z.object({
      region: AudibleRegionSchema.optional().default('us'),
      page: z.coerce.number().int().min(1).max(100).optional().default(1),
      sort: z.enum(['helpful', 'recent']).optional().default('helpful'),
      provider: z.enum(['audible', 'hardcover']).optional(),
      star: z.coerce.number().int().min(1).max(5).optional(),
    }),
  },
  responses: {
    200: {
      description: 'Customer reviews and rating breakdown',
      content: { 'application/json': { schema: BookReviewsResponseSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const REVIEWS_CACHE_TTL_MS = 15 * 60 * 1000;
const REVIEWS_CACHE_MAX_ENTRIES = 100;
const HARDCOVER_ID_CACHE_TTL_MS = 15 * 60 * 1000;
const HARDCOVER_ID_CACHE_MAX_ENTRIES = 200;
const HARDCOVER_REVIEW_MIN_MATCH_SCORE = 0.65;
const reviewsCache = new Map<
  string,
  { expiresAt: number; data: Omit<z.infer<typeof BookReviewsResponseSchema>, 'availableProviders'> }
>();
const hardcoverBookIdCache = new Map<
  string,
  { expiresAt: number; hardcoverBookId: number | null }
>();

function getSharedHardcoverReviewClient(token: string, fetchFn: FetchLike): HardcoverClient {
  return getSharedHardcoverClient(token, fetchFn);
}

export function registerBookMatchReviewsRoutes(
  router: OpenAPIHono<HonoEnv>,
  deps: AppDependencies
) {
  router.openapi(getBookReviewsRoute, async (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const { region, page, sort, provider: requestedProvider, star } = c.req.valid('query');

    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || !canAccessBook(auth, book) || (book.trashedAt !== null && auth.role !== 'admin')) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const fetchFn = deps.fetchFn ?? fetch;
    const signal = c.req.raw.signal;
    const asin = cleanString(book.asin);
    const hardcoverToken = getUserHardcoverToken(deps.db, deps.config, auth.userId);
    const availableProviders: Array<'audible' | 'hardcover'> = [];
    if (asin) availableProviders.push('audible');
    if (hardcoverToken) availableProviders.push('hardcover');

    const activeProvider: 'audible' | 'hardcover' | null =
      requestedProvider && availableProviders.includes(requestedProvider)
        ? requestedProvider
        : (availableProviders[0] ?? null);

    if (!activeProvider) {
      return c.json(
        {
          source: book.ratingSource ?? null,
          availableProviders,
          region,
          sourceUrl: null,
          overallRating: book.rating ?? null,
          performanceRating: null,
          storyRating: null,
          ratingCount: book.ratingCount ?? null,
          starCounts: null,
          page,
          hasMore: false,
          reviews: [],
        },
        200
      );
    }

    const emptyHardcoverReviews = () => ({
      source: 'hardcover' as const,
      availableProviders,
      region,
      sourceUrl: null,
      overallRating: null,
      performanceRating: null,
      storyRating: null,
      ratingCount: null,
      starCounts: null,
      page,
      hasMore: false,
      reviews: [],
    });

    if (activeProvider === 'hardcover' && hardcoverToken) {
      const client = getSharedHardcoverReviewClient(hardcoverToken, fetchFn);
      try {
        const now = Date.now();
        let hardcoverBookId: number | null =
          deps.db
            .select({ hardcoverBookId: userHardcoverBooks.hardcoverBookId })
            .from(userHardcoverBooks)
            .where(
              and(eq(userHardcoverBooks.userId, auth.userId), eq(userHardcoverBooks.bookId, id))
            )
            .get()?.hardcoverBookId ?? null;

        const idCacheKey = `${id}:${asin ?? ''}:${cleanString(book.isbn) ?? ''}:${book.title}:${book.author ?? ''}`;
        let resolvedFromIdCache = false;
        if (!hardcoverBookId) {
          const cachedId = hardcoverBookIdCache.get(idCacheKey);
          if (cachedId && cachedId.expiresAt > now) {
            hardcoverBookId = cachedId.hardcoverBookId;
            resolvedFromIdCache = true;
          }
        }

        if (!hardcoverBookId && !resolvedFromIdCache) {
          const byIds = await client.findEditionsByIdentifiers(
            {
              asin: asin ?? undefined,
              isbn: cleanString(book.isbn) ?? undefined,
            },
            { signal }
          );
          hardcoverBookId = byIds[0]?.id ?? null;

          if (!hardcoverBookId) {
            const query = [book.title, book.author].filter(Boolean).join(' ');
            if (query) {
              const hits = await client.searchBooks(query, 5, {
                signal,
                includeEditions: false,
              });
              let bestScore = 0;
              let bestId: number | null = null;
              for (const hit of hits) {
                const score = scoreBookMatch(
                  { title: book.title, author: book.author },
                  { title: hit.title, authors: hit.authors }
                );
                if (score > bestScore) {
                  bestScore = score;
                  bestId = hit.id;
                }
              }
              if (bestId !== null && bestScore >= HARDCOVER_REVIEW_MIN_MATCH_SCORE) {
                hardcoverBookId = bestId;
              }
            }
          }

          if (hardcoverBookIdCache.size >= HARDCOVER_ID_CACHE_MAX_ENTRIES) {
            const oldestKey = hardcoverBookIdCache.keys().next().value;
            if (oldestKey) hardcoverBookIdCache.delete(oldestKey);
          }
          hardcoverBookIdCache.set(idCacheKey, {
            expiresAt: now + HARDCOVER_ID_CACHE_TTL_MS,
            hardcoverBookId,
          });
        }

        if (!hardcoverBookId) {
          return c.json(emptyHardcoverReviews(), 200);
        }

        const cacheKey = `hc:${hardcoverBookId}:${sort}:${star ?? 0}:${page}`;
        const cached = reviewsCache.get(cacheKey);
        if (cached && cached.expiresAt > now) {
          return c.json({ ...cached.data, availableProviders }, 200);
        }

        const hcRes = await client.getBookReviews(
          hardcoverBookId,
          { page, sort, star },
          { signal }
        );
        const payload = {
          source: 'hardcover',
          region,
          sourceUrl: hcRes.slug ? `https://hardcover.app/books/${hcRes.slug}` : null,
          overallRating: hcRes.rating,
          performanceRating: null,
          storyRating: null,
          ratingCount: hcRes.ratingsCount,
          starCounts: hcRes.starCounts,
          page: hcRes.page,
          hasMore: hcRes.hasMore,
          reviews: hcRes.reviews,
        };
        if (reviewsCache.size >= REVIEWS_CACHE_MAX_ENTRIES) {
          const oldestKey = reviewsCache.keys().next().value;
          if (oldestKey) reviewsCache.delete(oldestKey);
        }
        reviewsCache.set(cacheKey, { expiresAt: now + REVIEWS_CACHE_TTL_MS, data: payload });
        return c.json({ ...payload, availableProviders }, 200);
      } catch {
        if (requestedProvider !== 'hardcover' && asin) {
          // Fall through to Audible when provider wasn't explicitly pinned
        } else {
          return c.json(emptyHardcoverReviews(), 200);
        }
      }
    }

    const cacheKey = `audible:${asin}:${region}:${sort}:${star ?? 0}:${page}`;
    const now = Date.now();
    const cached = reviewsCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return c.json({ ...cached.data, availableProviders }, 200);
    }

    const result = await fetchAudibleBookReviews(asin!, region, fetchFn, signal, {
      page,
      sort,
      star,
    });
    if (reviewsCache.size >= REVIEWS_CACHE_MAX_ENTRIES) {
      const oldestKey = reviewsCache.keys().next().value;
      if (oldestKey) reviewsCache.delete(oldestKey);
    }
    reviewsCache.set(cacheKey, { expiresAt: now + REVIEWS_CACHE_TTL_MS, data: result });

    return c.json({ ...result, availableProviders }, 200);
  });
}

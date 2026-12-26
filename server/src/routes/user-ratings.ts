import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { and, eq } from 'drizzle-orm';
import { books, userBookRatings } from '../db/schema';
import { canAccessBook } from '../lib/permissions';
import { createAuthMiddleware } from '../middleware/auth';
import type { AppDependencies, HonoEnv } from '../types';
import { ErrorSchema } from './schemas';

const HalfStarRatingSchema = z
  .number()
  .min(0.5)
  .max(5)
  .refine((val) => Math.abs(val * 2 - Math.round(val * 2)) < 1e-6, {
    message: 'Rating must be in 0.5 increments between 0.5 and 5.0',
  });

const UpsertUserRatingBodySchema = z
  .object({
    rating: HalfStarRatingSchema.nullable().optional(),
    review: z.string().max(10000).nullable().optional(),
  })
  .openapi('UpsertUserRatingRequest');

const UserRatingResponseSchema = z
  .object({
    bookId: z.string().uuid(),
    rating: z.number().nullable(),
    review: z.string().nullable(),
    createdAt: z.string().nullable(),
    updatedAt: z.string().nullable(),
  })
  .openapi('UserRatingResponse');

const upsertUserRatingRoute = createRoute({
  method: 'put',
  path: '/books/{id}/user-rating',
  tags: ['Books'],
  summary: 'Set or update the current user rating and private review for a book',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    body: {
      required: true,
      content: {
        'application/json': {
          schema: UpsertUserRatingBodySchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Updated user rating and review',
      content: {
        'application/json': {
          schema: UserRatingResponseSchema,
        },
      },
    },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const deleteUserRatingRoute = createRoute({
  method: 'delete',
  path: '/books/{id}/user-rating',
  tags: ['Books'],
  summary: 'Delete the current user rating and private review for a book',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
  },
  responses: {
    200: {
      description: 'Deleted user rating and review',
      content: {
        'application/json': {
          schema: z.object({ ok: z.literal(true) }),
        },
      },
    },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function createUserRatingRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();
  const authMiddleware = createAuthMiddleware(deps);

  router.use('/books/*', authMiddleware);

  router.openapi(upsertUserRatingRoute, (c) => {
    const auth = c.get('auth');
    const { id: bookId } = c.req.valid('param');
    const body = c.req.valid('json');

    const book = deps.db.select().from(books).where(eq(books.id, bookId)).get();
    if (!book || !canAccessBook(auth, book)) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const existing = deps.db
      .select()
      .from(userBookRatings)
      .where(and(eq(userBookRatings.userId, auth.userId), eq(userBookRatings.bookId, bookId)))
      .get();

    const nextRating =
      body.rating !== undefined
        ? body.rating === null
          ? null
          : Math.round(body.rating * 2) / 2
        : (existing?.rating ?? null);

    let nextReview: string | null;
    if (body.review !== undefined) {
      const trimmed = body.review === null ? '' : body.review.trim();
      nextReview = trimmed.length > 0 ? trimmed : null;
    } else {
      nextReview = existing?.review ?? null;
    }

    const ratingChanged = (existing?.rating ?? null) !== nextRating;
    const reviewChanged = (existing?.review ?? null) !== nextReview;

    if (nextRating === null && nextReview === null) {
      if (existing) {
        deps.db
          .delete(userBookRatings)
          .where(and(eq(userBookRatings.userId, auth.userId), eq(userBookRatings.bookId, bookId)))
          .run();
      }
      if ((ratingChanged || reviewChanged) && deps.hardcoverSync) {
        void deps.hardcoverSync
          .syncBookRatingToHardcover(auth.userId, bookId, {
            ...(ratingChanged ? { rating: null } : {}),
            ...(reviewChanged ? { review: null } : {}),
          })
          .catch(() => {});
      }
      return c.json(
        {
          bookId,
          rating: null,
          review: null,
          createdAt: null,
          updatedAt: null,
        },
        200
      );
    }

    const nowIso = new Date().toISOString();
    const createdAt = existing?.createdAt ?? nowIso;

    deps.db
      .insert(userBookRatings)
      .values({
        userId: auth.userId,
        bookId,
        rating: nextRating,
        review: nextReview,
        createdAt,
        updatedAt: nowIso,
      })
      .onConflictDoUpdate({
        target: [userBookRatings.userId, userBookRatings.bookId],
        set: {
          rating: nextRating,
          review: nextReview,
          updatedAt: nowIso,
        },
      })
      .run();

    if ((ratingChanged || reviewChanged) && deps.hardcoverSync) {
      void deps.hardcoverSync
        .syncBookRatingToHardcover(auth.userId, bookId, {
          ...(ratingChanged ? { rating: nextRating } : {}),
          ...(reviewChanged ? { review: nextReview } : {}),
        })
        .catch(() => {});
    }

    return c.json(
      {
        bookId,
        rating: nextRating,
        review: nextReview,
        createdAt,
        updatedAt: nowIso,
      },
      200
    );
  });

  router.openapi(deleteUserRatingRoute, (c) => {
    const auth = c.get('auth');
    const { id: bookId } = c.req.valid('param');

    const book = deps.db.select().from(books).where(eq(books.id, bookId)).get();
    if (!book || !canAccessBook(auth, book)) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const existing = deps.db
      .select()
      .from(userBookRatings)
      .where(and(eq(userBookRatings.userId, auth.userId), eq(userBookRatings.bookId, bookId)))
      .get();

    if (existing) {
      deps.db
        .delete(userBookRatings)
        .where(and(eq(userBookRatings.userId, auth.userId), eq(userBookRatings.bookId, bookId)))
        .run();
      if ((existing.rating !== null || existing.review !== null) && deps.hardcoverSync) {
        void deps.hardcoverSync
          .syncBookRatingToHardcover(auth.userId, bookId, {
            ...(existing.rating !== null ? { rating: null } : {}),
            ...(existing.review !== null ? { review: null } : {}),
          })
          .catch(() => {});
      }
    }

    return c.json({ ok: true as const }, 200);
  });

  return router;
}

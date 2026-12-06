import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { books, userQueueItems } from '../db/schema';
import { canAccessBook } from '../lib/permissions';
import { createAuthMiddleware } from '../middleware/auth';
import type { AppDependencies, AuthContext, HonoEnv } from '../types';
import { serializeShelfBooks } from './collections';

const AddQueueBodySchema = z.object({
  bookIds: z.array(z.string().min(1)).min(1).max(200),
  position: z.enum(['end', 'next']).optional().default('end'),
});

const ReorderQueueBodySchema = z.object({
  bookIds: z.array(z.string().min(1)).max(2000),
});

const BookIdParamSchema = z.object({
  bookId: z.string().min(1),
});

function loadUserQueue(deps: AppDependencies, auth: AuthContext) {
  const entries = deps.db
    .select({
      bookId: userQueueItems.bookId,
      sortOrder: userQueueItems.sortOrder,
      addedAt: userQueueItems.addedAt,
    })
    .from(userQueueItems)
    .where(eq(userQueueItems.userId, auth.userId))
    .orderBy(asc(userQueueItems.sortOrder), asc(userQueueItems.addedAt))
    .all();

  return serializeShelfBooks(deps, auth, entries);
}

export function createQueueRoutes(deps: AppDependencies) {
  const app = new OpenAPIHono<HonoEnv>();
  app.use('*', createAuthMiddleware(deps));

  const getQueueRoute = createRoute({
    method: 'get',
    path: '/',
    tags: ['Queue'],
    security: [{ BearerAuth: [] }],
    responses: { 200: { description: 'Current user Up-Next playback queue' } },
  });

  app.openapi(getQueueRoute, (c) => {
    const auth = c.get('auth');
    const items = loadUserQueue(deps, auth);
    return c.json({ items }, 200);
  });

  const addQueueRoute = createRoute({
    method: 'post',
    path: '/',
    tags: ['Queue'],
    security: [{ BearerAuth: [] }],
    request: {
      body: { content: { 'application/json': { schema: AddQueueBodySchema } } },
    },
    responses: { 200: { description: 'Updated queue' } },
  });

  app.openapi(addQueueRoute, (c) => {
    const auth = c.get('auth');
    const { bookIds, position } = c.req.valid('json');
    const uniqueIds = Array.from(new Set(bookIds));

    const accessible = deps.db
      .select({
        id: books.id,
        libraryId: books.libraryId,
        explicit: books.explicit,
        missingAt: books.missingAt,
      })
      .from(books)
      .where(and(inArray(books.id, uniqueIds), isNull(books.trashedAt), isNull(books.missingAt)))
      .all()
      .filter((b) => canAccessBook(auth, b));

    const validSet = new Set(accessible.map((b) => b.id));
    const filteredIds = uniqueIds.filter((id) => validSet.has(id));
    const now = new Date().toISOString();

    if (filteredIds.length > 0) {
      deps.db.transaction((tx) => {
        const existing = tx
          .select({
            bookId: userQueueItems.bookId,
            addedAt: userQueueItems.addedAt,
          })
          .from(userQueueItems)
          .where(eq(userQueueItems.userId, auth.userId))
          .orderBy(asc(userQueueItems.sortOrder), asc(userQueueItems.addedAt))
          .all();

        const existingMap = new Map(existing.map((e) => [e.bookId, e.addedAt]));
        const incomingSet = new Set(filteredIds);
        const remaining = existing.map((e) => e.bookId).filter((id) => !incomingSet.has(id));
        const nextOrder =
          position === 'next' ? [...filteredIds, ...remaining] : [...remaining, ...filteredIds];

        tx.delete(userQueueItems).where(eq(userQueueItems.userId, auth.userId)).run();
        nextOrder.forEach((bookId, idx) => {
          tx.insert(userQueueItems)
            .values({
              userId: auth.userId,
              bookId,
              sortOrder: idx,
              addedAt: existingMap.get(bookId) ?? now,
            })
            .run();
        });
      });
    }

    const items = loadUserQueue(deps, auth);
    return c.json({ items }, 200);
  });

  const reorderQueueRoute = createRoute({
    method: 'put',
    path: '/reorder',
    tags: ['Queue'],
    security: [{ BearerAuth: [] }],
    request: {
      body: { content: { 'application/json': { schema: ReorderQueueBodySchema } } },
    },
    responses: { 200: { description: 'Reordered queue' } },
  });

  app.openapi(reorderQueueRoute, (c) => {
    const auth = c.get('auth');
    const { bookIds } = c.req.valid('json');

    deps.db.transaction((tx) => {
      bookIds.forEach((bookId, idx) => {
        tx.update(userQueueItems)
          .set({ sortOrder: idx })
          .where(and(eq(userQueueItems.userId, auth.userId), eq(userQueueItems.bookId, bookId)))
          .run();
      });
    });

    const items = loadUserQueue(deps, auth);
    return c.json({ items }, 200);
  });

  const popQueueRoute = createRoute({
    method: 'post',
    path: '/pop',
    tags: ['Queue'],
    security: [{ BearerAuth: [] }],
    responses: { 200: { description: 'Popped next queued book and remaining queue' } },
  });

  app.openapi(popQueueRoute, (c) => {
    const auth = c.get('auth');
    const current = loadUserQueue(deps, auth);
    if (current.length === 0) {
      return c.json({ nextBook: null, items: [] }, 200);
    }

    const [nextBook, ...rest] = current;
    deps.db
      .delete(userQueueItems)
      .where(and(eq(userQueueItems.userId, auth.userId), eq(userQueueItems.bookId, nextBook!.id)))
      .run();

    return c.json({ nextBook: nextBook!, items: rest }, 200);
  });

  const removeQueueItemRoute = createRoute({
    method: 'delete',
    path: '/{bookId}',
    tags: ['Queue'],
    security: [{ BearerAuth: [] }],
    request: { params: BookIdParamSchema },
    responses: { 200: { description: 'Removed book from queue' } },
  });

  app.openapi(removeQueueItemRoute, (c) => {
    const auth = c.get('auth');
    const { bookId } = c.req.valid('param');
    deps.db
      .delete(userQueueItems)
      .where(and(eq(userQueueItems.userId, auth.userId), eq(userQueueItems.bookId, bookId)))
      .run();
    const items = loadUserQueue(deps, auth);
    return c.json({ items }, 200);
  });

  const clearQueueRoute = createRoute({
    method: 'delete',
    path: '/',
    tags: ['Queue'],
    security: [{ BearerAuth: [] }],
    responses: { 200: { description: 'Cleared queue' } },
  });

  app.openapi(clearQueueRoute, (c) => {
    const auth = c.get('auth');
    deps.db.delete(userQueueItems).where(eq(userQueueItems.userId, auth.userId)).run();
    return c.json({ items: [] }, 200);
  });

  return app;
}

import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, eq, inArray, isNull, or } from 'drizzle-orm';
import {
  type Book,
  books,
  collectionBooks,
  collections,
  progress,
  tracks,
  users,
} from '../db/schema';
import { type CoverAmbientPalette, parseCoverPaletteJson } from '../lib/cover-palette';
import { generateId } from '../lib/crypto';
import { canAccessBook } from '../lib/permissions';
import { createAuthMiddleware } from '../middleware/auth';
import type { AppDependencies, AuthContext, HonoEnv } from '../types';

const CreateCollectionBodySchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).nullable().optional(),
  isShared: z.boolean().optional().default(false),
});

const UpdateCollectionBodySchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(1000).nullable().optional(),
  isShared: z.boolean().optional(),
});

const CollectionBooksBodySchema = z.object({
  bookIds: z.array(z.string().min(1)).min(1).max(500),
});

const ReorderCollectionBooksBodySchema = z.object({
  bookIds: z.array(z.string().min(1)).max(2000),
});

const CollectionIdParamSchema = z.object({
  id: z.string().min(1),
});

const CollectionBookParamSchema = z.object({
  id: z.string().min(1),
  bookId: z.string().min(1),
});

export interface SerializedShelfBook {
  id: string;
  libraryId: string | null;
  title: string;
  subtitle: string | null;
  author: string | null;
  narrator: string | null;
  series: string | null;
  seriesIndex: string | null;
  durationSec: number;
  trackCount: number;
  hasCover: boolean;
  coverUrl: string | null;
  coverPalette: CoverAmbientPalette | null;
  sortOrder: number;
  addedAt: string;
  progress: {
    trackId: string | null;
    positionSec: number;
    isFinished: boolean;
  } | null;
}

export function serializeShelfBooks(
  deps: AppDependencies,
  auth: AuthContext,
  orderedEntries: Array<{ bookId: string; sortOrder: number; addedAt: string }>
): SerializedShelfBook[] {
  if (orderedEntries.length === 0) return [];
  const bookIds = orderedEntries.map((e) => e.bookId);

  const bookRows = deps.db
    .select()
    .from(books)
    .where(and(inArray(books.id, bookIds), isNull(books.trashedAt), isNull(books.missingAt)))
    .all();

  const bookMap = new Map<string, Book>();
  for (const b of bookRows) {
    if (canAccessBook(auth, b)) {
      bookMap.set(b.id, b);
    }
  }
  if (bookMap.size === 0) return [];

  const accessibleIds = Array.from(bookMap.keys());
  const trackRows = deps.db
    .select({ bookId: tracks.bookId })
    .from(tracks)
    .where(and(inArray(tracks.bookId, accessibleIds), isNull(tracks.missingAt)))
    .all();
  const trackCountMap = new Map<string, number>();
  for (const t of trackRows) {
    trackCountMap.set(t.bookId, (trackCountMap.get(t.bookId) ?? 0) + 1);
  }

  const progRows = deps.db
    .select()
    .from(progress)
    .where(and(eq(progress.userId, auth.userId), inArray(progress.bookId, accessibleIds)))
    .all();
  const progMap = new Map(progRows.map((p) => [p.bookId, p]));

  const out: SerializedShelfBook[] = [];
  for (const entry of orderedEntries) {
    const b = bookMap.get(entry.bookId);
    if (!b) continue;
    const p = progMap.get(b.id);
    const hasCover = Boolean(b.coverPath);
    out.push({
      id: b.id,
      libraryId: b.libraryId,
      title: b.title,
      subtitle: b.subtitle,
      author: b.author,
      narrator: b.narrator,
      series: b.series,
      seriesIndex: b.seriesIndex,
      durationSec: b.durationSec,
      trackCount: trackCountMap.get(b.id) ?? 0,
      hasCover,
      coverUrl: hasCover ? `/api/books/${b.id}/cover` : null,
      coverPalette: hasCover ? parseCoverPaletteJson(b.coverPaletteJson) : null,
      sortOrder: entry.sortOrder,
      addedAt: entry.addedAt,
      progress: p
        ? {
            trackId: p.trackId,
            positionSec: p.positionSec,
            isFinished: p.isFinished,
          }
        : null,
    });
  }
  return out;
}

export function createCollectionRoutes(deps: AppDependencies) {
  const app = new OpenAPIHono<HonoEnv>();
  app.use('*', createAuthMiddleware(deps));

  const listRoute = createRoute({
    method: 'get',
    path: '/',
    tags: ['Collections'],
    security: [{ BearerAuth: [] }],
    responses: { 200: { description: 'List of user and shared collections' } },
  });

  app.openapi(listRoute, (c) => {
    const auth = c.get('auth');
    const rows = deps.db
      .select()
      .from(collections)
      .where(or(eq(collections.userId, auth.userId), eq(collections.isShared, true)))
      .orderBy(asc(collections.name))
      .all();

    if (rows.length === 0) {
      return c.json({ items: [] }, 200);
    }

    const colIds = rows.map((r) => r.id);
    const ownerIds = Array.from(new Set(rows.map((r) => r.userId)));
    const ownerRows = deps.db
      .select({ id: users.id, username: users.username })
      .from(users)
      .where(inArray(users.id, ownerIds))
      .all();
    const ownerMap = new Map(ownerRows.map((u) => [u.id, u.username]));

    const memberRows = deps.db
      .select({
        collectionId: collectionBooks.collectionId,
        bookId: collectionBooks.bookId,
        sortOrder: collectionBooks.sortOrder,
      })
      .from(collectionBooks)
      .where(inArray(collectionBooks.collectionId, colIds))
      .orderBy(asc(collectionBooks.sortOrder), asc(collectionBooks.addedAt))
      .all();

    const allBookIds = Array.from(new Set(memberRows.map((m) => m.bookId)));
    const accessibleBookMap = new Map<string, { hasCover: boolean }>();
    if (allBookIds.length > 0) {
      const bookRows = deps.db
        .select({
          id: books.id,
          libraryId: books.libraryId,
          explicit: books.explicit,
          missingAt: books.missingAt,
          coverPath: books.coverPath,
        })
        .from(books)
        .where(and(inArray(books.id, allBookIds), isNull(books.trashedAt), isNull(books.missingAt)))
        .all();
      for (const b of bookRows) {
        if (canAccessBook(auth, b)) {
          accessibleBookMap.set(b.id, { hasCover: Boolean(b.coverPath) });
        }
      }
    }

    const membersByCol = new Map<string, string[]>();
    for (const m of memberRows) {
      if (!accessibleBookMap.has(m.bookId)) continue;
      const list = membersByCol.get(m.collectionId) ?? [];
      list.push(m.bookId);
      membersByCol.set(m.collectionId, list);
    }

    const items = rows.map((row) => {
      const bookIds = membersByCol.get(row.id) ?? [];
      const previewCoverUrls = bookIds
        .filter((id) => accessibleBookMap.get(id)?.hasCover)
        .slice(0, 4)
        .map((id) => `/api/books/${id}/cover`);
      return {
        id: row.id,
        userId: row.userId,
        ownerUsername: ownerMap.get(row.userId) ?? null,
        name: row.name,
        description: row.description,
        isShared: row.isShared,
        canEdit: row.userId === auth.userId || auth.role === 'admin',
        bookCount: bookIds.length,
        bookIds,
        previewCoverUrls,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      };
    });

    return c.json({ items }, 200);
  });

  const createCollectionRoute = createRoute({
    method: 'post',
    path: '/',
    tags: ['Collections'],
    security: [{ BearerAuth: [] }],
    request: {
      body: { content: { 'application/json': { schema: CreateCollectionBodySchema } } },
    },
    responses: {
      201: { description: 'Collection created' },
      403: { description: 'Only admins can create shared collections' },
    },
  });

  app.openapi(createCollectionRoute, (c) => {
    const auth = c.get('auth');
    const body = c.req.valid('json');
    if (body.isShared && auth.role !== 'admin') {
      return c.json({ error: 'Only administrators can create shared collections' }, 403);
    }

    const now = new Date().toISOString();
    const id = generateId();
    deps.db
      .insert(collections)
      .values({
        id,
        userId: auth.userId,
        name: body.name,
        description: body.description?.trim() || null,
        isShared: body.isShared,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    c.header('Location', `/api/collections/${id}`);
    return c.json(
      {
        collection: {
          id,
          userId: auth.userId,
          ownerUsername: auth.username,
          name: body.name,
          description: body.description?.trim() || null,
          isShared: body.isShared,
          canEdit: true,
          bookCount: 0,
          bookIds: [],
          previewCoverUrls: [],
          createdAt: now,
          updatedAt: now,
        },
      },
      201
    );
  });

  const getCollectionRoute = createRoute({
    method: 'get',
    path: '/{id}',
    tags: ['Collections'],
    security: [{ BearerAuth: [] }],
    request: { params: CollectionIdParamSchema },
    responses: {
      200: { description: 'Collection details and ordered books' },
      404: { description: 'Collection not found' },
    },
  });

  app.openapi(getCollectionRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const row = deps.db.select().from(collections).where(eq(collections.id, id)).get();
    if (!row || (row.userId !== auth.userId && !row.isShared)) {
      return c.json({ error: 'Collection not found' }, 404);
    }

    const owner = deps.db
      .select({ username: users.username })
      .from(users)
      .where(eq(users.id, row.userId))
      .get();

    const entries = deps.db
      .select({
        bookId: collectionBooks.bookId,
        sortOrder: collectionBooks.sortOrder,
        addedAt: collectionBooks.addedAt,
      })
      .from(collectionBooks)
      .where(eq(collectionBooks.collectionId, id))
      .orderBy(asc(collectionBooks.sortOrder), asc(collectionBooks.addedAt))
      .all();

    const serializedBooks = serializeShelfBooks(deps, auth, entries);

    return c.json(
      {
        collection: {
          id: row.id,
          userId: row.userId,
          ownerUsername: owner?.username ?? null,
          name: row.name,
          description: row.description,
          isShared: row.isShared,
          canEdit: row.userId === auth.userId || auth.role === 'admin',
          bookCount: serializedBooks.length,
          bookIds: serializedBooks.map((b) => b.id),
          previewCoverUrls: serializedBooks
            .filter((b) => b.hasCover && b.coverUrl)
            .slice(0, 4)
            .map((b) => b.coverUrl!),
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
          books: serializedBooks,
        },
      },
      200
    );
  });

  const updateCollectionRoute = createRoute({
    method: 'patch',
    path: '/{id}',
    tags: ['Collections'],
    security: [{ BearerAuth: [] }],
    request: {
      params: CollectionIdParamSchema,
      body: { content: { 'application/json': { schema: UpdateCollectionBodySchema } } },
    },
    responses: {
      200: { description: 'Collection updated' },
      403: { description: 'Forbidden' },
      404: { description: 'Not found' },
    },
  });

  app.openapi(updateCollectionRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const row = deps.db.select().from(collections).where(eq(collections.id, id)).get();
    if (!row) return c.json({ error: 'Collection not found' }, 404);
    if (row.userId !== auth.userId && auth.role !== 'admin') {
      return c.json({ error: 'You do not have permission to edit this collection' }, 403);
    }
    if (body.isShared !== undefined && body.isShared !== row.isShared && auth.role !== 'admin') {
      return c.json({ error: 'Only administrators can change collection sharing' }, 403);
    }

    const now = new Date().toISOString();
    const nextName = body.name ?? row.name;
    const nextDescription =
      body.description === undefined ? row.description : body.description?.trim() || null;
    const nextShared = body.isShared ?? row.isShared;

    deps.db
      .update(collections)
      .set({
        name: nextName,
        description: nextDescription,
        isShared: nextShared,
        updatedAt: now,
      })
      .where(eq(collections.id, id))
      .run();

    return c.json(
      {
        collection: {
          ...row,
          name: nextName,
          description: nextDescription,
          isShared: nextShared,
          updatedAt: now,
          canEdit: true,
        },
      },
      200
    );
  });

  const deleteCollectionRoute = createRoute({
    method: 'delete',
    path: '/{id}',
    tags: ['Collections'],
    security: [{ BearerAuth: [] }],
    request: { params: CollectionIdParamSchema },
    responses: {
      200: { description: 'Collection deleted' },
      403: { description: 'Forbidden' },
      404: { description: 'Not found' },
    },
  });

  app.openapi(deleteCollectionRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const row = deps.db.select().from(collections).where(eq(collections.id, id)).get();
    if (!row) return c.json({ error: 'Collection not found' }, 404);
    if (row.userId !== auth.userId && auth.role !== 'admin') {
      return c.json({ error: 'You do not have permission to delete this collection' }, 403);
    }
    deps.db.delete(collections).where(eq(collections.id, id)).run();
    return c.json({ deleted: true, id }, 200);
  });

  const addBooksRoute = createRoute({
    method: 'post',
    path: '/{id}/books',
    tags: ['Collections'],
    security: [{ BearerAuth: [] }],
    request: {
      params: CollectionIdParamSchema,
      body: { content: { 'application/json': { schema: CollectionBooksBodySchema } } },
    },
    responses: {
      200: { description: 'Books added to collection' },
      403: { description: 'Forbidden' },
      404: { description: 'Not found' },
    },
  });

  app.openapi(addBooksRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const { bookIds } = c.req.valid('json');
    const row = deps.db.select().from(collections).where(eq(collections.id, id)).get();
    if (!row) return c.json({ error: 'Collection not found' }, 404);
    if (row.userId !== auth.userId && auth.role !== 'admin') {
      return c.json({ error: 'You do not have permission to modify this collection' }, 403);
    }

    const uniqueIds = Array.from(new Set(bookIds));
    const existingBooks = deps.db
      .select({
        id: books.id,
        libraryId: books.libraryId,
        explicit: books.explicit,
        missingAt: books.missingAt,
      })
      .from(books)
      .where(and(inArray(books.id, uniqueIds), isNull(books.trashedAt)))
      .all()
      .filter((b) => canAccessBook(auth, b));

    const validIds = new Set(existingBooks.map((b) => b.id));
    const now = new Date().toISOString();

    let addedCount = 0;
    deps.db.transaction((tx) => {
      const currentRows = tx
        .select({ bookId: collectionBooks.bookId, sortOrder: collectionBooks.sortOrder })
        .from(collectionBooks)
        .where(eq(collectionBooks.collectionId, id))
        .all();
      const alreadyIn = new Set(currentRows.map((r) => r.bookId));
      let nextOrder = currentRows.reduce((max, r) => Math.max(max, r.sortOrder), -1) + 1;

      for (const bookId of uniqueIds) {
        if (!validIds.has(bookId) || alreadyIn.has(bookId)) continue;
        tx.insert(collectionBooks)
          .values({ collectionId: id, bookId, sortOrder: nextOrder, addedAt: now })
          .run();
        nextOrder += 1;
        addedCount += 1;
      }

      if (addedCount > 0) {
        tx.update(collections).set({ updatedAt: now }).where(eq(collections.id, id)).run();
      }
    });

    return c.json({ addedCount }, 200);
  });

  const removeBookRoute = createRoute({
    method: 'delete',
    path: '/{id}/books/{bookId}',
    tags: ['Collections'],
    security: [{ BearerAuth: [] }],
    request: { params: CollectionBookParamSchema },
    responses: {
      200: { description: 'Book removed from collection' },
      403: { description: 'Forbidden' },
      404: { description: 'Not found' },
    },
  });

  app.openapi(removeBookRoute, (c) => {
    const auth = c.get('auth');
    const { id, bookId } = c.req.valid('param');
    const row = deps.db.select().from(collections).where(eq(collections.id, id)).get();
    if (!row) return c.json({ error: 'Collection not found' }, 404);
    if (row.userId !== auth.userId && auth.role !== 'admin') {
      return c.json({ error: 'You do not have permission to modify this collection' }, 403);
    }

    deps.db.transaction((tx) => {
      tx.delete(collectionBooks)
        .where(and(eq(collectionBooks.collectionId, id), eq(collectionBooks.bookId, bookId)))
        .run();
      tx.update(collections)
        .set({ updatedAt: new Date().toISOString() })
        .where(eq(collections.id, id))
        .run();
    });

    return c.json({ removed: true, bookId }, 200);
  });

  const reorderBooksRoute = createRoute({
    method: 'put',
    path: '/{id}/books/reorder',
    tags: ['Collections'],
    security: [{ BearerAuth: [] }],
    request: {
      params: CollectionIdParamSchema,
      body: { content: { 'application/json': { schema: ReorderCollectionBooksBodySchema } } },
    },
    responses: {
      200: { description: 'Collection order updated' },
      403: { description: 'Forbidden' },
      404: { description: 'Not found' },
    },
  });

  app.openapi(reorderBooksRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const { bookIds } = c.req.valid('json');
    const row = deps.db.select().from(collections).where(eq(collections.id, id)).get();
    if (!row) return c.json({ error: 'Collection not found' }, 404);
    if (row.userId !== auth.userId && auth.role !== 'admin') {
      return c.json({ error: 'You do not have permission to modify this collection' }, 403);
    }

    const now = new Date().toISOString();
    deps.db.transaction((tx) => {
      bookIds.forEach((bookId, index) => {
        tx.update(collectionBooks)
          .set({ sortOrder: index })
          .where(and(eq(collectionBooks.collectionId, id), eq(collectionBooks.bookId, bookId)))
          .run();
      });
      tx.update(collections).set({ updatedAt: now }).where(eq(collections.id, id)).run();
    });

    return c.json({ reordered: true }, 200);
  });

  return app;
}

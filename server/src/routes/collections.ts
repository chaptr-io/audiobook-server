import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, eq, inArray, isNotNull, isNull, or } from 'drizzle-orm';
import {
  type Book,
  books,
  bookVersions,
  collectionBooks,
  collections,
  progress,
  tracks,
  users,
} from '../db/schema';
import { compareSemver, extractAndroidAppVersion } from '../lib/android-client-version';
import { type CoverAmbientPalette, parseCoverPaletteJson } from '../lib/cover-palette';
import { generateId } from '../lib/crypto';
import { canAccessBook } from '../lib/permissions';
import { computeProgressTrackOffsets } from '../lib/progress-offset';
import { createAuthMiddleware } from '../middleware/auth';
import {
  evaluateSmartCollection,
  evaluateSmartCollectionsBatch,
  getSmartCollectionFilterOptions,
  parseSmartRulesJson,
  SmartCollectionOptionsSchema,
  type SmartCollectionRules,
  SmartCollectionRulesSchema,
} from '../services/smart-collections';
import type { AppDependencies, AuthContext, HonoEnv } from '../types';
import { CoverAmbientPaletteSchema, ErrorSchema, nullableRef } from './schemas';

const ShelfBookItemSchema = z
  .object({
    id: z.string(),
    libraryId: z.string().nullable(),
    title: z.string(),
    subtitle: z.string().nullable(),
    author: z.string().nullable(),
    narrator: z.string().nullable(),
    series: z.string().nullable(),
    seriesIndex: z.string().nullable(),
    durationSec: z.number(),
    trackCount: z.number().int().nonnegative(),
    hasCover: z.boolean(),
    coverUrl: z.string().nullable(),
    coverPalette: nullableRef(CoverAmbientPaletteSchema),
    sortOrder: z.number().int(),
    addedAt: z.string(),
    progress: z
      .object({
        trackId: z.string().nullable(),
        positionSec: z.number(),
        overallPositionSec: z.number(),
        isFinished: z.boolean(),
      })
      .nullable(),
  })
  .openapi('ShelfBookItem');

const CollectionSummarySchema = z
  .object({
    id: z.string(),
    userId: z.string(),
    ownerUsername: z.string().nullable(),
    name: z.string(),
    description: z.string().nullable(),
    isShared: z.boolean(),
    isSmart: z.boolean(),
    smartRules: nullableRef(SmartCollectionRulesSchema),
    canEdit: z.boolean(),
    bookCount: z.number().int().nonnegative(),
    bookIds: z.array(z.string()),
    previewCoverUrls: z.array(z.string()),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi('CollectionSummary');

const CollectionDetailSchema = CollectionSummarySchema.extend({
  books: z.array(ShelfBookItemSchema),
}).openapi('CollectionDetail');

const UpdatedCollectionSchema = z.object({
  id: z.string(),
  userId: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  isShared: z.boolean(),
  isSmart: z.boolean(),
  smartRules: nullableRef(SmartCollectionRulesSchema),
  canEdit: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const CreateCollectionBodySchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(1000).nullable().optional(),
    isShared: z.boolean().optional().default(false),
    isSmart: z.boolean().optional().default(false),
    smartRules: nullableRef(SmartCollectionRulesSchema).optional(),
  })
  .superRefine((body, ctx) => {
    if (body.isSmart && !body.smartRules) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Smart collections require at least one rule',
        path: ['smartRules'],
      });
    }
  });

const UpdateCollectionBodySchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(1000).nullable().optional(),
  isShared: z.boolean().optional(),
  smartRules: SmartCollectionRulesSchema.optional(),
});

const SmartCollectionPreviewBodySchema = z.object({
  smartRules: SmartCollectionRulesSchema,
});

const SmartCollectionPreviewItemSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    author: z.string().nullable(),
    hasCover: z.boolean(),
    coverUrl: z.string().nullable(),
  })
  .openapi('SmartCollectionPreviewItem');

const SmartCollectionPreviewResponseSchema = z
  .object({
    bookCount: z.number().int().nonnegative(),
    bookIds: z.array(z.string()),
    previewBooks: z.array(SmartCollectionPreviewItemSchema),
  })
  .openapi('SmartCollectionPreview');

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
    overallPositionSec: number;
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
  const excludedVersionRows = deps.db
    .select({ id: bookVersions.id })
    .from(bookVersions)
    .where(
      and(
        inArray(bookVersions.bookId, accessibleIds),
        or(eq(bookVersions.isPrimary, false), isNotNull(bookVersions.trashedAt))
      )
    )
    .all();
  const excludedVersionIds = new Set(excludedVersionRows.map((v) => v.id));
  const trackRows = deps.db
    .select({ bookId: tracks.bookId, versionId: tracks.versionId })
    .from(tracks)
    .where(and(inArray(tracks.bookId, accessibleIds), isNull(tracks.missingAt)))
    .all();
  const trackCountMap = new Map<string, number>();
  for (const t of trackRows) {
    if (t.versionId && excludedVersionIds.has(t.versionId)) continue;
    trackCountMap.set(t.bookId, (trackCountMap.get(t.bookId) ?? 0) + 1);
  }

  const progRows = deps.db
    .select()
    .from(progress)
    .where(and(eq(progress.userId, auth.userId), inArray(progress.bookId, accessibleIds)))
    .all();
  const progMap = new Map(progRows.map((p) => [p.bookId, p]));
  const trackOffsets = computeProgressTrackOffsets(deps.db, progRows);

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
            overallPositionSec: (trackOffsets.get(b.id) ?? 0) + p.positionSec,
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
    responses: {
      200: {
        description: 'List of user and shared collections',
        content: {
          'application/json': {
            schema: z.object({ items: z.array(CollectionSummarySchema) }),
          },
        },
      },
    },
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

    const manualColIds = rows.filter((r) => !r.isSmart).map((r) => r.id);
    const smartRuleInputs: Array<{ id: string; rules: SmartCollectionRules }> = [];
    const parsedSmartRulesById = new Map<string, SmartCollectionRules | null>();
    for (const r of rows) {
      if (r.isSmart) {
        const parsed = parseSmartRulesJson(r.smartRulesJson);
        parsedSmartRulesById.set(r.id, parsed);
        if (parsed) {
          smartRuleInputs.push({ id: r.id, rules: parsed });
        }
      }
    }

    const ownerIds = Array.from(new Set(rows.map((r) => r.userId)));
    const ownerRows = deps.db
      .select({ id: users.id, username: users.username })
      .from(users)
      .where(inArray(users.id, ownerIds))
      .all();
    const ownerMap = new Map(ownerRows.map((u) => [u.id, u.username]));

    const memberRows =
      manualColIds.length > 0
        ? deps.db
            .select({
              collectionId: collectionBooks.collectionId,
              bookId: collectionBooks.bookId,
              sortOrder: collectionBooks.sortOrder,
            })
            .from(collectionBooks)
            .where(inArray(collectionBooks.collectionId, manualColIds))
            .orderBy(asc(collectionBooks.sortOrder), asc(collectionBooks.addedAt))
            .all()
        : [];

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

    const smartMatchesByCol = evaluateSmartCollectionsBatch(deps, auth, smartRuleInputs);

    const items = rows.map((row) => {
      if (row.isSmart) {
        const matched = smartMatchesByCol.get(row.id) ?? [];
        const bookIds = matched.map((b) => b.id);
        const previewCoverUrls = matched
          .filter((b) => b.hasCover)
          .slice(0, 4)
          .map((b) => `/api/books/${b.id}/cover`);
        return {
          id: row.id,
          userId: row.userId,
          ownerUsername: ownerMap.get(row.userId) ?? null,
          name: row.name,
          description: row.description,
          isShared: row.isShared,
          isSmart: true,
          smartRules: parsedSmartRulesById.get(row.id) ?? null,
          canEdit: row.userId === auth.userId || auth.role === 'admin',
          bookCount: bookIds.length,
          bookIds,
          previewCoverUrls,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        };
      }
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
        isSmart: false,
        smartRules: null,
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

  const smartOptionsRoute = createRoute({
    method: 'get',
    path: '/smart-options',
    tags: ['Collections'],
    security: [{ BearerAuth: [] }],
    responses: {
      200: {
        description: 'Autocomplete options for smart collection rules',
        content: {
          'application/json': {
            schema: SmartCollectionOptionsSchema,
          },
        },
      },
    },
  });

  app.openapi(smartOptionsRoute, (c) => {
    const auth = c.get('auth');
    return c.json(getSmartCollectionFilterOptions(deps, auth), 200);
  });

  const previewSmartRoute = createRoute({
    method: 'post',
    path: '/preview',
    tags: ['Collections'],
    security: [{ BearerAuth: [] }],
    request: {
      body: {
        required: true,
        content: { 'application/json': { schema: SmartCollectionPreviewBodySchema } },
      },
    },
    responses: {
      200: {
        description: 'Live preview of matching books for draft smart collection rules',
        content: {
          'application/json': {
            schema: SmartCollectionPreviewResponseSchema,
          },
        },
      },
    },
  });

  app.openapi(previewSmartRoute, (c) => {
    const auth = c.get('auth');
    const { smartRules } = c.req.valid('json');
    const matched = evaluateSmartCollection(deps, auth, smartRules);
    return c.json(
      {
        bookCount: matched.length,
        bookIds: matched.map((b) => b.id),
        previewBooks: matched.slice(0, 12).map((b) => ({
          id: b.id,
          title: b.title,
          author: b.author,
          hasCover: b.hasCover,
          coverUrl: b.hasCover ? `/api/books/${b.id}/cover` : null,
        })),
      },
      200
    );
  });

  const createCollectionRoute = createRoute({
    method: 'post',
    path: '/',
    tags: ['Collections'],
    security: [{ BearerAuth: [] }],
    request: {
      body: {
        required: true,
        content: { 'application/json': { schema: CreateCollectionBodySchema } },
      },
    },
    responses: {
      201: {
        description: 'Collection created',
        content: {
          'application/json': {
            schema: z.object({ collection: CollectionSummarySchema }),
          },
        },
      },
      403: {
        description: 'Only admins can create shared collections',
        content: { 'application/json': { schema: ErrorSchema } },
      },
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
    const isSmart = Boolean(body.isSmart);
    const smartRules = isSmart ? (body.smartRules ?? null) : null;
    const smartRulesJson = smartRules ? JSON.stringify(smartRules) : null;

    deps.db
      .insert(collections)
      .values({
        id,
        userId: auth.userId,
        name: body.name,
        description: body.description?.trim() || null,
        isShared: body.isShared,
        isSmart,
        smartRulesJson,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const matched = isSmart && smartRules ? evaluateSmartCollection(deps, auth, smartRules) : [];
    const bookIds = matched.map((b) => b.id);
    const previewCoverUrls = matched
      .filter((b) => b.hasCover)
      .slice(0, 4)
      .map((b) => `/api/books/${b.id}/cover`);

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
          isSmart,
          smartRules,
          canEdit: true,
          bookCount: bookIds.length,
          bookIds,
          previewCoverUrls,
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
      200: {
        description: 'Collection details and ordered books',
        content: {
          'application/json': {
            schema: z.object({ collection: CollectionDetailSchema }),
          },
        },
      },
      404: {
        description: 'Collection not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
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

    const parsedSmartRules = row.isSmart ? parseSmartRulesJson(row.smartRulesJson) : null;
    const entries = row.isSmart
      ? parsedSmartRules
        ? evaluateSmartCollection(deps, auth, parsedSmartRules).map((b, idx) => ({
            bookId: b.id,
            sortOrder: idx,
            addedAt: b.createdAt,
          }))
        : []
      : deps.db
          .select({
            bookId: collectionBooks.bookId,
            sortOrder: collectionBooks.sortOrder,
            addedAt: collectionBooks.addedAt,
          })
          .from(collectionBooks)
          .where(eq(collectionBooks.collectionId, id))
          .orderBy(asc(collectionBooks.sortOrder), asc(collectionBooks.addedAt))
          .all();

    // COMPAT(android < 1.22.0): Older Android APKs expect playable audio tracks on
    // collection shelf items; omit 0-track ebook-only books for those clients.
    const androidVersion = extractAndroidAppVersion(
      c.req.header('user-agent'),
      c.req.header('x-app-version')
    );
    const legacyAndroidAudioOnly =
      androidVersion !== null && compareSemver(androidVersion, '1.22.0') < 0;
    const allSerializedBooks = serializeShelfBooks(deps, auth, entries);
    const serializedBooks = legacyAndroidAudioOnly
      ? allSerializedBooks.filter((b) => b.trackCount > 0)
      : allSerializedBooks;

    return c.json(
      {
        collection: {
          id: row.id,
          userId: row.userId,
          ownerUsername: owner?.username ?? null,
          name: row.name,
          description: row.description,
          isShared: row.isShared,
          isSmart: row.isSmart,
          smartRules: parsedSmartRules,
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
      body: {
        required: true,
        content: { 'application/json': { schema: UpdateCollectionBodySchema } },
      },
    },
    responses: {
      200: {
        description: 'Collection updated',
        content: {
          'application/json': {
            schema: z.object({ collection: UpdatedCollectionSchema }),
          },
        },
      },
      400: {
        description: 'Invalid update',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: {
        description: 'Forbidden',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      404: {
        description: 'Not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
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
    if (body.smartRules !== undefined && !row.isSmart) {
      return c.json({ error: 'Cannot set smart rules on a manual collection' }, 400);
    }

    const now = new Date().toISOString();
    const nextName = body.name ?? row.name;
    const nextDescription =
      body.description === undefined ? row.description : body.description?.trim() || null;
    const nextShared = body.isShared ?? row.isShared;
    const nextSmartRulesJson =
      body.smartRules !== undefined ? JSON.stringify(body.smartRules) : row.smartRulesJson;

    deps.db
      .update(collections)
      .set({
        name: nextName,
        description: nextDescription,
        isShared: nextShared,
        smartRulesJson: nextSmartRulesJson,
        updatedAt: now,
      })
      .where(eq(collections.id, id))
      .run();

    return c.json(
      {
        collection: {
          id: row.id,
          userId: row.userId,
          name: nextName,
          description: nextDescription,
          isShared: nextShared,
          isSmart: row.isSmart,
          smartRules: row.isSmart ? parseSmartRulesJson(nextSmartRulesJson) : null,
          createdAt: row.createdAt,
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
      200: {
        description: 'Collection deleted',
        content: {
          'application/json': {
            schema: z.object({ deleted: z.boolean(), id: z.string() }),
          },
        },
      },
      403: {
        description: 'Forbidden',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      404: {
        description: 'Not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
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
      body: {
        required: true,
        content: { 'application/json': { schema: CollectionBooksBodySchema } },
      },
    },
    responses: {
      200: {
        description: 'Books added to collection',
        content: {
          'application/json': {
            schema: z.object({ addedCount: z.number().int().nonnegative() }),
          },
        },
      },
      400: {
        description: 'Cannot manually modify a smart collection',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: {
        description: 'Forbidden',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      404: {
        description: 'Not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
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
    if (row.isSmart) {
      return c.json({ error: 'Cannot manually add books to a smart collection' }, 400);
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
      200: {
        description: 'Book removed from collection',
        content: {
          'application/json': {
            schema: z.object({ removed: z.boolean(), bookId: z.string() }),
          },
        },
      },
      400: {
        description: 'Cannot manually modify a smart collection',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: {
        description: 'Forbidden',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      404: {
        description: 'Not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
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
    if (row.isSmart) {
      return c.json({ error: 'Cannot manually remove books from a smart collection' }, 400);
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
      body: {
        required: true,
        content: { 'application/json': { schema: ReorderCollectionBooksBodySchema } },
      },
    },
    responses: {
      200: {
        description: 'Collection order updated',
        content: {
          'application/json': {
            schema: z.object({ reordered: z.boolean() }),
          },
        },
      },
      400: {
        description: 'Cannot manually modify a smart collection',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: {
        description: 'Forbidden',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      404: {
        description: 'Not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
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
    if (row.isSmart) {
      return c.json({ error: 'Cannot manually reorder books in a smart collection' }, 400);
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

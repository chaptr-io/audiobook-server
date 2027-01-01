import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, desc, eq, getTableColumns, inArray, isNull, type SQL, sql } from 'drizzle-orm';
import { bookEbooks, books, bookVersions, libraries, progress, tracks } from '../../db/schema';
import { computeWeakEtag, isNotModified } from '../../lib/etag';
import {
  buildAccessibleBooksConditions,
  canAccessBook,
  getAccessScopeEtagKey,
} from '../../lib/permissions';
import { buildBookCoverUrl } from '../../lib/serializers';
import { requireAdmin } from '../../middleware/auth';
import { evaluateBooksOrganizationStatus } from '../../services/organizer';
import type { AppDependencies, HonoEnv } from '../../types';
import { DownloadCheckRequestSchema, DownloadCheckResponseSchema, ErrorSchema } from '../schemas';

const orgStatusRoute = createRoute({
  method: 'get',
  path: '/org-status',
  tags: ['Books'],
  summary: 'Get organization status map for books in a library (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      libraryId: z.string().uuid().optional(),
      includeMissing: z.enum(['true', 'false']).optional().default('false'),
    }),
  },
  responses: {
    200: {
      description: 'Map of book ID to organization status',
      content: {
        'application/json': {
          schema: z.object({
            statuses: z.record(z.string(), z.boolean()),
          }),
        },
      },
    },
    304: { description: 'Not Modified' },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Forbidden',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const downloadCheckRoute = createRoute({
  method: 'post',
  path: '/download-check',
  tags: ['Books'],
  summary: 'Batch check status and track fingerprints for locally downloaded audiobooks',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      content: { 'application/json': { schema: DownloadCheckRequestSchema } },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Status and track digests keyed by bookId',
      content: { 'application/json': { schema: DownloadCheckResponseSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function registerBookCheckRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies): void {
  router.use('/org-status', requireAdmin);

  router.openapi(orgStatusRoute, (c) => {
    const auth = c.get('auth');
    const query = c.req.valid('query');
    const includeMissing = query.includeMissing === 'true';
    const scope = buildAccessibleBooksConditions(auth, query.libraryId);

    const bookStamp = scope.impossible
      ? { count: 0, maxUpdatedAt: '', maxCreatedAt: '', fileMetaCheckedCount: 0 }
      : deps.db
          .select({
            count: sql<number>`count(*)`,
            maxUpdatedAt: sql<string>`coalesce(max(${books.updatedAt}), '')`,
            maxCreatedAt: sql<string>`coalesce(max(${books.createdAt}), '')`,
            fileMetaCheckedCount: sql<number>`coalesce(sum(case when ${books.fileMetadataJson} is not null then 1 else 0 end), 0)`,
          })
          .from(books)
          .where(scope.conditions.length > 0 ? and(...scope.conditions) : undefined)
          .get();

    const libStamp = deps.db
      .select({
        count: sql<number>`count(*)`,
        maxUpdatedAt: sql<string>`coalesce(max(${libraries.updatedAt}), '')`,
      })
      .from(libraries)
      .get();

    const etag = computeWeakEtag([
      'books-org-status-v1',
      getAccessScopeEtagKey(auth),
      query.libraryId,
      includeMissing,
      bookStamp?.count ?? 0,
      bookStamp?.maxUpdatedAt ?? '',
      bookStamp?.maxCreatedAt ?? '',
      bookStamp?.fileMetaCheckedCount ?? 0,
      libStamp?.count ?? 0,
      libStamp?.maxUpdatedAt ?? '',
    ]);
    c.header('ETag', etag);
    c.header('Cache-Control', 'private, no-cache');
    if (isNotModified(c.req.header('if-none-match'), etag)) {
      return c.body(null, 304);
    }

    if (scope.impossible) {
      return c.json({ statuses: {} }, 200);
    }

    const conditions: Array<SQL<unknown> | undefined> = [...scope.conditions];
    if (!includeMissing) {
      conditions.push(isNull(books.missingAt));
    }
    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const { description: _omitDescriptionCol, ...compactBookColumns } = getTableColumns(books);
    const targetBooks = deps.db
      .select({ ...compactBookColumns, description: sql<string | null>`null` })
      .from(books)
      .where(whereClause)
      .all();

    const statusMap = evaluateBooksOrganizationStatus(deps.db, targetBooks);
    const statuses: Record<string, boolean> = {};
    for (const [bookId, isOrg] of statusMap.entries()) {
      statuses[bookId] = isOrg;
    }
    return c.json({ statuses }, 200);
  });

  router.openapi(downloadCheckRoute, (c) => {
    const auth = c.get('auth');
    const { bookIds } = c.req.valid('json');
    const uniqueIds = Array.from(new Set(bookIds));
    if (uniqueIds.length === 0) {
      return c.json({ items: {} }, 200);
    }

    const bookRows = deps.db.select().from(books).where(inArray(books.id, uniqueIds)).all();
    const bookById = new Map(bookRows.map((b) => [b.id, b]));

    const userProgressRows = deps.db
      .select({
        bookId: progress.bookId,
        preferredVersionId: progress.preferredVersionId,
      })
      .from(progress)
      .where(and(eq(progress.userId, auth.userId), inArray(progress.bookId, uniqueIds)))
      .all();
    const preferredVersionByBookId = new Map(
      userProgressRows.map((p) => [p.bookId, p.preferredVersionId ?? null])
    );

    const activeVersionRows = deps.db
      .select({
        id: bookVersions.id,
        bookId: bookVersions.bookId,
        isPrimary: bookVersions.isPrimary,
      })
      .from(bookVersions)
      .where(and(inArray(bookVersions.bookId, uniqueIds), isNull(bookVersions.trashedAt)))
      .orderBy(desc(bookVersions.isPrimary), asc(bookVersions.createdAt))
      .all();
    const versionsByBookId = new Map<string, Array<{ id: string; isPrimary: boolean }>>();
    for (const v of activeVersionRows) {
      const list = versionsByBookId.get(v.bookId) ?? [];
      list.push({ id: v.id, isPrimary: v.isPrimary });
      versionsByBookId.set(v.bookId, list);
    }
    const activeVersionIdByBookId = new Map<string, string | null>();
    for (const id of uniqueIds) {
      const versions = versionsByBookId.get(id) ?? [];
      if (versions.length === 0) {
        activeVersionIdByBookId.set(id, null);
        continue;
      }
      const preferredId = preferredVersionByBookId.get(id) ?? null;
      const preferredMatch = preferredId ? versions.find((v) => v.id === preferredId) : undefined;
      const resolved = preferredMatch ?? versions.find((v) => v.isPrimary) ?? versions[0]!;
      activeVersionIdByBookId.set(id, resolved.id);
    }

    const activeTrackRows = deps.db
      .select({
        id: tracks.id,
        bookId: tracks.bookId,
        versionId: tracks.versionId,
        fingerprint: tracks.fingerprint,
        sizeBytes: tracks.sizeBytes,
        durationSec: tracks.durationSec,
      })
      .from(tracks)
      .where(and(inArray(tracks.bookId, uniqueIds), isNull(tracks.missingAt)))
      .orderBy(asc(tracks.trackIndex))
      .all();

    const tracksByBookId = new Map<
      string,
      Array<{
        id: string;
        fingerprint: string;
        sizeBytes: number;
        durationSec: number;
      }>
    >();
    for (const t of activeTrackRows) {
      const activeVersionId = activeVersionIdByBookId.get(t.bookId) ?? null;
      if (activeVersionId && t.versionId !== null && t.versionId !== activeVersionId) {
        continue;
      }
      const list = tracksByBookId.get(t.bookId) ?? [];
      list.push({
        id: t.id,
        fingerprint: t.fingerprint,
        sizeBytes: t.sizeBytes,
        durationSec: t.durationSec,
      });
      tracksByBookId.set(t.bookId, list);
    }

    const ebookRows = deps.db
      .select({
        id: bookEbooks.id,
        bookId: bookEbooks.bookId,
        sha256: bookEbooks.sha256,
        filename: bookEbooks.filename,
        sizeBytes: bookEbooks.sizeBytes,
        isPrimary: bookEbooks.isPrimary,
        createdAt: bookEbooks.createdAt,
      })
      .from(bookEbooks)
      .where(inArray(bookEbooks.bookId, uniqueIds))
      .all()
      .sort(
        (a, b) =>
          Number(b.isPrimary) - Number(a.isPrimary) || a.createdAt.localeCompare(b.createdAt)
      );

    const ebooksByBookId = new Map<
      string,
      Array<{ id: string; sha256: string; filename: string; sizeBytes: number }>
    >();
    for (const e of ebookRows) {
      const list = ebooksByBookId.get(e.bookId) ?? [];
      list.push({
        id: e.id,
        sha256: e.sha256,
        filename: e.filename,
        sizeBytes: e.sizeBytes,
      });
      ebooksByBookId.set(e.bookId, list);
    }

    const items: Record<
      string,
      {
        status: 'ok' | 'missing';
        updatedAt: string | null;
        coverUrl: string | null;
        title: string | null;
        author: string | null;
        durationSec: number;
        tracks: Array<{
          id: string;
          fingerprint: string;
          sizeBytes: number;
          durationSec: number;
        }>;
        ebooks: Array<{
          id: string;
          sha256: string;
          filename: string;
          sizeBytes: number;
        }>;
      }
    > = {};

    for (const id of uniqueIds) {
      const book = bookById.get(id);
      const bookTracks = tracksByBookId.get(id) ?? [];
      const bookEbookList = ebooksByBookId.get(id) ?? [];
      const hasEbook = bookEbookList.length > 0;
      if (
        !book ||
        book.missingAt !== null ||
        !canAccessBook(auth, book) ||
        (bookTracks.length === 0 && !hasEbook)
      ) {
        items[id] = {
          status: 'missing',
          updatedAt: null,
          coverUrl: null,
          title: null,
          author: null,
          durationSec: 0,
          tracks: [],
          ebooks: [],
        };
      } else {
        items[id] = {
          status: 'ok',
          updatedAt: book.updatedAt,
          coverUrl: buildBookCoverUrl(book.id, book.coverPath, book.coverHash, book.updatedAt),
          title: book.title,
          author: book.author,
          durationSec: book.durationSec,
          tracks: bookTracks,
          ebooks: bookEbookList,
        };
      }
    }

    return c.json({ items }, 200);
  });
}

import { rmSync } from 'node:fs';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, eq, inArray, isNull, ne } from 'drizzle-orm';
import { authors, type Book, bookAuthors, bookSeries, books, series } from '../../db/schema';
import { naturalCompare } from '../../lib/natural-sort';
import { buildAccessibleBooksConditions, isContentRestricted } from '../../lib/permissions';
import { computeProgressTrackOffsets } from '../../lib/progress-offset';
import { buildBookCoverUrl } from '../../lib/serializers';
import {
  compareSeriesSequence,
  loadBookRelationsMap,
  refreshBookSummaries,
} from '../../services/relations';
import type { AppDependencies, HonoEnv } from '../../types';
import { serializeBookSummary } from '../books';
import { AuthorDetailSchema, AuthorSummarySchema, ErrorSchema } from '../schemas';
import { registerAuthorAudibleRoutes } from './author-audible';
import { registerAuthorImageRoutes } from './author-images';
import { countMonitoredReleasedMissingBooks, loadUnmonitoredMissingKeySet } from './narrators';
import {
  getUserProgressMap,
  idParam,
  libraryFilterQuery,
  searchQuery,
  syncBookSidecars,
} from './shared';

// ─── Author Routes ────────────────────────────────────────────────────────────

const listAuthorsRoute = createRoute({
  method: 'get',
  path: '/authors',
  tags: ['Browse'],
  summary: 'List all authors with book counts and preview covers',
  security: [{ BearerAuth: [] }],
  request: { query: searchQuery },
  responses: {
    200: {
      description: 'All authors',
      content: {
        'application/json': { schema: z.object({ items: z.array(AuthorSummarySchema) }) },
      },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
  },
});

const getAuthorRoute = createRoute({
  method: 'get',
  path: '/authors/{id}',
  tags: ['Browse'],
  summary: 'Get author detail (bio + all audiobooks)',
  security: [{ BearerAuth: [] }],
  request: { params: idParam, query: libraryFilterQuery },
  responses: {
    200: {
      description: 'Author detail',
      content: { 'application/json': { schema: AuthorDetailSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    404: {
      description: 'Author not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const updateAuthorRoute = createRoute({
  method: 'patch',
  path: '/authors/{id}',
  tags: ['Browse'],
  summary: 'Rename an author or edit their bio globally (admin only)',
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
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Updated author',
      content: {
        'application/json': {
          schema: z.object({
            id: z.string().uuid(),
            name: z.string(),
            bio: z.string().nullable(),
            imageUrl: z.string().nullable(),
            updatedAt: z.string().datetime(),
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

const mergeAuthorsRoute = createRoute({
  method: 'post',
  path: '/authors/merge',
  tags: ['Browse'],
  summary: 'Merge one or more duplicate authors into a target author (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: z.object({
            targetAuthorId: z.string().uuid(),
            sourceAuthorIds: z.array(z.string().uuid()).min(1).max(100),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Authors merged',
      content: {
        'application/json': {
          schema: z.object({
            targetAuthorId: z.string().uuid(),
            mergedAuthorIds: z.array(z.string().uuid()),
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
      description: 'Author not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function registerAuthorBrowseRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
  interface PrimarySeriesInfo {
    seriesId: string;
    seriesName: string;
    sequence: string | null;
    position: number;
  }

  type AuthorPreviewBook = Pick<
    Book,
    'id' | 'title' | 'coverPath' | 'coverHash' | 'updatedAt' | 'durationSec' | 'publishedYear'
  >;

  function selectAuthorPreviewBooks(
    authorBooks: AuthorPreviewBook[],
    primarySeriesByBook: Map<string, PrimarySeriesInfo>,
    maxCount = 4
  ): AuthorPreviewBook[] {
    const bySeries = new Map<
      string,
      { seriesName: string; entries: Array<{ book: AuthorPreviewBook; sequence: string | null }> }
    >();
    const standalones: AuthorPreviewBook[] = [];

    for (const book of authorBooks) {
      const sInfo = primarySeriesByBook.get(book.id);
      if (sInfo) {
        const bucket = bySeries.get(sInfo.seriesId) ?? {
          seriesName: sInfo.seriesName,
          entries: [],
        };
        bucket.entries.push({ book, sequence: sInfo.sequence });
        bySeries.set(sInfo.seriesId, bucket);
      } else {
        standalones.push(book);
      }
    }

    const sortedSeriesBuckets = Array.from(bySeries.values()).sort((a, b) =>
      naturalCompare(a.seriesName, b.seriesName)
    );
    for (const bucket of sortedSeriesBuckets) {
      bucket.entries.sort((a, b) =>
        compareSeriesSequence(a.sequence, b.sequence, a.book.title, b.book.title)
      );
    }

    standalones.sort((x, y) => {
      if (
        x.publishedYear !== null &&
        y.publishedYear !== null &&
        x.publishedYear !== y.publishedYear
      ) {
        return x.publishedYear - y.publishedYear;
      }
      if (x.publishedYear !== null && y.publishedYear === null) return -1;
      if (x.publishedYear === null && y.publishedYear !== null) return 1;
      return naturalCompare(x.title, y.title);
    });

    const picked: AuthorPreviewBook[] = [];
    const pickedIds = new Set<string>();
    const pushIfRoom = (book: AuthorPreviewBook) => {
      if (picked.length >= maxCount || pickedIds.has(book.id)) return;
      pickedIds.add(book.id);
      picked.push(book);
    };

    // Pass 1: Book #1 (or first book with a cover) from each distinct series
    for (const bucket of sortedSeriesBuckets) {
      if (picked.length >= maxCount) break;
      const preferred = bucket.entries.find((e) => Boolean(e.book.coverPath)) ?? bucket.entries[0];
      if (preferred) pushIfRoom(preferred.book);
    }

    // Pass 2: Remaining books with covers (series books first, then standalones)
    if (picked.length < maxCount) {
      for (const bucket of sortedSeriesBuckets) {
        for (const entry of bucket.entries) {
          if (picked.length >= maxCount) break;
          if (entry.book.coverPath) pushIfRoom(entry.book);
        }
      }
    }
    if (picked.length < maxCount) {
      for (const book of standalones) {
        if (picked.length >= maxCount) break;
        if (book.coverPath) pushIfRoom(book);
      }
    }

    // Pass 3: Fill any remaining slots with books without covers
    if (picked.length < maxCount) {
      for (const bucket of sortedSeriesBuckets) {
        for (const entry of bucket.entries) {
          if (picked.length >= maxCount) break;
          pushIfRoom(entry.book);
        }
      }
    }
    if (picked.length < maxCount) {
      for (const book of standalones) {
        if (picked.length >= maxCount) break;
        pushIfRoom(book);
      }
    }

    return picked;
  }

  router.openapi(listAuthorsRoute, (c) => {
    const auth = c.get('auth');
    const { search, libraryId } = c.req.valid('query');
    const q = search?.toLowerCase() ?? '';
    const scope = buildAccessibleBooksConditions(auth, libraryId);
    if (scope.impossible) {
      return c.json({ items: [] }, 200);
    }

    const allAuthors = deps.db.select().from(authors).orderBy(asc(authors.nameLower)).all();
    const bookJoinCond = and(
      eq(bookAuthors.bookId, books.id),
      isNull(books.missingAt),
      ...scope.conditions
    );
    const links = deps.db
      .select({
        authorId: bookAuthors.authorId,
        book: {
          id: books.id,
          title: books.title,
          coverPath: books.coverPath,
          coverHash: books.coverHash,
          updatedAt: books.updatedAt,
          durationSec: books.durationSec,
          publishedYear: books.publishedYear,
        },
      })
      .from(bookAuthors)
      .innerJoin(books, bookJoinCond)
      .all();

    const primarySeriesByBook = new Map<string, PrimarySeriesInfo>();
    if (links.length > 0) {
      const accessibleBookIds = Array.from(new Set(links.map((row) => row.book.id)));
      const CHUNK_SIZE = 500;
      for (let i = 0; i < accessibleBookIds.length; i += CHUNK_SIZE) {
        const chunk = accessibleBookIds.slice(i, i + CHUNK_SIZE);
        const seriesRows = deps.db
          .select({
            bookId: bookSeries.bookId,
            seriesId: series.id,
            seriesName: series.name,
            sequence: bookSeries.sequence,
            position: bookSeries.position,
          })
          .from(bookSeries)
          .innerJoin(series, eq(bookSeries.seriesId, series.id))
          .where(inArray(bookSeries.bookId, chunk))
          .all();

        for (const row of seriesRows) {
          const existing = primarySeriesByBook.get(row.bookId);
          if (!existing || row.position < existing.position) {
            primarySeriesByBook.set(row.bookId, row);
          }
        }
      }
    }

    const progressMap = getUserProgressMap(deps, auth.userId);
    const byAuthor = new Map<string, AuthorPreviewBook[]>();
    for (const row of links) {
      const list = byAuthor.get(row.authorId) ?? [];
      list.push(row.book);
      byAuthor.set(row.authorId, list);
    }

    const items = [];
    for (const a of allAuthors) {
      if (q && !a.nameLower.includes(q)) continue;
      const authorBooks = byAuthor.get(a.id) ?? [];
      if (authorBooks.length === 0) continue;

      let completedCount = 0;
      let totalDurationSec = 0;
      for (const b of authorBooks) {
        totalDurationSec += b.durationSec;
        if (progressMap.get(b.id)?.isFinished) completedCount++;
      }

      const previewBooks = selectAuthorPreviewBooks(authorBooks, primarySeriesByBook, 4);

      let audibleMissingBooks = null;
      if (a.audibleMissingJson) {
        try {
          const parsed = JSON.parse(a.audibleMissingJson);
          if (Array.isArray(parsed)) audibleMissingBooks = parsed;
        } catch {
          audibleMissingBooks = null;
        }
      }

      items.push({
        id: a.id,
        name: a.name,
        bio: null,
        hasBio: Boolean(a.bio?.trim()),
        imageUrl: a.imagePath ? `/api/authors/${a.id}/image` : null,
        createdAt: a.createdAt,
        updatedAt: a.updatedAt,
        bookCount: authorBooks.length,
        completedCount,
        totalDurationSec,
        audibleMissingBooks,
        previewBooks: previewBooks.map((b) => ({
          id: b.id,
          title: b.title,
          coverUrl: buildBookCoverUrl(b.id, b.coverPath, b.coverHash, b.updatedAt),
          sequence: primarySeriesByBook.get(b.id)?.sequence ?? null,
          durationSec: b.durationSec,
          isFinished: progressMap.get(b.id)?.isFinished ?? false,
        })),
      });
    }

    items.sort((a, b) => naturalCompare(a.name, b.name));
    return c.json({ items }, 200);
  });

  // Register static Audible/Audnexus routes before parameterized /{id} routes
  registerAuthorAudibleRoutes(router, deps);

  router.openapi(mergeAuthorsRoute, (c) => {
    const body = c.req.valid('json');
    const sourceIds = Array.from(new Set(body.sourceAuthorIds));
    if (sourceIds.includes(body.targetAuthorId)) {
      return c.json({ error: 'Target author cannot also be a source author' }, 400);
    }

    const target = deps.db.select().from(authors).where(eq(authors.id, body.targetAuthorId)).get();
    if (!target) {
      return c.json({ error: 'Target author not found' }, 404);
    }

    const sources = deps.db.select().from(authors).where(inArray(authors.id, sourceIds)).all();
    if (sources.length !== sourceIds.length) {
      return c.json({ error: 'One or more source authors were not found' }, 404);
    }

    const nowIso = new Date().toISOString();
    let affectedBookIds: string[] = [];
    const unusedImagePaths: string[] = [];

    const tx = deps.sqlite.transaction(() => {
      // Preserve bio / portrait photo if target is missing them
      let nextBio = target.bio;
      let nextImagePath = target.imagePath;
      let adoptedImagePath: string | null = null;

      for (const src of sources) {
        if (!nextBio?.trim() && src.bio?.trim()) {
          nextBio = src.bio;
        }
        if (!nextImagePath && src.imagePath) {
          nextImagePath = src.imagePath;
          adoptedImagePath = src.imagePath;
        } else if (src.imagePath && src.imagePath !== adoptedImagePath) {
          unusedImagePaths.push(src.imagePath);
        }
      }

      // Find all book_authors links for source authors and target author
      const targetBookLinks = new Set(
        deps.db
          .select({ bookId: bookAuthors.bookId })
          .from(bookAuthors)
          .where(eq(bookAuthors.authorId, target.id))
          .all()
          .map((r) => r.bookId)
      );

      const sourceLinks = deps.db
        .select({
          bookId: bookAuthors.bookId,
          authorId: bookAuthors.authorId,
          position: bookAuthors.position,
        })
        .from(bookAuthors)
        .where(inArray(bookAuthors.authorId, sourceIds))
        .all();

      const affectedSet = new Set<string>();
      for (const link of sourceLinks) {
        affectedSet.add(link.bookId);
        if (!targetBookLinks.has(link.bookId)) {
          deps.db
            .insert(bookAuthors)
            .values({
              bookId: link.bookId,
              authorId: target.id,
              position: link.position,
            })
            .onConflictDoNothing()
            .run();
          targetBookLinks.add(link.bookId);
        }
      }

      // Remove old source links and delete source author rows
      deps.db.delete(bookAuthors).where(inArray(bookAuthors.authorId, sourceIds)).run();
      deps.db.delete(authors).where(inArray(authors.id, sourceIds)).run();

      // Update target author metadata if bio/image changed
      if (nextBio !== target.bio || nextImagePath !== target.imagePath) {
        deps.db
          .update(authors)
          .set({
            bio: nextBio,
            imagePath: nextImagePath,
            updatedAt: nowIso,
          })
          .where(eq(authors.id, target.id))
          .run();
      }

      affectedBookIds = Array.from(affectedSet);
      if (affectedBookIds.length > 0) {
        const auth = c.get('auth');
        refreshBookSummaries(deps.db, affectedBookIds, nowIso, {
          actor: auth ? { userId: auth.userId, username: auth.username } : null,
          summary: `Merged author into "${target.name}"`,
        });
      }
    });
    tx();

    syncBookSidecars(deps, affectedBookIds);

    // Clean up any unused image files from deleted source authors
    for (const imgPath of unusedImagePaths) {
      try {
        rmSync(imgPath, { force: true });
      } catch {
        // ignore cleanup errors
      }
    }

    deps.events.emitLibraryUpdated('entity_updated');
    return c.json(
      {
        targetAuthorId: target.id,
        mergedAuthorIds: sourceIds,
        affectedBookCount: affectedBookIds.length,
      },
      200
    );
  });

  router.openapi(getAuthorRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const { libraryId } = c.req.valid('query');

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
    const authorBooks = deps.db
      .select({ book: books })
      .from(bookAuthors)
      .innerJoin(books, bookJoinCond)
      .where(eq(bookAuthors.authorId, id))
      .all()
      .map((r) => r.book);

    if (authorBooks.length === 0 && isContentRestricted(auth)) {
      return c.json({ error: 'Author not found' }, 404);
    }

    const progressMap = getUserProgressMap(
      deps,
      auth.userId,
      authorBooks.map((b) => b.id)
    );
    const relMap = loadBookRelationsMap(
      deps.db,
      authorBooks.map((b) => b.id)
    );

    // Order all books by primary series + sequence (matching Audiobookshelf's author view),
    // with standalone books afterwards sorted by published year then title.
    authorBooks.sort((x, y) => {
      const sx = relMap.get(x.id)?.seriesList[0] ?? null;
      const sy = relMap.get(y.id)?.seriesList[0] ?? null;
      if (sx && sy) {
        const seriesCmp = naturalCompare(sx.name, sy.name);
        if (seriesCmp !== 0) return seriesCmp;
        return compareSeriesSequence(sx.sequence, sy.sequence, x.title, y.title);
      }
      if (sx) return -1;
      if (sy) return 1;
      if (
        x.publishedYear !== null &&
        y.publishedYear !== null &&
        x.publishedYear !== y.publishedYear
      ) {
        return x.publishedYear - y.publishedYear;
      }
      if (x.publishedYear !== null && y.publishedYear === null) return -1;
      if (x.publishedYear === null && y.publishedYear !== null) return 1;
      return naturalCompare(x.title, y.title);
    });

    const authorTrackOffsets = computeProgressTrackOffsets(
      deps.db,
      authorBooks.map((b) => progressMap.get(b.id))
    );
    let completedCount = 0;
    let totalDurationSec = 0;
    const serializedByBookId = new Map<string, ReturnType<typeof serializeBookSummary>>();
    const serializedBooks = authorBooks.map((b) => {
      const p = progressMap.get(b.id);
      if (p?.isFinished) completedCount++;
      totalDurationSec += b.durationSec;
      const summary = serializeBookSummary(b, p, relMap.get(b.id), undefined, undefined, {
        trackOffsetSec: authorTrackOffsets.get(b.id) ?? 0,
      });
      serializedByBookId.set(b.id, summary);
      return summary;
    });

    // Group author's books into per-series shelves sorted by sequence
    const seriesGroups = new Map<
      string,
      { id: string; name: string; entries: Array<{ book: Book; sequence: string | null }> }
    >();
    for (const b of authorBooks) {
      const rel = relMap.get(b.id);
      for (const sEntry of rel?.seriesList ?? []) {
        let group = seriesGroups.get(sEntry.id);
        if (!group) {
          group = { id: sEntry.id, name: sEntry.name, entries: [] };
          seriesGroups.set(sEntry.id, group);
        }
        group.entries.push({ book: b, sequence: sEntry.sequence });
      }
    }

    const authorSeries = Array.from(seriesGroups.values())
      .sort((x, y) => naturalCompare(x.name, y.name))
      .map((group) => {
        group.entries.sort((x, y) =>
          compareSeriesSequence(x.sequence, y.sequence, x.book.title, y.book.title)
        );
        let groupCompleted = 0;
        let groupDuration = 0;
        const groupBooks = group.entries.map(({ book, sequence }) => {
          const p = progressMap.get(book.id);
          if (p?.isFinished) groupCompleted++;
          groupDuration += book.durationSec;
          return {
            ...serializedByBookId.get(book.id)!,
            sequence,
          };
        });
        return {
          id: group.id,
          name: group.name,
          bookCount: groupBooks.length,
          completedCount: groupCompleted,
          totalDurationSec: groupDuration,
          books: groupBooks,
        };
      });

    let audibleMissingBooks = null;
    if (a.audibleMissingJson) {
      try {
        const parsed = JSON.parse(a.audibleMissingJson);
        if (Array.isArray(parsed)) audibleMissingBooks = parsed;
      } catch {
        audibleMissingBooks = null;
      }
    }

    const unmonitoredKeys = loadUnmonitoredMissingKeySet(deps.db);

    return c.json(
      {
        id: a.id,
        name: a.name,
        bio: a.bio,
        imageUrl: a.imagePath ? `/api/authors/${a.id}/image` : null,
        updatedAt: a.updatedAt,
        bookCount: authorBooks.length,
        completedCount,
        totalDurationSec,
        audibleMissingCount: audibleMissingBooks
          ? countMonitoredReleasedMissingBooks(audibleMissingBooks, unmonitoredKeys)
          : (a.audibleMissingCount ?? null),
        audibleCheckedAt: a.audibleCheckedAt ?? null,
        audibleCheckedRegion: a.audibleCheckedRegion ?? null,
        audibleMissingBooks,
        books: serializedBooks,
        series: authorSeries,
      },
      200
    );
  });

  router.openapi(updateAuthorRoute, (c) => {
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

    const nextBio = body.bio !== undefined ? body.bio : existing.bio;
    const nowIso = new Date().toISOString();

    let affectedBookIds: string[] = [];
    const tx = deps.sqlite.transaction(() => {
      deps.db
        .update(authors)
        .set({ name: nextName, nameLower: nextLower, bio: nextBio, updatedAt: nowIso })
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

    syncBookSidecars(deps, affectedBookIds);

    deps.events.emitLibraryUpdated('entity_updated');
    return c.json(
      {
        id,
        name: nextName,
        bio: nextBio,
        imageUrl: existing.imagePath ? `/api/authors/${id}/image` : null,
        updatedAt: nowIso,
      },
      200
    );
  });

  registerAuthorImageRoutes(router, deps);
}

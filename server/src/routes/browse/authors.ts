import { rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, eq, inArray, isNull, ne } from 'drizzle-orm';
import { authors, type Book, bookAuthors, bookSeries, books, series } from '../../db/schema';
import {
  fetchRemoteImage,
  filterMissingAudibleAuthorBooks,
  inferPreferredLanguage,
  searchAudibleAuthorBooks,
  searchAudnexusAuthors,
} from '../../lib/audible';
import { getOrCreateCoverThumbnail } from '../../lib/cover-thumbs';
import { extractAndResizeCover } from '../../lib/ffprobe';
import { imageExtFromMime, inspectImageBytes, inspectImageFile } from '../../lib/image-info';
import { naturalCompare } from '../../lib/natural-sort';
import { buildAccessibleBooksConditions, isContentRestricted } from '../../lib/permissions';
import { computeProgressTrackOffsets } from '../../lib/progress-offset';
import { BodyTooLargeError, readStreamWithLimit } from '../../lib/read-body';
import { buildBookCoverUrl } from '../../lib/serializers';
import {
  compareSeriesSequence,
  loadBookRelationsMap,
  refreshBookSummaries,
} from '../../services/relations';
import type { AppDependencies, HonoEnv } from '../../types';
import { serializeBookSummary } from '../books';
import {
  AudibleRegionSchema,
  AudnexusAuthorMatchSchema,
  AuthorAudibleMissingResponseSchema,
  AuthorDetailSchema,
  AuthorSummarySchema,
  BatchJobSchema,
  ErrorSchema,
} from '../schemas';
import { countMonitoredReleasedMissingBooks, loadUnmonitoredMissingKeySet } from './narrators';
import {
  getUserProgressMap,
  idParam,
  libraryFilterQuery,
  MAX_AUTHOR_IMAGE_BYTES,
  resolveAuthorImageFullPath,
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

const getAuthorAudibleMissingRoute = createRoute({
  method: 'get',
  path: '/authors/{id}/audible-missing',
  tags: ['Browse'],
  summary: 'Look up missing books for an author on Audible (all series + standalones)',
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

const getAuthorImageRoute = createRoute({
  method: 'get',
  path: '/authors/{id}/image',
  tags: ['Browse'],
  summary: 'Get an author portrait image',
  security: [{ BearerAuth: [] }],
  request: {
    params: idParam,
    query: z.object({
      v: z.string().max(128).optional(),
      size: z.enum(['full', 'thumb', 'small']).optional().default('full'),
    }),
  },
  responses: {
    200: { description: 'Author portrait image' },
    304: { description: 'Not Modified' },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    404: {
      description: 'Image not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const uploadAuthorImageRoute = createRoute({
  method: 'put',
  path: '/authors/{id}/image',
  tags: ['Browse'],
  summary: 'Upload or fetch an author portrait image (admin only)',
  security: [{ BearerAuth: [] }],
  request: { params: idParam },
  responses: {
    200: {
      description: 'Updated author portrait',
      content: {
        'application/json': {
          schema: z.object({
            imageUrl: z.string(),
            updatedAt: z.string().datetime(),
          }),
        },
      },
    },
    400: {
      description: 'Invalid image or URL',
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

const deleteAuthorImageRoute = createRoute({
  method: 'delete',
  path: '/authors/{id}/image',
  tags: ['Browse'],
  summary: 'Remove an author portrait image (admin only)',
  security: [{ BearerAuth: [] }],
  request: { params: idParam },
  responses: {
    200: {
      description: 'Deleted author portrait',
      content: {
        'application/json': {
          schema: z.object({
            deleted: z.boolean(),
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

export function registerAuthorBrowseRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
  async function saveAuthorPortraitBytes(
    authorId: string,
    bytes: Uint8Array,
    ext: '.jpg' | '.png' | '.webp'
  ): Promise<string> {
    const tempPath = join(tmpdir(), `author-portrait-${authorId}-${Date.now()}${ext}`);
    try {
      writeFileSync(tempPath, bytes);
      const relImagePath = `authors/${authorId}.jpg`;
      const destPath = join(deps.config.coversDir, relImagePath);
      const ok = await extractAndResizeCover(tempPath, destPath);
      if (!ok) {
        throw new Error('Uploaded file is not a valid image');
      }
      return relImagePath;
    } finally {
      rmSync(tempPath, { force: true });
    }
  }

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

  router.openapi(searchAudnexusAuthorsRoute, async (c) => {
    const { name, asin, region } = c.req.valid('query');
    if (!name && !asin) {
      return c.json({ error: 'Provide an author name or ASIN to search' }, 400);
    }
    const items = await searchAudnexusAuthors({ name, asin, region: region ?? 'us' }, deps.fetchFn);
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
            eq(books.libraryId, body.libraryId)
          )
        : and(eq(bookAuthors.bookId, books.id), isNull(books.missingAt));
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

  router.openapi(getAuthorAudibleMissingRoute, async (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const { region, libraryId } = c.req.valid('query');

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

    const relMap = loadBookRelationsMap(
      deps.db,
      ownedRows.map((b) => b.id)
    );

    const preferredLanguage = inferPreferredLanguage(
      ownedRows.map((b) => b.language),
      region
    );

    let audibleBooks;
    try {
      audibleBooks = await searchAudibleAuthorBooks({
        authorName: a.name,
        region,
        language: preferredLanguage,
      });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Audible lookup failed' }, 502);
    }

    const ownedForFilter = ownedRows.map((b) => ({
      asin: b.asin,
      title: b.title,
      series: (relMap.get(b.id)?.seriesList ?? []).map((s) => ({
        name: s.name,
        sequence: s.sequence,
      })),
    }));

    const missing = filterMissingAudibleAuthorBooks(audibleBooks, ownedForFilter);
    const unmonitoredKeys = loadUnmonitoredMissingKeySet(deps.db);
    const releasedCount = countMonitoredReleasedMissingBooks(missing, unmonitoredKeys);
    const checkedAt = new Date().toISOString();

    deps.db
      .update(authors)
      .set({
        audibleMissingCount: releasedCount,
        audibleMissingJson: JSON.stringify(missing),
        audibleCheckedAt: checkedAt,
        audibleCheckedRegion: region,
        updatedAt: checkedAt,
      })
      .where(eq(authors.id, id))
      .run();

    return c.json(
      {
        authorId: a.id,
        authorName: a.name,
        region,
        checkedAt,
        missingCount: releasedCount,
        items: missing,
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

  router.openapi(getAuthorImageRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { v, size } = c.req.valid('query');
    const author = deps.db.select().from(authors).where(eq(authors.id, id)).get();
    if (!author?.imagePath) {
      return c.json({ error: 'Author image not found' }, 404);
    }

    const fullPath = resolveAuthorImageFullPath(deps.config.coversDir, author.imagePath);
    if (!fullPath) {
      return c.json({ error: 'Author image not found' }, 404);
    }

    const imageFile = Bun.file(fullPath);
    if (!(await imageFile.exists())) {
      return c.json({ error: 'Author image file missing on disk' }, 404);
    }

    const meta = inspectImageFile(fullPath);
    let servedFile = imageFile;
    let servedMime = meta?.mimeType ?? 'image/jpeg';

    if (size === 'thumb' || size === 'small') {
      const thumb = await getOrCreateCoverThumbnail(
        deps.config.coversDir,
        `author-${author.id}`,
        fullPath,
        size
      );
      if (thumb) {
        const thumbFile = Bun.file(thumb.path);
        if (await thumbFile.exists()) {
          servedFile = thumbFile;
          servedMime = thumb.mimeType;
        }
      }
    }

    const requestedVersion = v?.trim() || null;
    const cacheControl =
      requestedVersion && requestedVersion === author.updatedAt
        ? 'private, max-age=3600'
        : 'private, no-cache';
    const etag = `"author-img-${size}-${author.id}-${servedFile.size}-${Math.trunc(servedFile.lastModified)}"`;
    const headers: Record<string, string> = {
      'Content-Type': servedMime,
      ETag: etag,
      'Cache-Control': cacheControl,
    };

    if (c.req.header('if-none-match') === etag) {
      return new Response(null, { status: 304, headers });
    }

    return new Response(servedFile, { status: 200, headers });
  });

  router.openapi(uploadAuthorImageRoute, async (c) => {
    const { id } = c.req.valid('param');
    const author = deps.db.select().from(authors).where(eq(authors.id, id)).get();
    if (!author) {
      return c.json({ error: 'Author not found' }, 404);
    }

    const contentType = (c.req.header('content-type') ?? '').toLowerCase();
    let imageBytes: Uint8Array | null = null;
    let ext: '.jpg' | '.png' | '.webp' | null = null;

    if (contentType.includes('application/json')) {
      let parsedBody: { imageUrl?: unknown };
      try {
        parsedBody = (await c.req.json()) as { imageUrl?: unknown };
      } catch {
        return c.json({ error: 'Invalid JSON body' }, 400);
      }
      const rawUrl = typeof parsedBody.imageUrl === 'string' ? parsedBody.imageUrl.trim() : '';
      if (!rawUrl) {
        return c.json({ error: 'Provide an imageUrl string' }, 400);
      }
      try {
        const downloaded = await fetchRemoteImage(rawUrl, deps.fetchFn);
        imageBytes = downloaded.bytes;
        ext = downloaded.ext;
      } catch (err) {
        return c.json(
          { error: err instanceof Error ? err.message : 'Failed to fetch author image' },
          400
        );
      }
    } else if (contentType.includes('multipart/form-data')) {
      const form = await c.req.formData();
      const fileEntry = form.get('file');
      if (!fileEntry || typeof fileEntry === 'string') {
        return c.json({ error: 'Multipart form must include a "file" image field' }, 400);
      }
      if (fileEntry.size > MAX_AUTHOR_IMAGE_BYTES) {
        return c.json({ error: 'Author image must be between 1 byte and 15 MB' }, 400);
      }
      imageBytes = new Uint8Array(await fileEntry.arrayBuffer());
      ext = imageExtFromMime(fileEntry.type);
      if (!ext) {
        const rawMime = fileEntry.type.split(';')[0]?.trim().toLowerCase() ?? '';
        if (!rawMime || rawMime === 'application/octet-stream') {
          const detected = inspectImageBytes(imageBytes);
          ext = detected.mimeType ? imageExtFromMime(detected.mimeType) : null;
        }
      }
      if (!ext) {
        return c.json({ error: 'Unsupported image type (use JPEG, PNG, or WebP)' }, 400);
      }
    } else {
      ext = imageExtFromMime(contentType);
      if (!ext) {
        return c.json(
          {
            error:
              'Unsupported Content-Type (use image/jpeg, image/png, image/webp, multipart/form-data, or application/json)',
          },
          400
        );
      }
      const contentLength = Number.parseInt(c.req.header('content-length') ?? '', 10);
      if (Number.isFinite(contentLength) && contentLength > MAX_AUTHOR_IMAGE_BYTES) {
        return c.json({ error: 'Author image must be between 1 byte and 15 MB' }, 400);
      }
      try {
        imageBytes = await readStreamWithLimit(c.req.raw.body, MAX_AUTHOR_IMAGE_BYTES);
      } catch (err) {
        if (err instanceof BodyTooLargeError) {
          return c.json({ error: 'Author image must be between 1 byte and 15 MB' }, 400);
        }
        throw err;
      }
    }

    if (
      !imageBytes ||
      imageBytes.byteLength === 0 ||
      imageBytes.byteLength > MAX_AUTHOR_IMAGE_BYTES
    ) {
      return c.json({ error: 'Author image must be between 1 byte and 15 MB' }, 400);
    }

    try {
      const relImagePath = await saveAuthorPortraitBytes(author.id, imageBytes, ext);
      const nowIso = new Date().toISOString();
      deps.db
        .update(authors)
        .set({ imagePath: relImagePath, updatedAt: nowIso })
        .where(eq(authors.id, author.id))
        .run();

      deps.events.emitLibraryUpdated('entity_updated');
      return c.json({ imageUrl: `/api/authors/${author.id}/image`, updatedAt: nowIso }, 200);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Failed to save author image' },
        400
      );
    }
  });

  router.openapi(deleteAuthorImageRoute, (c) => {
    const { id } = c.req.valid('param');
    const author = deps.db.select().from(authors).where(eq(authors.id, id)).get();
    if (!author) {
      return c.json({ error: 'Author not found' }, 404);
    }

    if (author.imagePath) {
      const fullPath = resolveAuthorImageFullPath(deps.config.coversDir, author.imagePath);
      if (fullPath) {
        rmSync(fullPath, { force: true });
      }
    }

    const nowIso = new Date().toISOString();
    deps.db
      .update(authors)
      .set({ imagePath: null, updatedAt: nowIso })
      .where(eq(authors.id, author.id))
      .run();

    deps.events.emitLibraryUpdated('entity_updated');
    return c.json({ deleted: true, updatedAt: nowIso }, 200);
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
    let imageUpdated = false;
    let imageError: string | null = null;

    if (body.imageUrl) {
      try {
        const downloaded = await fetchRemoteImage(body.imageUrl, deps.fetchFn);
        nextImagePath = await saveAuthorPortraitBytes(
          existing.id,
          downloaded.bytes,
          downloaded.ext
        );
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

    syncBookSidecars(deps, affectedBookIds);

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

  // ── Narrator Handlers ───────────────────────────────────────────────────────
}

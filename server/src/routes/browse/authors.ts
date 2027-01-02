import { rmSync } from 'node:fs';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import {
  authors,
  type Book,
  bookAuthors,
  bookSeries,
  books,
  progress,
  series,
} from '../../db/schema';
import { invalidateCoverThumbnail } from '../../lib/cover-thumbs';
import { computeWeakEtag, isNotModified } from '../../lib/etag';
import { compareSemver, extractAndroidAppVersion } from '../../lib/android-client-version';
import { isTranslatorAuthor, normalizeAuthorRole } from '../../lib/metadata-utils';
import { naturalCompare } from '../../lib/natural-sort';
import { tolerateOptionalJsonBody } from '../../middleware/optional-json-body';
import {
  buildAccessibleBooksConditions,
  getAccessScopeEtagKey,
  isContentRestricted,
} from '../../lib/permissions';
import { computeProgressTrackOffsets } from '../../lib/progress-offset';
import { buildBookCoverUrl, serializeBookSummary } from '../../lib/serializers';
import { queryInChunks } from '../../lib/sql-chunks';
import {
  matchesAllSearchTokens,
  normalizeSearchText,
  tokenizeSearchQuery,
} from '../../lib/text-search';
import { MergeEntityError, mergeAuthorGroup } from '../../services/merge-entities';
import {
  compareSeriesSequence,
  loadBookRelationsMap,
  refreshBookSummaries,
} from '../../services/relations';
import { syncBookSidecars } from '../../services/sidecar-sync';
import { recordActivity } from '../../services/activity-log';
import type { AppDependencies, HonoEnv } from '../../types';
import { AuthorDetailSchema, AuthorSummarySchema, BatchJobSchema, ErrorSchema } from '../schemas';
import { registerAuthorAudibleRoutes } from './author-audible';
import { registerAuthorImageRoutes } from './author-images';
import { countMonitoredReleasedMissingBooks, loadUnmonitoredMissingKeySet } from './shared';
import {
  getUserProgressMap,
  idParam,
  libraryFilterQuery,
  parseCachedAudibleMissingBooks,
  resolveAuthorImageFullPath,
  searchQuery,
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
    304: { description: 'Not Modified' },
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

const normalizeAuthorRolesRoute = createRoute({
  method: 'post',
  path: '/authors/normalize-roles',
  tags: ['Browse'],
  summary: 'Normalize author role suffixes (e.g. "- translated by" to "- translator") (admin only)',
  security: [{ BearerAuth: [] }],
  middleware: [tolerateOptionalJsonBody] as const,
  request: {
    body: {
      required: false,
      content: {
        'application/json': {
          schema: z.object({
            dryRun: z.boolean().optional().default(false),
            removeTranslators: z.boolean().optional().default(false),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Author role normalization result or dry-run preview',
      content: {
        'application/json': {
          schema: z.object({
            dryRun: z.boolean(),
            renamedCount: z.number().int().nonnegative(),
            mergedCount: z.number().int().nonnegative(),
            removedCount: z.number().int().nonnegative(),
            affectedBookCount: z.number().int().nonnegative(),
            changes: z.array(
              z.object({
                id: z.string().uuid(),
                from: z.string(),
                to: z.string(),
                action: z.enum(['rename', 'merge', 'remove']),
                bookCount: z.number().int().nonnegative(),
              })
            ),
          }),
        },
      },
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

const batchMergeAuthorsRoute = createRoute({
  method: 'post',
  path: '/authors/merge/batch',
  tags: ['Browse'],
  summary: 'Start a background batch job to merge one or more duplicate author groups (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      content: {
        'application/json': {
          schema: z.object({
            merges: z
              .array(
                z.object({
                  targetAuthorId: z.string().uuid(),
                  sourceAuthorIds: z.array(z.string().uuid()).min(1),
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
      description: 'Batch author merge job started',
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

    const authorStamp = deps.db
      .select({
        count: sql<number>`count(*)`,
        maxUpdatedAt: sql<string>`coalesce(max(${authors.updatedAt}), '')`,
      })
      .from(authors)
      .get();

    const bookStamp = scope.impossible
      ? { count: 0, maxUpdatedAt: '', maxCreatedAt: '' }
      : deps.db
          .select({
            count: sql<number>`count(*)`,
            maxUpdatedAt: sql<string>`coalesce(max(${books.updatedAt}), '')`,
            maxCreatedAt: sql<string>`coalesce(max(${books.createdAt}), '')`,
          })
          .from(books)
          .where(scope.conditions.length > 0 ? and(...scope.conditions) : undefined)
          .get();

    const progressStamp = deps.db
      .select({
        count: sql<number>`count(*)`,
        maxUpdatedAt: sql<string>`coalesce(max(${progress.serverUpdatedAt}), '')`,
      })
      .from(progress)
      .where(eq(progress.userId, auth.userId))
      .get();

    const seriesStamp = deps.db
      .select({
        count: sql<number>`count(*)`,
        maxUpdatedAt: sql<string>`coalesce(max(${series.updatedAt}), '')`,
      })
      .from(series)
      .get();

    const etag = computeWeakEtag([
      'authors-v1',
      auth.userId,
      getAccessScopeEtagKey(auth),
      libraryId,
      q,
      authorStamp?.count ?? 0,
      authorStamp?.maxUpdatedAt ?? '',
      bookStamp?.count ?? 0,
      bookStamp?.maxUpdatedAt ?? '',
      bookStamp?.maxCreatedAt ?? '',
      progressStamp?.count ?? 0,
      progressStamp?.maxUpdatedAt ?? '',
      seriesStamp?.count ?? 0,
      seriesStamp?.maxUpdatedAt ?? '',
    ]);
    c.header('ETag', etag);
    c.header('Cache-Control', 'private, no-cache');
    if (isNotModified(c.req.header('if-none-match'), etag)) {
      return c.body(null, 304);
    }

    if (scope.impossible) {
      return c.json({ items: [] }, 200);
    }

    const allAuthors = deps.db
      .select({
        id: authors.id,
        name: authors.name,
        nameLower: authors.nameLower,
        hasBio: sql<number>`CASE WHEN trim(coalesce(${authors.bio}, '')) != '' THEN 1 ELSE 0 END`,
        imagePath: authors.imagePath,
        createdAt: authors.createdAt,
        updatedAt: authors.updatedAt,
        audibleMissingJson: authors.audibleMissingJson,
      })
      .from(authors)
      .orderBy(asc(authors.nameLower))
      .all();
    const searchTokens = tokenizeSearchQuery(q);
    const filteredAuthors =
      searchTokens.length > 0
        ? allAuthors.filter((a) =>
            matchesAllSearchTokens(normalizeSearchText(a.name), searchTokens)
          )
        : allAuthors;
    const filteredAuthorIds = filteredAuthors.map((a) => a.id);

    const bookJoinCond = and(
      eq(bookAuthors.bookId, books.id),
      isNull(books.missingAt),
      ...scope.conditions
    );
    const links =
      searchTokens.length > 0
        ? filteredAuthorIds.length > 0
          ? queryInChunks(filteredAuthorIds, (chunk) =>
              deps.db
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
                .where(inArray(bookAuthors.authorId, chunk))
                .all()
            )
          : []
        : deps.db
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

    const finishedBookIds = new Set(
      deps.db
        .select({ bookId: progress.bookId })
        .from(progress)
        .where(and(eq(progress.userId, auth.userId), eq(progress.isFinished, true)))
        .all()
        .map((r) => r.bookId)
    );
    const byAuthor = new Map<string, AuthorPreviewBook[]>();
    for (const row of links) {
      const list = byAuthor.get(row.authorId) ?? [];
      list.push(row.book);
      byAuthor.set(row.authorId, list);
    }

    const items = [];
    for (const a of filteredAuthors) {
      const authorBooks = byAuthor.get(a.id) ?? [];
      if (authorBooks.length === 0) continue;

      let completedCount = 0;
      let totalDurationSec = 0;
      for (const b of authorBooks) {
        totalDurationSec += b.durationSec;
        if (finishedBookIds.has(b.id)) completedCount++;
      }

      const previewBooks = selectAuthorPreviewBooks(authorBooks, primarySeriesByBook, 4);

      const audibleMissingBooks = parseCachedAudibleMissingBooks(a.audibleMissingJson, {
        includeSeriesName: true,
      });

      items.push({
        id: a.id,
        name: a.name,
        bio: null,
        hasBio: Boolean(a.hasBio),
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
          isFinished: finishedBookIds.has(b.id),
        })),
      });
    }

    items.sort((a, b) => naturalCompare(a.name, b.name));
    return c.json({ items }, 200);
  });

  // Register static Audible/Audnexus routes before parameterized /{id} routes
  registerAuthorAudibleRoutes(router, deps);

  router.openapi(mergeAuthorsRoute, async (c) => {
    const body = c.req.valid('json');
    const auth = c.get('auth');
    try {
      const result = await mergeAuthorGroup(
        { db: deps.db, sqlite: deps.sqlite, config: deps.config },
        body,
        { actor: auth ? { userId: auth.userId, username: auth.username } : null }
      );
      deps.events.emitLibraryUpdated('entity_updated');
      return c.json(
        {
          targetAuthorId: result.targetAuthorId,
          mergedAuthorIds: result.mergedAuthorIds,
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

  router.openapi(batchMergeAuthorsRoute, (c) => {
    const body = c.req.valid('json');
    const auth = c.get('auth');
    const job = deps.batchJobs.startBatchMergeAuthors(
      body.merges,
      auth ? { userId: auth.userId, username: auth.username } : null
    );
    return c.json(job, 202);
  });

  router.openapi(normalizeAuthorRolesRoute, async (c) => {
    const auth = c.get('auth');
    if (auth.role !== 'admin') {
      return c.json({ error: 'Admin privileges required' }, 403);
    }

    const body = c.req.valid('json') ?? { dryRun: false, removeTranslators: false };
    const dryRun = body.dryRun ?? false;
    const removeTranslators = body.removeTranslators ?? false;

    const allAuthors = deps.db
      .select({
        id: authors.id,
        name: authors.name,
        nameLower: authors.nameLower,
        bio: authors.bio,
        imagePath: authors.imagePath,
      })
      .from(authors)
      .all();

    const allLinks = deps.db
      .select({ bookId: bookAuthors.bookId, authorId: bookAuthors.authorId })
      .from(bookAuthors)
      .all();

    const bookCountByAuthorId = new Map<string, number>();
    const authorIdsByBookId = new Map<string, string[]>();
    for (const row of allLinks) {
      bookCountByAuthorId.set(row.authorId, (bookCountByAuthorId.get(row.authorId) ?? 0) + 1);
      const list = authorIdsByBookId.get(row.bookId) ?? [];
      list.push(row.authorId);
      authorIdsByBookId.set(row.bookId, list);
    }

    const authorById = new Map(allAuthors.map((a) => [a.id, a]));
    const translatorAuthorIds = new Set(
      allAuthors.filter((a) => isTranslatorAuthor(a.name)).map((a) => a.id)
    );

    const removableBookIdsByAuthorId = new Map<string, string[]>();
    if (removeTranslators) {
      for (const link of allLinks) {
        if (!translatorAuthorIds.has(link.authorId)) continue;
        const bookAuthorIds = authorIdsByBookId.get(link.bookId) ?? [];
        const hasNonTranslator = bookAuthorIds.some(
          (aid) => aid !== link.authorId && !translatorAuthorIds.has(aid) && authorById.has(aid)
        );
        if (hasNonTranslator) {
          const list = removableBookIdsByAuthorId.get(link.authorId) ?? [];
          list.push(link.bookId);
          removableBookIdsByAuthorId.set(link.authorId, list);
        }
      }
    }

    const existingByLower = new Map<string, string>();
    for (const a of allAuthors) {
      existingByLower.set(a.nameLower, a.id);
    }

    const plannedTargets = new Set<string>();
    const candidates: Array<{
      author: (typeof allAuthors)[number];
      to: string;
      action: 'rename' | 'merge' | 'remove';
      bookCount: number;
      removableBookIds?: string[];
    }> = [];

    for (const author of allAuthors) {
      if (removeTranslators && translatorAuthorIds.has(author.id)) {
        const removableBookIds = removableBookIdsByAuthorId.get(author.id) ?? [];
        const totalBooks = bookCountByAuthorId.get(author.id) ?? 0;
        if (removableBookIds.length > 0 || totalBooks === 0) {
          candidates.push({
            author,
            to: '',
            action: 'remove',
            bookCount: removableBookIds.length,
            removableBookIds,
          });
          if (removableBookIds.length === totalBooks) {
            continue;
          }
        }
      }

      const normalized = normalizeAuthorRole(author.name);
      if (!normalized || normalized === author.name) continue;
      const targetLower = normalized.toLowerCase();
      const existingId = existingByLower.get(targetLower);
      const willMerge =
        (existingId !== undefined && existingId !== author.id) || plannedTargets.has(targetLower);
      plannedTargets.add(targetLower);
      const removedHere =
        removeTranslators && translatorAuthorIds.has(author.id)
          ? (removableBookIdsByAuthorId.get(author.id)?.length ?? 0)
          : 0;
      const remainingBookCount = Math.max(
        0,
        (bookCountByAuthorId.get(author.id) ?? 0) - removedHere
      );
      candidates.push({
        author,
        to: normalized,
        action: willMerge ? 'merge' : 'rename',
        bookCount: remainingBookCount,
      });
    }

    const changes = candidates.map((item) => ({
      id: item.author.id,
      from: item.author.name,
      to: item.to,
      action: item.action,
      bookCount: item.bookCount,
    }));

    const renamedCount = changes.filter((ch) => ch.action === 'rename').length;
    const mergedCount = changes.filter((ch) => ch.action === 'merge').length;
    const removedCount = changes.filter((ch) => ch.action === 'remove').length;

    if (dryRun || candidates.length === 0) {
      const dryRunAffectedBooks = new Set<string>();
      for (const item of candidates) {
        if (item.action === 'remove') {
          for (const bid of item.removableBookIds ?? []) dryRunAffectedBooks.add(bid);
        } else {
          const linkedRows = deps.db
            .select({ bookId: bookAuthors.bookId })
            .from(bookAuthors)
            .where(eq(bookAuthors.authorId, item.author.id))
            .all();
          for (const row of linkedRows) dryRunAffectedBooks.add(row.bookId);
        }
      }
      return c.json(
        {
          dryRun,
          renamedCount,
          mergedCount,
          removedCount,
          affectedBookCount: dryRunAffectedBooks.size,
          changes,
        },
        200
      );
    }

    const nowIso = new Date().toISOString();
    const affectedBookSet = new Set<string>();
    const unusedImagePaths: string[] = [];

    const tx = deps.sqlite.transaction(() => {
      for (const item of candidates) {
        const current = deps.db
          .select({
            id: authors.id,
            name: authors.name,
            nameLower: authors.nameLower,
            bio: authors.bio,
            imagePath: authors.imagePath,
            imageHash: authors.imageHash,
          })
          .from(authors)
          .where(eq(authors.id, item.author.id))
          .get();
        if (!current) continue;

        if (item.action === 'remove') {
          const removableBookIds = item.removableBookIds ?? [];
          if (removableBookIds.length > 0) {
            deps.db
              .delete(bookAuthors)
              .where(
                and(
                  eq(bookAuthors.authorId, current.id),
                  inArray(bookAuthors.bookId, removableBookIds)
                )
              )
              .run();
            for (const bookId of removableBookIds) {
              affectedBookSet.add(bookId);
            }
          }
          const remaining = deps.db
            .select({ bookId: bookAuthors.bookId })
            .from(bookAuthors)
            .where(eq(bookAuthors.authorId, current.id))
            .get();
          if (!remaining) {
            deps.db.delete(authors).where(eq(authors.id, current.id)).run();
            if (current.imagePath) {
              unusedImagePaths.push(current.imagePath);
            }
          }
          continue;
        }

        const targetLower = item.to.toLowerCase();
        const existingTarget = deps.db
          .select({
            id: authors.id,
            name: authors.name,
            bio: authors.bio,
            imagePath: authors.imagePath,
            imageHash: authors.imageHash,
          })
          .from(authors)
          .where(eq(authors.nameLower, targetLower))
          .get();

        const currentLinks = deps.db
          .select({
            bookId: bookAuthors.bookId,
            position: bookAuthors.position,
          })
          .from(bookAuthors)
          .where(eq(bookAuthors.authorId, current.id))
          .all();

        for (const link of currentLinks) {
          affectedBookSet.add(link.bookId);
        }

        if (existingTarget && existingTarget.id !== current.id) {
          const targetBookIds = new Set(
            deps.db
              .select({ bookId: bookAuthors.bookId })
              .from(bookAuthors)
              .where(eq(bookAuthors.authorId, existingTarget.id))
              .all()
              .map((r) => r.bookId)
          );

          for (const link of currentLinks) {
            if (!targetBookIds.has(link.bookId)) {
              deps.db
                .insert(bookAuthors)
                .values({
                  bookId: link.bookId,
                  authorId: existingTarget.id,
                  position: link.position,
                })
                .onConflictDoNothing()
                .run();
              targetBookIds.add(link.bookId);
            }
          }

          deps.db.delete(bookAuthors).where(eq(bookAuthors.authorId, current.id)).run();
          deps.db.delete(authors).where(eq(authors.id, current.id)).run();

          const nextBio = existingTarget.bio?.trim() ? existingTarget.bio : current.bio;
          let nextImagePath = existingTarget.imagePath;
          let nextImageHash = existingTarget.imageHash;
          if (!nextImagePath && current.imagePath) {
            nextImagePath = current.imagePath;
            nextImageHash = current.imageHash;
          } else if (current.imagePath && current.imagePath !== nextImagePath) {
            unusedImagePaths.push(current.imagePath);
          }

          if (
            nextBio !== existingTarget.bio ||
            nextImagePath !== existingTarget.imagePath ||
            nextImageHash !== existingTarget.imageHash
          ) {
            deps.db
              .update(authors)
              .set({
                bio: nextBio,
                imagePath: nextImagePath,
                imageHash: nextImageHash,
                updatedAt: nowIso,
              })
              .where(eq(authors.id, existingTarget.id))
              .run();
          }
        } else {
          deps.db
            .update(authors)
            .set({
              name: item.to,
              nameLower: targetLower,
              updatedAt: nowIso,
            })
            .where(eq(authors.id, current.id))
            .run();
        }
      }

      const affectedBookIds = Array.from(affectedBookSet);
      if (affectedBookIds.length > 0) {
        refreshBookSummaries(deps.db, affectedBookIds, nowIso, {
          actor: { userId: auth.userId, username: auth.username },
          summary: 'Normalized author role suffixes',
        });
      }
    });
    tx();

    const affectedBookIds = Array.from(affectedBookSet);
    await syncBookSidecars(deps, affectedBookIds);

    for (const imgPath of unusedImagePaths) {
      const fullImgPath = resolveAuthorImageFullPath(deps.config.coversDir, imgPath);
      if (!fullImgPath) continue;
      try {
        rmSync(fullImgPath, { force: true });
      } catch {
        // ignore cleanup errors
      }
      const match = /^authors\/([^/]+)\.[^.]+$/.exec(imgPath);
      if (match?.[1]) {
        invalidateCoverThumbnail(deps.config.coversDir, `author-${match[1]}`);
      }
    }

    recordActivity(deps.db, {
      category: 'admin',
      action: 'authors.normalize_roles',
      status: 'completed',
      summary: `Normalized author roles (${renamedCount} renamed, ${mergedCount} merged, ${removedCount} removed)`,
      actorUserId: auth.userId,
      actorUsername: auth.username,
      targetType: 'authors',
      details: {
        renamedCount,
        mergedCount,
        removedCount,
        affectedBookCount: affectedBookIds.length,
        removeTranslators,
      },
    });

    deps.events.emitLibraryUpdated('entity_updated');
    return c.json(
      {
        dryRun: false,
        renamedCount,
        mergedCount,
        removedCount,
        affectedBookCount: affectedBookIds.length,
        changes,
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

    const relMap = loadBookRelationsMap(
      deps.db,
      authorBooks.map((b) => b.id)
    );

    // COMPAT(android < 1.22.0): Older Android APKs expect playable audio tracks on
    // author detail books; omit 0-track ebook-only books for those clients.
    const androidVersion = extractAndroidAppVersion(
      c.req.header('user-agent'),
      c.req.header('x-app-version')
    );
    const legacyAndroidAudioOnly =
      androidVersion !== null && compareSemver(androidVersion, '1.22.0') < 0;
    const visibleAuthorBooks = legacyAndroidAudioOnly
      ? authorBooks.filter((b) => (relMap.get(b.id)?.trackCount ?? 0) > 0)
      : authorBooks;

    const progressMap = getUserProgressMap(
      deps,
      auth.userId,
      visibleAuthorBooks.map((b) => b.id)
    );

    // Order all books by primary series + sequence (matching Audiobookshelf's author view),
    // with standalone books afterwards sorted by published year then title.
    visibleAuthorBooks.sort((x, y) => {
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
      visibleAuthorBooks.map((b) => progressMap.get(b.id))
    );
    let completedCount = 0;
    let totalDurationSec = 0;
    const serializedByBookId = new Map<string, ReturnType<typeof serializeBookSummary>>();
    const serializedBooks = visibleAuthorBooks.map((b) => {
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
    for (const b of visibleAuthorBooks) {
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

    const audibleMissingBooks = parseCachedAudibleMissingBooks(a.audibleMissingJson, {
      includeSeriesName: true,
    });

    const unmonitoredKeys = loadUnmonitoredMissingKeySet(deps.db);

    return c.json(
      {
        id: a.id,
        name: a.name,
        bio: a.bio,
        imageUrl: a.imagePath ? `/api/authors/${a.id}/image` : null,
        updatedAt: a.updatedAt,
        bookCount: serializedBooks.length,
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

  router.openapi(updateAuthorRoute, async (c) => {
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

    await syncBookSidecars(deps, affectedBookIds);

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

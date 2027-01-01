import { resolve } from 'node:path';
import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  gt,
  inArray,
  isNotNull,
  isNull,
  like,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { searchBookIdsFts } from '../db/fts';
import {
  bookAuthors,
  bookEbookAlignments,
  bookEbooks,
  bookmarks,
  bookNarrators,
  bookSeries,
  books,
  bookVersions,
  chapters,
  libraries,
  type Progress,
  progress,
  readingProgress,
  tracks,
  userBookRatings,
  userHardcoverBooks,
} from '../db/schema';
import { compareSemver, extractAndroidAppVersion } from '../lib/android-client-version';
import { safeClientError } from '../lib/error-response';
import { computeWeakEtag, isNotModified } from '../lib/etag';
import { evaluateBookFileMetadataStatus } from '../lib/file-metadata-sync';
import {
  normalizeStringList,
  parsePublishedDateString,
  parseStringListJson,
  serializeStringListJson,
} from '../lib/metadata-utils';
import { naturalCompare } from '../lib/natural-sort';
import {
  buildAccessibleBooksConditions,
  canAccessBook,
  getAccessScopeEtagKey,
} from '../lib/permissions';
import { computeProgressTrackOffsets } from '../lib/progress-offset';
import { buildBookCoverUrl, serializeBookSummary, serializeProgress } from '../lib/serializers';
import { isStandaloneFileBook } from '../lib/series-folder';
import { findNextConsecutiveSeriesBook } from '../lib/series-next';
import { queryInChunks } from '../lib/sql-chunks';
import { createAuthMiddleware, requireAdmin } from '../middleware/auth';
import { generateConvertPreview, getConvertSourceInfo } from '../services/audio-converter';
import { recordBookDiff } from '../services/book-history';
import {
  computeOverallPositionForTrack,
  listBookVersions,
  mapOverallPositionToVersion,
  pickBookVersion,
  promoteVersionToPrimary,
  purgeBookVersion,
  restoreBookVersion,
  trashBookVersion,
} from '../services/book-versions';
import { getBookRootDir } from '../services/libraries';
import { evaluateBooksOrganizationStatus } from '../services/organizer';
import {
  cleanupOrphanedEntities,
  compareSeriesSequence,
  loadBookRelationsMap,
  reconcileBookSeriesAudibleMissing,
  type SeriesEntryInput,
  splitNames,
  syncBookRelations,
} from '../services/relations';
import type { AppDependencies, HonoEnv } from '../types';
import { registerBookAudibleRoutes } from './book-audible';
import { registerBookChapterRoutes } from './book-chapters';
import { registerBookCoverRoutes } from './book-covers';
import { registerBookEbookRoutes, serializeBookEbook } from './book-ebooks';
import { serializeReadingProgress } from './reading-progress';
import { registerBookEmbedRoutes } from './book-embed';
import { registerBookFileRoutes } from './book-files';
import { registerBookHistoryRoutes } from './book-history';
import { registerBookMetadataSourceRoutes } from './book-metadata-sources';
import { syncBookSidecars } from '../services/sidecar-sync';
import {
  BookDetailSchema,
  BookSummarySchema,
  BookVersionIdSchema,
  BookVersionSchema,
  ConvertSourceInfoSchema,
  DownloadCheckRequestSchema,
  DownloadCheckResponseSchema,
  ErrorSchema,
  nullableRef,
  UpdateBookMetadataSchema,
} from './schemas';

export { serializeBookSummary, serializeProgress, UpdateBookMetadataSchema };

const listBooksRoute = createRoute({
  method: 'get',
  path: '/',
  tags: ['Books'],
  summary: 'List audiobooks in the library',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      libraryId: z.string().uuid().optional(),
      search: z.string().trim().optional(),
      author: z.string().trim().optional(),
      authorId: z.string().uuid().optional(),
      narratorId: z.string().uuid().optional(),
      seriesId: z.string().uuid().optional(),
      tag: z.string().trim().optional(),
      genre: z.string().trim().optional(),
      matched: z.enum(['true', 'false']).optional(),
      organized: z.enum(['true', 'false']).optional(),
      inProgress: z.enum(['true', 'false']).optional(),
      format: z.enum(['all', 'audio', 'ebook', 'audio_only', 'ebook_only', 'hybrid']).optional(),
      fileMetadataSync: z.enum(['synced', 'out_of_sync', 'unchecked']).optional(),
      sort: z
        .enum(['title', 'author', 'series', 'recent', 'duration', 'duration_asc', 'relevance'])
        .optional(),
      includeMissing: z.enum(['true', 'false']).optional().default('false'),
      compact: z.enum(['true', 'false']).optional().default('false'),
      includeOrgStatus: z.enum(['true', 'false']).optional().default('true'),
      limit: z.coerce.number().int().min(1).max(5000).optional().default(50),
      offset: z.coerce.number().int().min(0).optional().default(0),
    }),
  },
  responses: {
    200: {
      description: 'Paginated list of books with current user progress',
      content: {
        'application/json': {
          schema: z.object({
            total: z.number().int(),
            limit: z.number().int(),
            offset: z.number().int(),
            items: z.array(BookSummarySchema),
          }),
        },
      },
    },
    304: { description: 'Not Modified' },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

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

const NextInSeriesBookSchema = z
  .object({
    id: z.string().uuid(),
    title: z.string(),
    author: z.string().nullable(),
    series: z.string().nullable(),
    seriesIndex: z.string().nullable(),
    coverUrl: z.string().nullable(),
    durationSec: z.number().nonnegative(),
    isFinished: z.boolean(),
  })
  .openapi('NextInSeriesBook');

const getNextInSeriesRoute = createRoute({
  method: 'get',
  path: '/{id}/next-in-series',
  tags: ['Books'],
  summary: 'Get the next consecutive book in the same series (never skipping a number)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({ id: z.string().uuid() }),
    query: z.object({
      includeDecimals: z.enum(['true', 'false']).optional().default('true'),
    }),
  },
  responses: {
    200: {
      description: 'Next consecutive book in series, or null if none exists',
      content: {
        'application/json': {
          schema: z.object({ book: nullableRef(NextInSeriesBookSchema) }),
        },
      },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getBookRoute = createRoute({
  method: 'get',
  path: '/{id}',
  tags: ['Books'],
  summary: 'Get audiobook details including tracks, chapters, and user progress',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    query: z.object({
      versionId: BookVersionIdSchema.optional(),
    }),
  },
  responses: {
    200: {
      description: 'Book detail',
      content: { 'application/json': { schema: BookDetailSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const updateBookRoute = createRoute({
  method: 'patch',
  path: '/{id}',
  tags: ['Books'],
  summary: 'Update book metadata and optionally write sidecar metadata.json (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    body: {
      content: { 'application/json': { schema: UpdateBookMetadataSchema } },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Updated book metadata',
      content: {
        'application/json': {
          schema: z.object({
            book: BookSummarySchema,
            sidecarWritten: z.boolean(),
          }),
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function createBookRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();
  const requireAuth = createAuthMiddleware(deps);

  router.use('*', requireAuth);

  router.openapi(listBooksRoute, (c) => {
    const auth = c.get('auth');
    const query = c.req.valid('query');
    const includeMissing = query.includeMissing === 'true' && auth.role === 'admin';
    const omitDescription = query.compact === 'true';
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

    const progressStamp = deps.db
      .select({
        count: sql<number>`count(*)`,
        maxUpdatedAt: sql<string>`coalesce(max(${progress.serverUpdatedAt}), '')`,
      })
      .from(progress)
      .where(eq(progress.userId, auth.userId))
      .get();

    const libStamp =
      auth.role === 'admin'
        ? deps.db
            .select({
              count: sql<number>`count(*)`,
              maxUpdatedAt: sql<string>`coalesce(max(${libraries.updatedAt}), '')`,
            })
            .from(libraries)
            .get()
        : null;

    const hardcoverSettings = deps.hardcoverSync?.getUserSyncConfig(auth.userId);
    const hardcoverEnabled = Boolean(hardcoverSettings?.enabled && hardcoverSettings?.hasToken);
    const hardcoverMinProgressPercent = hardcoverSettings?.minProgressPercent ?? 5;
    const hardcoverStamp = hardcoverEnabled
      ? deps.db
          .select({
            count: sql<number>`count(*)`,
            maxUpdatedAt: sql<string>`coalesce(max(${userHardcoverBooks.updatedAt}), '')`,
          })
          .from(userHardcoverBooks)
          .where(eq(userHardcoverBooks.userId, auth.userId))
          .get()
      : null;

    const versionStamp = deps.db
      .select({
        count: sql<number>`count(*)`,
        maxUpdatedAt: sql<string>`coalesce(max(${bookVersions.updatedAt}), '')`,
      })
      .from(bookVersions)
      .get();

    const userRatingStamp = deps.db
      .select({
        count: sql<number>`count(*)`,
        maxUpdatedAt: sql<string>`coalesce(max(${userBookRatings.updatedAt}), '')`,
      })
      .from(userBookRatings)
      .where(eq(userBookRatings.userId, auth.userId))
      .get();

    const ebookStamp = deps.db
      .select({
        count: sql<number>`count(*)`,
        maxUpdatedAt: sql<string>`coalesce(max(${bookEbooks.updatedAt}), '')`,
      })
      .from(bookEbooks)
      .get();

    const readingProgressStamp = deps.db
      .select({
        count: sql<number>`count(*)`,
        maxUpdatedAt: sql<string>`coalesce(max(${readingProgress.serverUpdatedAt}), '')`,
      })
      .from(readingProgress)
      .where(eq(readingProgress.userId, auth.userId))
      .get();

    // COMPAT(android < 1.22.0): Older Android APKs did not filter `hasAudio` and expect
    // audio tracks on returned books; default omitted `format` to 'audio' for those clients.
    const androidVersion = extractAndroidAppVersion(
      c.req.header('user-agent'),
      c.req.header('x-app-version')
    );
    const legacyAndroidAudioOnly =
      !query.format && androidVersion !== null && compareSemver(androidVersion, '1.22.0') < 0;
    const effectiveFormat = legacyAndroidAudioOnly ? 'audio' : query.format;

    const etag = computeWeakEtag([
      'books-v6',
      auth.userId,
      getAccessScopeEtagKey(auth),
      query.libraryId,
      query.search,
      query.author,
      query.authorId,
      query.narratorId,
      query.seriesId,
      query.tag,
      query.genre,
      query.matched,
      query.organized,
      query.inProgress,
      effectiveFormat,
      query.fileMetadataSync,
      query.sort,
      includeMissing,
      omitDescription,
      query.includeOrgStatus,
      query.limit,
      query.offset,
      bookStamp?.count ?? 0,
      bookStamp?.maxUpdatedAt ?? '',
      bookStamp?.maxCreatedAt ?? '',
      bookStamp?.fileMetaCheckedCount ?? 0,
      versionStamp?.count ?? 0,
      versionStamp?.maxUpdatedAt ?? '',
      progressStamp?.count ?? 0,
      progressStamp?.maxUpdatedAt ?? '',
      ebookStamp?.count ?? 0,
      ebookStamp?.maxUpdatedAt ?? '',
      readingProgressStamp?.count ?? 0,
      readingProgressStamp?.maxUpdatedAt ?? '',
      libStamp?.count ?? 0,
      libStamp?.maxUpdatedAt ?? '',
      hardcoverEnabled,
      hardcoverMinProgressPercent,
      hardcoverStamp?.count ?? 0,
      hardcoverStamp?.maxUpdatedAt ?? '',
      userRatingStamp?.count ?? 0,
      userRatingStamp?.maxUpdatedAt ?? '',
    ]);
    c.header('ETag', etag);
    c.header('Cache-Control', 'private, no-cache');
    if (isNotModified(c.req.header('if-none-match'), etag)) {
      return c.body(null, 304);
    }

    if (scope.impossible) {
      return c.json({ total: 0, limit: query.limit, offset: query.offset, items: [] }, 200);
    }

    // Apply relational entity filters (authorId / narratorId / seriesId)
    let allowedBookIds: Set<string> | null = null;
    const intersectIds = (ids: string[]) => {
      if (allowedBookIds === null) {
        allowedBookIds = new Set(ids);
      } else {
        const next = new Set<string>();
        for (const id of ids) {
          if (allowedBookIds.has(id)) next.add(id);
        }
        allowedBookIds = next;
      }
    };

    if (query.authorId) {
      const rows = deps.db
        .select({ bookId: bookAuthors.bookId })
        .from(bookAuthors)
        .where(eq(bookAuthors.authorId, query.authorId))
        .all();
      intersectIds(rows.map((r) => r.bookId));
    }
    if (query.narratorId) {
      const rows = deps.db
        .select({ bookId: bookNarrators.bookId })
        .from(bookNarrators)
        .where(eq(bookNarrators.narratorId, query.narratorId))
        .all();
      intersectIds(rows.map((r) => r.bookId));
    }
    if (query.seriesId) {
      const rows = deps.db
        .select({ bookId: bookSeries.bookId })
        .from(bookSeries)
        .where(eq(bookSeries.seriesId, query.seriesId))
        .all();
      intersectIds(rows.map((r) => r.bookId));
    }
    const effectiveSort = query.sort ?? (query.search ? 'relevance' : 'title');
    const hasFormatFilter = Boolean(effectiveFormat && effectiveFormat !== 'all');
    const canPaginateInSql =
      effectiveSort !== 'relevance' &&
      effectiveSort !== 'series' &&
      !query.tag &&
      !query.genre &&
      !hasFormatFilter &&
      query.inProgress !== 'true' &&
      query.organized === undefined &&
      query.fileMetadataSync === undefined;
    const useSqlInProgressJoin = false;
    const inProgressCondition = and(
      eq(progress.userId, auth.userId),
      eq(progress.isFinished, false),
      or(gt(progress.positionSec, 0), isNotNull(progress.trackId))
    );

    let inProgressRankMap: Map<string, number> | null = null;
    if (query.inProgress === 'true') {
      const audioRows = deps.db
        .select({ bookId: progress.bookId, updatedAt: progress.serverUpdatedAt })
        .from(progress)
        .where(inProgressCondition)
        .all();
      const finishedBookIds = new Set(
        deps.db
          .select({ bookId: progress.bookId })
          .from(progress)
          .where(and(eq(progress.userId, auth.userId), eq(progress.isFinished, true)))
          .all()
          .map((r) => r.bookId)
      );
      const readingRows = deps.db
        .select({ bookId: readingProgress.bookId, updatedAt: readingProgress.serverUpdatedAt })
        .from(readingProgress)
        .where(and(eq(readingProgress.userId, auth.userId), gt(readingProgress.fraction, 0)))
        .all()
        .filter((r) => !finishedBookIds.has(r.bookId));

      const mergedByBook = new Map<string, string>();
      for (const r of [...audioRows, ...readingRows]) {
        const prev = mergedByBook.get(r.bookId);
        if (!prev || r.updatedAt > prev) {
          mergedByBook.set(r.bookId, r.updatedAt);
        }
      }
      const sortedIds = Array.from(mergedByBook.entries())
        .sort((a, b) => b[1].localeCompare(a[1]))
        .map(([bookId]) => bookId);
      inProgressRankMap = new Map(sortedIds.map((bookId, idx) => [bookId, idx]));
      intersectIds(sortedIds);
    }

    if (allowedBookIds !== null && (allowedBookIds as Set<string>).size === 0) {
      return c.json({ total: 0, limit: query.limit, offset: query.offset, items: [] }, 200);
    }

    const conditions: Array<SQL<unknown> | undefined> = [...scope.conditions];
    if (!includeMissing) {
      conditions.push(isNull(books.missingAt));
    }
    let largeAllowedIdSet: Set<string> | null = null;
    if (allowedBookIds !== null) {
      const allowedSet = allowedBookIds as Set<string>;
      const allowedArr = Array.from(allowedSet);
      if (allowedArr.length <= 400) {
        conditions.push(inArray(books.id, allowedArr));
      } else {
        largeAllowedIdSet = allowedSet;
      }
    }
    let ftsRankMap: Map<string, number> | null = null;
    let largeFtsIdSet: Set<string> | null = null;
    if (query.search) {
      const ftsIds = searchBookIdsFts(deps.sqlite, query.search, {
        libraryId: query.libraryId,
        includeMissing,
      });
      if (ftsIds !== null) {
        if (ftsIds.length === 0) {
          return c.json({ total: 0, limit: query.limit, offset: query.offset, items: [] }, 200);
        }
        ftsRankMap = new Map(ftsIds.map((id, idx) => [id, idx]));
        if (ftsIds.length <= 400) {
          conditions.push(inArray(books.id, ftsIds));
        } else {
          // Avoid exceeding SQLite's bind variable limit (SQLITE_MAX_VARIABLE_NUMBER)
          // on large libraries with common search terms.
          largeFtsIdSet = new Set(ftsIds);
        }
      } else {
        const pattern = `%${query.search}%`;
        conditions.push(
          or(
            like(books.title, pattern),
            like(books.subtitle, pattern),
            like(books.author, pattern),
            like(books.narrator, pattern),
            like(books.series, pattern),
            like(books.publisher, pattern),
            like(books.description, pattern),
            like(books.genresJson, pattern),
            like(books.tagsJson, pattern),
            like(books.asin, pattern),
            like(books.isbn, pattern)
          )
        );
      }
    }
    if (query.author) {
      conditions.push(like(books.author, `%${query.author}%`));
    }
    if (query.matched !== undefined) {
      conditions.push(
        query.matched === 'true' ? isNotNull(books.matchedAt) : isNull(books.matchedAt)
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const orderBy =
      effectiveSort === 'recent'
        ? desc(books.createdAt)
        : effectiveSort === 'duration'
          ? desc(books.durationSec)
          : effectiveSort === 'duration_asc'
            ? asc(books.durationSec)
            : effectiveSort === 'author'
              ? asc(books.author)
              : asc(books.title);

    // Always select fileMetadataJson and description so evaluateBookFileMetadataStatus
    // computes accurate fileMetadataSynced/diffCount even when omitDescription=true
    // (serializeBookSummary still omits description from the JSON response).
    const { scanCacheJson: _omitScanCacheCol, ...baseBookColumns } = getTableColumns(books);
    const listBookColumns = {
      ...baseBookColumns,
      scanCacheJson: sql<string | null>`null`,
    };

    let total: number;
    let paged: Array<typeof books.$inferSelect>;
    let orgStatusMap: Map<string, boolean> | null = null;
    let preloadedRelMap: ReturnType<typeof loadBookRelationsMap> | null = null;

    const effectiveCanPaginateInSql =
      canPaginateInSql && largeFtsIdSet === null && largeAllowedIdSet === null;

    if (query.inProgress === 'true' && !effectiveCanPaginateInSql && inProgressRankMap === null) {
      const rows = deps.db
        .select({ bookId: progress.bookId })
        .from(progress)
        .where(inProgressCondition)
        .orderBy(desc(progress.serverUpdatedAt))
        .all();
      inProgressRankMap = new Map(rows.map((r, idx) => [r.bookId, idx]));
      if (inProgressRankMap.size === 0) {
        return c.json({ total: 0, limit: query.limit, offset: query.offset, items: [] }, 200);
      }
      if (largeAllowedIdSet !== null) {
        const intersected = new Set<string>();
        for (const id of largeAllowedIdSet) {
          if (inProgressRankMap.has(id)) intersected.add(id);
        }
        largeAllowedIdSet = intersected;
      } else if (largeFtsIdSet !== null) {
        const intersected = new Set<string>();
        for (const id of largeFtsIdSet) {
          if (inProgressRankMap.has(id)) intersected.add(id);
        }
        largeFtsIdSet = intersected;
      }
    }

    if (effectiveCanPaginateInSql) {
      if (useSqlInProgressJoin) {
        const joinedWhere = whereClause
          ? and(whereClause, inProgressCondition)
          : inProgressCondition;
        total =
          deps.db
            .select({ count: sql<number>`count(*)` })
            .from(books)
            .innerJoin(progress, eq(progress.bookId, books.id))
            .where(joinedWhere)
            .get()?.count ?? 0;
        if (total === 0 || query.offset >= total) {
          return c.json({ total, limit: query.limit, offset: query.offset, items: [] }, 200);
        }
        const sqlOrderBy = !query.sort ? desc(progress.serverUpdatedAt) : orderBy;
        paged = deps.db
          .select(listBookColumns)
          .from(books)
          .innerJoin(progress, eq(progress.bookId, books.id))
          .where(joinedWhere)
          .orderBy(sqlOrderBy, asc(books.title))
          .limit(query.limit)
          .offset(query.offset)
          .all();
      } else {
        total =
          deps.db
            .select({ count: sql<number>`count(*)` })
            .from(books)
            .where(whereClause)
            .get()?.count ?? 0;
        if (total === 0 || query.offset >= total) {
          return c.json({ total, limit: query.limit, offset: query.offset, items: [] }, 200);
        }
        paged = deps.db
          .select(listBookColumns)
          .from(books)
          .where(whereClause)
          .orderBy(orderBy, asc(books.title))
          .limit(query.limit)
          .offset(query.offset)
          .all();
      }
    } else {
      let allMatched: Array<typeof books.$inferSelect>;
      if (largeFtsIdSet !== null) {
        const allowedFilter = largeAllowedIdSet;
        const idsToFetch = allowedFilter
          ? Array.from(largeFtsIdSet).filter((id) => allowedFilter.has(id))
          : Array.from(largeFtsIdSet);
        allMatched = queryInChunks(idsToFetch, (chunk) =>
          deps.db
            .select(listBookColumns)
            .from(books)
            .where(
              whereClause ? and(whereClause, inArray(books.id, chunk)) : inArray(books.id, chunk)
            )
            .all()
        );
      } else if (largeAllowedIdSet !== null) {
        allMatched = queryInChunks(Array.from(largeAllowedIdSet), (chunk) =>
          deps.db
            .select(listBookColumns)
            .from(books)
            .where(
              whereClause ? and(whereClause, inArray(books.id, chunk)) : inArray(books.id, chunk)
            )
            .all()
        );
      } else {
        allMatched = deps.db
          .select(listBookColumns)
          .from(books)
          .where(whereClause)
          .orderBy(orderBy, asc(books.title))
          .all();
      }

      if (query.inProgress === 'true' && !query.sort && inProgressRankMap) {
        allMatched.sort(
          (a, b) =>
            (inProgressRankMap!.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
            (inProgressRankMap!.get(b.id) ?? Number.MAX_SAFE_INTEGER)
        );
      } else if (effectiveSort === 'relevance' && ftsRankMap) {
        allMatched.sort(
          (a, b) =>
            (ftsRankMap!.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
            (ftsRankMap!.get(b.id) ?? Number.MAX_SAFE_INTEGER)
        );
      } else if (effectiveSort === 'series') {
        allMatched.sort((a, b) => {
          const seriesA = a.series?.trim() || null;
          const seriesB = b.series?.trim() || null;
          if (!seriesA && !seriesB) return naturalCompare(a.title, b.title);
          if (!seriesA) return 1;
          if (!seriesB) return -1;

          const seriesCmp = naturalCompare(seriesA, seriesB);
          if (seriesCmp !== 0) return seriesCmp;

          return compareSeriesSequence(a.seriesIndex, b.seriesIndex, a.title, b.title);
        });
      }

      if (query.tag) {
        const targetTag = query.tag.toLowerCase();
        allMatched = allMatched.filter((b) =>
          parseStringListJson(b.tagsJson).some((t) => t.toLowerCase() === targetTag)
        );
      }
      if (query.genre) {
        const targetGenre = query.genre.toLowerCase();
        allMatched = allMatched.filter((b) =>
          parseStringListJson(b.genresJson).some((g) => g.toLowerCase() === targetGenre)
        );
      }

      if (query.organized !== undefined) {
        const wantOrganized = query.organized === 'true';
        orgStatusMap = evaluateBooksOrganizationStatus(deps.db, allMatched);
        allMatched = allMatched.filter((b) => (orgStatusMap!.get(b.id) ?? false) === wantOrganized);
      }

      if (hasFormatFilter) {
        preloadedRelMap =
          preloadedRelMap ??
          loadBookRelationsMap(
            deps.db,
            allMatched.map((b) => b.id)
          );
        allMatched = allMatched.filter((b) => {
          const rel = preloadedRelMap!.get(b.id);
          const hasAudio = (rel?.trackCount ?? 0) > 0;
          const hasEbook = rel?.hasEbook ?? false;
          if (effectiveFormat === 'audio') return hasAudio;
          if (effectiveFormat === 'ebook') return hasEbook;
          if (effectiveFormat === 'audio_only') return hasAudio && !hasEbook;
          if (effectiveFormat === 'ebook_only') return !hasAudio && hasEbook;
          if (effectiveFormat === 'hybrid') return hasAudio && hasEbook;
          return true;
        });
      }

      if (query.fileMetadataSync !== undefined) {
        preloadedRelMap =
          preloadedRelMap ??
          loadBookRelationsMap(
            deps.db,
            allMatched.map((b) => b.id)
          );
        allMatched = allMatched.filter((b) => {
          const status = evaluateBookFileMetadataStatus(b, preloadedRelMap!.get(b.id));
          if (query.fileMetadataSync === 'synced') return status.synced === true;
          if (query.fileMetadataSync === 'out_of_sync') return status.synced === false;
          return status.synced === null;
        });
      }

      total = allMatched.length;
      paged = allMatched.slice(query.offset, query.offset + query.limit);
    }
    if (paged.length === 0) {
      return c.json({ total, limit: query.limit, offset: query.offset, items: [] }, 200);
    }
    const pagedIds = paged.map((b) => b.id);

    const relMap = preloadedRelMap ?? loadBookRelationsMap(deps.db, pagedIds);
    const shouldIncludeOrgStatus = query.includeOrgStatus !== 'false';
    if (orgStatusMap === null && auth.role === 'admin' && shouldIncludeOrgStatus) {
      orgStatusMap = evaluateBooksOrganizationStatus(deps.db, paged, relMap);
    }
    const userProgressRows = deps.db
      .select()
      .from(progress)
      .where(and(eq(progress.userId, auth.userId), inArray(progress.bookId, pagedIds)))
      .all();
    const progressByBook = new Map<string, Progress>();
    for (const p of userProgressRows) {
      progressByBook.set(p.bookId, p);
    }
    const userReadingRows = deps.db
      .select({
        bookId: readingProgress.bookId,
        fraction: readingProgress.fraction,
        chapterIndex: readingProgress.chapterIndex,
        chapterTitle: readingProgress.chapterTitle,
        serverUpdatedAt: readingProgress.serverUpdatedAt,
      })
      .from(readingProgress)
      .where(
        and(eq(readingProgress.userId, auth.userId), inArray(readingProgress.bookId, pagedIds))
      )
      .all();
    const readingProgressByBook = new Map<
      string,
      {
        fraction: number;
        chapterIndex: number | null;
        chapterTitle: string | null;
        serverUpdatedAt: string;
      }
    >();
    for (const r of userReadingRows) {
      readingProgressByBook.set(r.bookId, {
        fraction: Math.max(0, Math.min(1, Number.isFinite(r.fraction) ? r.fraction : 0)),
        chapterIndex: r.chapterIndex ?? null,
        chapterTitle: r.chapterTitle ?? null,
        serverUpdatedAt: r.serverUpdatedAt,
      });
    }
    const userRatingRows = deps.db
      .select()
      .from(userBookRatings)
      .where(
        and(eq(userBookRatings.userId, auth.userId), inArray(userBookRatings.bookId, pagedIds))
      )
      .all();
    const userRatingByBook = new Map<
      string,
      { rating: number | null; review: string | null; updatedAt: string }
    >();
    for (const r of userRatingRows) {
      userRatingByBook.set(r.bookId, {
        rating: r.rating,
        review: r.review,
        updatedAt: r.updatedAt,
      });
    }
    const trackOffsets = computeProgressTrackOffsets(
      deps.db,
      paged.map((b) => progressByBook.get(b.id))
    );
    const hardcoverMap = hardcoverEnabled
      ? (deps.hardcoverSync?.getBookMappingsForBooks(auth.userId, pagedIds) ?? new Map())
      : null;

    return c.json(
      {
        total,
        limit: query.limit,
        offset: query.offset,
        items: paged.map((b) => ({
          ...serializeBookSummary(
            b,
            progressByBook.get(b.id),
            relMap.get(b.id),
            orgStatusMap?.get(b.id) ?? null,
            undefined,
            {
              ...(omitDescription ? { omitDescription: true } : {}),
              trackOffsetSec: trackOffsets.get(b.id) ?? 0,
              userRating: userRatingByBook.get(b.id) ?? null,
              readingProgressSummary: readingProgressByBook.get(b.id) ?? null,
            }
          ),
          hardcover: {
            enabled: hardcoverEnabled,
            minProgressPercent: hardcoverMinProgressPercent,
            mapping: hardcoverMap?.get(b.id) ?? null,
          },
        })),
      },
      200
    );
  });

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

    const ebookByBookId = new Map(
      deps.db
        .select({ bookId: bookEbooks.bookId, sha256: bookEbooks.sha256 })
        .from(bookEbooks)
        .where(inArray(bookEbooks.bookId, uniqueIds))
        .all()
        .map((e) => [e.bookId, e])
    );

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
      }
    > = {};

    for (const id of uniqueIds) {
      const book = bookById.get(id);
      const bookTracks = tracksByBookId.get(id) ?? [];
      const hasEbook = ebookByBookId.has(id);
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
        };
      }
    }

    return c.json({ items }, 200);
  });

  // Register static/sub-resource routes before parameterized `/{id}` so static paths
  // like `/audible/search` and `/series-collage` are not captured by `GET /{id}` UUID validation.
  registerBookAudibleRoutes(router, deps);
  registerBookCoverRoutes(router, deps);
  registerBookEbookRoutes(router, deps);

  router.openapi(getNextInSeriesRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const { includeDecimals: includeDecimalsParam } = c.req.valid('query');
    const includeDecimals = includeDecimalsParam !== 'false';

    const isAdmin = auth.role === 'admin';
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || !canAccessBook(auth, book) || (book.trashedAt !== null && !isAdmin)) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const primaryJoin = deps.db
      .select({
        seriesId: bookSeries.seriesId,
        sequence: bookSeries.sequence,
      })
      .from(bookSeries)
      .where(eq(bookSeries.bookId, book.id))
      .orderBy(asc(bookSeries.position))
      .limit(1)
      .get();

    type CandidateRow = {
      id: string;
      title: string;
      author: string | null;
      series: string | null;
      seriesIndex: string | null;
      coverPath: string | null;
      coverHash: string | null;
      updatedAt: string;
      durationSec: number;
      sequence: string | null;
      dramatized: boolean;
    };

    let currentSequence: string | null = null;
    let candidates: CandidateRow[] = [];

    if (primaryJoin) {
      currentSequence = primaryJoin.sequence ?? book.seriesIndex;
      const rows = deps.db
        .select({
          book: books,
          sequence: bookSeries.sequence,
        })
        .from(bookSeries)
        .innerJoin(books, eq(books.id, bookSeries.bookId))
        .where(
          and(
            eq(bookSeries.seriesId, primaryJoin.seriesId),
            isNull(books.missingAt),
            isNull(books.trashedAt)
          )
        )
        .all();

      candidates = rows
        .filter((row) => canAccessBook(auth, row.book))
        .map((row) => ({
          id: row.book.id,
          title: row.book.title,
          author: row.book.author,
          series: row.book.series,
          seriesIndex: row.sequence ?? row.book.seriesIndex,
          coverPath: row.book.coverPath,
          coverHash: row.book.coverHash,
          updatedAt: row.book.updatedAt,
          durationSec: row.book.durationSec,
          sequence: row.sequence ?? row.book.seriesIndex,
          dramatized: row.book.dramatized,
        }));
    } else if (book.series && book.series.trim()) {
      currentSequence = book.seriesIndex;
      const normalizedSeries = book.series.trim().toLowerCase();
      const rows = deps.db
        .select()
        .from(books)
        .where(
          and(
            sql`lower(trim(${books.series})) = ${normalizedSeries}`,
            isNull(books.missingAt),
            isNull(books.trashedAt)
          )
        )
        .all();

      candidates = rows
        .filter((b) => canAccessBook(auth, b))
        .map((b) => ({
          id: b.id,
          title: b.title,
          author: b.author,
          series: b.series,
          seriesIndex: b.seriesIndex,
          coverPath: b.coverPath,
          coverHash: b.coverHash,
          updatedAt: b.updatedAt,
          durationSec: b.durationSec,
          sequence: b.seriesIndex,
          dramatized: b.dramatized,
        }));
    }

    // Only consider audio-playable books for next-in-series continuous playback
    const candidateIds = candidates.map((cand) => cand.id);
    const playableCandidateIds = new Set(
      candidateIds.length > 0
        ? deps.db
            .selectDistinct({ bookId: tracks.bookId })
            .from(tracks)
            .where(and(inArray(tracks.bookId, candidateIds), isNull(tracks.missingAt)))
            .all()
            .map((r) => r.bookId)
        : []
    );
    candidates = candidates.filter(
      (cand) => cand.id === book.id || playableCandidateIds.has(cand.id)
    );

    const nextBook = findNextConsecutiveSeriesBook(book.id, currentSequence, candidates, {
      includeDecimals,
      preferredDramatized: book.dramatized,
    });
    if (!nextBook) {
      return c.json({ book: null }, 200);
    }

    const nextProgress = deps.db
      .select({ isFinished: progress.isFinished })
      .from(progress)
      .where(and(eq(progress.userId, auth.userId), eq(progress.bookId, nextBook.id)))
      .get();

    return c.json(
      {
        book: {
          id: nextBook.id,
          title: nextBook.title,
          author: nextBook.author,
          series: nextBook.series,
          seriesIndex: nextBook.seriesIndex,
          coverUrl: buildBookCoverUrl(
            nextBook.id,
            nextBook.coverPath,
            nextBook.coverHash,
            nextBook.updatedAt
          ),
          durationSec: nextBook.durationSec,
          isFinished: Boolean(nextProgress?.isFinished),
        },
      },
      200
    );
  });

  router.openapi(getBookRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');

    const isAdmin = auth.role === 'admin';
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || !canAccessBook(auth, book) || (book.trashedAt !== null && !isAdmin)) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const allowTrashedTracks = book.trashedAt !== null && book.trashedFilesMoved && isAdmin;
    const userProgress = deps.db
      .select()
      .from(progress)
      .where(and(eq(progress.userId, auth.userId), eq(progress.bookId, book.id)))
      .get();

    const { versionId } = c.req.valid('query');
    const requestedVersionId = versionId ?? null;
    const allVersions = allowTrashedTracks
      ? []
      : listBookVersions(deps.db, book.id, { includeTrashed: isAdmin });
    const activeVersion = allowTrashedTracks
      ? null
      : pickBookVersion(allVersions, {
          requestedVersionId,
          userPreferredVersionId: userProgress?.preferredVersionId ?? null,
        });

    const bookTracks = deps.db
      .select()
      .from(tracks)
      .where(
        allowTrashedTracks
          ? eq(tracks.bookId, book.id)
          : activeVersion
            ? and(
                eq(tracks.bookId, book.id),
                eq(tracks.versionId, activeVersion.id),
                isNull(tracks.missingAt)
              )
            : and(eq(tracks.bookId, book.id), isNull(tracks.missingAt))
      )
      .orderBy(asc(tracks.trackIndex))
      .all();

    const trackOrderById = new Map(bookTracks.map((t) => [t.id, t.trackIndex]));
    const activeTrackIds = bookTracks.map((t) => t.id);
    const bookChapters = (
      activeTrackIds.length > 0
        ? deps.db
            .select()
            .from(chapters)
            .where(inArray(chapters.trackId, activeTrackIds))
            .orderBy(asc(chapters.chapterIndex))
            .all()
        : []
    ).sort((a, b) => {
      const trackDiff =
        (trackOrderById.get(a.trackId) ?? Number.MAX_SAFE_INTEGER) -
        (trackOrderById.get(b.trackId) ?? Number.MAX_SAFE_INTEGER);
      return trackDiff !== 0 ? trackDiff : a.chapterIndex - b.chapterIndex;
    });

    // If userProgress points to a track in a different version, map its overall timestamp into activeVersion
    let effectiveProgress = userProgress;
    if (
      userProgress &&
      activeVersion &&
      userProgress.trackId &&
      !trackOrderById.has(userProgress.trackId)
    ) {
      const overallSec = computeOverallPositionForTrack(
        deps.db,
        userProgress.trackId,
        userProgress.positionSec
      );
      const mapped = mapOverallPositionToVersion(deps.db, activeVersion.id, overallSec);
      effectiveProgress = {
        ...userProgress,
        trackId: mapped.trackId,
        positionSec: mapped.positionSec,
      };
    }

    const userBookmarks = deps.db
      .select()
      .from(bookmarks)
      .where(and(eq(bookmarks.userId, auth.userId), eq(bookmarks.bookId, book.id)))
      .orderBy(asc(bookmarks.timeSec), asc(bookmarks.createdAt))
      .all();

    const relMap = loadBookRelationsMap(deps.db, [book.id]);
    const orgStatusMap = isAdmin ? evaluateBooksOrganizationStatus(deps.db, [book], relMap) : null;
    const bookRootDir = getBookRootDir(deps.db, deps.config, book);
    const baseAudiobooksDir = bookRootDir === '/' ? '/' : bookRootDir.replace(/\/+$/, '');
    const cleanedBookRelPath = book.relativePath.replace(/^\/+/, '');
    const bookFullPath = cleanedBookRelPath
      ? baseAudiobooksDir === '/'
        ? `/${cleanedBookRelPath}`
        : `${baseAudiobooksDir}/${cleanedBookRelPath}`
      : baseAudiobooksDir;
    const pathKind: 'folder' | 'file' = isStandaloneFileBook(book.relativePath, {
      trackRelativePaths: bookTracks.map((t) => t.relativePath),
      ...(bookTracks.length === 0 ? { absBookPath: resolve(bookRootDir, book.relativePath) } : {}),
    })
      ? 'file'
      : 'folder';

    let detailTrackOffsetSec = 0;
    if (effectiveProgress?.trackId) {
      for (const t of bookTracks) {
        if (t.id === effectiveProgress.trackId) break;
        detailTrackOffsetSec += Math.max(0, t.durationSec || 0);
      }
    }

    const hardcoverSettings = deps.hardcoverSync?.getUserSyncConfig(auth.userId);
    const hardcoverEnabled = Boolean(hardcoverSettings?.enabled && hardcoverSettings?.hasToken);
    const hardcoverMinProgressPercent = hardcoverSettings?.minProgressPercent ?? 5;
    const hardcoverMapping = hardcoverEnabled
      ? (deps.hardcoverSync?.getBookMapping(auth.userId, book.id) ?? null)
      : null;

    const userRatingRow = deps.db
      .select()
      .from(userBookRatings)
      .where(and(eq(userBookRatings.userId, auth.userId), eq(userBookRatings.bookId, book.id)))
      .get();

    const bookEbookRow = deps.db
      .select()
      .from(bookEbooks)
      .where(eq(bookEbooks.bookId, book.id))
      .get();

    const bookAlignmentRow = bookEbookRow
      ? ((activeVersion
          ? deps.db
              .select()
              .from(bookEbookAlignments)
              .where(
                and(
                  eq(bookEbookAlignments.bookId, book.id),
                  eq(bookEbookAlignments.versionId, activeVersion.id),
                  eq(bookEbookAlignments.status, 'ready')
                )
              )
              .get()
          : null) ??
        deps.db
          .select()
          .from(bookEbookAlignments)
          .where(
            and(eq(bookEbookAlignments.bookId, book.id), eq(bookEbookAlignments.status, 'ready'))
          )
          .orderBy(desc(bookEbookAlignments.updatedAt))
          .limit(1)
          .get())
      : null;

    const userReadingProgressRow = deps.db
      .select()
      .from(readingProgress)
      .where(and(eq(readingProgress.userId, auth.userId), eq(readingProgress.bookId, book.id)))
      .get();

    return c.json(
      {
        ...serializeBookSummary(
          book,
          effectiveProgress,
          relMap.get(book.id),
          orgStatusMap?.get(book.id) ?? null,
          undefined,
          {
            trackOffsetSec: detailTrackOffsetSec,
            userRating: userRatingRow
              ? {
                  rating: userRatingRow.rating,
                  review: userRatingRow.review,
                  updatedAt: userRatingRow.updatedAt,
                }
              : null,
          }
        ),
        activeVersionId: activeVersion?.id ?? null,
        versions: allVersions,
        folderId: book.folderId,
        folderFullPath: baseAudiobooksDir,
        relativePath: book.relativePath,
        fullPath: bookFullPath,
        pathKind,
        ebook: bookEbookRow ? serializeBookEbook(bookEbookRow, bookAlignmentRow) : null,
        readingProgress: userReadingProgressRow
          ? serializeReadingProgress(userReadingProgressRow)
          : null,
        hardcover: {
          enabled: hardcoverEnabled,
          syncReviews: Boolean(hardcoverSettings?.syncReviews),
          minProgressPercent: hardcoverMinProgressPercent,
          mapping: hardcoverMapping,
        },
        tracks: bookTracks.map((t) => ({
          id: t.id,
          bookId: t.bookId,
          filename: t.filename,
          relativePath: t.relativePath,
          fullPath: `${baseAudiobooksDir}/${t.relativePath.replace(/^\/+/, '')}`,
          title: t.title,
          trackIndex: t.trackIndex,
          discNumber: t.discNumber,
          trackNumber: t.trackNumber,
          durationSec: t.durationSec,
          sizeBytes: t.sizeBytes,
          mimeType: t.mimeType,
          codec: t.codec,
          bitrate: t.bitrate,
          sampleRate: t.sampleRate,
          channels: t.channels,
          fingerprint: t.fingerprint,
          streamUrl: `/api/tracks/${t.id}/stream`,
          downloadUrl: `/api/tracks/${t.id}/download`,
        })),
        chapters: bookChapters.map((ch) => ({
          id: ch.id,
          bookId: ch.bookId,
          trackId: ch.trackId,
          chapterIndex: ch.chapterIndex,
          title: ch.title,
          startSec: ch.startSec,
          endSec: ch.endSec,
        })),
        bookmarks: userBookmarks.map((bm) => ({
          id: bm.id,
          bookId: bm.bookId,
          trackId: bm.trackId,
          positionSec: bm.positionSec,
          timeSec: bm.timeSec,
          title: bm.title,
          createdAt: bm.createdAt,
          updatedAt: bm.updatedAt,
        })),
      },
      200
    );
  });

  router.use('/:id', async (c, next) => {
    if (c.req.method === 'PATCH') {
      return requireAdmin(c, next);
    }
    return next();
  });

  router.openapi(updateBookRoute, async (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');

    const existing = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!existing) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const existingRel = loadBookRelationsMap(deps.db, [id]).get(id);
    const nowIso = new Date().toISOString();

    const nextAuthors =
      body.authors !== undefined
        ? body.authors
        : body.author !== undefined
          ? splitNames(body.author)
          : existingRel && existingRel.authors.length > 0
            ? existingRel.authors.map((a) => a.name)
            : splitNames(existing.author);

    const nextNarrators =
      body.narrators !== undefined
        ? body.narrators
        : body.narrator !== undefined
          ? splitNames(body.narrator)
          : existingRel && existingRel.narrators.length > 0
            ? existingRel.narrators.map((n) => n.name)
            : splitNames(existing.narrator);

    let nextSeries: SeriesEntryInput[];
    if (body.seriesList !== undefined) {
      nextSeries = body.seriesList.map((s) => ({
        name: s.name,
        sequence: s.sequence ?? null,
      }));
    } else if (body.series !== undefined || body.seriesIndex !== undefined) {
      const seriesName = body.series !== undefined ? body.series : existing.series;
      const seriesIdx = body.seriesIndex !== undefined ? body.seriesIndex : existing.seriesIndex;
      nextSeries = seriesName ? [{ name: seriesName, sequence: seriesIdx }] : [];
    } else if (existingRel && existingRel.seriesList.length > 0) {
      nextSeries = existingRel.seriesList.map((s) => ({
        name: s.name,
        sequence: s.sequence,
      }));
    } else {
      nextSeries = existing.series
        ? [{ name: existing.series, sequence: existing.seriesIndex }]
        : [];
    }

    let summaries = {
      authorSummary: existing.author,
      narratorSummary: existing.narrator,
      seriesSummary: existing.series,
      seriesIndexSummary: existing.seriesIndex,
    };

    // Normalize publishedDate / publishedYear together
    let nextPublishedDate = existing.publishedDate;
    let nextPublishedYear = existing.publishedYear;
    if (body.publishedDate !== undefined) {
      const parsed = parsePublishedDateString(body.publishedDate);
      nextPublishedDate = parsed.publishedDate;
      if (body.publishedYear === undefined && parsed.publishedYear !== null) {
        nextPublishedYear = parsed.publishedYear;
      }
    }
    if (body.publishedYear !== undefined) {
      nextPublishedYear = body.publishedYear;
    }

    const nextGenres =
      body.genres !== undefined
        ? normalizeStringList(body.genres)
        : parseStringListJson(existing.genresJson);
    const nextTags =
      body.tags !== undefined
        ? normalizeStringList(body.tags)
        : parseStringListJson(existing.tagsJson);

    let siblingBookIds: string[] = [];
    const tx = deps.sqlite.transaction(() => {
      const synced = syncBookRelations(
        deps.db,
        id,
        {
          authors: nextAuthors,
          narrators: nextNarrators,
          series: nextSeries,
        },
        nowIso,
        { updateEntityCasing: true }
      );
      summaries = synced;
      siblingBookIds = synced.siblingBookIds;

      deps.db
        .update(books)
        .set({
          title: body.title ?? existing.title,
          subtitle: body.subtitle !== undefined ? body.subtitle : existing.subtitle,
          author: summaries.authorSummary,
          narrator: summaries.narratorSummary,
          series: summaries.seriesSummary,
          seriesIndex: summaries.seriesIndexSummary,
          publisher: body.publisher !== undefined ? body.publisher : existing.publisher,
          description: body.description !== undefined ? body.description : existing.description,
          publishedYear: nextPublishedYear,
          publishedDate: nextPublishedDate,
          genresJson: serializeStringListJson(nextGenres),
          tagsJson: serializeStringListJson(nextTags),
          language: body.language !== undefined ? body.language : existing.language,
          asin: body.asin !== undefined ? body.asin : existing.asin,
          isbn: body.isbn !== undefined ? body.isbn : existing.isbn,
          explicit: body.explicit !== undefined ? body.explicit : existing.explicit,
          abridged: body.abridged !== undefined ? body.abridged : existing.abridged,
          dramatized: body.dramatized !== undefined ? body.dramatized : existing.dramatized,
          metadataUpdatedAt: nowIso,
          updatedAt: nowIso,
        })
        .where(eq(books.id, id))
        .run();

      if (
        body.title !== undefined ||
        body.asin !== undefined ||
        body.isbn !== undefined ||
        body.author !== undefined ||
        body.authors !== undefined ||
        body.series !== undefined ||
        body.seriesIndex !== undefined ||
        body.seriesList !== undefined
      ) {
        reconcileBookSeriesAudibleMissing(deps.db, id);
      }

      cleanupOrphanedEntities(deps.db);
    });
    tx();

    if (siblingBookIds.length > 0) {
      await syncBookSidecars(deps, siblingBookIds);
    }

    const updatedBook = deps.db.select().from(books).where(eq(books.id, id)).get()!;
    recordBookDiff(deps.db, {
      before: existing,
      after: updatedBook,
      action: 'edit',
      source: 'manual',
      actor: { userId: auth.userId, username: auth.username },
    });
    const updatedRel = loadBookRelationsMap(deps.db, [id]).get(id);

    let sidecarWritten = false;
    if (body.writeSidecar) {
      sidecarWritten = (await syncBookSidecars(deps, [id])) > 0;
    }

    const userProgress = deps.db
      .select()
      .from(progress)
      .where(and(eq(progress.userId, auth.userId), eq(progress.bookId, id)))
      .get();

    deps.events.emitLibraryUpdated('book_updated', id);

    const orgStatusMap = evaluateBooksOrganizationStatus(
      deps.db,
      [updatedBook],
      updatedRel ? new Map([[updatedBook.id, updatedRel]]) : undefined
    );

    return c.json(
      {
        book: serializeBookSummary(
          updatedBook,
          userProgress,
          updatedRel,
          orgStatusMap.get(updatedBook.id) ?? null
        ),
        sidecarWritten,
      },
      200
    );
  });

  const getConvertInfoRoute = createRoute({
    method: 'get',
    path: '/{id}/convert-info',
    tags: ['Books'],
    summary: 'Inspect audio conversion source info for a book (admin only)',
    security: [{ BearerAuth: [] }],
    middleware: [requireAdmin] as const,
    request: {
      params: z.object({ id: z.string().uuid() }),
      query: z.object({ versionId: BookVersionIdSchema.optional() }),
    },
    responses: {
      200: {
        description: 'Conversion source info',
        content: { 'application/json': { schema: ConvertSourceInfoSchema } },
      },
      400: {
        description: 'Book has no audio tracks to convert',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      404: {
        description: 'Book not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      500: {
        description: 'Failed to inspect conversion source',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(getConvertInfoRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { versionId } = c.req.valid('query');
    try {
      const info = await getConvertSourceInfo(deps.db, id, c.req.raw.signal, versionId);
      return c.json(info, 200);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('Book not found')) {
        return c.json({ error: 'Book not found' }, 404);
      }
      if (msg.includes('no audio versions') || msg.includes('no audio tracks')) {
        return c.json({ error: 'Book has no audio tracks to convert' }, 400);
      }
      return c.json(
        {
          error: safeClientError(err, 'Failed to inspect conversion source info', {
            logContext: 'book-convert-info',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        500
      );
    }
  });

  const ConvertPreviewBodySchema = z.object({
    format: z.enum(['m4b', 'opus']),
    bitrate: z.enum(['auto', '32k', '48k', '64k', '96k', '128k']).optional(),
    mono: z.boolean().optional(),
    sourceVersionId: BookVersionIdSchema.optional(),
  });

  const convertPreviewRoute = createRoute({
    method: 'post',
    path: '/{id}/convert-preview',
    tags: ['Books'],
    summary: 'Generate a short converted audio preview clip (admin only)',
    security: [{ BearerAuth: [] }],
    middleware: [requireAdmin] as const,
    request: {
      params: z.object({ id: z.string().uuid() }),
      body: {
        required: true,
        content: { 'application/json': { schema: ConvertPreviewBodySchema } },
      },
    },
    responses: {
      200: { description: 'Preview audio stream' },
      400: {
        description: 'Invalid request',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      404: {
        description: 'Book not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      500: {
        description: 'Preview generation failed',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(convertPreviewRoute, async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');

    const validBitrates =
      body.format === 'm4b' ? ['auto', '64k', '96k', '128k'] : ['auto', '32k', '48k', '64k'];
    const bitrate =
      body.bitrate && validBitrates.includes(body.bitrate)
        ? body.bitrate
        : body.format === 'm4b'
          ? 'auto'
          : '48k';

    const previewSignal = AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(45_000)]);
    try {
      const preview = await generateConvertPreview(deps.db, id, {
        format: body.format,
        bitrate,
        mono: Boolean(body.mono && body.format === 'opus'),
        sourceVersionId: body.sourceVersionId,
        signal: previewSignal,
      });
      return new Response(new Uint8Array(preview.audioBuffer), {
        status: 200,
        headers: {
          'Content-Type': preview.mimeType,
          'Content-Length': String(preview.previewBytes),
          'Cache-Control': 'no-store',
          'X-Preview-Start-Sec': String(preview.startOffsetSec),
          'X-Preview-Track-Id': preview.trackId,
          'X-Preview-Track-Offset-Sec': String(preview.trackOffsetSec),
          'X-Preview-Duration-Sec': String(preview.previewDurationSec),
          'X-Original-Total-Bytes': String(preview.originalTotalBytes),
          'X-Estimated-Total-Bytes': String(preview.estimatedTotalBytes),
          'X-Estimated-Savings-Bytes': String(preview.estimatedSavingsBytes),
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('Book not found')) {
        return c.json({ error: 'Book not found' }, 404);
      }
      if (msg.includes('no audio versions') || msg.includes('no audio tracks')) {
        return c.json({ error: 'Book has no audio tracks to convert' }, 400);
      }
      return c.json(
        {
          error: safeClientError(err, 'Failed to generate conversion preview', {
            logContext: 'book-convert-preview',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        500
      );
    }
  });

  const listBookVersionsRoute = createRoute({
    method: 'get',
    path: '/{id}/versions',
    tags: ['Books'],
    summary: 'List audio versions for a book',
    security: [{ BearerAuth: [] }],
    request: { params: z.object({ id: z.string().uuid() }) },
    responses: {
      200: {
        description: 'Book versions',
        content: {
          'application/json': { schema: z.object({ versions: z.array(BookVersionSchema) }) },
        },
      },
      404: {
        description: 'Book not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(listBookVersionsRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const isAdmin = auth.role === 'admin';
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || !canAccessBook(auth, book)) {
      return c.json({ error: 'Book not found' }, 404);
    }
    const versions = listBookVersions(deps.db, id, { includeTrashed: isAdmin });
    return c.json({ versions }, 200);
  });

  const versionParamsSchema = z.object({
    id: z.string().uuid(),
    versionId: BookVersionIdSchema,
  });

  const acquireVersionMutationLock = (bookId: string, kind: string) => {
    const bookRow = deps.db
      .select({ libraryId: books.libraryId })
      .from(books)
      .where(eq(books.id, bookId))
      .get();
    return deps.batchJobs.tryAcquireSyncMutation({
      kind,
      bookId,
      libraryId: bookRow?.libraryId ?? null,
    });
  };

  const promoteVersionRoute = createRoute({
    method: 'post',
    path: '/{id}/versions/{versionId}/promote',
    tags: ['Books'],
    summary: 'Promote an audio version to primary (admin only)',
    security: [{ BearerAuth: [] }],
    middleware: [requireAdmin] as const,
    request: { params: versionParamsSchema },
    responses: {
      200: {
        description: 'Version promoted',
        content: { 'application/json': { schema: z.object({ version: BookVersionSchema }) } },
      },
      400: {
        description: 'Promote failed',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      409: {
        description: 'Conflicting operation in progress',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(promoteVersionRoute, async (c) => {
    const auth = c.get('auth');
    const { id, versionId } = c.req.valid('param');
    const lock = acquireVersionMutationLock(id, 'version_promote');
    if (!lock.ok) return c.json({ error: lock.reason }, 409);
    try {
      const version = await promoteVersionToPrimary(deps.db, id, versionId, {
        userId: auth.userId,
        username: auth.username,
      });
      deps.events.emitLibraryUpdated('book_updated', id);
      return c.json({ version }, 200);
    } catch (err) {
      return c.json(
        {
          error: safeClientError(err, 'Promote failed', {
            logContext: 'book-version-promote',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        400
      );
    } finally {
      lock.release();
    }
  });

  const deleteVersionRoute = createRoute({
    method: 'delete',
    path: '/{id}/versions/{versionId}',
    tags: ['Books'],
    summary: 'Move a book audio version to the recycle bin (admin only)',
    security: [{ BearerAuth: [] }],
    middleware: [requireAdmin] as const,
    request: { params: versionParamsSchema },
    responses: {
      200: {
        description: 'Version moved to recycle bin',
        content: { 'application/json': { schema: z.object({ version: BookVersionSchema }) } },
      },
      400: {
        description: 'Delete failed',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      409: {
        description: 'Conflicting operation in progress',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(deleteVersionRoute, async (c) => {
    const auth = c.get('auth');
    const { id, versionId } = c.req.valid('param');
    const lock = acquireVersionMutationLock(id, 'version_delete');
    if (!lock.ok) return c.json({ error: lock.reason }, 409);
    try {
      const version = await trashBookVersion(deps.db, id, versionId, {
        userId: auth.userId,
        username: auth.username,
      });
      deps.events.emitLibraryUpdated('book_updated', id);
      return c.json({ version }, 200);
    } catch (err) {
      return c.json(
        {
          error: safeClientError(err, 'Delete failed', {
            logContext: 'book-version-delete',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        400
      );
    } finally {
      lock.release();
    }
  });

  const restoreVersionRoute = createRoute({
    method: 'post',
    path: '/{id}/versions/{versionId}/restore',
    tags: ['Books'],
    summary: 'Restore a recycled book audio version (admin only)',
    security: [{ BearerAuth: [] }],
    middleware: [requireAdmin] as const,
    request: { params: versionParamsSchema },
    responses: {
      200: {
        description: 'Version restored',
        content: { 'application/json': { schema: z.object({ version: BookVersionSchema }) } },
      },
      400: {
        description: 'Restore failed',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      409: {
        description: 'Conflicting operation in progress',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(restoreVersionRoute, async (c) => {
    const auth = c.get('auth');
    const { id, versionId } = c.req.valid('param');
    const lock = acquireVersionMutationLock(id, 'version_restore');
    if (!lock.ok) return c.json({ error: lock.reason }, 409);
    try {
      const version = await restoreBookVersion(deps.db, id, versionId, {
        userId: auth.userId,
        username: auth.username,
      });
      deps.events.emitLibraryUpdated('book_updated', id);
      return c.json({ version }, 200);
    } catch (err) {
      return c.json(
        {
          error: safeClientError(err, 'Restore failed', {
            logContext: 'book-version-restore',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        400
      );
    } finally {
      lock.release();
    }
  });

  const purgeVersionRoute = createRoute({
    method: 'delete',
    path: '/{id}/versions/{versionId}/purge',
    tags: ['Books'],
    summary: 'Permanently purge a recycled book audio version (admin only)',
    security: [{ BearerAuth: [] }],
    middleware: [requireAdmin] as const,
    request: { params: versionParamsSchema },
    responses: {
      200: {
        description: 'Version purged',
        content: {
          'application/json': {
            schema: z.object({
              deletedFiles: z.boolean(),
              sizeBytes: z.number().int().nonnegative(),
            }),
          },
        },
      },
      400: {
        description: 'Purge failed',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      404: {
        description: 'Recycled version not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      409: {
        description: 'Conflicting operation in progress',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(purgeVersionRoute, (c) => {
    const auth = c.get('auth');
    const { id, versionId } = c.req.valid('param');
    const lock = acquireVersionMutationLock(id, 'version_purge');
    if (!lock.ok) return c.json({ error: lock.reason }, 409);
    try {
      const result = purgeBookVersion(
        deps.db,
        versionId,
        {
          userId: auth.userId,
          username: auth.username,
        },
        id
      );
      deps.events.emitLibraryUpdated('book_updated', id);
      return c.json(result, 200);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'Recycled version not found') {
        return c.json({ error: 'Recycled version not found' }, 404);
      }
      return c.json(
        {
          error: safeClientError(err, 'Purge failed', {
            logContext: 'book-version-purge',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        400
      );
    } finally {
      lock.release();
    }
  });

  registerBookEmbedRoutes(router, deps);
  registerBookChapterRoutes(router, deps);
  registerBookFileRoutes(router, deps);
  registerBookMetadataSourceRoutes(router, deps);
  registerBookHistoryRoutes(router, deps);

  return router;
}

import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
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
  notInArray,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { searchBookIdsFts } from '../../db/fts';
import {
  bookAuthors,
  bookEbooks,
  bookNarrators,
  bookSeries,
  books,
  bookVersions,
  libraries,
  type Progress,
  progress,
  readingProgress,
  userBookRatings,
  userHardcoverBooks,
} from '../../db/schema';
import { getDefaultOrganizationConfig } from '../../lib/app-settings';
import { compareSemver, extractAndroidAppVersion } from '../../lib/android-client-version';
import { computeWeakEtag, isNotModified } from '../../lib/etag';
import { evaluateBookFileMetadataStatus } from '../../lib/file-metadata-sync';
import { escapeLikePattern, isJsonSyntaxOnlyQuery } from '../../lib/text-search';
import { parseStringListJson } from '../../lib/metadata-utils';
import { naturalCompare } from '../../lib/natural-sort';
import { buildAccessibleBooksConditions, getAccessScopeEtagKey } from '../../lib/permissions';
import { computeProgressTrackOffsets } from '../../lib/progress-offset';
import { serializeBookSummary } from '../../lib/serializers';
import { queryInChunks } from '../../lib/sql-chunks';
import { evaluateBooksOrganizationStatus } from '../../services/organizer';
import { compareSeriesSequence, loadBookRelationsMap } from '../../services/relations';
import type { AppDependencies, HonoEnv } from '../../types';
import { BookSummarySchema, ErrorSchema } from '../schemas';

const listBooksRoute = createRoute({
  method: 'get',
  path: '/',
  tags: ['Books'],
  summary: 'List audiobooks in the library',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      libraryId: z.string().uuid().optional(),
      search: z.string().trim().max(300).optional(),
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

function buildFormatSqlCondition(
  format: 'audio' | 'ebook' | 'audio_only' | 'ebook_only' | 'hybrid'
): SQL<unknown> {
  const hasAudioSql = sql`EXISTS (
    SELECT 1 FROM tracks t
    LEFT JOIN book_versions bv ON bv.id = t.version_id
    WHERE t.book_id = ${books.id}
      AND t.missing_at IS NULL
      AND (t.version_id IS NULL OR (bv.is_primary = 1 AND bv.trashed_at IS NULL))
  )`;
  const hasEbookSql = sql`EXISTS (
    SELECT 1 FROM book_ebooks eb
    WHERE eb.book_id = ${books.id}
  )`;
  switch (format) {
    case 'audio':
      return hasAudioSql;
    case 'ebook':
      return hasEbookSql;
    case 'audio_only':
      return sql`(${hasAudioSql} AND NOT ${hasEbookSql})`;
    case 'ebook_only':
      return sql`(NOT ${hasAudioSql} AND ${hasEbookSql})`;
    case 'hybrid':
      return sql`(${hasAudioSql} AND ${hasEbookSql})`;
  }
}

export function registerBookListRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies): void {
  router.openapi(listBooksRoute, (c) => {
    const auth = c.get('auth');
    const query = c.req.valid('query');
    const includeMissing = query.includeMissing === 'true' && auth.role === 'admin';
    const omitDescription = query.compact === 'true';
    const scope = buildAccessibleBooksConditions(auth, query.libraryId);

    const bookStampBase = scope.impossible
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

    const fileMetaCheckedCount = scope.impossible
      ? 0
      : (deps.db
          .select({ count: sql<number>`count(*)` })
          .from(books)
          .where(and(isNotNull(books.fileMetadataJson), ...scope.conditions))
          .get()?.count ?? 0);

    const bookStamp = {
      count: bookStampBase?.count ?? 0,
      maxUpdatedAt: bookStampBase?.maxUpdatedAt ?? '',
      maxCreatedAt: bookStampBase?.maxCreatedAt ?? '',
      fileMetaCheckedCount,
    };

    const progressStamp = deps.db
      .select({
        count: sql<number>`count(*)`,
        maxUpdatedAt: sql<string>`coalesce(max(${progress.serverUpdatedAt}), '')`,
      })
      .from(progress)
      .where(eq(progress.userId, auth.userId))
      .get();

    const effectiveOrganized = auth.role === 'admin' ? query.organized : undefined;
    const effectiveFileMetadataSync = auth.role === 'admin' ? query.fileMetadataSync : undefined;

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
    const defaultOrgConfigStamp =
      auth.role === 'admin' ? JSON.stringify(getDefaultOrganizationConfig(deps.db)) : '';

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
      effectiveOrganized,
      query.inProgress,
      effectiveFormat,
      effectiveFileMetadataSync,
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
      defaultOrgConfigStamp,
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
    let requestedSeriesSequenceByBookId: Map<string, string | null> | null = null;
    if (query.seriesId) {
      const rows = deps.db
        .select({ bookId: bookSeries.bookId, sequence: bookSeries.sequence })
        .from(bookSeries)
        .where(eq(bookSeries.seriesId, query.seriesId))
        .all();
      requestedSeriesSequenceByBookId = new Map(rows.map((r) => [r.bookId, r.sequence]));
      intersectIds(rows.map((r) => r.bookId));
    }
    const effectiveSort = query.sort ?? (query.search ? 'relevance' : 'title');
    const activeFormatFilter =
      effectiveFormat && effectiveFormat !== 'all' ? effectiveFormat : null;
    const inProgressCondition = and(
      eq(progress.userId, auth.userId),
      eq(progress.isFinished, false),
      or(gt(progress.positionSec, 0), isNotNull(progress.trackId))
    );

    const computeActiveInProgressSortedIds = (): string[] => {
      const audioRows = deps.db
        .select({
          bookId: progress.bookId,
          trackId: progress.trackId,
          positionSec: progress.positionSec,
          updatedAt: progress.serverUpdatedAt,
        })
        .from(progress)
        .where(inProgressCondition)
        .all();
      const audioOffsets = computeProgressTrackOffsets(deps.db, audioRows);
      const startedAudioRows = audioRows.filter(
        (r) => (audioOffsets.get(r.bookId) ?? 0) + Math.max(0, r.positionSec ?? 0) > 0
      );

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
      for (const r of [...startedAudioRows, ...readingRows]) {
        const prev = mergedByBook.get(r.bookId);
        if (!prev || r.updatedAt > prev) {
          mergedByBook.set(r.bookId, r.updatedAt);
        }
      }
      return Array.from(mergedByBook.entries())
        .sort((a, b) => b[1].localeCompare(a[1]))
        .map(([bookId]) => bookId);
    };

    let inProgressRankMap: Map<string, number> | null = null;
    let excludedInProgressIdSet: Set<string> | null = null;
    if (query.inProgress === 'true') {
      const sortedIds = computeActiveInProgressSortedIds();
      inProgressRankMap = new Map(sortedIds.map((bookId, idx) => [bookId, idx]));
      intersectIds(sortedIds);
    } else if (query.inProgress === 'false') {
      const activeIds = computeActiveInProgressSortedIds();
      if (activeIds.length > 0) {
        excludedInProgressIdSet = new Set(activeIds);
      }
    }

    if (allowedBookIds !== null && (allowedBookIds as Set<string>).size === 0) {
      return c.json({ total: 0, limit: query.limit, offset: query.offset, items: [] }, 200);
    }

    const conditions: Array<SQL<unknown> | undefined> = [...scope.conditions];
    if (!includeMissing) {
      conditions.push(isNull(books.missingAt));
    }
    if (activeFormatFilter) {
      conditions.push(buildFormatSqlCondition(activeFormatFilter));
    }
    let largeExcludedIdSet: Set<string> | null = null;
    if (excludedInProgressIdSet !== null) {
      const excludedArr = Array.from(excludedInProgressIdSet);
      if (excludedArr.length <= 400) {
        conditions.push(notInArray(books.id, excludedArr));
      } else {
        largeExcludedIdSet = excludedInProgressIdSet;
      }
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
        const pattern = `%${escapeLikePattern(query.search)}%`;
        const likeConditions: Array<SQL<unknown>> = [
          sql`${books.title} LIKE ${pattern} ESCAPE '\\'`,
          sql`${books.subtitle} LIKE ${pattern} ESCAPE '\\'`,
          sql`${books.author} LIKE ${pattern} ESCAPE '\\'`,
          sql`${books.narrator} LIKE ${pattern} ESCAPE '\\'`,
          sql`${books.series} LIKE ${pattern} ESCAPE '\\'`,
          sql`${books.publisher} LIKE ${pattern} ESCAPE '\\'`,
          sql`${books.description} LIKE ${pattern} ESCAPE '\\'`,
          sql`${books.asin} LIKE ${pattern} ESCAPE '\\'`,
          sql`${books.isbn} LIKE ${pattern} ESCAPE '\\'`,
        ];
        if (!isJsonSyntaxOnlyQuery(query.search)) {
          likeConditions.push(
            sql`${books.genresJson} LIKE ${pattern} ESCAPE '\\'`,
            sql`${books.tagsJson} LIKE ${pattern} ESCAPE '\\'`
          );
        }
        conditions.push(or(...likeConditions));
      }
    }
    if (query.author) {
      const authorPattern = `%${escapeLikePattern(query.author)}%`;
      conditions.push(sql`${books.author} LIKE ${authorPattern} ESCAPE '\\'`);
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

    const hasPostSqlFilters =
      Boolean(query.tag) ||
      Boolean(query.genre) ||
      effectiveOrganized !== undefined ||
      effectiveFileMetadataSync !== undefined;

    const canPaginateInSql =
      effectiveSort !== 'relevance' &&
      effectiveSort !== 'series' &&
      !hasPostSqlFilters &&
      query.inProgress !== 'true';

    let total: number;
    let paged: Array<typeof books.$inferSelect>;
    let orgStatusMap: Map<string, boolean> | null = null;
    let preloadedRelMap: ReturnType<typeof loadBookRelationsMap> | null = null;

    const effectiveCanPaginateInSql =
      canPaginateInSql &&
      largeFtsIdSet === null &&
      largeAllowedIdSet === null &&
      largeExcludedIdSet === null;

    const canSliceFtsIdsBeforeHydration =
      effectiveSort === 'relevance' &&
      ftsRankMap !== null &&
      !hasPostSqlFilters &&
      query.inProgress !== 'true';

    if (effectiveCanPaginateInSql) {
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
    } else if (canSliceFtsIdsBeforeHydration && ftsRankMap !== null) {
      let matchingIds: string[];
      if (largeFtsIdSet !== null) {
        const allowedFilter = largeAllowedIdSet;
        const excludedFilter = largeExcludedIdSet;
        const candidateIds = Array.from(largeFtsIdSet).filter(
          (id) =>
            (!allowedFilter || allowedFilter.has(id)) &&
            (!excludedFilter || !excludedFilter.has(id))
        );
        matchingIds = queryInChunks(candidateIds, (chunk) =>
          deps.db
            .select({ id: books.id })
            .from(books)
            .where(
              whereClause ? and(whereClause, inArray(books.id, chunk)) : inArray(books.id, chunk)
            )
            .all()
            .map((r) => r.id)
        );
      } else {
        matchingIds = deps.db
          .select({ id: books.id })
          .from(books)
          .where(whereClause)
          .all()
          .map((r) => r.id);
        if (largeAllowedIdSet !== null) {
          matchingIds = matchingIds.filter((id) => largeAllowedIdSet!.has(id));
        }
        if (largeExcludedIdSet !== null) {
          matchingIds = matchingIds.filter((id) => !largeExcludedIdSet!.has(id));
        }
      }
      matchingIds.sort(
        (a, b) =>
          (ftsRankMap!.get(a) ?? Number.MAX_SAFE_INTEGER) -
          (ftsRankMap!.get(b) ?? Number.MAX_SAFE_INTEGER)
      );
      total = matchingIds.length;
      const slicedIds = matchingIds.slice(query.offset, query.offset + query.limit);
      if (slicedIds.length === 0) {
        return c.json({ total, limit: query.limit, offset: query.offset, items: [] }, 200);
      }
      const hydrated = queryInChunks(slicedIds, (chunk) =>
        deps.db.select(listBookColumns).from(books).where(inArray(books.id, chunk)).all()
      );
      const hydratedById = new Map(hydrated.map((b) => [b.id, b]));
      paged = slicedIds
        .map((id) => hydratedById.get(id))
        .filter((b): b is typeof books.$inferSelect => b !== undefined);
    } else {
      let allMatched: Array<typeof books.$inferSelect>;
      if (largeFtsIdSet !== null) {
        const allowedFilter = largeAllowedIdSet;
        const excludedFilter = largeExcludedIdSet;
        const idsToFetch = Array.from(largeFtsIdSet).filter(
          (id) =>
            (!allowedFilter || allowedFilter.has(id)) &&
            (!excludedFilter || !excludedFilter.has(id))
        );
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
        const excludedFilter = largeExcludedIdSet;
        const idsToFetch = excludedFilter
          ? Array.from(largeAllowedIdSet).filter((id) => !excludedFilter.has(id))
          : Array.from(largeAllowedIdSet);
        allMatched = queryInChunks(idsToFetch, (chunk) =>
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
        if (largeExcludedIdSet !== null) {
          allMatched = allMatched.filter((b) => !largeExcludedIdSet!.has(b.id));
        }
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
        if (requestedSeriesSequenceByBookId) {
          allMatched.sort((a, b) =>
            compareSeriesSequence(
              requestedSeriesSequenceByBookId!.get(a.id) ?? a.seriesIndex,
              requestedSeriesSequenceByBookId!.get(b.id) ?? b.seriesIndex,
              a.title,
              b.title
            )
          );
        } else {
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
      } else if (largeFtsIdSet !== null || largeAllowedIdSet !== null) {
        // Chunked fetches bypass SQL ORDER BY; apply deterministic JS ordering for all other sorts
        const cmpStr = (a: string | null | undefined, b: string | null | undefined) => {
          const sa = a ?? '';
          const sb = b ?? '';
          if (sa === sb) return 0;
          return sa < sb ? -1 : 1;
        };
        allMatched.sort((a, b) => {
          let primary = 0;
          if (effectiveSort === 'recent') {
            primary = cmpStr(b.createdAt, a.createdAt);
          } else if (effectiveSort === 'duration') {
            primary = (b.durationSec ?? 0) - (a.durationSec ?? 0);
          } else if (effectiveSort === 'duration_asc') {
            primary = (a.durationSec ?? 0) - (b.durationSec ?? 0);
          } else if (effectiveSort === 'author') {
            primary = cmpStr(a.author, b.author);
          } else {
            primary = cmpStr(a.title, b.title);
          }
          if (primary !== 0) return primary;
          return cmpStr(a.title, b.title);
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

      if (effectiveOrganized !== undefined) {
        const wantOrganized = effectiveOrganized === 'true';
        if (effectiveFileMetadataSync !== undefined) {
          preloadedRelMap = loadBookRelationsMap(
            deps.db,
            allMatched.map((b) => b.id)
          );
        }
        orgStatusMap = evaluateBooksOrganizationStatus(
          deps.db,
          allMatched,
          preloadedRelMap ?? undefined
        );
        allMatched = allMatched.filter((b) => (orgStatusMap!.get(b.id) ?? false) === wantOrganized);
      }

      if (effectiveFileMetadataSync !== undefined) {
        preloadedRelMap =
          preloadedRelMap ??
          loadBookRelationsMap(
            deps.db,
            allMatched.map((b) => b.id)
          );
        allMatched = allMatched.filter((b) => {
          const status = evaluateBookFileMetadataStatus(b, preloadedRelMap!.get(b.id));
          if (effectiveFileMetadataSync === 'synced') return status.synced === true;
          if (effectiveFileMetadataSync === 'out_of_sync') return status.synced === false;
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
    const userProgressRows = queryInChunks(pagedIds, (chunk) =>
      deps.db
        .select()
        .from(progress)
        .where(and(eq(progress.userId, auth.userId), inArray(progress.bookId, chunk)))
        .all()
    );
    const progressByBook = new Map<string, Progress>();
    for (const p of userProgressRows) {
      progressByBook.set(p.bookId, p);
    }
    const userReadingRows = queryInChunks(pagedIds, (chunk) =>
      deps.db
        .select({
          bookId: readingProgress.bookId,
          ebookId: readingProgress.ebookId,
          fraction: readingProgress.fraction,
          chapterIndex: readingProgress.chapterIndex,
          chapterTitle: readingProgress.chapterTitle,
          serverUpdatedAt: readingProgress.serverUpdatedAt,
        })
        .from(readingProgress)
        .where(and(eq(readingProgress.userId, auth.userId), inArray(readingProgress.bookId, chunk)))
        .all()
    );
    const readingProgressByBook = new Map<
      string,
      {
        ebookId: string;
        fraction: number;
        chapterIndex: number | null;
        chapterTitle: string | null;
        serverUpdatedAt: string;
      }
    >();
    for (const r of userReadingRows) {
      const prev = readingProgressByBook.get(r.bookId);
      const frac = Math.max(0, Math.min(1, Number.isFinite(r.fraction) ? r.fraction : 0));
      if (
        !prev ||
        r.serverUpdatedAt > prev.serverUpdatedAt ||
        (r.serverUpdatedAt === prev.serverUpdatedAt && frac > prev.fraction)
      ) {
        readingProgressByBook.set(r.bookId, {
          ebookId: r.ebookId,
          fraction: frac,
          chapterIndex: r.chapterIndex ?? null,
          chapterTitle: r.chapterTitle ?? null,
          serverUpdatedAt: r.serverUpdatedAt,
        });
      }
    }
    const userRatingRows = queryInChunks(pagedIds, (chunk) =>
      deps.db
        .select()
        .from(userBookRatings)
        .where(and(eq(userBookRatings.userId, auth.userId), inArray(userBookRatings.bookId, chunk)))
        .all()
    );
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
}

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
  like,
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
import { compareSemver, extractAndroidAppVersion } from '../../lib/android-client-version';
import { computeWeakEtag, isNotModified } from '../../lib/etag';
import { evaluateBookFileMetadataStatus } from '../../lib/file-metadata-sync';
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

export function registerBookListRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies): void {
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
}

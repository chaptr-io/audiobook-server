import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, eq, getTableColumns, inArray, isNull, or, type SQL, sql } from 'drizzle-orm';
import { searchBookIdsFts } from '../db/fts';
import {
  authors,
  bookAuthors,
  bookNarrators,
  bookSeries,
  books,
  narrators,
  progress,
  series,
  trackedBooks,
  unmonitoredMissingBooks,
} from '../db/schema';
import { computeWeakEtag, isNotModified } from '../lib/etag';
import { naturalCompare } from '../lib/natural-sort';
import {
  buildAccessibleBooksConditions,
  canAccessTrackedSeries,
  getAccessScopeEtagKey,
} from '../lib/permissions';
import { computeProgressTrackOffsets } from '../lib/progress-offset';
import {
  escapeLikePattern,
  isJsonSyntaxOnlyQuery,
  matchesAllSearchTokens,
  normalizeSearchText,
  normalizeUnicodeWordKey,
  tokenizeSearchQuery,
} from '../lib/text-search';
import { loadUnmonitoredMissingKeySet, parseCachedAudibleMissingBooks } from './browse/shared';
import { buildBookCoverUrl, serializeBookSummary } from '../lib/serializers';
import { queryInChunks } from '../lib/sql-chunks';
import { createAuthMiddleware } from '../middleware/auth';
import { compareSeriesSequence, loadBookRelationsMap } from '../services/relations';
import type { AppDependencies, HonoEnv } from '../types';
import { getUserProgressMap } from './browse/shared';
import {
  AudibleAuthorMissingBookSchema,
  AudibleRegionSchema,
  AuthorSummarySchema,
  BookSummarySchema,
  ErrorSchema,
  NarratorSummarySchema,
  SeriesSummarySchema,
} from './schemas';

interface RawAudibleMissingBook {
  asin?: string | null;
  title?: string | null;
  subtitle?: string | null;
  authors?: string[];
  narrators?: string[];
  sequence?: string | null;
  seriesName?: string | null;
  coverUrl?: string | null;
  publishedDate?: string | null;
  durationSec?: number | null;
  audibleUrl?: string | null;
  region?: string | null;
}

const SearchSeriesItemSchema = SeriesSummarySchema.extend({
  libraryId: z.string().uuid().nullable(),
});

const SearchAuthorItemSchema = AuthorSummarySchema.extend({
  libraryId: z.string().uuid().nullable(),
});

const SearchNarratorItemSchema = NarratorSummarySchema.extend({
  libraryId: z.string().uuid().nullable(),
});

const SearchMissingBookItemSchema = z.object({
  key: z.string(),
  book: AudibleAuthorMissingBookSchema,
  seriesId: z.string().uuid().nullable(),
  seriesName: z.string().nullable(),
  authorId: z.string().uuid().nullable(),
  authorName: z.string().nullable(),
  libraryId: z.string().uuid().nullable(),
  trackedBookId: z.string().uuid().nullable().optional(),
  isUpcoming: z.boolean(),
});

const SearchResponseSchema = z
  .object({
    query: z.string(),
    books: z.array(BookSummarySchema),
    totalBooks: z.number().int(),
    upcomingBooks: z.array(SearchMissingBookItemSchema),
    totalUpcomingBooks: z.number().int(),
    missingBooks: z.array(SearchMissingBookItemSchema),
    totalMissingBooks: z.number().int(),
    series: z.array(SearchSeriesItemSchema),
    totalSeries: z.number().int(),
    authors: z.array(SearchAuthorItemSchema),
    totalAuthors: z.number().int(),
    narrators: z.array(SearchNarratorItemSchema),
    totalNarrators: z.number().int(),
    totalCount: z.number().int(),
  })
  .openapi('SearchResponse');

const searchRoute = createRoute({
  method: 'get',
  path: '/search',
  tags: ['Browse'],
  summary:
    'Unified search across books (FTS5 + BM25), series, authors, narrators, and missing/upcoming releases',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      q: z.string().trim().min(1).max(300),
      libraryId: z.string().uuid().optional(),
      preferredLibraryId: z.string().uuid().optional(),
      bookLimit: z.coerce.number().int().min(1).max(500).optional().default(200),
      entityLimit: z.coerce.number().int().min(1).max(500).optional().default(100),
    }),
  },
  responses: {
    200: {
      description: 'Ranked search results across all entity types',
      content: { 'application/json': { schema: SearchResponseSchema } },
    },
    304: { description: 'Not Modified' },
    400: {
      description: 'Invalid query parameters',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

function normalize(value: string | null | undefined): string {
  return normalizeSearchText(value);
}

function matchesAllTokens(haystack: string, tokens: string[]): boolean {
  return matchesAllSearchTokens(haystack, tokens);
}

function scoreFieldMatch(
  field: string,
  fullQuery: string,
  tokens: string[],
  primaryWeight: number
): number {
  if (!field) return 0;
  if (field === fullQuery) return primaryWeight + 100;
  if (field.startsWith(fullQuery)) return primaryWeight + 60;
  if (field.includes(` ${fullQuery}`)) return primaryWeight + 40;
  if (field.includes(fullQuery)) return primaryWeight + 25;

  let tokenScore = 0;
  for (const token of tokens) {
    if (field === token) {
      tokenScore += 20;
    } else if (field.startsWith(token)) {
      tokenScore += 14;
    } else if (field.includes(` ${token}`)) {
      tokenScore += 10;
    } else if (field.includes(token)) {
      tokenScore += 6;
    }
  }
  return tokenScore > 0 ? primaryWeight + tokenScore : 0;
}

function normalizeDateForSort(publishedDate: string | null | undefined): string {
  if (!publishedDate) return '9999-12-31';
  const match = publishedDate.trim().match(/^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/);
  if (!match) return '9999-12-31';
  return `${match[1]!}-${match[2] ?? '12'}-${match[3] ?? '31'}`;
}

function isUpcomingReleaseDate(
  publishedDate: string | null | undefined,
  todayIso: string
): boolean {
  if (!publishedDate) return false;
  const trimmed = publishedDate.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed > todayIso;
  }
  if (/^\d{4}-\d{2}$/.test(trimmed)) {
    return trimmed > todayIso.slice(0, 7);
  }
  if (/^\d{4}$/.test(trimmed)) {
    return trimmed > todayIso.slice(0, 4);
  }
  return false;
}

function parseAudibleMissingJson(raw: string | null | undefined): RawAudibleMissingBook[] {
  return parseCachedAudibleMissingBooks(raw, { includeSeriesName: true }) ?? [];
}

export function createSearchRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();
  router.use('/search', createAuthMiddleware(deps));

  router.openapi(searchRoute, (c) => {
    const auth = c.get('auth');
    const {
      q: rawQuery,
      libraryId,
      preferredLibraryId,
      bookLimit,
      entityLimit,
    } = c.req.valid('query');
    const fullQuery = normalize(rawQuery);
    const tokens = tokenizeSearchQuery(rawQuery);
    const effectivePreferredLibId = libraryId ?? preferredLibraryId ?? null;
    const scope = buildAccessibleBooksConditions(auth, libraryId);
    const todayIso = new Date().toISOString().slice(0, 10);

    // Lightweight ETag stamps
    const bookStamp = scope.impossible
      ? { count: 0, maxUpdatedAt: '' }
      : deps.db
          .select({
            count: sql<number>`count(*)`,
            maxUpdatedAt: sql<string>`coalesce(max(${books.updatedAt}), '')`,
          })
          .from(books)
          .where(scope.conditions.length > 0 ? and(...scope.conditions) : undefined)
          .get();
    const seriesStamp = deps.db
      .select({
        count: sql<number>`count(*)`,
        maxUpdatedAt: sql<string>`coalesce(max(${series.updatedAt}), '')`,
      })
      .from(series)
      .get();
    const authorStamp = deps.db
      .select({
        count: sql<number>`count(*)`,
        maxUpdatedAt: sql<string>`coalesce(max(${authors.updatedAt}), '')`,
      })
      .from(authors)
      .get();
    const narratorStamp = deps.db
      .select({
        count: sql<number>`count(*)`,
        maxUpdatedAt: sql<string>`coalesce(max(${narrators.updatedAt}), '')`,
      })
      .from(narrators)
      .get();
    const unmonitoredStamp = deps.db
      .select({
        count: sql<number>`count(*)`,
        maxCreatedAt: sql<string>`coalesce(max(${unmonitoredMissingBooks.createdAt}), '')`,
      })
      .from(unmonitoredMissingBooks)
      .get();
    const trackedBooksStamp = deps.db
      .select({
        count: sql<number>`count(*)`,
        maxUpdatedAt: sql<string>`coalesce(max(${trackedBooks.updatedAt}), '')`,
      })
      .from(trackedBooks)
      .get();
    const progressStamp = deps.db
      .select({
        count: sql<number>`count(*)`,
        maxUpdatedAt: sql<string>`coalesce(max(${progress.serverUpdatedAt}), '')`,
      })
      .from(progress)
      .where(eq(progress.userId, auth.userId))
      .get();

    const etag = computeWeakEtag([
      'search-v3',
      auth.userId,
      getAccessScopeEtagKey(auth),
      fullQuery,
      libraryId,
      preferredLibraryId,
      bookLimit,
      entityLimit,
      todayIso,
      bookStamp?.count ?? 0,
      bookStamp?.maxUpdatedAt ?? '',
      seriesStamp?.count ?? 0,
      seriesStamp?.maxUpdatedAt ?? '',
      authorStamp?.count ?? 0,
      authorStamp?.maxUpdatedAt ?? '',
      narratorStamp?.count ?? 0,
      narratorStamp?.maxUpdatedAt ?? '',
      unmonitoredStamp?.count ?? 0,
      unmonitoredStamp?.maxCreatedAt ?? '',
      trackedBooksStamp?.count ?? 0,
      trackedBooksStamp?.maxUpdatedAt ?? '',
      progressStamp?.count ?? 0,
      progressStamp?.maxUpdatedAt ?? '',
    ]);
    c.header('ETag', etag);
    c.header('Cache-Control', 'private, no-cache');
    if (isNotModified(c.req.header('if-none-match'), etag)) {
      return c.body(null, 304);
    }

    if (scope.impossible || tokens.length === 0) {
      return c.json(
        {
          query: rawQuery,
          books: [],
          totalBooks: 0,
          upcomingBooks: [],
          totalUpcomingBooks: 0,
          missingBooks: [],
          totalMissingBooks: 0,
          series: [],
          totalSeries: 0,
          authors: [],
          totalAuthors: 0,
          narrators: [],
          totalNarrators: 0,
          totalCount: 0,
        },
        200
      );
    }

    // 1. Books (FTS5 + BM25, with LIKE fallback)
    const bookConditions: Array<SQL<unknown> | undefined> = [
      ...scope.conditions,
      isNull(books.missingAt),
    ];
    let ftsRankMap: Map<string, number> | null = null;
    const ftsIds = searchBookIdsFts(deps.sqlite, rawQuery, {
      libraryId,
      includeMissing: false,
    });
    const { scanCacheJson: _omitScanCache, ...baseBookColumns } = getTableColumns(books);
    const searchBookColumns = {
      ...baseBookColumns,
      scanCacheJson: sql<string | null>`null`,
    };

    let totalBooks = 0;
    let pagedBooks: Array<typeof books.$inferSelect> = [];

    if (ftsIds !== null) {
      if (ftsIds.length > 0) {
        ftsRankMap = new Map(ftsIds.map((id, idx) => [id, idx]));
        const matchedIds = queryInChunks(ftsIds, (chunk) =>
          deps.db
            .select({ id: books.id })
            .from(books)
            .where(and(...bookConditions, inArray(books.id, chunk)))
            .all()
            .map((r) => r.id)
        );
        matchedIds.sort(
          (a, b) =>
            (ftsRankMap!.get(a) ?? Number.MAX_SAFE_INTEGER) -
            (ftsRankMap!.get(b) ?? Number.MAX_SAFE_INTEGER)
        );
        totalBooks = matchedIds.length;
        const slicedIds = matchedIds.slice(0, bookLimit);
        if (slicedIds.length > 0) {
          const rows = queryInChunks(slicedIds, (chunk) =>
            deps.db.select(searchBookColumns).from(books).where(inArray(books.id, chunk)).all()
          );
          const rowById = new Map(rows.map((r) => [r.id, r]));
          pagedBooks = slicedIds
            .map((id) => rowById.get(id))
            .filter((r): r is typeof books.$inferSelect => r !== undefined);
        }
      }
    } else {
      const pattern = `%${escapeLikePattern(rawQuery)}%`;
      const likeCols: Array<SQL<unknown>> = [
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
      if (!isJsonSyntaxOnlyQuery(rawQuery)) {
        likeCols.push(
          sql`${books.genresJson} LIKE ${pattern} ESCAPE '\\'`,
          sql`${books.tagsJson} LIKE ${pattern} ESCAPE '\\'`
        );
      }
      const fallbackWhere = and(...bookConditions, or(...likeCols));
      totalBooks =
        deps.db
          .select({ count: sql<number>`count(*)` })
          .from(books)
          .where(fallbackWhere)
          .get()?.count ?? 0;
      pagedBooks =
        totalBooks > 0
          ? deps.db
              .select(searchBookColumns)
              .from(books)
              .where(fallbackWhere)
              .orderBy(asc(books.title))
              .limit(bookLimit)
              .all()
          : [];
    }

    const pagedBookIds = pagedBooks.map((b) => b.id);
    const relMap =
      pagedBookIds.length > 0 ? loadBookRelationsMap(deps.db, pagedBookIds) : new Map();
    const bookProgressMap = getUserProgressMap(deps, auth.userId, pagedBookIds);
    const trackOffsets =
      pagedBookIds.length > 0
        ? computeProgressTrackOffsets(
            deps.db,
            pagedBooks.map((b) => bookProgressMap.get(b.id))
          )
        : new Map<string, number>();

    const serializedBooks = pagedBooks.map((b) =>
      serializeBookSummary(b, bookProgressMap.get(b.id), relMap.get(b.id), null, undefined, {
        omitDescription: true,
        trackOffsetSec: trackOffsets.get(b.id) ?? 0,
      })
    );

    // Helper to record library IDs while preferring the caller's active/preferred library
    const recordPreferredLibrary = (
      map: Map<string, string | null>,
      entityId: string,
      bookLibId: string | null
    ) => {
      if (!bookLibId) return;
      const existing = map.get(entityId);
      if (!existing || (effectivePreferredLibId && bookLibId === effectivePreferredLibId)) {
        map.set(entityId, bookLibId);
      }
    };

    // 2. Series
    const bookJoinCond = and(isNull(books.missingAt), ...scope.conditions);
    const seriesLinks = deps.db
      .select({
        seriesId: bookSeries.seriesId,
        sequence: bookSeries.sequence,
        book: {
          id: books.id,
          libraryId: books.libraryId,
          title: books.title,
          author: books.author,
          narrator: books.narrator,
          coverPath: books.coverPath,
          coverHash: books.coverHash,
          updatedAt: books.updatedAt,
          durationSec: books.durationSec,
        },
      })
      .from(bookSeries)
      .innerJoin(books, and(eq(bookSeries.bookId, books.id), bookJoinCond))
      .all();

    const seriesBooksMap = new Map<
      string,
      Array<{ book: (typeof seriesLinks)[number]['book']; sequence: string | null }>
    >();
    const seriesExtraText = new Map<string, string>();
    const seriesLibraryIdMap = new Map<string, string | null>();
    for (const row of seriesLinks) {
      let list = seriesBooksMap.get(row.seriesId);
      if (!list) {
        list = [];
        seriesBooksMap.set(row.seriesId, list);
      }
      list.push({ book: row.book, sequence: row.sequence });

      recordPreferredLibrary(seriesLibraryIdMap, row.seriesId, row.book.libraryId);
      const extra = normalize([row.book.author, row.book.narrator].filter(Boolean).join(' '));
      if (extra) {
        const prev = seriesExtraText.get(row.seriesId);
        seriesExtraText.set(row.seriesId, prev ? `${prev} ${extra}` : extra);
      }
    }

    const allSeriesRows = deps.db
      .select({
        id: series.id,
        name: series.name,
        nameLower: series.nameLower,
        audibleMissingCount: series.audibleMissingCount,
        audibleCheckedAt: series.audibleCheckedAt,
        audibleCheckedRegion: series.audibleCheckedRegion,
        audibleMissingJson: series.audibleMissingJson,
        ignoreMissingReleased: series.ignoreMissingReleased,
        tracked: series.tracked,
        trackedLibraryId: series.trackedLibraryId,
        trackedAuthorHint: series.trackedAuthorHint,
        createdAt: series.createdAt,
        updatedAt: series.updatedAt,
      })
      .from(series)
      .orderBy(asc(series.nameLower))
      .all();
    const accessibleTrackedSeriesIds = new Set<string>();
    for (const s of allSeriesRows) {
      if (s.tracked && canAccessTrackedSeries(auth, s.trackedLibraryId, libraryId)) {
        accessibleTrackedSeriesIds.add(s.id);
      }
    }
    const matchedSeriesRaw: Array<{ row: (typeof allSeriesRows)[number]; score: number }> = [];
    for (const s of allSeriesRows) {
      if (!seriesBooksMap.has(s.id) && !accessibleTrackedSeriesIds.has(s.id)) continue;
      const name = normalize(s.name);
      const extra = seriesExtraText.get(s.id) ?? normalize(s.trackedAuthorHint);
      const haystack = `${name} ${extra}`;
      if (!matchesAllTokens(haystack, tokens)) continue;
      const score =
        Math.max(
          scoreFieldMatch(name, fullQuery, tokens, 100),
          scoreFieldMatch(extra, fullQuery, tokens, 35)
        ) || 1;
      matchedSeriesRaw.push({ row: s, score });
    }
    matchedSeriesRaw.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return naturalCompare(a.row.name, b.row.name);
    });

    const totalSeries = matchedSeriesRaw.length;
    const pagedSeriesRaw = matchedSeriesRaw.slice(0, entityLimit);
    const seriesProgressBookIds = new Set<string>();
    for (const { row } of pagedSeriesRaw) {
      for (const entry of seriesBooksMap.get(row.id) ?? []) {
        seriesProgressBookIds.add(entry.book.id);
      }
    }
    const seriesProgressMap = getUserProgressMap(
      deps,
      auth.userId,
      Array.from(seriesProgressBookIds)
    );

    const serializedSeries = pagedSeriesRaw.map(({ row: s }) => {
      const entries = (seriesBooksMap.get(s.id) ?? []).slice();
      entries.sort((a, b) =>
        compareSeriesSequence(a.sequence, b.sequence, a.book.title, b.book.title)
      );
      let completedCount = 0;
      let totalDurationSec = 0;
      for (const entry of entries) {
        totalDurationSec += entry.book.durationSec;
        if (seriesProgressMap.get(entry.book.id)?.isFinished) completedCount++;
      }
      const parsedCheckedRegion = AudibleRegionSchema.safeParse(s.audibleCheckedRegion);
      return {
        id: s.id,
        name: s.name,
        description: null,
        fallbackDescription: null,
        fallbackDescriptionBookTitle: null,
        audibleMissingCount: s.audibleMissingCount ?? null,
        audibleCheckedAt: s.audibleCheckedAt ?? null,
        audibleCheckedRegion: parsedCheckedRegion.success ? parsedCheckedRegion.data : null,
        audibleMissingBooks: null,
        ignoreMissingReleased: Boolean(s.ignoreMissingReleased),
        tracked: Boolean(s.tracked),
        trackedLibraryId: s.trackedLibraryId ?? null,
        trackedAuthorHint: s.trackedAuthorHint ?? null,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
        bookCount: entries.length,
        completedCount,
        totalDurationSec,
        books: entries.slice(0, 4).map((e) => ({
          id: e.book.id,
          title: e.book.title,
          coverUrl: buildBookCoverUrl(
            e.book.id,
            e.book.coverPath,
            e.book.coverHash,
            e.book.updatedAt
          ),
          sequence: e.sequence,
          durationSec: e.book.durationSec,
          isFinished: seriesProgressMap.get(e.book.id)?.isFinished ?? false,
        })),
        libraryId: libraryId ?? seriesLibraryIdMap.get(s.id) ?? s.trackedLibraryId ?? null,
      };
    });

    // 3. Authors (omit large bio column; only load links for matched or missing-bearing authors)
    const allAuthorRows = deps.db
      .select({
        id: authors.id,
        name: authors.name,
        nameLower: authors.nameLower,
        imagePath: authors.imagePath,
        createdAt: authors.createdAt,
        updatedAt: authors.updatedAt,
        audibleMissingCount: authors.audibleMissingCount,
        audibleCheckedAt: authors.audibleCheckedAt,
        audibleCheckedRegion: authors.audibleCheckedRegion,
        audibleMissingJson: authors.audibleMissingJson,
      })
      .from(authors)
      .orderBy(asc(authors.nameLower))
      .all();

    const candidateAuthorNameIds = new Set<string>();
    const missingBearingAuthorIds = new Set<string>();
    const authorMatchScoreMap = new Map<string, number>();
    for (const a of allAuthorRows) {
      const name = normalize(a.name);
      if (matchesAllTokens(name, tokens)) {
        candidateAuthorNameIds.add(a.id);
        authorMatchScoreMap.set(a.id, scoreFieldMatch(name, fullQuery, tokens, 100) || 1);
      }
      if (a.audibleMissingJson) {
        missingBearingAuthorIds.add(a.id);
      }
    }

    const authorIdsToJoin = Array.from(
      new Set([...candidateAuthorNameIds, ...missingBearingAuthorIds])
    );
    const authorBooksMap = new Map<
      string,
      Array<{ id: string; libraryId: string | null; durationSec: number }>
    >();
    const authorLibraryIdMap = new Map<string, string | null>();
    if (authorIdsToJoin.length > 0) {
      const authorLinks = queryInChunks(authorIdsToJoin, (chunk) =>
        deps.db
          .select({
            authorId: bookAuthors.authorId,
            book: {
              id: books.id,
              libraryId: books.libraryId,
              durationSec: books.durationSec,
            },
          })
          .from(bookAuthors)
          .innerJoin(books, and(eq(bookAuthors.bookId, books.id), bookJoinCond))
          .where(inArray(bookAuthors.authorId, chunk))
          .all()
      );
      for (const row of authorLinks) {
        let list = authorBooksMap.get(row.authorId);
        if (!list) {
          list = [];
          authorBooksMap.set(row.authorId, list);
        }
        list.push(row.book);
        recordPreferredLibrary(authorLibraryIdMap, row.authorId, row.book.libraryId);
      }
    }

    const matchedAuthorsRaw: Array<{ row: (typeof allAuthorRows)[number]; score: number }> = [];
    for (const a of allAuthorRows) {
      if (!candidateAuthorNameIds.has(a.id) || !authorBooksMap.has(a.id)) continue;
      matchedAuthorsRaw.push({ row: a, score: authorMatchScoreMap.get(a.id) ?? 1 });
    }
    matchedAuthorsRaw.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return naturalCompare(a.row.name, b.row.name);
    });

    const totalAuthors = matchedAuthorsRaw.length;
    const serializedAuthors = matchedAuthorsRaw.slice(0, entityLimit).map(({ row: a }) => {
      const aBooks = authorBooksMap.get(a.id) ?? [];
      const totalDurationSec = aBooks.reduce((sum, b) => sum + b.durationSec, 0);
      return {
        id: a.id,
        name: a.name,
        bio: null,
        imageUrl: a.imagePath
          ? `/api/authors/${a.id}/image?v=${encodeURIComponent(a.updatedAt)}`
          : null,
        createdAt: a.createdAt,
        updatedAt: a.updatedAt,
        audibleMissingCount: a.audibleMissingCount ?? null,
        audibleCheckedAt: a.audibleCheckedAt ?? null,
        audibleCheckedRegion: a.audibleCheckedRegion ?? null,
        audibleMissingBooks: null,
        bookCount: aBooks.length,
        completedCount: 0,
        totalDurationSec,
        previewBooks: [],
        libraryId: libraryId ?? authorLibraryIdMap.get(a.id) ?? null,
      };
    });

    // 4. Narrators (only load links for matched or missing-bearing narrators)
    const allNarratorRows = deps.db
      .select({
        id: narrators.id,
        name: narrators.name,
        nameLower: narrators.nameLower,
        audibleMissingJson: narrators.audibleMissingJson,
      })
      .from(narrators)
      .orderBy(asc(narrators.nameLower))
      .all();

    const candidateNarratorNameIds = new Set<string>();
    const missingBearingNarratorIds = new Set<string>();
    const narratorMatchScoreMap = new Map<string, number>();
    for (const n of allNarratorRows) {
      const name = normalize(n.name);
      if (matchesAllTokens(name, tokens)) {
        candidateNarratorNameIds.add(n.id);
        narratorMatchScoreMap.set(n.id, scoreFieldMatch(name, fullQuery, tokens, 100) || 1);
      }
      if (n.audibleMissingJson) {
        missingBearingNarratorIds.add(n.id);
      }
    }

    const narratorIdsToJoin = Array.from(
      new Set([...candidateNarratorNameIds, ...missingBearingNarratorIds])
    );
    const narratorBooksMap = new Map<
      string,
      Array<{ id: string; libraryId: string | null; durationSec: number }>
    >();
    const narratorLibraryIdMap = new Map<string, string | null>();
    if (narratorIdsToJoin.length > 0) {
      const narratorLinks = queryInChunks(narratorIdsToJoin, (chunk) =>
        deps.db
          .select({
            narratorId: bookNarrators.narratorId,
            book: {
              id: books.id,
              libraryId: books.libraryId,
              durationSec: books.durationSec,
            },
          })
          .from(bookNarrators)
          .innerJoin(books, and(eq(bookNarrators.bookId, books.id), bookJoinCond))
          .where(inArray(bookNarrators.narratorId, chunk))
          .all()
      );
      for (const row of narratorLinks) {
        let list = narratorBooksMap.get(row.narratorId);
        if (!list) {
          list = [];
          narratorBooksMap.set(row.narratorId, list);
        }
        list.push(row.book);
        recordPreferredLibrary(narratorLibraryIdMap, row.narratorId, row.book.libraryId);
      }
    }

    const matchedNarratorsRaw: Array<{ row: (typeof allNarratorRows)[number]; score: number }> = [];
    for (const n of allNarratorRows) {
      if (!candidateNarratorNameIds.has(n.id) || !narratorBooksMap.has(n.id)) continue;
      matchedNarratorsRaw.push({ row: n, score: narratorMatchScoreMap.get(n.id) ?? 1 });
    }
    matchedNarratorsRaw.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return naturalCompare(a.row.name, b.row.name);
    });

    const totalNarrators = matchedNarratorsRaw.length;
    const serializedNarrators = matchedNarratorsRaw.slice(0, entityLimit).map(({ row: n }) => {
      const nBooks = narratorBooksMap.get(n.id) ?? [];
      const totalDurationSec = nBooks.reduce((sum, b) => sum + b.durationSec, 0);
      return {
        id: n.id,
        name: n.name,
        bookCount: nBooks.length,
        totalDurationSec,
        previewBooks: [],
        libraryId: libraryId ?? narratorLibraryIdMap.get(n.id) ?? null,
      };
    });

    // 5. Missing & Upcoming Books (filter before building entries)
    const ownedBookRows = deps.db
      .select({
        asin: books.asin,
        isbn: books.isbn,
        title: books.title,
        author: books.author,
      })
      .from(books)
      .where(and(...scope.conditions, isNull(books.missingAt)))
      .all();
    const ownedAsins = new Set<string>();
    const ownedIsbns = new Set<string>();
    const ownedTitleAuthors = new Set<string>();
    for (const r of ownedBookRows) {
      const asin = r.asin?.trim().toUpperCase();
      if (asin) ownedAsins.add(asin);
      const isbn = r.isbn?.replace(/[^0-9Xx]/g, '').toUpperCase();
      if (isbn) ownedIsbns.add(isbn);
      const tKey = normalizeUnicodeWordKey(r.title);
      const aKey = normalizeUnicodeWordKey(r.author?.split(',')[0]);
      if (tKey && aKey) ownedTitleAuthors.add(`${tKey}|${aKey}`);
    }

    const unmonitoredKeys = loadUnmonitoredMissingKeySet(deps.db);

    const seriesByName = new Map<
      string,
      { id: string; name: string; ignoreMissingReleased: boolean; libraryId: string | null }
    >();
    for (const s of allSeriesRows) {
      if (!seriesBooksMap.has(s.id) && !accessibleTrackedSeriesIds.has(s.id)) continue;
      const key = normalize(s.name);
      if (key && !seriesByName.has(key)) {
        seriesByName.set(key, {
          id: s.id,
          name: s.name,
          ignoreMissingReleased: Boolean(s.ignoreMissingReleased),
          libraryId: libraryId ?? seriesLibraryIdMap.get(s.id) ?? s.trackedLibraryId ?? null,
        });
      }
    }

    type MissingMatchEntry = {
      key: string;
      book: z.infer<typeof AudibleAuthorMissingBookSchema>;
      seriesId: string | null;
      seriesName: string | null;
      authorId: string | null;
      authorName: string | null;
      libraryId: string | null;
      trackedBookId?: string | null;
      isUpcoming: boolean;
      score: number;
    };

    const seenAsinEntries = new Map<string, MissingMatchEntry>();
    const seenTitleAuthorEntries = new Map<string, MissingMatchEntry>();
    const matchedUpcoming: MissingMatchEntry[] = [];
    const matchedMissing: MissingMatchEntry[] = [];

    const considerMissingBook = (
      rawBook: RawAudibleMissingBook,
      meta: {
        seriesId: string | null;
        seriesName: string | null;
        authorId: string | null;
        authorName: string | null;
        libraryId: string | null;
        trackedBookId?: string | null;
        fallbackKeyPrefix: string;
      }
    ) => {
      const bookTitle = rawBook.title?.trim();
      if (!bookTitle) return;

      const asin = rawBook.asin?.trim() || null;
      const asinUpper = asin ? asin.toUpperCase() : null;
      const asinKey = asin ? asin.toLowerCase() : null;
      if (asinUpper) {
        if (ownedAsins.has(asinUpper)) return;
        const existingByAsin = seenAsinEntries.get(asinUpper);
        if (existingByAsin) {
          if (!existingByAsin.trackedBookId && meta.trackedBookId) {
            existingByAsin.trackedBookId = meta.trackedBookId;
          }
          return;
        }
        if (
          unmonitoredKeys.has(`asin:${asinUpper}`) ||
          (asin && unmonitoredKeys.has(`asin:${asin}`))
        ) {
          return;
        }
      }

      const bookAuthorsList = Array.isArray(rawBook.authors) ? rawBook.authors : [];
      const bookNarratorsList = Array.isArray(rawBook.narrators) ? rawBook.narrators : [];
      const titleWordKey = normalizeUnicodeWordKey(bookTitle);
      const primaryAuthorWordKey = normalizeUnicodeWordKey(bookAuthorsList[0] ?? meta.authorName);
      if (
        titleWordKey &&
        primaryAuthorWordKey &&
        ownedTitleAuthors.has(`${titleWordKey}|${primaryAuthorWordKey}`)
      ) {
        return;
      }
      const titleNorm = normalize(bookTitle);
      const subtitleNorm = normalize(rawBook.subtitle);
      const authorNorm = normalize(
        bookAuthorsList.length > 0 ? bookAuthorsList.join(', ') : meta.authorName
      );
      const taKey = `${titleNorm}|${authorNorm}`;
      if (taKey !== '|') {
        const existingByTa = seenTitleAuthorEntries.get(taKey);
        if (existingByTa) {
          if (!existingByTa.trackedBookId && meta.trackedBookId) {
            existingByTa.trackedBookId = meta.trackedBookId;
          }
          return;
        }
      }
      const narratorNorm = bookNarratorsList.map(normalize).join(' ');
      const seriesNorm = normalize(meta.seriesName);
      const asinNorm = asinKey ?? '';
      const pubDateNorm = normalize(rawBook.publishedDate);

      const haystack = `${titleNorm} ${subtitleNorm} ${authorNorm} ${narratorNorm} ${seriesNorm} ${asinNorm} ${pubDateNorm}`;
      if (!matchesAllTokens(haystack, tokens)) return;

      const score =
        Math.max(
          scoreFieldMatch(titleNorm, fullQuery, tokens, 100),
          scoreFieldMatch(subtitleNorm, fullQuery, tokens, 65),
          scoreFieldMatch(seriesNorm, fullQuery, tokens, 55),
          scoreFieldMatch(authorNorm, fullQuery, tokens, 50),
          scoreFieldMatch(narratorNorm, fullQuery, tokens, 40),
          scoreFieldMatch(asinNorm, fullQuery, tokens, 80),
          scoreFieldMatch(pubDateNorm, fullQuery, tokens, 30)
        ) || 1;

      const isUpcoming = isUpcomingReleaseDate(rawBook.publishedDate, todayIso);
      const key = asin ? `search-missing-asin-${asin}` : `${meta.fallbackKeyPrefix}-${bookTitle}`;

      const parsedRegion = AudibleRegionSchema.safeParse(rawBook.region);
      const entry: MissingMatchEntry = {
        key,
        book: {
          asin: asin ?? '',
          title: bookTitle,
          subtitle: rawBook.subtitle ?? null,
          authors: bookAuthorsList,
          narrators: bookNarratorsList,
          sequence: rawBook.sequence ?? null,
          seriesName: meta.seriesName ?? rawBook.seriesName ?? null,
          coverUrl: rawBook.coverUrl ?? null,
          publishedDate: rawBook.publishedDate ?? null,
          durationSec: typeof rawBook.durationSec === 'number' ? rawBook.durationSec : null,
          audibleUrl: rawBook.audibleUrl ?? '',
          region: parsedRegion.success ? parsedRegion.data : 'us',
        },
        seriesId: meta.seriesId,
        seriesName: meta.seriesName,
        authorId: meta.authorId,
        authorName: meta.authorName ?? bookAuthorsList[0] ?? null,
        libraryId: meta.libraryId,
        trackedBookId: meta.trackedBookId ?? null,
        isUpcoming,
        score,
      };

      if (asinUpper) seenAsinEntries.set(asinUpper, entry);
      if (taKey !== '|') seenTitleAuthorEntries.set(taKey, entry);

      if (isUpcoming) {
        matchedUpcoming.push(entry);
      } else {
        matchedMissing.push(entry);
      }
    };

    for (const s of allSeriesRows) {
      if (
        (!seriesBooksMap.has(s.id) && !accessibleTrackedSeriesIds.has(s.id)) ||
        s.ignoreMissingReleased ||
        !s.audibleMissingJson
      ) {
        continue;
      }
      const missingList = parseAudibleMissingJson(s.audibleMissingJson);
      for (const b of missingList) {
        considerMissingBook(b, {
          seriesId: s.id,
          seriesName: s.name,
          authorId: null,
          authorName: null,
          libraryId: libraryId ?? seriesLibraryIdMap.get(s.id) ?? s.trackedLibraryId ?? null,
          fallbackKeyPrefix: `search-missing-series-${s.id}`,
        });
      }
    }

    for (const a of allAuthorRows) {
      if (!authorBooksMap.has(a.id) || !a.audibleMissingJson) continue;
      const missingList = parseAudibleMissingJson(a.audibleMissingJson);
      for (const b of missingList) {
        const matchedSeries = b.seriesName ? seriesByName.get(normalize(b.seriesName)) : undefined;
        if (matchedSeries?.ignoreMissingReleased) continue;
        considerMissingBook(b, {
          seriesId: matchedSeries?.id ?? null,
          seriesName: matchedSeries?.name ?? b.seriesName ?? null,
          authorId: a.id,
          authorName: a.name,
          libraryId: matchedSeries?.libraryId ?? libraryId ?? authorLibraryIdMap.get(a.id) ?? null,
          fallbackKeyPrefix: `search-missing-author-${a.id}`,
        });
      }
    }

    for (const n of allNarratorRows) {
      if (!narratorBooksMap.has(n.id) || !n.audibleMissingJson) continue;
      const missingList = parseAudibleMissingJson(n.audibleMissingJson);
      for (const b of missingList) {
        const matchedSeries = b.seriesName ? seriesByName.get(normalize(b.seriesName)) : undefined;
        if (matchedSeries?.ignoreMissingReleased) continue;
        considerMissingBook(b, {
          seriesId: matchedSeries?.id ?? null,
          seriesName: matchedSeries?.name ?? b.seriesName ?? null,
          authorId: null,
          authorName: b.authors?.[0] ?? null,
          libraryId:
            matchedSeries?.libraryId ?? libraryId ?? narratorLibraryIdMap.get(n.id) ?? null,
          fallbackKeyPrefix: `search-missing-narrator-${n.id}`,
        });
      }
    }

    // Tracked standalone & single series books
    const allTrackedBookRows = deps.db.select().from(trackedBooks).all();
    for (const tb of allTrackedBookRows) {
      if (!canAccessTrackedSeries(auth, tb.libraryId, libraryId)) continue;
      const tbIsbn = tb.isbn?.replace(/[^0-9Xx]/g, '').toUpperCase();
      if (tbIsbn && ownedIsbns.has(tbIsbn)) continue;
      let tbAuthors: string[] = [];
      let tbNarrators: string[] = [];
      try {
        const parsedA = JSON.parse(tb.authorsJson);
        if (Array.isArray(parsedA))
          tbAuthors = parsedA.filter((x): x is string => typeof x === 'string');
      } catch {
        // ignore
      }
      try {
        const parsedN = JSON.parse(tb.narratorsJson);
        if (Array.isArray(parsedN))
          tbNarrators = parsedN.filter((x): x is string => typeof x === 'string');
      } catch {
        // ignore
      }
      const matchedSeries = tb.seriesName ? seriesByName.get(normalize(tb.seriesName)) : undefined;
      considerMissingBook(
        {
          asin: tb.asin,
          title: tb.title,
          subtitle: tb.subtitle,
          authors: tbAuthors,
          narrators: tbNarrators,
          sequence: tb.seriesSequence,
          seriesName: tb.seriesName,
          coverUrl: tb.coverUrl,
          publishedDate: tb.publishedDate,
          durationSec: tb.durationSec,
          audibleUrl: tb.audibleUrl,
          region: tb.region,
        },
        {
          seriesId: matchedSeries?.id ?? null,
          seriesName: matchedSeries?.name ?? tb.seriesName ?? null,
          authorId: null,
          authorName: tbAuthors[0] ?? null,
          libraryId: tb.libraryId ?? libraryId ?? null,
          trackedBookId: tb.id,
          fallbackKeyPrefix: `search-tracked-book-${tb.id}`,
        }
      );
    }

    matchedUpcoming.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const dateA = normalizeDateForSort(a.book.publishedDate);
      const dateB = normalizeDateForSort(b.book.publishedDate);
      if (dateA !== dateB) return dateA.localeCompare(dateB);
      return naturalCompare(a.book.title, b.book.title);
    });

    matchedMissing.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return naturalCompare(a.book.title, b.book.title);
    });

    const totalUpcomingBooks = matchedUpcoming.length;
    const totalMissingBooks = matchedMissing.length;
    const stripScore = ({ score: _score, ...rest }: MissingMatchEntry) => rest;

    return c.json(
      {
        query: rawQuery,
        books: serializedBooks,
        totalBooks,
        upcomingBooks: matchedUpcoming.slice(0, entityLimit).map(stripScore),
        totalUpcomingBooks,
        missingBooks: matchedMissing.slice(0, entityLimit).map(stripScore),
        totalMissingBooks,
        series: serializedSeries,
        totalSeries,
        authors: serializedAuthors,
        totalAuthors,
        narrators: serializedNarrators,
        totalNarrators,
        totalCount:
          totalBooks +
          totalUpcomingBooks +
          totalMissingBooks +
          totalSeries +
          totalAuthors +
          totalNarrators,
      },
      200
    );
  });

  return router;
}

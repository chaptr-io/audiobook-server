import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import {
  type Book,
  bookSeries,
  books,
  bookVersions,
  libraryFolders,
  progress,
  series,
  tracks,
} from '../../db/schema';
import {
  filterMissingAudibleSeriesBooks,
  inferPreferredLanguage,
  searchAudibleSeriesBooks,
} from '../../lib/audible';
import { computeWeakEtag, isNotModified } from '../../lib/etag';
import { naturalCompare } from '../../lib/natural-sort';
import {
  buildAccessibleBooksConditions,
  getAccessScopeEtagKey,
  isContentRestricted,
} from '../../lib/permissions';
import { computeProgressTrackOffsets } from '../../lib/progress-offset';
import { buildBookCoverUrl } from '../../lib/serializers';
import { resolveSeriesFolders } from '../../lib/series-folder';
import { applyAudibleSeriesRatingsToOwnedBooks } from '../../services/batch/runners/audible-jobs';
import { evaluateBooksOrganizationStatus } from '../../services/organizer';
import {
  compareSeriesSequence,
  loadBookRelationsMap,
  refreshBookSummaries,
} from '../../services/relations';
import type { AppDependencies, HonoEnv } from '../../types';
import { serializeBookSummary } from '../books';
import {
  AudibleRegionSchema,
  BatchJobSchema,
  ErrorSchema,
  SeriesAudibleMissingResponseSchema,
  SeriesDetailSchema,
  SeriesSummarySchema,
} from '../schemas';
import { countMonitoredReleasedMissingBooks, loadUnmonitoredMissingKeySet } from './narrators';
import {
  getUserProgressMap,
  idParam,
  libraryFilterQuery,
  searchQuery,
  syncBookSidecars,
} from './shared';

function loadPrimaryAudioCodecMap(
  db: AppDependencies['db'],
  bookIds: string[]
): Map<string, string | null> {
  const codecMap = new Map<string, string | null>();
  if (bookIds.length === 0) return codecMap;

  const primaryVersions = db
    .select({ bookId: bookVersions.bookId, codec: bookVersions.codec })
    .from(bookVersions)
    .where(
      and(
        inArray(bookVersions.bookId, bookIds),
        eq(bookVersions.isPrimary, true),
        isNull(bookVersions.trashedAt)
      )
    )
    .all();

  for (const row of primaryVersions) {
    const normalized = row.codec?.trim() || null;
    if (normalized) {
      codecMap.set(row.bookId, normalized);
    }
  }

  const missingIds = bookIds.filter((id) => !codecMap.has(id));
  if (missingIds.length > 0) {
    const fallbackTracks = db
      .select({ bookId: tracks.bookId, codec: tracks.codec })
      .from(tracks)
      .where(and(inArray(tracks.bookId, missingIds), isNull(tracks.missingAt)))
      .orderBy(asc(tracks.trackIndex))
      .all();

    for (const row of fallbackTracks) {
      if (codecMap.has(row.bookId)) continue;
      const normalized = row.codec?.trim() || null;
      if (normalized) {
        codecMap.set(row.bookId, normalized);
      }
    }
  }

  return codecMap;
}

// ─── Series Routes ────────────────────────────────────────────────────────────

const listSeriesRoute = createRoute({
  method: 'get',
  path: '/series',
  tags: ['Browse'],
  summary: 'List all audiobook series with ordered preview books',
  security: [{ BearerAuth: [] }],
  request: {
    query: searchQuery.extend({
      compact: z.enum(['true', 'false']).optional(),
    }),
  },
  responses: {
    200: {
      description: 'All series',
      content: {
        'application/json': { schema: z.object({ items: z.array(SeriesSummarySchema) }) },
      },
    },
    304: { description: 'Not Modified' },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
  },
});

const getSeriesRoute = createRoute({
  method: 'get',
  path: '/series/{id}',
  tags: ['Browse'],
  summary: 'Get series detail with all books sorted by sequence',
  security: [{ BearerAuth: [] }],
  request: { params: idParam, query: libraryFilterQuery },
  responses: {
    200: {
      description: 'Series detail',
      content: { 'application/json': { schema: SeriesDetailSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    404: {
      description: 'Series not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getSeriesAudibleMissingRoute = createRoute({
  method: 'get',
  path: '/series/{id}/audible-missing',
  tags: ['Browse'],
  summary: 'Look up missing books in a series on Audible',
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
      description: 'Missing books found on Audible',
      content: { 'application/json': { schema: SeriesAudibleMissingResponseSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    404: {
      description: 'Series not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const batchCheckSeriesAudibleRoute = createRoute({
  method: 'post',
  path: '/series/batch/check-audible',
  tags: ['Browse'],
  summary: 'Check all or unchecked series on Audible for missing released books (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: false,
      content: {
        'application/json': {
          schema: z.object({
            region: AudibleRegionSchema.optional().default('us'),
            libraryId: z.string().uuid().optional(),
            onlyUnchecked: z.boolean().optional().default(false),
            seriesIds: z.array(z.string().uuid()).min(1).optional(),
          }),
        },
      },
    },
  },
  responses: {
    202: {
      description: 'Batch job queued',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    400: {
      description: 'No series to check',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const updateSeriesRoute = createRoute({
  method: 'patch',
  path: '/series/{id}',
  tags: ['Browse'],
  summary: 'Rename a series or edit its description globally (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: idParam,
    body: {
      required: true,
      content: {
        'application/json': {
          schema: z.object({
            name: z.string().trim().min(1).max(300).optional(),
            description: z.string().max(10000).nullable().optional(),
            ignoreMissingReleased: z.boolean().optional(),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Updated series',
      content: {
        'application/json': {
          schema: z.object({
            id: z.string().uuid(),
            name: z.string(),
            description: z.string().nullable(),
            ignoreMissingReleased: z.boolean(),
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
      description: 'Series not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Series name already exists',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const deleteSeriesRoute = createRoute({
  method: 'delete',
  path: '/series/{id}',
  tags: ['Browse'],
  summary: 'Delete a series and unlink its books without deleting books or files (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: idParam,
  },
  responses: {
    200: {
      description: 'Deleted series',
      content: {
        'application/json': {
          schema: z.object({
            deleted: z.literal(true),
            id: z.string().uuid(),
            affectedBookCount: z.number().int().nonnegative(),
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
      description: 'Series not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function registerSeriesBrowseRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
  // ── Series Handlers ─────────────────────────────────────────────────────────

  function cleanSequence(sequence: string | null): string | null {
    if (!sequence) return null;
    const cleaned = sequence
      .trim()
      .replace(/^#/, '')
      .replace(/^books?\s*/i, '')
      .trim();
    return cleaned || null;
  }

  function isExactBookOneSequence(sequence: string | null): boolean {
    const cleaned = cleanSequence(sequence);
    if (!cleaned || !/^\d+(?:\.\d+)?$/.test(cleaned)) return false;
    return Number.parseFloat(cleaned) === 1;
  }

  function isOmnibusStartingAtBookOneSequence(sequence: string | null): boolean {
    const cleaned = cleanSequence(sequence);
    if (!cleaned) return false;

    const rangeMatch = cleaned.match(/^(\d+(?:\.\d+)?)\s*(?:[-–—]|to)\s*(\d+(?:\.\d+)?)$/i);
    if (rangeMatch) {
      const start = Number.parseFloat(rangeMatch[1]!);
      const end = Number.parseFloat(rangeMatch[2]!);
      return start === 1 && end >= start;
    }

    const listMatch = cleaned.match(/^(\d+(?:\.\d+)?)(?:\s*(?:,|&|\+)\s*\d+(?:\.\d+)?)+$/);
    if (listMatch) {
      return Number.parseFloat(listMatch[1]!) === 1;
    }

    return false;
  }

  function findBookOneFallbackDescription(
    entries: Array<{ book: Pick<Book, 'title' | 'description'>; sequence: string | null }>
  ): { description: string | null; bookTitle: string | null } {
    for (const entry of entries) {
      if (!isExactBookOneSequence(entry.sequence)) continue;
      const desc = entry.book.description?.trim();
      if (desc) {
        return { description: desc, bookTitle: entry.book.title };
      }
    }

    for (const entry of entries) {
      if (!isOmnibusStartingAtBookOneSequence(entry.sequence)) continue;
      const desc = entry.book.description?.trim();
      if (desc) {
        return { description: desc, bookTitle: entry.book.title };
      }
    }

    // If no books in the series have sequence numbers set (e.g. a single-book or
    // unnumbered series), fall back to the first book with a description.
    // Series that have numbered entries (like #0.5 or #2) without Book #1 still
    // skip fallback to avoid spoiling from sequels or prequels.
    const hasAnySequence = entries.some((entry) => Boolean(entry.sequence?.trim()));
    if (!hasAnySequence) {
      for (const entry of entries) {
        const desc = entry.book.description?.trim();
        if (desc) {
          return { description: desc, bookTitle: entry.book.title };
        }
      }
    }

    return { description: null, bookTitle: null };
  }

  router.openapi(listSeriesRoute, (c) => {
    const auth = c.get('auth');
    const { search, libraryId, compact } = c.req.valid('query');
    const omitDescriptions = compact === 'true';
    const q = search?.toLowerCase() ?? '';
    const scope = buildAccessibleBooksConditions(auth, libraryId);

    const seriesStamp = deps.db
      .select({
        count: sql<number>`count(*)`,
        maxUpdatedAt: sql<string>`coalesce(max(${series.updatedAt}), '')`,
      })
      .from(series)
      .get();
    const linkStamp = deps.db
      .select({ count: sql<number>`count(*)` })
      .from(bookSeries)
      .get();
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
    const progressStamp = deps.db
      .select({
        count: sql<number>`count(*)`,
        maxUpdatedAt: sql<string>`coalesce(max(${progress.serverUpdatedAt}), '')`,
      })
      .from(progress)
      .where(eq(progress.userId, auth.userId))
      .get();

    const etag = computeWeakEtag([
      'series-v1',
      auth.userId,
      getAccessScopeEtagKey(auth),
      q,
      libraryId,
      omitDescriptions,
      seriesStamp?.count ?? 0,
      seriesStamp?.maxUpdatedAt ?? '',
      linkStamp?.count ?? 0,
      bookStamp?.count ?? 0,
      bookStamp?.maxUpdatedAt ?? '',
      progressStamp?.count ?? 0,
      progressStamp?.maxUpdatedAt ?? '',
    ]);
    c.header('ETag', etag);
    c.header('Cache-Control', 'private, no-cache');
    if (isNotModified(c.req.header('if-none-match'), etag)) {
      return c.body(null, 304);
    }

    if (scope.impossible) {
      return c.json({ items: [] }, 200);
    }

    const allSeries = deps.db.select().from(series).orderBy(asc(series.nameLower)).all();
    const bookJoinCond = and(
      eq(bookSeries.bookId, books.id),
      isNull(books.missingAt),
      ...scope.conditions
    );
    const links = deps.db
      .select({
        seriesId: bookSeries.seriesId,
        sequence: bookSeries.sequence,
        book: {
          id: books.id,
          title: books.title,
          coverPath: books.coverPath,
          coverHash: books.coverHash,
          updatedAt: books.updatedAt,
          durationSec: books.durationSec,
          description: omitDescriptions ? sql<string | null>`null` : books.description,
          folderId: books.folderId,
          relativePath: books.relativePath,
        },
      })
      .from(bookSeries)
      .innerJoin(books, bookJoinCond)
      .all();

    const progressMap = getUserProgressMap(deps, auth.userId);
    const bySeries = new Map<
      string,
      Array<{ book: (typeof links)[number]['book']; sequence: string | null }>
    >();
    for (const row of links) {
      const list = bySeries.get(row.seriesId) ?? [];
      list.push({ book: row.book, sequence: row.sequence });
      bySeries.set(row.seriesId, list);
    }

    const folderPathById =
      auth.role === 'admin'
        ? new Map(
            deps.db
              .select({ id: libraryFolders.id, fullPath: libraryFolders.fullPath })
              .from(libraryFolders)
              .all()
              .map((f) => [f.id, f.fullPath])
          )
        : null;

    const unmonitoredKeys = loadUnmonitoredMissingKeySet(deps.db);
    const items = [];
    for (const s of allSeries) {
      if (q && !s.nameLower.includes(q)) continue;
      const entries = bySeries.get(s.id) ?? [];
      if (entries.length === 0) continue;

      entries.sort((a, b) =>
        compareSeriesSequence(a.sequence, b.sequence, a.book.title, b.book.title)
      );

      let completedCount = 0;
      let totalDurationSec = 0;
      const previewBooks = entries.map(({ book, sequence }) => {
        const isFinished = progressMap.get(book.id)?.isFinished ?? false;
        if (isFinished) completedCount++;
        totalDurationSec += book.durationSec;
        return {
          id: book.id,
          title: book.title,
          coverUrl: buildBookCoverUrl(book.id, book.coverPath, book.coverHash, book.updatedAt),
          sequence,
          durationSec: book.durationSec,
          isFinished,
        };
      });

      const fallback = omitDescriptions
        ? { description: null, bookTitle: null }
        : findBookOneFallbackDescription(entries);

      let audibleMissingBooks = null;
      if (s.audibleMissingJson) {
        try {
          const parsed = JSON.parse(s.audibleMissingJson);
          if (Array.isArray(parsed)) audibleMissingBooks = parsed;
        } catch {
          audibleMissingBooks = null;
        }
      }

      let hasSplitFolders = false;
      if (folderPathById && entries.length > 1) {
        const folderRes = resolveSeriesFolders(
          s.name,
          entries.map(({ book }) => ({
            bookId: book.id,
            folderId: book.folderId,
            folderFullPath:
              (book.folderId ? folderPathById.get(book.folderId) : undefined) ??
              deps.config.AUDIOBOOKS_DIR,
            relativePath: book.relativePath,
          }))
        );
        hasSplitFolders = !folderRes.commonFolder && folderRes.distinctFolders.length > 1;
      }

      items.push({
        id: s.id,
        name: s.name,
        description: omitDescriptions ? null : s.description,
        fallbackDescription: fallback.description,
        fallbackDescriptionBookTitle: fallback.bookTitle,
        audibleMissingCount: audibleMissingBooks
          ? countMonitoredReleasedMissingBooks(audibleMissingBooks, unmonitoredKeys)
          : (s.audibleMissingCount ?? null),
        audibleCheckedAt: s.audibleCheckedAt ?? null,
        audibleCheckedRegion: s.audibleCheckedRegion ?? null,
        audibleMissingBooks,
        ignoreMissingReleased: Boolean(s.ignoreMissingReleased),
        hasSplitFolders,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
        bookCount: entries.length,
        completedCount,
        totalDurationSec,
        books: previewBooks,
      });
    }

    items.sort((a, b) => naturalCompare(a.name, b.name));
    return c.json({ items }, 200);
  });

  router.openapi(getSeriesRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const { libraryId } = c.req.valid('query');

    const s = deps.db.select().from(series).where(eq(series.id, id)).get();
    if (!s) return c.json({ error: 'Series not found' }, 404);

    const scope = buildAccessibleBooksConditions(auth, libraryId);
    if (scope.impossible) {
      return c.json({ error: 'Series not found' }, 404);
    }

    const bookJoinCond = and(
      eq(bookSeries.bookId, books.id),
      isNull(books.missingAt),
      ...scope.conditions
    );
    const rows = deps.db
      .select({ sequence: bookSeries.sequence, book: books })
      .from(bookSeries)
      .innerJoin(books, bookJoinCond)
      .where(eq(bookSeries.seriesId, id))
      .all();

    if (rows.length === 0 && isContentRestricted(auth)) {
      return c.json({ error: 'Series not found' }, 404);
    }

    rows.sort((a, b) => compareSeriesSequence(a.sequence, b.sequence, a.book.title, b.book.title));

    const progressMap = getUserProgressMap(
      deps,
      auth.userId,
      rows.map((r) => r.book.id)
    );
    const relMap = loadBookRelationsMap(
      deps.db,
      rows.map((r) => r.book.id)
    );
    const orgStatusMap =
      auth.role === 'admin' && rows.length > 0
        ? evaluateBooksOrganizationStatus(
            deps.db,
            rows.map((r) => r.book),
            relMap
          )
        : null;

    const seriesTrackOffsets = computeProgressTrackOffsets(
      deps.db,
      rows.map(({ book }) => progressMap.get(book.id))
    );
    const audioCodecMap = loadPrimaryAudioCodecMap(
      deps.db,
      rows.map((r) => r.book.id)
    );
    let completedCount = 0;
    let totalDurationSec = 0;
    const serializedBooks = rows.map(({ book, sequence }) => {
      const p = progressMap.get(book.id);
      if (p?.isFinished) completedCount++;
      totalDurationSec += book.durationSec;
      return {
        ...serializeBookSummary(
          book,
          p,
          relMap.get(book.id),
          orgStatusMap?.get(book.id) ?? null,
          undefined,
          {
            trackOffsetSec: seriesTrackOffsets.get(book.id) ?? 0,
          }
        ),
        sequence,
        audioCodec: audioCodecMap.get(book.id) ?? null,
      };
    });

    const fallback = findBookOneFallbackDescription(rows);

    let commonFolder = null;
    let distinctFolders: ReturnType<typeof resolveSeriesFolders>['distinctFolders'] = [];
    if (auth.role === 'admin' && rows.length > 0) {
      const folderRows = deps.db
        .select({ id: libraryFolders.id, fullPath: libraryFolders.fullPath })
        .from(libraryFolders)
        .all();
      const folderPathById = new Map(folderRows.map((f) => [f.id, f.fullPath]));
      const folderRes = resolveSeriesFolders(
        s.name,
        rows.map(({ book }) => ({
          bookId: book.id,
          folderId: book.folderId,
          folderFullPath:
            (book.folderId ? folderPathById.get(book.folderId) : undefined) ??
            deps.config.AUDIOBOOKS_DIR,
          relativePath: book.relativePath,
        }))
      );
      commonFolder = folderRes.commonFolder;
      distinctFolders = folderRes.distinctFolders;
    }

    let audibleMissingBooks = null;
    if (s.audibleMissingJson) {
      try {
        const parsed = JSON.parse(s.audibleMissingJson);
        if (Array.isArray(parsed)) audibleMissingBooks = parsed;
      } catch {
        audibleMissingBooks = null;
      }
    }

    const unmonitoredKeys = loadUnmonitoredMissingKeySet(deps.db);

    return c.json(
      {
        id: s.id,
        name: s.name,
        description: s.description,
        fallbackDescription: fallback.description,
        fallbackDescriptionBookTitle: fallback.bookTitle,
        audibleMissingCount: audibleMissingBooks
          ? countMonitoredReleasedMissingBooks(audibleMissingBooks, unmonitoredKeys)
          : (s.audibleMissingCount ?? null),
        audibleCheckedAt: s.audibleCheckedAt ?? null,
        audibleCheckedRegion: s.audibleCheckedRegion ?? null,
        audibleMissingBooks,
        ignoreMissingReleased: Boolean(s.ignoreMissingReleased),
        bookCount: serializedBooks.length,
        completedCount,
        totalDurationSec,
        commonFolder,
        distinctFolders,
        books: serializedBooks,
      },
      200
    );
  });

  router.openapi(getSeriesAudibleMissingRoute, async (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const { region, libraryId } = c.req.valid('query');

    const s = deps.db.select().from(series).where(eq(series.id, id)).get();
    if (!s) return c.json({ error: 'Series not found' }, 404);

    const scope = buildAccessibleBooksConditions(auth, libraryId);
    if (scope.impossible) {
      return c.json({ error: 'Series not found' }, 404);
    }

    const bookJoinCond = and(
      eq(bookSeries.bookId, books.id),
      isNull(books.missingAt),
      ...scope.conditions
    );
    const rows = deps.db
      .select({
        sequence: bookSeries.sequence,
        book: {
          id: books.id,
          title: books.title,
          asin: books.asin,
          author: books.author,
          language: books.language,
          rating: books.rating,
        },
      })
      .from(bookSeries)
      .innerJoin(books, bookJoinCond)
      .where(eq(bookSeries.seriesId, id))
      .all();

    if (rows.length === 0 && isContentRestricted(auth)) {
      return c.json({ error: 'Series not found' }, 404);
    }

    // Pick the most common primary author among owned books in the series
    const authorCounts = new Map<string, number>();
    for (const row of rows) {
      const a = row.book.author?.split(',')[0]?.trim();
      if (a) {
        authorCounts.set(a, (authorCounts.get(a) ?? 0) + 1);
      }
    }
    let primaryAuthor: string | null = null;
    let bestCount = 0;
    for (const [name, count] of authorCounts) {
      if (count > bestCount) {
        bestCount = count;
        primaryAuthor = name;
      }
    }

    const preferredLanguage = inferPreferredLanguage(
      rows.map((r) => r.book.language),
      region
    );

    const audibleBooks = await searchAudibleSeriesBooks({
      seriesName: s.name,
      author: primaryAuthor,
      region,
      language: preferredLanguage,
      signal: c.req.raw.signal,
    });

    const missing = filterMissingAudibleSeriesBooks(
      audibleBooks,
      rows.map((r) => ({
        asin: r.book.asin,
        sequence: r.sequence,
        title: r.book.title,
      }))
    );

    const unmonitoredKeys = loadUnmonitoredMissingKeySet(deps.db);
    const releasedCount = countMonitoredReleasedMissingBooks(missing, unmonitoredKeys);
    const now = new Date().toISOString();
    if (auth.role === 'admin') {
      applyAudibleSeriesRatingsToOwnedBooks(
        deps.db,
        audibleBooks,
        rows.map((r) => r.book)
      );
    }

    if (auth.role === 'admin' && !libraryId) {
      deps.db
        .update(series)
        .set({
          audibleMissingCount: releasedCount,
          audibleMissingJson: JSON.stringify(missing),
          audibleCheckedAt: now,
          audibleCheckedRegion: region,
          updatedAt: now,
        })
        .where(eq(series.id, s.id))
        .run();
    }

    return c.json(
      {
        seriesId: s.id,
        seriesName: s.name,
        region,
        items: missing,
      },
      200
    );
  });

  router.openapi(batchCheckSeriesAudibleRoute, async (c) => {
    const auth = c.get('auth');
    if (auth.role !== 'admin') {
      return c.json({ error: 'Admin privileges required' }, 403);
    }
    const body = c.req.valid('json') ?? { region: 'us' as const, onlyUnchecked: false };
    const region = body.region ?? 'us';
    const onlyUnchecked = body.onlyUnchecked ?? false;
    const scope = buildAccessibleBooksConditions(auth, body.libraryId);
    if (scope.impossible) {
      return c.json({ error: 'No series found to check' }, 400);
    }

    const bookJoinCond = and(
      eq(bookSeries.bookId, books.id),
      isNull(books.missingAt),
      ...scope.conditions
    );
    const linkedSeriesRows = deps.db
      .select({ seriesId: bookSeries.seriesId })
      .from(bookSeries)
      .innerJoin(books, bookJoinCond)
      .all();

    const requestedSeriesIds = body.seriesIds ? new Set(body.seriesIds) : null;
    const activeSeriesIds = new Set(linkedSeriesRows.map((r) => r.seriesId));
    const allSeries = deps.db.select().from(series).orderBy(asc(series.nameLower)).all();
    const targetIds = allSeries
      .filter((s) => activeSeriesIds.has(s.id))
      .filter((s) => (requestedSeriesIds ? requestedSeriesIds.has(s.id) : !s.ignoreMissingReleased))
      .filter((s) => !(onlyUnchecked && s.audibleCheckedAt && s.audibleCheckedRegion === region))
      .map((s) => s.id);

    if (targetIds.length === 0) {
      return c.json({ error: 'No series to check' }, 400);
    }

    const job = deps.batchJobs.startBatchCheckSeriesAudible(targetIds, {
      region,
      onlyUnchecked,
    });
    return c.json(job, 202);
  });

  router.openapi(updateSeriesRoute, (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const existing = deps.db.select().from(series).where(eq(series.id, id)).get();
    if (!existing) return c.json({ error: 'Series not found' }, 404);

    const nextName = body.name ?? existing.name;
    const nextLower = nextName.toLowerCase();

    if (nextLower !== existing.nameLower) {
      const collision = deps.db
        .select({ id: series.id })
        .from(series)
        .where(and(eq(series.nameLower, nextLower), ne(series.id, id)))
        .get();
      if (collision) {
        return c.json({ error: 'A series with that name already exists' }, 409);
      }
    }

    const nextDesc = body.description !== undefined ? body.description : existing.description;
    const nextIgnoreMissingReleased =
      body.ignoreMissingReleased !== undefined
        ? body.ignoreMissingReleased
        : Boolean(existing.ignoreMissingReleased);
    const nowIso = new Date().toISOString();
    let affectedBookIds: string[] = [];

    const tx = deps.sqlite.transaction(() => {
      deps.db
        .update(series)
        .set({
          name: nextName,
          nameLower: nextLower,
          description: nextDesc,
          ignoreMissingReleased: nextIgnoreMissingReleased,
          updatedAt: nowIso,
        })
        .where(eq(series.id, id))
        .run();

      if (nextName !== existing.name) {
        affectedBookIds = deps.db
          .select({ bookId: bookSeries.bookId })
          .from(bookSeries)
          .where(eq(bookSeries.seriesId, id))
          .all()
          .map((r) => r.bookId);
        const auth = c.get('auth');
        refreshBookSummaries(deps.db, affectedBookIds, nowIso, {
          actor: auth ? { userId: auth.userId, username: auth.username } : null,
          summary: `Renamed series "${existing.name}" → "${nextName}"`,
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
        description: nextDesc,
        ignoreMissingReleased: nextIgnoreMissingReleased,
      },
      200
    );
  });

  router.openapi(deleteSeriesRoute, (c) => {
    const { id } = c.req.valid('param');
    const existing = deps.db
      .select({ id: series.id, name: series.name })
      .from(series)
      .where(eq(series.id, id))
      .get();
    if (!existing) return c.json({ error: 'Series not found' }, 404);

    let affectedBookIds: string[] = [];
    const tx = deps.sqlite.transaction(() => {
      affectedBookIds = deps.db
        .select({ bookId: bookSeries.bookId })
        .from(bookSeries)
        .where(eq(bookSeries.seriesId, id))
        .all()
        .map((r) => r.bookId);

      deps.db.delete(series).where(eq(series.id, id)).run();
      if (affectedBookIds.length > 0) {
        const auth = c.get('auth');
        refreshBookSummaries(deps.db, affectedBookIds, undefined, {
          actor: auth ? { userId: auth.userId, username: auth.username } : null,
          summary: `Removed deleted series "${existing.name}"`,
        });
      }
    });
    tx();

    syncBookSidecars(deps, affectedBookIds);

    deps.events.emitLibraryUpdated('entity_updated');
    return c.json({ deleted: true as const, id, affectedBookCount: affectedBookIds.length }, 200);
  });

  // ── Author Handlers ─────────────────────────────────────────────────────────
}

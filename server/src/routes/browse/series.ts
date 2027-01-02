import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import {
  bookSeries,
  books,
  libraries,
  libraryFolders,
  progress,
  series,
  trackedBooks,
  unmonitoredMissingBooks,
} from '../../db/schema';
import { compareSemver, extractAndroidAppVersion } from '../../lib/android-client-version';
import { computeWeakEtag, isNotModified } from '../../lib/etag';
import { naturalCompare } from '../../lib/natural-sort';
import {
  buildAccessibleBooksConditions,
  canAccessTrackedSeries,
  getAccessScopeEtagKey,
  isContentRestricted,
} from '../../lib/permissions';
import { computeProgressTrackOffsets } from '../../lib/progress-offset';
import { buildBookCoverUrl, serializeBookSummary } from '../../lib/serializers';
import { resolveSeriesFolders } from '../../lib/series-folder';
import { queryInChunks } from '../../lib/sql-chunks';
import {
  matchesAllSearchTokens,
  normalizeSearchText,
  tokenizeSearchQuery,
} from '../../lib/text-search';
import { recordActivity } from '../../services/activity-log';
import { evaluateBooksOrganizationStatus } from '../../services/organizer';
import {
  compareSeriesSequence,
  loadBookRelationsMap,
  normalizeEntityTypography,
  refreshBookSummaries,
} from '../../services/relations';
import { syncBookSidecars } from '../../services/sidecar-sync';
import type { AppDependencies, HonoEnv } from '../../types';
import { ErrorSchema, SeriesDetailSchema, SeriesSummarySchema } from '../schemas';
import { registerSeriesAudibleRoutes } from './series-audible';
import {
  findBookOneFallbackDescription,
  registerSeriesDiscoveryRoutes,
  syncSeriesTrackedBooks,
} from './series-discovery';
import {
  countMonitoredReleasedMissingBooks,
  getUserProgressMap,
  idParam,
  libraryFilterQuery,
  loadUnmonitoredMissingKeySet,
  parseAudibleRegionOrNull,
  parseCachedAudibleMissingBooks,
  searchQuery,
} from './shared';
import { loadAccessibleTrackedBooksForSeries, matchesTrackedSeriesName } from './tracked-books';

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
      includeTracked: z.enum(['true', 'false']).optional(),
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
    502: {
      description: 'Upstream Audible lookup failed',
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
            tracked: z.boolean().optional(),
            trackedLibraryId: z.string().uuid().nullable().optional(),
            trackedAuthorHint: z.string().trim().max(300).nullable().optional(),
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
            tracked: z.boolean(),
            trackedLibraryId: z.string().uuid().nullable(),
            trackedAuthorHint: z.string().nullable(),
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
    502: {
      description: 'Upstream Audible lookup failed',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function registerSeriesBrowseRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
  router.openapi(listSeriesRoute, (c) => {
    const auth = c.get('auth');
    const { search, libraryId, compact, includeTracked } = c.req.valid('query');
    const omitDescriptions = compact === 'true';
    const wantTracked = includeTracked === 'true';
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

    const unmonitoredStamp = deps.db
      .select({
        count: sql<number>`count(*)`,
        maxCreatedAt: sql<string>`coalesce(max(${unmonitoredMissingBooks.createdAt}), '')`,
      })
      .from(unmonitoredMissingBooks)
      .get();
    const todayIso = new Date().toISOString().slice(0, 10);

    const etag = computeWeakEtag([
      'series-v3',
      todayIso,
      auth.userId,
      getAccessScopeEtagKey(auth),
      q,
      libraryId,
      omitDescriptions,
      wantTracked,
      seriesStamp?.count ?? 0,
      seriesStamp?.maxUpdatedAt ?? '',
      linkStamp?.count ?? 0,
      bookStamp?.count ?? 0,
      bookStamp?.maxUpdatedAt ?? '',
      progressStamp?.count ?? 0,
      progressStamp?.maxUpdatedAt ?? '',
      unmonitoredStamp?.count ?? 0,
      unmonitoredStamp?.maxCreatedAt ?? '',
    ]);
    c.header('ETag', etag);
    c.header('Cache-Control', 'private, no-cache');
    if (isNotModified(c.req.header('if-none-match'), etag)) {
      return c.body(null, 304);
    }

    if (scope.impossible) {
      return c.json({ items: [] }, 200);
    }

    const allSeries = deps.db
      .select({
        id: series.id,
        name: series.name,
        nameLower: series.nameLower,
        description: omitDescriptions ? sql<string | null>`null` : series.description,
        audibleMissingCount: series.audibleMissingCount,
        audibleMissingJson: series.audibleMissingJson,
        audibleCheckedAt: series.audibleCheckedAt,
        audibleCheckedRegion: series.audibleCheckedRegion,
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
    const bookJoinCond = and(
      eq(bookSeries.bookId, books.id),
      isNull(books.missingAt),
      ...scope.conditions
    );
    const searchTokens = tokenizeSearchQuery(q);
    const filteredSeries =
      searchTokens.length > 0
        ? allSeries.filter((s) => matchesAllSearchTokens(normalizeSearchText(s.name), searchTokens))
        : allSeries;
    const filteredSeriesIds = filteredSeries.map((s) => s.id);

    const links =
      searchTokens.length > 0
        ? filteredSeriesIds.length > 0
          ? queryInChunks(filteredSeriesIds, (chunk) =>
              deps.db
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
                .where(inArray(bookSeries.seriesId, chunk))
                .all()
            )
          : []
        : deps.db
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

    const finishedBookIds = new Set(
      deps.db
        .select({ bookId: progress.bookId })
        .from(progress)
        .where(and(eq(progress.userId, auth.userId), eq(progress.isFinished, true)))
        .all()
        .map((r) => r.bookId)
    );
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
    for (const s of filteredSeries) {
      const entries = bySeries.get(s.id) ?? [];
      if (entries.length === 0) {
        if (!wantTracked || !s.tracked) continue;
        if (!canAccessTrackedSeries(auth, s.trackedLibraryId, libraryId)) continue;
      }

      entries.sort((a, b) =>
        compareSeriesSequence(a.sequence, b.sequence, a.book.title, b.book.title)
      );

      let completedCount = 0;
      let totalDurationSec = 0;
      const previewBooks = entries.map(({ book, sequence }) => {
        const isFinished = finishedBookIds.has(book.id);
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

      const audibleMissingBooks = parseCachedAudibleMissingBooks(s.audibleMissingJson);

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
        audibleCheckedRegion: parseAudibleRegionOrNull(s.audibleCheckedRegion),
        audibleMissingBooks,
        ignoreMissingReleased: Boolean(s.ignoreMissingReleased),
        tracked: Boolean(s.tracked),
        trackedLibraryId: s.trackedLibraryId ?? null,
        trackedAuthorHint: s.trackedAuthorHint ?? null,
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

  // Register static series routes (/series/discover, /series/track, /series/batch/check-audible)
  // before parameterized /series/{id}.
  registerSeriesDiscoveryRoutes(router, deps);
  registerSeriesAudibleRoutes(router, deps);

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

    if (rows.length === 0) {
      const allowedEmptyTracked =
        Boolean(s.tracked) && canAccessTrackedSeries(auth, s.trackedLibraryId, libraryId);
      if (!allowedEmptyTracked && isContentRestricted(auth)) {
        return c.json({ error: 'Series not found' }, 404);
      }
    }

    rows.sort((a, b) => compareSeriesSequence(a.sequence, b.sequence, a.book.title, b.book.title));

    const relMap = loadBookRelationsMap(
      deps.db,
      rows.map((r) => r.book.id)
    );

    // COMPAT(android < 1.22.0): Older Android APKs expect playable audio tracks on
    // series detail books; omit 0-track ebook-only books for those clients.
    const androidVersion = extractAndroidAppVersion(
      c.req.header('user-agent'),
      c.req.header('x-app-version')
    );
    const legacyAndroidAudioOnly =
      androidVersion !== null && compareSemver(androidVersion, '1.22.0') < 0;
    const visibleRows = legacyAndroidAudioOnly
      ? rows.filter((r) => (relMap.get(r.book.id)?.trackCount ?? 0) > 0)
      : rows;

    const progressMap = getUserProgressMap(
      deps,
      auth.userId,
      visibleRows.map((r) => r.book.id)
    );
    const orgStatusMap =
      auth.role === 'admin' && visibleRows.length > 0
        ? evaluateBooksOrganizationStatus(
            deps.db,
            visibleRows.map((r) => r.book),
            relMap
          )
        : null;

    const seriesTrackOffsets = computeProgressTrackOffsets(
      deps.db,
      visibleRows.map(({ book }) => progressMap.get(book.id))
    );
    let completedCount = 0;
    let totalDurationSec = 0;
    const serializedBooks = visibleRows.map(({ book, sequence }) => {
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

    const audibleMissingBooks = parseCachedAudibleMissingBooks(s.audibleMissingJson);

    const unmonitoredKeys = loadUnmonitoredMissingKeySet(deps.db);
    const seriesTrackedBooks = loadAccessibleTrackedBooksForSeries(deps, auth, s.name, libraryId);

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
        audibleCheckedRegion: parseAudibleRegionOrNull(s.audibleCheckedRegion),
        audibleMissingBooks,
        ignoreMissingReleased: Boolean(s.ignoreMissingReleased),
        tracked: Boolean(s.tracked),
        trackedLibraryId: s.trackedLibraryId ?? null,
        trackedAuthorHint: s.trackedAuthorHint ?? null,
        bookCount: serializedBooks.length,
        completedCount,
        totalDurationSec,
        commonFolder,
        distinctFolders,
        books: serializedBooks,
        trackedBooks: seriesTrackedBooks,
      },
      200
    );
  });

  router.openapi(updateSeriesRoute, async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const existing = deps.db.select().from(series).where(eq(series.id, id)).get();
    if (!existing) return c.json({ error: 'Series not found' }, 404);

    const nextName = body.name !== undefined ? normalizeEntityTypography(body.name) : existing.name;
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
    const nextTracked = body.tracked !== undefined ? body.tracked : Boolean(existing.tracked);
    const nextTrackedLibraryId =
      body.trackedLibraryId !== undefined
        ? body.trackedLibraryId
        : (existing.trackedLibraryId ?? null);
    if (body.trackedLibraryId) {
      const lib = deps.db
        .select({ id: libraries.id })
        .from(libraries)
        .where(eq(libraries.id, body.trackedLibraryId))
        .get();
      if (!lib) {
        return c.json({ error: 'Library not found' }, 404);
      }
    }
    const nextTrackedAuthorHint =
      body.trackedAuthorHint !== undefined
        ? body.trackedAuthorHint?.trim() || null
        : (existing.trackedAuthorHint ?? null);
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
          tracked: nextTracked,
          trackedLibraryId: nextTrackedLibraryId,
          trackedAuthorHint: nextTrackedAuthorHint,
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

      syncSeriesTrackedBooks(deps.db, {
        matchSeriesNameLower: existing.nameLower,
        nextSeriesName: nextName !== existing.name ? nextName : undefined,
        nextLibraryId: nextTrackedLibraryId,
        updateLibraryId: body.trackedLibraryId !== undefined,
        nowIso,
      });
    });
    tx();

    await syncBookSidecars(deps, affectedBookIds);

    deps.events.emitLibraryUpdated('entity_updated');
    return c.json(
      {
        id,
        name: nextName,
        description: nextDesc,
        ignoreMissingReleased: nextIgnoreMissingReleased,
        tracked: nextTracked,
        trackedLibraryId: nextTrackedLibraryId,
        trackedAuthorHint: nextTrackedAuthorHint,
      },
      200
    );
  });

  router.openapi(deleteSeriesRoute, async (c) => {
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

      const trackedRows = deps.db
        .select({ id: trackedBooks.id, seriesName: trackedBooks.seriesName })
        .from(trackedBooks)
        .all();
      for (const row of trackedRows) {
        if (matchesTrackedSeriesName(row.seriesName, existing.name)) {
          deps.db.delete(trackedBooks).where(eq(trackedBooks.id, row.id)).run();
        }
      }

      if (affectedBookIds.length > 0) {
        const auth = c.get('auth');
        refreshBookSummaries(deps.db, affectedBookIds, undefined, {
          actor: auth ? { userId: auth.userId, username: auth.username } : null,
          summary: `Removed deleted series "${existing.name}"`,
        });
      }
    });
    tx();

    await syncBookSidecars(deps, affectedBookIds);

    const auth = c.get('auth');
    recordActivity(deps.db, {
      category: 'admin',
      action: 'series.delete',
      status: 'completed',
      summary: `Deleted series "${existing.name}"`,
      actorUserId: auth?.userId ?? null,
      actorUsername: auth?.username ?? null,
      targetType: 'series',
      targetId: id,
      targetLabel: existing.name,
      details: { affectedBookCount: affectedBookIds.length },
    });

    deps.events.emitLibraryUpdated('entity_updated');
    return c.json({ deleted: true as const, id, affectedBookCount: affectedBookIds.length }, 200);
  });
}

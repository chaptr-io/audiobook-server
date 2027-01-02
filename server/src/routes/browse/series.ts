import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { tolerateOptionalJsonBody } from '../../middleware/optional-json-body';
import {
  type Book,
  bookSeries,
  books,
  libraries,
  libraryFolders,
  progress,
  series,
  trackedBooks,
  unmonitoredMissingBooks,
} from '../../db/schema';
import {
  filterMissingAudibleSeriesBooks,
  inferPreferredLanguage,
  normalizeSeriesMatchKey,
  searchAudibleSeriesBooks,
} from '../../lib/audible';
import { getInboxConfig } from '../../lib/app-settings';
import { compareSemver, extractAndroidAppVersion } from '../../lib/android-client-version';
import { generateId } from '../../lib/crypto';
import { safeClientError } from '../../lib/error-response';
import { computeWeakEtag, isNotModified } from '../../lib/etag';
import { naturalCompare } from '../../lib/natural-sort';
import { queryInChunks } from '../../lib/sql-chunks';
import {
  matchesAllSearchTokens,
  normalizeSearchText,
  tokenizeSearchQuery,
} from '../../lib/text-search';
import {
  buildAccessibleBooksConditions,
  canAccessTrackedSeries,
  getAccessScopeEtagKey,
  isContentRestricted,
} from '../../lib/permissions';
import { computeProgressTrackOffsets } from '../../lib/progress-offset';
import { buildBookCoverUrl, serializeBookSummary } from '../../lib/serializers';
import {
  discoverSeriesFromProviders,
  SERIES_DISCOVERY_PROVIDERS,
  type SeriesDiscoveryProvider,
} from '../../lib/series-discovery';
import {
  persistDiscoveredTrackedBooks,
  resolveSeriesTrackedLibraryId,
  syncHardcoverTrackedBooksForSeries,
} from '../../lib/series-hardcover-sync';
import { resolveSeriesFolders } from '../../lib/series-folder';
import { recordActivity } from '../../services/activity-log';
import { applyAudibleSeriesRatingsToOwnedBooks } from '../../services/batch/runners/audible-jobs';
import { getUserHardcoverToken } from '../../services/hardcover-sync';
import {
  buildLibraryLookupContext,
  suggestLibraryForDiscovery,
} from '../../services/inbox/routing';
import { evaluateBooksOrganizationStatus } from '../../services/organizer';
import {
  compareSeriesSequence,
  loadBookRelationsMap,
  normalizeEntityTypography,
  refreshBookSummaries,
} from '../../services/relations';
import { syncBookSidecars } from '../../services/sidecar-sync';
import type { AppDependencies, HonoEnv } from '../../types';
import {
  AudibleRegionSchema,
  BatchJobSchema,
  DiscoverSeriesResponseSchema,
  ErrorSchema,
  SeriesAudibleMissingResponseSchema,
  SeriesDetailSchema,
  SeriesSummarySchema,
  TrackSeriesRequestSchema,
  TrackSeriesResponseSchema,
} from '../schemas';
import { countMonitoredReleasedMissingBooks, loadUnmonitoredMissingKeySet } from './shared';

function parseAudibleRegionOrNull(
  raw: string | null | undefined
): z.infer<typeof AudibleRegionSchema> | null {
  if (!raw) return null;
  const parsed = AudibleRegionSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
import {
  getUserProgressMap,
  parseCachedAudibleMissingBooks,
  idParam,
  libraryFilterQuery,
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

const discoverSeriesRoute = createRoute({
  method: 'get',
  path: '/series/discover',
  tags: ['Browse'],
  summary: 'Search external providers (Audible, Hardcover) for series to track (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      q: z.string().trim().min(1).max(300),
      region: AudibleRegionSchema.optional().default('us'),
      providers: z.string().trim().optional(),
    }),
  },
  responses: {
    200: {
      description: 'Discovered series candidates',
      content: { 'application/json': { schema: DiscoverSeriesResponseSchema } },
    },
    400: { description: 'Invalid query', content: { 'application/json': { schema: ErrorSchema } } },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const trackSeriesRoute = createRoute({
  method: 'post',
  path: '/series/track',
  tags: ['Browse'],
  summary:
    'Add or mark a series as tracked and check Audible for missing/upcoming books (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: TrackSeriesRequestSchema } },
    },
  },
  responses: {
    200: {
      description: 'Existing series marked as tracked',
      content: { 'application/json': { schema: TrackSeriesResponseSchema } },
    },
    201: {
      description: 'New tracked series created',
      content: { 'application/json': { schema: TrackSeriesResponseSchema } },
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
    404: {
      description: 'Library not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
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

const getSeriesAudibleMissingRoute = createRoute({
  method: 'get',
  path: '/series/{id}/audible-missing',
  tags: ['Browse'],
  summary: 'Look up missing books in a series on Audible (read-only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: idParam,
    query: z.object({
      region: AudibleRegionSchema.optional().default('us'),
      libraryId: z.string().uuid().optional(),
      edition: z.enum(['standard', 'dramatized']).optional(),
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
    502: {
      description: 'Upstream Audible lookup failed',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const refreshSeriesAudibleMissingRoute = createRoute({
  method: 'post',
  path: '/series/{id}/audible-missing/refresh',
  tags: ['Browse'],
  summary:
    'Look up and persist missing Audible books, ratings, and tracked books for a series (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: idParam,
    query: z.object({
      region: AudibleRegionSchema.optional().default('us'),
      libraryId: z.string().uuid().optional(),
      edition: z.enum(['standard', 'dramatized']).optional(),
    }),
  },
  responses: {
    200: {
      description: 'Missing books found and persisted on Audible',
      content: { 'application/json': { schema: SeriesAudibleMissingResponseSchema } },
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

const batchCheckSeriesAudibleRoute = createRoute({
  method: 'post',
  path: '/series/batch/check-audible',
  tags: ['Browse'],
  summary: 'Check all or unchecked series on Audible for missing released books (admin only)',
  security: [{ BearerAuth: [] }],
  middleware: [tolerateOptionalJsonBody] as const,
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

function syncSeriesTrackedBooks(
  db: AppDependencies['db'],
  params: {
    matchSeriesNameLower: string;
    nextSeriesName?: string;
    nextLibraryId?: string | null;
    updateLibraryId: boolean;
    nowIso: string;
  }
): void {
  if (!params.nextSeriesName && !params.updateLibraryId) return;
  const rows = db
    .select({
      id: trackedBooks.id,
      seriesName: trackedBooks.seriesName,
      libraryId: trackedBooks.libraryId,
    })
    .from(trackedBooks)
    .all();

  for (const row of rows) {
    if (!matchesTrackedSeriesName(row.seriesName, params.matchSeriesNameLower)) {
      continue;
    }
    const updates: Partial<typeof trackedBooks.$inferInsert> = {};
    if (params.nextSeriesName && row.seriesName !== params.nextSeriesName) {
      updates.seriesName = params.nextSeriesName;
    }
    if (params.updateLibraryId && (row.libraryId ?? null) !== (params.nextLibraryId ?? null)) {
      updates.libraryId = params.nextLibraryId ?? null;
    }
    if (Object.keys(updates).length > 0) {
      updates.updatedAt = params.nowIso;
      db.update(trackedBooks).set(updates).where(eq(trackedBooks.id, row.id)).run();
    }
  }
}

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

  router.openapi(discoverSeriesRoute, async (c) => {
    const auth = c.get('auth');
    if (auth.role !== 'admin') {
      return c.json({ error: 'Admin privileges required' }, 403);
    }
    const { q, region, providers: providersParam } = c.req.valid('query');
    const hardcoverToken = getUserHardcoverToken(deps.db, deps.config, auth.userId);
    const hasHardcover = Boolean(hardcoverToken);

    let requestedProviders: SeriesDiscoveryProvider[] = hasHardcover
      ? ['audible', 'hardcover']
      : ['audible'];
    if (providersParam) {
      const parsed = providersParam
        .split(',')
        .map((p) => p.trim().toLowerCase())
        .filter((p): p is SeriesDiscoveryProvider =>
          (SERIES_DISCOVERY_PROVIDERS as readonly string[]).includes(p)
        );
      if (parsed.length > 0) {
        requestedProviders = Array.from(new Set(parsed));
      }
    }

    const discovery = await discoverSeriesFromProviders({
      query: q,
      region,
      providers: requestedProviders,
      hardcoverToken,
      fetchFn: deps.fetchFn,
      signal: c.req.raw.signal,
    });

    const localSeriesRows = deps.db.select().from(series).all();
    const localBookCounts = new Map<string, number>();
    const activeLinks = deps.db
      .select({ seriesId: bookSeries.seriesId })
      .from(bookSeries)
      .innerJoin(
        books,
        and(eq(bookSeries.bookId, books.id), isNull(books.missingAt), isNull(books.trashedAt))
      )
      .all();
    for (const row of activeLinks) {
      localBookCounts.set(row.seriesId, (localBookCounts.get(row.seriesId) ?? 0) + 1);
    }
    const localByNameLower = new Map(localSeriesRows.map((row) => [row.nameLower, row]));
    const localByMatchKey = new Map<string, (typeof localSeriesRows)[number]>();
    for (const row of localSeriesRows) {
      const key = normalizeSeriesMatchKey(row.nameLower);
      if (key && !localByMatchKey.has(key)) {
        localByMatchKey.set(key, row);
      }
    }
    const lookupCtx = buildLibraryLookupContext(deps.db);
    const inboxConfig = getInboxConfig(deps.db, deps.config);

    const candidates = discovery.candidates.map((candidate) => {
      const normalizedLower = normalizeEntityTypography(candidate.name).toLowerCase();
      const matchKey = normalizeSeriesMatchKey(candidate.name);
      const existing =
        localByNameLower.get(normalizedLower) ??
        (matchKey ? localByMatchKey.get(matchKey) : undefined) ??
        null;
      const { publisher, ...publicCandidate } = candidate;
      const suggestion = suggestLibraryForDiscovery(lookupCtx, inboxConfig.routingRules, {
        title: candidate.name,
        series: candidate.name,
        authors: candidate.authors,
        narrators: candidate.narrators,
        publisher,
        genres: candidate.genres,
        tags: candidate.tags,
      });
      return {
        ...publicCandidate,
        existingSeriesId: existing?.id ?? null,
        existingBookCount: existing ? (localBookCounts.get(existing.id) ?? 0) : 0,
        existingTracked: Boolean(existing?.tracked),
        existingTrackedLibraryId: existing?.trackedLibraryId ?? null,
        suggestedLibraryId: suggestion?.libraryId ?? null,
        suggestionReason: suggestion?.reason ?? null,
        suggestionMatchType: suggestion?.matchType ?? null,
      };
    });

    return c.json(
      {
        query: q,
        region,
        hasHardcover,
        candidates,
        providerErrors: discovery.providerErrors,
      },
      200
    );
  });

  router.openapi(trackSeriesRoute, async (c) => {
    const auth = c.get('auth');
    if (auth.role !== 'admin') {
      return c.json({ error: 'Admin privileges required' }, 403);
    }
    const body = c.req.valid('json');
    const cleanName = normalizeEntityTypography(body.name);
    if (!cleanName) {
      return c.json({ error: 'Series name is required' }, 400);
    }
    const nameLower = cleanName.toLowerCase();
    const authorHint = body.authorHint?.trim() || null;
    const description = body.description?.trim() || null;
    const targetLibraryId = body.libraryId ?? null;
    const region = body.region ?? 'us';

    if (targetLibraryId) {
      const lib = deps.db
        .select({ id: libraries.id })
        .from(libraries)
        .where(eq(libraries.id, targetLibraryId))
        .get();
      if (!lib) {
        return c.json({ error: 'Library not found' }, 404);
      }
    }

    const nowIso = new Date().toISOString();
    const existing = deps.db.select().from(series).where(eq(series.nameLower, nameLower)).get();
    let created = false;
    let seriesId: string;

    if (existing) {
      seriesId = existing.id;
      deps.db
        .update(series)
        .set({
          tracked: true,
          trackedLibraryId: targetLibraryId ?? existing.trackedLibraryId ?? null,
          trackedAuthorHint: authorHint ?? existing.trackedAuthorHint ?? null,
          description: existing.description ?? description,
          updatedAt: nowIso,
        })
        .where(eq(series.id, existing.id))
        .run();
    } else {
      created = true;
      seriesId = generateId();
      deps.db
        .insert(series)
        .values({
          id: seriesId,
          name: cleanName,
          nameLower,
          description,
          tracked: true,
          trackedLibraryId: targetLibraryId,
          trackedAuthorHint: authorHint,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();
    }

    const syncedTrackedLibraryId = targetLibraryId ?? existing?.trackedLibraryId ?? null;
    if (syncedTrackedLibraryId !== null) {
      syncSeriesTrackedBooks(deps.db, {
        matchSeriesNameLower: nameLower,
        nextLibraryId: syncedTrackedLibraryId,
        updateLibraryId: true,
        nowIso,
      });
    }

    const ownedRows = deps.db
      .select({
        sequence: bookSeries.sequence,
        book: {
          id: books.id,
          libraryId: books.libraryId,
          title: books.title,
          asin: books.asin,
          author: books.author,
          language: books.language,
          rating: books.rating,
          dramatized: books.dramatized,
        },
      })
      .from(bookSeries)
      .innerJoin(
        books,
        and(eq(bookSeries.bookId, books.id), isNull(books.missingAt), isNull(books.trashedAt))
      )
      .where(eq(bookSeries.seriesId, seriesId))
      .all();

    let primaryAuthor = authorHint;
    if (!primaryAuthor && ownedRows.length > 0) {
      primaryAuthor = ownedRows[0]?.book.author?.split(',')[0]?.trim() || null;
    }
    const preferredLanguage = inferPreferredLanguage(
      ownedRows.map((r) => r.book.language),
      region
    );

    let audibleWarning: string | null = null;
    try {
      const audibleBooks = await searchAudibleSeriesBooks({
        seriesName: existing?.name ?? cleanName,
        author: primaryAuthor,
        region,
        language: preferredLanguage,
        fetchFn: deps.fetchFn,
        signal: AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(20_000)]),
      });
      const missing = filterMissingAudibleSeriesBooks(
        audibleBooks,
        ownedRows.map((r) => ({
          asin: r.book.asin,
          sequence: r.sequence,
          title: r.book.title,
        }))
      );
      const unmonitoredKeysForWrite = loadUnmonitoredMissingKeySet(deps.db);
      const releasedCount = countMonitoredReleasedMissingBooks(missing, unmonitoredKeysForWrite);
      const checkedAt = new Date().toISOString();

      if (ownedRows.length > 0) {
        const updatedRatingBookIds = new Set<string>();
        applyAudibleSeriesRatingsToOwnedBooks(
          deps.db,
          audibleBooks,
          ownedRows.map((r) => r.book),
          { updatedBookIds: updatedRatingBookIds }
        );
        if (updatedRatingBookIds.size > 0) {
          await syncBookSidecars(deps, Array.from(updatedRatingBookIds));
        }
      }

      deps.db
        .update(series)
        .set({
          audibleMissingCount: releasedCount,
          audibleMissingJson: JSON.stringify(missing),
          audibleCheckedAt: checkedAt,
          audibleCheckedRegion: region,
          updatedAt: checkedAt,
        })
        .where(eq(series.id, seriesId))
        .run();
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw err;
      }
      audibleWarning =
        err instanceof Error
          ? `Series tracked, but initial Audible check failed: ${err.message}`
          : 'Series tracked, but initial Audible check failed';
    }

    const finalRow = deps.db.select().from(series).where(eq(series.id, seriesId)).get();
    if (!finalRow) {
      return c.json({ error: 'Series not found' }, 404);
    }
    const audibleMissingBooks = parseCachedAudibleMissingBooks(finalRow.audibleMissingJson);

    // Persist any discovered books (e.g. Hardcover-only upcoming releases) that Audible
    // did not return and that are not already owned or tracked for this series.
    const ownedBookRefs = ownedRows.map((r) => ({
      asin: r.book.asin,
      sequence: r.sequence,
      title: r.book.title,
    }));
    if (body.discoveredBooks && body.discoveredBooks.length > 0) {
      persistDiscoveredTrackedBooks({
        db: deps.db,
        seriesName: finalRow.name,
        libraryId: finalRow.trackedLibraryId ?? targetLibraryId,
        region,
        ownedBooks: ownedBookRefs,
        audibleMissingBooks,
        discoveredBooks: body.discoveredBooks,
        nowIso,
      });
    } else {
      const hardcoverToken = getUserHardcoverToken(deps.db, deps.config, auth.userId);
      if (hardcoverToken) {
        await syncHardcoverTrackedBooksForSeries({
          db: deps.db,
          seriesName: finalRow.name,
          authorHint: primaryAuthor,
          libraryId: finalRow.trackedLibraryId ?? targetLibraryId,
          region,
          hardcoverToken,
          ownedBooks: ownedBookRefs,
          audibleMissingBooks,
          fetchFn: deps.fetchFn,
          signal: c.req.raw.signal,
          nowIso,
        });
      }
    }

    const unmonitoredKeys = loadUnmonitoredMissingKeySet(deps.db);
    const fullOwnedRows = deps.db
      .select({ sequence: bookSeries.sequence, book: books })
      .from(bookSeries)
      .innerJoin(
        books,
        and(eq(bookSeries.bookId, books.id), isNull(books.missingAt), isNull(books.trashedAt))
      )
      .where(eq(bookSeries.seriesId, seriesId))
      .all();
    fullOwnedRows.sort((a, b) =>
      compareSeriesSequence(a.sequence, b.sequence, a.book.title, b.book.title)
    );
    const progressMap = getUserProgressMap(
      deps,
      auth.userId,
      fullOwnedRows.map((r) => r.book.id)
    );
    const relMap = loadBookRelationsMap(
      deps.db,
      fullOwnedRows.map((r) => r.book.id)
    );
    let completedCount = 0;
    let totalDurationSec = 0;
    const serializedBooks = fullOwnedRows.map(({ book, sequence }) => {
      const p = progressMap.get(book.id);
      if (p?.isFinished) completedCount++;
      totalDurationSec += book.durationSec;
      return {
        ...serializeBookSummary(book, p, relMap.get(book.id)),
        sequence,
      };
    });
    const fallback = findBookOneFallbackDescription(fullOwnedRows);

    recordActivity(deps.db, {
      category: 'admin',
      action: created ? 'series.track' : 'series.track_existing',
      status: 'completed',
      summary: created
        ? `Added tracked series "${finalRow.name}"`
        : `Enabled tracking for series "${finalRow.name}"`,
      actorUserId: auth.userId,
      actorUsername: auth.username,
      targetType: 'series',
      targetId: finalRow.id,
      targetLabel: finalRow.name,
      details: {
        libraryId: finalRow.trackedLibraryId,
        authorHint: finalRow.trackedAuthorHint,
        region,
        audibleWarning,
      },
    });

    deps.events.emitLibraryUpdated('entity_updated');

    if (created) {
      c.header('Location', `/api/series/${finalRow.id}`);
    }
    return c.json(
      {
        series: {
          id: finalRow.id,
          name: finalRow.name,
          description: finalRow.description,
          fallbackDescription: fallback.description,
          fallbackDescriptionBookTitle: fallback.bookTitle,
          audibleMissingCount: audibleMissingBooks
            ? countMonitoredReleasedMissingBooks(audibleMissingBooks, unmonitoredKeys)
            : (finalRow.audibleMissingCount ?? null),
          audibleCheckedAt: finalRow.audibleCheckedAt ?? null,
          audibleCheckedRegion: parseAudibleRegionOrNull(finalRow.audibleCheckedRegion),
          audibleMissingBooks,
          ignoreMissingReleased: Boolean(finalRow.ignoreMissingReleased),
          tracked: Boolean(finalRow.tracked),
          trackedLibraryId: finalRow.trackedLibraryId ?? null,
          trackedAuthorHint: finalRow.trackedAuthorHint ?? null,
          bookCount: serializedBooks.length,
          completedCount,
          totalDurationSec,
          commonFolder: null,
          distinctFolders: [],
          books: serializedBooks,
        },
        created,
        audibleWarning,
      },
      created ? 201 : 200
    );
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

  const handleSeriesAudibleMissing = async (
    c: import('hono').Context<HonoEnv>,
    params: {
      id: string;
      region: z.infer<typeof AudibleRegionSchema>;
      libraryId?: string;
      edition?: 'standard' | 'dramatized';
      persist: boolean;
    }
  ) => {
    const auth = c.get('auth');
    const { id, region, libraryId, edition, persist } = params;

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
          libraryId: books.libraryId,
          title: books.title,
          asin: books.asin,
          author: books.author,
          language: books.language,
          rating: books.rating,
          dramatized: books.dramatized,
        },
      })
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

    // Pick the most common primary author among owned books in the series, falling back to trackedAuthorHint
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
    if (!primaryAuthor && s.trackedAuthorHint?.trim()) {
      primaryAuthor = s.trackedAuthorHint.trim();
    }

    const preferredLanguage = inferPreferredLanguage(
      rows.map((r) => r.book.language),
      region
    );

    const resolvedEdition: 'standard' | 'dramatized' =
      edition ??
      (rows.length > 0 && rows.every((r) => Boolean(r.book.dramatized))
        ? 'dramatized'
        : 'standard');

    const lookupSignal = AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(12_000)]);

    let audibleBooks;
    try {
      audibleBooks = await searchAudibleSeriesBooks({
        seriesName: s.name,
        author: primaryAuthor,
        region,
        language: preferredLanguage,
        edition: resolvedEdition,
        fetchFn: deps.fetchFn,
        signal: lookupSignal,
      });
    } catch (err) {
      return c.json(
        {
          error: safeClientError(err, 'Audible lookup failed', {
            logContext: 'series-audible-missing',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        502
      );
    }

    const editionOwnedRows = rows.filter(
      (r) => Boolean(r.book.dramatized) === (resolvedEdition === 'dramatized')
    );

    const missing = filterMissingAudibleSeriesBooks(
      audibleBooks,
      editionOwnedRows.map((r) => ({
        asin: r.book.asin,
        sequence: r.sequence,
        title: r.book.title,
      }))
    );

    if (persist && auth.role === 'admin') {
      const existingCached = parseCachedAudibleMissingBooks(s.audibleMissingJson) ?? [];
      const otherEditionCached = existingCached.filter(
        (item) => Boolean(item.dramatized) !== (resolvedEdition === 'dramatized')
      );
      const unmonitoredKeys = loadUnmonitoredMissingKeySet(deps.db);
      const now = new Date().toISOString();
      const updatedRatingBookIds = new Set<string>();
      applyAudibleSeriesRatingsToOwnedBooks(
        deps.db,
        audibleBooks,
        editionOwnedRows.map((r) => r.book),
        { updatedBookIds: updatedRatingBookIds }
      );
      if (updatedRatingBookIds.size > 0) {
        await syncBookSidecars(deps, Array.from(updatedRatingBookIds));
      }

      let cacheMissing = missing;
      let cacheOwnedRows = rows;
      if (libraryId) {
        const allSeriesOwnedRows = deps.db
          .select({
            book: books,
            sequence: bookSeries.sequence,
          })
          .from(bookSeries)
          .innerJoin(
            books,
            and(eq(bookSeries.bookId, books.id), isNull(books.missingAt), isNull(books.trashedAt))
          )
          .where(eq(bookSeries.seriesId, s.id))
          .all();
        cacheOwnedRows = allSeriesOwnedRows;
        const allEditionOwned = allSeriesOwnedRows.filter((r) =>
          resolvedEdition === 'dramatized' ? Boolean(r.book.dramatized) : !r.book.dramatized
        );
        cacheMissing = filterMissingAudibleSeriesBooks(
          audibleBooks,
          allEditionOwned.map((r) => ({
            asin: r.book.asin,
            sequence: r.sequence,
            title: r.book.title,
          }))
        );
      }
      const cacheMergedMissing = [...otherEditionCached, ...cacheMissing];
      const cacheReleasedCount = countMonitoredReleasedMissingBooks(
        cacheMergedMissing,
        unmonitoredKeys
      );

      deps.db
        .update(series)
        .set({
          audibleMissingCount: cacheReleasedCount,
          audibleMissingJson: JSON.stringify(cacheMergedMissing),
          audibleCheckedAt: now,
          audibleCheckedRegion: region,
          updatedAt: now,
        })
        .where(eq(series.id, s.id))
        .run();

      const hardcoverToken = getUserHardcoverToken(deps.db, deps.config, auth.userId);
      if (hardcoverToken) {
        await syncHardcoverTrackedBooksForSeries({
          db: deps.db,
          seriesName: s.name,
          authorHint: primaryAuthor,
          libraryId: resolveSeriesTrackedLibraryId(
            s.trackedLibraryId,
            cacheOwnedRows.map((r) => r.book.libraryId)
          ),
          region,
          hardcoverToken,
          ownedBooks: cacheOwnedRows.map((r) => ({
            asin: r.book.asin,
            sequence: r.sequence,
            title: r.book.title,
          })),
          audibleMissingBooks: cacheMergedMissing,
          fetchFn: deps.fetchFn,
          signal: lookupSignal,
          nowIso: now,
        });
      }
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
  };

  router.openapi(getSeriesAudibleMissingRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { region, libraryId, edition } = c.req.valid('query');
    return handleSeriesAudibleMissing(c, { id, region, libraryId, edition, persist: false });
  });

  router.openapi(refreshSeriesAudibleMissingRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { region, libraryId, edition } = c.req.valid('query');
    return handleSeriesAudibleMissing(c, { id, region, libraryId, edition, persist: true });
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
    for (const s of allSeries) {
      if (s.tracked && canAccessTrackedSeries(auth, s.trackedLibraryId, body.libraryId)) {
        activeSeriesIds.add(s.id);
      }
    }
    const targetIds = allSeries
      .filter((s) => activeSeriesIds.has(s.id))
      .filter((s) => (requestedSeriesIds ? requestedSeriesIds.has(s.id) : !s.ignoreMissingReleased))
      .filter((s) => !(onlyUnchecked && s.audibleCheckedAt && s.audibleCheckedRegion === region))
      .map((s) => s.id);

    if (targetIds.length === 0) {
      return c.json({ error: 'No series to check' }, 400);
    }

    const hardcoverToken = getUserHardcoverToken(deps.db, deps.config, auth.userId);
    const job = deps.batchJobs.startBatchCheckSeriesAudible(targetIds, {
      region,
      onlyUnchecked,
      hardcoverToken,
    });
    return c.json(job, 202);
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

  // ── Author Handlers ─────────────────────────────────────────────────────────
}

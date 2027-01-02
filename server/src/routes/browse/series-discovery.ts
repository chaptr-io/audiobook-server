import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, eq, isNull } from 'drizzle-orm';
import { type Book, bookSeries, books, libraries, series, trackedBooks } from '../../db/schema';
import { getInboxConfig } from '../../lib/app-settings';
import { normalizeSeriesMatchKey } from '../../lib/audible';
import { generateId } from '../../lib/crypto';
import { serializeBookSummary } from '../../lib/serializers';
import {
  discoverSeriesFromProviders,
  SERIES_DISCOVERY_PROVIDERS,
  type SeriesDiscoveryProvider,
} from '../../lib/series-discovery';
import {
  persistDiscoveredTrackedBooks,
  syncHardcoverTrackedBooksForSeries,
} from '../../lib/series-hardcover-sync';
import { recordActivity } from '../../services/activity-log';
import {
  checkSeriesAudibleMissing,
  countMonitoredReleasedMissingBooks,
  loadUnmonitoredMissingKeySet,
  parseCachedAudibleMissingBooks,
} from '../../services/audible-missing-check';
import { getUserHardcoverToken } from '../../services/hardcover-sync';
import {
  buildLibraryLookupContext,
  suggestLibraryForDiscovery,
} from '../../services/inbox/routing';
import {
  compareSeriesSequence,
  loadBookRelationsMap,
  normalizeEntityTypography,
} from '../../services/relations';
import type { AppDependencies, HonoEnv } from '../../types';
import {
  AudibleRegionSchema,
  DiscoverSeriesResponseSchema,
  ErrorSchema,
  TrackSeriesRequestSchema,
  TrackSeriesResponseSchema,
} from '../schemas';
import { getUserProgressMap, parseAudibleRegionOrNull } from './shared';
import { matchesTrackedSeriesName } from './tracked-books';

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

export function findBookOneFallbackDescription(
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

export function syncSeriesTrackedBooks(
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

export function registerSeriesDiscoveryRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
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
    let audibleWarning: string | null = null;
    try {
      const checkResult = await checkSeriesAudibleMissing(deps, {
        seriesRow: {
          id: seriesId,
          name: existing?.name ?? cleanName,
          audibleMissingJson: existing?.audibleMissingJson ?? null,
          trackedLibraryId: syncedTrackedLibraryId,
          trackedAuthorHint: authorHint ?? existing?.trackedAuthorHint ?? null,
        },
        ownedRows,
        region,
        authorHintOverride: authorHint,
        persist: true,
        updateOwnedRatings: true,
        hardcoverToken: null,
        signal: AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(20_000)]),
      });
      primaryAuthor = checkResult.primaryAuthor;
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
}

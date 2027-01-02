import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { authors, bookAuthors, bookSeries, books, series, trackedBooks } from '../../db/schema';
import {
  type AudibleRegion,
  isReleasedAudibleBook,
  normalizeSeriesMatchKey,
  parseSequenceSortValue,
} from '../../lib/audible';
import { normalizeAsinKey } from '../../lib/book-discovery';
import {
  buildAccessibleBooksConditions,
  canAccessBook,
  canAccessTrackedSeries,
  isContentRestricted,
} from '../../lib/permissions';
import {
  type DiscoveredSeriesBook,
  type DiscoveredSeriesCandidate,
  discoverSeriesFromProviders,
} from '../../lib/series-discovery';
import { parseCachedAudibleMissingBooks } from './shared';
import type { AppDependencies, HonoEnv } from '../../types';
import { AudibleRegionSchema, ErrorSchema, MissingSeriesDetailResponseSchema } from '../schemas';
import { loadUnmonitoredMissingKeySet } from './shared';

interface RawAuthorAudibleMissingItem {
  asin?: string;
  title?: string;
  authors?: string[];
  narrators?: string[];
  sequence?: string | null;
  seriesName?: string | null;
  coverUrl?: string | null;
  publishedDate?: string | null;
  audibleUrl?: string | null;
}

interface CachedSeriesDiscoveryEntry {
  candidate: DiscoveredSeriesCandidate | null;
  expiresAt: number;
}

const DISCOVERY_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const DISCOVERY_CACHE_MAX_ENTRIES = 250;
const discoveryCache = new Map<string, CachedSeriesDiscoveryEntry>();

export function clearMissingSeriesDiscoveryCache(): void {
  discoveryCache.clear();
}

function getCachedDiscovery(cacheKey: string): DiscoveredSeriesCandidate | null | undefined {
  const entry = discoveryCache.get(cacheKey);
  if (!entry) return undefined;
  if (Date.now() > entry.expiresAt) {
    discoveryCache.delete(cacheKey);
    return undefined;
  }
  discoveryCache.delete(cacheKey);
  discoveryCache.set(cacheKey, entry);
  return entry.candidate;
}

function setCachedDiscovery(cacheKey: string, candidate: DiscoveredSeriesCandidate | null): void {
  if (discoveryCache.size >= DISCOVERY_CACHE_MAX_ENTRIES) {
    const oldestKey = discoveryCache.keys().next().value;
    if (oldestKey !== undefined) {
      discoveryCache.delete(oldestKey);
    }
  }
  discoveryCache.set(cacheKey, {
    candidate,
    expiresAt: Date.now() + DISCOVERY_CACHE_TTL_MS,
  });
}

function parseAudibleMissingArray(raw: string | null): RawAuthorAudibleMissingItem[] {
  return parseCachedAudibleMissingBooks(raw, { includeSeriesName: true }) ?? [];
}

function dedupeStrings(values: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const trimmed = raw?.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function pickBestCandidate(
  candidates: DiscoveredSeriesCandidate[],
  targetKey: string,
  authorHint: string | null
): DiscoveredSeriesCandidate | null {
  if (candidates.length === 0) return null;
  const authorLower = authorHint?.trim().toLowerCase() ?? null;

  const exactMatches = candidates.filter((c) => normalizeSeriesMatchKey(c.name) === targetKey);
  const pool = exactMatches.length > 0 ? exactMatches : candidates;

  if (authorLower) {
    const authorMatch = pool.find((c) =>
      c.authors.some(
        (a) => a.toLowerCase().includes(authorLower) || authorLower.includes(a.toLowerCase())
      )
    );
    if (authorMatch) return authorMatch;
  }

  return pool[0] ?? null;
}

const getMissingSeriesDetailRoute = createRoute({
  method: 'get',
  path: '/missing-series/detail',
  tags: ['Browse'],
  summary: 'Get full detail for a missing series (not yet in library) by name',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      name: z.string().trim().min(1).max(300),
      author: z.string().trim().max(200).optional(),
      region: AudibleRegionSchema.optional().default('us'),
    }),
  },
  responses: {
    200: {
      description: 'Missing series detail',
      content: { 'application/json': { schema: MissingSeriesDetailResponseSchema } },
    },
    400: { description: 'Invalid query', content: { 'application/json': { schema: ErrorSchema } } },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
  },
});

export function registerMissingSeriesBrowseRoutes(
  router: OpenAPIHono<HonoEnv>,
  deps: AppDependencies
) {
  router.openapi(getMissingSeriesDetailRoute, async (c) => {
    const auth = c.get('auth');
    const { name: rawName, author: rawAuthor, region } = c.req.valid('query');
    const seriesName = rawName.trim();
    const authorHint = rawAuthor?.trim() || null;
    const targetKey = normalizeSeriesMatchKey(seriesName);
    const todayIso = new Date().toISOString().slice(0, 10);

    const scope = buildAccessibleBooksConditions(auth);
    const accessibleBookJoin = and(
      isNull(books.missingAt),
      isNull(books.trashedAt),
      ...scope.conditions
    );

    // 1. Check if a matching series already exists and is accessible
    const seriesLibraryRows = scope.impossible
      ? []
      : deps.db
          .select({ seriesId: bookSeries.seriesId, libraryId: books.libraryId })
          .from(bookSeries)
          .innerJoin(books, and(eq(bookSeries.bookId, books.id), accessibleBookJoin))
          .all();
    const accessibleAuthorIds =
      isContentRestricted(auth) && !scope.impossible
        ? new Set(
            deps.db
              .select({ authorId: bookAuthors.authorId })
              .from(bookAuthors)
              .innerJoin(books, and(eq(bookAuthors.bookId, books.id), accessibleBookJoin))
              .all()
              .map((r) => r.authorId)
          )
        : null;
    const librariesBySeriesId = new Map<string, string>();
    for (const row of seriesLibraryRows) {
      if (row.libraryId && !librariesBySeriesId.has(row.seriesId)) {
        librariesBySeriesId.set(row.seriesId, row.libraryId);
      }
    }

    const allSeries = deps.db
      .select({
        id: series.id,
        name: series.name,
        tracked: series.tracked,
        trackedLibraryId: series.trackedLibraryId,
      })
      .from(series)
      .all();

    let existingSeriesId: string | null = null;
    let existingSeriesLibraryId: string | null = null;
    for (const s of allSeries) {
      if (!targetKey || normalizeSeriesMatchKey(s.name) !== targetKey) continue;
      const libId = librariesBySeriesId.get(s.id) ?? null;
      const hasAccessibleBooks = libId !== null;
      const allowedEmptyTracked =
        Boolean(s.tracked) && canAccessTrackedSeries(auth, s.trackedLibraryId, undefined);
      if (!hasAccessibleBooks && !allowedEmptyTracked && isContentRestricted(auth)) {
        continue;
      }
      existingSeriesId = s.id;
      existingSeriesLibraryId = libId ?? s.trackedLibraryId ?? null;
      break;
    }

    // 2. Discover series metadata & books via Audible (with 24h LRU cache)
    const cacheKey = `${region}:${targetKey}:${authorHint?.toLowerCase() ?? ''}`;
    let candidate = getCachedDiscovery(cacheKey);
    if (candidate === undefined) {
      const query = authorHint ? `${seriesName} ${authorHint}` : seriesName;
      let shouldCache = true;
      try {
        const lookupSignal = AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(12_000)]);
        const result = await discoverSeriesFromProviders({
          query,
          region: region as AudibleRegion,
          providers: ['audible'],
          fetchFn: deps.fetchFn,
          signal: lookupSignal,
        });
        candidate = pickBestCandidate(result.candidates, targetKey, authorHint);
        if (!candidate && result.providerErrors.length > 0) {
          shouldCache = false;
        }
      } catch {
        candidate = null;
        shouldCache = false;
      }
      if (shouldCache) {
        setCachedDiscovery(cacheKey, candidate);
      }
    }

    // 3. Fallback / supplement from cached authors.audibleMissingJson
    const fallbackBooks: DiscoveredSeriesBook[] = [];
    if (!candidate || candidate.books.length === 0) {
      const authorRows = deps.db
        .select({
          id: authors.id,
          name: authors.name,
          audibleMissingJson: authors.audibleMissingJson,
        })
        .from(authors)
        .where(isNotNull(authors.audibleMissingJson))
        .all();

      const seenAsins = new Set<string>();
      for (const a of authorRows) {
        if (isContentRestricted(auth) && !accessibleAuthorIds?.has(a.id)) continue;
        const items = parseAudibleMissingArray(a.audibleMissingJson);
        for (const item of items) {
          if (!item.seriesName || normalizeSeriesMatchKey(item.seriesName) !== targetKey) continue;
          const asinKey = normalizeAsinKey(item.asin);
          if (asinKey && seenAsins.has(asinKey)) continue;
          if (asinKey) seenAsins.add(asinKey);
          const released = isReleasedAudibleBook(item.publishedDate ?? null, todayIso);
          fallbackBooks.push({
            title: item.title?.trim() || 'Untitled',
            sequence: item.sequence ?? null,
            publishedDate: item.publishedDate ?? null,
            coverUrl: item.coverUrl ?? null,
            asin: item.asin ?? null,
            audibleUrl: item.audibleUrl ?? null,
            hardcoverUrl: null,
            isUpcoming: !released,
            authors: item.authors?.length ? item.authors : [a.name],
            narrators: item.narrators ?? [],
            source: 'audible',
          });
        }
      }
      fallbackBooks.sort(
        (a, b) =>
          parseSequenceSortValue(a.sequence) - parseSequenceSortValue(b.sequence) ||
          a.title.localeCompare(b.title)
      );
    }

    const rawBooks = candidate?.books.length ? candidate.books : fallbackBooks;

    // 4. Cross-reference owned books, tracked books, unmonitored keys, and local authors
    const ownedBookRows = deps.db
      .select({
        id: books.id,
        asin: books.asin,
        libraryId: books.libraryId,
        explicit: books.explicit,
        missingAt: books.missingAt,
      })
      .from(books)
      .where(and(isNotNull(books.asin), isNull(books.missingAt), isNull(books.trashedAt)))
      .all();
    const ownedBookIdByAsin = new Map<string, string>();
    for (const b of ownedBookRows) {
      if (!canAccessBook(auth, b)) continue;
      const key = normalizeAsinKey(b.asin);
      if (key && !ownedBookIdByAsin.has(key)) {
        ownedBookIdByAsin.set(key, b.id);
      }
    }

    const trackedRows = deps.db
      .select({ id: trackedBooks.id, asin: trackedBooks.asin, libraryId: trackedBooks.libraryId })
      .from(trackedBooks)
      .where(isNotNull(trackedBooks.asin))
      .all();
    const trackedBookIdByAsin = new Map<string, string>();
    for (const tb of trackedRows) {
      if (!canAccessTrackedSeries(auth, tb.libraryId, undefined)) continue;
      const key = normalizeAsinKey(tb.asin);
      if (key && !trackedBookIdByAsin.has(key)) {
        trackedBookIdByAsin.set(key, tb.id);
      }
    }

    const unmonitoredKeys = loadUnmonitoredMissingKeySet(deps.db);

    const allAuthors = deps.db.select({ id: authors.id, name: authors.name }).from(authors).all();
    const authorIdByLower = new Map<string, string>();
    for (const a of allAuthors) {
      if (!isContentRestricted(auth) || accessibleAuthorIds?.has(a.id)) {
        authorIdByLower.set(a.name.trim().toLowerCase(), a.id);
      }
    }

    const authorNames = dedupeStrings([
      ...(candidate?.authors ?? []),
      ...rawBooks.flatMap((b) => b.authors),
      authorHint,
    ]);
    const matchedAuthors = authorNames.map((name) => ({
      id: authorIdByLower.get(name.toLowerCase()) ?? null,
      name,
    }));

    const narratorNames = dedupeStrings([
      ...(candidate?.narrators ?? []),
      ...rawBooks.flatMap((b) => b.narrators),
    ]);

    const coverUrls = dedupeStrings([
      ...(candidate?.coverUrls ?? []),
      ...rawBooks.map((b) => b.coverUrl),
    ]).slice(0, 4);

    const resolvedBooks = rawBooks.map((b) => {
      const asinKey = normalizeAsinKey(b.asin);
      const unmonitorKey = asinKey ? `asin:${asinKey}` : null;
      return {
        asin: b.asin,
        title: b.title,
        sequence: b.sequence,
        publishedDate: b.publishedDate,
        coverUrl: b.coverUrl,
        audibleUrl: b.audibleUrl,
        isUpcoming: b.isUpcoming,
        authors: b.authors,
        narrators: b.narrators,
        ownedBookId: asinKey ? (ownedBookIdByAsin.get(asinKey) ?? null) : null,
        trackedBookId: asinKey ? (trackedBookIdByAsin.get(asinKey) ?? null) : null,
        isUnmonitored: unmonitorKey ? unmonitoredKeys.has(unmonitorKey) : false,
        unmonitorKey,
      };
    });

    const releasedCount = resolvedBooks.filter((b) => !b.isUpcoming).length;
    const upcomingCount = resolvedBooks.length - releasedCount;

    return c.json(
      {
        name: candidate?.name ?? seriesName,
        existingSeriesId,
        existingSeriesLibraryId,
        primaryAuthor: candidate?.primaryAuthor ?? authorNames[0] ?? null,
        authors: matchedAuthors,
        narrators: narratorNames,
        description: candidate?.description ?? null,
        publisher: candidate?.publisher ?? null,
        genres: candidate?.genres ?? [],
        tags: candidate?.tags ?? [],
        coverUrls,
        bookCount: resolvedBooks.length,
        releasedCount,
        upcomingCount,
        region: region as AudibleRegion,
        books: resolvedBooks,
      },
      200
    );
  });
}

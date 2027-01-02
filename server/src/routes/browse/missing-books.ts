import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import {
  authors,
  bookAuthors,
  bookNarrators,
  bookSeries,
  books,
  libraries,
  narrators as narratorsTable,
  series,
  trackedBooks,
} from '../../db/schema';
import {
  type AudibleBookMatch,
  type AudibleRegion,
  buildAudibleProductUrl,
  fetchAudibleProductByAsin,
  fetchAudnexusByAsin,
  isReleasedAudibleBook,
  mergeAudnexusWithAudible,
  REGION_TLD,
} from '../../lib/audible';
import { normalizeAsinKey } from '../../lib/book-discovery';
import {
  buildAccessibleBooksConditions,
  canAccessBook,
  canAccessTrackedSeries,
  isContentRestricted,
} from '../../lib/permissions';
import type { AppDependencies, HonoEnv } from '../../types';
import { AudibleRegionSchema, ErrorSchema, MissingBookDetailResponseSchema } from '../schemas';
import { loadUnmonitoredMissingKeySet, parseCachedAudibleMissingBooks } from './shared';

interface RawAudibleMissingItem {
  asin?: string;
  title?: string;
  subtitle?: string | null;
  authors?: string[];
  narrators?: string[];
  sequence?: string | null;
  seriesName?: string | null;
  coverUrl?: string | null;
  publishedDate?: string | null;
  durationSec?: number | null;
  rating?: number | null;
  ratingCount?: number | null;
  region?: string | null;
  audibleUrl?: string | null;
}

interface EnrichedCacheEntry {
  match: AudibleBookMatch | null;
  expiresAt: number;
}

const ENRICHMENT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const ENRICHMENT_CACHE_MAX_ENTRIES = 500;
const enrichmentCache = new Map<string, EnrichedCacheEntry>();

export function clearMissingBookEnrichmentCache(): void {
  enrichmentCache.clear();
}

function getCachedEnrichment(cacheKey: string): AudibleBookMatch | null | undefined {
  const entry = enrichmentCache.get(cacheKey);
  if (!entry) return undefined;
  if (Date.now() > entry.expiresAt) {
    enrichmentCache.delete(cacheKey);
    return undefined;
  }
  // Refresh LRU order
  enrichmentCache.delete(cacheKey);
  enrichmentCache.set(cacheKey, entry);
  return entry.match;
}

function setCachedEnrichment(cacheKey: string, match: AudibleBookMatch | null): void {
  if (enrichmentCache.size >= ENRICHMENT_CACHE_MAX_ENTRIES) {
    const oldestKey = enrichmentCache.keys().next().value;
    if (oldestKey !== undefined) {
      enrichmentCache.delete(oldestKey);
    }
  }
  enrichmentCache.set(cacheKey, {
    match,
    expiresAt: Date.now() + ENRICHMENT_CACHE_TTL_MS,
  });
}

async function fetchEnrichedAudibleMetadata(
  asin: string,
  region: AudibleRegion,
  deps: AppDependencies,
  signal?: AbortSignal
): Promise<AudibleBookMatch | null> {
  const cacheKey = `${region}:${asin}`;
  const cached = getCachedEnrichment(cacheKey);
  if (cached !== undefined) return cached;

  const fetchFn = deps.fetchFn ?? fetch;
  const [audibleRes, audnexusRes] = await Promise.allSettled([
    fetchAudibleProductByAsin(asin, region, fetchFn, signal),
    fetchAudnexusByAsin(asin, region, fetchFn, signal),
  ]);

  const audible = audibleRes.status === 'fulfilled' ? audibleRes.value : null;
  const audnexus = audnexusRes.status === 'fulfilled' ? audnexusRes.value : null;
  const merged = audnexus ? mergeAudnexusWithAudible(audnexus, audible) : audible;

  if (merged) {
    setCachedEnrichment(cacheKey, merged);
  }
  return merged;
}

function parseAudibleMissingArray(raw: string | null | undefined): RawAudibleMissingItem[] {
  return parseCachedAudibleMissingBooks(raw, { includeSeriesName: true }) ?? [];
}

function parsePublishedYear(publishedDate: string | null | undefined): number | null {
  if (!publishedDate) return null;
  const match = publishedDate.trim().match(/^(\d{4})/);
  if (!match) return null;
  const parsed = Number.parseInt(match[1]!, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseRegion(
  raw: string | null | undefined,
  fallback: AudibleRegion = 'us'
): AudibleRegion {
  const parsed = AudibleRegionSchema.safeParse(raw);
  return parsed.success ? parsed.data : fallback;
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

const getMissingAudibleBookRoute = createRoute({
  method: 'get',
  path: '/missing-books/audible/{asin}',
  tags: ['Browse'],
  summary: 'Get full detail for a missing Audible book by ASIN (series or author missing)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      asin: z.string().trim().min(1).max(32),
    }),
    query: z.object({
      seriesId: z.string().uuid().optional(),
      authorId: z.string().uuid().optional(),
      region: AudibleRegionSchema.optional(),
    }),
  },
  responses: {
    200: {
      description: 'Missing Audible book detail',
      content: { 'application/json': { schema: MissingBookDetailResponseSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    404: { description: 'Not found', content: { 'application/json': { schema: ErrorSchema } } },
  },
});

const getMissingGapBookRoute = createRoute({
  method: 'get',
  path: '/missing-books/gap/{seriesId}/{sequence}',
  tags: ['Browse'],
  summary: 'Get detail for a local sequence-gap missing book placeholder',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      seriesId: z.string().uuid(),
      sequence: z.string().trim().min(1).max(32),
    }),
  },
  responses: {
    200: {
      description: 'Sequence-gap missing book detail',
      content: { 'application/json': { schema: MissingBookDetailResponseSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    404: { description: 'Not found', content: { 'application/json': { schema: ErrorSchema } } },
  },
});

function normalizeMissingAsinKey(raw: string | null | undefined): string {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed) return '';
  if (/^hc:/i.test(trimmed)) {
    return `hc:${trimmed.slice(3).trim()}`;
  }
  return normalizeAsinKey(trimmed) ?? '';
}

const AUDIBLE_ASIN_RE = /^[A-Z0-9]{10}$/;

export function registerMissingBookBrowseRoutes(
  router: OpenAPIHono<HonoEnv>,
  deps: AppDependencies
) {
  router.openapi(getMissingAudibleBookRoute, async (c) => {
    const auth = c.get('auth');
    const { asin: rawAsin } = c.req.valid('param');
    const {
      seriesId: preferredSeriesId,
      authorId: preferredAuthorId,
      region: requestedRegion,
    } = c.req.valid('query');
    const asinKey = normalizeMissingAsinKey(rawAsin);
    if (!asinKey) {
      return c.json({ error: 'Missing book not found' }, 404);
    }
    const isHardcoverSynthetic = asinKey.startsWith('hc:');

    const scope = buildAccessibleBooksConditions(auth);
    if (scope.impossible) {
      return c.json({ error: 'Missing book not found' }, 404);
    }
    const todayIso = new Date().toISOString().slice(0, 10);
    let matchedInaccessible = false;

    // 1. Check if this ASIN is already an accessible owned book (uses idx_books_asin / SQL filter)
    const ownedAsinMatches = deps.db
      .select({
        id: books.id,
        asin: books.asin,
        libraryId: books.libraryId,
        explicit: books.explicit,
        missingAt: books.missingAt,
      })
      .from(books)
      .where(
        and(
          isNotNull(books.asin),
          isNull(books.missingAt),
          isNull(books.trashedAt),
          sql`lower(trim(${books.asin})) = ${asinKey.toLowerCase()}`
        )
      )
      .all();
    const ownedHit = ownedAsinMatches.find((b) => canAccessBook(auth, b));
    if (!ownedHit && ownedAsinMatches.length > 0) {
      matchedInaccessible = true;
    }
    const ownedBookId = ownedHit?.id ?? null;

    // 2. Check if this ASIN matches an accessible tracked book
    const trackedAsinMatches = deps.db
      .select({ id: trackedBooks.id, asin: trackedBooks.asin, libraryId: trackedBooks.libraryId })
      .from(trackedBooks)
      .where(
        and(
          isNotNull(trackedBooks.asin),
          sql`lower(trim(${trackedBooks.asin})) = ${asinKey.toLowerCase()}`
        )
      )
      .all();
    const trackedHit = trackedAsinMatches.find((tb) =>
      canAccessTrackedSeries(auth, tb.libraryId, undefined)
    );
    if (!trackedHit && trackedAsinMatches.length > 0) {
      matchedInaccessible = true;
    }
    const trackedBookId = trackedHit?.id ?? null;

    // 3. Load accessible series book libraries map
    const accessibleBookJoin = and(
      isNull(books.missingAt),
      isNull(books.trashedAt),
      ...scope.conditions
    );
    const seriesLibraryRows = deps.db
      .select({ seriesId: bookSeries.seriesId, libraryId: books.libraryId })
      .from(bookSeries)
      .innerJoin(books, and(eq(bookSeries.bookId, books.id), accessibleBookJoin))
      .all();
    const librariesBySeriesId = new Map<string, Set<string>>();
    for (const row of seriesLibraryRows) {
      if (!row.libraryId) continue;
      let set = librariesBySeriesId.get(row.seriesId);
      if (!set) {
        set = new Set<string>();
        librariesBySeriesId.set(row.seriesId, set);
      }
      set.add(row.libraryId);
    }

    const libraryNameById = new Map(
      deps.db
        .select({ id: libraries.id, name: libraries.name })
        .from(libraries)
        .all()
        .map((l) => [l.id, l.name])
    );

    // 4. Scan series.audibleMissingJson for matching ASIN
    const seriesRows = deps.db
      .select({
        id: series.id,
        name: series.name,
        audibleMissingJson: series.audibleMissingJson,
        audibleCheckedRegion: series.audibleCheckedRegion,
        tracked: series.tracked,
        trackedLibraryId: series.trackedLibraryId,
      })
      .from(series)
      .where(isNotNull(series.audibleMissingJson))
      .all();

    let bestItem: RawAudibleMissingItem | null = null;
    let bestRegion: AudibleRegion | null = null;
    const matchedSeries: Array<{
      id: string | null;
      name: string;
      sequence: string | null;
      libraryId: string | null;
    }> = [];
    const matchedSeriesIds = new Set<string>();
    const matchedLibraryIds = new Set<string>();

    for (const s of seriesRows) {
      const items = parseAudibleMissingArray(s.audibleMissingJson);
      const hit = items.find((item) => normalizeMissingAsinKey(item.asin) === asinKey);
      if (!hit) continue;

      const seriesLibIds = librariesBySeriesId.get(s.id);
      const hasAccessibleBooks = Boolean(seriesLibIds && seriesLibIds.size > 0);
      const allowedEmptyTracked =
        Boolean(s.tracked) && canAccessTrackedSeries(auth, s.trackedLibraryId, undefined);
      if (!hasAccessibleBooks && !allowedEmptyTracked && isContentRestricted(auth)) {
        matchedInaccessible = true;
        continue;
      }

      const primaryLibId =
        seriesLibIds && seriesLibIds.size > 0
          ? Array.from(seriesLibIds)[0]!
          : (s.trackedLibraryId ?? null);
      if (seriesLibIds) {
        for (const libId of seriesLibIds) matchedLibraryIds.add(libId);
      } else if (s.trackedLibraryId) {
        matchedLibraryIds.add(s.trackedLibraryId);
      }

      matchedSeriesIds.add(s.id);
      matchedSeries.push({
        id: s.id,
        name: s.name,
        sequence: hit.sequence?.trim() || null,
        libraryId: primaryLibId,
      });

      if (!bestItem || s.id === preferredSeriesId) {
        bestItem = hit;
        bestRegion = parseRegion(hit.region ?? s.audibleCheckedRegion, requestedRegion ?? 'us');
      }
    }

    // 5. Scan authors.audibleMissingJson for matching ASIN
    const accessibleAuthorIds = new Set(
      deps.db
        .select({ authorId: bookAuthors.authorId })
        .from(bookAuthors)
        .innerJoin(books, and(eq(bookAuthors.bookId, books.id), accessibleBookJoin))
        .all()
        .map((r) => r.authorId)
    );

    const authorRows = deps.db
      .select({
        id: authors.id,
        name: authors.name,
        nameLower: authors.nameLower,
        audibleMissingJson: authors.audibleMissingJson,
        audibleCheckedRegion: authors.audibleCheckedRegion,
      })
      .from(authors)
      .all();

    const authorIdByLower = new Map<string, string>();
    for (const a of authorRows) {
      if (!isContentRestricted(auth) || accessibleAuthorIds.has(a.id)) {
        authorIdByLower.set(a.nameLower, a.id);
      }
    }

    let matchedFromAuthor = false;
    let authorMissingSeriesName: string | null = null;
    let authorMissingSequence: string | null = null;

    for (const a of authorRows) {
      if (!a.audibleMissingJson) continue;

      const items = parseAudibleMissingArray(a.audibleMissingJson);
      const hit = items.find((item) => normalizeMissingAsinKey(item.asin) === asinKey);
      if (!hit) continue;

      if (isContentRestricted(auth) && !accessibleAuthorIds.has(a.id)) {
        matchedInaccessible = true;
        continue;
      }

      matchedFromAuthor = true;
      if (!authorMissingSeriesName && hit.seriesName?.trim()) {
        authorMissingSeriesName = hit.seriesName.trim();
        authorMissingSequence = hit.sequence?.trim() || null;
      }
      if (!bestItem || a.id === preferredAuthorId) {
        bestItem = hit;
        bestRegion = parseRegion(hit.region ?? a.audibleCheckedRegion, requestedRegion ?? 'us');
      }
    }

    // 5b. Scan narrators.audibleMissingJson for matching ASIN
    const accessibleNarratorIds = isContentRestricted(auth)
      ? new Set(
          deps.db
            .select({ narratorId: bookNarrators.narratorId })
            .from(bookNarrators)
            .innerJoin(books, and(eq(bookNarrators.bookId, books.id), accessibleBookJoin))
            .all()
            .map((r) => r.narratorId)
        )
      : null;

    const narratorRows = deps.db
      .select({
        id: narratorsTable.id,
        audibleMissingJson: narratorsTable.audibleMissingJson,
        audibleCheckedRegion: narratorsTable.audibleCheckedRegion,
      })
      .from(narratorsTable)
      .where(isNotNull(narratorsTable.audibleMissingJson))
      .all();

    for (const nr of narratorRows) {
      if (!nr.audibleMissingJson) continue;
      const items = parseAudibleMissingArray(nr.audibleMissingJson);
      const hit = items.find((item) => normalizeMissingAsinKey(item.asin) === asinKey);
      if (!hit) continue;

      if (accessibleNarratorIds && !accessibleNarratorIds.has(nr.id)) {
        matchedInaccessible = true;
        continue;
      }

      if (!authorMissingSeriesName && hit.seriesName?.trim()) {
        authorMissingSeriesName = hit.seriesName.trim();
        authorMissingSequence = hit.sequence?.trim() || null;
      }
      if (!bestItem) {
        bestItem = hit;
        bestRegion = parseRegion(hit.region ?? nr.audibleCheckedRegion, requestedRegion ?? 'us');
      }
    }

    const hasLocalMatch = Boolean(bestItem || trackedBookId || ownedBookId);
    // Non-admin users may only enrich ASINs present in an accessible local record (prevents unthrottled outbound proxy)
    if (
      !hasLocalMatch &&
      (auth.role !== 'admin' ||
        matchedInaccessible ||
        isHardcoverSynthetic ||
        !AUDIBLE_ASIN_RE.test(asinKey))
    ) {
      return c.json({ error: 'Missing book not found' }, 404);
    }

    // Order preferred series first
    if (preferredSeriesId && matchedSeries.length > 1) {
      matchedSeries.sort((a, b) => {
        if (a.id === preferredSeriesId) return -1;
        if (b.id === preferredSeriesId) return 1;
        return a.name.localeCompare(b.name);
      });
    }

    // If matched only from author and has an untracked seriesName, include it as an unlinked series ref
    if (matchedSeries.length === 0 && authorMissingSeriesName) {
      matchedSeries.push({
        id: null,
        name: authorMissingSeriesName,
        sequence: authorMissingSequence,
        libraryId: null,
      });
    }

    const region: AudibleRegion = bestRegion ?? requestedRegion ?? 'us';

    // 6. Enrich on demand from Audible + Audnexus (cached in memory, graceful fallback).
    // Skip Audible lookup for synthetic Hardcover IDs (`hc:<id>`).
    const enriched = isHardcoverSynthetic
      ? null
      : await fetchEnrichedAudibleMetadata(asinKey, region, deps, c.req.raw.signal);

    if (!hasLocalMatch && !enriched) {
      return c.json({ error: 'Missing book not found' }, 404);
    }
    if (auth.role !== 'admin' && !auth.permissions.canAccessExplicit && enriched?.explicit) {
      return c.json({ error: 'Missing book not found' }, 404);
    }

    // Merge any additional series from Audible/Audnexus (e.g. a book belonging to both
    // "Maasverse" and "A Court of Thorns and Roses" where only one series exists locally)
    if (enriched?.seriesList && enriched.seriesList.length > 0) {
      const existingByLower = new Map<string, (typeof matchedSeries)[number]>();
      for (const s of matchedSeries) {
        existingByLower.set(s.name.trim().toLowerCase(), s);
      }
      for (const s of enriched.seriesList) {
        const trimmedName = s.name?.trim();
        if (!trimmedName) continue;
        const lower = trimmedName.toLowerCase();
        const existing = existingByLower.get(lower);
        if (existing) {
          if (!existing.sequence && s.sequence?.trim()) {
            existing.sequence = s.sequence.trim();
          }
        } else {
          const added = {
            id: null,
            name: trimmedName,
            sequence: s.sequence?.trim() || null,
            libraryId: null,
          };
          matchedSeries.push(added);
          existingByLower.set(lower, added);
        }
      }
    }

    const title = bestItem?.title?.trim() || enriched?.title?.trim() || asinKey;
    const subtitle = bestItem?.subtitle?.trim() || enriched?.subtitle?.trim() || null;
    const authorNames = dedupeStrings([...(bestItem?.authors ?? []), ...(enriched?.authors ?? [])]);
    const narrators = dedupeStrings([
      ...(bestItem?.narrators ?? []),
      ...(enriched?.narrators ?? []),
    ]);
    const publishedDate =
      bestItem?.publishedDate?.trim() || enriched?.publishedDate?.trim() || null;
    const publishedYear = parsePublishedYear(publishedDate) ?? enriched?.publishedYear ?? null;
    const durationSec =
      typeof bestItem?.durationSec === 'number' && bestItem.durationSec > 0
        ? bestItem.durationSec
        : (enriched?.durationSec ?? null);
    const coverUrl = enriched?.coverUrl ?? bestItem?.coverUrl ?? null;
    const rating =
      typeof bestItem?.rating === 'number' && bestItem.rating > 0
        ? bestItem.rating
        : (enriched?.rating ?? null);
    const ratingCount =
      typeof bestItem?.ratingCount === 'number' && bestItem.ratingCount > 0
        ? bestItem.ratingCount
        : (enriched?.ratingCount ?? null);
    const audibleUrl =
      bestItem?.audibleUrl?.trim() ||
      (isHardcoverSynthetic ? '' : buildAudibleProductUrl(asinKey, region));

    const unmonitoredKeys = loadUnmonitoredMissingKeySet(deps.db);
    const unmonitorKey = `asin:${asinKey}`;
    const isUnmonitored =
      unmonitoredKeys.has(unmonitorKey) ||
      (isHardcoverSynthetic && unmonitoredKeys.has(`asin:${asinKey.toUpperCase()}`));

    const origin: 'series' | 'author' | 'both' =
      matchedSeriesIds.size > 0 && matchedFromAuthor
        ? 'both'
        : matchedSeriesIds.size > 0
          ? 'series'
          : 'author';

    const resolvedLibraries = Array.from(matchedLibraryIds)
      .map((id) => ({ id, name: libraryNameById.get(id) ?? '' }))
      .filter((l) => l.name.length > 0)
      .sort((a, b) => a.name.localeCompare(b.name));

    const resolvedAuthors = authorNames.map((name) => ({
      id: authorIdByLower.get(name.toLowerCase()) ?? null,
      name,
    }));

    return c.json(
      {
        kind: 'audible' as const,
        asin: asinKey,
        isbn: enriched?.isbn ?? null,
        title,
        subtitle,
        authors: resolvedAuthors,
        narrators,
        series: matchedSeries,
        libraries: resolvedLibraries,
        description: enriched?.description ?? null,
        publisher: enriched?.publisher ?? null,
        language: enriched?.language ?? null,
        genres: enriched?.genres ?? [],
        publishedDate,
        publishedYear,
        durationSec,
        coverUrl,
        rating,
        ratingCount,
        region,
        audibleUrl,
        source: 'audible' as const,
        origin,
        isUpcoming: !isReleasedAudibleBook(publishedDate, todayIso),
        isUnmonitored,
        unmonitorKey,
        trackedBookId,
        ownedBookId,
      },
      200
    );
  });

  router.openapi(getMissingGapBookRoute, (c) => {
    const auth = c.get('auth');
    const { seriesId, sequence } = c.req.valid('param');
    const s = deps.db.select().from(series).where(eq(series.id, seriesId)).get();
    if (!s) {
      return c.json({ error: 'Series not found' }, 404);
    }

    const scope = buildAccessibleBooksConditions(auth);
    const accessibleBooks = scope.impossible
      ? []
      : deps.db
          .select({
            id: books.id,
            author: books.author,
            libraryId: books.libraryId,
          })
          .from(bookSeries)
          .innerJoin(
            books,
            and(
              eq(bookSeries.bookId, books.id),
              isNull(books.missingAt),
              isNull(books.trashedAt),
              ...scope.conditions
            )
          )
          .where(eq(bookSeries.seriesId, seriesId))
          .all();

    if (accessibleBooks.length === 0) {
      const allowedEmptyTracked =
        Boolean(s.tracked) && canAccessTrackedSeries(auth, s.trackedLibraryId, undefined);
      if (!allowedEmptyTracked && isContentRestricted(auth)) {
        return c.json({ error: 'Series not found' }, 404);
      }
    }

    const region = parseRegion(s.audibleCheckedRegion, 'us');
    const tld = REGION_TLD[region];
    const authorNames = dedupeStrings([
      ...accessibleBooks.map((b) => b.author),
      s.trackedAuthorHint,
    ]);
    const accessibleAuthorIds =
      isContentRestricted(auth) && !scope.impossible
        ? new Set(
            deps.db
              .select({ authorId: bookAuthors.authorId })
              .from(bookAuthors)
              .innerJoin(
                books,
                and(
                  eq(bookAuthors.bookId, books.id),
                  isNull(books.missingAt),
                  isNull(books.trashedAt),
                  ...scope.conditions
                )
              )
              .all()
              .map((r) => r.authorId)
          )
        : null;
    const authorRows = deps.db
      .select({ id: authors.id, nameLower: authors.nameLower })
      .from(authors)
      .all();
    const authorIdByLower = new Map<string, string>();
    for (const a of authorRows) {
      if (!isContentRestricted(auth) || accessibleAuthorIds?.has(a.id)) {
        authorIdByLower.set(a.nameLower, a.id);
      }
    }

    const libraryIds = new Set<string>();
    for (const b of accessibleBooks) {
      if (b.libraryId) libraryIds.add(b.libraryId);
    }
    if (libraryIds.size === 0 && s.trackedLibraryId) {
      libraryIds.add(s.trackedLibraryId);
    }
    const libraryNameById = new Map(
      deps.db
        .select({ id: libraries.id, name: libraries.name })
        .from(libraries)
        .all()
        .map((l) => [l.id, l.name])
    );
    const resolvedLibraries = Array.from(libraryIds)
      .map((id) => ({ id, name: libraryNameById.get(id) ?? '' }))
      .filter((l) => l.name.length > 0)
      .sort((a, b) => a.name.localeCompare(b.name));

    const cleanSeq = sequence.trim();
    const unmonitorKey = `series-gap:${s.id}:${cleanSeq}`;
    const unmonitoredKeys = loadUnmonitoredMissingKeySet(deps.db);
    const query = [s.name, `Book ${cleanSeq}`, authorNames[0]].filter(Boolean).join(' ');
    const audibleUrl = `https://www.audible.${tld}/search?keywords=${encodeURIComponent(query)}`;

    return c.json(
      {
        kind: 'gap' as const,
        asin: null,
        isbn: null,
        title: `Book #${cleanSeq}`,
        subtitle: null,
        authors: authorNames.map((name) => ({
          id: authorIdByLower.get(name.toLowerCase()) ?? null,
          name,
        })),
        narrators: [],
        series: [
          {
            id: s.id,
            name: s.name,
            sequence: cleanSeq,
            libraryId: resolvedLibraries[0]?.id ?? s.trackedLibraryId ?? null,
          },
        ],
        libraries: resolvedLibraries,
        description: null,
        publisher: null,
        language: null,
        genres: [],
        publishedDate: null,
        publishedYear: null,
        durationSec: null,
        coverUrl: null,
        rating: null,
        ratingCount: null,
        region,
        audibleUrl,
        source: 'gap' as const,
        origin: 'gap' as const,
        isUpcoming: false,
        isUnmonitored: unmonitoredKeys.has(unmonitorKey),
        unmonitorKey,
        trackedBookId: null,
        ownedBookId: null,
      },
      200
    );
  });
}

import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import type { AppConfig } from '../config';
import type { AppDatabase } from '../db';
import {
  authors,
  bookAuthors,
  bookNarrators,
  books,
  bookSeries,
  narrators,
  series,
  trackedBooks,
  unmonitoredMissingBooks,
} from '../db/schema';
import {
  AUDIBLE_REGIONS,
  type AudibleAuthorBookItem,
  type AudibleRegion,
  type AudibleSeriesBookItem,
  buildAudibleProductUrl,
  countReleasedMissingBooks,
  type FetchLike,
  filterMissingAudibleAuthorBooks,
  filterMissingAudibleSeriesBooks,
  inferPreferredLanguage,
  mergeHardcoverAuthorBooks,
  searchAudibleAuthorBooks,
  searchAudibleNarratorBooks,
  searchAudibleSeriesBooks,
} from '../lib/audible';
import { getSharedHardcoverClient } from '../lib/hardcover-pool';
import { canAccessTrackedSeries } from '../lib/permissions';
import type { AuthContext } from '../types';
import {
  resolveSeriesTrackedLibraryId,
  syncHardcoverTrackedBooksForSeries,
} from '../lib/series-hardcover-sync';
import { loadBookRelationsMap } from './relations';
import { syncBookSidecars } from './sidecar-sync';

const AUDIBLE_REGION_SET = new Set<string>(AUDIBLE_REGIONS);

export interface NormalizedCachedAudibleMissingBook {
  asin: string;
  title: string;
  subtitle: string | null;
  authors: string[];
  narrators: string[];
  sequence: string | null;
  coverUrl: string | null;
  publishedDate: string | null;
  durationSec: number | null;
  rating?: number | null;
  ratingCount?: number | null;
  dramatized?: boolean;
  region: AudibleRegion;
  audibleUrl: string;
}

export interface NormalizedCachedAuthorAudibleMissingBook extends NormalizedCachedAudibleMissingBook {
  seriesName: string | null;
  trackedBookId?: string | null;
}

/**
 * Parses and normalizes cached `audibleMissingJson` rows so older DB/synced rows
 * lacking newer fields (`narrators`, `audibleUrl`, or valid `region`) still satisfy
 * `AudibleSeriesMissingBookSchema` / `AudibleAuthorMissingBookSchema` at runtime.
 */
const MAX_PARSED_AUDIBLE_MISSING_CACHE = 2_000;
const parsedAudibleMissingCache = new Map<
  string,
  ReadonlyArray<NormalizedCachedAudibleMissingBook | NormalizedCachedAuthorAudibleMissingBook>
>();

export function parseCachedAudibleMissingBooks(
  raw: string | null | undefined,
  options: { includeSeriesName: true }
): NormalizedCachedAuthorAudibleMissingBook[] | null;
export function parseCachedAudibleMissingBooks(
  raw: string | null | undefined,
  options?: { includeSeriesName?: false }
): NormalizedCachedAudibleMissingBook[] | null;
export function parseCachedAudibleMissingBooks(
  raw: string | null | undefined,
  options?: { includeSeriesName?: boolean }
): Array<NormalizedCachedAudibleMissingBook | NormalizedCachedAuthorAudibleMissingBook> | null {
  if (!raw) return null;
  const includeSeriesName = Boolean(options?.includeSeriesName);
  const rawHash =
    typeof Bun !== 'undefined' && typeof Bun.hash === 'function'
      ? String(Bun.hash(raw))
      : `${raw.slice(0, 64)}:${raw.slice(-64)}`;
  const cacheKey = `${includeSeriesName ? '1' : '0'}:${raw.length}:${rawHash}`;
  const cached = parsedAudibleMissingCache.get(cacheKey);
  if (cached) {
    parsedAudibleMissingCache.delete(cacheKey);
    parsedAudibleMissingCache.set(cacheKey, cached);
    return cached.map((entry) => ({ ...entry }));
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;

  const out: Array<NormalizedCachedAudibleMissingBook | NormalizedCachedAuthorAudibleMissingBook> =
    [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const asin = typeof rec.asin === 'string' ? rec.asin : '';
    const title = typeof rec.title === 'string' ? rec.title : '';
    if (!asin || !title) continue;
    const rawRegion = typeof rec.region === 'string' ? rec.region.toLowerCase() : 'us';
    const region: AudibleRegion = AUDIBLE_REGION_SET.has(rawRegion)
      ? (rawRegion as AudibleRegion)
      : 'us';
    const authorsList = Array.isArray(rec.authors)
      ? rec.authors.filter((a): a is string => typeof a === 'string')
      : [];
    const narratorsList = Array.isArray(rec.narrators)
      ? rec.narrators.filter((n): n is string => typeof n === 'string')
      : [];
    const rawAudibleUrl = typeof rec.audibleUrl === 'string' ? rec.audibleUrl.trim() : '';
    const audibleUrl =
      rawAudibleUrl.length > 0 && /^https?:\/\//i.test(rawAudibleUrl)
        ? rawAudibleUrl
        : buildAudibleProductUrl(asin, region);
    const rawCoverUrl = typeof rec.coverUrl === 'string' ? rec.coverUrl.trim() : '';
    const coverUrl =
      rawCoverUrl.length > 0 && /^https?:\/\//i.test(rawCoverUrl) ? rawCoverUrl : null;
    const base: NormalizedCachedAudibleMissingBook = {
      asin,
      title,
      subtitle: typeof rec.subtitle === 'string' ? rec.subtitle : null,
      authors: authorsList,
      narrators: narratorsList,
      sequence: typeof rec.sequence === 'string' ? rec.sequence : null,
      coverUrl,
      publishedDate: typeof rec.publishedDate === 'string' ? rec.publishedDate : null,
      durationSec:
        typeof rec.durationSec === 'number' &&
        Number.isFinite(rec.durationSec) &&
        rec.durationSec >= 0
          ? rec.durationSec
          : null,
      ...(rec.rating !== undefined
        ? {
            rating:
              typeof rec.rating === 'number' && Number.isFinite(rec.rating) ? rec.rating : null,
          }
        : {}),
      ...(rec.ratingCount !== undefined
        ? {
            ratingCount:
              typeof rec.ratingCount === 'number' && Number.isFinite(rec.ratingCount)
                ? Math.max(0, Math.round(rec.ratingCount))
                : null,
          }
        : {}),
      ...(typeof rec.dramatized === 'boolean' ? { dramatized: rec.dramatized } : {}),
      region,
      audibleUrl,
    };
    if (includeSeriesName) {
      out.push({
        ...base,
        seriesName: typeof rec.seriesName === 'string' ? rec.seriesName : null,
        ...(rec.trackedBookId !== undefined
          ? { trackedBookId: typeof rec.trackedBookId === 'string' ? rec.trackedBookId : null }
          : {}),
      });
    } else {
      out.push(base);
    }
  }
  if (parsedAudibleMissingCache.size >= MAX_PARSED_AUDIBLE_MISSING_CACHE) {
    const oldestKey = parsedAudibleMissingCache.keys().next().value;
    if (oldestKey !== undefined) parsedAudibleMissingCache.delete(oldestKey);
  }
  parsedAudibleMissingCache.set(cacheKey, out);
  return out.map((entry) => ({ ...entry }));
}

function normalizeUnmonitoredKey(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.toLowerCase().startsWith('asin:')) {
    const val = trimmed.slice(5).trim();
    return val.toLowerCase().startsWith('hc:')
      ? `asin:hc:${val.slice(3).trim()}`
      : `asin:${val.toUpperCase()}`;
  }
  return trimmed;
}

export function loadUnmonitoredMissingKeySet(db: AppDatabase): Set<string> {
  const rows = db.select({ key: unmonitoredMissingBooks.key }).from(unmonitoredMissingBooks).all();
  const keys = new Set<string>();
  for (const r of rows) {
    keys.add(r.key);
    keys.add(normalizeUnmonitoredKey(r.key));
  }
  return keys;
}

export function countMonitoredReleasedMissingBooks(
  items: ReadonlyArray<{ asin?: string | null; publishedDate: string | null }>,
  unmonitoredKeys: ReadonlySet<string>,
  todayIso?: string
): number {
  const filtered =
    unmonitoredKeys.size === 0
      ? items
      : items.filter((item) => {
          if (!item.asin) return true;
          const normKey = normalizeUnmonitoredKey(`asin:${item.asin}`);
          return !unmonitoredKeys.has(`asin:${item.asin}`) && !unmonitoredKeys.has(normKey);
        });
  return todayIso
    ? countReleasedMissingBooks(filtered, todayIso)
    : countReleasedMissingBooks(filtered);
}

export function applyAudibleSeriesRatingsToOwnedBooks(
  db: AppDatabase,
  audibleBooks: ReadonlyArray<{
    asin?: string | null;
    rating?: number | null;
    ratingCount?: number | null;
  }>,
  ownedBooks: ReadonlyArray<{ id: string; asin?: string | null; rating?: number | null }>,
  options: { onlyMissing?: boolean; updatedBookIds?: Set<string> } = {}
): number {
  const byAsin = new Map<string, { rating: number; ratingCount: number | null }>();
  for (const item of audibleBooks) {
    const asin = item.asin?.trim().toUpperCase();
    if (!asin || item.rating == null || item.rating <= 0) continue;
    if (!byAsin.has(asin)) {
      byAsin.set(asin, { rating: item.rating, ratingCount: item.ratingCount ?? null });
    }
  }
  if (byAsin.size === 0) return 0;

  let updated = 0;
  const now = new Date().toISOString();
  for (const book of ownedBooks) {
    if (options.onlyMissing && book.rating != null && book.rating > 0) continue;
    const asin = book.asin?.trim().toUpperCase();
    if (!asin) continue;
    const match = byAsin.get(asin);
    if (!match) continue;
    db.update(books)
      .set({
        rating: match.rating,
        ratingCount: match.ratingCount,
        ratingSource: 'audible',
        ratingCheckedAt: now,
        updatedAt: now,
      })
      .where(eq(books.id, book.id))
      .run();
    if (options.updatedBookIds instanceof Set) {
      options.updatedBookIds.add(book.id);
    }
    updated++;
  }
  return updated;
}

export function selectSeriesPrimaryAuthor(
  ownedAuthors: ReadonlyArray<string | null | undefined>,
  trackedAuthorHint?: string | null
): string | null {
  const authorCounts = new Map<string, number>();
  for (const rawAuthor of ownedAuthors) {
    const a = rawAuthor?.split(',')[0]?.trim();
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
  if (!primaryAuthor && trackedAuthorHint?.trim()) {
    primaryAuthor = trackedAuthorHint.trim();
  }
  return primaryAuthor;
}

export function attachTrackedBookIdsByAsin<T extends { asin: string }>(
  db: AppDatabase,
  items: T[],
  auth: AuthContext,
  libraryId?: string
): Array<T & { trackedBookId?: string | null }> {
  if (items.length === 0) return items;
  const trackedRows = db
    .select({
      id: trackedBooks.id,
      asin: trackedBooks.asin,
      libraryId: trackedBooks.libraryId,
    })
    .from(trackedBooks)
    .where(isNotNull(trackedBooks.asin))
    .all();
  const trackedBookIdByAsin = new Map<string, string>();
  for (const row of trackedRows) {
    if (!row.asin || !canAccessTrackedSeries(auth, row.libraryId, libraryId)) continue;
    trackedBookIdByAsin.set(row.asin.trim().toUpperCase(), row.id);
  }
  return items.map((item) => {
    const trackedBookId = trackedBookIdByAsin.get(item.asin.trim().toUpperCase()) ?? null;
    return trackedBookId ? { ...item, trackedBookId } : item;
  });
}

export interface AudibleMissingCheckDeps {
  db: AppDatabase;
  config: AppConfig;
  fetchFn?: FetchLike;
}

export interface SeriesOwnedCheckRow {
  sequence: string | null;
  book: {
    id: string;
    libraryId: string | null;
    title: string;
    asin: string | null;
    author: string | null;
    language: string | null;
    rating: number | null;
    dramatized: boolean | null;
  };
}

export interface CheckSeriesAudibleMissingParams {
  seriesRow: {
    id: string;
    name: string;
    audibleMissingJson: string | null;
    trackedLibraryId: string | null;
    trackedAuthorHint: string | null;
  };
  ownedRows: SeriesOwnedCheckRow[];
  region: AudibleRegion;
  edition?: 'standard' | 'dramatized';
  authorHintOverride?: string | null;
  libraryId?: string;
  persist: boolean;
  updateOwnedRatings?: boolean;
  onlyMissingRatings?: boolean;
  updatedRatingBookIds?: Set<string>;
  hardcoverToken?: string | null;
  signal: AbortSignal;
}

export interface CheckSeriesAudibleMissingResult {
  audibleBooks: AudibleSeriesBookItem[];
  missing: AudibleSeriesBookItem[];
  cacheMergedMissing: Array<NormalizedCachedAudibleMissingBook | AudibleSeriesBookItem>;
  releasedCount: number;
  ratingsUpdated: number;
  hardcoverAdded: number;
  primaryAuthor: string | null;
  resolvedEdition: 'standard' | 'dramatized';
  checkedAt: string | null;
}

export async function checkSeriesAudibleMissing(
  deps: AudibleMissingCheckDeps,
  params: CheckSeriesAudibleMissingParams
): Promise<CheckSeriesAudibleMissingResult> {
  const {
    seriesRow,
    ownedRows,
    region,
    edition,
    authorHintOverride,
    libraryId,
    persist,
    updateOwnedRatings = true,
    onlyMissingRatings = false,
    updatedRatingBookIds,
    hardcoverToken,
    signal,
  } = params;

  const primaryAuthor =
    authorHintOverride?.trim() ||
    selectSeriesPrimaryAuthor(
      ownedRows.map((r) => r.book.author),
      seriesRow.trackedAuthorHint
    );

  const preferredLanguage = inferPreferredLanguage(
    ownedRows.map((r) => r.book.language),
    region
  );

  const resolvedEdition: 'standard' | 'dramatized' =
    edition ??
    (ownedRows.length > 0 && ownedRows.every((r) => Boolean(r.book.dramatized))
      ? 'dramatized'
      : 'standard');

  const audibleBooks = await searchAudibleSeriesBooks({
    seriesName: seriesRow.name,
    author: primaryAuthor,
    region,
    language: preferredLanguage,
    edition: resolvedEdition,
    fetchFn: deps.fetchFn,
    signal,
  });

  const editionOwnedRows = ownedRows.filter(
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

  const unmonitoredKeys = loadUnmonitoredMissingKeySet(deps.db);
  let cacheMergedMissing: Array<NormalizedCachedAudibleMissingBook | AudibleSeriesBookItem> =
    missing;
  let releasedCount = countMonitoredReleasedMissingBooks(missing, unmonitoredKeys);
  let ratingsUpdated = 0;
  let hardcoverAdded = 0;
  let checkedAt: string | null = null;

  if (persist) {
    checkedAt = new Date().toISOString();
    const existingCached = parseCachedAudibleMissingBooks(seriesRow.audibleMissingJson) ?? [];
    const otherEditionCached = existingCached.filter(
      (item) => Boolean(item.dramatized) !== (resolvedEdition === 'dramatized')
    );

    if (updateOwnedRatings && editionOwnedRows.length > 0) {
      const localUpdatedIds = new Set<string>();
      ratingsUpdated = applyAudibleSeriesRatingsToOwnedBooks(
        deps.db,
        audibleBooks,
        editionOwnedRows.map((r) => r.book),
        {
          onlyMissing: onlyMissingRatings,
          updatedBookIds: localUpdatedIds,
        }
      );
      if (localUpdatedIds.size > 0) {
        if (updatedRatingBookIds) {
          for (const bid of localUpdatedIds) updatedRatingBookIds.add(bid);
        }
        await syncBookSidecars(deps, Array.from(localUpdatedIds));
      }
    }

    let cacheMissing = missing;
    let cacheOwnedRows: ReadonlyArray<SeriesOwnedCheckRow> = ownedRows;
    if (libraryId) {
      const allSeriesOwnedRows = deps.db
        .select({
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
          sequence: bookSeries.sequence,
        })
        .from(bookSeries)
        .innerJoin(
          books,
          and(eq(bookSeries.bookId, books.id), isNull(books.missingAt), isNull(books.trashedAt))
        )
        .where(eq(bookSeries.seriesId, seriesRow.id))
        .all();
      cacheOwnedRows = allSeriesOwnedRows;
      const allEditionOwned = allSeriesOwnedRows.filter(
        (r) => Boolean(r.book.dramatized) === (resolvedEdition === 'dramatized')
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

    cacheMergedMissing = [...otherEditionCached, ...cacheMissing];
    releasedCount = countMonitoredReleasedMissingBooks(cacheMergedMissing, unmonitoredKeys);

    deps.db
      .update(series)
      .set({
        audibleMissingCount: releasedCount,
        audibleMissingJson: JSON.stringify(cacheMergedMissing),
        audibleCheckedAt: checkedAt,
        audibleCheckedRegion: region,
        updatedAt: checkedAt,
      })
      .where(eq(series.id, seriesRow.id))
      .run();

    if (hardcoverToken) {
      hardcoverAdded = await syncHardcoverTrackedBooksForSeries({
        db: deps.db,
        seriesName: seriesRow.name,
        authorHint: primaryAuthor,
        libraryId: resolveSeriesTrackedLibraryId(
          seriesRow.trackedLibraryId,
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
        signal,
        nowIso: checkedAt,
      });
    }
  }

  return {
    audibleBooks,
    missing,
    cacheMergedMissing,
    releasedCount,
    ratingsUpdated,
    hardcoverAdded,
    primaryAuthor,
    resolvedEdition,
    checkedAt,
  };
}

export interface EntityOwnedBookRow {
  id: string;
  title: string;
  asin: string | null;
  language: string | null;
}

export interface CheckAuthorAudibleMissingParams {
  authorRow: { id: string; name: string };
  ownedRows: EntityOwnedBookRow[];
  region: AudibleRegion;
  libraryId?: string;
  persist: boolean;
  hardcoverToken?: string | null;
  signal: AbortSignal;
}

export async function checkAuthorAudibleMissing(
  deps: AudibleMissingCheckDeps,
  params: CheckAuthorAudibleMissingParams
): Promise<{
  audibleBooks: AudibleAuthorBookItem[];
  missing: ReturnType<typeof filterMissingAudibleAuthorBooks>;
  releasedCount: number;
  cacheReleasedCount: number;
  checkedAt: string;
}> {
  const { authorRow, ownedRows, region, libraryId, persist, hardcoverToken, signal } = params;

  const relMap = loadBookRelationsMap(
    deps.db,
    ownedRows.map((b) => b.id)
  );
  const preferredLanguage = inferPreferredLanguage(
    ownedRows.map((b) => b.language),
    region
  );

  const hardcoverPromise = hardcoverToken
    ? getSharedHardcoverClient(hardcoverToken, deps.fetchFn)
        .searchAuthorBooks(authorRow.name, signal)
        .catch(() => [])
    : Promise.resolve([]);

  const audibleBooks = await searchAudibleAuthorBooks({
    authorName: authorRow.name,
    region,
    language: preferredLanguage,
    fetchFn: deps.fetchFn,
    signal,
  });

  const hardcoverBooks = await hardcoverPromise;
  const combinedBooks = mergeHardcoverAuthorBooks(audibleBooks, hardcoverBooks, region);

  const ownedForFilter = ownedRows.map((b) => ({
    asin: b.asin,
    title: b.title,
    series: (relMap.get(b.id)?.seriesList ?? []).map((s) => ({
      name: s.name,
      sequence: s.sequence,
    })),
  }));

  const missing = filterMissingAudibleAuthorBooks(combinedBooks, ownedForFilter);
  const unmonitoredKeys = loadUnmonitoredMissingKeySet(deps.db);
  const releasedCount = countMonitoredReleasedMissingBooks(missing, unmonitoredKeys);
  const checkedAt = new Date().toISOString();
  let cacheReleasedCount = releasedCount;

  if (persist) {
    let cacheMissing = missing;
    if (libraryId) {
      const allOwnedRows = deps.db
        .select({ book: books })
        .from(bookAuthors)
        .innerJoin(
          books,
          and(eq(bookAuthors.bookId, books.id), isNull(books.missingAt), isNull(books.trashedAt))
        )
        .where(eq(bookAuthors.authorId, authorRow.id))
        .all()
        .map((r) => r.book);
      const allRelMap = loadBookRelationsMap(
        deps.db,
        allOwnedRows.map((b) => b.id)
      );
      const allOwnedForFilter = allOwnedRows.map((b) => ({
        asin: b.asin,
        title: b.title,
        series: (allRelMap.get(b.id)?.seriesList ?? []).map((s) => ({
          name: s.name,
          sequence: s.sequence,
        })),
      }));
      cacheMissing = filterMissingAudibleAuthorBooks(combinedBooks, allOwnedForFilter);
      cacheReleasedCount = countMonitoredReleasedMissingBooks(cacheMissing, unmonitoredKeys);
    }

    deps.db
      .update(authors)
      .set({
        audibleMissingCount: cacheReleasedCount,
        audibleMissingJson: JSON.stringify(cacheMissing),
        audibleCheckedAt: checkedAt,
        audibleCheckedRegion: region,
        updatedAt: checkedAt,
      })
      .where(eq(authors.id, authorRow.id))
      .run();
  }

  return {
    audibleBooks,
    missing,
    releasedCount,
    cacheReleasedCount,
    checkedAt,
  };
}

export interface CheckNarratorAudibleMissingParams {
  narratorRow: { id: string; name: string };
  ownedRows: EntityOwnedBookRow[];
  accessibleAsinRows: ReadonlyArray<{ id: string; asin: string | null }>;
  region: AudibleRegion;
  includeHardcover: boolean;
  hardcoverToken?: string | null;
  libraryId?: string;
  persist: boolean;
  signal: AbortSignal;
}

export async function checkNarratorAudibleMissing(
  deps: AudibleMissingCheckDeps,
  params: CheckNarratorAudibleMissingParams
): Promise<{
  audibleBooks: AudibleAuthorBookItem[];
  missing: ReturnType<typeof filterMissingAudibleAuthorBooks>;
  usedHardcover: boolean;
  missingCount: number;
  upcomingCount: number;
  cacheReleasedCount: number;
  checkedAt: string;
}> {
  const {
    narratorRow,
    ownedRows,
    accessibleAsinRows,
    region,
    includeHardcover,
    hardcoverToken,
    libraryId,
    persist,
    signal,
  } = params;

  const preferredLanguage = inferPreferredLanguage(
    ownedRows.map((b) => b.language),
    region
  );

  const effectiveHardcoverToken = includeHardcover ? (hardcoverToken ?? null) : null;
  const usedHardcover = Boolean(includeHardcover && effectiveHardcoverToken);
  const hardcoverPromise = effectiveHardcoverToken
    ? getSharedHardcoverClient(effectiveHardcoverToken, deps.fetchFn)
        .searchNarratorBooks(narratorRow.name, signal)
        .catch(() => [])
    : Promise.resolve([]);

  const audibleBooks = await searchAudibleNarratorBooks({
    narratorName: narratorRow.name,
    region,
    language: preferredLanguage,
    fetchFn: deps.fetchFn,
    signal,
  });

  const hardcoverBooks = await hardcoverPromise;
  const combinedBooks =
    hardcoverBooks.length > 0
      ? mergeHardcoverAuthorBooks(audibleBooks, hardcoverBooks, region)
      : audibleBooks;

  const relMap = loadBookRelationsMap(
    deps.db,
    ownedRows.map((b) => b.id)
  );
  const narratorOwnedIds = new Set(ownedRows.map((b) => b.id));
  const ownedForFilter: Array<{
    asin?: string | null;
    title: string;
    series?: Array<{ name: string; sequence?: string | null }>;
  }> = ownedRows.map((b) => ({
    asin: b.asin,
    title: b.title,
    series: (relMap.get(b.id)?.seriesList ?? []).map((s) => ({
      name: s.name,
      sequence: s.sequence,
    })),
  }));

  for (const row of accessibleAsinRows) {
    if (!row.asin || narratorOwnedIds.has(row.id)) continue;
    ownedForFilter.push({ asin: row.asin, title: '' });
  }

  const missing = filterMissingAudibleAuthorBooks(combinedBooks, ownedForFilter);
  const checkedAt = new Date().toISOString();
  const todayIso = checkedAt.slice(0, 10);
  const unmonitoredKeys = loadUnmonitoredMissingKeySet(deps.db);
  const missingCount = countMonitoredReleasedMissingBooks(missing, unmonitoredKeys, todayIso);
  const upcomingCount = Math.max(0, missing.length - missingCount);
  let cacheReleasedCount = missingCount;

  if (persist) {
    let cacheMissing = missing;
    if (libraryId) {
      const allNarratorOwnedRows = deps.db
        .select({ book: books })
        .from(bookNarrators)
        .innerJoin(
          books,
          and(eq(bookNarrators.bookId, books.id), isNull(books.missingAt), isNull(books.trashedAt))
        )
        .where(eq(bookNarrators.narratorId, narratorRow.id))
        .all()
        .map((r) => r.book);
      const allRelMap = loadBookRelationsMap(
        deps.db,
        allNarratorOwnedRows.map((b) => b.id)
      );
      const allOwnedIds = new Set(allNarratorOwnedRows.map((b) => b.id));
      const allOwnedForFilter: Array<{
        asin?: string | null;
        title: string;
        series?: Array<{ name: string; sequence?: string | null }>;
      }> = allNarratorOwnedRows.map((b) => ({
        asin: b.asin,
        title: b.title,
        series: (allRelMap.get(b.id)?.seriesList ?? []).map((s) => ({
          name: s.name,
          sequence: s.sequence,
        })),
      }));
      const allAsinRows = deps.db
        .select({ id: books.id, asin: books.asin })
        .from(books)
        .where(and(isNull(books.missingAt), isNull(books.trashedAt), isNotNull(books.asin)))
        .all();
      for (const row of allAsinRows) {
        if (!row.asin || allOwnedIds.has(row.id)) continue;
        allOwnedForFilter.push({ asin: row.asin, title: '' });
      }
      cacheMissing = filterMissingAudibleAuthorBooks(combinedBooks, allOwnedForFilter);
      cacheReleasedCount = countMonitoredReleasedMissingBooks(
        cacheMissing,
        unmonitoredKeys,
        todayIso
      );
    }

    deps.db
      .update(narrators)
      .set({
        audibleMissingCount: cacheReleasedCount,
        audibleMissingJson: JSON.stringify(cacheMissing),
        audibleCheckedAt: checkedAt,
        audibleCheckedRegion: region,
        audibleIncludeHardcover: usedHardcover,
        updatedAt: checkedAt,
      })
      .where(eq(narrators.id, narratorRow.id))
      .run();
  }

  return {
    audibleBooks,
    missing,
    usedHardcover,
    missingCount,
    upcomingCount,
    cacheReleasedCount,
    checkedAt,
  };
}

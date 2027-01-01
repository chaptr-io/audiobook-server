import { z } from '@hono/zod-openapi';
import { and, eq, inArray } from 'drizzle-orm';
import { type Progress, progress, unmonitoredMissingBooks } from '../../db/schema';
import {
  AUDIBLE_REGIONS,
  type AudibleRegion,
  buildAudibleProductUrl,
  countReleasedMissingBooks,
} from '../../lib/audible';
import type { AppDependencies } from '../../types';

export { resolveAuthorImageFullPath, syncBookSidecars } from '../../services/sidecar-sync';

export const MAX_AUTHOR_IMAGE_BYTES = 15 * 1024 * 1024; // 15 MB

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
  const cacheKey = `${includeSeriesName ? '1' : '0'}:${raw}`;
  const cached = parsedAudibleMissingCache.get(cacheKey);
  if (cached) {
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
    const authors = Array.isArray(rec.authors)
      ? rec.authors.filter((a): a is string => typeof a === 'string')
      : [];
    const narrators = Array.isArray(rec.narrators)
      ? rec.narrators.filter((n): n is string => typeof n === 'string')
      : [];
    const audibleUrl =
      typeof rec.audibleUrl === 'string' && rec.audibleUrl.trim().length > 0
        ? rec.audibleUrl
        : buildAudibleProductUrl(asin, region);
    const base: NormalizedCachedAudibleMissingBook = {
      asin,
      title,
      subtitle: typeof rec.subtitle === 'string' ? rec.subtitle : null,
      authors,
      narrators,
      sequence: typeof rec.sequence === 'string' ? rec.sequence : null,
      coverUrl: typeof rec.coverUrl === 'string' ? rec.coverUrl : null,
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

export const idParam = z.object({ id: z.string().uuid() });
export const searchQuery = z.object({
  search: z.string().trim().optional(),
  libraryId: z.string().uuid().optional(),
});
export const libraryFilterQuery = z.object({
  libraryId: z.string().uuid().optional(),
});

export function getUserProgressMap(
  deps: AppDependencies,
  userId: string,
  bookIds?: string[]
): Map<string, Progress> {
  if (bookIds !== undefined) {
    if (bookIds.length === 0) return new Map();
    const rows = deps.db
      .select()
      .from(progress)
      .where(and(eq(progress.userId, userId), inArray(progress.bookId, bookIds)))
      .all();
    return new Map(rows.map((r) => [r.bookId, r]));
  }
  const rows = deps.db.select().from(progress).where(eq(progress.userId, userId)).all();
  return new Map(rows.map((r) => [r.bookId, r]));
}

export function loadUnmonitoredMissingKeySet(db: AppDependencies['db']): Set<string> {
  const rows = db.select({ key: unmonitoredMissingBooks.key }).from(unmonitoredMissingBooks).all();
  return new Set(rows.map((r) => r.key));
}

export function countMonitoredReleasedMissingBooks(
  items: ReadonlyArray<{ asin?: string | null; publishedDate: string | null }>,
  unmonitoredKeys: ReadonlySet<string>
): number {
  if (unmonitoredKeys.size === 0) return countReleasedMissingBooks(items);
  return countReleasedMissingBooks(
    items.filter((item) => !item.asin || !unmonitoredKeys.has(`asin:${item.asin}`))
  );
}

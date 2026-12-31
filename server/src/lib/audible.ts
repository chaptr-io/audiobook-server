import { sanitizeAudibleHtml, stripHtmlToText } from './audible/html-sanitize';
import { BodyTooLargeError, readStreamWithLimit } from './read-body';

export { sanitizeAudibleHtml, stripHtmlToText } from './audible/html-sanitize';

export const MAX_AUDIBLE_JSON_BYTES = 5 * 1024 * 1024;

export class AudibleUpstreamError extends Error {
  readonly status: number | null;
  readonly isRateLimited: boolean;
  readonly isTransient: boolean;
  readonly retryAfterMs: number | null;

  constructor(
    message: string,
    opts: {
      status?: number | null;
      isRateLimited?: boolean;
      isTransient?: boolean;
      retryAfterMs?: number | null;
    } = {}
  ) {
    super(message);
    this.name = 'AudibleUpstreamError';
    this.status = opts.status ?? null;
    this.isRateLimited = opts.isRateLimited ?? opts.status === 429;
    this.isTransient =
      opts.isTransient ??
      (this.isRateLimited || (opts.status != null && opts.status >= 500) || opts.status == null);
    this.retryAfterMs = opts.retryAfterMs ?? null;
  }
}

export interface AudibleRateLimitWaitInfo {
  waitMs: number;
  attempt: number;
  maxAttempts: number;
}

export interface AudibleRateLimitGate {
  waitIfBlocked(signal?: AbortSignal, onWait?: (waitMs: number) => void): Promise<void>;
  recordRateLimit(retryAfterMs?: number | null): number;
  recordSuccess(): void;
}

export interface CreateAudibleRateLimitGateOptions {
  baseDelayMs?: number;
  maxDelayMs?: number;
  maxRetryAfterMs?: number;
  nowFn?: () => number;
  sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

function sleepAbortableMs(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    if (signal?.aborted) {
      return Promise.reject(createAbortError('Audible search cancelled'));
    }
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError('Audible search cancelled'));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError('Audible search cancelled'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Shared cooldown gate for concurrent Audible catalog workers.
 * When any worker receives HTTP 429, all workers sharing this gate pause until
 * the `Retry-After` window (or exponential backoff) expires.
 */
export function createAudibleRateLimitGate(
  opts?: CreateAudibleRateLimitGateOptions
): AudibleRateLimitGate {
  const baseDelayMs = opts?.baseDelayMs ?? 2_000;
  const maxDelayMs = opts?.maxDelayMs ?? 30_000;
  const maxRetryAfterMs = opts?.maxRetryAfterMs ?? 60_000;
  const nowFn = opts?.nowFn ?? (() => Date.now());
  const sleepFn = opts?.sleepFn ?? sleepAbortableMs;

  let blockedUntilMs = 0;
  let consecutiveRateLimits = 0;

  return {
    async waitIfBlocked(signal?: AbortSignal, onWait?: (waitMs: number) => void): Promise<void> {
      while (true) {
        if (signal?.aborted) {
          throw createAbortError('Audible search cancelled');
        }
        const target = blockedUntilMs;
        const remainingMs = target - nowFn();
        if (remainingMs <= 0) {
          break;
        }
        onWait?.(remainingMs);
        await sleepFn(remainingMs, signal);
        if (signal?.aborted) {
          throw createAbortError('Audible search cancelled');
        }
        if (blockedUntilMs <= target) {
          break;
        }
      }
    },

    recordRateLimit(retryAfterMs?: number | null): number {
      consecutiveRateLimits += 1;
      const expDelay = Math.min(maxDelayMs, baseDelayMs * 2 ** (consecutiveRateLimits - 1));
      const delayMs =
        typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs > 0
          ? Math.min(maxRetryAfterMs, Math.round(retryAfterMs))
          : expDelay;
      const now = nowFn();
      const target = now + delayMs;
      if (target > blockedUntilMs) {
        blockedUntilMs = target;
      }
      return Math.max(delayMs, blockedUntilMs - now);
    },

    recordSuccess(): void {
      consecutiveRateLimits = 0;
      blockedUntilMs = 0;
    },
  };
}

function parseRetryAfterHeaderMs(header: string | null): number | null {
  if (!header) return null;
  const trimmed = header.trim();
  if (!trimmed) return null;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const sec = Number.parseFloat(trimmed);
    return Number.isFinite(sec) && sec >= 0 ? Math.min(60_000, Math.round(sec * 1000)) : null;
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, Math.min(60_000, dateMs - Date.now()));
  }
  return null;
}

export function mergeAudnexusWithAudible(
  audnexus: AudibleBookMatch,
  audible: AudibleBookMatch | null | undefined
): AudibleBookMatch {
  if (!audible) return audnexus;
  const dramatized = Boolean(audnexus.dramatized || audible.dramatized);
  const rawTitle = audnexus.title || audible.title;
  return {
    ...audible,
    ...audnexus,
    title: dramatized ? stripDramatizedFromTitle(rawTitle) : rawTitle,
    subtitle: audnexus.subtitle ?? audible.subtitle ?? null,
    authors: audnexus.authors.length > 0 ? audnexus.authors : audible.authors,
    narrators: audnexus.narrators.length > 0 ? audnexus.narrators : audible.narrators,
    seriesList: audnexus.seriesList.length > 0 ? audnexus.seriesList : audible.seriesList,
    publisher: audnexus.publisher ?? audible.publisher ?? null,
    publishedYear: audnexus.publishedYear ?? audible.publishedYear ?? null,
    publishedDate: audnexus.publishedDate ?? audible.publishedDate ?? null,
    genres: audnexus.genres.length > 0 ? audnexus.genres : audible.genres,
    tags: audnexus.tags.length > 0 ? audnexus.tags : audible.tags,
    language: audnexus.language ?? audible.language ?? null,
    isbn: audnexus.isbn ?? audible.isbn ?? null,
    dramatized,
    description: audnexus.description ?? audible.description ?? null,
    coverUrl: audible.coverUrl ?? audnexus.coverUrl ?? null,
    durationSec: audnexus.durationSec ?? audible.durationSec ?? null,
    rating: audible.rating ?? audnexus.rating ?? null,
    ratingCount: audible.ratingCount ?? audnexus.ratingCount ?? null,
  };
}
export {
  type AudibleAuthorBookItem,
  type AudibleSeriesBookItem,
  buildAudibleProductUrl,
  countReleasedMissingBooks,
  filterMissingAudibleAuthorBooks,
  filterMissingAudibleSeriesBooks,
  inferPreferredLanguage,
  isBoxSetOrComboBook,
  isReleasedAudibleBook,
  mergeHardcoverAuthorBooks,
  normalizeAudibleLanguage,
  normalizeSeriesMatchKey,
  parseSequenceSortValue,
  REGION_DEFAULT_LANGUAGE,
  searchAudibleAuthorBooks,
  searchAudibleNarratorBooks,
  searchAudibleSeriesBooks,
} from './audible/missing-books';
export {
  fetchAudibleCoverImage,
  fetchRemoteImage,
  isAllowedAudibleCoverUrl,
} from './audible/remote-image';

import {
  cleanQueryAuthor,
  cleanQueryTitle,
  extractCoreTitleSegment,
  extractEmbeddedAsin,
  normalizeQueryNumbersToArabic,
  stripQueryParentheticals,
  stripTrailingBookNumber,
  toggleQueryBookPhrase,
} from './audible-match';
import { detectDramatizedMetadata, stripDramatizedFromTitle } from './dramatized';
import { createAbortError } from './ffprobe';
import { normalizeStringList, parsePublishedDateString } from './metadata-utils';

export const AUDIBLE_REGIONS = [
  'us',
  'uk',
  'ca',
  'au',
  'de',
  'fr',
  'es',
  'it',
  'in',
  'jp',
] as const;

export type AudibleRegion = (typeof AUDIBLE_REGIONS)[number];

export const REGION_TLD: Record<AudibleRegion, string> = {
  us: 'com',
  uk: 'co.uk',
  ca: 'ca',
  au: 'com.au',
  de: 'de',
  fr: 'fr',
  es: 'es',
  it: 'it',
  in: 'in',
  jp: 'co.jp',
};

export const ALLOWED_COVER_HOSTS = new Set([
  'm.media-amazon.com',
  'images-na.ssl-images-amazon.com',
  'images-eu.ssl-images-amazon.com',
  'images-fe.ssl-images-amazon.com',
  'images.audible.com',
]);

export const MAX_REMOTE_COVER_BYTES = 15 * 1024 * 1024; // 15 MB

export interface AudibleSeriesEntry {
  name: string;
  sequence: string | null;
  sourceUrl?: string | null;
}

export interface AudibleBookMatch {
  asin: string;
  externalId?: string | null;
  sourceUrl?: string | null;
  region: AudibleRegion;
  title: string;
  subtitle: string | null;
  authors: string[];
  narrators: string[];
  seriesList: AudibleSeriesEntry[];
  publisher: string | null;
  publishedYear: number | null;
  publishedDate: string | null;
  genres: string[];
  tags: string[];
  language: string | null;
  isbn: string | null;
  explicit: boolean;
  abridged: boolean;
  dramatized?: boolean;
  description: string | null;
  coverUrl: string | null;
  durationSec: number | null;
  rating?: number | null;
  ratingCount?: number | null;
  source:
    | 'audnexus'
    | 'audible'
    | 'itunes'
    | 'google_books'
    | 'open_library'
    | 'hardcover'
    | 'librivox'
    | 'internet_archive';
}

export interface AudnexusAuthorMatch {
  asin: string;
  region: AudibleRegion;
  name: string;
  description: string | null;
  imageUrl: string | null;
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export function cleanString(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeLanguage(val: unknown): string | null {
  const s = cleanString(val);
  if (!s) return null;
  if (s === s.toLowerCase()) {
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  return s;
}

export function cleanSeriesSequence(val: unknown): string | null {
  if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!trimmed) return null;
  // Normalize "Book 1", "Volume 2.5", "#3" -> "1", "2.5", "3"
  const match = trimmed.match(
    /(?:book|vol\.?|volume|part|#)?\s*(\d+(?:\.\d+)?(?:-\d+(?:\.\d+)?)?)/i
  );
  if (match?.[1]) return match[1];
  return trimmed;
}

export function dedupeStrings(values: Array<string | null | undefined>): string[] {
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

export function parseReleaseDate(raw: unknown): {
  publishedYear: number | null;
  publishedDate: string | null;
} {
  if (typeof raw !== 'string') return { publishedYear: null, publishedDate: null };
  const trimmed = raw.trim();
  if (!trimmed) return { publishedYear: null, publishedDate: null };
  // Audnexus returns ISO timestamps like "2024-05-14T00:00:00.000Z"
  const isoPrefix = trimmed.match(/^(\d{4}-\d{2}-\d{2})/)?.[1] ?? trimmed;
  return parsePublishedDateString(isoPrefix);
}

export function normalizeRating(value: unknown): number | null {
  const num =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : Number.NaN;
  if (!Number.isFinite(num) || num <= 0 || num > 5) return null;
  return Math.round(num * 100) / 100;
}

export function normalizeRatingCount(value: unknown): number | null {
  const num =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : Number.NaN;
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round(num);
}

interface RawAudnexusBook {
  asin?: string;
  title?: string;
  subtitle?: string;
  authors?: Array<{ name?: string }>;
  narrators?: Array<{ name?: string }>;
  seriesPrimary?: { name?: string; position?: string };
  seriesSecondary?: { name?: string; position?: string };
  publisherName?: string;
  releaseDate?: string;
  genres?: Array<{ name?: string; type?: string }>;
  language?: string;
  isbn?: string;
  isAdult?: boolean;
  formatType?: string;
  summary?: string;
  description?: string;
  image?: string;
  runtimeLengthMin?: number;
  rating?: string | number;
}

export function parseAudnexusBook(
  raw: RawAudnexusBook,
  region: AudibleRegion
): AudibleBookMatch | null {
  const asin = cleanString(raw.asin);
  const title = cleanString(raw.title);
  if (!asin || !title) return null;

  const authors = dedupeStrings((raw.authors ?? []).map((a) => a?.name));
  const narrators = dedupeStrings((raw.narrators ?? []).map((n) => n?.name));

  const seriesList: AudibleSeriesEntry[] = [];
  for (const s of [raw.seriesPrimary, raw.seriesSecondary]) {
    const name = cleanString(s?.name);
    if (name && !seriesList.some((e) => e.name.toLowerCase() === name.toLowerCase())) {
      seriesList.push({
        name,
        sequence: cleanSeriesSequence(s?.position),
      });
    }
  }

  const genres: string[] = [];
  const tags: string[] = [];
  for (const g of raw.genres ?? []) {
    const name = cleanString(g?.name);
    if (!name) continue;
    if (g?.type?.toLowerCase() === 'tag') {
      tags.push(name);
    } else {
      genres.push(name);
    }
  }

  const dateInfo = parseReleaseDate(raw.releaseDate);
  const durationSec =
    typeof raw.runtimeLengthMin === 'number' &&
    Number.isFinite(raw.runtimeLengthMin) &&
    raw.runtimeLengthMin > 0
      ? Math.round(raw.runtimeLengthMin * 60)
      : null;

  const subtitle = cleanString(raw.subtitle);
  const publisher = cleanString(raw.publisherName);
  const dramatized = detectDramatizedMetadata({
    title,
    subtitle,
    publisher,
    narrators,
    seriesNames: seriesList.map((s) => s.name),
  });

  return {
    asin,
    region,
    title: dramatized ? stripDramatizedFromTitle(title) : title,
    subtitle,
    authors,
    narrators,
    seriesList,
    publisher,
    publishedYear: dateInfo.publishedYear,
    publishedDate: dateInfo.publishedDate,
    genres: normalizeStringList(genres),
    tags: normalizeStringList(tags),
    language: normalizeLanguage(raw.language),
    isbn: cleanString(raw.isbn),
    explicit: Boolean(raw.isAdult),
    abridged: cleanString(raw.formatType)?.toLowerCase() === 'abridged',
    dramatized,
    description: sanitizeAudibleHtml(raw.summary ?? raw.description),
    coverUrl: cleanString(raw.image),
    durationSec,
    rating: normalizeRating(raw.rating),
    ratingCount: null,
    source: 'audnexus',
  };
}

export interface RawAudibleProduct {
  asin?: string;
  title?: string;
  subtitle?: string;
  authors?: Array<{ name?: string }>;
  narrators?: Array<{ name?: string }>;
  series?: Array<{ asin?: string; title?: string; sequence?: string; url?: string }>;
  publisher_name?: string;
  release_date?: string;
  issue_date?: string;
  language?: string;
  isbn?: string;
  is_adult_product?: boolean;
  format_type?: string;
  publisher_summary?: string;
  merchandising_summary?: string;
  runtime_length_min?: number;
  product_images?: Record<string, string>;
  category_ladders?: Array<{ ladder?: Array<{ name?: string }> }>;
  rating?: {
    overall_distribution?: {
      display_average_rating?: number | string;
      average_rating?: number | string;
      num_ratings?: number | string;
      num_one_star_ratings?: number | string;
      num_two_star_ratings?: number | string;
      num_three_star_ratings?: number | string;
      num_four_star_ratings?: number | string;
      num_five_star_ratings?: number | string;
    };
    num_reviews?: number;
  };
}

export function parseAudibleProduct(
  raw: RawAudibleProduct,
  region: AudibleRegion
): AudibleBookMatch | null {
  const asin = cleanString(raw.asin);
  const title = cleanString(raw.title);
  if (!asin || !title) return null;

  const authors = dedupeStrings((raw.authors ?? []).map((a) => a?.name));
  const narrators = dedupeStrings((raw.narrators ?? []).map((n) => n?.name));

  const tld = REGION_TLD[region];
  const seriesList: AudibleSeriesEntry[] = [];
  for (const s of raw.series ?? []) {
    const name = cleanString(s?.title);
    if (name && !seriesList.some((e) => e.name.toLowerCase() === name.toLowerCase())) {
      const rawSeriesUrl = cleanString(s?.url);
      const rawSeriesAsin = cleanString(s?.asin);
      let seriesSourceUrl: string | null = null;
      if (rawSeriesUrl) {
        if (rawSeriesUrl.startsWith('https://') || rawSeriesUrl.startsWith('http://')) {
          seriesSourceUrl = rawSeriesUrl;
        } else if (rawSeriesUrl.startsWith('/')) {
          seriesSourceUrl = `https://www.audible.${tld}${rawSeriesUrl}`;
        }
      } else if (rawSeriesAsin) {
        seriesSourceUrl = `https://www.audible.${tld}/series/${encodeURIComponent(rawSeriesAsin)}`;
      }
      seriesList.push({
        name,
        sequence: cleanSeriesSequence(s?.sequence),
        ...(seriesSourceUrl ? { sourceUrl: seriesSourceUrl } : {}),
      });
    }
  }

  const genres: string[] = [];
  const tags: string[] = [];
  for (const ladderObj of raw.category_ladders ?? []) {
    const steps = ladderObj.ladder ?? [];
    if (steps[0]?.name) genres.push(steps[0].name);
    for (let i = 1; i < steps.length; i++) {
      if (steps[i]?.name) tags.push(steps[i]!.name!);
    }
  }

  // Pick largest image available in product_images (e.g. "2400", "1024", "500")
  let coverUrl: string | null = null;
  if (raw.product_images && typeof raw.product_images === 'object') {
    const sorted = Object.entries(raw.product_images).sort(
      ([a], [b]) => (Number.parseInt(b, 10) || 0) - (Number.parseInt(a, 10) || 0)
    );
    coverUrl = cleanString(sorted[0]?.[1]);
  }

  const dateInfo = parseReleaseDate(raw.release_date ?? raw.issue_date);
  const durationSec =
    typeof raw.runtime_length_min === 'number' &&
    Number.isFinite(raw.runtime_length_min) &&
    raw.runtime_length_min > 0
      ? Math.round(raw.runtime_length_min * 60)
      : null;

  const subtitle = cleanString(raw.subtitle);
  const publisher = cleanString(raw.publisher_name);
  const dramatized = detectDramatizedMetadata({
    title,
    subtitle,
    publisher,
    narrators,
    seriesNames: seriesList.map((s) => s.name),
  });

  return {
    asin,
    region,
    title: dramatized ? stripDramatizedFromTitle(title) : title,
    subtitle,
    authors,
    narrators,
    seriesList,
    publisher,
    publishedYear: dateInfo.publishedYear,
    publishedDate: dateInfo.publishedDate,
    genres: normalizeStringList(genres),
    tags: normalizeStringList(tags),
    language: normalizeLanguage(raw.language),
    isbn: cleanString(raw.isbn),
    explicit: Boolean(raw.is_adult_product),
    abridged: cleanString(raw.format_type)?.toLowerCase() === 'abridged',
    dramatized,
    description: sanitizeAudibleHtml(raw.publisher_summary ?? raw.merchandising_summary),
    coverUrl,
    durationSec,
    rating: normalizeRating(
      raw.rating?.overall_distribution?.display_average_rating ??
        raw.rating?.overall_distribution?.average_rating
    ),
    ratingCount: normalizeRatingCount(raw.rating?.overall_distribution?.num_ratings),
    source: 'audible',
  };
}

export async function fetchJsonWithTimeout<T>(
  url: string,
  timeoutMs: number,
  fetchFn: FetchLike,
  signal?: AbortSignal,
  opts?: { throwOnError?: boolean; maxBytes?: number }
): Promise<T | null> {
  if (signal?.aborted) {
    throw createAbortError('Audible request cancelled');
  }
  const throwOnError = opts?.throwOnError ?? false;
  const maxBytes = opts?.maxBytes ?? MAX_AUDIBLE_JSON_BYTES;
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  signal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'AudiobookServer/1.0',
      },
      signal: controller.signal,
    });
    if (signal?.aborted) {
      await res.body?.cancel().catch(() => {});
      throw createAbortError('Audible request cancelled');
    }
    if (!res.ok) {
      const retryAfterMs = parseRetryAfterHeaderMs(res.headers.get('retry-after'));
      await res.body?.cancel().catch(() => {});
      if (res.status === 404 || !throwOnError) return null;
      throw new AudibleUpstreamError(
        res.status === 429
          ? 'Audible rate limited the request (HTTP 429)'
          : `Audible request failed (HTTP ${res.status})`,
        {
          status: res.status,
          isRateLimited: res.status === 429,
          isTransient: res.status === 429 || res.status >= 500,
          retryAfterMs,
        }
      );
    }

    let rawText: string;
    if (res.body) {
      const bytes = await readStreamWithLimit(res.body, maxBytes, controller.signal);
      rawText = new TextDecoder('utf-8').decode(bytes);
    } else {
      rawText = await res.text();
      if (rawText.length > maxBytes) {
        throw new BodyTooLargeError(maxBytes, `Response exceeded ${maxBytes} bytes`);
      }
    }
    if (signal?.aborted) {
      throw createAbortError('Audible request cancelled');
    }
    return JSON.parse(rawText) as T;
  } catch (err) {
    if (signal?.aborted) {
      throw createAbortError('Audible request cancelled');
    }
    if (err instanceof AudibleUpstreamError) {
      throw err;
    }
    if (throwOnError) {
      if (err instanceof BodyTooLargeError) {
        throw new AudibleUpstreamError('Audible response exceeded maximum allowed size', {
          isTransient: false,
        });
      }
      const isTimeout = err instanceof Error && err.name === 'AbortError';
      throw new AudibleUpstreamError(
        isTimeout
          ? `Audible request timed out after ${timeoutMs}ms`
          : err instanceof Error
            ? `Audible request failed: ${err.message}`
            : 'Audible request failed',
        { isTransient: true }
      );
    }
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function fetchAudnexusByAsin(
  asin: string,
  region: AudibleRegion,
  fetchFn: FetchLike,
  signal?: AbortSignal
): Promise<AudibleBookMatch | null> {
  const url = `https://api.audnex.us/books/${encodeURIComponent(asin)}?region=${encodeURIComponent(region)}`;
  const raw = await fetchJsonWithTimeout<RawAudnexusBook>(url, 6000, fetchFn, signal);
  if (!raw) return null;
  return parseAudnexusBook(raw, region);
}

const AUDIBLE_RESPONSE_GROUPS = [
  'contributors',
  'media',
  'product_desc',
  'product_attrs',
  'product_extended_attrs',
  'series',
  'category_ladders',
  'rating',
].join(',');

export async function fetchAudibleProductByAsin(
  asin: string,
  region: AudibleRegion,
  fetchFn: FetchLike = fetch,
  signal?: AbortSignal
): Promise<AudibleBookMatch | null> {
  const tld = REGION_TLD[region];
  const url = `https://api.audible.${tld}/1.0/catalog/products/${encodeURIComponent(asin)}?response_groups=${AUDIBLE_RESPONSE_GROUPS}&image_sizes=500,1024,2400`;
  const raw = await fetchJsonWithTimeout<{ product?: RawAudibleProduct }>(
    url,
    8000,
    fetchFn,
    signal
  );
  if (!raw?.product) return null;
  return parseAudibleProduct(raw.product, region);
}

export interface AudibleReviewItem {
  id: string;
  title: string | null;
  body: string;
  authorName: string;
  submissionDate: string | null;
  overallRating: number | null;
  performanceRating: number | null;
  storyRating: number | null;
  helpfulCount: number | null;
}

export type AudibleReviewSort = 'helpful' | 'recent';

export interface AudibleReviewStarCounts {
  1: number;
  2: number;
  3: number;
  4: number;
  5: number;
}

export interface AudibleBookReviewsResult {
  source: 'audible';
  region: AudibleRegion;
  sourceUrl: string;
  overallRating: number | null;
  performanceRating: number | null;
  storyRating: number | null;
  ratingCount: number | null;
  starCounts: AudibleReviewStarCounts | null;
  page: number;
  hasMore: boolean;
  reviews: AudibleReviewItem[];
}

interface RawAudibleCustomerReview {
  id?: string;
  title?: string;
  body?: string;
  author_name?: string;
  submission_date?: string;
  ratings?: {
    overall_rating?: number | string;
    performance_rating?: number | string;
    story_rating?: number | string;
  };
  review_content_scores?: {
    num_helpful_votes?: number | string;
  };
}

interface RawAudibleReviewsProduct {
  asin?: string;
  rating?: {
    overall_distribution?: {
      display_average_rating?: number | string;
      average_rating?: number | string;
      num_ratings?: number | string;
      num_one_star_ratings?: number | string;
      num_two_star_ratings?: number | string;
      num_three_star_ratings?: number | string;
      num_four_star_ratings?: number | string;
      num_five_star_ratings?: number | string;
    };
    performance_distribution?: {
      display_average_rating?: number | string;
      average_rating?: number | string;
    };
    story_distribution?: {
      display_average_rating?: number | string;
      average_rating?: number | string;
    };
  };
  customer_reviews?: RawAudibleCustomerReview[];
}

const ENCODED_REVIEW_HTML_TAG_RE =
  /(?:&lt;|&#0*60;|&#x0*3c;)(\s*\/?\s*(?:br|p|div|b|strong|i|em|u|s|del|ul|ol|li|span|blockquote|hr|h[1-6]|a|font|center|small|sup|sub)(?:\s[^&<>]*)?\s*\/?\s*)(?:&gt;|&#0*62;|&#x0*3e;|>)/gi;

function cleanAudibleReviewFragment(raw: string): string | null {
  const normalized = raw.replace(ENCODED_REVIEW_HTML_TAG_RE, '<$1>');
  return stripHtmlToText(normalized);
}

interface RawAudibleQaEntry {
  type?: unknown;
  typeString?: unknown;
  id?: unknown;
  question?: unknown;
  answer?: unknown;
}

function isAudibleQaEntry(value: unknown): value is RawAudibleQaEntry {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.answer === 'string' &&
    (typeof obj.question === 'string' || typeof obj.type === 'string')
  );
}

export function parseAudibleReviewBody(rawBody: string | null | undefined): string | null {
  const trimmed = cleanString(rawBody);
  if (!trimmed) return null;

  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed) && parsed.length > 0 && parsed.every(isAudibleQaEntry)) {
        const sections: Array<{
          question: string | null;
          answer: string;
          isMisc: boolean;
        }> = [];
        for (const entry of parsed) {
          const answer = cleanAudibleReviewFragment(entry.answer as string);
          if (!answer) continue;
          const question =
            typeof entry.question === 'string' ? cleanAudibleReviewFragment(entry.question) : null;
          const typeStr =
            typeof entry.type === 'string'
              ? entry.type.trim().toLowerCase()
              : typeof entry.typeString === 'string'
                ? entry.typeString.trim().toLowerCase()
                : '';
          const isMisc = typeStr === 'misc' || entry.id === -1;
          sections.push({ question, answer, isMisc });
        }

        if (sections.length === 0) return null;
        if (sections.length === 1 && (sections[0]!.isMisc || !sections[0]!.question)) {
          return sections[0]!.answer;
        }
        return sections
          .map((s) => (s.question ? `${s.question}\n${s.answer}` : s.answer))
          .join('\n\n');
      }
    } catch {
      // Not valid JSON — fall through to normal review body parsing
    }
  }

  return cleanAudibleReviewFragment(trimmed);
}

export async function fetchAudibleBookReviews(
  asin: string,
  region: AudibleRegion = 'us',
  fetchFn: FetchLike = fetch,
  signal?: AbortSignal,
  opts?: { page?: number; sort?: AudibleReviewSort; star?: number }
): Promise<AudibleBookReviewsResult> {
  const page = Math.max(1, Math.floor(opts?.page ?? 1));
  const sort: AudibleReviewSort = opts?.sort === 'recent' ? 'recent' : 'helpful';
  const starFilter =
    typeof opts?.star === 'number' && opts.star >= 1 && opts.star <= 5
      ? Math.round(opts.star)
      : null;
  const sortBy = sort === 'recent' ? 'MostRecent' : 'MostHelpful';
  const tld = REGION_TLD[region];
  const sourceUrl = `https://www.audible.${tld}/pd/${encodeURIComponent(asin)}`;
  const ratingUrl = `https://api.audible.${tld}/1.0/catalog/products/${encodeURIComponent(asin)}?response_groups=rating,reviews`;
  const buildReviewsUrl = (p: number) =>
    `https://api.audible.${tld}/1.0/catalog/products/${encodeURIComponent(asin)}/reviews?limit=15&page=${p - 1}&sort_by=${sortBy}`;

  const [ratingRes, firstReviewsRes] = await Promise.all([
    page === 1
      ? fetchJsonWithTimeout<{ product?: RawAudibleReviewsProduct }>(
          ratingUrl,
          8000,
          fetchFn,
          signal
        )
      : Promise.resolve(null),
    fetchJsonWithTimeout<{ customer_reviews?: RawAudibleCustomerReview[] }>(
      buildReviewsUrl(page),
      8000,
      fetchFn,
      signal
    ),
  ]);
  const product = ratingRes?.product;

  const overallDist = product?.rating?.overall_distribution;
  const overallRating = normalizeRating(
    overallDist?.display_average_rating ?? overallDist?.average_rating
  );
  const performanceRating = normalizeRating(
    product?.rating?.performance_distribution?.display_average_rating ??
      product?.rating?.performance_distribution?.average_rating
  );
  const storyRating = normalizeRating(
    product?.rating?.story_distribution?.display_average_rating ??
      product?.rating?.story_distribution?.average_rating
  );
  const ratingCount = normalizeRatingCount(overallDist?.num_ratings);

  const starCounts: AudibleReviewStarCounts | null = overallDist
    ? {
        1: normalizeRatingCount(overallDist.num_one_star_ratings) ?? 0,
        2: normalizeRatingCount(overallDist.num_two_star_ratings) ?? 0,
        3: normalizeRatingCount(overallDist.num_three_star_ratings) ?? 0,
        4: normalizeRatingCount(overallDist.num_four_star_ratings) ?? 0,
        5: normalizeRatingCount(overallDist.num_five_star_ratings) ?? 0,
      }
    : null;

  const parseRawList = (list: RawAudibleCustomerReview[], pageNum: number): AudibleReviewItem[] => {
    const out: AudibleReviewItem[] = [];
    for (let i = 0; i < list.length; i++) {
      const rev = list[i];
      if (!rev) continue;
      const body = parseAudibleReviewBody(rev.body);
      if (!body) continue;
      const revRating = normalizeRating(rev.ratings?.overall_rating);
      if (starFilter != null && (revRating == null || Math.round(revRating) !== starFilter)) {
        continue;
      }
      out.push({
        id: cleanString(rev.id) ?? `${asin}-review-${pageNum}-${i}`,
        title: rev.title ? cleanAudibleReviewFragment(rev.title) : null,
        body,
        authorName: cleanString(rev.author_name) ?? 'Audible Listener',
        submissionDate: cleanString(rev.submission_date),
        overallRating: revRating,
        performanceRating: normalizeRating(rev.ratings?.performance_rating),
        storyRating: normalizeRating(rev.ratings?.story_rating),
        helpfulCount: normalizeRatingCount(rev.review_content_scores?.num_helpful_votes),
      });
    }
    return out;
  };

  let currentPage = page;
  let lastRawCount =
    firstReviewsRes?.customer_reviews && firstReviewsRes.customer_reviews.length > 0
      ? firstReviewsRes.customer_reviews.length
      : (product?.customer_reviews?.length ?? 0);
  const firstRawList =
    firstReviewsRes?.customer_reviews && firstReviewsRes.customer_reviews.length > 0
      ? firstReviewsRes.customer_reviews
      : (product?.customer_reviews ?? []);

  const reviews: AudibleReviewItem[] = parseRawList(firstRawList, currentPage);

  if (starFilter != null) {
    const maxExtraPages = 5;
    let extraFetched = 0;
    while (reviews.length < 15 && lastRawCount >= 15 && extraFetched < maxExtraPages) {
      currentPage += 1;
      extraFetched += 1;
      const nextRes = await fetchJsonWithTimeout<{ customer_reviews?: RawAudibleCustomerReview[] }>(
        buildReviewsUrl(currentPage),
        8000,
        fetchFn,
        signal
      );
      const nextList = nextRes?.customer_reviews ?? [];
      lastRawCount = nextList.length;
      if (nextList.length === 0) break;
      reviews.push(...parseRawList(nextList, currentPage));
    }
  }

  return {
    source: 'audible',
    region,
    sourceUrl,
    overallRating,
    performanceRating,
    storyRating,
    ratingCount,
    starCounts,
    page: currentPage,
    hasMore: lastRawCount >= 15,
    reviews,
  };
}

export type AudibleSearchReason =
  | 'asin'
  | 'direct'
  | 'normalized'
  | 'keywords'
  | 'book_phrase'
  | 'core_title'
  | 'drop_author'
  | 'raw_fallback'
  | 'series_only';

export interface AudibleSearchAttemptInfo {
  originalTitle: string;
  originalAuthor: string;
  appliedTitle: string;
  appliedAuthor: string;
  mode: 'asin' | 'title' | 'keywords';
  fallbackUsed: boolean;
  reason: AudibleSearchReason;
  note: string | null;
  attempts: number;
  rateLimited?: boolean;
  requests?: import('./metadata-providers/types').ProviderSearchRequestTrace[];
}

export interface AudibleCatalogSearchResult {
  items: AudibleBookMatch[];
  info: AudibleSearchAttemptInfo;
}

interface CatalogSearchPlanStep {
  title: string;
  series?: string;
  author: string;
  narrator?: string;
  publisher?: string;
  useKeywords: boolean;
  reason: Exclude<AudibleSearchReason, 'asin'>;
}

const MAX_CATALOG_FALLBACK_STEPS = 5;

export function formatSeriesSearchPhrase(
  series?: string | null,
  seriesIndex?: string | null
): string {
  const cleanSeries = series?.trim() ?? '';
  if (!cleanSeries) return '';
  const cleanIndex = seriesIndex?.trim().replace(/^#/, '') ?? '';
  if (!cleanIndex) return cleanSeries;
  const escapedIndex = cleanIndex.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (new RegExp(`(?:#|\\b)${escapedIndex}$`, 'i').test(cleanSeries)) {
    return cleanSeries;
  }
  return `${cleanSeries} ${cleanIndex}`;
}

function normalizeSeriesCompareText(value: string): string {
  return value
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9.]+/g, ' ')
    .replace(/(?<!\d)\.|(?<=\d)\.(?!\d)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function containsWholePhrase(haystack: string, needle: string): boolean {
  if (!haystack || !needle) return false;
  return ` ${haystack} `.includes(` ${needle} `);
}

/**
 * Combines a book title with a series name and optional sequence number for
 * free-text provider queries without duplicating text already present in the title.
 */
export function combineTitleWithSeriesSearchPhrase(
  title?: string | null,
  series?: string | null,
  seriesIndex?: string | null
): string {
  const cleanTitle = title?.trim() ?? '';
  const cleanSeries = series?.trim() ?? '';
  const cleanIndex = seriesIndex?.trim().replace(/^#/, '').trim() ?? '';
  const seriesPhrase = formatSeriesSearchPhrase(cleanSeries, cleanIndex);

  if (!cleanTitle) return seriesPhrase;
  if (!seriesPhrase) return cleanTitle;

  const normTitle = normalizeSeriesCompareText(cleanTitle);
  const normSeries = normalizeSeriesCompareText(cleanSeries);
  const normIndex = normalizeSeriesCompareText(cleanIndex);

  if (containsWholePhrase(normTitle, normSeries)) {
    if (!normIndex || containsWholePhrase(normTitle, normIndex)) {
      return cleanTitle;
    }
    return `${cleanTitle} ${cleanIndex}`;
  }

  return `${cleanTitle} ${seriesPhrase}`;
}

function buildCatalogFallbackSteps(
  rawTitle: string,
  rawAuthor: string,
  preferKeywords = false,
  rawNarrator = '',
  rawPublisher = '',
  rawSeries = '',
  rawSeriesIndex = ''
): CatalogSearchPlanStep[] {
  const trimmedTitle = rawTitle.trim();
  const trimmedAuthor = rawAuthor.trim();
  const cleanedNarrator =
    rawNarrator
      .split(/[,;]+/)
      .map((n) => n.trim())
      .find(Boolean) ?? '';
  const cleanedPublisher = rawPublisher.trim();
  const cleanedSeries = rawSeries.trim();
  const cleanedSeriesPhrase = formatSeriesSearchPhrase(cleanedSeries, rawSeriesIndex);

  const cleanedTitle = cleanQueryTitle(trimmedTitle) || trimmedTitle;
  const cleanedAuthor = cleanQueryAuthor(trimmedAuthor) ?? '';
  const titleNormalized =
    trimmedTitle.length > 0 && cleanedTitle.toLowerCase() !== trimmedTitle.toLowerCase();
  const authorNormalized =
    trimmedAuthor.length > 0 && cleanedAuthor.toLowerCase() !== trimmedAuthor.toLowerCase();

  const steps: CatalogSearchPlanStep[] = [];
  const seen = new Set<string>();

  const pushStep = (step: CatalogSearchPlanStep) => {
    const t = step.title.trim();
    const s = (step.series ?? '').trim();
    const a = step.author.trim();
    const n = (step.narrator ?? '').trim();
    const p = (step.publisher ?? '').trim();
    if (!t && !s && !a && !n && !p) return;
    const mode = step.useKeywords ? 'kw' : 'strict';
    const key = step.useKeywords
      ? `${mode}::${[t, s, a, n, p].filter(Boolean).join(' ').toLowerCase()}`
      : `${mode}::${t.toLowerCase()}::${a.toLowerCase()}::${n.toLowerCase()}::${p.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    steps.push({
      ...step,
      title: t,
      ...(s ? { series: s } : {}),
      author: a,
      ...(n ? { narrator: n } : {}),
      ...(p ? { publisher: p } : {}),
    });
  };

  // -1. Series-scoped keywords search (Audible has no structured `series=` parameter)
  if (cleanedSeriesPhrase) {
    const combinedWithSeriesPhrase = combineTitleWithSeriesSearchPhrase(
      cleanedTitle,
      cleanedSeries,
      rawSeriesIndex
    );
    const seriesPhraseSuffix =
      cleanedTitle && combinedWithSeriesPhrase.startsWith(cleanedTitle)
        ? combinedWithSeriesPhrase.slice(cleanedTitle.length).trim()
        : cleanedSeriesPhrase;
    if (seriesPhraseSuffix || !cleanedTitle) {
      pushStep({
        title: cleanedTitle,
        series: cleanedTitle ? seriesPhraseSuffix : cleanedSeriesPhrase,
        author: cleanedAuthor,
        ...(cleanedNarrator ? { narrator: cleanedNarrator } : {}),
        ...(cleanedPublisher ? { publisher: cleanedPublisher } : {}),
        useKeywords: true,
        reason: titleNormalized || authorNormalized ? 'normalized' : 'direct',
      });
    }
    const combinedWithSeriesOnly = combineTitleWithSeriesSearchPhrase(cleanedTitle, cleanedSeries);
    const seriesNameSuffix =
      cleanedTitle && combinedWithSeriesOnly.startsWith(cleanedTitle)
        ? combinedWithSeriesOnly.slice(cleanedTitle.length).trim()
        : cleanedSeries;
    if (
      cleanedSeries &&
      cleanedSeries.toLowerCase() !== cleanedSeriesPhrase.toLowerCase() &&
      (seriesNameSuffix || !cleanedTitle)
    ) {
      pushStep({
        title: cleanedTitle,
        series: cleanedTitle ? seriesNameSuffix : cleanedSeries,
        author: cleanedAuthor,
        ...(cleanedNarrator ? { narrator: cleanedNarrator } : {}),
        ...(cleanedPublisher ? { publisher: cleanedPublisher } : {}),
        useKeywords: true,
        reason: 'keywords',
      });
    }
  }

  // 0. Narrator / publisher-scoped search when caller explicitly provides them
  if (cleanedNarrator || cleanedPublisher) {
    if (!preferKeywords) {
      pushStep({
        title: cleanedTitle,
        author: cleanedAuthor,
        ...(cleanedNarrator ? { narrator: cleanedNarrator } : {}),
        ...(cleanedPublisher ? { publisher: cleanedPublisher } : {}),
        useKeywords: false,
        reason: titleNormalized || authorNormalized ? 'normalized' : 'direct',
      });
    }
    pushStep({
      title: cleanedTitle,
      author: cleanedAuthor,
      ...(cleanedNarrator ? { narrator: cleanedNarrator } : {}),
      ...(cleanedPublisher ? { publisher: cleanedPublisher } : {}),
      useKeywords: true,
      reason: 'keywords',
    });
  }

  // 1. Primary strict search (skipped when caller explicitly prefers Audible keywords, e.g. synthetic "<Series> Book <N>")
  if (!preferKeywords) {
    pushStep({
      title: cleanedTitle,
      author: cleanedAuthor,
      useKeywords: false,
      reason: titleNormalized || authorNormalized ? 'normalized' : 'direct',
    });
  }

  // 2. Broad Audible keywords search (works even when author is empty; matches subtitles & series)
  pushStep({
    title: cleanedTitle,
    author: cleanedAuthor,
    useKeywords: true,
    reason: 'keywords',
  });

  // 3. Arabic conversion of explicit Roman/word book numbers ("Book IV" -> "Book 4")
  const arabicTitle = normalizeQueryNumbersToArabic(cleanedTitle);
  if (arabicTitle && arabicTitle.toLowerCase() !== cleanedTitle.toLowerCase()) {
    pushStep({
      title: arabicTitle,
      author: cleanedAuthor,
      useKeywords: true,
      reason: 'book_phrase',
    });
  }

  // 4. Core title simplification (strip parentheticals or descriptive colon/dash subtitles)
  const noParens = stripQueryParentheticals(cleanedTitle);
  const coreSegment = extractCoreTitleSegment(noParens);
  const simplifiedTitle =
    coreSegment && coreSegment.toLowerCase() !== cleanedTitle.toLowerCase()
      ? coreSegment
      : noParens.toLowerCase() !== cleanedTitle.toLowerCase()
        ? noParens
        : null;
  if (simplifiedTitle) {
    pushStep({
      title: simplifiedTitle,
      author: cleanedAuthor,
      useKeywords: true,
      reason: 'core_title',
    });
  }

  // 5. Toggle "<Series> <N>" <-> "<Series> Book <N>"
  const toggled = toggleQueryBookPhrase(cleanedTitle);
  if (toggled) {
    pushStep({
      title: toggled,
      author: cleanedAuthor,
      useKeywords: true,
      reason: 'book_phrase',
    });
  }

  // 6. Drop author filter (recovers from misspelled, inverted, or folder-inferred authors)
  if (cleanedAuthor && cleanedTitle) {
    pushStep({
      title: simplifiedTitle ?? cleanedTitle,
      author: '',
      useKeywords: true,
      reason: 'drop_author',
    });
    if (simplifiedTitle && simplifiedTitle.toLowerCase() !== cleanedTitle.toLowerCase()) {
      pushStep({
        title: cleanedTitle,
        author: '',
        useKeywords: true,
        reason: 'drop_author',
      });
    }
  }

  // 7. Raw original title safety net (protects literal titles like "Evangelion Unit 01")
  if (titleNormalized && trimmedTitle) {
    pushStep({
      title: trimmedTitle,
      author: cleanedAuthor,
      useKeywords: true,
      reason: 'raw_fallback',
    });
  }

  // 8. Last-resort series-wide search (drop trailing book number so duration + sequence scoring can pick)
  const seriesOnly = stripTrailingBookNumber(cleanedTitle);
  if (seriesOnly) {
    pushStep({
      title: seriesOnly,
      author: cleanedAuthor,
      useKeywords: true,
      reason: 'series_only',
    });
  }

  const maxSteps = cleanedNarrator ? MAX_CATALOG_FALLBACK_STEPS + 2 : MAX_CATALOG_FALLBACK_STEPS;
  return steps.slice(0, maxSteps);
}

function formatSearchAttemptNote(
  step: CatalogSearchPlanStep,
  rawTitle: string,
  rawAuthor: string
): string | null {
  const trimmedTitle = rawTitle.trim();
  const trimmedAuthor = rawAuthor.trim();
  const queryLabel = [step.title, step.series, step.author, step.narrator, step.publisher]
    .filter(Boolean)
    .join(' · ');

  switch (step.reason) {
    case 'direct':
      return null;
    case 'normalized':
      if (trimmedTitle && step.title.toLowerCase() !== trimmedTitle.toLowerCase()) {
        return `Normalized "${trimmedTitle}" → "${step.title}"`;
      }
      if (trimmedAuthor && step.author.toLowerCase() !== trimmedAuthor.toLowerCase()) {
        return step.author
          ? `Cleaned author "${trimmedAuthor}" → "${step.author}"`
          : `Ignored placeholder author "${trimmedAuthor}"`;
      }
      return null;
    case 'keywords':
      if (trimmedTitle && step.title.toLowerCase() !== trimmedTitle.toLowerCase()) {
        return `Broadened to keyword search "${queryLabel}" (normalized from "${trimmedTitle}")`;
      }
      return `Broadened to Audible keyword search for "${queryLabel}"`;
    case 'book_phrase':
      return `Matched using alternate book phrasing "${queryLabel}"`;
    case 'core_title':
      return `Simplified title to "${queryLabel}"`;
    case 'drop_author':
      return `No matches with author "${trimmedAuthor}" — searched "${step.title}" without author`;
    case 'raw_fallback':
      return `Matched using original query "${queryLabel}"`;
    case 'series_only':
      return `Broadened to series search "${queryLabel}"`;
  }
}

/**
 * Enriches a single Audible catalog candidate via Audnexus, falling back cleanly
 * to the direct Audible payload when Audnexus returns 404 or omits fields.
 */
export async function enrichAudibleCandidate(
  candidate: AudibleBookMatch,
  region: AudibleRegion,
  fetchFn: FetchLike = fetch,
  signal?: AbortSignal
): Promise<AudibleBookMatch> {
  if (candidate.source === 'audnexus') return candidate;
  if (signal?.aborted) {
    throw createAbortError('Audible search cancelled');
  }
  const asin = cleanString(candidate.asin);
  if (!asin) return candidate;

  const audnexus = await fetchAudnexusByAsin(asin, region, fetchFn, signal);
  if (audnexus) {
    return mergeAudnexusWithAudible(audnexus, candidate);
  }
  return candidate;
}

/**
 * Enriches up to `limit` Audible catalog candidates in parallel via Audnexus once.
 */
export async function enrichAudibleCandidates(
  candidates: AudibleBookMatch[],
  region: AudibleRegion,
  fetchFn: FetchLike = fetch,
  signal?: AbortSignal,
  limit = 10
): Promise<AudibleBookMatch[]> {
  if (signal?.aborted) {
    throw createAbortError('Audible search cancelled');
  }
  const capped = candidates.slice(0, Math.max(1, limit));
  return Promise.all(capped.map((cand) => enrichAudibleCandidate(cand, region, fetchFn, signal)));
}

/**
 * Searches Audible's catalog with automatic query normalization and bounded fallback steps
 * WITHOUT running Audnexus enrichment on every attempt (callers can score/merge first and
 * enrich once via `enrichAudibleCandidates`).
 */
export async function searchAudibleCatalog(
  params: {
    title?: string;
    author?: string;
    narrator?: string;
    publisher?: string;
    series?: string;
    seriesIndex?: string;
    asin?: string;
    region?: AudibleRegion;
    numResults?: number;
    preferKeywords?: boolean;
    rateLimitGate?: AudibleRateLimitGate;
    maxRateLimitRetries?: number;
    onRateLimitWait?: (info: AudibleRateLimitWaitInfo) => void;
  },
  fetchFn: FetchLike = fetch,
  signal?: AbortSignal
): Promise<AudibleCatalogSearchResult> {
  if (signal?.aborted) {
    throw createAbortError('Audible search cancelled');
  }

  const region: AudibleRegion = params.region ?? 'us';
  const limit = Math.max(1, Math.min(20, Math.trunc(params.numResults ?? 10)));
  const rawTitle = params.title?.trim() ?? '';
  const rawAuthor = params.author?.trim() ?? '';
  const rawNarrator = params.narrator?.trim() ?? '';
  const rawPublisher = params.publisher?.trim() ?? '';
  const rawSeries = params.series?.trim() ?? '';
  const rawSeriesIndex = params.seriesIndex?.trim() ?? '';
  const cleanedAsin = params.asin?.trim().toUpperCase();
  const embeddedTitleAsin = !cleanedAsin ? extractEmbeddedAsin(rawTitle) : null;
  const directAsin =
    cleanedAsin && /^[A-Z0-9]{10}$/.test(cleanedAsin) ? cleanedAsin : embeddedTitleAsin;

  // Direct ASIN lookup (explicit ASIN input or embedded "[B0XXXXXXXX]" in title)
  if (directAsin) {
    const tld = REGION_TLD[region];
    const [fromAudnexus, fromAudible] = await Promise.all([
      fetchAudnexusByAsin(directAsin, region, fetchFn, signal),
      fetchAudibleProductByAsin(directAsin, region, fetchFn, signal),
    ]);
    if (signal?.aborted) {
      throw createAbortError('Audible search cancelled');
    }
    const merged = fromAudnexus ? mergeAudnexusWithAudible(fromAudnexus, fromAudible) : fromAudible;
    if (merged || (cleanedAsin && /^[A-Z0-9]{10}$/.test(cleanedAsin))) {
      return {
        items: merged ? [merged] : [],
        info: {
          originalTitle: rawTitle,
          originalAuthor: rawAuthor,
          appliedTitle: directAsin,
          appliedAuthor: '',
          mode: 'asin',
          fallbackUsed: Boolean(embeddedTitleAsin),
          reason: 'asin',
          note: embeddedTitleAsin ? `Detected embedded ASIN ${directAsin}` : null,
          attempts: 1,
          requests: [
            {
              provider: 'audible',
              region,
              mode: 'asin',
              params: { asin: directAsin },
              url: `https://api.audible.${tld}/1.0/catalog/products/${encodeURIComponent(directAsin)}`,
              resultCount: merged ? 1 : 0,
              status: 'ok',
            },
          ],
        },
      };
    }
  }

  if (!rawTitle && !rawAuthor && !rawNarrator && !rawPublisher && !rawSeries) {
    return {
      items: [],
      info: {
        originalTitle: '',
        originalAuthor: '',
        appliedTitle: '',
        appliedAuthor: '',
        mode: 'title',
        fallbackUsed: false,
        reason: 'direct',
        note: null,
        attempts: 0,
      },
    };
  }

  const tld = REGION_TLD[region];
  const buildStepParams = (step: CatalogSearchPlanStep): Record<string, string> => {
    const out: Record<string, string> = {};
    if (step.useKeywords) {
      const kw = [step.title, step.series, step.author, step.narrator, step.publisher]
        .filter(Boolean)
        .join(' ');
      if (kw) out.keywords = kw;
    } else {
      if (step.title) out.title = step.title;
      if (step.author) out.author = step.author;
      if (step.narrator) out.narrator = step.narrator;
      if (step.publisher) out.publisher = step.publisher;
    }
    return out;
  };
  const buildSearchUrl = (step: CatalogSearchPlanStep) => {
    const qs = new URLSearchParams({
      num_results: String(limit),
      products_sort_by: 'Relevance',
      response_groups: AUDIBLE_RESPONSE_GROUPS,
      image_sizes: '500,1024,2400',
    });
    const stepParams = buildStepParams(step);
    for (const [k, v] of Object.entries(stepParams)) {
      qs.set(k, v);
    }
    return `https://api.audible.${tld}/1.0/catalog/products?${qs.toString()}`;
  };

  const steps = buildCatalogFallbackSteps(
    rawTitle,
    rawAuthor,
    Boolean(params.preferKeywords),
    rawNarrator,
    rawPublisher,
    rawSeries,
    rawSeriesIndex
  );
  const maxRateLimitRetries = Math.max(0, Math.trunc(params.maxRateLimitRetries ?? 0));
  const rateLimitGate = params.rateLimitGate;
  const onRateLimitWait = params.onRateLimitWait;
  let rateLimitAttempts = 0;
  let rateLimitExhausted = false;
  let attempts = 0;
  let lastStep = steps[0]!;
  const requestTraces: import('./metadata-providers/types').ProviderSearchRequestTrace[] = [];

  for (const step of steps) {
    if (signal?.aborted) {
      throw createAbortError('Audible search cancelled');
    }

    let catalogRes: { products?: RawAudibleProduct[] } | null = null;
    let abortedStepLoop = false;
    const stepUrl = buildSearchUrl(step);
    const stepParams = buildStepParams(step);

    while (true) {
      if (signal?.aborted) {
        throw createAbortError('Audible search cancelled');
      }
      if (rateLimitGate) {
        await rateLimitGate.waitIfBlocked(signal, (waitMs) => {
          onRateLimitWait?.({
            waitMs,
            attempt: Math.max(1, rateLimitAttempts),
            maxAttempts: Math.max(1, maxRateLimitRetries),
          });
        });
      }

      attempts++;
      lastStep = step;

      try {
        catalogRes = await fetchJsonWithTimeout<{ products?: RawAudibleProduct[] }>(
          stepUrl,
          8000,
          fetchFn,
          signal,
          { throwOnError: true }
        );
        rateLimitGate?.recordSuccess();
        break;
      } catch (err) {
        if (err instanceof AudibleUpstreamError && err.isRateLimited) {
          if (rateLimitAttempts < maxRateLimitRetries) {
            rateLimitAttempts++;
            const waitMs = rateLimitGate
              ? rateLimitGate.recordRateLimit(err.retryAfterMs)
              : typeof err.retryAfterMs === 'number' && err.retryAfterMs > 0
                ? Math.min(60_000, Math.round(err.retryAfterMs))
                : Math.min(30_000, 2_000 * 2 ** (rateLimitAttempts - 1));
            onRateLimitWait?.({
              waitMs,
              attempt: rateLimitAttempts,
              maxAttempts: maxRateLimitRetries,
            });
            if (rateLimitGate) {
              await rateLimitGate.waitIfBlocked(signal);
            } else {
              await sleepAbortableMs(waitMs, signal);
            }
            continue;
          }
          requestTraces.push({
            provider: 'audible',
            region,
            mode: step.useKeywords ? 'keywords' : 'title',
            params: stepParams,
            url: stepUrl,
            resultCount: 0,
            status: 'rate_limited',
            error: err.status ? `HTTP ${err.status}` : err.message,
          });
          rateLimitExhausted = true;
          abortedStepLoop = true;
          break;
        }
        if (err instanceof AudibleUpstreamError && err.isTransient) {
          requestTraces.push({
            provider: 'audible',
            region,
            mode: step.useKeywords ? 'keywords' : 'title',
            params: stepParams,
            url: stepUrl,
            resultCount: 0,
            status: 'error',
            error: err.status ? `HTTP ${err.status}` : err.message,
          });
          // Stop fallback cascade immediately on 5xx/timeout to avoid amplifying upstream errors
          abortedStepLoop = true;
          break;
        }
        throw err;
      }
    }

    if (abortedStepLoop) {
      break;
    }

    const rawProducts = catalogRes?.products ?? [];
    requestTraces.push({
      provider: 'audible',
      region,
      mode: step.useKeywords ? 'keywords' : 'title',
      params: stepParams,
      url: stepUrl,
      resultCount: rawProducts.length,
      status: 'ok',
    });
    if (rawProducts.length > 0) {
      const parsed = rawProducts
        .slice(0, limit)
        .map((prod) => parseAudibleProduct(prod, region))
        .filter((item): item is AudibleBookMatch => item !== null);
      if (parsed.length > 0) {
        return {
          items: parsed,
          info: {
            originalTitle: rawTitle,
            originalAuthor: rawAuthor,
            appliedTitle: step.title || step.series || '',
            appliedAuthor: step.author,
            mode: step.useKeywords ? 'keywords' : 'title',
            fallbackUsed: step.reason !== 'direct',
            reason: step.reason,
            note: formatSearchAttemptNote(step, rawTitle, rawAuthor),
            attempts,
            requests: requestTraces,
          },
        };
      }
    }
  }

  return {
    items: [],
    info: {
      originalTitle: rawTitle,
      originalAuthor: rawAuthor,
      appliedTitle: lastStep?.title || lastStep?.series || rawTitle,
      appliedAuthor: lastStep?.author ?? rawAuthor,
      mode: lastStep?.useKeywords ? 'keywords' : 'title',
      fallbackUsed: attempts > 1 || lastStep?.reason !== 'direct',
      reason: lastStep?.reason ?? 'direct',
      note: null,
      attempts,
      ...(rateLimitExhausted ? { rateLimited: true } : {}),
      requests: requestTraces,
    },
  };
}

/**
 * Searches Audible + Audnexus by ASIN or title/author with resilient normalization/fallbacks,
 * returning both the Audnexus-enriched items and telemetry about which search query succeeded.
 */
export async function searchAudibleBooksWithMeta(
  params: {
    title?: string;
    author?: string;
    narrator?: string;
    publisher?: string;
    series?: string;
    seriesIndex?: string;
    asin?: string;
    region?: AudibleRegion;
    numResults?: number;
  },
  fetchFn: FetchLike = fetch,
  signal?: AbortSignal
): Promise<AudibleCatalogSearchResult> {
  const region: AudibleRegion = params.region ?? 'us';
  const limit = Math.max(1, Math.min(20, Math.trunc(params.numResults ?? 10)));
  const catalog = await searchAudibleCatalog(params, fetchFn, signal);
  if (catalog.items.length === 0) return catalog;

  const enriched = await enrichAudibleCandidates(catalog.items, region, fetchFn, signal, limit);
  return {
    items: enriched,
    info: catalog.info,
  };
}

interface RawAudnexusAuthorSummary {
  asin?: string;
  name?: string;
}

interface RawAudnexusAuthor {
  asin?: string;
  name?: string;
  description?: string;
  image?: string;
}

export function parseAudnexusAuthor(
  raw: RawAudnexusAuthor,
  region: AudibleRegion
): AudnexusAuthorMatch | null {
  const asin = cleanString(raw.asin);
  const name = cleanString(raw.name);
  if (!asin || !name) return null;

  return {
    asin,
    region,
    name,
    description: sanitizeAudibleHtml(raw.description),
    imageUrl: cleanString(raw.image),
  };
}

async function fetchAudnexusAuthorByAsin(
  asin: string,
  region: AudibleRegion,
  fetchFn: FetchLike,
  signal?: AbortSignal
): Promise<AudnexusAuthorMatch | null> {
  const url = `https://api.audnex.us/authors/${encodeURIComponent(asin)}?region=${encodeURIComponent(region)}`;
  const raw = await fetchJsonWithTimeout<RawAudnexusAuthor>(url, 6000, fetchFn, signal);
  if (!raw) return null;
  return parseAudnexusAuthor(raw, region);
}

/**
 * Searches Audnexus for author profiles (bio + portrait) by ASIN or author name.
 */
export async function searchAudnexusAuthors(
  params: {
    name?: string;
    asin?: string;
    region?: AudibleRegion;
  },
  fetchFn: FetchLike = fetch,
  signal?: AbortSignal
): Promise<AudnexusAuthorMatch[]> {
  if (signal?.aborted) {
    throw createAbortError('Author search cancelled');
  }

  const region: AudibleRegion = params.region ?? 'us';
  const cleanedAsin = params.asin?.trim().toUpperCase();

  if (cleanedAsin && /^[A-Z0-9]{10}$/.test(cleanedAsin)) {
    const match = await fetchAudnexusAuthorByAsin(cleanedAsin, region, fetchFn, signal);
    return match ? [match] : [];
  }

  const name = params.name?.trim() ?? '';
  if (!name) return [];

  const searchUrl = `https://api.audnex.us/authors?name=${encodeURIComponent(name)}&region=${encodeURIComponent(region)}`;
  const summaries = await fetchJsonWithTimeout<RawAudnexusAuthorSummary[]>(
    searchUrl,
    8000,
    fetchFn,
    signal
  );
  if (!Array.isArray(summaries) || summaries.length === 0) return [];

  const targetLower = name.toLowerCase();
  const seen = new Set<string>();
  const uniqueSummaries: Array<{ asin: string; name: string }> = [];
  for (const entry of summaries) {
    const asin = cleanString(entry?.asin);
    const entryName = cleanString(entry?.name);
    if (!asin || !entryName || seen.has(asin)) continue;
    seen.add(asin);
    uniqueSummaries.push({ asin, name: entryName });
  }

  // Prioritize exact name matches, then prefix/substring matches
  uniqueSummaries.sort((a, b) => {
    const aLower = a.name.toLowerCase();
    const bLower = b.name.toLowerCase();
    const score = (s: string) =>
      s === targetLower ? 3 : s.startsWith(targetLower) ? 2 : s.includes(targetLower) ? 1 : 0;
    return score(bLower) - score(aLower);
  });

  if (signal?.aborted) {
    throw createAbortError('Author search cancelled');
  }

  const details = await Promise.all(
    uniqueSummaries
      .slice(0, 6)
      .map((entry) => fetchAudnexusAuthorByAsin(entry.asin, region, fetchFn, signal))
  );

  return details.filter((item): item is AudnexusAuthorMatch => item !== null);
}

export interface AudibleChapterItem {
  title: string;
  startSec: number;
  endSec: number;
}

export interface AudibleChaptersResult {
  asin: string;
  region: AudibleRegion;
  runtimeLengthSec: number;
  chapters: AudibleChapterItem[];
}

/**
 * Fetches chapter markers for an audiobook ASIN from Audnexus (`GET /books/:asin/chapters`).
 */
export async function fetchAudibleChapters(
  asin: string,
  region: AudibleRegion = 'us',
  fetchFn: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<AudibleChaptersResult | null> {
  const cleanAsin = asin.trim().toUpperCase();
  if (!/^[A-Z0-9]{8,14}$/.test(cleanAsin)) {
    return null;
  }

  const url = `https://api.audnex.us/books/${encodeURIComponent(cleanAsin)}/chapters?region=${encodeURIComponent(region)}`;
  let raw: {
    runtimeLengthSec?: number;
    runtimeLengthMs?: number;
    chapters?: Array<{
      title?: string;
      startOffsetMs?: number;
      startOffsetSec?: number;
      lengthMs?: number;
    }>;
  } | null;
  try {
    raw = await fetchJsonWithTimeout(url, 15_000, fetchFn, signal, { throwOnError: true });
  } catch (err) {
    if (err instanceof AudibleUpstreamError) {
      throw new Error(
        err.status
          ? `Audnexus chapters request failed (${err.status})`
          : `Audnexus chapters request failed: ${err.message}`
      );
    }
    throw err;
  }
  if (!raw) {
    return null;
  }

  const rawChapters = Array.isArray(raw?.chapters) ? raw.chapters : [];
  const chapters: AudibleChapterItem[] = [];
  for (let i = 0; i < rawChapters.length; i++) {
    const ch = rawChapters[i]!;
    const startSec =
      typeof ch.startOffsetMs === 'number' && Number.isFinite(ch.startOffsetMs)
        ? Math.max(0, ch.startOffsetMs / 1000)
        : typeof ch.startOffsetSec === 'number' && Number.isFinite(ch.startOffsetSec)
          ? Math.max(0, ch.startOffsetSec)
          : null;
    if (startSec === null) continue;
    const lengthSec =
      typeof ch.lengthMs === 'number' && Number.isFinite(ch.lengthMs) && ch.lengthMs > 0
        ? ch.lengthMs / 1000
        : 0;
    const endSec = startSec + lengthSec;
    const title = (ch.title ?? '').trim() || `Chapter ${i + 1}`;
    chapters.push({
      title,
      startSec: Math.round(startSec * 1000) / 1000,
      endSec: Math.round(endSec * 1000) / 1000,
    });
  }

  const runtimeLengthSec =
    typeof raw?.runtimeLengthMs === 'number' && Number.isFinite(raw.runtimeLengthMs)
      ? Math.round(raw.runtimeLengthMs) / 1000
      : typeof raw?.runtimeLengthSec === 'number' && Number.isFinite(raw.runtimeLengthSec)
        ? raw.runtimeLengthSec
        : chapters.length > 0
          ? chapters[chapters.length - 1]!.endSec
          : 0;

  return {
    asin: cleanAsin,
    region,
    runtimeLengthSec,
    chapters,
  };
}

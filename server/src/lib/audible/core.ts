import { detectDramatizedMetadata, stripDramatizedFromTitle } from '../dramatized';
import { createAbortError } from '../ffprobe';
import { normalizeStringList, parsePublishedDateString } from '../metadata-utils';
import { BodyTooLargeError, readStreamWithLimit } from '../read-body';
import { sanitizeAudibleHtml } from './html-sanitize';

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

export function parseRetryAfterHeaderMs(header: string | null): number | null {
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

export function normalizeLanguage(val: unknown): string | null {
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

export function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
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
  opts?: { throwOnError?: boolean; maxBytes?: number; providerName?: string }
): Promise<T | null> {
  const providerName = opts?.providerName ?? 'Audible';
  if (signal?.aborted) {
    throw createAbortError(`${providerName} request cancelled`);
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
      throw createAbortError(`${providerName} request cancelled`);
    }
    return JSON.parse(rawText) as T;
  } catch (err) {
    if (signal?.aborted) {
      throw createAbortError(`${providerName} request cancelled`);
    }
    if (err instanceof AudibleUpstreamError) {
      throw err;
    }
    if (throwOnError) {
      if (err instanceof BodyTooLargeError) {
        throw new AudibleUpstreamError(`${providerName} response exceeded maximum allowed size`, {
          isTransient: false,
        });
      }
      const isTimeout = err instanceof Error && err.name === 'AbortError';
      throw new AudibleUpstreamError(
        isTimeout
          ? `${providerName} request timed out after ${timeoutMs}ms`
          : err instanceof Error
            ? `${providerName} request failed: ${err.message}`
            : `${providerName} request failed`,
        { isTransient: true }
      );
    }
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

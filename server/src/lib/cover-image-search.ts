import { isSafeRemoteImageUrl } from './audible/remote-image';
import { decodeHtmlEntities } from './html-entities';
import { readStreamWithLimit } from './read-body';

export interface CoverImageSearchResult {
  title: string;
  imageUrl: string;
  thumbnailUrl: string;
  width: number | null;
  height: number | null;
  sourceUrl: string | null;
}

export interface CoverImageSearchResponse {
  results: CoverImageSearchResult[];
}

export interface CoverImageSearchOptions {
  limit?: number;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

const REQUEST_TIMEOUT_MS = 10_000;
const MAX_SEARCH_HTML_BYTES = 5 * 1024 * 1024;
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function isValidHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export async function searchBingImages(
  query: string,
  limit = 24,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<CoverImageSearchResult[]> {
  const count = Math.max(1, Math.min(35, Math.round(limit)));
  const url = `https://www.bing.com/images/async?q=${encodeURIComponent(query)}&first=1&count=${count}&mmasync=1`;

  const controller = new AbortController();
  if (signal?.aborted) {
    controller.abort();
  }
  const onExternalAbort = () => controller.abort();
  signal?.addEventListener('abort', onExternalAbort, { once: true });
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const res = await fetchImpl(url, {
      headers: {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new Error(`Bing image search failed (HTTP ${res.status})`);
    }

    let html: string;
    if (res.body) {
      const bytes = await readStreamWithLimit(res.body, MAX_SEARCH_HTML_BYTES, controller.signal);
      html = new TextDecoder('utf-8').decode(bytes);
    } else {
      html = await res.text();
      if (html.length > MAX_SEARCH_HTML_BYTES) {
        throw new Error('Bing image search response exceeded maximum allowed size');
      }
    }

    const results: CoverImageSearchResult[] = [];
    const seen = new Set<string>();
    const attrRegex = /\bm="([^"]+)"/g;

    for (const match of html.matchAll(attrRegex)) {
      if (results.length >= limit) break;
      const rawAttr = match[1];
      if (!rawAttr?.includes('murl')) continue;

      let parsed: {
        murl?: unknown;
        turl?: unknown;
        purl?: unknown;
        t?: unknown;
        desc?: unknown;
      };
      try {
        parsed = JSON.parse(decodeHtmlEntities(rawAttr)) as typeof parsed;
      } catch {
        continue;
      }

      if (typeof parsed.murl !== 'string') continue;
      const imageUrl = parsed.murl.trim();
      // Only return public HTTPS URLs that fetchRemoteImage can actually download
      if (!isSafeRemoteImageUrl(imageUrl)) continue;
      if (seen.has(imageUrl)) continue;
      seen.add(imageUrl);

      const thumbnailUrl =
        typeof parsed.turl === 'string' && isSafeRemoteImageUrl(parsed.turl.trim())
          ? parsed.turl.trim()
          : imageUrl;
      const sourceUrl = isValidHttpUrl(parsed.purl) ? parsed.purl.trim() : null;
      const rawTitle =
        typeof parsed.t === 'string' && parsed.t.trim()
          ? parsed.t.trim()
          : typeof parsed.desc === 'string' && parsed.desc.trim()
            ? parsed.desc.trim()
            : query;

      results.push({
        title: rawTitle,
        imageUrl,
        thumbnailUrl,
        width: null,
        height: null,
        sourceUrl,
      });
    }

    return results;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

const COVER_SEARCH_CACHE_TTL_MS = 5 * 60_000;
const COVER_SEARCH_CACHE_MAX_ENTRIES = 50;
const coverSearchCache = new Map<
  string,
  { results: CoverImageSearchResult[]; expiresAtMs: number }
>();

export async function searchCoverImages(
  rawQuery: string,
  options: CoverImageSearchOptions = {}
): Promise<CoverImageSearchResponse> {
  const query = rawQuery.trim();
  const limit = Math.max(1, Math.min(30, options.limit ?? 24));
  const fetchImpl = options.fetchImpl ?? fetch;

  if (!query) {
    return { results: [] };
  }

  const useCache = !options.fetchImpl || options.fetchImpl === fetch;
  const cacheKey = `${query.toLowerCase()}::${limit}`;
  if (useCache) {
    const cached = coverSearchCache.get(cacheKey);
    if (cached && cached.expiresAtMs > Date.now()) {
      return { results: cached.results };
    }
    if (cached) coverSearchCache.delete(cacheKey);
  }

  const results = await searchBingImages(query, limit, fetchImpl, options.signal);
  if (useCache && results.length > 0) {
    if (coverSearchCache.size >= COVER_SEARCH_CACHE_MAX_ENTRIES) {
      const oldestKey = coverSearchCache.keys().next().value;
      if (oldestKey !== undefined) coverSearchCache.delete(oldestKey);
    }
    coverSearchCache.set(cacheKey, {
      results,
      expiresAtMs: Date.now() + COVER_SEARCH_CACHE_TTL_MS,
    });
  }
  return { results };
}

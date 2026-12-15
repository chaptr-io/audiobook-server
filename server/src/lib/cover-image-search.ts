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
}

const REQUEST_TIMEOUT_MS = 10_000;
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

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init?: RequestInit
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

export async function searchBingImages(
  query: string,
  limit = 24,
  fetchImpl: typeof fetch = fetch
): Promise<CoverImageSearchResult[]> {
  const count = Math.max(1, Math.min(35, Math.round(limit)));
  const url = `https://www.bing.com/images/async?q=${encodeURIComponent(query)}&first=1&count=${count}&mmasync=1`;
  const res = await fetchWithTimeout(fetchImpl, url, {
    headers: {
      'User-Agent': BROWSER_USER_AGENT,
      Accept: 'text/html,application/xhtml+xml',
      'Accept-Language': 'en-US,en;q=0.9',
    },
  });
  if (!res.ok) {
    throw new Error(`Bing image search failed (HTTP ${res.status})`);
  }

  const html = await res.text();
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

    if (!isValidHttpUrl(parsed.murl)) continue;
    const imageUrl = parsed.murl.trim();
    if (seen.has(imageUrl)) continue;
    seen.add(imageUrl);

    const thumbnailUrl = isValidHttpUrl(parsed.turl) ? parsed.turl.trim() : imageUrl;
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
}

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

  const results = await searchBingImages(query, limit, fetchImpl);
  return { results };
}

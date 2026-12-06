import {
  cleanString,
  sanitizeAudibleHtml,
  type AudibleBookMatch,
  type AudibleRegion,
} from '../audible';
import { normalizeStringList, parsePublishedDateString } from '../metadata-utils';
import type { ProviderSearchOptions } from './types';

const ITUNES_COUNTRY_MAP: Record<AudibleRegion, string> = {
  us: 'US',
  uk: 'GB',
  ca: 'CA',
  au: 'AU',
  de: 'DE',
  fr: 'FR',
  es: 'ES',
  it: 'IT',
  in: 'IN',
  jp: 'JP',
};

interface ItunesAudiobookResult {
  collectionId?: number;
  collectionName?: string;
  collectionCensoredName?: string;
  artistName?: string;
  description?: string;
  copyright?: string;
  releaseDate?: string;
  primaryGenreName?: string;
  artworkUrl100?: string;
  artworkUrl60?: string;
  collectionExplicitness?: string;
  collectionViewUrl?: string;
  country?: string;
}

interface ItunesSearchResponse {
  resultCount?: number;
  results?: ItunesAudiobookResult[];
}

export function upgradeItunesArtworkUrl(url: string | null | undefined): string | null {
  const cleaned = cleanString(url);
  if (!cleaned) return null;
  return cleaned
    .replace(/^http:\/\//i, 'https://')
    .replace(/\/\d+x\d+bb\.(jpg|jpeg|png|webp)$/i, '/1200x1200bb.$1');
}

function stripUnabridgedSuffix(title: string): { title: string; abridged: boolean } {
  const abridgedMatch = /\s*\((Abridged)\)\s*$/i.test(title);
  const cleaned = title
    .replace(/\s*\((Unabridged|Abridged)\)\s*$/i, '')
    .trim();
  return { title: cleaned || title, abridged: abridgedMatch };
}

export function parseItunesAudiobookItem(
  item: ItunesAudiobookResult,
  region: AudibleRegion
): AudibleBookMatch | null {
  const rawTitle = cleanString(item.collectionName) ?? cleanString(item.collectionCensoredName);
  if (!rawTitle) return null;

  const { title, abridged } = stripUnabridgedSuffix(rawTitle);
  const authors = normalizeStringList(
    cleanString(item.artistName)
      ? item.artistName!.split(/\s*[,&]\s*|\s+and\s+/i)
      : []
  );

  const rawDate = cleanString(item.releaseDate);
  const dateOnly = rawDate ? rawDate.slice(0, 10) : null;
  const parsedDate = parsePublishedDateString(dateOnly);

  const publisher = cleanString(item.copyright)
    ?.replace(/^(?:©|℗|\(P\)|\(C\))\s*\d{4}\s*/i, '')
    .trim() || null;

  const genres = normalizeStringList(item.primaryGenreName ? [item.primaryGenreName] : []);
  const description = item.description ? sanitizeAudibleHtml(item.description) : null;
  const coverUrl = upgradeItunesArtworkUrl(item.artworkUrl100 ?? item.artworkUrl60);
  const externalId = item.collectionId ? `itunes:${item.collectionId}` : `itunes:${title.toLowerCase()}`;

  return {
    asin: '',
    externalId,
    sourceUrl: cleanString(item.collectionViewUrl),
    region,
    title,
    subtitle: null,
    authors,
    narrators: [],
    seriesList: [],
    publisher,
    publishedYear: parsedDate.publishedYear,
    publishedDate: parsedDate.publishedDate,
    genres,
    tags: [],
    language: null,
    isbn: null,
    explicit: item.collectionExplicitness === 'explicit',
    abridged,
    description,
    coverUrl,
    durationSec: null,
    source: 'itunes',
  };
}

export async function searchItunesAudiobooks(
  opts: ProviderSearchOptions
): Promise<AudibleBookMatch[]> {
  const region = opts.region ?? 'us';
  const fetchFn = opts.fetchFn ?? fetch;
  const limit = Math.min(Math.max(opts.limit ?? 12, 1), 25);

  const parts = [cleanString(opts.title), cleanString(opts.author), cleanString(opts.isbn)].filter(
    (v): v is string => Boolean(v)
  );
  if (parts.length === 0) return [];

  const params = new URLSearchParams({
    media: 'audiobook',
    entity: 'audiobook',
    term: parts.join(' '),
    country: ITUNES_COUNTRY_MAP[region] ?? 'US',
    limit: String(limit),
  });

  const controller = new AbortController();
  const onAbort = () => controller.abort();
  opts.signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), 12000);

  try {
    const res = await fetchFn(`https://itunes.apple.com/search?${params.toString()}`, {
      method: 'GET',
      headers: { Accept: 'application/json', 'User-Agent': 'AudiobookServer/1.0' },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Apple Books search failed (HTTP ${res.status})`);
    }
    const data = (await res.json()) as ItunesSearchResponse;
    const results = Array.isArray(data.results) ? data.results : [];
    const seen = new Set<string>();
    const items: AudibleBookMatch[] = [];
    for (const raw of results) {
      const parsed = parseItunesAudiobookItem(raw, region);
      if (!parsed) continue;
      const key = parsed.externalId ?? parsed.title;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push(parsed);
    }
    return items;
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onAbort);
  }
}

import {
  type AudibleBookMatch,
  type AudibleRegion,
  AudibleUpstreamError,
  cleanString,
  fetchJsonWithTimeout,
  isAbortError,
  normalizeRating,
  normalizeRatingCount,
  sanitizeAudibleHtml,
} from '../audible';
import { detectDramatizedMetadata, stripDramatizedFromTitle } from '../dramatized';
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
  trackId?: number;
  trackName?: string;
  trackCensoredName?: string;
  artistName?: string;
  description?: string;
  copyright?: string;
  releaseDate?: string;
  primaryGenreName?: string;
  genres?: string[];
  artworkUrl100?: string;
  artworkUrl60?: string;
  collectionExplicitness?: string;
  collectionViewUrl?: string;
  trackViewUrl?: string;
  averageUserRating?: number;
  userRatingCount?: number;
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
  const cleaned = title.replace(/\s*\((Unabridged|Abridged)\)\s*$/i, '').trim();
  return { title: cleaned || title, abridged: abridgedMatch };
}

export function parseItunesAudiobookItem(
  item: ItunesAudiobookResult,
  region: AudibleRegion,
  preferEbookEdition = false
): AudibleBookMatch | null {
  const rawTitle = preferEbookEdition
    ? (cleanString(item.trackName) ??
      cleanString(item.trackCensoredName) ??
      cleanString(item.collectionName) ??
      cleanString(item.collectionCensoredName))
    : (cleanString(item.collectionName) ?? cleanString(item.collectionCensoredName));
  if (!rawTitle) return null;

  const { title, abridged } = preferEbookEdition
    ? { title: rawTitle, abridged: false }
    : stripUnabridgedSuffix(rawTitle);
  const authors = normalizeStringList(
    cleanString(item.artistName) ? item.artistName!.split(/\s*[,&]\s*|\s+and\s+/i) : []
  );

  const rawDate = cleanString(item.releaseDate);
  const dateOnly = rawDate ? rawDate.slice(0, 10) : null;
  const parsedDate = parsePublishedDateString(dateOnly);

  const publisher =
    cleanString(item.copyright)
      ?.replace(/^(?:©|℗|\(P\)|\(C\))\s*\d{4}\s*/i, '')
      .trim() || null;

  const genres = normalizeStringList(
    preferEbookEdition && Array.isArray(item.genres) && item.genres.length > 0
      ? item.genres
      : item.primaryGenreName
        ? [item.primaryGenreName]
        : []
  );
  const description = item.description ? sanitizeAudibleHtml(item.description) : null;
  const coverUrl = upgradeItunesArtworkUrl(item.artworkUrl100 ?? item.artworkUrl60);
  const numericId = preferEbookEdition
    ? (item.trackId ?? item.collectionId)
    : (item.collectionId ?? item.trackId);
  const externalId = numericId ? `itunes:${numericId}` : `itunes:${title.toLowerCase()}`;
  const sourceUrl = preferEbookEdition
    ? (cleanString(item.trackViewUrl) ?? cleanString(item.collectionViewUrl))
    : (cleanString(item.collectionViewUrl) ?? cleanString(item.trackViewUrl));

  const dramatized = preferEbookEdition ? false : detectDramatizedMetadata({ title, publisher });
  const rating = normalizeRating(item.averageUserRating);
  const ratingCount = normalizeRatingCount(item.userRatingCount);

  return {
    asin: '',
    externalId,
    sourceUrl,
    region,
    title: dramatized ? stripDramatizedFromTitle(title) : title,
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
    dramatized,
    description,
    coverUrl,
    durationSec: null,
    rating,
    ratingCount,
    source: 'itunes',
  };
}

export async function searchItunesAudiobooks(
  opts: ProviderSearchOptions
): Promise<AudibleBookMatch[]> {
  const region = opts.region ?? 'us';
  const fetchFn = opts.fetchFn ?? fetch;
  const limit = Math.min(Math.max(opts.limit ?? 12, 1), 25);

  const titlePart = cleanString(opts.title);
  const authorPart = cleanString(opts.author);
  const isbnPart = cleanString(opts.isbn);
  // Apple iTunes does not index print ISBNs alongside title+author; only fall back to isbn when title/author are absent
  const parts =
    titlePart || authorPart
      ? [titlePart, authorPart].filter((v): v is string => Boolean(v))
      : isbnPart
        ? [isbnPart]
        : [];
  if (parts.length === 0) return [];

  const isEbook = Boolean(opts.preferEbookEdition);
  const mediaEntity = isEbook ? 'ebook' : 'audiobook';
  const term = parts.join(' ');
  const country = ITUNES_COUNTRY_MAP[region] ?? 'US';
  const params = new URLSearchParams({
    media: mediaEntity,
    entity: mediaEntity,
    term,
    country,
    limit: String(limit),
  });
  const url = `https://itunes.apple.com/search?${params.toString()}`;
  const traceParams: Record<string, string> = { term, country, limit: String(limit) };

  try {
    const data = await fetchJsonWithTimeout<ItunesSearchResponse>(
      url,
      12000,
      fetchFn,
      opts.signal,
      { throwOnError: true, providerName: 'Apple Books' }
    );
    const results = Array.isArray(data?.results) ? data.results : [];
    const seen = new Set<string>();
    const items: AudibleBookMatch[] = [];
    for (const raw of results) {
      const parsed = parseItunesAudiobookItem(raw, region, isEbook);
      if (!parsed) continue;
      const key = parsed.externalId ?? parsed.title;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push(parsed);
    }
    opts.onRequest?.({
      provider: 'itunes',
      region,
      mode: 'keywords',
      params: traceParams,
      url,
      resultCount: items.length,
      status: 'ok',
    });
    return items;
  } catch (err) {
    if (!isAbortError(err) && !opts.signal?.aborted) {
      const isRateLimited = err instanceof AudibleUpstreamError && err.status === 429;
      opts.onRequest?.({
        provider: 'itunes',
        region,
        mode: 'keywords',
        params: traceParams,
        url,
        resultCount: 0,
        status: isRateLimited ? 'rate_limited' : 'error',
        error:
          err instanceof AudibleUpstreamError && err.status
            ? `HTTP ${err.status}`
            : err instanceof Error
              ? err.message
              : 'Request failed',
      });
    }
    if (err instanceof AudibleUpstreamError) {
      throw new Error(
        err.status
          ? `Apple Books search failed (HTTP ${err.status})`
          : `Apple Books search failed: ${err.message}`
      );
    }
    throw err;
  }
}

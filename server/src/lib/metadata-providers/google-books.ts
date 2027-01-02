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
import { normalizeStringList, parsePublishedDateString } from '../metadata-utils';
import type { ProviderSearchOptions } from './types';

interface GoogleBooksIndustryIdentifier {
  type?: string;
  identifier?: string;
}

interface GoogleBooksVolumeInfo {
  title?: string;
  subtitle?: string;
  authors?: string[];
  publisher?: string;
  publishedDate?: string;
  description?: string;
  industryIdentifiers?: GoogleBooksIndustryIdentifier[];
  categories?: string[];
  language?: string;
  maturityRating?: string;
  averageRating?: number;
  ratingsCount?: number;
  imageLinks?: {
    extraLarge?: string;
    large?: string;
    medium?: string;
    small?: string;
    thumbnail?: string;
    smallThumbnail?: string;
  };
  infoLink?: string;
  canonicalVolumeLink?: string;
}

interface GoogleBooksVolume {
  id?: string;
  volumeInfo?: GoogleBooksVolumeInfo;
}

interface GoogleBooksResponse {
  totalItems?: number;
  items?: GoogleBooksVolume[];
}

const ISO_LANG_MAP: Record<string, string> = {
  en: 'English',
  de: 'German',
  fr: 'French',
  es: 'Spanish',
  it: 'Italian',
  pt: 'Portuguese',
  ja: 'Japanese',
  zh: 'Chinese',
  ko: 'Korean',
  ru: 'Russian',
  nl: 'Dutch',
  sv: 'Swedish',
  pl: 'Polish',
};

export function upgradeGoogleBooksCoverUrl(
  imageLinks?: GoogleBooksVolumeInfo['imageLinks']
): string | null {
  if (!imageLinks) return null;
  const raw =
    cleanString(imageLinks.extraLarge) ??
    cleanString(imageLinks.large) ??
    cleanString(imageLinks.medium) ??
    cleanString(imageLinks.thumbnail) ??
    cleanString(imageLinks.smallThumbnail);
  if (!raw) return null;

  try {
    const url = new URL(raw.replace(/^http:\/\//i, 'https://'));
    url.searchParams.delete('edge');
    if (url.searchParams.get('zoom') === '1' || url.searchParams.get('zoom') === '5') {
      url.searchParams.set('zoom', '0');
    }
    return url.toString();
  } catch {
    return raw.replace(/^http:\/\//i, 'https://');
  }
}

function extractIsbn(identifiers?: GoogleBooksIndustryIdentifier[]): string | null {
  if (!Array.isArray(identifiers)) return null;
  const isbn13 = identifiers.find((i) => i.type === 'ISBN_13')?.identifier;
  if (isbn13) return cleanString(isbn13);
  const isbn10 = identifiers.find((i) => i.type === 'ISBN_10')?.identifier;
  return cleanString(isbn10);
}

export function parseGoogleBooksVolume(
  vol: GoogleBooksVolume,
  region: AudibleRegion
): AudibleBookMatch | null {
  const info = vol.volumeInfo;
  if (!info) return null;
  const title = cleanString(info.title);
  if (!title) return null;

  const parsedDate = parsePublishedDateString(cleanString(info.publishedDate));
  const rawLang = cleanString(info.language)?.toLowerCase() ?? null;
  const language = rawLang ? (ISO_LANG_MAP[rawLang] ?? rawLang.toUpperCase()) : null;

  const rawSourceUrl = cleanString(info.infoLink) ?? cleanString(info.canonicalVolumeLink);
  let sourceUrl: string | null = null;
  if (rawSourceUrl) {
    try {
      const parsedUrl = new URL(rawSourceUrl);
      if (parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:') {
        if (parsedUrl.protocol === 'http:') parsedUrl.protocol = 'https:';
        sourceUrl = parsedUrl.toString();
      }
    } catch {
      sourceUrl = null;
    }
  }

  return {
    asin: '',
    externalId: vol.id ? `gb:${vol.id}` : `gb:${title.toLowerCase()}`,
    sourceUrl,
    region,
    title,
    subtitle: cleanString(info.subtitle),
    authors: normalizeStringList(info.authors ?? []),
    narrators: [],
    seriesList: [],
    publisher: cleanString(info.publisher),
    publishedYear: parsedDate.publishedYear,
    publishedDate: parsedDate.publishedDate,
    genres: normalizeStringList(info.categories ?? []),
    tags: [],
    language,
    isbn: extractIsbn(info.industryIdentifiers),
    explicit: info.maturityRating === 'MATURE',
    abridged: false,
    description: info.description ? sanitizeAudibleHtml(info.description) : null,
    coverUrl: upgradeGoogleBooksCoverUrl(info.imageLinks),
    durationSec: null,
    rating: normalizeRating(info.averageRating),
    ratingCount: normalizeRatingCount(info.ratingsCount),
    source: 'google_books',
  };
}

export async function searchGoogleBooks(opts: ProviderSearchOptions): Promise<AudibleBookMatch[]> {
  const region = opts.region ?? 'us';
  const fetchFn = opts.fetchFn ?? fetch;
  const limit = Math.min(Math.max(opts.limit ?? 12, 1), 25);

  const queryParts: string[] = [];
  const rawIsbn = cleanString(opts.isbn)?.replace(/[^0-9Xx]/g, '') ?? '';
  const isbn = /^(?:\d{9}[\dX]|\d{13})$/i.test(rawIsbn) ? rawIsbn.toUpperCase() : '';
  const title = cleanString(opts.title);
  const author = cleanString(opts.author);

  const formatGoogleTerm = (value: string) => {
    const cleaned = value.replace(/"/g, ' ').replace(/\s+/g, ' ').trim();
    return /[\s:-]/.test(cleaned) ? `"${cleaned}"` : cleaned;
  };
  if (isbn) {
    queryParts.push(`isbn:${isbn}`);
  } else {
    if (title) queryParts.push(`intitle:${formatGoogleTerm(title)}`);
    if (author) queryParts.push(`inauthor:${formatGoogleTerm(author)}`);
  }
  if (queryParts.length === 0) return [];

  const q = queryParts.join(' ');
  const publicParams = new URLSearchParams({
    q,
    maxResults: String(limit),
    printType: 'books',
  });
  const sanitizedUrl = `https://www.googleapis.com/books/v1/volumes?${publicParams.toString()}`;
  const traceParams: Record<string, string> = {
    q,
    maxResults: String(limit),
    printType: 'books',
  };
  const traceMode = isbn ? 'isbn' : 'title';

  const params = new URLSearchParams(publicParams);
  const apiKey = cleanString(opts.googleBooksApiKey ?? process.env.GOOGLE_BOOKS_API_KEY);
  if (apiKey) {
    params.set('key', apiKey);
  }

  const scrubApiKey = (msg: string) => msg.replace(/([?&]key=)[^&\s]+/gi, '$1[redacted]');

  try {
    const data = await fetchJsonWithTimeout<GoogleBooksResponse>(
      `https://www.googleapis.com/books/v1/volumes?${params.toString()}`,
      12000,
      fetchFn,
      opts.signal,
      { throwOnError: true, providerName: 'Google Books' }
    );
    const volumes = Array.isArray(data?.items) ? data.items : [];
    const seen = new Set<string>();
    const items: AudibleBookMatch[] = [];
    for (const vol of volumes) {
      const parsed = parseGoogleBooksVolume(vol, region);
      if (!parsed) continue;
      const key = parsed.externalId ?? parsed.title;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push(parsed);
    }
    opts.onRequest?.({
      provider: 'google_books',
      mode: traceMode,
      params: traceParams,
      url: sanitizedUrl,
      resultCount: items.length,
      status: 'ok',
    });
    return items;
  } catch (err) {
    const safeErrorMessage = err instanceof Error ? scrubApiKey(err.message) : 'Request failed';
    if (!isAbortError(err) && !opts.signal?.aborted) {
      const isRateLimited = err instanceof AudibleUpstreamError && err.status === 429;
      opts.onRequest?.({
        provider: 'google_books',
        mode: traceMode,
        params: traceParams,
        url: sanitizedUrl,
        resultCount: 0,
        status: isRateLimited ? 'rate_limited' : 'error',
        error:
          err instanceof AudibleUpstreamError && err.status
            ? `HTTP ${err.status}`
            : safeErrorMessage,
      });
    }
    if (err instanceof AudibleUpstreamError) {
      if (err.status === 429) {
        throw new Error(
          'Google Books rate-limited this request (HTTP 429). Try Open Library or Apple Books, or set GOOGLE_BOOKS_API_KEY in your environment.'
        );
      }
      throw new Error(
        err.status
          ? `Google Books search failed (HTTP ${err.status})`
          : `Google Books search failed: ${safeErrorMessage}`
      );
    }
    throw err;
  }
}

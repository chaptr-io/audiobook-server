import {
  type AudibleBookMatch,
  type AudibleRegion,
  AudibleUpstreamError,
  cleanString,
  fetchJsonWithTimeout,
  isAbortError,
  normalizeRating,
  normalizeRatingCount,
} from '../audible';
import { normalizeStringList } from '../metadata-utils';
import type { ProviderSearchOptions } from './types';

interface OpenLibraryDoc {
  key?: string;
  title?: string;
  subtitle?: string;
  author_name?: string[];
  publisher?: string[];
  first_publish_year?: number;
  subject?: string[];
  isbn?: string[];
  language?: string[];
  cover_i?: number;
  ratings_average?: number;
  ratings_count?: number;
}

interface OpenLibrarySearchResponse {
  numFound?: number;
  docs?: OpenLibraryDoc[];
}

export const OL_LANG_MAP: Record<string, string> = {
  eng: 'English',
  ger: 'German',
  deu: 'German',
  fre: 'French',
  fra: 'French',
  spa: 'Spanish',
  ita: 'Italian',
  por: 'Portuguese',
  jpn: 'Japanese',
  chi: 'Chinese',
  zho: 'Chinese',
  rus: 'Russian',
  dut: 'Dutch',
  nld: 'Dutch',
};

export function parseOpenLibraryDoc(
  doc: OpenLibraryDoc,
  region: AudibleRegion
): AudibleBookMatch | null {
  const title = cleanString(doc.title);
  if (!title) return null;

  const key = cleanString(doc.key);
  const coverUrl =
    typeof doc.cover_i === 'number' && Number.isFinite(doc.cover_i) && doc.cover_i > 0
      ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg`
      : null;

  const publishedYear =
    typeof doc.first_publish_year === 'number' &&
    doc.first_publish_year >= 1000 &&
    doc.first_publish_year <= 2100
      ? doc.first_publish_year
      : null;

  const rawIsbns = Array.isArray(doc.isbn) ? doc.isbn : [];
  const isbn =
    rawIsbns.find((i) => i.replace(/[^0-9]/g, '').length === 13) ??
    rawIsbns.find((i) => i.replace(/[^0-9Xx]/g, '').length === 10) ??
    null;

  const rawLang = Array.isArray(doc.language) ? cleanString(doc.language[0])?.toLowerCase() : null;
  const language = rawLang ? (OL_LANG_MAP[rawLang] ?? rawLang.toUpperCase()) : null;

  const publisher = Array.isArray(doc.publisher) ? cleanString(doc.publisher[0]) : null;
  const genres = normalizeStringList((doc.subject ?? []).slice(0, 6));

  return {
    asin: '',
    externalId: key ? `ol:${key}` : `ol:${title.toLowerCase()}`,
    sourceUrl: key && key.startsWith('/') ? `https://openlibrary.org${key}` : null,
    region,
    title,
    subtitle: cleanString(doc.subtitle),
    authors: normalizeStringList(doc.author_name ?? []),
    narrators: [],
    seriesList: [],
    publisher,
    publishedYear,
    publishedDate: publishedYear ? String(publishedYear) : null,
    genres,
    tags: [],
    language,
    isbn: cleanString(isbn),
    explicit: false,
    abridged: false,
    description: null,
    coverUrl,
    durationSec: null,
    rating: normalizeRating(doc.ratings_average),
    ratingCount: normalizeRatingCount(doc.ratings_count),
    source: 'open_library',
  };
}

export async function searchOpenLibrary(opts: ProviderSearchOptions): Promise<AudibleBookMatch[]> {
  const region = opts.region ?? 'us';
  const fetchFn = opts.fetchFn ?? fetch;
  const limit = Math.min(Math.max(opts.limit ?? 12, 1), 25);

  const params = new URLSearchParams({
    limit: String(limit),
    fields:
      'key,title,subtitle,author_name,publisher,first_publish_year,subject,isbn,language,cover_i,ratings_average,ratings_count',
  });

  const rawIsbn = cleanString(opts.isbn)?.replace(/[^0-9Xx]/g, '') ?? '';
  const isbn = /^(?:\d{9}[\dX]|\d{13})$/i.test(rawIsbn) ? rawIsbn.toUpperCase() : '';
  const title = cleanString(opts.title);
  const author = cleanString(opts.author);

  const traceParams: Record<string, string> = {};
  if (isbn) {
    params.set('isbn', isbn);
    traceParams.isbn = isbn;
  } else {
    if (title) {
      params.set('title', title);
      traceParams.title = title;
    }
    if (author) {
      params.set('author', author);
      traceParams.author = author;
    }
  }

  if (!isbn && !title && !author) return [];

  const url = `https://openlibrary.org/search.json?${params.toString()}`;
  const traceMode = isbn ? 'isbn' : 'title';

  try {
    const data = await fetchJsonWithTimeout<OpenLibrarySearchResponse>(
      url,
      12000,
      fetchFn,
      opts.signal,
      { throwOnError: true, providerName: 'Open Library' }
    );
    const docs = Array.isArray(data?.docs) ? data.docs : [];
    const seen = new Set<string>();
    const items: AudibleBookMatch[] = [];
    for (const doc of docs) {
      const parsed = parseOpenLibraryDoc(doc, region);
      if (!parsed) continue;
      const key = parsed.externalId ?? parsed.title;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push(parsed);
    }
    opts.onRequest?.({
      provider: 'open_library',
      mode: traceMode,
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
        provider: 'open_library',
        mode: traceMode,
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
          ? `Open Library search failed (HTTP ${err.status})`
          : `Open Library search failed: ${err.message}`
      );
    }
    throw err;
  }
}

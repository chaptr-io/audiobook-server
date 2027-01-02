import {
  type AudibleBookMatch,
  type AudibleRegion,
  AudibleUpstreamError,
  cleanString,
  fetchJsonWithTimeout,
  isAbortError,
  stripHtmlToText,
} from '../audible';
import { normalizeStringList } from '../metadata-utils';
import { OL_LANG_MAP } from './open-library';
import type { ProviderSearchOptions } from './types';

function normalizeArchiveLanguage(raw: string | null): string | null {
  if (!raw) return null;
  const lower = raw.trim().toLowerCase();
  return OL_LANG_MAP[lower] ?? raw;
}

interface InternetArchiveDoc {
  identifier?: string;
  title?: string | string[];
  creator?: string | string[];
  description?: string | string[];
  publisher?: string | string[];
  year?: string | number;
  subject?: string | string[];
  language?: string | string[];
  mediatype?: string;
}

interface InternetArchiveResponse {
  response?: {
    numFound?: number;
    docs?: InternetArchiveDoc[];
  };
}

function firstString(val: string | string[] | undefined): string | null {
  if (typeof val === 'string') return cleanString(val);
  if (Array.isArray(val)) {
    for (const item of val) {
      const cleaned = cleanString(item);
      if (cleaned) return cleaned;
    }
  }
  return null;
}

function toStringArray(val: string | string[] | undefined): string[] {
  if (typeof val === 'string') {
    const cleaned = cleanString(val);
    return cleaned ? [cleaned] : [];
  }
  if (Array.isArray(val)) {
    return val.map((v) => cleanString(v)).filter((v): v is string => Boolean(v));
  }
  return [];
}

function escapeLuceneTerm(raw: string): string {
  return raw.replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function parseInternetArchiveDoc(
  doc: InternetArchiveDoc,
  region: AudibleRegion
): AudibleBookMatch | null {
  const title = firstString(doc.title);
  const identifier = cleanString(doc.identifier);
  if (!title || !identifier) return null;

  const yearRaw =
    typeof doc.year === 'number'
      ? doc.year
      : typeof doc.year === 'string'
        ? Number.parseInt(doc.year, 10)
        : Number.NaN;
  const publishedYear =
    Number.isFinite(yearRaw) && yearRaw >= 1000 && yearRaw <= 2100 ? yearRaw : null;

  const authors = normalizeStringList(toStringArray(doc.creator));
  const subjects = normalizeStringList(toStringArray(doc.subject).slice(0, 6));
  const rawDescription = firstString(doc.description);
  const description = stripHtmlToText(rawDescription);

  return {
    asin: '',
    externalId: `ia:${identifier}`,
    sourceUrl: `https://archive.org/details/${encodeURIComponent(identifier)}`,
    region,
    title,
    subtitle: null,
    authors,
    narrators: [],
    seriesList: [],
    publisher: firstString(doc.publisher),
    publishedYear,
    publishedDate: publishedYear ? String(publishedYear) : null,
    genres: subjects,
    tags: [],
    language: normalizeArchiveLanguage(firstString(doc.language)),
    isbn: null,
    explicit: false,
    abridged: false,
    description,
    coverUrl: `https://archive.org/services/img/${encodeURIComponent(identifier)}`,
    durationSec: null,
    source: 'internet_archive',
  };
}

export async function searchInternetArchiveMetadata(
  opts: ProviderSearchOptions
): Promise<AudibleBookMatch[]> {
  const region = opts.region ?? 'us';
  const fetchFn = opts.fetchFn ?? fetch;
  const limit = Math.min(Math.max(opts.limit ?? 10, 1), 25);

  const title = cleanString(opts.title);
  const author = cleanString(opts.author);
  const rawIsbn = cleanString(opts.isbn)?.replace(/[^0-9Xx]/g, '') ?? '';
  const isbn = /^(?:\d{9}[\dX]|\d{13})$/i.test(rawIsbn) ? rawIsbn.toUpperCase() : '';

  const mediaClause = opts.preferEbookEdition ? 'mediatype:texts' : 'mediatype:(texts OR audio)';
  const queryParts: string[] = [mediaClause];
  if (isbn) {
    const cleanIsbn = escapeLuceneTerm(isbn);
    if (cleanIsbn) queryParts.push(`"${cleanIsbn}"`);
  } else {
    if (title) {
      const cleanTitle = escapeLuceneTerm(title);
      if (cleanTitle) queryParts.push(`title:("${cleanTitle}")`);
    }
    if (author) {
      const cleanAuthor = escapeLuceneTerm(author);
      if (cleanAuthor) queryParts.push(`creator:("${cleanAuthor}")`);
    }
  }

  if (queryParts.length <= 1) return [];

  const q = queryParts.join(' AND ');
  const params = new URLSearchParams({
    q,
    rows: String(limit),
    page: '1',
    output: 'json',
  });
  for (const field of [
    'identifier',
    'title',
    'creator',
    'description',
    'publisher',
    'year',
    'subject',
    'language',
    'mediatype',
  ]) {
    params.append('fl[]', field);
  }

  const url = `https://archive.org/advancedsearch.php?${params.toString()}`;
  const traceParams: Record<string, string> = { q, rows: String(limit) };
  const traceMode = isbn ? 'isbn' : 'title';

  let data: InternetArchiveResponse | null;
  try {
    data = await fetchJsonWithTimeout<InternetArchiveResponse>(url, 12_000, fetchFn, opts.signal, {
      throwOnError: true,
      providerName: 'Internet Archive',
    });
  } catch (err) {
    if (!isAbortError(err) && !opts.signal?.aborted) {
      const isRateLimited = err instanceof AudibleUpstreamError && err.status === 429;
      opts.onRequest?.({
        provider: 'internet_archive',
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
    throw err;
  }
  const docs = data?.response?.docs ?? [];
  const seen = new Set<string>();
  const matches: AudibleBookMatch[] = [];
  for (const doc of docs) {
    const parsed = parseInternetArchiveDoc(doc, region);
    if (!parsed) continue;
    const key = parsed.externalId ?? parsed.title;
    if (seen.has(key)) continue;
    seen.add(key);
    matches.push(parsed);
    if (matches.length >= limit) break;
  }

  opts.onRequest?.({
    provider: 'internet_archive',
    mode: traceMode,
    params: traceParams,
    url,
    resultCount: matches.length,
    status: 'ok',
  });
  return matches;
}

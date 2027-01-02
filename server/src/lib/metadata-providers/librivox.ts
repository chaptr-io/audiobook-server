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
import type { ProviderSearchOptions } from './types';

interface LibriVoxAuthor {
  id?: string;
  first_name?: string;
  last_name?: string;
}

interface LibriVoxGenre {
  id?: string;
  name?: string;
}

interface LibriVoxBook {
  id?: string;
  title?: string;
  description?: string;
  url_librivox?: string;
  url_iarchive?: string;
  language?: string;
  copyright_year?: string;
  totaltimesecs?: number | string;
  authors?: LibriVoxAuthor[];
  genres?: LibriVoxGenre[];
}

interface LibriVoxResponse {
  books?: LibriVoxBook[] | Record<string, LibriVoxBook>;
  error?: string;
}

function extractArchiveIdentifier(url: string | null | undefined): string | null {
  if (!url) return null;
  const match = url.match(/archive\.org\/details\/([^/?#]+)/i);
  if (!match?.[1]) return null;
  const raw = match[1].trim();
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function parseLibriVoxBook(
  book: LibriVoxBook,
  region: AudibleRegion
): AudibleBookMatch | null {
  const title = cleanString(book.title);
  if (!title) return null;

  const id = cleanString(book.id);
  const authors = normalizeStringList(
    (Array.isArray(book.authors) ? book.authors : [])
      .map((a) => [cleanString(a.first_name), cleanString(a.last_name)].filter(Boolean).join(' '))
      .filter(Boolean)
  );

  const genres = normalizeStringList(
    (Array.isArray(book.genres) ? book.genres : [])
      .map((g) => cleanString(g.name))
      .filter((g): g is string => Boolean(g))
  );

  const yearNum = book.copyright_year ? Number.parseInt(book.copyright_year, 10) : Number.NaN;
  const publishedYear =
    Number.isFinite(yearNum) && yearNum >= 1000 && yearNum <= 2100 ? yearNum : null;

  const rawDuration =
    typeof book.totaltimesecs === 'number'
      ? book.totaltimesecs
      : typeof book.totaltimesecs === 'string'
        ? Number.parseInt(book.totaltimesecs, 10)
        : Number.NaN;
  const durationSec =
    Number.isFinite(rawDuration) && rawDuration > 0 ? Math.round(rawDuration) : null;

  const archiveId = extractArchiveIdentifier(book.url_iarchive);
  const coverUrl = archiveId
    ? `https://archive.org/services/img/${encodeURIComponent(archiveId)}`
    : null;

  return {
    asin: '',
    externalId: id ? `lv:${id}` : `lv:${title.toLowerCase()}`,
    sourceUrl: cleanString(book.url_librivox) ?? cleanString(book.url_iarchive),
    region,
    title,
    subtitle: null,
    authors,
    narrators: [],
    seriesList: [],
    publisher: 'LibriVox',
    publishedYear,
    publishedDate: publishedYear ? String(publishedYear) : null,
    genres,
    tags: [],
    language: cleanString(book.language),
    isbn: null,
    explicit: false,
    abridged: false,
    description: stripHtmlToText(book.description),
    coverUrl,
    durationSec,
    source: 'librivox',
  };
}

export async function searchLibriVoxMetadata(
  opts: ProviderSearchOptions
): Promise<AudibleBookMatch[]> {
  const region = opts.region ?? 'us';
  const fetchFn = opts.fetchFn ?? fetch;
  const limit = Math.min(Math.max(opts.limit ?? 10, 1), 25);

  const title = cleanString(opts.title);
  const author = cleanString(opts.author);
  if (!title && !author) return [];

  const params = new URLSearchParams({
    format: 'json',
    extended: '1',
    limit: String(limit),
  });

  const traceParams: Record<string, string> = { limit: String(limit) };
  if (title) {
    const strippedTitle = title.replace(/^(?:the|an?)\s+/i, '').trim() || title;
    params.set('title', `^${strippedTitle}`);
    traceParams.title = `^${strippedTitle}`;
  } else if (author) {
    params.set('author', author);
    traceParams.author = author;
  }

  const url = `https://librivox.org/api/feed/audiobooks/?${params.toString()}`;
  let data: LibriVoxResponse | null;
  try {
    data = await fetchJsonWithTimeout<LibriVoxResponse>(url, 12_000, fetchFn, opts.signal, {
      throwOnError: true,
      providerName: 'LibriVox',
    });
  } catch (err) {
    if (!isAbortError(err) && !opts.signal?.aborted) {
      const isRateLimited = err instanceof AudibleUpstreamError && err.status === 429;
      opts.onRequest?.({
        provider: 'librivox',
        mode: 'title',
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
  // LibriVox returns 404 when no matches exist (fetchJsonWithTimeout returns null on 404)
  if (!data?.books) {
    opts.onRequest?.({
      provider: 'librivox',
      mode: 'title',
      params: traceParams,
      url,
      resultCount: 0,
      status: 'ok',
    });
    return [];
  }

  const rawBooks = Array.isArray(data.books) ? data.books : Object.values(data.books);
  const seen = new Set<string>();
  const matches: AudibleBookMatch[] = [];
  for (const book of rawBooks) {
    const parsed = parseLibriVoxBook(book, region);
    if (!parsed) continue;
    const key = parsed.externalId ?? parsed.title;
    if (seen.has(key)) continue;
    seen.add(key);
    matches.push(parsed);
    if (matches.length >= limit) break;
  }

  opts.onRequest?.({
    provider: 'librivox',
    mode: 'title',
    params: traceParams,
    url,
    resultCount: matches.length,
    status: 'ok',
  });
  return matches;
}

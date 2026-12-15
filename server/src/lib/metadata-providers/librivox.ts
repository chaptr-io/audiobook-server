import { type AudibleBookMatch, type AudibleRegion, cleanString } from '../audible';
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

function stripHtmlTags(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .trim();
  return cleaned.length > 0 ? cleaned : null;
}

function extractArchiveIdentifier(url: string | null | undefined): string | null {
  if (!url) return null;
  const match = url.match(/archive\.org\/details\/([^/?#]+)/i);
  return match?.[1] ? match[1].trim() : null;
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
    description: stripHtmlTags(book.description),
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

  if (title) {
    params.set('title', `^${title}`);
  } else if (author) {
    params.set('author', author);
  }

  const url = `https://librivox.org/api/feed/audiobooks/?${params.toString()}`;
  const res = await fetchFn(url, {
    headers: { Accept: 'application/json' },
    signal: opts.signal,
  });

  // LibriVox returns 404 with {"error":"Audiobooks could not be found"} when no matches exist
  if (res.status === 404) return [];
  if (!res.ok) {
    throw new Error(`LibriVox search failed with status ${res.status}`);
  }

  const data = (await res.json()) as LibriVoxResponse;
  if (!data.books) return [];

  const rawBooks = Array.isArray(data.books) ? data.books : Object.values(data.books);
  const matches: AudibleBookMatch[] = [];
  for (const book of rawBooks) {
    const parsed = parseLibriVoxBook(book, region);
    if (parsed) matches.push(parsed);
    if (matches.length >= limit) break;
  }

  return matches;
}

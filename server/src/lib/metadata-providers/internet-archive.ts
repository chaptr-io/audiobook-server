import { type AudibleBookMatch, type AudibleRegion, cleanString } from '../audible';
import { normalizeStringList } from '../metadata-utils';
import type { ProviderSearchOptions } from './types';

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
  const description = rawDescription
    ? rawDescription
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim() || null
    : null;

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
    language: firstString(doc.language),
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
  const isbn = cleanString(opts.isbn);

  const queryParts: string[] = ['mediatype:(texts OR audio)'];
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

  const params = new URLSearchParams({
    q: queryParts.join(' AND '),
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
  const res = await fetchFn(url, {
    headers: { Accept: 'application/json' },
    signal: opts.signal,
  });

  if (!res.ok) {
    throw new Error(`Internet Archive search failed with status ${res.status}`);
  }

  const data = (await res.json()) as InternetArchiveResponse;
  const docs = data.response?.docs ?? [];
  const matches: AudibleBookMatch[] = [];
  for (const doc of docs) {
    const parsed = parseInternetArchiveDoc(doc, region);
    if (parsed) matches.push(parsed);
    if (matches.length >= limit) break;
  }

  return matches;
}

import {
  type AudibleBookMatch,
  type AudibleRegion,
  cleanString,
  isAbortError,
  normalizeRating,
  normalizeRatingCount,
  sanitizeAudibleHtml,
} from '../audible';
import {
  HardcoverApiError,
  type HardcoverBookCandidate,
  isAudioEdition,
  pickBestEdition,
} from '../hardcover';
import { getSharedHardcoverClient } from '../hardcover-pool';
import { normalizeStringList } from '../metadata-utils';
import type { ProviderSearchOptions } from './types';

function normalizeForCompare(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Hardcover disambiguates duplicate series names by appending "(Author Name)",
 * e.g. "Summoner (Eric Vall)". Strip that trailing parenthetical when it matches
 * one of the book's authors.
 */
function cleanHardcoverSeriesName(seriesName: string, authors: string[]): string {
  const match = seriesName.match(/^(.+?)\s*\(([^()]+)\)\s*$/);
  if (!match) return seriesName;
  const base = match[1]?.trim() ?? '';
  const paren = normalizeForCompare(match[2] ?? '');
  if (!base || !paren) return seriesName;

  const matchesAuthor = authors.some((a) => {
    const normAuthor = normalizeForCompare(a);
    return normAuthor.length > 0 && normAuthor === paren;
  });

  return matchesAuthor ? base : seriesName;
}

export function mapHardcoverBookToMatch(
  book: HardcoverBookCandidate,
  region: AudibleRegion,
  editionOpts?: {
    localDurationSec?: number | null;
    asin?: string | null;
    isbn?: string | null;
    preferEbookEdition?: boolean;
  }
): AudibleBookMatch | null {
  const title = cleanString(book.title);
  if (!title) return null;

  const bestEdition = pickBestEdition(book.editions, editionOpts);
  const isbn = cleanString(bestEdition?.isbn13 ?? bestEdition?.isbn10 ?? null);
  // Only copy ASIN for audio editions (avoid leaking Kindle/print ASINs onto audiobook matches)
  const asin =
    editionOpts?.preferEbookEdition || !bestEdition || !isAudioEdition(bestEdition)
      ? ''
      : (cleanString(bestEdition.asin ?? null) ?? '');
  const durationSec = editionOpts?.preferEbookEdition
    ? null
    : typeof bestEdition?.audioSeconds === 'number' && bestEdition.audioSeconds > 0
      ? Math.round(bestEdition.audioSeconds)
      : null;

  const publishedYear =
    typeof book.releaseYear === 'number' && book.releaseYear >= 1000 && book.releaseYear <= 2100
      ? book.releaseYear
      : null;

  const publisher =
    bestEdition && (editionOpts?.preferEbookEdition || isAudioEdition(bestEdition))
      ? cleanString(bestEdition.publisher)
      : null;
  const narrators = editionOpts?.preferEbookEdition
    ? []
    : normalizeStringList(
        (bestEdition?.narrators && bestEdition.narrators.length > 0
          ? bestEdition.narrators
          : book.narrators) ?? []
      );

  const authors = normalizeStringList(book.authors);
  const seriesList = (book.seriesList ?? []).map((entry) => {
    const cleanSlug = cleanString(entry.slug);
    return {
      name: cleanHardcoverSeriesName(entry.name, authors),
      sequence: entry.sequence,
      ...(cleanSlug
        ? { sourceUrl: `https://hardcover.app/series/${encodeURIComponent(cleanSlug)}` }
        : {}),
    };
  });

  const preferredCoverUrl =
    bestEdition && isAudioEdition(bestEdition) && cleanString(bestEdition.coverUrl)
      ? cleanString(bestEdition.coverUrl)
      : cleanString(book.coverUrl);

  return {
    asin,
    externalId: `hc:${book.id}`,
    sourceUrl: book.slug
      ? `https://hardcover.app/books/${encodeURIComponent(book.slug)}`
      : book.id > 0
        ? `https://hardcover.app/books/${book.id}`
        : null,
    region,
    title,
    subtitle: cleanString(book.subtitle),
    authors,
    narrators,
    seriesList,
    publisher,
    publishedYear,
    publishedDate: cleanString(book.releaseDate) ?? (publishedYear ? String(publishedYear) : null),
    genres: normalizeStringList(book.genres ?? []),
    tags: [],
    language: null,
    isbn,
    explicit: false,
    abridged: false,
    description: sanitizeAudibleHtml(book.description),
    coverUrl: preferredCoverUrl,
    durationSec,
    rating: normalizeRating(book.rating),
    ratingCount: normalizeRatingCount(book.ratingsCount),
    source: 'hardcover',
  };
}

export async function searchHardcoverMetadata(
  opts: ProviderSearchOptions
): Promise<AudibleBookMatch[]> {
  const token = cleanString(opts.hardcoverToken);
  if (!token) {
    throw new Error(
      'Hardcover API token is not configured. Connect your Hardcover account in Settings first.'
    );
  }

  const region = opts.region ?? 'us';
  const limit = Math.min(Math.max(opts.limit ?? 10, 1), 20);
  const title = cleanString(opts.title);
  const author = cleanString(opts.author);
  const isbn = cleanString(opts.isbn);
  const asin = cleanString(opts.asin);

  const client = getSharedHardcoverClient(token, opts.fetchFn);

  const editionOpts = {
    localDurationSec: opts.durationSec ?? null,
    asin,
    isbn,
    preferEbookEdition: opts.preferEbookEdition,
  };

  const hardcoverEndpoint = 'https://api.hardcover.app/v1/graphql';

  if (isbn || asin) {
    const idMode = isbn ? 'isbn' : 'asin';
    const idParams: Record<string, string> = {
      operation: isbn ? 'editions_by_isbn' : 'editions_by_asin',
      ...(isbn ? { isbn } : {}),
      ...(asin ? { asin } : {}),
    };
    let byId: Awaited<ReturnType<typeof client.findEditionsByIdentifiers>>;
    let enriched: Awaited<ReturnType<typeof client.getBooksWithEditions>> = [];
    try {
      byId = await client.findEditionsByIdentifiers({ isbn, asin }, opts.signal);
      if (byId.length > 0) {
        const uniqueIds = Array.from(new Set(byId.map((h) => h.id))).slice(0, limit);
        enriched = await client.getBooksWithEditions(uniqueIds, opts.signal);
      }
    } catch (err) {
      if (!isAbortError(err) && !opts.signal?.aborted) {
        const isRateLimited = err instanceof HardcoverApiError && err.isRateLimited;
        opts.onRequest?.({
          provider: 'hardcover',
          mode: idMode,
          params: idParams,
          url: hardcoverEndpoint,
          resultCount: 0,
          status: isRateLimited ? 'rate_limited' : 'error',
          error: err instanceof Error ? err.message : 'Request failed',
        });
      }
      throw err;
    }
    if (byId.length > 0) {
      const sourceBooks = enriched.length > 0 ? enriched : byId;
      const seen = new Set<number>();
      const matches: AudibleBookMatch[] = [];
      for (const hit of sourceBooks) {
        if (seen.has(hit.id)) continue;
        seen.add(hit.id);
        if (opts.hardcoverAudioOnly && !hit.editions.some(isAudioEdition)) continue;
        const mapped = mapHardcoverBookToMatch(hit, region, editionOpts);
        if (mapped) matches.push(mapped);
        if (matches.length >= limit) break;
      }
      opts.onRequest?.({
        provider: 'hardcover',
        mode: idMode,
        params: idParams,
        url: hardcoverEndpoint,
        resultCount: matches.length,
        status: 'ok',
      });
      if (matches.length > 0) return matches;
    } else {
      opts.onRequest?.({
        provider: 'hardcover',
        mode: idMode,
        params: idParams,
        url: hardcoverEndpoint,
        resultCount: 0,
        status: 'ok',
      });
    }
  }

  const queryParts = [title, author].filter(Boolean);
  const query = queryParts.join(' ').trim();
  if (!query) return [];

  let books: Awaited<ReturnType<typeof client.searchBooks>>;
  try {
    books = await client.searchBooks(query, limit, opts.signal);
  } catch (err) {
    if (!isAbortError(err) && !opts.signal?.aborted) {
      const isRateLimited = err instanceof HardcoverApiError && err.isRateLimited;
      opts.onRequest?.({
        provider: 'hardcover',
        mode: 'graphql',
        params: { operation: 'search_books', query, perPage: String(limit) },
        url: hardcoverEndpoint,
        resultCount: 0,
        status: isRateLimited ? 'rate_limited' : 'error',
        error: err instanceof Error ? err.message : 'Request failed',
      });
    }
    throw err;
  }

  const matches: AudibleBookMatch[] = [];
  for (const book of books) {
    if (opts.hardcoverAudioOnly && !book.editions.some(isAudioEdition)) continue;
    const mapped = mapHardcoverBookToMatch(book, region, editionOpts);
    if (mapped) matches.push(mapped);
    if (matches.length >= limit) break;
  }
  opts.onRequest?.({
    provider: 'hardcover',
    mode: 'graphql',
    params: { operation: 'search_books', query, perPage: String(limit) },
    url: hardcoverEndpoint,
    resultCount: matches.length,
    status: 'ok',
  });
  return matches;
}

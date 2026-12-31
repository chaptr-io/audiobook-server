import type { AudibleBookMatch, AudibleRegion, FetchLike } from '../audible';

export const METADATA_PROVIDERS = [
  'audible',
  'itunes',
  'google_books',
  'open_library',
  'hardcover',
  'librivox',
  'internet_archive',
] as const;

export type MetadataProvider = (typeof METADATA_PROVIDERS)[number];

export const EBOOK_METADATA_PROVIDERS = [
  'hardcover',
  'itunes',
  'google_books',
  'open_library',
] as const;

export type EbookMetadataProvider = (typeof EBOOK_METADATA_PROVIDERS)[number];

export type ProviderSearchRequestMode = 'asin' | 'title' | 'keywords' | 'isbn' | 'graphql';

export interface ProviderSearchRequestTrace {
  provider: MetadataProvider;
  region?: AudibleRegion;
  mode?: ProviderSearchRequestMode;
  params: Record<string, string>;
  url?: string;
  resultCount: number;
  status: 'ok' | 'rate_limited' | 'error';
  error?: string;
}

export interface ProviderSearchOptions {
  title?: string;
  author?: string;
  isbn?: string;
  asin?: string;
  durationSec?: number | null;
  region?: AudibleRegion;
  limit?: number;
  fetchFn?: FetchLike;
  signal?: AbortSignal;
  googleBooksApiKey?: string;
  hardcoverToken?: string;
  /** When true, Hardcover searches only return books that have at least one audiobook edition. */
  hardcoverAudioOnly?: boolean;
  /** When true, prefer ebook/print editions over audiobook editions (and omit audiobook narrators). */
  preferEbookEdition?: boolean;
  /** Optional callback invoked after each upstream provider request with exact sanitized request details. */
  onRequest?: (trace: ProviderSearchRequestTrace) => void;
}

export function getMatchKey(match: Pick<AudibleBookMatch, 'asin' | 'externalId'>): string {
  return match.asin || match.externalId || '';
}

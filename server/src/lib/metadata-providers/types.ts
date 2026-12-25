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

export interface ProviderSearchOptions {
  title?: string;
  author?: string;
  isbn?: string;
  durationSec?: number | null;
  region?: AudibleRegion;
  limit?: number;
  fetchFn?: FetchLike;
  signal?: AbortSignal;
  googleBooksApiKey?: string;
  hardcoverToken?: string;
  /** When true, Hardcover searches only return books that have at least one audiobook edition. */
  hardcoverAudioOnly?: boolean;
}

export function getMatchKey(match: Pick<AudibleBookMatch, 'asin' | 'externalId'>): string {
  return match.asin || match.externalId || '';
}

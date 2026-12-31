import type { AudibleBookMatch } from '../audible';
import { searchGoogleBooks } from './google-books';
import { searchHardcoverMetadata } from './hardcover';
import { searchInternetArchiveMetadata } from './internet-archive';
import { searchItunesAudiobooks } from './itunes';
import { searchLibriVoxMetadata } from './librivox';
import { searchOpenLibrary } from './open-library';
import {
  EBOOK_METADATA_PROVIDERS,
  type EbookMetadataProvider,
  type MetadataProvider,
  type ProviderSearchOptions,
} from './types';

export { upgradeGoogleBooksCoverUrl } from './google-books';
export { mapHardcoverBookToMatch, searchHardcoverMetadata } from './hardcover';
export { upgradeItunesArtworkUrl } from './itunes';
export {
  type EbookMetadataProvider,
  getMatchKey,
  METADATA_PROVIDERS,
  type MetadataProvider,
  type ProviderSearchOptions,
  type ProviderSearchRequestTrace,
} from './types';

export type ExternalMetadataProvider = Exclude<MetadataProvider, 'audible'>;

export const EBOOK_PREFERRED_PROVIDER_ORDER: readonly EbookMetadataProvider[] =
  EBOOK_METADATA_PROVIDERS;

export function resolveAutoMatchProviders(
  settings: { providers: Array<{ id: MetadataProvider; enabled: boolean }> },
  hasHardcoverToken: boolean
): MetadataProvider[] {
  return settings.providers
    .filter((entry) => entry.enabled && (entry.id !== 'hardcover' || hasHardcoverToken))
    .map((entry) => entry.id);
}

export function resolveAutoMatchProvidersForMedia(
  settings: {
    providers: Array<{ id: MetadataProvider; enabled: boolean }>;
    ebookProviders?: Array<{ id: EbookMetadataProvider; enabled: boolean }>;
  },
  hasHardcoverToken: boolean,
  mediaType: 'audiobook' | 'ebook' = 'audiobook'
): MetadataProvider[] {
  if (
    mediaType === 'ebook' &&
    Array.isArray(settings.ebookProviders) &&
    settings.ebookProviders.length > 0
  ) {
    const resolvedEbook = settings.ebookProviders
      .filter((entry) => entry.enabled && (entry.id !== 'hardcover' || hasHardcoverToken))
      .map((entry) => entry.id);
    if (resolvedEbook.length > 0) {
      return resolvedEbook;
    }
  }
  const configured = resolveAutoMatchProviders(settings, hasHardcoverToken);
  if (mediaType !== 'ebook') {
    return configured;
  }
  const ebookFiltered = EBOOK_PREFERRED_PROVIDER_ORDER.filter((p) => configured.includes(p));
  return ebookFiltered.length > 0 ? ebookFiltered : configured;
}

export async function searchExternalMetadataProvider(
  provider: ExternalMetadataProvider,
  opts: ProviderSearchOptions
): Promise<AudibleBookMatch[]> {
  switch (provider) {
    case 'itunes':
      return searchItunesAudiobooks(opts);
    case 'google_books':
      return searchGoogleBooks(opts);
    case 'open_library':
      return searchOpenLibrary(opts);
    case 'hardcover':
      return searchHardcoverMetadata(opts);
    case 'librivox':
      return searchLibriVoxMetadata(opts);
    case 'internet_archive':
      return searchInternetArchiveMetadata(opts);
  }
}

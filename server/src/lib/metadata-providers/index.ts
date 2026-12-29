import type { AudibleBookMatch } from '../audible';
import { searchGoogleBooks } from './google-books';
import { searchHardcoverMetadata } from './hardcover';
import { searchInternetArchiveMetadata } from './internet-archive';
import { searchItunesAudiobooks } from './itunes';
import { searchLibriVoxMetadata } from './librivox';
import { searchOpenLibrary } from './open-library';
import type { MetadataProvider, ProviderSearchOptions } from './types';

export { upgradeGoogleBooksCoverUrl } from './google-books';
export { mapHardcoverBookToMatch, searchHardcoverMetadata } from './hardcover';
export { upgradeItunesArtworkUrl } from './itunes';
export {
  getMatchKey,
  METADATA_PROVIDERS,
  type MetadataProvider,
  type ProviderSearchOptions,
  type ProviderSearchRequestMode,
  type ProviderSearchRequestTrace,
} from './types';

export type ExternalMetadataProvider = Exclude<MetadataProvider, 'audible'>;

export function resolveAutoMatchProviders(
  settings: { providers: Array<{ id: MetadataProvider; enabled: boolean }> },
  hasHardcoverToken: boolean
): MetadataProvider[] {
  return settings.providers
    .filter((entry) => entry.enabled && (entry.id !== 'hardcover' || hasHardcoverToken))
    .map((entry) => entry.id);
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

import type { AudibleBookMatch } from '../audible';
import { searchGoogleBooks } from './google-books';
import { searchHardcoverMetadata } from './hardcover';
import { searchInternetArchiveMetadata } from './internet-archive';
import { searchItunesAudiobooks } from './itunes';
import { searchLibriVoxMetadata } from './librivox';
import { searchOpenLibrary } from './open-library';
import type { MetadataProvider, ProviderSearchOptions } from './types';

export {
  parseGoogleBooksVolume,
  searchGoogleBooks,
  upgradeGoogleBooksCoverUrl,
} from './google-books';
export { mapHardcoverBookToMatch, searchHardcoverMetadata } from './hardcover';
export {
  parseInternetArchiveDoc,
  searchInternetArchiveMetadata,
} from './internet-archive';
export {
  parseItunesAudiobookItem,
  searchItunesAudiobooks,
  upgradeItunesArtworkUrl,
} from './itunes';
export { parseLibriVoxBook, searchLibriVoxMetadata } from './librivox';
export { parseOpenLibraryDoc, searchOpenLibrary } from './open-library';
export {
  getMatchKey,
  METADATA_PROVIDERS,
  type MetadataProvider,
  type ProviderSearchOptions,
} from './types';

export type ExternalMetadataProvider = Exclude<MetadataProvider, 'audible'>;

export function getAutoFallbackProviders(
  hasHardcoverToken: boolean
): Array<'itunes' | 'google_books' | 'hardcover' | 'open_library'> {
  return [
    'itunes',
    'google_books',
    ...(hasHardcoverToken ? (['hardcover'] as const) : []),
    'open_library',
  ];
}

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

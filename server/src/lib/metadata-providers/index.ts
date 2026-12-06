import type { AudibleBookMatch } from '../audible';
import { searchGoogleBooks } from './google-books';
import { searchItunesAudiobooks } from './itunes';
import { searchOpenLibrary } from './open-library';
import type { MetadataProvider, ProviderSearchOptions } from './types';

export {
  METADATA_PROVIDERS,
  getMatchKey,
  type MetadataProvider,
  type ProviderSearchOptions,
} from './types';
export { searchItunesAudiobooks, parseItunesAudiobookItem, upgradeItunesArtworkUrl } from './itunes';
export { searchGoogleBooks, parseGoogleBooksVolume, upgradeGoogleBooksCoverUrl } from './google-books';
export { searchOpenLibrary, parseOpenLibraryDoc } from './open-library';

export async function searchExternalMetadataProvider(
  provider: Exclude<MetadataProvider, 'audible'>,
  opts: ProviderSearchOptions
): Promise<AudibleBookMatch[]> {
  switch (provider) {
    case 'itunes':
      return searchItunesAudiobooks(opts);
    case 'google_books':
      return searchGoogleBooks(opts);
    case 'open_library':
      return searchOpenLibrary(opts);
  }
}

import type { AudibleBookMatch } from '../audible';
import { searchGoogleBooks } from './google-books';
import { searchItunesAudiobooks } from './itunes';
import { searchOpenLibrary } from './open-library';
import type { MetadataProvider, ProviderSearchOptions } from './types';

export {
  parseGoogleBooksVolume,
  searchGoogleBooks,
  upgradeGoogleBooksCoverUrl,
} from './google-books';
export {
  parseItunesAudiobookItem,
  searchItunesAudiobooks,
  upgradeItunesArtworkUrl,
} from './itunes';
export { parseOpenLibraryDoc, searchOpenLibrary } from './open-library';
export {
  getMatchKey,
  METADATA_PROVIDERS,
  type MetadataProvider,
  type ProviderSearchOptions,
} from './types';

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

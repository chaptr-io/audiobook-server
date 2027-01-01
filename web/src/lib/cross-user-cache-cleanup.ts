import { clearHardcoverEnabledCache } from '../components/books/hardcover-row-utils';
import { resetDownloadsStore } from '../stores/downloads-store';
import { resetPlayerStores } from '../stores/player-store';
import { clearPendingPlaybackEvents } from './api/activity';
import { clearAudioIdentifyLibraryNamesCache } from './audio-identify-cache';
import { clearBookPlaybackOverrides } from './book-playback-overrides';
import { clearHomeCaches } from './home-cache';
import { clearCachedLibraries } from './library-cache';
import { clearCachedFullLibrarySnapshots } from './library-snapshot-idb';
import { clearCachedUserNotes } from './notes-cache';
import { clearAllOfflineData } from './offline-db';
import { clearStoredPendingPreferencesPatch } from './pending-preferences-cache';
import { clearAllLocalPlaybackHistory } from './playback-history';
import { clearCachedPlayerStandby } from './player-standby-cache';
import { clearUnmonitoredMissingBooksCache } from './useUnmonitoredMissingBooks';

export async function runCrossUserOfflineCacheCleanup(): Promise<void> {
  resetDownloadsStore({ preserveMounted: true });
  resetPlayerStores({ preserveMounted: true });
  clearCachedLibraries();
  clearHomeCaches();
  clearCachedPlayerStandby();
  clearAllLocalPlaybackHistory();
  clearPendingPlaybackEvents();
  clearBookPlaybackOverrides();
  clearUnmonitoredMissingBooksCache();
  clearHardcoverEnabledCache();
  clearAudioIdentifyLibraryNamesCache();
  clearCachedUserNotes();
  clearStoredPendingPreferencesPatch();
  await Promise.all([
    Promise.resolve()
      .then(() => clearAllOfflineData())
      .catch(() => {}),
    Promise.resolve()
      .then(() => clearCachedFullLibrarySnapshots())
      .catch(() => {}),
  ]);
}

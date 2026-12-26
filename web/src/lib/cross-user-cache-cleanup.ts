import { resetDownloadsStore } from '../stores/downloads-store';
import { resetPlayerStores } from '../stores/player-store';
import { clearPendingPlaybackEvents } from './api/activity';
import { clearBookPlaybackOverrides } from './book-playback-overrides';
import { clearHomeCaches } from './home-cache';
import { clearCachedLibraries } from './library-cache';
import { clearCachedFullLibrarySnapshots } from './library-snapshot-idb';
import { clearAllOfflineData } from './offline-db';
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
  await Promise.all([
    Promise.resolve()
      .then(() => clearAllOfflineData())
      .catch(() => {}),
    Promise.resolve()
      .then(() => clearCachedFullLibrarySnapshots())
      .catch(() => {}),
  ]);
}

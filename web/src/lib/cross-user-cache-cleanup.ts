import { clearStoredActiveLibraryId } from '../hooks/useLibraryWorkspaceData';
import { clearHardcoverEnabledCache } from '../components/books/hardcover-row-utils';
import { resetDownloadsStore } from '../stores/downloads-store';
import { resetPlayerStores } from '../stores/player-store';
import { clearPendingPlaybackEvents } from './api/activity';
import { clearAudioIdentifyLibraryNamesCache } from './audio-identify-cache';
import { clearBookPlaybackOverrides } from './book-playback-overrides';
import { clearHomeCaches } from './home-cache';
import { clearCachedLibraries } from './library-cache';
import { clearSharedLibraryFilters } from './library-filters';
import { clearCachedFullLibrarySnapshots } from './library-snapshot-idb';
import { clearCachedUserNotes } from './notes-cache';
import { bumpOfflineDataEpoch, clearAllOfflineData } from './offline-db';
import { clearStoredPendingPreferencesPatch } from './pending-preferences-cache';
import { clearAllLocalPlaybackHistory } from './playback-history';
import { clearCachedPlayerStandby } from './player-standby-cache';
import { clearUnmonitoredMissingBooksCache } from './useUnmonitoredMissingBooks';

type DownloadsTeardownHandler = () => Promise<void>;

let activeDownloadsTeardownHandler: DownloadsTeardownHandler | null = null;

export function registerDownloadsTeardownHandler(
  handler: DownloadsTeardownHandler | null
): () => void {
  activeDownloadsTeardownHandler = handler;
  return () => {
    if (activeDownloadsTeardownHandler === handler) {
      activeDownloadsTeardownHandler = null;
    }
  };
}

export async function runCrossUserOfflineCacheCleanup(): Promise<void> {
  // Invalidate any in-flight offline sync loops immediately before aborting active downloads.
  bumpOfflineDataEpoch();
  if (activeDownloadsTeardownHandler) {
    try {
      await activeDownloadsTeardownHandler();
    } catch {
      // Best-effort abort/drain before wiping stores
    }
  }
  resetDownloadsStore({ preserveMounted: true });
  resetPlayerStores({ preserveMounted: true });
  clearCachedLibraries();
  clearStoredActiveLibraryId();
  clearSharedLibraryFilters();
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

import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { cleanup, render, waitFor } from '@testing-library/react';
import { clearCrossUserOfflineCaches } from '../src/context/AuthContext';
import { browseApi } from '../src/lib/api/browse';
import {
  getBookPlaybackOverride,
  setBookPlaybackOverride,
} from '../src/lib/book-playback-overrides';
import { appendLocalPlaybackHistory, readLocalPlaybackHistory } from '../src/lib/playback-history';
import { appQueryClient } from '../src/lib/query-client';
import { queryKeys } from '../src/lib/query-keys';
import {
  clearUnmonitoredMissingBooksCache,
  useUnmonitoredMissingBooks,
} from '../src/lib/useUnmonitoredMissingBooks';
import { getCachedInboxViewState, setCachedInboxViewState } from '../src/pages/InboxPage';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function UnmonitoredProbe({ onKeys }: { onKeys: (keys: string[]) => void }) {
  const { unmonitoredKeys } = useUnmonitoredMissingBooks(true);
  onKeys(Array.from(unmonitoredKeys));
  return null;
}

describe('clearCrossUserOfflineCaches (Finding S12)', () => {
  let dom: DomTestEnvironment;
  const spies: Array<{ mockRestore: () => void }> = [];

  beforeEach(() => {
    dom = setupDomEnvironment();
    localStorage.clear();
    clearUnmonitoredMissingBooksCache();
  });

  afterEach(() => {
    for (const spy of spies.splice(0)) {
      spy.mockRestore();
    }
    clearUnmonitoredMissingBooksCache();
    cleanup();
    dom.cleanup();
  });

  it('clears playback history, per-book overrides, inbox view cache, and unmonitored missing books cache', async () => {
    // 1. Seed local playback history
    appendLocalPlaybackHistory('book-1', {
      trackId: 'track-1',
      positionSec: 125,
      chapterTitle: 'Chapter 1',
      reason: 'pause',
    });
    expect(readLocalPlaybackHistory('book-1')).toHaveLength(1);

    // 2. Seed per-book playback override
    setBookPlaybackOverride('book-1', { playbackRate: 1.5, volumeBoostDb: 3 });
    expect(getBookPlaybackOverride('book-1').playbackRate).toBe(1.5);

    // 3. Seed in-memory inbox view cache & TanStack Query book detail cache
    setCachedInboxViewState({
      items: [],
      scannedAt: '2026-01-01T00:00:00.000Z',
      config: null,
    });
    appQueryClient.setQueryData(queryKeys.books.detail('book-1'), { id: 'book-1' });
    expect(getCachedInboxViewState()).not.toBeNull();
    expect(appQueryClient.getQueryData(queryKeys.books.detail('book-1'))).toBeDefined();

    // 4. Prime unmonitored missing books in-memory cache
    let callCount = 0;
    const unmonitoredSpy = spyOn(browseApi, 'getUnmonitoredMissingBooks').mockImplementation(
      async () => {
        callCount += 1;
        return { items: [], keys: callCount === 1 ? ['user-a-key'] : ['user-b-key'] };
      }
    );
    spies.push(unmonitoredSpy);

    let observedKeys: string[] = [];
    const firstRender = render(<UnmonitoredProbe onKeys={(keys) => (observedKeys = keys)} />);
    await waitFor(() => {
      expect(observedKeys).toEqual(['user-a-key']);
    });
    firstRender.unmount();
    expect(unmonitoredSpy).toHaveBeenCalledTimes(1);

    // Act: clear all cross-user caches (called on logout / user switch)
    await clearCrossUserOfflineCaches();

    // Assert all four caches are wiped
    expect(readLocalPlaybackHistory('book-1')).toEqual([]);
    expect(getBookPlaybackOverride('book-1')).toEqual({
      playbackRate: null,
      volumeBoostDb: null,
      autoNormalizeEnabled: null,
      drcEnabled: null,
      eqPreset: null,
      eqBands: null,
    });
    expect(getCachedInboxViewState()).toBeNull();
    expect(appQueryClient.getQueryData(queryKeys.books.detail('book-1'))).toBeUndefined();

    // Subsequent mount must re-fetch rather than serving User A's cached unmonitored keys
    observedKeys = [];
    render(<UnmonitoredProbe onKeys={(keys) => (observedKeys = keys)} />);
    await waitFor(() => {
      expect(observedKeys).toEqual(['user-b-key']);
    });
    expect(unmonitoredSpy).toHaveBeenCalledTimes(2);
  });

  it('runCrossUserOfflineCacheCleanup bumps offline data epoch and awaits registered download teardown (H1)', async () => {
    const { registerDownloadsTeardownHandler, runCrossUserOfflineCacheCleanup } =
      await import('../src/lib/cross-user-cache-cleanup');
    const { getOfflineDataEpoch } = await import('../src/lib/offline-db');

    const beforeEpoch = getOfflineDataEpoch();
    let teardownCompleted = false;
    const unregister = registerDownloadsTeardownHandler(async () => {
      await new Promise((r) => setTimeout(r, 10));
      teardownCompleted = true;
    });
    try {
      await runCrossUserOfflineCacheCleanup();
      expect(teardownCompleted).toBe(true);
      expect(getOfflineDataEpoch()).toBeGreaterThan(beforeEpoch);
    } finally {
      unregister();
    }
  });
});

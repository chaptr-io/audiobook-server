import { afterEach, describe, expect, mock, test } from 'bun:test';
import {
  canNativeOpenImageExternally,
  canToggleNativeAndroidPlayer,
  clearNativeAuth,
  consumePendingNativeExpandPlayer,
  consumePendingNativeReloadDiagnostic,
  ensureNativeCallbacksRegistered,
  getNativeDownloadsSnapshot,
  getNativeOfflineBookDetail,
  getUseNativeAndroidPlayer,
  hasNativeBottomChrome,
  NATIVE_AUTH_EXPIRED_EVENT,
  NATIVE_DOWNLOAD_PROGRESS_EVENT,
  NATIVE_DOWNLOADS_EVENT,
  NATIVE_EXPAND_PLAYER_EVENT,
  NATIVE_NAVIGATE_EVENT,
  NATIVE_PLAYER_PREF_EVENT,
  NATIVE_RELOAD_DIAGNOSTIC_EVENT,
  NATIVE_STATE_EVENT,
  type NativeDownloadProgressUpdate,
  type NativeDownloadsSnapshot,
  type NativeExpandPlayerRequest,
  type NativePlayerStateSnapshot,
  type NativeReloadDiagnosticPayload,
  nativeDismissBooksWithoutSync,
  nativeOpenImageExternally,
  nativePlayBook,
  nativePlayTonePreview,
  nativeRefreshAuthDetailed,
  nativeResetBookAudioOverride,
  setUseNativeAndroidPlayer,
  supportsNativeBottomChrome,
  syncNativeAudioLeveling,
  syncNativeAuthTokens,
} from '../src/lib/native-bridge';
import type { User } from '../src/types/api';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('native player UI preference', () => {
  const originalWindow = (globalThis as { window?: unknown }).window;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  function installMockWindow(withNativeChrome: boolean) {
    const events: CustomEvent<boolean>[] = [];
    const localStorage = createMemoryStorage();
    const mockWindow = {
      localStorage,
      AudiobookNative: withNativeChrome
        ? {
            isAndroid: () => true,
            syncNavState: () => {},
          }
        : undefined,
      dispatchEvent: (ev: Event) => {
        events.push(ev as CustomEvent<boolean>);
        return true;
      },
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    (globalThis as { window?: unknown }).window = mockWindow;
    return { localStorage, events };
  }

  test('defaults to native player enabled when bridge supports native chrome', () => {
    installMockWindow(true);
    expect(supportsNativeBottomChrome()).toBe(true);
    expect(canToggleNativeAndroidPlayer(true)).toBe(true);
    expect(canToggleNativeAndroidPlayer(false)).toBe(false);
    expect(getUseNativeAndroidPlayer(true)).toBe(true);
    expect(hasNativeBottomChrome(true)).toBe(true);
  });

  test('returns false for native chrome when bridge is absent', () => {
    installMockWindow(false);
    expect(supportsNativeBottomChrome()).toBe(false);
    expect(canToggleNativeAndroidPlayer(true)).toBe(false);
    expect(hasNativeBottomChrome(true)).toBe(false);
  });

  test('persists toggle state and dispatches change event in dev mode', () => {
    const { events } = installMockWindow(true);

    setUseNativeAndroidPlayer(false);
    expect(getUseNativeAndroidPlayer(true)).toBe(false);
    expect(hasNativeBottomChrome(true)).toBe(false);
    expect(events.length).toBe(1);
    expect(events[0]?.type).toBe(NATIVE_PLAYER_PREF_EVENT);
    expect(events[0]?.detail).toBe(false);

    setUseNativeAndroidPlayer(true);
    expect(getUseNativeAndroidPlayer(true)).toBe(true);
    expect(hasNativeBottomChrome(true)).toBe(true);
    expect(events.length).toBe(2);
    expect(events[1]?.detail).toBe(true);
  });

  test('always uses native player in production even if localStorage has it disabled', () => {
    installMockWindow(true);

    setUseNativeAndroidPlayer(false);
    expect(canToggleNativeAndroidPlayer(false)).toBe(false);
    expect(getUseNativeAndroidPlayer(false)).toBe(true);
    expect(hasNativeBottomChrome(false)).toBe(true);
  });
});

describe('nativeDismissBooksWithoutSync', () => {
  const originalWindow = (globalThis as { window?: unknown }).window;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  test('invokes dismissBooksWithoutSync with deduplicated book IDs when supported', () => {
    const dismissedPayloads: string[] = [];
    let closedCount = 0;
    (globalThis as { window?: unknown }).window = {
      AudiobookNative: {
        isAndroid: () => true,
        closePlayer: () => {
          closedCount += 1;
        },
        dismissBooksWithoutSync: (json: string) => {
          dismissedPayloads.push(json);
        },
      },
    };

    expect(nativeDismissBooksWithoutSync(['book-1', 'book-1', ' ', 'book-2'], true)).toBe(true);
    expect(dismissedPayloads).toEqual([JSON.stringify(['book-1', 'book-2'])]);
    expect(closedCount).toBe(0);
  });

  test('falls back to closePlayer on older bridges only when fallbackCloseActive is true', () => {
    let closedCount = 0;
    (globalThis as { window?: unknown }).window = {
      AudiobookNative: {
        isAndroid: () => true,
        closePlayer: () => {
          closedCount += 1;
        },
      },
    };

    expect(nativeDismissBooksWithoutSync(['book-1'], false)).toBe(false);
    expect(closedCount).toBe(0);

    expect(nativeDismissBooksWithoutSync(['book-1'], true)).toBe(true);
    expect(closedCount).toBe(1);
  });

  test('returns false when native bridge is absent or bookIds are empty', () => {
    (globalThis as { window?: unknown }).window = {};
    expect(nativeDismissBooksWithoutSync(['book-1'], true)).toBe(false);

    (globalThis as { window?: unknown }).window = {
      AudiobookNative: {
        isAndroid: () => true,
        dismissBooksWithoutSync: () => {},
      },
    };
    expect(nativeDismissBooksWithoutSync(['', '   '], true)).toBe(false);
  });
});

describe('nativeOpenImageExternally', () => {
  const originalWindow = (globalThis as { window?: unknown }).window;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  test('resolves relative cover URLs against window.location.origin and forwards title', () => {
    const calls: Array<{ url: string; title?: string }> = [];
    (globalThis as { window?: unknown }).window = {
      location: { origin: 'https://books.example.com' },
      AudiobookNative: {
        isAndroid: () => true,
        openImageExternally: (url: string, title?: string) => {
          calls.push({ url, title });
        },
      },
    };

    expect(canNativeOpenImageExternally()).toBe(true);
    expect(nativeOpenImageExternally('/api/books/book-1/cover?v=abc', 'Dune')).toBe(true);
    expect(calls).toEqual([
      { url: 'https://books.example.com/api/books/book-1/cover?v=abc', title: 'Dune' },
    ]);
  });

  test('preserves absolute URLs and handles missing title', () => {
    const calls: Array<{ url: string; title?: string }> = [];
    (globalThis as { window?: unknown }).window = {
      location: { origin: 'https://books.example.com' },
      AudiobookNative: {
        isAndroid: () => true,
        openImageExternally: (url: string, title?: string) => {
          calls.push({ url, title });
        },
      },
    };

    expect(nativeOpenImageExternally('https://m.media-amazon.com/images/cover.jpg')).toBe(true);
    expect(calls).toEqual([{ url: 'https://m.media-amazon.com/images/cover.jpg', title: '' }]);
  });

  test('returns false when bridge or method is unavailable or url is blank', () => {
    (globalThis as { window?: unknown }).window = {};
    expect(canNativeOpenImageExternally()).toBe(false);
    expect(nativeOpenImageExternally('/api/books/1/cover', 'Dune')).toBe(false);

    (globalThis as { window?: unknown }).window = {
      location: { origin: 'https://books.example.com' },
      AudiobookNative: {
        isAndroid: () => true,
      },
    };
    expect(canNativeOpenImageExternally()).toBe(false);
    expect(nativeOpenImageExternally('/api/books/1/cover', 'Dune')).toBe(false);

    (globalThis as { window?: unknown }).window = {
      location: { origin: 'https://books.example.com' },
      AudiobookNative: {
        isAndroid: () => true,
        openImageExternally: () => {},
      },
    };
    expect(nativeOpenImageExternally('   ', 'Dune')).toBe(false);
  });
});

describe('syncNativeAudioLeveling', () => {
  const originalWindow = (globalThis as { window?: unknown }).window;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  test('passes NaN instead of null for unmeasured loudness so WebView GinJavaBridge does not coerce null to 0.0', () => {
    const calls: Array<{ autoNorm: boolean; lufs: number; truePeak: number }> = [];
    (globalThis as { window?: unknown }).window = {
      AudiobookNative: {
        isAndroid: () => true,
        setAudioLeveling: (autoNorm: boolean, lufs: number, truePeak: number) => {
          calls.push({ autoNorm, lufs, truePeak });
        },
      },
    };

    expect(syncNativeAudioLeveling(true, null, null)).toBe(true);
    expect(syncNativeAudioLeveling(true, -22.5, -1.2)).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.autoNorm).toBe(true);
    expect(Number.isNaN(calls[0]?.lufs)).toBe(true);
    expect(Number.isNaN(calls[0]?.truePeak)).toBe(true);
    expect(calls[1]).toEqual({ autoNorm: true, lufs: -22.5, truePeak: -1.2 });
  });
});

describe('ensureNativeCallbacksRegistered and window.__onAudiobookNative* hooks', () => {
  const originalWindow = (globalThis as { window?: unknown }).window;
  const originalNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  function setOnlineStatus(onLine: boolean) {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: { onLine },
    });
  }

  afterEach(() => {
    // Drain any buffered pending requests between tests
    consumePendingNativeExpandPlayer();
    consumePendingNativeReloadDiagnostic();
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
    if (originalNavigatorDesc) {
      Object.defineProperty(globalThis, 'navigator', originalNavigatorDesc);
    } else {
      delete (globalThis as { navigator?: unknown }).navigator;
    }
  });

  function installCallbackWindow(bridge?: Record<string, unknown>) {
    const dispatched: Array<CustomEvent<unknown>> = [];
    const mockWin: Record<string, unknown> = {
      AudiobookNative: bridge,
      dispatchEvent: (ev: Event) => {
        dispatched.push(ev as CustomEvent<unknown>);
        return true;
      },
    };
    (globalThis as { window?: unknown }).window = mockWin;
    ensureNativeCallbacksRegistered();
    return {
      win: mockWin as unknown as Window,
      dispatched,
    };
  }

  test('wires all 8 window.__onAudiobookNative* callbacks to CustomEvents and buffers', () => {
    const { win, dispatched } = installCallbackWindow({ isAndroid: () => true });

    expect(typeof win.__onAudiobookNativeState).toBe('function');
    expect(typeof win.__onAudiobookNativeRefreshResult).toBe('function');
    expect(typeof win.__onAudiobookNativeAuthExpired).toBe('function');
    expect(typeof win.__onAudiobookNativeDownloads).toBe('function');
    expect(typeof win.__onAudiobookNativeDownloadProgress).toBe('function');
    expect(typeof win.__onAudiobookNativeExpandPlayer).toBe('function');
    expect(typeof win.__onAudiobookNativeNavigate).toBe('function');
    expect(typeof win.__onAudiobookNativeReloadDiagnostic).toBe('function');

    // 1. State
    const stateSnap: NativePlayerStateSnapshot = {
      bookId: 'book-1',
      trackIndex: 0,
      trackId: 'track-1',
      currentTime: 42,
      duration: 600,
      isPlaying: true,
      isBuffering: false,
      playbackRate: 1.25,
      sleepTimerKind: 'off',
      sleepRemainingSec: null,
      rewindSec: 15,
      forwardSec: 15,
    };
    win.__onAudiobookNativeState!(stateSnap);

    // 2. Auth expired
    win.__onAudiobookNativeAuthExpired!();

    // 3. Downloads snapshot
    const downloadsSnap: NativeDownloadsSnapshot = {
      items: [],
      totalBytes: 0,
      availableBytes: 1024,
      pendingSyncCount: 1,
    };
    win.__onAudiobookNativeDownloads!(downloadsSnap);

    // 4. Download progress (valid + ignored invalid)
    const progUpdate: NativeDownloadProgressUpdate = {
      bookId: 'book-1',
      bytesDownloaded: 500,
      totalBytes: 1000,
    };
    win.__onAudiobookNativeDownloadProgress!(progUpdate);
    win.__onAudiobookNativeDownloadProgress!(null as unknown as NativeDownloadProgressUpdate);

    // 5. Expand player (buffers + dispatches)
    win.__onAudiobookNativeExpandPlayer!({ bookId: 'book-42' });
    expect(consumePendingNativeExpandPlayer()).toEqual({ bookId: 'book-42' });
    expect(consumePendingNativeExpandPlayer()).toBeNull();
    win.__onAudiobookNativeExpandPlayer!({ bookId: '   ' });
    expect(consumePendingNativeExpandPlayer()).toEqual({ bookId: null });

    // 6. Navigate (dispatches non-blank, ignores blank)
    win.__onAudiobookNativeNavigate!('/books/book-42');
    win.__onAudiobookNativeNavigate!('   ');

    // 7. Reload diagnostic (normalizes, buffers, dispatches; ignores blank cause)
    win.__onAudiobookNativeReloadDiagnostic!({
      cause: '  Renderer crashed  ',
      detail: '  OOM  ',
      source: '',
      timestampMs: 123456,
    });
    win.__onAudiobookNativeReloadDiagnostic!({ cause: '   ' });
    const bufferedDiag = consumePendingNativeReloadDiagnostic();
    expect(bufferedDiag).toEqual({
      cause: 'Renderer crashed',
      detail: 'OOM',
      source: 'android',
      timestampMs: 123456,
    });
    expect(consumePendingNativeReloadDiagnostic()).toBeNull();

    const byType = new Map<string, Array<CustomEvent<unknown>>>();
    for (const ev of dispatched) {
      const list = byType.get(ev.type) ?? [];
      list.push(ev);
      byType.set(ev.type, list);
    }

    expect(byType.get(NATIVE_STATE_EVENT)?.[0]?.detail).toEqual(stateSnap);
    expect(byType.get(NATIVE_AUTH_EXPIRED_EVENT)).toHaveLength(1);
    expect(byType.get(NATIVE_DOWNLOADS_EVENT)?.[0]?.detail).toEqual(downloadsSnap);
    expect(byType.get(NATIVE_DOWNLOAD_PROGRESS_EVENT)).toHaveLength(1);
    expect(byType.get(NATIVE_DOWNLOAD_PROGRESS_EVENT)?.[0]?.detail).toEqual(progUpdate);
    expect(byType.get(NATIVE_EXPAND_PLAYER_EVENT)?.map((e) => e.detail)).toEqual([
      { bookId: 'book-42' } satisfies NativeExpandPlayerRequest,
      { bookId: null } satisfies NativeExpandPlayerRequest,
    ]);
    expect(byType.get(NATIVE_NAVIGATE_EVENT)?.map((e) => e.detail)).toEqual(['/books/book-42']);
    expect(byType.get(NATIVE_RELOAD_DIAGNOSTIC_EVENT)).toHaveLength(1);
    expect(
      byType.get(NATIVE_RELOAD_DIAGNOSTIC_EVENT)?.[0]?.detail as NativeReloadDiagnosticPayload
    ).toEqual({
      cause: 'Renderer crashed',
      detail: 'OOM',
      source: 'android',
      timestampMs: 123456,
    });
  });

  test('nativeRefreshAuthDetailed handles 3-arg status, legacy 2-arg fallback, timeout, thrown bridge, and absent bridge', async () => {
    // Absent bridge -> transient_error immediately
    installCallbackWindow(undefined);
    expect(await nativeRefreshAuthDetailed(50)).toBe('transient_error');

    // 3-arg modern callback: ok, unauthorized, transient_error
    let capturedRequestId = '';
    const refreshAuth = mock((requestId: string) => {
      capturedRequestId = requestId;
    });
    const { win } = installCallbackWindow({ isAndroid: () => true, refreshAuth });

    const pOk = nativeRefreshAuthDetailed(500);
    win.__onAudiobookNativeRefreshResult!(capturedRequestId, true, 'ok');
    expect(await pOk).toBe('ok');

    const pUnauth = nativeRefreshAuthDetailed(500);
    win.__onAudiobookNativeRefreshResult!(capturedRequestId, false, 'unauthorized');
    expect(await pUnauth).toBe('unauthorized');

    const pTransient = nativeRefreshAuthDetailed(500);
    win.__onAudiobookNativeRefreshResult!(capturedRequestId, false, 'transient_error');
    expect(await pTransient).toBe('transient_error');

    // Legacy 2-arg callback (without 3rd status arg):
    // ok === true -> 'ok'
    const pLegacyOk = nativeRefreshAuthDetailed(500);
    win.__onAudiobookNativeRefreshResult!(capturedRequestId, true);
    expect(await pLegacyOk).toBe('ok');

    // ok === false while online -> 'transient_error' (legacy APKs returned boolean false for
    // 5xx/proxy/network failures too, so avoid false sign-outs on flaky mobile networks)
    setOnlineStatus(true);
    const pLegacyOnline = nativeRefreshAuthDetailed(500);
    win.__onAudiobookNativeRefreshResult!(capturedRequestId, false);
    expect(await pLegacyOnline).toBe('transient_error');

    // ok === false while offline -> 'transient_error'
    setOnlineStatus(false);
    const pLegacyOffline = nativeRefreshAuthDetailed(500);
    win.__onAudiobookNativeRefreshResult!(capturedRequestId, false);
    expect(await pLegacyOffline).toBe('transient_error');

    // Timeout resolves transient_error and ignores any late callback
    const pTimeout = nativeRefreshAuthDetailed(20);
    const timedOutId = capturedRequestId;
    expect(await pTimeout).toBe('transient_error');
    expect(() => win.__onAudiobookNativeRefreshResult!(timedOutId, true, 'ok')).not.toThrow();

    // Synchronous throw from bridge.refreshAuth resolves transient_error
    installCallbackWindow({
      isAndroid: () => true,
      refreshAuth: () => {
        throw new Error('bridge disconnected');
      },
    });
    expect(await nativeRefreshAuthDetailed(500)).toBe('transient_error');
  });
});

describe('untagged native bridge compat fallbacks & auth sync helpers', () => {
  const originalWindow = (globalThis as { window?: unknown }).window;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  test('nativePlayTonePreview uses playTonePreviewWithDucking when present and falls back to 3-arg playTonePreview', () => {
    const playTonePreview = mock();
    const playTonePreviewWithDucking = mock();

    (globalThis as { window?: unknown }).window = {
      AudiobookNative: {
        isAndroid: () => true,
        playTonePreview,
        playTonePreviewWithDucking,
      },
    };
    expect(nativePlayTonePreview('sleep_timer_warning', 'soft_chime', 80, 35)).toBe(true);
    expect(playTonePreviewWithDucking).toHaveBeenCalledWith(
      'sleep_timer_warning',
      'soft_chime',
      80,
      35
    );
    expect(playTonePreview).not.toHaveBeenCalled();

    // Older APK without playTonePreviewWithDucking -> falls back to 3-arg playTonePreview
    (globalThis as { window?: unknown }).window = {
      AudiobookNative: {
        isAndroid: () => true,
        playTonePreview,
      },
    };
    expect(nativePlayTonePreview('sleep_timer_reset', 'warm_bell', 65, 50)).toBe(true);
    expect(playTonePreview).toHaveBeenCalledWith('sleep_timer_reset', 'warm_bell', 65);

    // Neither method available -> returns false
    (globalThis as { window?: unknown }).window = {
      AudiobookNative: {
        isAndroid: () => true,
      },
    };
    expect(nativePlayTonePreview('sleep_timer_reset', 'warm_bell', 65, 50)).toBe(false);
  });

  test('getNativeOfflineBookDetail prefers getDownloadedBookJson and falls back to getDownloadsJson snapshot', () => {
    const snapshot: NativeDownloadsSnapshot = {
      items: [
        {
          bookId: 'book-snap',
          title: 'Offline Snapshot Book',
          author: 'Snapshot Author',
          coverUrl: '/api/books/book-snap/cover',
          durationSec: 1800,
          status: 'downloaded',
          bytesDownloaded: 50000,
          totalBytes: 50000,
          error: null,
          downloadedAt: '2026-01-01T00:00:00Z',
          progress: null,
          libraryId: 'lib-1',
          series: 'Snapshot Series',
          seriesIndex: '3',
          tracks: [
            {
              id: 'tr-1',
              filename: '01.mp3',
              durationSec: 900,
              sizeBytes: 25000,
              codec: 'mp3',
            },
            {
              id: 'tr-2',
              filename: '02.mp3',
              durationSec: 900,
              sizeBytes: 25000,
              codec: 'mp3',
            },
          ],
        },
        {
          bookId: 'book-in-progress',
          title: 'Still Downloading',
          author: null,
          coverUrl: null,
          durationSec: 600,
          status: 'downloading',
          bytesDownloaded: 100,
          totalBytes: 1000,
          error: null,
          downloadedAt: null,
          progress: null,
        },
      ],
      totalBytes: 50000,
      availableBytes: 1000000,
      pendingSyncCount: 0,
    };

    // 1. Modern APK with getDownloadedBookJson returns rich BookDetail directly
    const getDownloadsJson = mock(() => JSON.stringify(snapshot));
    const getDownloadedBookJson = mock((bookId: string) =>
      bookId === 'book-snap'
        ? JSON.stringify({
            id: 'book-snap',
            title: 'Full Cached Detail',
            author: 'Rich Author',
            durationSec: 1800,
            tracks: [{ id: 'tr-full', filename: 'full.m4b', durationSec: 1800, sizeBytes: 50000 }],
            chapters: [
              { id: 'ch-1', trackId: 'tr-full', title: 'Intro', startSec: 0, endSec: 600 },
            ],
          })
        : ''
    );

    (globalThis as { window?: unknown }).window = {
      AudiobookNative: {
        isAndroid: () => true,
        getDownloadedBookJson,
        getDownloadsJson,
      },
    };
    const fullDetail = getNativeOfflineBookDetail('book-snap');
    expect(fullDetail?.title).toBe('Full Cached Detail');
    expect(fullDetail?.chapters).toHaveLength(1);
    expect(fullDetail?.tracks[0]?.id).toBe('tr-full');
    expect(getDownloadsJson).not.toHaveBeenCalled();

    // 2. Older APK without getDownloadedBookJson falls back to getDownloadsJson snapshot
    (globalThis as { window?: unknown }).window = {
      AudiobookNative: {
        isAndroid: () => true,
        getDownloadsJson,
      },
    };
    const fallbackDetail = getNativeOfflineBookDetail('book-snap');
    expect(fallbackDetail).not.toBeNull();
    expect(fallbackDetail!.id).toBe('book-snap');
    expect(fallbackDetail!.title).toBe('Offline Snapshot Book');
    expect(fallbackDetail!.author).toBe('Snapshot Author');
    expect(fallbackDetail!.series).toBe('Snapshot Series');
    expect(fallbackDetail!.seriesIndex).toBe('3');
    expect(fallbackDetail!.tracks).toHaveLength(2);
    expect(fallbackDetail!.tracks[0]?.id).toBe('tr-1');
    expect(fallbackDetail!.tracks[1]?.trackIndex).toBe(1);
    expect(fallbackDetail!.isSingleFile).toBe(false);

    // Non-downloaded items are not returned as offline details
    expect(getNativeOfflineBookDetail('book-in-progress')).toBeNull();

    // 3. Corrupt JSON from getDownloadedBookJson also falls back cleanly to getDownloadsJson
    (globalThis as { window?: unknown }).window = {
      AudiobookNative: {
        isAndroid: () => true,
        getDownloadedBookJson: () => '{broken json',
        getDownloadsJson,
      },
    };
    expect(getNativeOfflineBookDetail('book-snap')?.title).toBe('Offline Snapshot Book');
  });

  test('syncNativeAuthTokens and clearNativeAuth forward payloads cleanly and no-op without bridge', () => {
    const setAuthTokens = mock();
    const clearAuth = mock();
    const user: User = {
      id: 'u-1',
      username: 'alice',
      role: 'admin',
      isActive: true,
      permissions: {
        canAccessAllLibraries: true,
        allowedLibraryIds: [],
        canDownload: true,
        canAccessExplicit: true,
      },
      createdAt: '2026-01-01T00:00:00Z',
    };

    // Absent bridge: no-op without throwing
    (globalThis as { window?: unknown }).window = {};
    expect(() =>
      syncNativeAuthTokens({
        accessToken: 'acc',
        refreshToken: 'ref',
        sessionId: 'sess-1',
        user,
      })
    ).not.toThrow();
    expect(() => clearNativeAuth()).not.toThrow();

    // Present bridge: forwards serialized AuthPayload & clearAuth
    (globalThis as { window?: unknown }).window = {
      AudiobookNative: {
        isAndroid: () => true,
        setAuthTokens,
        clearAuth,
      },
    };
    syncNativeAuthTokens({
      accessToken: 'acc-123',
      refreshToken: 'ref-456',
      sessionId: 'sess-789',
      user,
    });
    expect(setAuthTokens).toHaveBeenCalledTimes(1);
    expect(JSON.parse(setAuthTokens.mock.calls[0]![0] as string)).toEqual({
      accessToken: 'acc-123',
      refreshToken: 'ref-456',
      sessionId: 'sess-789',
      username: 'alice',
      role: 'admin',
    });

    clearNativeAuth();
    expect(clearAuth).toHaveBeenCalledTimes(1);
  });

  test('nativePlayBook uses playBookWithVersion when available and falls back to 4-arg playBook on older APKs', () => {
    const playBook = mock(() => {});
    const playBookWithVersion = mock(() => {});
    (globalThis as { window?: unknown }).window = {
      AudiobookNative: { isAndroid: () => true, playBook, playBookWithVersion },
    };

    expect(nativePlayBook('book-1', 't-1', 42, true, 'ver-2')).toBe(true);
    expect(playBookWithVersion).toHaveBeenCalledWith('book-1', 't-1', 42, true, 'ver-2');
    expect(playBook).not.toHaveBeenCalled();

    (globalThis as { window?: unknown }).window = {
      AudiobookNative: { isAndroid: () => true, playBook },
    };
    expect(nativePlayBook('book-1', 't-1', 42, true, 'ver-2')).toBe(true);
    expect(playBook).toHaveBeenCalledWith('book-1', 't-1', 42, true);
  });

  test('nativeResetBookAudioOverride feature-detects resetBookAudioOverride cleanly', () => {
    const resetBookAudioOverride = mock(() => {});
    (globalThis as { window?: unknown }).window = {
      AudiobookNative: { isAndroid: () => true, resetBookAudioOverride },
    };
    expect(nativeResetBookAudioOverride('rate')).toBe(true);
    expect(resetBookAudioOverride).toHaveBeenCalledWith('rate');

    (globalThis as { window?: unknown }).window = {
      AudiobookNative: { isAndroid: () => true },
    };
    expect(nativeResetBookAudioOverride('rate')).toBe(false);
  });

  test('getNativeDownloadsSnapshot rejects malformed empty object JSON instead of throwing on items iteration', () => {
    (globalThis as { window?: unknown }).window = {
      AudiobookNative: {
        isAndroid: () => true,
        getDownloadsJson: () => '{}',
      },
    };
    expect(getNativeDownloadsSnapshot()).toBeNull();

    (globalThis as { window?: unknown }).window = {
      AudiobookNative: {
        isAndroid: () => true,
        getDownloadsJson: () =>
          JSON.stringify({ items: [], totalBytes: 0, availableBytes: 1000, pendingSyncCount: 0 }),
      },
    };
    expect(getNativeDownloadsSnapshot()?.items).toEqual([]);
  });
});

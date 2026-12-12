import { afterEach, describe, expect, test } from 'bun:test';
import {
  canNativeOpenImageExternally,
  canToggleNativeAndroidPlayer,
  getUseNativeAndroidPlayer,
  hasNativeBottomChrome,
  NATIVE_PLAYER_PREF_EVENT,
  nativeDismissBooksWithoutSync,
  nativeOpenImageExternally,
  setUseNativeAndroidPlayer,
  supportsNativeBottomChrome,
  syncNativeAudioLeveling,
} from '../src/lib/native-bridge';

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

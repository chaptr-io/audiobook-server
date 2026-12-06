import { afterEach, describe, expect, test } from 'bun:test';
import {
  canToggleNativeAndroidPlayer,
  getUseNativeAndroidPlayer,
  hasNativeBottomChrome,
  NATIVE_PLAYER_PREF_EVENT,
  nativeDismissBooksWithoutSync,
  setUseNativeAndroidPlayer,
  supportsNativeBottomChrome,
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

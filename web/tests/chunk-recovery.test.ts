import { describe, expect, test } from 'bun:test';
import { isChunkLoadError, tryRecoverFromChunkError } from '../src/lib/chunk-recovery';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe('isChunkLoadError', () => {
  test('matches Chromium/Android WebView dynamic import errors', () => {
    expect(
      isChunkLoadError(
        new TypeError(
          'Failed to fetch dynamically imported module: https://example.com/assets/Settings-abc.js'
        )
      )
    ).toBe(true);
  });

  test('matches Safari and Vite preload errors', () => {
    expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isChunkLoadError(new Error('Unable to preload CSS for /assets/index-abc.css'))).toBe(
      true
    );
    expect(isChunkLoadError({ name: 'ChunkLoadError', message: 'Loading chunk 12 failed.' })).toBe(
      true
    );
  });

  test('ignores unrelated runtime errors', () => {
    expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
  });
});

describe('tryRecoverFromChunkError', () => {
  test('reloads once and enforces cooldown to prevent reload loops', () => {
    const storage = createMemoryStorage();
    let reloadCount = 0;
    let now = 100_000;

    const first = tryRecoverFromChunkError({
      storage,
      reload: () => {
        reloadCount += 1;
      },
      now: () => now,
      isOnline: () => true,
    });
    expect(first).toBe(true);
    expect(reloadCount).toBe(1);

    // Within 15s cooldown: should not reload again
    now += 5_000;
    const second = tryRecoverFromChunkError({
      storage,
      reload: () => {
        reloadCount += 1;
      },
      now: () => now,
      isOnline: () => true,
    });
    expect(second).toBe(false);
    expect(reloadCount).toBe(1);

    // After 15s cooldown: allowed again
    now += 15_000;
    const third = tryRecoverFromChunkError({
      storage,
      reload: () => {
        reloadCount += 1;
      },
      now: () => now,
      isOnline: () => true,
    });
    expect(third).toBe(true);
    expect(reloadCount).toBe(2);
  });

  test('does not reload when offline', () => {
    const storage = createMemoryStorage();
    let reloadCount = 0;

    const result = tryRecoverFromChunkError({
      storage,
      reload: () => {
        reloadCount += 1;
      },
      now: () => 100_000,
      isOnline: () => false,
    });
    expect(result).toBe(false);
    expect(reloadCount).toBe(0);
  });
});

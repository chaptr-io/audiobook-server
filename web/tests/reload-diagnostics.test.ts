import { describe, expect, test } from 'bun:test';
import {
  consumeInitialReloadDiagnostic,
  consumePendingWebReload,
  formatViteFullReloadDetail,
  getReloadDiagnosticsEnabled,
  PENDING_WEB_RELOAD_KEY,
  RELOAD_DIAGNOSTICS_ENABLED_KEY,
  recordPendingWebReload,
  setReloadDiagnosticsEnabled,
} from '../src/lib/reload-diagnostics';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => {
      map.clear();
    },
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe('reload diagnostics preference', () => {
  test('defaults to false and toggles cleanly in storage', () => {
    const storage = createMemoryStorage();
    expect(getReloadDiagnosticsEnabled(storage)).toBe(false);

    setReloadDiagnosticsEnabled(true, storage);
    expect(storage.getItem(RELOAD_DIAGNOSTICS_ENABLED_KEY)).toBe('1');
    expect(getReloadDiagnosticsEnabled(storage)).toBe(true);

    setReloadDiagnosticsEnabled(false, storage);
    expect(storage.getItem(RELOAD_DIAGNOSTICS_ENABLED_KEY)).toBeNull();
    expect(getReloadDiagnosticsEnabled(storage)).toBe(false);
  });
});

describe('pending web reload storage', () => {
  test('records and consumes once from sessionStorage', () => {
    const storage = createMemoryStorage();
    recordPendingWebReload('Vite full-reload', 'File: /index.html', 'vite', {
      storage,
      now: () => 1_700_000_000_000,
    });
    expect(storage.getItem(PENDING_WEB_RELOAD_KEY)).not.toBeNull();

    const first = consumePendingWebReload({ storage });
    expect(first).not.toBeNull();
    expect(first?.cause).toBe('Vite full-reload');
    expect(first?.detail).toBe('File: /index.html');
    expect(first?.source).toBe('vite');
    expect(first?.timestampMs).toBe(1_700_000_000_000);

    // Consumed once
    expect(consumePendingWebReload({ storage })).toBeNull();
  });
});

describe('consumeInitialReloadDiagnostic priority', () => {
  test('prefers native Android diagnostic over web sessionStorage and browser fallback', () => {
    const storage = createMemoryStorage();
    recordPendingWebReload('Chunk recovery reload', null, 'web', { storage });

    const diag = consumeInitialReloadDiagnostic({
      consumeNative: () => ({
        cause: 'WebView renderer killed by OS',
        detail: 'Killed by Android memory manager (OOM/LMK)',
        source: 'android',
        timestampMs: 1_700_000_000_100,
      }),
      storage,
      navigationType: 'reload',
    });

    expect(diag?.source).toBe('android');
    expect(diag?.cause).toBe('WebView renderer killed by OS');
    expect(diag?.detail).toBe('Killed by Android memory manager (OOM/LMK)');
  });

  test('falls back to web sessionStorage when no native diagnostic is pending', () => {
    const storage = createMemoryStorage();
    recordPendingWebReload('Vite full-reload', 'File: /src/App.tsx', 'vite', {
      storage,
      now: () => 1_700_000_000_200,
    });

    const diag = consumeInitialReloadDiagnostic({
      consumeNative: () => null,
      storage,
      navigationType: 'reload',
    });

    expect(diag?.source).toBe('vite');
    expect(diag?.cause).toBe('Vite full-reload');
    expect(diag?.detail).toBe('File: /src/App.tsx');
  });

  test('falls back to browser reload when navigationType is reload', () => {
    const storage = createMemoryStorage();
    const diag = consumeInitialReloadDiagnostic({
      consumeNative: () => null,
      storage,
      navigationType: 'reload',
      now: () => 1_700_000_000_300,
    });

    expect(diag?.source).toBe('browser');
    expect(diag?.cause).toBe('Browser / WebView reload');
    expect(diag?.timestampMs).toBe(1_700_000_000_300);
  });

  test('returns null on normal initial navigation with no pending diagnostics', () => {
    const storage = createMemoryStorage();
    const diag = consumeInitialReloadDiagnostic({
      consumeNative: () => null,
      storage,
      navigationType: 'navigate',
    });

    expect(diag).toBeNull();
  });
});

describe('formatViteFullReloadDetail', () => {
  test('formats path when present and falls back when omitted', () => {
    expect(formatViteFullReloadDetail({ path: '/index.html' })).toBe('File: /index.html');
    expect(formatViteFullReloadDetail({})).toBe('Triggered by Vite dev server');
    expect(formatViteFullReloadDetail(null)).toBe('Triggered by Vite dev server');
  });
});

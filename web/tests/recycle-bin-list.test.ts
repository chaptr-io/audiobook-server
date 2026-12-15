import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import {
  readStoredRecycleBinPageSize,
  readStoredRecycleBinSort,
  writeStoredRecycleBinPageSize,
  writeStoredRecycleBinSort,
} from '../src/lib/recycle-bin-list';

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
      return store.has(key) ? (store.get(key) ?? null) : null;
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

describe('recycle-bin-list storage', () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    const storage = createMemoryStorage();
    Object.defineProperty(globalThis, 'window', {
      value: { localStorage: storage },
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      Reflect.deleteProperty(globalThis, 'window');
    } else {
      Object.defineProperty(globalThis, 'window', {
        value: originalWindow,
        configurable: true,
        writable: true,
      });
    }
  });

  it('defaults page size to 25 and persists valid page sizes', () => {
    expect(readStoredRecycleBinPageSize()).toBe(25);

    writeStoredRecycleBinPageSize(100);
    expect(readStoredRecycleBinPageSize()).toBe(100);

    window.localStorage.setItem('audiobook-recycle-bin-page-size', '999');
    expect(readStoredRecycleBinPageSize()).toBe(25);
  });

  it('defaults sort to trashedAt desc and persists valid sort field and direction', () => {
    expect(readStoredRecycleBinSort()).toEqual({ sortBy: 'trashedAt', sortDir: 'desc' });

    writeStoredRecycleBinSort('sizeBytes', 'asc');
    expect(readStoredRecycleBinSort()).toEqual({ sortBy: 'sizeBytes', sortDir: 'asc' });

    writeStoredRecycleBinSort('title', 'desc');
    expect(readStoredRecycleBinSort()).toEqual({ sortBy: 'title', sortDir: 'desc' });
  });

  it('falls back safely when stored sort values are invalid', () => {
    window.localStorage.setItem('audiobook-recycle-bin-sort-field', 'bogus');
    window.localStorage.setItem('audiobook-recycle-bin-sort-dir', 'sideways');
    expect(readStoredRecycleBinSort()).toEqual({ sortBy: 'trashedAt', sortDir: 'desc' });

    window.localStorage.setItem('audiobook-recycle-bin-sort-field', 'title');
    window.localStorage.setItem('audiobook-recycle-bin-sort-dir', 'invalid');
    expect(readStoredRecycleBinSort()).toEqual({ sortBy: 'title', sortDir: 'asc' });
  });
});

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import {
  ALL_QUICK_MATCH_OVERWRITE_FIELDS,
  filterTranslatorAuthors,
  isTranslatorAuthor,
  MATCH_EXCLUDE_TRANSLATORS_STORAGE_KEY,
  QUICK_MATCH_OVERWRITE_FIELDS_STORAGE_KEY,
  readStoredExcludeTranslators,
  readStoredQuickMatchOverwriteFields,
  writeStoredExcludeTranslators,
  writeStoredQuickMatchOverwriteFields,
} from '../src/lib/quick-match-fields';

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

describe('quick-match-fields storage', () => {
  const originalLocalStorage = globalThis.localStorage;

  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: originalLocalStorage,
      configurable: true,
      writable: true,
    });
  });

  it('defaults to all fields when storage is empty', () => {
    expect(readStoredQuickMatchOverwriteFields()).toEqual([
      ...ALL_QUICK_MATCH_OVERWRITE_FIELDS,
    ]);
  });

  it('round-trips a selected subset in canonical order and deduplicates', () => {
    writeStoredQuickMatchOverwriteFields(['description', 'title', 'genres', 'title']);
    expect(readStoredQuickMatchOverwriteFields()).toEqual([
      'title',
      'genres',
      'description',
    ]);
  });

  it('preserves an explicitly stored empty array', () => {
    writeStoredQuickMatchOverwriteFields([]);
    expect(readStoredQuickMatchOverwriteFields()).toEqual([]);
  });

  it('falls back to all fields on invalid JSON or non-array values', () => {
    localStorage.setItem(QUICK_MATCH_OVERWRITE_FIELDS_STORAGE_KEY, '{bad json');
    expect(readStoredQuickMatchOverwriteFields()).toEqual([
      ...ALL_QUICK_MATCH_OVERWRITE_FIELDS,
    ]);

    localStorage.setItem(QUICK_MATCH_OVERWRITE_FIELDS_STORAGE_KEY, JSON.stringify({ title: true }));
    expect(readStoredQuickMatchOverwriteFields()).toEqual([
      ...ALL_QUICK_MATCH_OVERWRITE_FIELDS,
    ]);
  });

  it('filters unknown keys and falls back to all fields if only unknown keys exist', () => {
    localStorage.setItem(
      QUICK_MATCH_OVERWRITE_FIELDS_STORAGE_KEY,
      JSON.stringify(['unknownField', 'asin', 'description'])
    );
    expect(readStoredQuickMatchOverwriteFields()).toEqual(['asin', 'description']);

    localStorage.setItem(
      QUICK_MATCH_OVERWRITE_FIELDS_STORAGE_KEY,
      JSON.stringify(['unknownField', 123])
    );
    expect(readStoredQuickMatchOverwriteFields()).toEqual([
      ...ALL_QUICK_MATCH_OVERWRITE_FIELDS,
    ]);
  });

  it('defaults excludeTranslators to true and round-trips boolean preference', () => {
    expect(readStoredExcludeTranslators()).toBe(true);

    writeStoredExcludeTranslators(false);
    expect(readStoredExcludeTranslators()).toBe(false);

    writeStoredExcludeTranslators(true);
    expect(readStoredExcludeTranslators()).toBe(true);

    localStorage.setItem(MATCH_EXCLUDE_TRANSLATORS_STORAGE_KEY, '{bad json');
    expect(readStoredExcludeTranslators()).toBe(true);
  });

  it('detects and filters translator author entries with non-empty fallback', () => {
    expect(isTranslatorAuthor('Mikhail Yagupov - translator')).toBe(true);
    expect(isTranslatorAuthor('Andrew Douglas Schmitt - translator')).toBe(true);
    expect(isTranslatorAuthor('Jane Doe (translator)')).toBe(true);
    expect(isTranslatorAuthor('Translated by Jane Doe')).toBe(true);
    expect(isTranslatorAuthor('Dem Mikhailov')).toBe(false);

    expect(
      filterTranslatorAuthors(['Alexey Osadchuk', 'Andrew Douglas Schmitt - translator'])
    ).toEqual(['Alexey Osadchuk']);
    expect(filterTranslatorAuthors(['Only Translator - translator'])).toEqual([
      'Only Translator - translator',
    ]);
  });
});

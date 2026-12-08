import { describe, expect, it } from 'bun:test';
import {
  filterTranslatorAuthors,
  normalizeAuthorNames,
  normalizeAuthorRole,
} from '../src/lib/quick-match-fields';

describe('quick-match-fields author role normalization', () => {
  it('normalizes role suffixes and prefixes to canonical form', () => {
    expect(normalizeAuthorRole('Zachary J. Lorang - translated by')).toBe(
      'Zachary J. Lorang - translator'
    );
    expect(normalizeAuthorRole('Translated by Zachary J. Lorang')).toBe(
      'Zachary J. Lorang - translator'
    );
    expect(normalizeAuthorRole('Jane Doe (edited by)')).toBe('Jane Doe - editor');
    expect(normalizeAuthorRole('Alexey Osadchuk')).toBe('Alexey Osadchuk');
  });

  it('deduplicates and filters translators', () => {
    const normalized = normalizeAuthorNames([
      'Alexey Osadchuk',
      'Zachary J. Lorang - translated by',
      'Zachary J. Lorang - translator',
    ]);
    expect(normalized).toEqual(['Alexey Osadchuk', 'Zachary J. Lorang - translator']);
    expect(filterTranslatorAuthors(normalized)).toEqual(['Alexey Osadchuk']);
  });
});

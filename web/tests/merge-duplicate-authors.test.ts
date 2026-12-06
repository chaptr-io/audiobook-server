import { describe, expect, it } from 'bun:test';
import {
  findDuplicateAuthorGroups,
  normalizeAuthorDuplicateKey,
} from '../src/components/library/MergeDuplicateAuthorsModal';
import type { AuthorSummary } from '../src/types/api';

function makeAuthor(
  overrides: Partial<AuthorSummary> & { id: string; name: string }
): AuthorSummary {
  return {
    bio: null,
    imageUrl: null,
    bookCount: 1,
    completedCount: 0,
    totalDurationSec: 3600,
    previewBooks: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('normalizeAuthorDuplicateKey', () => {
  it('collapses initials, punctuation, diacritics, and Last, First ordering', () => {
    expect(normalizeAuthorDuplicateKey('J.K. Rowling')).toBe('jkrowling');
    expect(normalizeAuthorDuplicateKey('J. K. Rowling')).toBe('jkrowling');
    expect(normalizeAuthorDuplicateKey('Rowling, J.K.')).toBe('jkrowling');
    expect(normalizeAuthorDuplicateKey('José Saramago')).toBe('josesaramago');
    expect(normalizeAuthorDuplicateKey('Jose Saramago')).toBe('josesaramago');
  });

  it('does not flip suffixes like Jr.', () => {
    expect(normalizeAuthorDuplicateKey('Walter Miller, Jr.')).toBe('waltermillerjr');
    expect(normalizeAuthorDuplicateKey('Walter Miller Jr')).toBe('waltermillerjr');
  });
});

describe('findDuplicateAuthorGroups', () => {
  it('groups near-duplicates and selects the best default target', () => {
    const authors = [
      makeAuthor({
        id: 'a1',
        name: 'J.K. Rowling',
        bookCount: 7,
        imageUrl: '/api/authors/a1/image',
      }),
      makeAuthor({ id: 'a2', name: 'J. K. Rowling', bookCount: 1 }),
      makeAuthor({ id: 'a3', name: 'Brandon Sanderson', bookCount: 12 }),
    ];

    const groups = findDuplicateAuthorGroups(authors);
    expect(groups.length).toBe(1);
    expect(groups[0]!.defaultTargetId).toBe('a1');
    expect(groups[0]!.authors.map((a) => a.id)).toEqual(['a1', 'a2']);
  });

  it('returns empty array when all authors are unique', () => {
    const authors = [
      makeAuthor({ id: 'a1', name: 'Brandon Sanderson' }),
      makeAuthor({ id: 'a2', name: 'Will Wight' }),
    ];
    expect(findDuplicateAuthorGroups(authors)).toEqual([]);
  });
});

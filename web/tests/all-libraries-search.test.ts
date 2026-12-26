import { describe, expect, test } from 'bun:test';
import {
  buildEntityLibraryResolvers,
  buildLibraryNameMap,
} from '../src/lib/useAllLibrariesSearchData';
import type { BookSummary, LibrarySummary } from '../src/types/api';

function makeBook(overrides: Partial<BookSummary>): BookSummary {
  return {
    id: 'book-1',
    libraryId: 'lib-a',
    title: 'Sample Book',
    subtitle: null,
    author: null,
    narrator: null,
    series: null,
    seriesIndex: null,
    authors: [],
    narrators: [],
    seriesList: [],
    publisher: null,
    description: null,
    publishedYear: null,
    publishedDate: null,
    genres: [],
    tags: [],
    language: null,
    asin: null,
    isbn: null,
    explicit: false,
    abridged: false,
    durationSec: 3600,
    sizeBytes: 1000,
    chapterCount: 1,
    isSingleFile: true,
    isOrganized: true,
    organizedAt: null,
    fileMetadataSynced: true,
    fileMetadataDiffCount: 0,
    hasCover: false,
    coverUrl: null,
    loudness: null,
    rating: null,
    ratingCount: null,
    ratingSource: null,
    isMatched: false,
    matchedSource: null,
    matchedMethod: null,
    matchedAt: null,
    missingAt: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    progress: null,
    ...overrides,
  };
}

describe('all-libraries search helpers', () => {
  test('buildEntityLibraryResolvers prefers activeLibraryId when entity exists there and falls back to entity library otherwise', () => {
    const books: BookSummary[] = [
      makeBook({
        id: 'b1',
        libraryId: 'lib-a',
        seriesList: [{ id: 's-shared', name: 'Shared Series', sequence: '1' }],
        authors: [{ id: 'a-shared', name: 'Shared Author' }],
        narrators: [{ id: 'n-a', name: 'Narrator A' }],
      }),
      makeBook({
        id: 'b2',
        libraryId: 'lib-b',
        seriesList: [
          { id: 's-shared', name: 'Shared Series', sequence: '2' },
          { id: 's-b-only', name: 'Library B Series', sequence: '1' },
        ],
        authors: [
          { id: 'a-shared', name: 'Shared Author' },
          { id: 'a-b-only', name: 'Author B' },
        ],
        narrators: [{ id: 'n-b-only', name: 'Narrator B' }],
      }),
      makeBook({
        id: 'b3',
        libraryId: null,
        seriesList: [{ id: 's-null-lib', name: 'No Lib Series', sequence: null }],
      }),
    ];

    const resolvers = buildEntityLibraryResolvers(books, 'lib-a');

    // Entities present in activeLibraryId stay in activeLibraryId
    expect(resolvers.getSeriesLibraryId('s-shared')).toBe('lib-a');
    expect(resolvers.getAuthorLibraryId('a-shared')).toBe('lib-a');
    expect(resolvers.getNarratorLibraryId('n-a')).toBe('lib-a');

    // Entities only in lib-b resolve to lib-b
    expect(resolvers.getSeriesLibraryId('s-b-only')).toBe('lib-b');
    expect(resolvers.getAuthorLibraryId('a-b-only')).toBe('lib-b');
    expect(resolvers.getNarratorLibraryId('n-b-only')).toBe('lib-b');

    // Unknown or null-library entities fall back to activeLibraryId
    expect(resolvers.getSeriesLibraryId('s-null-lib')).toBe('lib-a');
    expect(resolvers.getAuthorLibraryId('unknown-author')).toBe('lib-a');
  });

  test('buildLibraryNameMap maps library IDs to names', () => {
    const libraries = [
      { id: 'lib-1', name: 'Audiobooks' },
      { id: 'lib-2', name: 'Kids' },
    ] as LibrarySummary[];
    const map = buildLibraryNameMap(libraries);
    expect(map.get('lib-1')).toBe('Audiobooks');
    expect(map.get('lib-2')).toBe('Kids');
    expect(map.get('missing')).toBeUndefined();
  });
});

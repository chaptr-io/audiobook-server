import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useLibraryFiltering } from '../src/components/library/useLibraryFiltering';
import { libraryPaths } from '../src/lib/library-routes';
import type { BookSummary, SeriesSummary } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function makeBook(id: string, title: string, positionSec = 0): BookSummary {
  return {
    id,
    libraryId: 'lib-1',
    title,
    subtitle: null,
    author: 'Author A',
    authors: [{ id: 'a1', name: 'Author A' }],
    narrator: 'Narrator A',
    narrators: [{ id: 'n1', name: 'Narrator A' }],
    series: 'Saga',
    seriesIndex: id === 'b1' ? '1' : '2',
    seriesList: [{ id: 's1', name: 'Saga', sequence: id === 'b1' ? '1' : '2' }],
    description: null,
    publisher: null,
    publishedYear: 2024,
    publishedDate: '2024-01-01',
    language: 'en',
    isbn: null,
    asin: null,
    genres: ['Sci-Fi'],
    tags: [],
    rating: 4.5,
    ratingCount: 100,
    ratingSource: null,
    userRating: null,
    userReview: null,
    explicit: false,
    abridged: false,
    durationSec: 3600,
    sizeBytes: 10_000_000,
    chapterCount: 5,
    audioCodec: 'aac',
    isSingleFile: true,
    hasCover: true,
    coverUrl: `/api/books/${id}/cover`,
    loudness: null,
    isMatched: true,
    matchedSource: 'audible',
    matchedMethod: 'quick',
    matchedAt: '2026-01-01T00:00:00.000Z',
    missingAt: null,
    isOrganized: true,
    organizedAt: null,
    fileMetadataSynced: true,
    fileMetadataDiffCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    progress:
      positionSec > 0
        ? {
            bookId: id,
            trackId: 't1',
            positionSec,
            overallPositionSec: positionSec,
            isFinished: false,
            finishedAt: null,
            clientUpdatedAt: '2026-01-01T01:00:00.000Z',
            serverUpdatedAt: '2026-01-01T01:00:00.000Z',
          }
        : null,
  };
}

const SERIES_LIST: SeriesSummary[] = [
  {
    id: 's1',
    name: 'Saga',
    description: null,
    fallbackDescription: null,
    fallbackDescriptionBookTitle: null,
    audibleMissingCount: null,
    audibleMissingBooks: null,
    audibleCheckedAt: null,
    audibleCheckedRegion: null,
    ignoreMissingReleased: false,
    bookCount: 2,
    completedCount: 0,
    totalDurationSec: 7200,
    books: [
      {
        id: 'b1',
        title: 'Alpha',
        sequence: '1',
        coverUrl: null,
        durationSec: 3600,
        isFinished: false,
      },
      {
        id: 'b2',
        title: 'Beta',
        sequence: '2',
        coverUrl: null,
        durationSec: 3600,
        isFinished: false,
      },
    ],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

const PATHS = libraryPaths('lib-1');
const EMPTY_SET = new Set<string>();
const EMPTY_AUTHOR_MISSING: never[] = [];
const EMPTY_LINKS: never[] = [];

type FilteringResult = ReturnType<typeof useLibraryFiltering>;

function FilteringProbe({
  books,
  catalogBooks,
  onResult,
}: {
  books: BookSummary[];
  catalogBooks: BookSummary[];
  onResult: (res: FilteringResult) => void;
}) {
  const res = useLibraryFiltering({
    books,
    catalogBooks,
    seriesList: SERIES_LIST,
    libraryId: 'lib-1',
    search: '',
    isAdmin: false,
    persistFilters: false,
    hideAuthorFilter: false,
    hideNarratorFilter: false,
    storageKeyPrefix: 'test_lib',
    authorMissingBooks: EMPTY_AUTHOR_MISSING,
    audibleRegion: 'us',
    customSearchLinks: EMPTY_LINKS,
    paths: PATHS,
    unmonitoredKeys: EMPTY_SET,
    showUnmonitoredMissing: false,
  });
  onResult(res);
  return <div data-testid="count">{res.filteredBooks.length}</div>;
}

describe('useLibraryFiltering progress tick decoupling', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('preserves non-progress memo references across 30s playback ticks while updating live card progress', () => {
    const catalogBooks = [makeBook('b1', 'Alpha', 120), makeBook('b2', 'Beta', 0)];
    let firstResult: FilteringResult | null = null;
    let secondResult: FilteringResult | null = null;

    const { rerender } = render(
      <MemoryRouter initialEntries={['/library/lib-1/books']}>
        <FilteringProbe
          books={catalogBooks}
          catalogBooks={catalogBooks}
          onResult={(r) => {
            firstResult = r;
          }}
        />
      </MemoryRouter>
    );

    expect(firstResult).not.toBeNull();
    expect(firstResult!.filteredBooks[0]?.progress?.positionSec).toBe(120);

    // Simulate a 30s playback progress tick on b1 (catalogBooks reference stays identical)
    const booksAfterTick: BookSummary[] = [
      {
        ...catalogBooks[0]!,
        progress: {
          ...catalogBooks[0]!.progress!,
          positionSec: 150,
          overallPositionSec: 150,
          clientUpdatedAt: '2026-01-01T01:00:30.000Z',
          serverUpdatedAt: '2026-01-01T01:00:30.000Z',
        },
      },
      catalogBooks[1]!,
    ];

    rerender(
      <MemoryRouter initialEntries={['/library/lib-1/books']}>
        <FilteringProbe
          books={booksAfterTick}
          catalogBooks={catalogBooks}
          onResult={(r) => {
            secondResult = r;
          }}
        />
      </MemoryRouter>
    );

    expect(secondResult).not.toBeNull();
    // Non-progress memos must keep the exact same object/array references
    expect(secondResult!.allMissingReleasedBooks).toBe(firstResult!.allMissingReleasedBooks);
    expect(secondResult!.authorOptions).toBe(firstResult!.authorOptions);
    expect(secondResult!.ratingPrior).toBe(firstResult!.ratingPrior);
    expect(secondResult!.hasCollapsibleSeries).toBe(firstResult!.hasCollapsibleSeries);
    expect(secondResult!.seriesBookCounts).toBe(firstResult!.seriesBookCounts);

    // Book cards must still receive the live progress update on b1 while keeping b2's reference
    expect(secondResult!.filteredBooks[0]?.progress?.positionSec).toBe(150);
    expect(secondResult!.filteredBooks[1]).toBe(catalogBooks[1]);
  });
});

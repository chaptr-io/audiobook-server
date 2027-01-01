import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { Sidebar } from '../src/components/layout/Sidebar';
import { canIncludeMissingBooksInMainView } from '../src/components/library/buildLibraryDisplayEntries';
import { LibraryFilterPopover } from '../src/components/library/LibraryFilterPopover';
import { useLibraryFiltering } from '../src/components/library/useLibraryFiltering';
import { loadPersistedLibraryFilters } from '../src/lib/library-filters';
import { libraryPaths } from '../src/lib/library-routes';
import type { BookSummary } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function makeBook(overrides: Partial<BookSummary> = {}): BookSummary {
  return {
    id: 'book-1',
    libraryId: 'lib-1',
    title: 'Sample Book',
    subtitle: null,
    author: 'Alice',
    authors: [{ id: 'a1', name: 'Alice' }],
    narrator: 'Bob',
    narrators: [{ id: 'n1', name: 'Bob' }],
    series: null,
    seriesSequence: null,
    seriesList: [],
    genres: ['Sci-Fi'],
    tags: ['Fav'],
    rating: 4.5,
    ratingCount: 100,
    userRating: 5,
    publishedYear: 2024,
    publishedDate: '2024-01-01',
    durationSec: 3600,
    sizeBytes: 1000,
    trackCount: 1,
    chapterCount: 1,
    audioCodec: 'aac',
    hasCover: true,
    coverUrl: '/cover.jpg',
    isMatched: true,
    isOrganized: true,
    fileMetadataSynced: true,
    createdAt: '2024-01-01T00:00:00Z',
    updatedAt: '2024-01-01T00:00:00Z',
    progress: {
      bookId: 'book-1',
      trackId: 't1',
      positionSec: 120,
      overallPositionSec: 120,
      isFinished: false,
      finishedAt: null,
      clientUpdatedAt: '2024-01-02T00:00:00Z',
      serverUpdatedAt: '2024-01-02T00:00:00Z',
    },
    ...overrides,
  } as unknown as BookSummary;
}

describe('Library filtering regressions (Finding #14)', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('clearAllFilters atomically clears filter, rating, myRating, and all secondary params in one update', () => {
    let latestSearch = '';
    let latestFiltering!: ReturnType<typeof useLibraryFiltering>;
    const books = [makeBook()];

    function Probe() {
      const location = useLocation();
      latestSearch = location.search;
      latestFiltering = useLibraryFiltering({
        books,
        seriesList: [],
        trackedBooks: [],
        libraryId: 'lib-1',
        paths: libraryPaths('lib-1'),
        search: '',
        isAdmin: true,
        persistFilters: true,
        hideAuthorFilter: false,
        hideNarratorFilter: false,
        storageKeyPrefix: 'audiobook_library',
        authorMissingBooks: [],
        audibleRegion: 'us',
        customSearchLinks: [],
        unmonitoredKeys: new Set(),
        showUnmonitoredMissing: false,
      });
      return null;
    }

    render(
      <MemoryRouter
        initialEntries={[
          '/library/lib-1/books?filter=in_progress&rating=4_plus&myRating=5&author=Alice&genre=Sci-Fi&tag=Fav&matched=matched&sort=rating',
        ]}
      >
        <Probe />
      </MemoryRouter>
    );

    expect(latestFiltering.statusFilter).toBe('in_progress');
    expect(latestFiltering.selectedRating).toBe('4_plus');
    expect(latestFiltering.selectedMyRating).toBe('5');
    expect(latestFiltering.selectedAuthor).toBe('Alice');
    expect(latestFiltering.hasSecondaryFilters).toBe(true);

    act(() => {
      latestFiltering.clearAllFilters();
    });

    const params = new URLSearchParams(latestSearch);
    expect(params.get('filter')).toBeNull();
    expect(params.get('rating')).toBeNull();
    expect(params.get('myRating')).toBeNull();
    expect(params.get('author')).toBeNull();
    expect(params.get('genre')).toBeNull();
    expect(params.get('tag')).toBeNull();
    expect(params.get('matched')).toBeNull();
    // Non-filter params like sort must remain untouched
    expect(params.get('sort')).toBe('rating');
    expect(latestFiltering.statusFilter).toBe('all');
    expect(latestFiltering.selectedRating).toBe('');
    expect(latestFiltering.selectedMyRating).toBe('');
    expect(latestFiltering.hasSecondaryFilters).toBe(false);
    expect(loadPersistedLibraryFilters('lib-1', true)).toEqual({});
  });

  it('handleClearSecondaryFilters and applyExclusiveManageFilters both clear rating and myRating', () => {
    let latestSearch = '';
    let latestFiltering!: ReturnType<typeof useLibraryFiltering>;
    const books = [makeBook()];

    function Probe() {
      const location = useLocation();
      latestSearch = location.search;
      latestFiltering = useLibraryFiltering({
        books,
        seriesList: [],
        trackedBooks: [],
        libraryId: 'lib-1',
        paths: libraryPaths('lib-1'),
        search: '',
        isAdmin: true,
        persistFilters: false,
        hideAuthorFilter: false,
        hideNarratorFilter: false,
        storageKeyPrefix: 'audiobook_library',
        authorMissingBooks: [],
        audibleRegion: 'us',
        customSearchLinks: [],
        unmonitoredKeys: new Set(),
        showUnmonitoredMissing: false,
      });
      return null;
    }

    render(
      <MemoryRouter
        initialEntries={[
          '/library/lib-1/books?filter=in_progress&rating=4_plus&myRating=5&author=Alice',
        ]}
      >
        <Probe />
      </MemoryRouter>
    );

    act(() => {
      latestFiltering.handleClearSecondaryFilters();
    });

    let params = new URLSearchParams(latestSearch);
    expect(params.get('filter')).toBe('in_progress');
    expect(params.get('rating')).toBeNull();
    expect(params.get('myRating')).toBeNull();
    expect(params.get('author')).toBeNull();

    // Re-apply rating + myRating, then test applyExclusiveManageFilters
    act(() => {
      latestFiltering.updateQueryParam('rating', '4_plus');
    });
    act(() => {
      latestFiltering.updateQueryParam('myRating', '5');
    });
    act(() => {
      latestFiltering.applyExclusiveManageFilters({ issue: 'no_cover' });
    });

    params = new URLSearchParams(latestSearch);
    expect(params.get('issue')).toBe('no_cover');
    expect(params.get('filter')).toBeNull();
    expect(params.get('rating')).toBeNull();
    expect(params.get('myRating')).toBeNull();
  });

  it('LibraryFilterPopover myRating submenu clears selection and omits the text search input', () => {
    const onSelectMyRating = mock(() => {});

    const { getByRole, getByText, queryByPlaceholderText } = render(
      <LibraryFilterPopover
        authors={[{ value: 'Alice', label: 'Alice', count: 1 }]}
        genres={[]}
        tags={[]}
        narrators={[]}
        matchOptions={[]}
        organizationOptions={[]}
        fileMetadataOptions={[]}
        issues={[]}
        selectedAuthor=""
        selectedGenre=""
        selectedTag=""
        selectedNarrator=""
        selectedMatch=""
        selectedOrganization=""
        selectedFileMetadata=""
        selectedIssue=""
        isAdmin={false}
        onSelectAuthor={() => {}}
        onSelectGenre={() => {}}
        onSelectTag={() => {}}
        onSelectNarrator={() => {}}
        onSelectMatch={() => {}}
        onSelectOrganization={() => {}}
        onSelectFileMetadata={() => {}}
        onSelectIssue={() => {}}
        myRatingOptions={[
          { value: '5', label: '5 ★', count: 2 },
          { value: 'rated', label: 'Rated', count: 4 },
        ]}
        selectedMyRating="5"
        onSelectMyRating={onSelectMyRating}
        onClearAll={() => {}}
      />
    );

    // Open filter popover
    fireEvent.click(getByRole('button', { name: /^Filter:/i }));
    // Navigate into "My Rating" submenu
    fireEvent.click(getByText('My Rating'));

    // Non-searchable bucket must not render a submenu search input
    expect(queryByPlaceholderText(/Search my rating/i)).toBeNull();

    // Clicking the submenu Clear button calls onSelectMyRating(null)
    fireEvent.click(getByRole('button', { name: 'Clear' }));
    expect(onSelectMyRating).toHaveBeenCalledWith(null);
  });

  it('canIncludeMissingBooksInMainView returns false when selectedMyRating is active', () => {
    const base = {
      effectiveShowMissing: true,
      selectedIssue: '' as const,
      statusFilter: 'all' as const,
      selectedMyRating: '' as const,
      selectedGenre: '',
      selectedTag: '',
      selectedMatch: '' as const,
      selectedOrganization: '' as const,
      selectedFileMetadata: '' as const,
      selectedCodecsCount: 0,
    };

    expect(canIncludeMissingBooksInMainView(base)).toBe(true);
    expect(canIncludeMissingBooksInMainView({ ...base, selectedMyRating: '5' })).toBe(false);
    expect(canIncludeMissingBooksInMainView({ ...base, selectedMyRating: 'rated' })).toBe(false);
    expect(canIncludeMissingBooksInMainView({ ...base, selectedMyRating: 'unrated' })).toBe(false);
  });

  it('excludes ebook-only books from uncheckedFileMetadataCount and fileMetadata=unchecked filter', () => {
    let latestFiltering!: ReturnType<typeof useLibraryFiltering>;
    const books = [
      makeBook({
        id: 'audio-synced',
        title: 'Audio Synced',
        hasAudio: true,
        fileMetadataSynced: true,
      }),
      makeBook({
        id: 'audio-unchecked',
        title: 'Audio Unchecked',
        hasAudio: true,
        fileMetadataSynced: null,
      }),
      makeBook({
        id: 'ebook-only-1',
        title: 'Ebook Only 1',
        hasAudio: false,
        hasEbook: true,
        durationSec: 0,
        trackCount: 0,
        fileMetadataSynced: null,
      }),
      makeBook({
        id: 'ebook-only-2',
        title: 'Ebook Only 2',
        hasAudio: false,
        hasEbook: true,
        durationSec: 0,
        trackCount: 0,
        fileMetadataSynced: null,
      }),
    ];

    function Probe() {
      latestFiltering = useLibraryFiltering({
        books,
        seriesList: [],
        trackedBooks: [],
        libraryId: 'lib-1',
        paths: libraryPaths('lib-1'),
        search: '',
        isAdmin: true,
        persistFilters: false,
        hideAuthorFilter: false,
        hideNarratorFilter: false,
        storageKeyPrefix: 'audiobook_library',
        authorMissingBooks: [],
        audibleRegion: 'us',
        customSearchLinks: [],
        unmonitoredKeys: new Set(),
        showUnmonitoredMissing: false,
      });
      return null;
    }

    render(
      <MemoryRouter initialEntries={['/library/lib-1/books?file_meta=unchecked']}>
        <Probe />
      </MemoryRouter>
    );

    expect(latestFiltering.uncheckedFileMetadataCount).toBe(1);
    expect(latestFiltering.fileMetadataOptions.find((o) => o.value === 'unchecked')?.count).toBe(1);
    expect(latestFiltering.fileMetadataOptions.find((o) => o.value === 'in_sync')?.count).toBe(1);
    expect(latestFiltering.filteredBooks.map((b) => b.id)).toEqual(['audio-unchecked']);
  });

  it('preserves saved sort on same-page PUSH to bare library URL while keeping Browser Back POP and explicit reset working', () => {
    let latestSearch = '';
    let latestFiltering!: ReturnType<typeof useLibraryFiltering>;
    let navigateFn!: ReturnType<typeof useNavigate>;
    const books = [makeBook()];

    function Probe() {
      const location = useLocation();
      latestSearch = location.search;
      navigateFn = useNavigate();
      latestFiltering = useLibraryFiltering({
        books,
        seriesList: [],
        trackedBooks: [],
        libraryId: 'lib-1',
        paths: libraryPaths('lib-1'),
        search: '',
        isAdmin: true,
        persistFilters: true,
        hideAuthorFilter: false,
        hideNarratorFilter: false,
        storageKeyPrefix: 'audiobook_library',
        authorMissingBooks: [],
        audibleRegion: 'us',
        customSearchLinks: [],
        unmonitoredKeys: new Set(),
        showUnmonitoredMissing: false,
      });
      return null;
    }

    render(
      <MemoryRouter initialEntries={['/library/lib-1/books']}>
        <Probe />
      </MemoryRouter>
    );

    // User changes sort to rating asc (non-default field + non-default direction)
    act(() => {
      latestFiltering.handleSortChange('rating', 'asc');
    });
    expect(latestFiltering.sort).toBe('rating');
    expect(latestFiltering.sortDir).toBe('asc');
    expect(latestSearch).toBe('?sort=rating&dir=asc');

    // User also applies a genre filter
    act(() => {
      latestFiltering.updateQueryParam('genre', 'Sci-Fi');
    });
    expect(latestFiltering.selectedGenre).toBe('Sci-Fi');

    // Clicking the Library nav link while already on the library page pushes the bare URL:
    // filters should clear, while the user's saved sort must be preserved.
    act(() => {
      void navigateFn('/library/lib-1/books');
    });
    expect(latestFiltering.selectedGenre).toBe('');
    expect(latestFiltering.sort).toBe('rating');
    expect(latestFiltering.sortDir).toBe('asc');
    expect(latestSearch).toBe('?sort=rating&dir=asc');

    // Explicit reset back to default title/asc via sort control must still work
    act(() => {
      latestFiltering.handleSortChange('title', 'asc');
    });
    expect(latestFiltering.sort).toBe('title');
    expect(latestFiltering.sortDir).toBe('asc');
    expect(latestSearch).toBe('');

    // Set a non-default sort, then navigate Back (POP) to the earlier unsorted entry
    act(() => {
      latestFiltering.handleSortChange('recent', 'desc');
    });
    expect(latestFiltering.sort).toBe('recent');
    expect(latestSearch).toBe('?sort=recent');

    act(() => {
      void navigateFn(-1);
    });
    expect(latestFiltering.sort).toBe('title');
    expect(latestFiltering.sortDir).toBe('asc');
    expect(latestSearch).toBe('');
  });

  it('clicking the active desktop Sidebar Library link with only sort params keeps sort and does not clear URL params', () => {
    const prevMatchMedia = window.matchMedia;
    window.matchMedia = (() => ({
      matches: true,
      media: '(min-width: 768px)',
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent() {
        return false;
      },
    })) as typeof window.matchMedia;

    let latestUrl = '';
    function LocationProbe() {
      const loc = useLocation();
      latestUrl = `${loc.pathname}${loc.search}`;
      return null;
    }

    try {
      const view = render(
        <MemoryRouter initialEntries={['/library/lib-1/books?sort=rating&dir=asc']}>
          <Sidebar
            activeLibraryId="lib-1"
            collapsed={false}
            isAdmin={true}
            showDownloads={true}
            counts={{ books: 10, series: 2, authors: 3, downloads: 0, inbox: 0, issues: 0 }}
            onToggleCollapse={() => {}}
          />
          <LocationProbe />
        </MemoryRouter>
      );

      expect(latestUrl).toBe('/library/lib-1/books?sort=rating&dir=asc');
      const libraryLink = view.getByRole('link', { name: /Library/i });
      fireEvent.click(libraryLink);
      expect(latestUrl).toBe('/library/lib-1/books?sort=rating&dir=asc');
    } finally {
      window.matchMedia = prevMatchMedia;
    }
  });
});

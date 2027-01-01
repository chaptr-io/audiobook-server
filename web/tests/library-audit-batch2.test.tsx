import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import {
  buildLibraryDisplayEntries,
  canIncludeMissingBooksInMainView,
} from '../src/components/library/buildLibraryDisplayEntries';
import { LibraryMissingBooksView } from '../src/components/library/LibraryMissingBooksView';
import { useLibraryFiltering } from '../src/components/library/useLibraryFiltering';
import {
  extractLibraryIdFromPath,
  isBooksBrowsePathname,
  libraryPaths,
} from '../src/lib/library-routes';
import { DEFAULT_RATING_SORT_PRIOR } from '../src/lib/sort';
import type { BookSummary } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function makeBook(overrides: Partial<BookSummary> = {}): BookSummary {
  return {
    id: overrides.id ?? 'b1',
    libraryId: 'lib-1',
    title: 'Book One',
    subtitle: null,
    author: 'Author A',
    authors: [{ id: 'a1', name: 'Author A' }],
    narrator: 'Narrator A',
    narrators: [{ id: 'n1', name: 'Narrator A' }],
    series: 'Test Series',
    seriesIndex: '1',
    seriesList: [{ id: 's1', name: 'Test Series', sequence: '1' }],
    publisher: null,
    publishedYear: 2024,
    publishedDate: '2024-01-01',
    description: null,
    genres: ['Sci-Fi'],
    tags: [],
    language: 'en',
    asin: null,
    isbn: null,
    explicit: false,
    abridged: false,
    dramatized: false,
    durationSec: 3600,
    sizeBytes: 1000,
    trackCount: 1,
    hasAudio: true,
    hasEbook: false,
    ebookFormat: null,
    coverUrl: null,
    coverPalette: null,
    rating: 4.5,
    ratingCount: 100,
    ratingSource: 'audible',
    userRating: null,
    userReview: null,
    matchedSource: 'audible',
    matchedAt: '2024-01-01T00:00:00Z',
    missingAt: null,
    isOrganized: true,
    fileMetadataSynced: true,
    fileMetadataDiffCount: 0,
    codecs: ['aac'],
    progress: null,
    readingProgress: null,
    createdAt: '2024-01-01T00:00:00Z',
    updatedAt: '2024-01-01T00:00:00Z',
    ...overrides,
  } as BookSummary;
}

function FilteringHarness() {
  const navigate = useNavigate();
  const f = useLibraryFiltering({
    books: [makeBook()],
    seriesList: [],
    libraryId: 'lib-1',
    search: '',
    isAdmin: true,
    persistFilters: true,
    hideAuthorFilter: false,
    hideNarratorFilter: false,
    storageKeyPrefix: 'test_lib',
    authorMissingBooks: [],
    audibleRegion: 'us',
    customSearchLinks: [],
    paths: libraryPaths('lib-1'),
    unmonitoredKeys: new Set(),
    showUnmonitoredMissing: false,
    showMissingInLibrary: false,
  });

  return (
    <div>
      <div data-testid="genre">{f.selectedGenre || 'none'}</div>
      <div data-testid="format">{f.selectedFormat}</div>
      <button type="button" onClick={() => f.updateQueryParam('genre', 'Sci-Fi')}>
        Apply Genre
      </button>
      <button type="button" onClick={() => f.updateQueryParam('format', 'ebook')}>
        Apply Format
      </button>
      <button type="button" onClick={() => f.updateQueryParam('format', 'all')}>
        Reset Format All
      </button>
      <button type="button" onClick={() => f.handleClearSecondaryFilters()}>
        Clear Secondary
      </button>
      <button type="button" onClick={() => navigate(-1)}>
        Go Back
      </button>
    </div>
  );
}

describe('Library Audit Batch 2 Regressions', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('Web2 #2 & #10: safely handles malformed /library/:id URLs and scopes isBooksBrowsePathname', () => {
    expect(extractLibraryIdFromPath('/library/100%/books')).toBeNull();
    expect(extractLibraryIdFromPath('/library/%E0%A4%A/books')).toBeNull();
    expect(extractLibraryIdFromPath('/library/lib-1/books')).toBe('lib-1');

    expect(isBooksBrowsePathname('/library')).toBe(true);
    expect(isBooksBrowsePathname('/library/lib-1/books')).toBe(true);
    expect(isBooksBrowsePathname('/library/lib-1/books/')).toBe(true);
    expect(isBooksBrowsePathname('/library/lib-1/add')).toBe(false);
    expect(isBooksBrowsePathname('/library/lib-1/missing-books/B001')).toBe(false);
    expect(isBooksBrowsePathname('/library/lib-1/tracked-books/t1')).toBe(false);
  });

  it('Web1 #1 & #2: Back navigation stays unfiltered and format filter is cleared properly', () => {
    const view = render(
      <MemoryRouter initialEntries={['/library/lib-1/books']}>
        <FilteringHarness />
      </MemoryRouter>
    );

    expect(view.getByTestId('genre').textContent).toBe('none');

    // Apply genre filter (pushes history entry & persists to localStorage)
    fireEvent.click(view.getByText('Apply Genre'));
    expect(view.getByTestId('genre').textContent).toBe('Sci-Fi');

    // Navigating back must NOT re-restore persisted localStorage genre filter
    fireEvent.click(view.getByText('Go Back'));
    expect(view.getByTestId('genre').textContent).toBe('none');

    // Apply format filter and clear via Clear Secondary
    fireEvent.click(view.getByText('Apply Format'));
    expect(view.getByTestId('format').textContent).toBe('ebook');
    fireEvent.click(view.getByText('Clear Secondary'));
    expect(view.getByTestId('format').textContent).toBe('all');

    // Setting format to 'all' also clears it
    fireEvent.click(view.getByText('Apply Format'));
    expect(view.getByTestId('format').textContent).toBe('ebook');
    fireEvent.click(view.getByText('Reset Format All'));
    expect(view.getByTestId('format').textContent).toBe('all');
  });

  it('Web1 #4: excludes missing Audible entries for ebook/incompatible filters and dedupes per series', () => {
    expect(
      canIncludeMissingBooksInMainView({
        effectiveShowMissing: true,
        selectedIssue: '',
        statusFilter: 'all',
        selectedMyRating: '',
        selectedGenre: '',
        selectedTag: '',
        selectedMatch: '',
        selectedOrganization: '',
        selectedFileMetadata: '',
        selectedCodecsCount: 0,
        selectedFormat: 'ebook',
      })
    ).toBe(false);

    const book = makeBook({
      id: 'b1',
      series: 'Solo Series',
      seriesList: [{ id: 's1', name: 'Solo Series', sequence: '1' }],
    });
    const missingItem = {
      key: 'm1',
      seriesId: 's1',
      seriesName: 'Solo Series',
      seriesHref: '/library/lib-1/series/s1',
      seriesBookCount: 1,
      seriesMissingCount: 1,
      trackedBookId: null,
      createdAt: null,
      missing: {
        key: 'missing-b001',
        asin: 'B001',
        title: 'Book Two',
        authorLabel: 'Author A',
        narrators: ['Narrator A'],
        sequence: '2',
        sequenceSort: 2,
        publishedYear: 2025,
        publishedDate: '2025-02-01',
        durationSec: 3600,
        rating: 4.8,
        ratingCount: 50,
        coverUrl: null,
        audibleUrl: 'https://www.audible.com/pd/B001',
        audibleTld: 'com',
        customSearchLinks: [],
        source: 'audible' as const,
        isUpcoming: false,
        isUnmonitored: false,
        isGap: false,
      },
    };

    // With incompatible statusFilter='finished', 1-book series must flatten to a book card
    const entriesFinished = buildLibraryDisplayEntries({
      isShowingRecentUpcoming: false,
      effectiveShowMissing: true,
      allowMissingInLibrary: true,
      showMissingInLibrary: true,
      groupSeries: true,
      filteredBooks: [book],
      seriesList: [],
      allMonitoredMissingEntries: [missingItem, { ...missingItem, key: 'm1-dup' }],
      seriesIdByName: new Map([['solo series', 's1']]),
      seriesBookCounts: new Map([['solo series', 1]]),
      seriesMissingReleasedCounts: new Map([['s1', 1]]),
      seriesUpcomingReleaseDates: new Map(),
      ratingPrior: DEFAULT_RATING_SORT_PRIOR,
      sort: 'title',
      sortDir: 'asc',
      search: '',
      selectedType: 'all',
      selectedFormat: 'all',
      selectedRating: '',
      selectedMyRating: '',
      selectedAuthor: '',
      selectedNarrator: '',
      selectedGenre: '',
      selectedTag: '',
      selectedMatch: '',
      selectedOrganization: '',
      selectedFileMetadata: '',
      selectedCodecsCount: 0,
      selectedIssue: '',
      statusFilter: 'finished',
    });
    expect(entriesFinished).toHaveLength(1);
    expect(entriesFinished[0]!.kind).toBe('book');

    // With compatible filters, duplicate ASINs in the same series are deduplicated
    const entriesAll = buildLibraryDisplayEntries({
      isShowingRecentUpcoming: false,
      effectiveShowMissing: true,
      allowMissingInLibrary: true,
      showMissingInLibrary: true,
      groupSeries: true,
      filteredBooks: [book],
      seriesList: [],
      allMonitoredMissingEntries: [missingItem, { ...missingItem, key: 'm1-dup' }],
      seriesIdByName: new Map([['solo series', 's1']]),
      seriesBookCounts: new Map([['solo series', 1]]),
      seriesMissingReleasedCounts: new Map([['s1', 1]]),
      seriesUpcomingReleaseDates: new Map(),
      ratingPrior: DEFAULT_RATING_SORT_PRIOR,
      sort: 'title',
      sortDir: 'asc',
      search: '',
      selectedType: 'all',
      selectedFormat: 'all',
      selectedRating: '',
      selectedMyRating: '',
      selectedAuthor: '',
      selectedNarrator: '',
      selectedGenre: '',
      selectedTag: '',
      selectedMatch: '',
      selectedOrganization: '',
      selectedFileMetadata: '',
      selectedCodecsCount: 0,
      selectedIssue: '',
      statusFilter: 'all',
    });
    expect(entriesAll).toHaveLength(1);
    expect(entriesAll[0]!.kind).toBe('series');
    if (entriesAll[0]!.kind === 'series') {
      expect(entriesAll[0]!.missingItems).toHaveLength(1);
    }
  });

  it('Web1 #3: LibraryMissingBooksView shows unmonitored toggle when empty and renders ungrouped books in grouped List view', () => {
    const onToggle = mock(() => {});
    const view = render(
      <MemoryRouter>
        <LibraryMissingBooksView
          filteredMissingBooks={[]}
          groupedMissingSeries={[]}
          ungroupedMissingBooks={[]}
          activeMissingPoolCount={0}
          totalUnmonitoredMissingCount={2}
          showUnmonitoredMissing={false}
          onToggleShowUnmonitored={onToggle}
          viewMode="list"
          groupSeries={true}
          cardSizePx={180}
          compactCards={false}
          gridStyle={{}}
          sort="title"
          sortDir="asc"
          libraryId="lib-1"
          coverVersions={{}}
          isAdmin={true}
          selectionMode={false}
          selectedIds={new Set()}
          onToggleSelectBooks={() => {}}
          getSeriesSelectionState={() => 'none'}
          activeBookId={null}
          isPlaying={false}
        />
      </MemoryRouter>
    );

    const toggleBtn = view.getByRole('button', { name: /Show unmonitored \(2\)/i });
    fireEvent.click(toggleBtn);
    expect(onToggle).toHaveBeenCalledTimes(1);

    const standaloneEntry = {
      key: 'tracked-1',
      seriesId: null,
      seriesName: null,
      seriesHref: null,
      seriesBookCount: 0,
      seriesMissingCount: 0,
      trackedBookId: 'tb-1',
      createdAt: '2025-01-01T00:00:00Z',
      missing: {
        key: 'missing-b999',
        asin: 'B999',
        title: 'Standalone Tracked Book',
        authorLabel: 'Solo Author',
        narrators: [],
        sequence: null,
        sequenceSort: 999999,
        publishedYear: 2025,
        publishedDate: '2025-01-01',
        durationSec: 3600,
        rating: null,
        ratingCount: null,
        coverUrl: null,
        audibleUrl: 'https://www.audible.com/pd/B001',
        audibleTld: 'com',
        customSearchLinks: [],
        source: 'audible' as const,
        isUpcoming: false,
        isUnmonitored: false,
        isGap: false,
      },
    };

    view.rerender(
      <MemoryRouter>
        <LibraryMissingBooksView
          filteredMissingBooks={[standaloneEntry]}
          groupedMissingSeries={[]}
          ungroupedMissingBooks={[standaloneEntry]}
          activeMissingPoolCount={1}
          totalUnmonitoredMissingCount={1}
          showUnmonitoredMissing={false}
          onToggleShowUnmonitored={onToggle}
          viewMode="list"
          groupSeries={true}
          cardSizePx={180}
          compactCards={false}
          gridStyle={{}}
          sort="title"
          sortDir="asc"
          libraryId="lib-1"
          coverVersions={{}}
          isAdmin={true}
          selectionMode={false}
          selectedIds={new Set()}
          onToggleSelectBooks={() => {}}
          getSeriesSelectionState={() => 'none'}
          activeBookId={null}
          isPlaying={false}
        />
      </MemoryRouter>
    );

    expect(view.getByText('Standalone Tracked Book')).toBeTruthy();
    expect(view.getByRole('button', { name: /Show unmonitored \(1\)/i })).toBeTruthy();
  });
});

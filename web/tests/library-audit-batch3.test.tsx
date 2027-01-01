import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { BookCard } from '../src/components/library/BookCard';
import { CollapsedSeriesGridCard } from '../src/components/library/CollapsedSeriesGridCard';
import { LibraryListTable } from '../src/components/library/LibraryListTable';
import {
  type CollapsedSeriesGroup,
  computeSeriesRatingStats,
  getBookSortMetaLine,
  getSeriesProgressSummary,
  getSeriesSortMetaLine,
  groupAndSortMissingBooksBySeries,
} from '../src/lib/library-display';
import {
  hasAnyPersistedLibraryFilters,
  savePersistedLibraryFilters,
} from '../src/lib/library-filters';
import { libraryPaths } from '../src/lib/library-routes';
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

describe('Library Audit Batch 3 Regressions', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('Web2 #5 & #8: supports my_rating meta line, preserves uncounted rated books, aligns hybrid series progress, and sorts missing series by full date', () => {
    const ratedBook = makeBook({ id: 'b1', userRating: 4.5, rating: 5.0, ratingCount: 100 });
    const uncountedRatedBook = makeBook({ id: 'b2', rating: 3.0, ratingCount: null });
    expect(getBookSortMetaLine(ratedBook, 'my_rating')).toBe('★ 4.5');

    const stats = computeSeriesRatingStats([ratedBook, uncountedRatedBook]);
    // Uncounted rated book (weight 1) is preserved alongside counted book (weight 100)
    expect(stats.weightedRating).not.toBeNull();
    expect(stats.weightedRating!).toBeLessThan(5.0);
    expect(stats.weightedRating!).toBeGreaterThan(4.9);

    // Hybrid series: 1 finished 0-duration ebook + 1 unstarted audio book = 50% progress in both helpers
    const finishedEbook = makeBook({
      id: 'eb1',
      durationSec: 0,
      hasAudio: false,
      hasEbook: true,
      progress: {
        bookId: 'eb1',
        trackId: null,
        positionSec: 0,
        overallPositionSec: 0,
        isFinished: true,
        finishedAt: '2025-01-01T00:00:00Z',
        clientUpdatedAt: '2025-01-01T00:00:00Z',
        serverUpdatedAt: '2025-01-01T00:00:00Z',
      },
    });
    const unstartedAudio = makeBook({ id: 'au1', durationSec: 3600, progress: null });
    const summary = getSeriesProgressSummary([finishedEbook, unstartedAudio]);
    expect(summary.percent).toBe(50);

    const group: CollapsedSeriesGroup = {
      kind: 'series',
      key: 'series:s1',
      seriesId: 's1',
      name: 'Hybrid Series',
      author: 'Author A',
      books: [finishedEbook, unstartedAudio],
      completedCount: 1,
      totalDurationSec: 3600,
      totalSizeBytes: 1000,
      minCreatedAt: '2024-01-01T00:00:00Z',
      maxCreatedAt: '2024-01-01T00:00:00Z',
      minPublishedKey: null,
      maxPublishedKey: null,
      maxLastPlayedKey: null,
      avgRating: 4.0,
      weightedRating: 4.8,
      totalRatingCount: 100,
      avgUserRating: null,
      userRatedCount: 0,
    };
    expect(getSeriesSortMetaLine(group, 'progress', 'desc')).toBe('50% complete');
    // Displays weightedRating alongside totalRatingCount
    expect(getSeriesSortMetaLine(group, 'rating', 'desc')).toBe('★ 4.8 avg (100)');

    // Full-date publish sort orders same-year missing series chronologically
    const makeMissing = (seriesId: string, seriesName: string, publishedDate: string) => ({
      key: `m-${seriesId}`,
      seriesId,
      seriesName,
      seriesHref: `/library/lib-1/series/${seriesId}`,
      seriesBookCount: 0,
      seriesMissingCount: 1,
      trackedBookId: null,
      createdAt: null,
      missing: {
        key: `item-${seriesId}`,
        asin: `B${seriesId}`,
        title: `Missing ${seriesName}`,
        authorLabel: 'Author A',
        narrators: [],
        sequence: '1',
        sequenceSort: 1,
        publishedYear: 2025,
        publishedDate,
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
    });
    const sorted = groupAndSortMissingBooksBySeries(
      [
        makeMissing('s-nov', 'Alpha Series', '2025-11-15'),
        makeMissing('s-feb', 'Zeta Series', '2025-02-01'),
      ],
      [],
      'published',
      'asc',
      DEFAULT_RATING_SORT_PRIOR
    );
    expect(sorted.map((s) => s.seriesName)).toEqual(['Zeta Series', 'Alpha Series']);
  });

  it('Web2 #11: sanitizes empty/undefined persisted library filters', () => {
    expect(hasAnyPersistedLibraryFilters({ codec: [], genre: undefined })).toBe(false);
    savePersistedLibraryFilters('lib-1', { codec: [], genre: undefined });
    expect(localStorage.length).toBe(0);
  });

  it('Web1 #6 & #9: CollapsedSeriesGridCard uses theme-accent-2 classes and BookCard groups Dramatized + sequence badges', () => {
    const finishedBook = makeBook({
      id: 'b1',
      dramatized: true,
      progress: {
        bookId: 'b1',
        trackId: null,
        positionSec: 3600,
        overallPositionSec: 3600,
        isFinished: true,
        finishedAt: '2025-01-01T00:00:00Z',
        clientUpdatedAt: '2025-01-01T00:00:00Z',
        serverUpdatedAt: '2025-01-01T00:00:00Z',
      },
    });

    const cardView = render(
      <MemoryRouter>
        <BookCard book={finishedBook} coverVersion={0} />
      </MemoryRouter>
    );
    const dramatizedBadge = cardView.getByText('Dramatized');
    const seqBadge = cardView.getByText('#1');
    expect(dramatizedBadge.parentElement).toBe(seqBadge.parentElement);

    const seriesGroup: CollapsedSeriesGroup = {
      kind: 'series',
      key: 'series:s1',
      seriesId: 's1',
      name: 'Complete Series',
      author: 'Author A',
      books: [finishedBook],
      completedCount: 1,
      totalDurationSec: 3600,
      totalSizeBytes: 1000,
      minCreatedAt: '2024-01-01T00:00:00Z',
      maxCreatedAt: '2024-01-01T00:00:00Z',
      minPublishedKey: null,
      maxPublishedKey: null,
      maxLastPlayedKey: null,
      avgRating: null,
      weightedRating: null,
      totalRatingCount: 0,
      avgUserRating: null,
      userRatedCount: 0,
    };
    const seriesView = render(
      <MemoryRouter>
        <CollapsedSeriesGridCard
          group={seriesGroup}
          libraryId="lib-1"
          coverVersions={{}}
          compact={false}
          metaLine={null}
          selectionMode={false}
          selectionState="none"
          onToggleSelectBooks={mock(() => {})}
          isActiveSeries={false}
          isPlaying={false}
        />
      </MemoryRouter>
    );
    const completeEl = seriesView.getByTitle('Complete');
    expect(completeEl.className).toContain('theme-accent-2-solid');
    expect(completeEl.className).not.toContain('bg-emerald-500');
  });

  it('Web1 #5 & #14: LibraryListSeriesRow hides checkbox and shows Missing pill for untracked 0-book series', () => {
    const emptyMissingSeries: CollapsedSeriesGroup = {
      kind: 'series',
      key: 'series:empty-missing',
      seriesId: 's-empty',
      name: 'Missing Only Series',
      author: 'Author A',
      books: [],
      missingCount: 2,
      completedCount: 0,
      totalDurationSec: 0,
      totalSizeBytes: 0,
      minCreatedAt: '2024-01-01T00:00:00Z',
      maxCreatedAt: '2024-01-01T00:00:00Z',
      minPublishedKey: null,
      maxPublishedKey: null,
      maxLastPlayedKey: null,
      avgRating: null,
      weightedRating: null,
      totalRatingCount: 0,
      avgUserRating: null,
      userRatedCount: 0,
    };

    const view = render(
      <MemoryRouter>
        <LibraryListTable
          listContainerRef={{ current: null }}
          listVirtual={{ startIndex: 0, endIndex: 0, topPadding: 0, bottomPadding: 0 }}
          listRows={[
            {
              kind: 'series',
              key: emptyMissingSeries.key,
              group: emptyMissingSeries,
              isExpanded: false,
            },
          ]}
          filteredBooks={[]}
          sort="title"
          sortDir="asc"
          hideAuthorFilter={false}
          onColumnSort={mock(() => {})}
          activeBookId={null}
          isPlaying={false}
          selectedIds={new Set()}
          selectionMode={true}
          coverVersions={{}}
          paths={libraryPaths('lib-1')}
          libraryId="lib-1"
          onToggleSelect={mock(() => {})}
          onToggleSelectBooks={mock(() => {})}
          onToggleSeriesExpanded={mock(() => {})}
        />
      </MemoryRouter>
    );

    expect(view.queryByLabelText(/Select all books in Missing Only Series/i)).toBeNull();
    expect(view.queryByText('0/0')).toBeNull();
    expect(view.getAllByText('Missing').length).toBeGreaterThanOrEqual(1);
  });
});

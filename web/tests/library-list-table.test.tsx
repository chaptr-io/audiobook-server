import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { createRef } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { LibraryListTable, type LibraryListRow } from '../src/components/library/LibraryListTable';
import type { CollapsedSeriesGroup, MissingBookEntry } from '../src/lib/library-display';
import { libraryPaths } from '../src/lib/library-routes';
import type { BookSummary } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function makeBook(overrides: Partial<BookSummary> = {}): BookSummary {
  return {
    id: 'book-1',
    libraryId: 'lib-1',
    title: 'A Thousand Li: The First Step',
    subtitle: null,
    author: 'Tao Wong',
    narrator: 'Travis Baldree',
    series: 'A Thousand Li',
    seriesIndex: '1',
    authors: [{ id: 'author-1', name: 'Tao Wong' }],
    narrators: [{ id: 'narrator-1', name: 'Travis Baldree' }],
    seriesList: [{ id: 'series-1', name: 'A Thousand Li', sequence: '1' }],
    publisher: null,
    description: null,
    publishedYear: 2019,
    publishedDate: '2019-03-01',
    genres: [],
    tags: [],
    language: 'en',
    asin: null,
    isbn: null,
    explicit: false,
    abridged: false,
    durationSec: 36000,
    sizeBytes: 500_000_000,
    chapterCount: 0,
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
    isMatched: true,
    matchedSource: 'audible',
    matchedMethod: 'quick',
    matchedAt: '2026-01-01T00:00:00.000Z',
    missingAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    progress: null,
    ...overrides,
  };
}

function makeSeriesGroup(books: BookSummary[]): CollapsedSeriesGroup {
  return {
    kind: 'series',
    key: 'series:series-1',
    seriesId: 'series-1',
    name: 'A Thousand Li',
    author: 'Tao Wong',
    books,
    completedCount: 0,
    totalDurationSec: books.reduce((sum, book) => sum + book.durationSec, 0),
    totalSizeBytes: books.reduce((sum, book) => sum + book.sizeBytes, 0),
    minCreatedAt: '2026-01-01T00:00:00.000Z',
    maxCreatedAt: '2026-01-01T00:00:00.000Z',
    minPublishedKey: '2019-03-01',
    maxPublishedKey: '2025-01-01',
    maxLastPlayedKey: null,
    avgRating: null,
    totalRatingCount: 0,
  };
}

describe('LibraryListTable series row hit targets', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('shrink-wraps the series title link and expands the row when clicking outside the link', () => {
    const book = makeBook();
    const group = makeSeriesGroup([book]);
    const rows: LibraryListRow[] = [{ kind: 'series', key: group.key, group, isExpanded: false }];
    const onToggleSeriesExpanded = mock(() => {});

    const { getByText } = render(
      <MemoryRouter>
        <LibraryListTable
          listContainerRef={createRef<HTMLTableSectionElement>()}
          listVirtual={{ startIndex: 0, endIndex: 0, topPadding: 0, bottomPadding: 0 }}
          listRows={rows}
          filteredBooks={[book]}
          sort="title"
          sortDir="asc"
          hideAuthorFilter={false}
          onColumnSort={() => {}}
          activeBookId={null}
          isPlaying={false}
          selectedIds={new Set()}
          selectionMode={false}
          coverVersions={{}}
          paths={libraryPaths('lib-1')}
          onToggleSelect={() => {}}
          onToggleSelectBooks={() => {}}
          onToggleSeriesExpanded={onToggleSeriesExpanded}
        />
      </MemoryRouter>
    );

    const seriesTitleLink = getByText('A Thousand Li').closest('a');
    expect(seriesTitleLink).not.toBeNull();
    expect(seriesTitleLink?.className).toContain('inline-flex');
    expect(seriesTitleLink?.className).not.toMatch(/(?:^|\s)flex(?:\s|$)/);

    // Clicking the series name navigates (stops propagation) instead of expanding the row.
    fireEvent.click(seriesTitleLink!);
    expect(onToggleSeriesExpanded).not.toHaveBeenCalled();

    // Clicking the title line wrapper beside the link expands the series row.
    const titleRowWrapper = seriesTitleLink!.parentElement;
    expect(titleRowWrapper).not.toBeNull();
    fireEvent.click(titleRowWrapper!);
    expect(onToggleSeriesExpanded).toHaveBeenCalledTimes(1);
    expect(onToggleSeriesExpanded).toHaveBeenCalledWith(group.key);
  });

  it('renders 0-book tracked series rows as unselected Tracked rows and expands missing children', () => {
    const missingChild: MissingBookEntry = {
      kind: 'missing',
      key: 's-empty:missing-asin-B1',
      seriesId: 's-empty',
      seriesName: 'Cradle',
      seriesHref: '/library/lib-1/series/s-empty',
      seriesBookCount: 0,
      seriesMissingCount: 1,
      trackedBookId: 'tb-1',
      createdAt: '2026-12-18T00:00:00.000Z',
      missing: {
        key: 'missing-asin-B1',
        sequence: '1',
        sequenceSort: 1,
        title: 'Unsouled',
        authorLabel: 'Will Wight',
        narrators: ['Travis Baldree'],
        coverUrl: 'https://example.com/unsouled.jpg',
        publishedDate: '2018-09-25',
        publishedYear: 2018,
        durationSec: 32000,
        audibleUrl: 'https://www.audible.com/pd/B1',
        audibleTld: 'com',
        customSearchLinks: [],
        source: 'audible',
        asin: 'B1',
        trackedBookId: 'tb-1',
        isUpcoming: false,
      },
    };
    const upcomingStandalone: MissingBookEntry = {
      kind: 'missing',
      key: 'tracked-book:tb-up',
      seriesId: null,
      seriesName: null,
      seriesHref: null,
      seriesBookCount: 0,
      seriesMissingCount: 1,
      trackedBookId: 'tb-up',
      createdAt: '2026-12-18T00:00:00.000Z',
      missing: {
        key: 'tracked-book-tb-up',
        sequence: null,
        sequenceSort: Number.POSITIVE_INFINITY,
        title: 'Future Novel',
        authorLabel: 'Jane Doe',
        narrators: [],
        coverUrl: null,
        publishedDate: '2027-05-01',
        publishedYear: 2027,
        durationSec: 36000,
        audibleUrl: 'https://www.audible.com/pd/B2',
        audibleTld: 'com',
        customSearchLinks: [],
        source: 'audible',
        asin: 'B2',
        trackedBookId: 'tb-up',
        isUpcoming: true,
      },
    };
    const emptySeries: CollapsedSeriesGroup = {
      kind: 'series',
      key: 'series:s-empty',
      seriesId: 's-empty',
      name: 'Cradle',
      author: 'Will Wight',
      tracked: true,
      books: [],
      coverBooks: [
        {
          id: 'missing:B1',
          title: 'Unsouled',
          coverUrl: 'https://example.com/unsouled.jpg',
          author: 'Will Wight',
          isMissing: true,
        },
      ],
      missingItems: [missingChild],
      missingCount: 1,
      upcomingCount: 0,
      completedCount: 0,
      totalDurationSec: 0,
      totalSizeBytes: 0,
      minCreatedAt: '2026-12-18T00:00:00.000Z',
      maxCreatedAt: '2026-12-18T00:00:00.000Z',
      minPublishedKey: '2018-09-25',
      maxPublishedKey: '2018-09-25',
      maxLastPlayedKey: null,
      avgRating: null,
      totalRatingCount: 0,
    };

    const rows: LibraryListRow[] = [
      { kind: 'series', key: emptySeries.key, group: emptySeries, isExpanded: true },
      {
        kind: 'missing',
        key: `${emptySeries.key}:${missingChild.key}`,
        entry: missingChild,
        indented: true,
      },
      { kind: 'missing', key: upcomingStandalone.key, entry: upcomingStandalone, indented: false },
    ];

    const onToggleSelectBooks = mock(() => {});
    const onToggleSeriesExpanded = mock(() => {});
    const { getByText, getAllByText, queryByRole } = render(
      <MemoryRouter>
        <LibraryListTable
          listContainerRef={createRef<HTMLTableSectionElement>()}
          listVirtual={{ startIndex: 0, endIndex: 2, topPadding: 0, bottomPadding: 0 }}
          listRows={rows}
          filteredBooks={[]}
          sort="title"
          sortDir="asc"
          hideAuthorFilter={false}
          onColumnSort={() => {}}
          activeBookId={null}
          isPlaying={false}
          selectedIds={new Set(['unrelated-id'])}
          selectionMode={true}
          coverVersions={{}}
          paths={libraryPaths('lib-1')}
          onToggleSelect={() => {}}
          onToggleSelectBooks={onToggleSelectBooks}
          onToggleSeriesExpanded={onToggleSeriesExpanded}
        />
      </MemoryRouter>
    );

    // 0-book tracked series must NOT show a select/deselect checkbox or 0/0 progress
    expect(queryByRole('button', { name: /Select all books in Cradle/i })).toBeNull();
    expect(queryByRole('button', { name: /Deselect all books in Cradle/i })).toBeNull();
    expect(getByText('Tracked · 0 in library · 1 missing')).toBeTruthy();
    expect(getByText('Unsouled').closest('a')?.getAttribute('href')).toBe('/tracked-books/tb-1');
    expect(getByText('Future Novel').closest('a')?.getAttribute('href')).toBe(
      '/tracked-books/tb-up'
    );
    expect(getAllByText('Upcoming').length).toBeGreaterThanOrEqual(1);
  });
});

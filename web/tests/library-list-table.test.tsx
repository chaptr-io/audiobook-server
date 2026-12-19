import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { createRef } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { LibraryListTable, type LibraryListRow } from '../src/components/library/LibraryListTable';
import type { CollapsedSeriesGroup } from '../src/lib/library-display';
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
    isSingleFile: true,
    isOrganized: true,
    fileMetadataSynced: true,
    fileMetadataDiffCount: 0,
    hasCover: false,
    coverUrl: null,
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
    key: 'series:series-1',
    seriesId: 'series-1',
    name: 'A Thousand Li',
    author: 'Tao Wong',
    books,
    totalDurationSec: books.reduce((sum, book) => sum + book.durationSec, 0),
    totalSizeBytes: books.reduce((sum, book) => sum + book.sizeBytes, 0),
    latestCreatedAt: '2026-01-01T00:00:00.000Z',
    latestPlayedAt: null,
    minPublishedKey: '2019-03-01',
    maxPublishedKey: '2025-01-01',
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
});

import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DownloadsProvider } from '../src/context/DownloadsContext';
import { PlayerProvider } from '../src/context/PlayerContext';
import { browseApi } from '../src/lib/api/browse';
import { clearUnmonitoredMissingBooksCache } from '../src/lib/useUnmonitoredMissingBooks';
import { LibraryPage } from '../src/pages/LibraryPage';
import type { BookSummary, SeriesSummary, TrackedBookSummary } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function makeBook(overrides: Partial<BookSummary> = {}): BookSummary {
  return {
    id: 'book-owned-1',
    libraryId: 'lib-1',
    title: 'Owned Book One',
    subtitle: null,
    author: 'Owned Author',
    narrator: 'Owned Narrator',
    series: 'Active Series',
    seriesIndex: '1',
    authors: [{ id: 'author-1', name: 'Owned Author' }],
    narrators: [{ id: 'narrator-1', name: 'Owned Narrator' }],
    seriesList: [{ id: 'series-active', name: 'Active Series', sequence: '1' }],
    publisher: null,
    description: null,
    publishedYear: 2024,
    publishedDate: '2024-01-01',
    genres: ['Fantasy'],
    tags: ['epic'],
    language: 'en',
    asin: 'B00OWNED01',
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

function makeSeries(overrides: Partial<SeriesSummary> = {}): SeriesSummary {
  return {
    id: 'series-active',
    name: 'Active Series',
    description: null,
    fallbackDescription: null,
    fallbackDescriptionBookTitle: null,
    audibleMissingCount: 2,
    audibleCheckedAt: '2026-12-18T00:00:00.000Z',
    audibleCheckedRegion: 'us',
    audibleMissingBooks: [
      {
        asin: 'B00MISS002',
        title: 'Missing Released Sequel',
        subtitle: null,
        authors: ['Owned Author'],
        narrators: ['Owned Narrator'],
        sequence: '2',
        coverUrl: null,
        publishedDate: '2025-05-01',
        durationSec: 36000,
        region: 'us',
        audibleUrl: 'https://www.audible.com/pd/B00MISS002',
      },
      {
        asin: 'B00UPCM003',
        title: 'Upcoming Sequel',
        subtitle: null,
        authors: ['Owned Author'],
        narrators: ['Owned Narrator'],
        sequence: '3',
        coverUrl: null,
        publishedDate: '2028-05-01',
        durationSec: 36000,
        region: 'us',
        audibleUrl: 'https://www.audible.com/pd/B00UPCM003',
      },
    ],
    ignoreMissingReleased: false,
    tracked: false,
    trackedLibraryId: null,
    trackedAuthorHint: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-12-18T00:00:00.000Z',
    bookCount: 1,
    completedCount: 0,
    totalDurationSec: 36000,
    books: [
      {
        id: 'book-owned-1',
        title: 'Owned Book One',
        coverUrl: null,
        sequence: '1',
        durationSec: 36000,
        isFinished: false,
      },
    ],
    ...overrides,
  };
}

const zeroBookTrackedWithMissing = makeSeries({
  id: 'series-tracked-empty',
  name: 'Cradle',
  tracked: true,
  trackedLibraryId: 'lib-1',
  trackedAuthorHint: 'Will Wight',
  bookCount: 0,
  totalDurationSec: 0,
  books: [],
  audibleMissingCount: 1,
  audibleMissingBooks: [
    {
      asin: 'B00CRADLE1',
      title: 'Unsouled',
      subtitle: null,
      authors: ['Will Wight'],
      narrators: ['Travis Baldree'],
      sequence: '1',
      coverUrl: null,
      publishedDate: '2018-09-25',
      durationSec: 32000,
      region: 'us',
      audibleUrl: 'https://www.audible.com/pd/B00CRADLE1',
    },
  ],
});

const zeroBookTrackedNoMissing = makeSeries({
  id: 'series-tracked-bare',
  name: 'Mystery Bare Series',
  tracked: true,
  trackedLibraryId: 'lib-1',
  trackedAuthorHint: 'Bare Author',
  bookCount: 0,
  totalDurationSec: 0,
  books: [],
  audibleMissingCount: 0,
  audibleMissingBooks: [],
});

const standaloneTracked: TrackedBookSummary = {
  id: 'tb-standalone',
  libraryId: 'lib-1',
  title: 'Tracked Standalone Book',
  subtitle: null,
  authors: ['Standalone Author'],
  narrators: ['Ray Porter'],
  seriesName: null,
  seriesSequence: null,
  existingSeriesId: null,
  description: null,
  publishedDate: '2026-06-01',
  publishedYear: 2026,
  durationSec: 30000,
  coverUrl: null,
  asin: 'B00TRACKED1',
  isbn: null,
  audibleUrl: 'https://www.audible.com/pd/B00TRACKED1',
  region: 'us',
  source: 'audible',
  externalId: 'B00TRACKED1',
  rating: 4.8,
  ratingCount: 1000,
  isUpcoming: false,
  createdAt: '2026-12-18T00:00:00.000Z',
  updatedAt: '2026-12-18T00:00:00.000Z',
};

async function renderLibrary(
  props: {
    initialUrl?: string;
    allowMissingInLibrary?: boolean;
    books?: BookSummary[];
    seriesList?: SeriesSummary[];
    trackedBooks?: TrackedBookSummary[];
  } = {}
) {
  const {
    initialUrl = '/library/lib-1/books',
    allowMissingInLibrary = true,
    books = [makeBook()],
    seriesList = [makeSeries(), zeroBookTrackedWithMissing, zeroBookTrackedNoMissing],
    trackedBooks = [standaloneTracked],
  } = props;

  const result = render(
    <MemoryRouter initialEntries={[initialUrl]}>
      <PlayerProvider>
        <DownloadsProvider>
          <LibraryPage
            books={books}
            seriesList={seriesList}
            trackedBooks={trackedBooks}
            libraryId="lib-1"
            isAdmin={true}
            coverVersions={{}}
            activeBookId={null}
            isPlaying={false}
            onQuickPlay={() => {}}
            selectedIds={new Set()}
            onToggleSelect={() => {}}
            onToggleSelectBooks={() => {}}
            onVisibleBooksChange={() => {}}
            allowMissingInLibrary={allowMissingInLibrary}
          />
        </DownloadsProvider>
      </PlayerProvider>
    </MemoryRouter>
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  return result;
}

describe('LibraryPage missing books and 0-book tracked series', () => {
  let dom: DomTestEnvironment;
  let unmonitoredSpy: ReturnType<typeof spyOn<typeof browseApi, 'getUnmonitoredMissingBooks'>>;

  beforeEach(() => {
    dom = setupDomEnvironment();
    localStorage.clear();
    clearUnmonitoredMissingBooksCache();
    unmonitoredSpy = spyOn(browseApi, 'getUnmonitoredMissingBooks').mockResolvedValue({
      items: [],
      keys: [],
    });
  });

  afterEach(async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    cleanup();
    unmonitoredSpy.mockRestore();
    clearUnmonitoredMissingBooksCache();
    dom.cleanup();
  });

  it('shows owned series, 0-book tracked series, and standalone tracked books by default in grouped view while keeping series missing books grouped', async () => {
    const { queryByRole, queryByText } = await renderLibrary();

    // Active Series stays grouped as a series card (its missing books are inside the series card collage, not inline cards)
    expect(queryByRole('heading', { name: 'Active Series' })).toBeTruthy();
    expect(queryByRole('link', { name: 'Missing Released Sequel' })).toBeNull();
    expect(queryByRole('link', { name: 'Upcoming Sequel' })).toBeNull();

    // 0-book tracked series appear in Type -> All
    expect(queryByRole('heading', { name: 'Cradle' })).toBeTruthy();
    expect(queryByRole('link', { name: 'Unsouled' })).toBeNull();
    expect(queryByRole('heading', { name: 'Mystery Bare Series' })).toBeTruthy();

    // Standalone tracked book appears alongside owned items
    expect(queryByText('Tracked Standalone Book')).toBeTruthy();
  });

  it('shows released and upcoming missing series books inline when Group Series is off, and keeps 0-book series with no missing books', async () => {
    localStorage.setItem('audiobook_library_group_series', 'false');
    const { queryByRole, queryAllByRole, queryByText } = await renderLibrary();

    expect(queryByRole('heading', { name: 'Owned Book One' })).toBeTruthy();
    expect(queryAllByRole('link', { name: 'Missing Released Sequel' }).length).toBeGreaterThan(0);
    expect(queryAllByRole('link', { name: 'Upcoming Sequel' }).length).toBeGreaterThan(0);
    expect(queryAllByRole('link', { name: 'Unsouled' }).length).toBeGreaterThan(0);
    expect(queryByText('Tracked Standalone Book')).toBeTruthy();
    expect(queryByRole('heading', { name: 'Mystery Bare Series' })).toBeTruthy();
  });

  it('toggles Show Missing from the View popover and persists to localStorage', async () => {
    const { getByRole, queryByText } = await renderLibrary();

    expect(queryByText('Cradle')).toBeTruthy();
    expect(queryByText('Tracked Standalone Book')).toBeTruthy();

    fireEvent.click(getByRole('button', { name: 'View, sort, and filter library' }));
    const toggle = getByRole('switch', { name: 'Show Missing' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(localStorage.getItem('audiobook_library_show_missing')).toBe('false');

    expect(queryByText('Cradle')).toBeNull();
    expect(queryByText('Mystery Bare Series')).toBeNull();
    expect(queryByText('Tracked Standalone Book')).toBeNull();
  });

  it('respects Type=series vs Type=standalone filters', async () => {
    const seriesView = await renderLibrary({ initialUrl: '/library/lib-1/books?type=series' });
    expect(seriesView.queryByText('Active Series')).toBeTruthy();
    expect(seriesView.queryByText('Cradle')).toBeTruthy();
    expect(seriesView.queryByText('Mystery Bare Series')).toBeTruthy();
    expect(seriesView.queryByText('Tracked Standalone Book')).toBeNull();
    seriesView.unmount();

    const standaloneView = await renderLibrary({
      initialUrl: '/library/lib-1/books?type=standalone',
    });
    expect(standaloneView.queryByText('Tracked Standalone Book')).toBeTruthy();
    expect(standaloneView.queryByText('Cradle')).toBeNull();
    expect(standaloneView.queryByText('Mystery Bare Series')).toBeNull();
    expect(standaloneView.queryByText('Active Series')).toBeNull();
  });

  it('automatically hides missing books and 0-book tracked series when owned-only filters are active', async () => {
    const finishedBook = makeBook({
      id: 'book-finished',
      title: 'Finished Book',
      series: null,
      seriesList: [],
      progress: {
        bookId: 'book-finished',
        trackId: 't1',
        positionSec: 36000,
        overallPositionSec: 36000,
        isFinished: true,
        finishedAt: '2026-10-01T00:00:00.000Z',
        clientUpdatedAt: '2026-10-01T00:00:00.000Z',
        serverUpdatedAt: '2026-10-01T00:00:00.000Z',
      },
    });
    const { queryByRole, queryByText } = await renderLibrary({
      initialUrl: '/library/lib-1/books?filter=finished',
      books: [makeBook(), finishedBook],
    });

    expect(queryByRole('heading', { name: 'Finished Book' })).toBeTruthy();
    expect(queryByRole('heading', { name: 'Cradle' })).toBeNull();
    expect(queryByRole('heading', { name: 'Mystery Bare Series' })).toBeNull();
    expect(queryByText('Tracked Standalone Book')).toBeNull();
  });

  it('does not leak library-wide tracked series or tracked books when allowMissingInLibrary is false', async () => {
    const { queryByText } = await renderLibrary({ allowMissingInLibrary: false });

    expect(queryByText('Cradle')).toBeNull();
    expect(queryByText('Mystery Bare Series')).toBeNull();
    expect(queryByText('Tracked Standalone Book')).toBeNull();
  });

  it('groups missing books from an unrepresented secondary series into a series card instead of individual missing cards', async () => {
    const ccBook1 = makeBook({
      id: 'cc-1',
      title: 'House of Earth and Blood',
      author: 'Sarah J. Maas',
      authors: [{ id: 'author-sjm', name: 'Sarah J. Maas' }],
      series: 'Crescent City',
      seriesIndex: '1',
      seriesList: [
        { id: 'series-cc', name: 'Crescent City', sequence: '1' },
        { id: 'series-maas', name: 'Maasverse', sequence: null },
      ],
    });
    const ccBook2 = makeBook({
      id: 'cc-2',
      title: 'House of Sky and Breath',
      author: 'Sarah J. Maas',
      authors: [{ id: 'author-sjm', name: 'Sarah J. Maas' }],
      series: 'Crescent City',
      seriesIndex: '2',
      seriesList: [
        { id: 'series-cc', name: 'Crescent City', sequence: '2' },
        { id: 'series-maas', name: 'Maasverse', sequence: null },
      ],
    });

    const { queryByRole, queryAllByText } = await renderLibrary({
      books: [ccBook1, ccBook2],
      trackedBooks: [],
      seriesList: [
        makeSeries({
          id: 'series-cc',
          name: 'Crescent City',
          bookCount: 2,
          audibleMissingCount: 0,
          audibleMissingBooks: [],
          books: [
            {
              id: 'cc-1',
              title: 'House of Earth and Blood',
              sequence: '1',
              coverUrl: '/api/books/cc-1/cover',
              durationSec: 36000,
              isFinished: false,
            },
            {
              id: 'cc-2',
              title: 'House of Sky and Breath',
              sequence: '2',
              coverUrl: '/api/books/cc-2/cover',
              durationSec: 36000,
              isFinished: false,
            },
          ],
          createdAt: '2026-01-01T00:00:00.000Z',
        }),
        makeSeries({
          id: 'series-maas',
          name: 'Maasverse',
          bookCount: 2,
          audibleMissingCount: 2,
          books: [
            {
              id: 'cc-1',
              title: 'House of Earth and Blood',
              sequence: null,
              coverUrl: '/api/books/cc-1/cover',
              durationSec: 36000,
              isFinished: false,
            },
            {
              id: 'cc-2',
              title: 'House of Sky and Breath',
              sequence: null,
              coverUrl: '/api/books/cc-2/cover',
              durationSec: 36000,
              isFinished: false,
            },
          ],
          audibleMissingBooks: [
            {
              asin: 'B01MAAS001',
              title: 'A Court of Mist and Fury',
              subtitle: null,
              sequence: null,
              authors: ['Sarah J. Maas'],
              narrators: ['Jennifer Ikeda'],
              publishedDate: '2016-05-03',
              durationSec: 36000,
              rating: 4.8,
              ratingCount: 61400,
              coverUrl: null,
              region: 'us',
              audibleUrl: 'https://www.audible.com/pd/B01MAAS001',
            },
            {
              asin: 'B01MAAS002',
              title: 'A Court of Thorns and Roses',
              subtitle: null,
              sequence: null,
              authors: ['Sarah J. Maas'],
              narrators: ['Jennifer Ikeda'],
              publishedDate: '2015-05-05',
              durationSec: 36000,
              rating: 4.6,
              ratingCount: 80100,
              coverUrl: null,
              region: 'us',
              audibleUrl: 'https://www.audible.com/pd/B01MAAS002',
            },
          ],
          createdAt: '2026-01-01T00:00:00.000Z',
        }),
      ],
    });

    expect(queryByRole('heading', { name: 'Crescent City' })).toBeTruthy();
    expect(queryByRole('heading', { name: 'Maasverse' })).toBeTruthy();
    expect(queryByRole('heading', { name: 'A Court of Mist and Fury' })).toBeNull();
    expect(queryByRole('heading', { name: 'A Court of Thorns and Roses' })).toBeNull();
    // Both Crescent City and Maasverse cards reflect the 2 owned books in their series
    expect(queryAllByText('Sarah J. Maas · 2 books')).toHaveLength(2);
  });
});

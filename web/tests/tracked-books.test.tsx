import { describe, expect, it, mock, spyOn } from 'bun:test';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { TrackedBookDetailView } from '../src/components/book-detail/TrackedBookDetailView';
import { MissingSeriesBookCard } from '../src/components/library/MissingSeriesBookCard';
import { DownloadsProvider } from '../src/context/DownloadsContext';
import { PlayerProvider } from '../src/context/PlayerContext';
import { api } from '../src/lib/api';
import { browseApi } from '../src/lib/api/browse';
import { searchLibraryEntities } from '../src/lib/global-search';
import { buildReleaseWindowEntries } from '../src/lib/release-window';
import { buildTrackedBookMissingItem } from '../src/lib/series-missing';
import { clearUnmonitoredMissingBooksCache } from '../src/lib/useUnmonitoredMissingBooks';
import { SearchResultsPage } from '../src/pages/SearchResultsPage';
import type { LibrarySummary, SeriesSummary, TrackedBookSummary } from '../src/types/api';
import { setupDomEnvironment } from './helpers/dom-setup';

function makeTrackedBook(overrides: Partial<TrackedBookSummary> = {}): TrackedBookSummary {
  return {
    id: 'tb-1',
    libraryId: 'lib-1',
    title: 'Project Hail Mary',
    subtitle: 'A Novel',
    authors: ['Andy Weir'],
    narrators: ['Ray Porter'],
    seriesName: null,
    seriesSequence: null,
    existingSeriesId: null,
    description: null,
    publishedDate: '2026-12-10',
    publishedYear: 2026,
    durationSec: 58200,
    coverUrl: 'https://m.media-amazon.com/images/phm.jpg',
    asin: 'B08G9PRS1K',
    isbn: null,
    audibleUrl: 'https://www.audible.com/pd/B08G9PRS1K',
    region: 'us',
    source: 'audible',
    externalId: 'B08G9PRS1K',
    rating: 4.9,
    ratingCount: 120000,
    isUpcoming: false,
    createdAt: '2026-12-18T00:00:00.000Z',
    updatedAt: '2026-12-18T00:00:00.000Z',
    ...overrides,
  };
}

describe('Tracked Standalone & Single Series Books Web UI', () => {
  it('includes tracked standalone and single series books in release window and deduplicates by ASIN', () => {
    const recentStandalone = makeTrackedBook({
      id: 'tb-recent',
      title: 'Project Hail Mary',
      publishedDate: '2026-12-10',
      asin: 'B08G9PRS1K',
    });
    const upcomingSeriesSingle = makeTrackedBook({
      id: 'tb-upcoming',
      title: 'Book 3 Standalone Track',
      seriesName: 'Storm Saga',
      seriesSequence: '3',
      publishedDate: '2027-01-10',
      asin: 'B09UP00003',
      isUpcoming: true,
    });

    const result = buildReleaseWindowEntries({
      books: [],
      seriesMissing: [],
      trackedBooks: [recentStandalone, upcomingSeriesSingle],
      pastDays: 30,
      futureDays: 90,
      todayIso: '2026-12-18',
    });

    expect(result.recent).toHaveLength(1);
    expect(result.recent[0]?.kind === 'missing' && result.recent[0].trackedBookId).toBe(
      'tb-recent'
    );
    expect(result.upcoming).toHaveLength(1);
    expect(result.upcoming[0]?.kind === 'missing' && result.upcoming[0].seriesName).toBe(
      'Storm Saga'
    );
    expect(result.upcoming[0]?.kind === 'missing' && result.upcoming[0].trackedBookId).toBe(
      'tb-upcoming'
    );
  });

  it('surfaces tracked books in local Global Search under Missing and Upcoming', () => {
    const released = makeTrackedBook({
      id: 'tb-1',
      title: 'Piranesi',
      authors: ['Susanna Clarke'],
      publishedDate: '2020-09-15',
      asin: 'B085735R38',
    });
    const upcoming = makeTrackedBook({
      id: 'tb-2',
      title: 'Piranesi Sequel',
      authors: ['Susanna Clarke'],
      publishedDate: '2027-09-15',
      asin: 'B09FUTURE1',
      isUpcoming: true,
    });

    const results = searchLibraryEntities(
      {
        books: [],
        seriesList: [],
        authorsList: [],
        narratorsList: [],
        trackedBooks: [released, upcoming],
      },
      'Piranesi',
      { todayIso: '2026-12-18' }
    );

    expect(results.totalMissingBooks).toBe(1);
    expect(results.missingBooks[0]?.trackedBookId).toBe('tb-1');
    expect(results.totalUpcomingBooks).toBe(1);
    expect(results.upcomingBooks[0]?.trackedBookId).toBe('tb-2');
  });

  it('renders Tracked badge, bookHref detail link, and seriesHref link without an inline delete button on MissingSeriesBookCard', () => {
    const tracked = makeTrackedBook({
      seriesName: 'Storm Saga',
      seriesSequence: '3',
    });
    const item = buildTrackedBookMissingItem(tracked, [], '2026-12-18');
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <MissingSeriesBookCard
          item={item}
          bookHref={`/tracked-books/${tracked.id}`}
          seriesName="Storm Saga"
          seriesHref="/library/lib-1/series/series-1"
          trackedBookId={tracked.id}
        />
      </MemoryRouter>
    );

    expect(html).toContain('Tracked');
    expect(html).toContain(`href="/tracked-books/${tracked.id}"`);
    expect(html).toContain('href="/library/lib-1/series/series-1"');
    expect(html).not.toContain('Remove tracked book');
  });

  it('links tracked books and tracked series to their detail pages on SearchResultsPage', () => {
    const trackedBook = makeTrackedBook({
      id: 'tb-detail-1',
      title: 'Piranesi',
      authors: ['Susanna Clarke'],
      publishedDate: '2020-09-15',
    });
    const trackedSeries: SeriesSummary = {
      id: 'series-detail-1',
      name: 'Piranesi Chronicles',
      description: null,
      fallbackDescription: null,
      fallbackDescriptionBookTitle: null,
      audibleMissingCount: 2,
      audibleCheckedAt: '2026-12-18T00:00:00.000Z',
      audibleCheckedRegion: 'us',
      audibleMissingBooks: [],
      ignoreMissingReleased: false,
      tracked: true,
      trackedLibraryId: 'lib-1',
      trackedAuthorHint: 'Susanna Clarke',
      createdAt: '2026-12-18T00:00:00.000Z',
      updatedAt: '2026-12-18T00:00:00.000Z',
      bookCount: 0,
      completedCount: 0,
      totalDurationSec: 0,
      books: [],
    };

    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/library/lib-1/search?q=Piranesi']}>
        <SearchResultsPage
          libraryId="lib-1"
          isAdmin={true}
          books={[]}
          seriesList={[trackedSeries]}
          authorsList={[]}
          narratorsList={[]}
          trackedBooks={[trackedBook]}
          coverVersions={{}}
        />
      </MemoryRouter>
    );

    expect(html).toContain('href="/tracked-books/tb-detail-1"');
    expect(html).toContain('href="/library/lib-1/series/series-detail-1"');
  });

  it('omits All Libraries (Unscoped) from TrackedBookDetailView editor and defaults null libraryId to active library', async () => {
    const dom = setupDomEnvironment();
    const defaultOrg = {
      seriesFolderTemplate: '',
      standaloneFolderTemplate: '',
      renameAudioFiles: false,
      singleFileTemplate: '',
      multiFileTemplate: '',
      bookNumberPadding: 'auto' as const,
      groupMultiAuthorSeries: false,
      cleanEmptyFolders: false,
    };
    const libraries: LibrarySummary[] = [
      {
        id: 'lib-1',
        name: 'litrpg',
        icon: 'sword',
        usePathFallback: true,
        organization: defaultOrg,
        displayOrder: 0,
        bookCount: 10,
        isScanning: false,
        folders: [],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'lib-2',
        name: 'scifi',
        icon: 'rocket',
        usePathFallback: true,
        organization: defaultOrg,
        displayOrder: 1,
        bookCount: 5,
        isScanning: false,
        folders: [],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    const book = makeTrackedBook({ id: 'tb-unscoped', libraryId: null });
    const updateSpy = spyOn(api, 'updateTrackedBook').mockResolvedValue({
      ...book,
      libraryId: 'lib-2',
    });
    const unmonitoredSpy = spyOn(browseApi, 'getUnmonitoredMissingBooks').mockResolvedValue({
      items: [],
      keys: [],
    });
    const onUpdated = mock(() => {});

    try {
      const { getByRole, queryByRole, findByRole, container } = render(
        <PlayerProvider>
          <DownloadsProvider>
            <MemoryRouter initialEntries={['/tracked-books/tb-unscoped']}>
              <TrackedBookDetailView
                book={book}
                activeLibraryId="lib-1"
                libraries={libraries}
                isAdmin={true}
                onUpdated={onUpdated}
                onDeleted={() => {}}
              />
            </MemoryRouter>
          </DownloadsProvider>
        </PlayerProvider>
      );

      fireEvent.click(getByRole('button', { name: /Manage tracked book/i }));
      fireEvent.click(await findByRole('menuitem', { name: /Edit Metadata/i }));

      const libTrigger = container.querySelector('#tracked-book-edit-library');
      expect(libTrigger).not.toBeNull();
      expect(libTrigger?.textContent).toContain('litrpg');

      fireEvent.click(libTrigger!);

      const scifiOption = await findByRole('option', { name: 'scifi' });
      expect(queryByRole('option', { name: 'litrpg' })).not.toBeNull();
      expect(queryByRole('option', { name: /All Libraries/i })).toBeNull();
      fireEvent.click(scifiOption);

      fireEvent.click(getByRole('button', { name: /Save Changes/i }));

      await waitFor(() => {
        expect(onUpdated).toHaveBeenCalledTimes(1);
        expect(container.querySelector('#tracked-book-edit-library')).toBeNull();
      });
      expect(updateSpy).toHaveBeenCalledTimes(1);
      expect(updateSpy.mock.calls[0]?.[0]).toBe('tb-unscoped');
      expect(updateSpy.mock.calls[0]?.[1]?.libraryId).toBe('lib-2');
    } finally {
      await act(async () => {
        cleanup();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      updateSpy.mockRestore();
      unmonitoredSpy.mockRestore();
      clearUnmonitoredMissingBooksCache();
      dom.cleanup();
    }
  });
});

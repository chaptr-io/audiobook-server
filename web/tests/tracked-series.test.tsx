import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { SeriesCard } from '../src/components/library/SeriesCard';
import { SeriesMetadataHeader } from '../src/components/library/SeriesMetadataHeader';
import { SeriesDetailView } from '../src/components/library/SeriesViews';
import { AuthProvider } from '../src/context/AuthContext';
import { DownloadsProvider } from '../src/context/DownloadsContext';
import { PlayerProvider } from '../src/context/PlayerContext';
import { api } from '../src/lib/api';
import { authApi } from '../src/lib/api/auth';
import { browseApi } from '../src/lib/api/browse';
import { searchApi } from '../src/lib/api/search';
import { appQueryClient, clearAppQueryCache } from '../src/lib/query-client';
import { queryKeys } from '../src/lib/query-keys';
import { clearUnmonitoredMissingBooksCache } from '../src/lib/useUnmonitoredMissingBooks';
import { groupAndSortMissingBooksBySeries } from '../src/lib/library-display';
import { libraryPaths } from '../src/lib/library-routes';
import { summarizeSeriesBookStatus } from '../src/lib/series-metadata';
import { SearchResultsPage } from '../src/pages/SearchResultsPage';
import type { BatchJob, LibrarySummary, SeriesDetail, SeriesSummary } from '../src/types/api';
import { setupDomEnvironment } from './helpers/dom-setup';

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

const litrpgLibrary: LibrarySummary = {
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
};

const scifiLibrary: LibrarySummary = {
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
};

function makeSeriesDetail(overrides: Partial<SeriesDetail> = {}): SeriesDetail {
  return {
    id: 'series-ldr',
    name: 'Love, Death + Robots',
    description: null,
    fallbackDescription: null,
    fallbackDescriptionBookTitle: null,
    audibleMissingCount: 3,
    audibleCheckedAt: '2026-12-18T00:00:00.000Z',
    audibleCheckedRegion: 'us',
    audibleMissingBooks: [],
    ignoreMissingReleased: false,
    tracked: true,
    trackedLibraryId: 'lib-1',
    trackedAuthorHint: 'John Scalzi',
    bookCount: 0,
    completedCount: 0,
    totalDurationSec: 0,
    commonFolder: null,
    distinctFolders: [],
    books: [],
    ...overrides,
  };
}

function renderHeader(detail: SeriesDetail, libraryId = 'lib-1'): string {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[`/library/${libraryId}/series/${detail.id}`]}>
      <SeriesMetadataHeader
        detail={detail}
        libraryId={libraryId}
        libraries={[litrpgLibrary, scifiLibrary]}
        isAdmin={true}
        canDownload={true}
        isOnline={true}
        seriesAuthors={[]}
        seriesBookStatus={summarizeSeriesBookStatus(detail.books)}
        downloadSummary={null}
        missingSequences={[]}
        missingBooks={[]}
        missingCount={0}
        upcomingCount={0}
        unmonitoredCount={0}
        showUnmonitored={false}
        onToggleShowUnmonitored={() => {}}
        activeFilter="all"
        onFilterChange={() => {}}
        filterCounts={{ all: 0, missing: 0, upcoming: 0 }}
        audibleRegion="us"
        onAudibleRegionChange={() => {}}
        customSearchLinks={[]}
        onCustomSearchLinksChange={() => {}}
        audibleChecked={true}
        checkingAudible={false}
        audibleCheckError={null}
        onDismissAudibleCheckError={() => {}}
        onCheckAudible={() => {}}
        togglingIgnoreMissing={false}
        onToggleIgnoreMissing={() => {}}
        isQuickMatching={false}
        isCancellingQuickMatch={false}
        onOpenDownloadModal={() => {}}
        onCancelDownloads={() => {}}
        onRequestDelete={() => {}}
        editing={false}
        onToggleEdit={() => {}}
        name={detail.name}
        onNameChange={() => {}}
        trackedAuthorHint={detail.trackedAuthorHint ?? ''}
        onTrackedAuthorHintChange={() => {}}
        trackedLibraryId={detail.trackedLibraryId ?? ''}
        onTrackedLibraryIdChange={() => {}}
        saving={false}
        error={null}
        onSave={(e) => e.preventDefault()}
        viewMode="grid"
        onViewModeChange={() => {}}
        cardSizePx={180}
        canShrinkCardSize={true}
        canGrowCardSize={true}
        onShrinkCardSize={() => {}}
        onGrowCardSize={() => {}}
      />
    </MemoryRouter>
  );
}

function LocationProbe() {
  const location = useLocation();
  return <span data-testid="current-path">{`${location.pathname}${location.search}`}</span>;
}

function SeriesDetailRouteWrapper({ onEntityUpdated }: { onEntityUpdated: () => void }) {
  const { libraryId } = useParams<{ libraryId: string }>();
  return (
    <SeriesDetailView
      libraryId={libraryId}
      libraries={[litrpgLibrary, scifiLibrary]}
      coverVersions={{}}
      refreshKey={0}
      onEntityUpdated={onEntityUpdated}
    />
  );
}

describe('Tracked Series Web UI', () => {
  afterEach(() => {
    cleanup();
    clearAppQueryCache();
    clearUnmonitoredMissingBooksCache();
  });

  it('builds addBook and addSeries paths with and without a libraryId', () => {
    expect(libraryPaths('lib-1').addBook).toBe('/library/lib-1/add?tab=books');
    expect(libraryPaths('lib-1').addSeries).toBe('/library/lib-1/add?tab=series');
    expect(libraryPaths(null).addBook).toBe('/add?tab=books');
    expect(libraryPaths(null).addSeries).toBe('/add?tab=series');
  });

  it('shows a single Add new link on SearchResultsPage only for admins', () => {
    const adminHtml = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/library/lib-1/search?q=Stormlight']}>
        <SearchResultsPage
          libraryId="lib-1"
          isAdmin={true}
          books={[]}
          seriesList={[]}
          authorsList={[]}
          narratorsList={[]}
          coverVersions={{}}
        />
      </MemoryRouter>
    );
    expect(adminHtml).toContain('/library/lib-1/add?q=Stormlight');
    expect(adminHtml).toContain('Add new “Stormlight”');
    expect(adminHtml).not.toContain('Add new book');
    expect(adminHtml).not.toContain('Add new series');

    const userHtml = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/library/lib-1/search?q=Stormlight']}>
        <SearchResultsPage
          libraryId="lib-1"
          isAdmin={false}
          books={[]}
          seriesList={[]}
          authorsList={[]}
          narratorsList={[]}
          coverVersions={{}}
        />
      </MemoryRouter>
    );
    expect(userHtml).not.toContain('/add?q=');
    expect(userHtml).not.toContain('Add new');

    const matchingSeries: SeriesSummary = {
      id: 'series-stormlight-1',
      name: 'The Stormlight Archive',
      description: null,
      fallbackDescription: null,
      fallbackDescriptionBookTitle: null,
      audibleMissingCount: 0,
      audibleCheckedAt: null,
      audibleCheckedRegion: null,
      audibleMissingBooks: null,
      ignoreMissingReleased: false,
      tracked: true,
      trackedLibraryId: 'lib-1',
      trackedAuthorHint: 'Brandon Sanderson',
      createdAt: '2026-12-18T00:00:00.000Z',
      updatedAt: '2026-12-18T00:00:00.000Z',
      bookCount: 0,
      completedCount: 0,
      totalDurationSec: 0,
      books: [],
    };

    const dom = setupDomEnvironment();
    const unmonitoredSpy = spyOn(browseApi, 'getUnmonitoredMissingBooks').mockResolvedValue({
      items: [],
      keys: [],
    });
    const searchSpy = spyOn(searchApi, 'search').mockResolvedValue({
      query: 'Stormlight',
      books: [],
      totalBooks: 0,
      upcomingBooks: [],
      totalUpcomingBooks: 0,
      missingBooks: [],
      totalMissingBooks: 0,
      series: [],
      totalSeries: 0,
      authors: [],
      totalAuthors: 0,
      narrators: [],
      totalNarrators: 0,
      totalCount: 0,
    });
    try {
      const adminEmpty = render(
        <MemoryRouter initialEntries={['/library/lib-1/search?q=Stormlight']}>
          <SearchResultsPage
            libraryId="lib-1"
            libraries={[litrpgLibrary, scifiLibrary]}
            onToggleSearchAllLibraries={() => {}}
            isAdmin={true}
            books={[]}
            seriesList={[]}
            authorsList={[]}
            narratorsList={[]}
            coverVersions={{}}
          />
        </MemoryRouter>
      );
      const emptyHeaderControls = adminEmpty.container.querySelector(
        '[data-sticky-header-controls="true"]'
      );
      expect(emptyHeaderControls).not.toBeNull();
      expect(emptyHeaderControls?.textContent).not.toContain('Add new');
      cleanup();

      const adminWithResults = render(
        <MemoryRouter initialEntries={['/library/lib-1/search?q=Stormlight']}>
          <SearchResultsPage
            libraryId="lib-1"
            libraries={[litrpgLibrary, scifiLibrary]}
            onToggleSearchAllLibraries={() => {}}
            isAdmin={true}
            books={[]}
            seriesList={[matchingSeries]}
            authorsList={[]}
            narratorsList={[]}
            coverVersions={{}}
          />
        </MemoryRouter>
      );
      const headerControls = adminWithResults.container.querySelector(
        '[data-sticky-header-controls="true"]'
      );
      expect(headerControls).not.toBeNull();
      expect(headerControls?.textContent).toContain('Add new');
      expect(headerControls?.textContent).toContain('All libraries');
      expect(headerControls?.textContent).not.toContain('Add new book');
      expect(headerControls?.textContent).not.toContain('Add new series');
      const addLinks = headerControls?.querySelectorAll(
        'a[href="/library/lib-1/add?q=Stormlight"]'
      );
      expect(addLinks?.length).toBe(1);
      expect(adminWithResults.container.textContent).not.toContain('Add new book');
      expect(adminWithResults.container.textContent).not.toContain('Add new series');
      cleanup();

      const userWithResults = render(
        <MemoryRouter initialEntries={['/library/lib-1/search?q=Stormlight']}>
          <SearchResultsPage
            libraryId="lib-1"
            libraries={[litrpgLibrary, scifiLibrary]}
            onToggleSearchAllLibraries={() => {}}
            isAdmin={false}
            books={[]}
            seriesList={[matchingSeries]}
            authorsList={[]}
            narratorsList={[]}
            coverVersions={{}}
          />
        </MemoryRouter>
      );
      expect(userWithResults.container.textContent).not.toContain('Add new');
    } finally {
      cleanup();
      unmonitoredSpy.mockRestore();
      searchSpy.mockRestore();
      clearUnmonitoredMissingBooksCache();
      dom.cleanup();
    }
  });

  it('renders Tracked badge and subtitle on SeriesCard for 0-book tracked series', () => {
    const trackedSeries: SeriesSummary = {
      id: 'series-tracked-1',
      name: 'Cradle',
      description: null,
      fallbackDescription: null,
      fallbackDescriptionBookTitle: null,
      audibleMissingCount: 12,
      audibleCheckedAt: '2026-12-18T00:00:00.000Z',
      audibleCheckedRegion: 'us',
      audibleMissingBooks: [
        {
          asin: 'B01N5AX61W',
          title: 'Unsouled',
          subtitle: null,
          authors: ['Will Wight'],
          narrators: ['Travis Baldree'],
          sequence: '1',
          coverUrl: 'https://m.media-amazon.com/images/unsouled.jpg',
          publishedDate: '2018-09-25',
          durationSec: 32000,
          region: 'us',
          audibleUrl: 'https://www.audible.com/pd/B01N5AX61W',
        },
      ],
      ignoreMissingReleased: false,
      tracked: true,
      trackedLibraryId: 'lib-1',
      trackedAuthorHint: 'Will Wight',
      createdAt: '2026-12-18T00:00:00.000Z',
      updatedAt: '2026-12-18T00:00:00.000Z',
      bookCount: 0,
      completedCount: 0,
      totalDurationSec: 0,
      books: [],
    };

    const html = renderToStaticMarkup(
      <MemoryRouter>
        <SeriesCard series={trackedSeries} libraryId="lib-1" coverVersions={{}} />
      </MemoryRouter>
    );
    expect(html).toContain('Tracked');
    expect(html).toContain('Tracked · 0 in library');
    expect(html).toContain('Will Wight');
  });

  it('marks 0-book missing series groups as tracked and populates missing coverBooks', () => {
    const groups = groupAndSortMissingBooksBySeries(
      [
        {
          key: 'missing:1',
          seriesId: 'series-1',
          seriesName: 'Cradle',
          seriesHref: '/library/lib-1/series/series-1',
          missing: {
            asin: 'B01N5AX61W',
            title: 'Unsouled',
            coverUrl: 'https://m.media-amazon.com/images/unsouled.jpg',
            authorLabel: 'Will Wight',
            publishedDate: '2018-09-25',
            publishedYear: 2018,
            durationSec: 32000,
          },
        },
      ],
      [],
      'title',
      'asc'
    );

    expect(groups).toHaveLength(1);
    expect(groups[0]!.seriesGroup.tracked).toBe(true);
    expect(groups[0]!.seriesGroup.coverBooks).toHaveLength(1);
    expect(groups[0]!.seriesGroup.coverBooks?.[0]?.isMissing).toBe(true);
  });

  it('displays trackedLibraryId instead of route libraryId for 0-book tracked series', () => {
    const html = renderHeader(makeSeriesDetail({ trackedLibraryId: 'lib-2' }), 'lib-1');
    expect(html).toContain('href="/library/lib-2/books"');
    expect(html).toContain('scifi');
    expect(html).not.toContain('href="/library/lib-1/books"');
    expect(html).not.toContain('>litrpg<');
  });

  it('displays Unassigned for 0-book tracked series with null trackedLibraryId', () => {
    const html = renderHeader(makeSeriesDetail({ trackedLibraryId: null }), 'lib-1');
    expect(html).toContain('Unassigned');
    expect(html).not.toContain('All libraries');
    expect(html).not.toContain('href="/library/lib-1/books"');
    expect(html).not.toContain('>litrpg<');
  });

  it('displays both Library and Tracked Library when owned books live in a different library', () => {
    const ownedDetail = makeSeriesDetail({
      bookCount: 1,
      tracked: true,
      trackedLibraryId: 'lib-2',
      books: [
        {
          id: 'book-1',
          libraryId: 'lib-1',
          title: 'Book One',
          subtitle: null,
          author: 'John Scalzi',
          narrator: null,
          series: 'Love, Death + Robots',
          seriesIndex: '1',
          sequence: '1',
          authors: [],
          narrators: [],
          seriesList: [],
          publisher: null,
          description: null,
          publishedYear: 2024,
          publishedDate: '2024-01-01',
          genres: [],
          tags: [],
          language: 'en',
          asin: null,
          isbn: null,
          explicit: false,
          abridged: false,
          durationSec: 3600,
          sizeBytes: 1000,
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
        },
      ],
    });
    const html = renderHeader(ownedDetail, 'lib-1');
    expect(html).toContain('>Library<');
    expect(html).toContain('href="/library/lib-1/books"');
    expect(html).toContain('>litrpg<');
    expect(html).toContain('>Tracked Library<');
    expect(html).toContain('href="/library/lib-2/books"');
    expect(html).toContain('>scifi<');
  });

  it('navigates to the new library, clears caches, and updates displayed library on Save Series', async () => {
    const dom = setupDomEnvironment();
    const adminUser = {
      id: 'user-admin',
      username: 'admin',
      role: 'admin' as const,
      isActive: true,
      permissions: {
        canAccessAllLibraries: true,
        allowedLibraryIds: [],
        canDownload: true,
        canAccessExplicit: true,
      },
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    window.localStorage.setItem(
      'audiobook_cached_auth_v1',
      JSON.stringify({ user: adminUser, sessionId: 'sess-1', nativeServerId: null })
    );

    const initialDetail = makeSeriesDetail({ trackedLibraryId: 'lib-1' });
    const updatedDetail = makeSeriesDetail({ trackedLibraryId: 'lib-2' });

    const meSpy = spyOn(authApi, 'me').mockResolvedValue({ user: adminUser, sessionId: 'sess-1' });
    const unmonitoredSpy = spyOn(browseApi, 'getUnmonitoredMissingBooks').mockResolvedValue({
      items: [],
      keys: [],
    });
    const getSeriesSpy = spyOn(api, 'getSeries').mockImplementation(async (_id, libId) =>
      libId === 'lib-2' ? updatedDetail : initialDetail
    );
    const updateSeriesSpy = spyOn(api, 'updateSeries').mockResolvedValue({
      id: initialDetail.id,
      name: initialDetail.name,
      description: null,
      ignoreMissingReleased: false,
      tracked: true,
      trackedLibraryId: 'lib-2',
      trackedAuthorHint: 'John Scalzi',
    });
    const onEntityUpdated = mock(() => {});

    try {
      appQueryClient.setQueryData(
        queryKeys.series.detail(initialDetail.id, 'lib-1'),
        initialDetail
      );

      const { getByLabelText, getByRole, queryByRole, getByTestId, findByRole, container } = render(
        <AuthProvider>
          <PlayerProvider>
            <DownloadsProvider>
              <MemoryRouter initialEntries={[`/library/lib-1/series/${initialDetail.id}`]}>
                <LocationProbe />
                <Routes>
                  <Route
                    path="/library/:libraryId/series/:id"
                    element={<SeriesDetailRouteWrapper onEntityUpdated={onEntityUpdated} />}
                  />
                </Routes>
              </MemoryRouter>
            </DownloadsProvider>
          </PlayerProvider>
        </AuthProvider>
      );

      await waitFor(() => {
        expect(container.querySelector('a[href="/library/lib-1/books"]')).not.toBeNull();
      });

      fireEvent.click(getByLabelText('Manage series'));
      fireEvent.click(await findByRole('menuitem', { name: /Edit Series/i }));

      const libTrigger = container.querySelector('#series-edit-tracked-library');
      expect(libTrigger).not.toBeNull();
      fireEvent.click(libTrigger!);

      const scifiOption = await findByRole('option', { name: 'scifi' });
      expect(queryByRole('option', { name: 'litrpg' })).not.toBeNull();
      expect(queryByRole('option', { name: /All libraries/i })).toBeNull();
      fireEvent.click(scifiOption);

      fireEvent.click(getByRole('button', { name: /Save Series/i }));

      await waitFor(() => {
        expect(updateSeriesSpy).toHaveBeenCalledWith(initialDetail.id, {
          name: initialDetail.name,
          trackedAuthorHint: 'John Scalzi',
          trackedLibraryId: 'lib-2',
        });
      });

      await waitFor(() => {
        expect(getByTestId('current-path').textContent).toBe(
          `/library/lib-2/series/${initialDetail.id}`
        );
      });

      expect(
        appQueryClient.getQueryData(queryKeys.series.detail(initialDetail.id, 'lib-1'))
      ).toBeUndefined();
      await waitFor(() => {
        expect(container.querySelector('a[href="/library/lib-2/books"]')).not.toBeNull();
      });
    } finally {
      await act(async () => {
        cleanup();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      meSpy.mockRestore();
      unmonitoredSpy.mockRestore();
      getSeriesSpy.mockRestore();
      updateSeriesSpy.mockRestore();
      clearAppQueryCache();
      clearUnmonitoredMissingBooksCache();
      dom.cleanup();
    }
  });

  it('returns to the previous page after deleting an empty/tracked series via Manage menu', async () => {
    const dom = setupDomEnvironment();
    const adminUser = {
      id: 'admin-1',
      username: 'admin',
      role: 'admin' as const,
      isActive: true,
      permissions: {
        canAccessAllLibraries: true,
        allowedLibraryIds: [],
        canDownload: true,
        canAccessExplicit: true,
      },
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    window.localStorage.setItem(
      'audiobook_cached_auth_v1',
      JSON.stringify({ user: adminUser, sessionId: 'sess-1', nativeServerId: null })
    );
    window.history.replaceState({ idx: 1 }, '');

    const detail = makeSeriesDetail({ trackedLibraryId: 'lib-1' });
    const meSpy = spyOn(authApi, 'me').mockResolvedValue({ user: adminUser, sessionId: 'sess-1' });
    const unmonitoredSpy = spyOn(browseApi, 'getUnmonitoredMissingBooks').mockResolvedValue({
      items: [],
      keys: [],
    });
    const getSeriesSpy = spyOn(api, 'getSeries').mockResolvedValue(detail);
    const deleteSeriesSpy = spyOn(api, 'deleteSeries').mockResolvedValue({
      deleted: true,
      id: detail.id,
      affectedBookCount: 0,
    });
    const onEntityUpdated = mock(() => {});

    try {
      appQueryClient.setQueryData(queryKeys.series.detail(detail.id, 'lib-1'), detail);

      const { getByLabelText, getByRole, getByTestId, findByRole } = render(
        <AuthProvider>
          <PlayerProvider>
            <DownloadsProvider>
              <MemoryRouter
                initialEntries={['/missing', `/library/lib-1/series/${detail.id}`]}
                initialIndex={1}
              >
                <LocationProbe />
                <Routes>
                  <Route path="/missing" element={<div>Missing Page</div>} />
                  <Route path="/library/:libraryId/series" element={<div>Series List</div>} />
                  <Route
                    path="/library/:libraryId/series/:id"
                    element={<SeriesDetailRouteWrapper onEntityUpdated={onEntityUpdated} />}
                  />
                </Routes>
              </MemoryRouter>
            </DownloadsProvider>
          </PlayerProvider>
        </AuthProvider>
      );

      fireEvent.click(getByLabelText('Manage series'));
      fireEvent.click(await findByRole('menuitem', { name: /Delete Series/i }));
      fireEvent.click(getByRole('button', { name: /Remove Tracked Series/i }));

      await waitFor(() => {
        expect(deleteSeriesSpy).toHaveBeenCalledWith(detail.id);
      });

      await waitFor(() => {
        expect(getByTestId('current-path').textContent).toBe('/missing');
      });
    } finally {
      await act(async () => {
        cleanup();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      meSpy.mockRestore();
      unmonitoredSpy.mockRestore();
      getSeriesSpy.mockRestore();
      deleteSeriesSpy.mockRestore();
      clearAppQueryCache();
      clearUnmonitoredMissingBooksCache();
      dom.cleanup();
    }
  });

  it('returns to the previous page after deleting a series with books via Manage menu', async () => {
    const dom = setupDomEnvironment();
    const adminUser = {
      id: 'admin-1',
      username: 'admin',
      role: 'admin' as const,
      isActive: true,
      permissions: {
        canAccessAllLibraries: true,
        allowedLibraryIds: [],
        canDownload: true,
        canAccessExplicit: true,
      },
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    window.localStorage.setItem(
      'audiobook_cached_auth_v1',
      JSON.stringify({ user: adminUser, sessionId: 'sess-1', nativeServerId: null })
    );
    window.history.replaceState({ idx: 1 }, '');

    const seriesBook = {
      id: 'book-1',
      libraryId: 'lib-1',
      title: 'Book One',
      subtitle: null,
      author: 'John Scalzi',
      authors: [{ id: 'author-1', name: 'John Scalzi' }],
      narrator: null,
      narrators: [],
      series: 'Love, Death + Robots',
      seriesIndex: '1',
      seriesList: [{ id: 'series-ldr', name: 'Love, Death + Robots', sequence: '1' }],
      durationSec: 3600,
      sizeBytes: 1024,
      coverUrl: null,
      hasCover: false,
      publishedYear: 2024,
      genres: [],
      tags: [],
      missingAt: null,
      progress: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    } as unknown as SeriesDetail['books'][number];

    const detail = makeSeriesDetail({
      tracked: false,
      bookCount: 1,
      books: [seriesBook],
    });
    const meSpy = spyOn(authApi, 'me').mockResolvedValue({ user: adminUser, sessionId: 'sess-1' });
    const unmonitoredSpy = spyOn(browseApi, 'getUnmonitoredMissingBooks').mockResolvedValue({
      items: [],
      keys: [],
    });
    const getSeriesSpy = spyOn(api, 'getSeries').mockResolvedValue(detail);
    const startBatchDeleteSpy = spyOn(api, 'startBatchDelete').mockResolvedValue({
      jobId: 'job-delete-1',
      type: 'batch_delete',
      status: 'running',
      totalBooks: 1,
      completedBooks: 0,
      succeededBooks: 0,
      failedBooks: 0,
      skippedBooks: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      results: [],
    } as unknown as BatchJob);
    const onEntityUpdated = mock(() => {});

    try {
      appQueryClient.setQueryData(queryKeys.series.detail(detail.id, 'lib-1'), detail);

      const { getByLabelText, getByRole, getByTestId, findByRole } = render(
        <AuthProvider>
          <PlayerProvider>
            <DownloadsProvider>
              <MemoryRouter
                initialEntries={['/authors/author-1', `/library/lib-1/series/${detail.id}`]}
                initialIndex={1}
              >
                <LocationProbe />
                <Routes>
                  <Route path="/authors/:id" element={<div>Author Page</div>} />
                  <Route path="/library/:libraryId/series" element={<div>Series List</div>} />
                  <Route
                    path="/library/:libraryId/series/:id"
                    element={<SeriesDetailRouteWrapper onEntityUpdated={onEntityUpdated} />}
                  />
                </Routes>
              </MemoryRouter>
            </DownloadsProvider>
          </PlayerProvider>
        </AuthProvider>
      );

      fireEvent.click(getByLabelText('Manage series'));
      fireEvent.click(await findByRole('menuitem', { name: /Delete Series/i }));
      fireEvent.click(getByRole('button', { name: /Move 1 to Recycle Bin/i }));

      await waitFor(() => {
        expect(startBatchDeleteSpy).toHaveBeenCalled();
      });

      await waitFor(() => {
        expect(getByTestId('current-path').textContent).toBe('/authors/author-1');
      });
    } finally {
      await act(async () => {
        cleanup();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      meSpy.mockRestore();
      unmonitoredSpy.mockRestore();
      getSeriesSpy.mockRestore();
      startBatchDeleteSpy.mockRestore();
      clearAppQueryCache();
      clearUnmonitoredMissingBooksCache();
      dom.cleanup();
    }
  });

  it('falls back to the series list after deleting a series when there is no prior in-app history', async () => {
    const dom = setupDomEnvironment();
    const adminUser = {
      id: 'admin-1',
      username: 'admin',
      role: 'admin' as const,
      isActive: true,
      permissions: {
        canAccessAllLibraries: true,
        allowedLibraryIds: [],
        canDownload: true,
        canAccessExplicit: true,
      },
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    window.localStorage.setItem(
      'audiobook_cached_auth_v1',
      JSON.stringify({ user: adminUser, sessionId: 'sess-1', nativeServerId: null })
    );
    window.history.replaceState({ idx: 0 }, '');

    const detail = makeSeriesDetail({ trackedLibraryId: 'lib-1' });
    const meSpy = spyOn(authApi, 'me').mockResolvedValue({ user: adminUser, sessionId: 'sess-1' });
    const unmonitoredSpy = spyOn(browseApi, 'getUnmonitoredMissingBooks').mockResolvedValue({
      items: [],
      keys: [],
    });
    const getSeriesSpy = spyOn(api, 'getSeries').mockResolvedValue(detail);
    const deleteSeriesSpy = spyOn(api, 'deleteSeries').mockResolvedValue({
      deleted: true,
      id: detail.id,
      affectedBookCount: 0,
    });
    const onEntityUpdated = mock(() => {});

    try {
      appQueryClient.setQueryData(queryKeys.series.detail(detail.id, 'lib-1'), detail);

      const { getByLabelText, getByRole, getByTestId, findByRole } = render(
        <AuthProvider>
          <PlayerProvider>
            <DownloadsProvider>
              <MemoryRouter initialEntries={[`/library/lib-1/series/${detail.id}`]}>
                <LocationProbe />
                <Routes>
                  <Route path="/library/:libraryId/books" element={<div>Series List</div>} />
                  <Route
                    path="/library/:libraryId/series/:id"
                    element={<SeriesDetailRouteWrapper onEntityUpdated={onEntityUpdated} />}
                  />
                </Routes>
              </MemoryRouter>
            </DownloadsProvider>
          </PlayerProvider>
        </AuthProvider>
      );

      fireEvent.click(getByLabelText('Manage series'));
      fireEvent.click(await findByRole('menuitem', { name: /Delete Series/i }));
      fireEvent.click(getByRole('button', { name: /Remove Tracked Series/i }));

      await waitFor(() => {
        expect(deleteSeriesSpy).toHaveBeenCalledWith(detail.id);
      });

      await waitFor(() => {
        expect(getByTestId('current-path').textContent).toBe(libraryPaths('lib-1').series);
      });
    } finally {
      await act(async () => {
        cleanup();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      meSpy.mockRestore();
      unmonitoredSpy.mockRestore();
      getSeriesSpy.mockRestore();
      deleteSeriesSpy.mockRestore();
      clearAppQueryCache();
      clearUnmonitoredMissingBooksCache();
      dom.cleanup();
    }
  });

  it('shows tracked series providers in the metadata section based on contributing sources', () => {
    const bothHtml = renderHeader(
      makeSeriesDetail({
        tracked: true,
        audibleCheckedRegion: 'us',
        audibleMissingBooks: [
          {
            asin: 'B001',
            title: 'Book 1',
            subtitle: null,
            authors: ['Brandon Sanderson'],
            narrators: [],
            coverUrl: null,
            sequence: '1',
            publishedDate: '2011-08-09',
            durationSec: 24900,
            rating: 4.4,
            ratingCount: 5100,
            region: 'us',
            audibleUrl: 'https://www.audible.com/pd/B001',
          },
        ],
        trackedBooks: [
          {
            id: 'tb-1',
            title: 'Book 2',
            subtitle: null,
            authors: ['Brandon Sanderson'],
            narrators: [],
            seriesName: 'Alcatraz',
            seriesSequence: '2',
            description: null,
            coverUrl: null,
            publishedDate: '2007-01-01',
            publishedYear: 2007,
            durationSec: null,
            rating: null,
            ratingCount: null,
            asin: null,
            isbn: null,
            externalId: null,
            existingSeriesId: null,
            region: 'us',
            audibleUrl: null,
            libraryId: 'lib-1',
            source: 'hardcover',
            isUpcoming: false,
            createdAt: '2026-12-18T00:00:00.000Z',
            updatedAt: '2026-12-18T00:00:00.000Z',
          },
        ],
      })
    );
    expect(bothHtml).toContain('>Providers<');
    expect(bothHtml).toContain('Audible (US)');
    expect(bothHtml).toContain('Hardcover');

    const hardcoverOnlyHtml = renderHeader(
      makeSeriesDetail({
        tracked: true,
        audibleMissingBooks: [],
        trackedBooks: [
          {
            id: 'tb-2',
            title: 'Book 2',
            subtitle: null,
            authors: ['Brandon Sanderson'],
            narrators: [],
            seriesName: 'Alcatraz',
            seriesSequence: '2',
            description: null,
            coverUrl: null,
            publishedDate: '2007-01-01',
            publishedYear: 2007,
            durationSec: null,
            rating: null,
            ratingCount: null,
            asin: null,
            isbn: null,
            externalId: null,
            existingSeriesId: null,
            region: 'us',
            audibleUrl: null,
            libraryId: 'lib-1',
            source: 'hardcover',
            isUpcoming: false,
            createdAt: '2026-12-18T00:00:00.000Z',
            updatedAt: '2026-12-18T00:00:00.000Z',
          },
        ],
      })
    );
    expect(hardcoverOnlyHtml).toContain('>Provider<');
    expect(hardcoverOnlyHtml).toContain('Hardcover');
    expect(hardcoverOnlyHtml).not.toContain('Audible (US)');

    const untrackedHtml = renderHeader(
      makeSeriesDetail({
        tracked: false,
        audibleMissingBooks: [
          {
            asin: 'B001',
            title: 'Book 1',
            subtitle: null,
            authors: ['Brandon Sanderson'],
            narrators: [],
            coverUrl: null,
            sequence: '1',
            publishedDate: '2011-08-09',
            durationSec: 24900,
            rating: 4.4,
            ratingCount: 5100,
            region: 'us',
            audibleUrl: 'https://www.audible.com/pd/B001',
          },
        ],
      })
    );
    expect(untrackedHtml).not.toContain('>Provider<');
    expect(untrackedHtml).not.toContain('>Providers<');
  });
});

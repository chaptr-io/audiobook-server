import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { NarratorDetailView } from '../src/components/library/NarratorsViews';
import { AuthProvider } from '../src/context/AuthContext';
import { DownloadsProvider } from '../src/context/DownloadsContext';
import { PlayerProvider } from '../src/context/PlayerContext';
import { api } from '../src/lib/api';
import { authApi } from '../src/lib/api/auth';
import { browseApi } from '../src/lib/api/browse';
import { appQueryClient } from '../src/lib/query-client';
import { queryKeys } from '../src/lib/query-keys';
import { clearUnmonitoredMissingBooksCache } from '../src/lib/useUnmonitoredMissingBooks';
import type { BookSummary, NarratorDetail } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function makeOwnedBook(overrides: Partial<BookSummary> = {}): BookSummary {
  return {
    id: 'book-owned-1',
    libraryId: 'lib-1',
    title: 'Dungeon Crawler Carl',
    subtitle: null,
    author: 'Matt Dinniman',
    narrator: 'Jeff Hays',
    series: 'Dungeon Crawler Carl',
    seriesIndex: '1',
    authors: [{ id: 'author-1', name: 'Matt Dinniman' }],
    narrators: [{ id: 'narrator-1', name: 'Jeff Hays' }],
    seriesList: [{ id: 'series-dcc', name: 'Dungeon Crawler Carl', sequence: '1' }],
    publisher: null,
    description: null,
    publishedYear: 2021,
    publishedDate: '2021-02-01',
    genres: ['LitRPG'],
    tags: [],
    language: 'en',
    asin: 'B0OWNEDDCC1',
    isbn: null,
    explicit: false,
    abridged: false,
    durationSec: 48000,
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

describe('NarratorDetailView on-demand Audible discovery', () => {
  let env: DomTestEnvironment;

  beforeEach(() => {
    env = setupDomEnvironment();
    appQueryClient.clear();
    clearUnmonitoredMissingBooksCache();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    cleanup();
    appQueryClient.clear();
    clearUnmonitoredMissingBooksCache();
    env.cleanup();
  });

  it('does not auto-fetch Audible on mount, fetches on demand, hides unmonitor controls, and supports filters/sort', async () => {
    const narratorDetail: NarratorDetail = {
      id: 'narrator-1',
      name: 'Jeff Hays',
      bookCount: 1,
      totalDurationSec: 48000,
      audibleMissingCount: null,
      audibleCheckedAt: null,
      audibleCheckedRegion: null,
      audibleIncludeHardcover: null,
      audibleMissingBooks: null,
      books: [makeOwnedBook()],
    };

    const adminUser = {
      id: 'user-1',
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

    const meSpy = spyOn(authApi, 'me').mockResolvedValue({
      user: adminUser,
      sessionId: 'sess-1',
    });
    const unmonitoredSpy = spyOn(browseApi, 'getUnmonitoredMissingBooks').mockResolvedValue({
      items: [],
      keys: [],
    });
    const getNarratorSpy = spyOn(api, 'getNarrator').mockResolvedValue(narratorDetail);
    const getHardcoverSettingsSpy = spyOn(api, 'getHardcoverSettings').mockResolvedValue({
      enabled: true,
      hasToken: true,
      username: 'reader',
      autoSync: false,
      syncReviews: false,
      syncReadingProgress: false,
      syncStatus: false,
      lastSyncedAt: null,
    } as never);
    const audibleSpy = spyOn(api, 'refreshNarratorAudibleMissing').mockResolvedValue({
      narratorId: 'narrator-1',
      narratorName: 'Jeff Hays',
      region: 'us',
      checkedAt: '2026-12-26T01:30:00.000Z',
      includeHardcover: false,
      missingCount: 2,
      upcomingCount: 1,
      items: [
        {
          asin: 'B0UPCOMING8',
          title: 'This Inevitable Ruin',
          subtitle: null,
          authors: ['Matt Dinniman'],
          narrators: ['Jeff Hays'],
          seriesName: 'Dungeon Crawler Carl',
          sequence: '8',
          coverUrl: null,
          publishedDate: '2099-05-01',
          durationSec: 60000,
          rating: 4.9,
          ratingCount: 5000,
          region: 'us',
          audibleUrl: 'https://www.audible.com/pd/B0UPCOMING8',
        },
        {
          asin: 'B0TRACKED01',
          title: 'Everybody Loves Large Chests',
          subtitle: null,
          authors: ['Neven Iliev'],
          narrators: ['Jeff Hays', 'Annie Ellicott', 'Justin Thomas James'],
          seriesName: null,
          sequence: null,
          coverUrl: null,
          publishedDate: '2020-04-01',
          durationSec: 42000,
          rating: 4.5,
          ratingCount: 3000,
          region: 'us',
          audibleUrl: 'https://www.audible.com/pd/B0TRACKED01',
          trackedBookId: 'tracked-chest-1',
        },
        {
          asin: 'B0SOLO00002',
          title: 'Chrysalis Standalone',
          subtitle: null,
          authors: ['RinoZ'],
          narrators: ['Jeff Hays'],
          seriesName: null,
          sequence: null,
          coverUrl: null,
          publishedDate: '2023-08-10',
          durationSec: 36000,
          rating: 4.8,
          ratingCount: 2500,
          region: 'us',
          audibleUrl: 'https://www.audible.com/pd/B0SOLO00002',
        },
      ],
    });

    try {
      appQueryClient.setQueryData(
        queryKeys.narrators.detail('narrator-1', 'lib-1'),
        narratorDetail
      );

      const {
        getByLabelText,
        findByRole,
        findByText,
        queryByText,
        queryAllByText,
        getByRole,
        container,
      } = render(
        <AuthProvider>
          <PlayerProvider>
            <DownloadsProvider>
              <MemoryRouter initialEntries={['/library/lib-1/narrators/narrator-1']}>
                <Routes>
                  <Route
                    path="/library/:libraryId/narrators/:id"
                    element={
                      <NarratorDetailView
                        libraryId="lib-1"
                        seriesList={[]}
                        coverVersions={{}}
                        refreshKey={0}
                        activeBookId={null}
                        isPlaying={false}
                        onQuickPlay={mock(() => {})}
                        onEntityUpdated={mock(() => {})}
                      />
                    }
                  />
                </Routes>
              </MemoryRouter>
            </DownloadsProvider>
          </PlayerProvider>
        </AuthProvider>
      );

      await findByRole('heading', { name: 'Jeff Hays' });

      // Must NOT auto-fetch on mount
      expect(audibleSpy).not.toHaveBeenCalled();

      // Trigger on-demand lookup from Manage menu -> opens provider modal
      fireEvent.click(getByLabelText('Manage Jeff Hays'));
      fireEvent.click(await findByRole('menuitem', { name: /Check for Books/i }));

      // Modal explains both Audible and optional Hardcover (default off)
      const hcSwitch = await findByRole('switch', {
        name: /Include Hardcover in narrator discovery/i,
      });
      expect(hcSwitch.getAttribute('aria-checked')).toBe('false');

      // Confirm in modal triggers refreshNarratorAudibleMissing
      fireEvent.click(getByRole('button', { name: 'Check for Books' }));

      await waitFor(() => {
        expect(audibleSpy).toHaveBeenCalledTimes(1);
      });

      // Status banner and standalone books appear
      await findByText(/Found 2 missing books and 1 upcoming release on Audible/i);
      await findByText('Chrysalis Standalone');
      await findByText('Everybody Loves Large Chests');

      // Already-tracked book links directly to /tracked-books/:id; untracked links to /library/lib-1/missing-books/:asin
      expect(container.querySelector('a[href="/tracked-books/tracked-chest-1"]')).not.toBeNull();
      expect(
        container.querySelector('a[href="/library/lib-1/missing-books/B0SOLO00002"]')
      ).not.toBeNull();

      // Unmonitor controls must NOT be shown for narrator discovery
      expect(container.querySelector('button[aria-label*="Unmonitor"]')).toBeNull();

      // Solo & Duo filter hides the 3-narrator ensemble book
      fireEvent.click(getByRole('button', { name: /Solo & Duo/i }));
      expect(queryByText('Everybody Loves Large Chests')).toBeNull();
      expect(queryByText('Chrysalis Standalone')).not.toBeNull();

      // Upcoming filter narrows to upcoming pre-order only
      fireEvent.click(getByRole('button', { name: /Upcoming \(1\)/i }));
      expect(queryByText('Chrysalis Standalone')).toBeNull();
      expect(queryAllByText('Dungeon Crawler Carl').length).toBeGreaterThan(0);

      // Changing sort to Newest flattens grouped series so upcoming title is directly visible
      const sortTrigger = container.querySelector('#missing-discovery-sort');
      expect(sortTrigger).not.toBeNull();
      fireEvent.click(sortTrigger!);
      fireEvent.click(await findByRole('option', { name: 'Sort: Newest' }));
      await findByText('This Inevitable Ruin');
    } finally {
      cleanup();
      appQueryClient.clear();
      meSpy.mockRestore();
      unmonitoredSpy.mockRestore();
      getNarratorSpy.mockRestore();
      getHardcoverSettingsSpy.mockRestore();
      audibleSpy.mockRestore();
    }
  });

  it('Sort: Highest Rated uses Bayesian weighted rating (high-volume 4.8 outranks low-volume 5.0)', async () => {
    const narratorDetail: NarratorDetail = {
      id: 'narrator-2',
      name: 'RC Bray',
      bookCount: 0,
      totalDurationSec: 0,
      audibleMissingCount: null,
      audibleCheckedAt: null,
      audibleCheckedRegion: null,
      audibleIncludeHardcover: null,
      audibleMissingBooks: null,
      books: [],
    };
    const adminUser = {
      id: 'user-1',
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

    const meSpy = spyOn(authApi, 'me').mockResolvedValue({
      user: adminUser,
      sessionId: 'sess-1',
    });
    const unmonitoredSpy = spyOn(browseApi, 'getUnmonitoredMissingBooks').mockResolvedValue({
      items: [],
      keys: [],
    });
    const getNarratorSpy = spyOn(api, 'getNarrator').mockResolvedValue(narratorDetail);
    const getHardcoverSettingsSpy = spyOn(api, 'getHardcoverSettings').mockResolvedValue({
      enabled: false,
      hasToken: false,
    } as never);
    const audibleSpy = spyOn(api, 'refreshNarratorAudibleMissing').mockResolvedValue({
      narratorId: 'narrator-2',
      narratorName: 'RC Bray',
      region: 'us',
      checkedAt: '2026-12-26T01:30:00.000Z',
      includeHardcover: false,
      missingCount: 3,
      upcomingCount: 0,
      items: [
        {
          asin: 'B0LOWVOL50',
          title: 'Tiny Sample Five Star',
          subtitle: null,
          authors: ['Author A'],
          narrators: ['RC Bray'],
          seriesName: null,
          sequence: null,
          coverUrl: null,
          publishedDate: '2024-01-01',
          durationSec: 18000,
          rating: 5.0,
          ratingCount: 10,
          region: 'us',
          audibleUrl: 'https://www.audible.com/pd/B0LOWVOL50',
          trackedBookId: null,
        },
        {
          asin: 'B0HIGHVOL48',
          title: 'Popular Four Eight',
          subtitle: null,
          authors: ['Author B'],
          narrators: ['RC Bray'],
          seriesName: null,
          sequence: null,
          coverUrl: null,
          publishedDate: '2023-05-01',
          durationSec: 36000,
          rating: 4.8,
          ratingCount: 2500,
          region: 'us',
          audibleUrl: 'https://www.audible.com/pd/B0HIGHVOL48',
          trackedBookId: null,
        },
        {
          asin: 'B0UNRATED00',
          title: 'Aardvark Unrated Book',
          subtitle: null,
          authors: ['Author C'],
          narrators: ['RC Bray'],
          seriesName: null,
          sequence: null,
          coverUrl: null,
          publishedDate: '2025-01-01',
          durationSec: 20000,
          rating: null,
          ratingCount: null,
          region: 'us',
          audibleUrl: 'https://www.audible.com/pd/B0UNRATED00',
          trackedBookId: null,
        },
      ],
    });

    try {
      appQueryClient.setQueryData(
        queryKeys.narrators.detail('narrator-2', 'lib-1'),
        narratorDetail
      );

      const { getByLabelText, findByRole, findByText, container } = render(
        <AuthProvider>
          <PlayerProvider>
            <DownloadsProvider>
              <MemoryRouter initialEntries={['/library/lib-1/narrators/narrator-2']}>
                <Routes>
                  <Route
                    path="/library/:libraryId/narrators/:id"
                    element={
                      <NarratorDetailView
                        libraryId="lib-1"
                        seriesList={[]}
                        coverVersions={{}}
                        refreshKey={0}
                        activeBookId={null}
                        isPlaying={false}
                        onQuickPlay={mock(() => {})}
                        onEntityUpdated={mock(() => {})}
                      />
                    }
                  />
                </Routes>
              </MemoryRouter>
            </DownloadsProvider>
          </PlayerProvider>
        </AuthProvider>
      );

      await findByRole('heading', { name: 'RC Bray' });
      fireEvent.click(getByLabelText('Manage RC Bray'));
      fireEvent.click(await findByRole('menuitem', { name: /Check for Books/i }));
      fireEvent.click(await findByRole('button', { name: 'Check for Books' }));
      await findByText('Popular Four Eight');

      const sortTrigger = container.querySelector('#missing-discovery-sort');
      expect(sortTrigger).not.toBeNull();
      fireEvent.click(sortTrigger!);
      fireEvent.click(await findByRole('option', { name: 'Sort: Highest Rated' }));

      await waitFor(() => {
        const text = container.textContent ?? '';
        const popularIdx = text.indexOf('Popular Four Eight');
        const tinyIdx = text.indexOf('Tiny Sample Five Star');
        const unratedIdx = text.indexOf('Aardvark Unrated Book');
        expect(popularIdx).toBeGreaterThan(-1);
        expect(tinyIdx).toBeGreaterThan(-1);
        expect(unratedIdx).toBeGreaterThan(-1);
        expect(popularIdx).toBeLessThan(tinyIdx);
        expect(tinyIdx).toBeLessThan(unratedIdx);
      });
    } finally {
      cleanup();
      appQueryClient.clear();
      meSpy.mockRestore();
      unmonitoredSpy.mockRestore();
      getNarratorSpy.mockRestore();
      getHardcoverSettingsSpy.mockRestore();
      audibleSpy.mockRestore();
    }
  });

  it('renders persisted missing books from narrator detail on mount and persists Hardcover toggle in modal', async () => {
    const narratorDetail: NarratorDetail = {
      id: 'narrator-3',
      name: 'Travis Baldree',
      bookCount: 1,
      totalDurationSec: 36000,
      audibleMissingCount: 1,
      audibleCheckedAt: '2026-12-26T02:00:00.000Z',
      audibleCheckedRegion: 'us',
      audibleIncludeHardcover: true,
      audibleMissingBooks: [
        {
          asin: 'hc:9001',
          title: 'Persisted Hardcover Audiobook',
          subtitle: null,
          authors: ['Author Z'],
          narrators: ['Travis Baldree'],
          seriesName: null,
          sequence: null,
          coverUrl: null,
          publishedDate: '2025-02-01',
          durationSec: 28000,
          rating: 4.9,
          ratingCount: 400,
          region: 'us',
          audibleUrl: 'https://hardcover.app/books/persisted-hc',
          trackedBookId: null,
        },
      ],
      books: [makeOwnedBook()],
    };
    const adminUser = {
      id: 'user-1',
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

    const meSpy = spyOn(authApi, 'me').mockResolvedValue({
      user: adminUser,
      sessionId: 'sess-1',
    });
    const unmonitoredSpy = spyOn(browseApi, 'getUnmonitoredMissingBooks').mockResolvedValue({
      items: [],
      keys: [],
    });
    const getNarratorSpy = spyOn(api, 'getNarrator').mockResolvedValue(narratorDetail);
    const getHardcoverSettingsSpy = spyOn(api, 'getHardcoverSettings').mockResolvedValue({
      enabled: true,
      hasToken: true,
    } as never);
    const updatePrefsSpy = spyOn(api, 'updatePreferences').mockResolvedValue({} as never);
    const refreshSpy = spyOn(api, 'refreshNarratorAudibleMissing').mockResolvedValue({
      narratorId: 'narrator-3',
      narratorName: 'Travis Baldree',
      region: 'us',
      checkedAt: '2026-12-26T03:00:00.000Z',
      includeHardcover: true,
      missingCount: 1,
      upcomingCount: 0,
      items: narratorDetail.audibleMissingBooks!,
    });

    try {
      appQueryClient.setQueryData(
        queryKeys.narrators.detail('narrator-3', 'lib-1'),
        narratorDetail
      );

      const { getByLabelText, findByRole, findByText } = render(
        <AuthProvider>
          <PlayerProvider>
            <DownloadsProvider>
              <MemoryRouter initialEntries={['/library/lib-1/narrators/narrator-3']}>
                <Routes>
                  <Route
                    path="/library/:libraryId/narrators/:id"
                    element={
                      <NarratorDetailView
                        libraryId="lib-1"
                        seriesList={[]}
                        coverVersions={{}}
                        refreshKey={0}
                        activeBookId={null}
                        isPlaying={false}
                        onQuickPlay={mock(() => {})}
                        onEntityUpdated={mock(() => {})}
                      />
                    }
                  />
                </Routes>
              </MemoryRouter>
            </DownloadsProvider>
          </PlayerProvider>
        </AuthProvider>
      );

      // Persisted missing book renders immediately without calling refresh
      await findByText('Persisted Hardcover Audiobook');
      expect(refreshSpy).not.toHaveBeenCalled();

      // Open modal via generic Refresh Missing Books menu item
      fireEvent.click(getByLabelText('Manage Travis Baldree'));
      fireEvent.click(await findByRole('menuitem', { name: /Refresh Missing Books/i }));

      // Toggle Hardcover on and confirm
      const hcSwitch = await findByRole('switch', {
        name: /Include Hardcover in narrator discovery/i,
      });
      expect(hcSwitch.getAttribute('aria-checked')).toBe('false');
      fireEvent.click(hcSwitch);
      expect(hcSwitch.getAttribute('aria-checked')).toBe('true');

      fireEvent.click(await findByRole('button', { name: 'Refresh Missing Books' }));

      await waitFor(() => {
        expect(refreshSpy).toHaveBeenCalledWith(
          'narrator-3',
          expect.objectContaining({ includeHardcover: true })
        );
      });
      await findByText(/Found 1 missing book on Audible and Hardcover/i);
    } finally {
      cleanup();
      appQueryClient.clear();
      meSpy.mockRestore();
      unmonitoredSpy.mockRestore();
      getNarratorSpy.mockRestore();
      getHardcoverSettingsSpy.mockRestore();
      updatePrefsSpy.mockRestore();
      refreshSpy.mockRestore();
    }
  });
});

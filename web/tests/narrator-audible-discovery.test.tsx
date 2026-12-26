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
    const audibleSpy = spyOn(api, 'getNarratorAudibleMissing').mockResolvedValue({
      narratorId: 'narrator-1',
      narratorName: 'Jeff Hays',
      region: 'us',
      checkedAt: '2026-12-26T01:30:00.000Z',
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

      // Must NOT auto-fetch Audible on mount
      expect(audibleSpy).not.toHaveBeenCalled();

      // Trigger on-demand lookup from Manage menu
      fireEvent.click(getByLabelText('Manage Jeff Hays'));
      fireEvent.click(await findByRole('menuitem', { name: /Check Audible for Books/i }));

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
      audibleSpy.mockRestore();
    }
  });
});

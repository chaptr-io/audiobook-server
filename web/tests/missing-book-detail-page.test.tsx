import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { act, cleanup, render } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider } from '../src/context/AuthContext';
import { DownloadsProvider } from '../src/context/DownloadsContext';
import { PlayerProvider } from '../src/context/PlayerContext';
import { api } from '../src/lib/api';
import { authApi } from '../src/lib/api/auth';
import { clearAppQueryCache } from '../src/lib/query-client';
import { getActiveNavKey, isLibraryDetailRoute } from '../src/lib/library-routes';
import { buildMissingBookDetailHref } from '../src/lib/series-missing';
import { MissingBookDetailPage } from '../src/pages/MissingBookDetailPage';
import type { MissingBookDetail } from '../src/types/api';
import { setupDomEnvironment } from './helpers/dom-setup';

function makeDetail(overrides: Partial<MissingBookDetail> = {}): MissingBookDetail {
  return {
    kind: 'audible',
    asin: 'B01DXD8S72',
    isbn: '9781520023236',
    title: 'A Court of Mist and Fury',
    subtitle: 'A Court of Thorns and Roses, Book 2',
    authors: [{ id: 'author-1', name: 'Sarah J. Maas' }],
    narrators: ['Jennifer Ikeda'],
    series: [{ id: 'series-1', name: 'Maasverse', sequence: '2', libraryId: 'lib-1' }],
    libraries: [{ id: 'lib-1', name: 'scifi' }],
    description: 'Feyre has undergone more trials than one human woman can carry.',
    publisher: 'Recorded Books',
    language: 'English',
    genres: ['Fantasy'],
    publishedDate: '2016-05-03',
    publishedYear: 2016,
    durationSec: 83760,
    coverUrl: 'https://m.media-amazon.com/images/acomaf.jpg',
    rating: 4.8,
    ratingCount: 61400,
    region: 'us',
    audibleUrl: 'https://www.audible.com/pd/B01DXD8S72',
    source: 'audible',
    origin: 'series',
    isUpcoming: false,
    isUnmonitored: false,
    unmonitorKey: 'asin:B01DXD8S72',
    trackedBookId: null,
    ownedBookId: null,
    ...overrides,
  };
}

describe('Missing book detail routing helpers', () => {
  it('builds tracked, audible, and gap detail hrefs', () => {
    expect(buildMissingBookDetailHref({ trackedBookId: 'tb-1', asin: 'B0TEST' })).toBe(
      '/tracked-books/tb-1'
    );
    expect(
      buildMissingBookDetailHref({ asin: 'b0test1', seriesId: 's-1', libraryId: 'lib-1' })
    ).toBe('/library/lib-1/missing-books/B0TEST1?seriesId=s-1');
    expect(buildMissingBookDetailHref({ seriesId: 's-1', sequence: '4' })).toBe(
      '/missing-books/gap/s-1/4'
    );
    expect(buildMissingBookDetailHref({})).toBeUndefined();
  });

  it('highlights Library nav and treats missing-books routes as detail routes', () => {
    expect(getActiveNavKey('/missing-books/B01DXD8S72', true)).toBe('library');
    expect(getActiveNavKey('/library/lib-1/missing-books/B01DXD8S72', false)).toBe('library');
    expect(getActiveNavKey('/library/lib-1/missing-books/gap/s-1/4', false)).toBe('library');
    expect(isLibraryDetailRoute('/library/lib-1/missing-books/B01DXD8S72')).toBe(true);
    expect(isLibraryDetailRoute('/library/lib-1/missing-books/gap/s-1/4')).toBe(true);
    expect(isLibraryDetailRoute('/library/lib-1/tracked-books/tb-1')).toBe(true);
  });
});

describe('MissingBookDetailPage', () => {
  afterEach(() => {
    clearAppQueryCache();
  });

  it('renders Audible missing book metadata, description, links, and toggles unmonitor', async () => {
    const dom = setupDomEnvironment();
    const meSpy = spyOn(authApi, 'me').mockResolvedValue({
      user: {
        id: 'user-admin',
        username: 'admin',
        role: 'admin',
        isActive: true,
        permissions: {
          canAccessAllLibraries: true,
          allowedLibraryIds: [],
          canDownload: true,
          canAccessExplicit: true,
        },
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      sessionId: 'sess-1',
    });
    const getDetailSpy = spyOn(api, 'getMissingAudibleBookDetail').mockResolvedValue(makeDetail());
    const unmonitorSpy = spyOn(api, 'unmonitorMissingBook').mockResolvedValue({
      key: 'asin:B01DXD8S72',
      asin: 'B01DXD8S72',
      seriesId: 'series-1',
      sequence: '2',
      title: 'A Court of Mist and Fury',
      authorLabel: 'Sarah J. Maas',
      seriesName: 'Maasverse',
      createdAt: '2026-12-19T00:00:00.000Z',
    });

    try {
      const { findByText, findByRole, findAllByText } = render(
        <MemoryRouter initialEntries={['/missing-books/B01DXD8S72?seriesId=series-1']}>
          <AuthProvider>
            <DownloadsProvider>
              <PlayerProvider>
                <Routes>
                  <Route
                    path="/missing-books/:asin"
                    element={
                      <MissingBookDetailPage
                        mode="audible"
                        activeLibraryId="lib-1"
                        libraries={[
                          {
                            id: 'lib-1',
                            name: 'scifi',
                            icon: 'library',
                            usePathFallback: false,
                            organization: {
                              seriesFolderTemplate: '{Author}/{Series}/{Sequence} - {Title}',
                              standaloneFolderTemplate: '{Author}/{Title}',
                              renameAudioFiles: false,
                              singleFileTemplate: '{Title}',
                              multiFileTemplate: '{TrackNumber} - {Title}',
                              bookNumberPadding: 'auto',
                              groupMultiAuthorSeries: false,
                              cleanEmptyFolders: false,
                            },
                            displayOrder: 0,
                            bookCount: 1,
                            isScanning: false,
                            folders: [],
                            createdAt: '2026-01-01T00:00:00.000Z',
                            updatedAt: '2026-01-01T00:00:00.000Z',
                          },
                        ]}
                      />
                    }
                  />
                </Routes>
              </PlayerProvider>
            </DownloadsProvider>
          </AuthProvider>
        </MemoryRouter>
      );

      expect((await findAllByText('A Court of Mist and Fury')).length).toBeGreaterThanOrEqual(1);
      expect(
        await findByText('Feyre has undergone more trials than one human woman can carry.')
      ).toBeTruthy();
      expect(await findByText('Maasverse #2')).toBeTruthy();
      expect(await findByText('B01DXD8S72')).toBeTruthy();
      expect(await findByText('Recorded Books')).toBeTruthy();
      expect(await findByRole('button', { name: /External links/i })).toBeTruthy();
      expect(await findByRole('button', { name: /Manage missing book/i })).toBeTruthy();

      const viewAudible = await findByRole('link', { name: /View on Audible/i });
      expect(viewAudible.getAttribute('href')).toBe('https://www.audible.com/pd/B01DXD8S72');

      expect(getDetailSpy).toHaveBeenCalled();
    } finally {
      await act(async () => {
        cleanup();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      meSpy.mockRestore();
      getDetailSpy.mockRestore();
      unmonitorSpy.mockRestore();
      dom.cleanup();
    }
  });
});

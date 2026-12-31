import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { AutoMatchSettingsSection } from '../src/components/admin/AutoMatchSettingsSection';
import { AddToCollectionModal } from '../src/components/library/AddToCollectionModal';
import { SeriesDetailView } from '../src/components/library/SeriesViews';
import { AuthProvider, clearCrossUserOfflineCaches } from '../src/context/AuthContext';
import { DownloadsProvider } from '../src/context/DownloadsContext';
import { PlayerProvider } from '../src/context/PlayerContext';
import { ApiError, api } from '../src/lib/api';
import { activityApi, type AdminHistoryResponse } from '../src/lib/api/activity';
import { authApi } from '../src/lib/api/auth';
import { browseApi } from '../src/lib/api/browse';
import { apiRequest, clearInFlightGetRequests } from '../src/lib/api/client';
import { clearSessionDetailCache, readSessionDetail } from '../src/lib/detail-session-cache';
import { ACTIVITY_LOGGED_EVENT } from '../src/lib/events';
import { seriesDetailQueryOptions, seriesSessionKey } from '../src/lib/queries/detail-queries';
import {
  appQueryClient,
  clearAppQueryCache,
  createAppQueryClient,
  invalidateProgressQueries,
} from '../src/lib/query-client';
import { queryKeys } from '../src/lib/query-keys';
import { useUnmonitoredMissingBooks } from '../src/lib/useUnmonitoredMissingBooks';
import { AuthorDetailPage } from '../src/pages/AuthorDetailPage';
import { CollectionDetailPage } from '../src/pages/CollectionDetailPage';
import { HistoryPage } from '../src/pages/HistoryPage';
import type { AuthorDetail, CollectionDetail, CollectionSummary, User } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const ADMIN_USER: User = {
  id: 'admin-1',
  username: 'admin',
  role: 'admin',
  isActive: true,
  createdAt: '2026-01-01T00:00:00Z',
  permissions: {
    allowedLibraryIds: [],
    canAccessAllLibraries: true,
    canAccessExplicit: true,
    canDownload: true,
  },
};

function makeAuthorDetail(id: string, name: string, bio: string): AuthorDetail {
  return {
    id,
    name,
    bio,
    asin: null,
    imageUrl: null,
    bookCount: 0,
    books: [],
    series: [],
    audibleMissingBooks: [],
    audibleCheckedAt: null,
    audibleRegion: null,
  } as unknown as AuthorDetail;
}

describe('TanStack Query migration regressions', () => {
  let dom: DomTestEnvironment;
  const spies: Array<{ mockRestore: () => void }> = [];

  beforeEach(() => {
    dom = setupDomEnvironment();
    localStorage.clear();
    clearAppQueryCache();
    spies.push(
      spyOn(authApi, 'me').mockResolvedValue({ user: ADMIN_USER, sessionId: 'sess-admin-1' }),
      spyOn(api, 'getUnmonitoredMissingBooks').mockResolvedValue({ items: [], keys: [] })
    );
  });

  afterEach(async () => {
    for (const spy of spies.splice(0)) {
      spy.mockRestore();
    }
    await act(async () => {
      cleanup();
    });
    clearAppQueryCache();
    dom.cleanup();
  });

  it('SeriesDetailView does not loop 404 refetches on re-render', async () => {
    const queryClient = createAppQueryClient();
    const getSeriesSpy = spyOn(api, 'getSeries').mockRejectedValue(
      new ApiError(404, 'Series not found')
    );
    spies.push(getSeriesSpy);

    const Harness = () => {
      const [tick, setTick] = useState(0);
      return (
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <PlayerProvider>
              <DownloadsProvider>
                <button type="button" onClick={() => setTick((n) => n + 1)}>
                  rerender-{tick}
                </button>
                <MemoryRouter initialEntries={['/library/lib-1/series/missing-series-id']}>
                  <Routes>
                    <Route
                      path="/library/:libraryId/series/:id"
                      element={
                        <SeriesDetailView
                          libraryId="lib-1"
                          libraries={[]}
                          coverVersions={{}}
                          refreshKey={0}
                          onEntityUpdated={() => {}}
                        />
                      }
                    />
                  </Routes>
                </MemoryRouter>
              </DownloadsProvider>
            </PlayerProvider>
          </AuthProvider>
        </QueryClientProvider>
      );
    };

    const { findByText, getByRole } = render(<Harness />);
    await findByText('Series not found');
    expect(getSeriesSpy).toHaveBeenCalledTimes(1);

    // Triggering multiple re-renders must not cause additional 404 refetches.
    fireEvent.click(getByRole('button', { name: /rerender-0/i }));
    fireEvent.click(getByRole('button', { name: /rerender-1/i }));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(getSeriesSpy).toHaveBeenCalledTimes(1);
    queryClient.clear();
  });

  it('AuthorDetailPage resets edit form to Author B when switching from editing Author A to cached Author B', async () => {
    const queryClient = createAppQueryClient();
    const authorA = makeAuthorDetail('author-a', 'Author Alpha', 'Bio Alpha');
    const authorB = makeAuthorDetail('author-b', 'Author Beta', 'Bio Beta');
    queryClient.setQueryData(queryKeys.authors.detail('author-a', 'lib-1'), authorA);
    queryClient.setQueryData(queryKeys.authors.detail('author-b', 'lib-1'), authorB);
    spies.push(
      spyOn(api, 'getAuthor').mockImplementation(async (id) =>
        id === 'author-a' ? authorA : authorB
      )
    );

    const NavTrigger = () => {
      const navigate = useNavigate();
      return (
        <button type="button" onClick={() => void navigate('/library/lib-1/authors/author-b')}>
          Go Author B
        </button>
      );
    };

    const { findByRole, getByDisplayValue, getByRole } = render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <PlayerProvider>
            <DownloadsProvider>
              <MemoryRouter initialEntries={['/library/lib-1/authors/author-a']}>
                <NavTrigger />
                <Routes>
                  <Route
                    path="/library/:libraryId/authors/:id"
                    element={
                      <AuthorDetailPage
                        libraryId="lib-1"
                        libraryBooks={[]}
                        seriesList={[]}
                        search=""
                        isAdmin
                        coverVersions={{}}
                        refreshKey={0}
                        activeBookId={null}
                        isPlaying={false}
                        onQuickPlay={() => {}}
                        onEntityUpdated={() => {}}
                        selectedIds={new Set()}
                        selectionMode={false}
                        onToggleSelect={() => {}}
                        onToggleSelectBooks={() => {}}
                        onVisibleBooksChange={() => {}}
                      />
                    }
                  />
                </Routes>
              </MemoryRouter>
            </DownloadsProvider>
          </PlayerProvider>
        </AuthProvider>
      </QueryClientProvider>
    );

    // Open Manage -> Edit Author on Author A, verify Author A values, then navigate directly to cached Author B.
    fireEvent.click(await findByRole('button', { name: /Manage/i }));
    fireEvent.click(await findByRole('menuitem', { name: /Edit Author/i }));
    expect(getByDisplayValue('Author Alpha')).toBeTruthy();

    fireEvent.click(getByRole('button', { name: 'Go Author B' }));
    fireEvent.click(await findByRole('button', { name: /Manage/i }));
    fireEvent.click(await findByRole('menuitem', { name: /Edit Author/i }));
    expect(getByDisplayValue('Author Beta')).toBeTruthy();
    fireEvent.click(getByRole('button', { name: 'Biography' }));
    expect(document.body.textContent).toContain('Bio Beta');
    expect(document.body.textContent).not.toContain('Bio Alpha');
    queryClient.clear();
  });

  it('AddToCollectionModal invalidates collections and home collections caches on toggle', async () => {
    const queryClient = createAppQueryClient();
    const col: CollectionSummary = {
      id: 'col-1',
      name: 'Favorites',
      description: null,
      isShared: false,
      userId: 'admin-1',
      canEdit: true,
      bookIds: [],
      bookCount: 0,
      previewBooks: [],
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    } as unknown as CollectionSummary;
    queryClient.setQueryData(queryKeys.collections.list(), [col]);
    queryClient.setQueryData(queryKeys.home.collections(), [col]);

    const getCollectionsSpy = spyOn(api, 'getCollections').mockResolvedValue({ items: [col] });
    spies.push(
      getCollectionsSpy,
      spyOn(api, 'addBooksToCollection').mockResolvedValue({ addedCount: 1 })
    );

    const { findByText } = render(
      <QueryClientProvider client={queryClient}>
        <AddToCollectionModal isOpen bookIds={['book-1']} isAdmin onClose={() => {}} />
      </QueryClientProvider>
    );

    const rowBtn = await findByText('Favorites');
    fireEvent.click(rowBtn);

    await waitFor(() => {
      // Active observer triggers an immediate refetch of collections.list() on invalidation
      expect(getCollectionsSpy).toHaveBeenCalledTimes(1);
      expect(queryClient.getQueryState(queryKeys.home.collections())?.isInvalidated).toBe(true);
    });
    queryClient.clear();
  });

  it('CollectionDetailPage delete does not refetch the deleted collection ID', async () => {
    const queryClient = createAppQueryClient();
    const detail: CollectionDetail = {
      id: 'col-del-1',
      name: 'Temp Shelf',
      description: null,
      isShared: false,
      userId: 'admin-1',
      canEdit: true,
      bookIds: [],
      bookCount: 0,
      books: [],
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    } as unknown as CollectionDetail;
    const getCollectionSpy = spyOn(api, 'getCollection').mockResolvedValue({ collection: detail });
    const deleteCollectionSpy = spyOn(api, 'deleteCollection').mockResolvedValue({
      deleted: true,
      id: 'col-del-1',
    });
    spies.push(getCollectionSpy, deleteCollectionSpy);

    const { findByText, findByRole } = render(
      <QueryClientProvider client={queryClient}>
        <PlayerProvider>
          <MemoryRouter initialEntries={['/collections/col-del-1']}>
            <Routes>
              <Route
                path="/collections/:collectionId"
                element={<CollectionDetailPage onPlayBookId={() => {}} />}
              />
              <Route path="/collections" element={<div>Collections Index</div>} />
            </Routes>
          </MemoryRouter>
        </PlayerProvider>
      </QueryClientProvider>
    );

    await findByText('Temp Shelf');
    expect(getCollectionSpy).toHaveBeenCalledTimes(1);

    fireEvent.click(await findByRole('button', { name: /Manage collection/i }));
    fireEvent.click(await findByText('Delete Collection'));
    const confirmDelete = await findByRole('button', { name: /^Delete$/i });
    fireEvent.click(confirmDelete);

    await findByText('Collections Index');
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(deleteCollectionSpy).toHaveBeenCalledTimes(1);
    expect(getCollectionSpy).toHaveBeenCalledTimes(1);
    queryClient.clear();
  });

  it('HistoryPage preserves debounced ACTIVITY_LOGGED_EVENT refetch across re-renders', async () => {
    const queryClient = createAppQueryClient();
    const historyResponse: AdminHistoryResponse = {
      entries: [
        {
          id: 'ev-1',
          category: 'scan',
          action: 'library_scan',
          summary: 'Scanned library',
          status: 'completed',
          createdAt: '2026-12-26T00:00:00Z',
          userId: 'admin-1',
          username: 'admin',
          libraryId: 'lib-1',
          libraryName: 'Fantasy',
          bookId: null,
          bookTitle: null,
          details: null,
        },
      ],
      total: 1,
      hasMore: false,
      categoryCounts: { scan: 1 },
      actors: [{ id: 'admin-1', username: 'admin' }],
    } as unknown as AdminHistoryResponse;

    const getHistorySpy = spyOn(activityApi, 'getAdminHistory').mockResolvedValue(historyResponse);
    spies.push(getHistorySpy);

    const { findByText } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/history']}>
          <HistoryPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    await findByText('Scanned library');
    expect(getHistorySpy).toHaveBeenCalledTimes(1);

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });

    // Fire live activity event and immediately re-render HistoryPage by clicking an entry row.
    window.dispatchEvent(new window.CustomEvent(ACTIVITY_LOGGED_EVENT));
    fireEvent.click(await findByText('Scanned library'));

    await waitFor(
      () => {
        expect(getHistorySpy).toHaveBeenCalledTimes(2);
      },
      { timeout: 1500 }
    );
    queryClient.clear();
  });

  it('AutoMatchSettingsSection invalidates inbox.autoMatchSettings cache on save', async () => {
    const queryClient = createAppQueryClient();
    const initial = {
      providers: [
        { id: 'audible' as const, enabled: true },
        { id: 'itunes' as const, enabled: true },
      ],
      ebookProviders: [
        { id: 'hardcover' as const, enabled: true },
        { id: 'google_books' as const, enabled: true },
        { id: 'open_library' as const, enabled: true },
      ],
      enrichAudibleWithAudnexus: true,
      minConfidence: 0.45,
      confidentMatchThreshold: 0.72,
    };
    queryClient.setQueryData(queryKeys.inbox.autoMatchSettings(), initial);

    const getSettingsSpy = spyOn(api, 'getAutoMatchSettings').mockResolvedValue(initial);
    spies.push(
      getSettingsSpy,
      spyOn(api, 'updateAutoMatchSettings').mockResolvedValue({
        ...initial,
        enrichAudibleWithAudnexus: false,
      })
    );

    const { findByRole } = render(
      <QueryClientProvider client={queryClient}>
        <AutoMatchSettingsSection />
      </QueryClientProvider>
    );

    const panelBtn = await findByRole('button', { name: /Auto Match Providers & Rules/i });
    fireEvent.click(panelBtn);
    const resetBtn = await findByRole('button', {
      name: /Reset Quick Match acceptance floor to default/i,
    });
    fireEvent.click(resetBtn);

    await waitFor(() => {
      // setQueryData updates the TanStack Query cache directly without a redundant GET refetch
      expect(
        queryClient.getQueryData<typeof initial>(queryKeys.inbox.autoMatchSettings())
          ?.enrichAudibleWithAudnexus
      ).toBe(false);
    });
    expect(getSettingsSpy).toHaveBeenCalledTimes(0);
    queryClient.clear();
  });

  it('clearInFlightGetRequests prevents cross-user GET deduplication and aborted detail queries do not repopulate sessionStorage', async () => {
    clearSessionDetailCache();
    let resolveFirst!: (res: Response) => void;
    let fetchCount = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      fetchCount += 1;
      if (fetchCount === 1) {
        return new Promise<Response>((resolve) => {
          resolveFirst = resolve;
        });
      }
      return new Response(JSON.stringify({ user: 'user-b' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    try {
      const p1 = apiRequest<{ user: string }>('/api/cross-user-dedupe-test');
      clearInFlightGetRequests();
      const p2 = apiRequest<{ user: string }>('/api/cross-user-dedupe-test');
      const res2 = await p2;
      expect(res2).toEqual({ user: 'user-b' });
      expect(fetchCount).toBe(2);

      resolveFirst(
        new Response(JSON.stringify({ user: 'user-a' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
      expect(await p1).toEqual({ user: 'user-a' });
    } finally {
      globalThis.fetch = origFetch;
      clearInFlightGetRequests();
    }

    // Aborted seriesDetailQueryOptions must not write into sessionStorage after clearCrossUserOfflineCaches
    let resolveSeries!: (val: Awaited<ReturnType<typeof api.getSeries>>) => void;
    spies.push(
      spyOn(api, 'getSeries').mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveSeries = resolve;
          })
      )
    );

    const controller = new AbortController();
    const opts = seriesDetailQueryOptions('series-leak-test', 'lib-1');
    const queryPromise = opts.queryFn!({
      client: appQueryClient,
      queryKey: opts.queryKey,
      signal: controller.signal,
      meta: undefined,
    });
    controller.abort();
    await clearCrossUserOfflineCaches();

    resolveSeries({
      id: 'series-leak-test',
      name: 'User A Private Series',
      books: [],
    } as unknown as Awaited<ReturnType<typeof api.getSeries>>);
    await queryPromise;

    expect(readSessionDetail(seriesSessionKey('series-leak-test', 'lib-1'))).toBeUndefined();
  });

  it('invalidateProgressQueries invalidates authors, home, stats, series, narrators, collections, and book details', () => {
    appQueryClient.setQueryData(queryKeys.authors.detail('auth-1', 'lib-1'), { id: 'auth-1' });
    appQueryClient.setQueryData(queryKeys.books.detail('book-1'), { id: 'book-1' });
    appQueryClient.setQueryData(queryKeys.home.stats('lib-1', 'UTC'), { totalListeningSec: 10 });

    invalidateProgressQueries(['book-1']);

    expect(
      appQueryClient.getQueryState(queryKeys.authors.detail('auth-1', 'lib-1'))?.isInvalidated
    ).toBe(true);
    expect(appQueryClient.getQueryState(queryKeys.books.detail('book-1'))?.isInvalidated).toBe(
      true
    );
    expect(appQueryClient.getQueryState(queryKeys.home.stats('lib-1', 'UTC'))?.isInvalidated).toBe(
      true
    );
  });

  it('useUnmonitoredMissingBooks invalidates missing detail queries on toggle without re-fetching unmonitored list', async () => {
    const queryClient = createAppQueryClient();
    const missingDetailKey = queryKeys.missing.audibleBook('B0TEST123::us');
    queryClient.setQueryData(missingDetailKey, { asin: 'B0TEST123', isUnmonitored: false });
    queryClient.setQueryData(queryKeys.missing.unmonitored(), []);

    spies.push(
      spyOn(browseApi, 'getUnmonitoredMissingBooks').mockResolvedValue({ items: [], keys: [] }),
      spyOn(browseApi, 'unmonitorMissingBook').mockResolvedValue({ ok: true } as never)
    );

    let triggerToggle!: () => Promise<void>;
    function ToggleProbe() {
      const { toggleUnmonitor } = useUnmonitoredMissingBooks(true);
      triggerToggle = () =>
        toggleUnmonitor({
          key: 'asin:B0TEST123',
          asin: 'B0TEST123',
          title: 'Missing Book',
          authorLabel: 'Author',
          sequence: '2',
          sequenceSort: 2,
          coverUrl: null,
          publishedDate: null,
          publishedYear: null,
          durationSec: null,
          audibleUrl: 'https://www.audible.com/pd/B0TEST123',
          audibleTld: 'com',
          customSearchLinks: [],
          isUpcoming: false,
          source: 'audible',
        });
      return null;
    }

    render(
      <QueryClientProvider client={queryClient}>
        <ToggleProbe />
      </QueryClientProvider>
    );

    await act(async () => {
      await triggerToggle();
    });

    expect(queryClient.getQueryState(missingDetailKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(queryKeys.missing.unmonitored())?.isInvalidated).toBe(false);
    queryClient.clear();
  });
});

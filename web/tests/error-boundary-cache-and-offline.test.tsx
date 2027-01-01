import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { AppErrorBoundary } from '../src/components/AppErrorBoundary';
import { AuthProvider } from '../src/context/AuthContext';
import { DownloadsProvider } from '../src/context/DownloadsContext';
import { PlayerProvider } from '../src/context/PlayerContext';
import { api } from '../src/lib/api';
import { authApi } from '../src/lib/api/auth';
import {
  clearSessionDetailCache,
  readSessionDetail,
  writeSessionDetail,
} from '../src/lib/detail-session-cache';
import { getNativeOfflineBookDetail } from '../src/lib/native-bridge';
import {
  appQueryClient,
  clearAppQueryCache,
  createAppQueryClient,
  invalidateProgressQueries,
} from '../src/lib/query-client';
import { queryKeys } from '../src/lib/query-keys';
import { createMemoizedLoader } from '../src/lib/route-preload';
import { BookDetailPage } from '../src/pages/BookDetailPage';
import { MissingSeriesDetailPage } from '../src/pages/MissingSeriesDetailPage';
import type { BookDetail, User } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const initialDom = setupDomEnvironment();
const { act, cleanup, fireEvent, render, waitFor } = await import('@testing-library/react');
initialDom.cleanup();

const ADMIN_USER: User = {
  id: 'admin-1',
  username: 'admin',
  role: 'admin',
  isActive: true,
  createdAt: '2026-01-01T00:00:00Z',
  permissions: {
    canAccessAllLibraries: true,
    canDownload: true,
    canAccessExplicit: true,
    allowedLibraryIds: [],
  },
};

function makeBookDetail(id: string, title: string, activeVersionId = 'ver-primary'): BookDetail {
  return {
    id,
    libraryId: 'lib-1',
    title,
    subtitle: null,
    author: 'Test Author',
    authors: [{ id: 'auth-1', name: 'Test Author' }],
    narrator: null,
    narrators: [],
    series: null,
    seriesIndex: null,
    seriesList: [],
    description: null,
    publisher: null,
    publishedYear: null,
    publishedDate: null,
    language: null,
    isbn: null,
    asin: null,
    genres: [],
    tags: [],
    rating: null,
    ratingCount: null,
    ratingSource: null,
    userRating: null,
    userReview: null,
    explicit: false,
    abridged: false,
    durationSec: 3600,
    sizeBytes: 1024,
    chapterCount: 0,
    audioCodec: 'aac',
    isSingleFile: true,
    hasCover: false,
    coverUrl: null,
    loudness: null,
    isMatched: false,
    matchedSource: null,
    matchedMethod: null,
    matchedAt: null,
    isOrganized: null,
    organizedAt: null,
    fileMetadataSynced: null,
    fileMetadataDiffCount: null,
    missingAt: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    progress: null,
    folderId: 'folder-1',
    folderFullPath: '/books',
    relativePath: title,
    fullPath: `/books/${title}`,
    pathKind: 'file',
    activeVersionId,
    versions: [
      {
        id: 'ver-primary',
        bookId: id,
        label: 'Primary M4B',
        format: 'm4b',
        codec: 'aac',
        bitrate: 128000,
        mono: false,
        trackCount: 1,
        durationSec: 3600,
        totalSizeBytes: 1024,
        isPrimary: true,
        createdFrom: 'scan',
        sourceVersionId: null,
        storageSubdir: null,
        trashedAt: null,
        trashedByUserId: null,
        trashedRecycleDir: null,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
      {
        id: 'ver-alt',
        bookId: id,
        label: 'Alternate MP3',
        format: 'mp3',
        codec: 'mp3',
        bitrate: 64000,
        mono: true,
        trackCount: 1,
        durationSec: 3600,
        totalSizeBytes: 512,
        isPrimary: false,
        createdFrom: 'convert',
        sourceVersionId: 'ver-primary',
        storageSubdir: null,
        trashedAt: null,
        trashedByUserId: null,
        trashedRecycleDir: null,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
    ],
    tracks: [
      {
        id: `${id}-t1`,
        bookId: id,
        trackIndex: 0,
        discNumber: null,
        trackNumber: 1,
        title: 'Part 1',
        relativePath: `${title}/primary.m4b`,
        fullPath: `/books/${title}/primary.m4b`,
        durationSec: 3600,
        sizeBytes: 1024,
        mimeType: 'audio/mp4',
        codec: 'aac',
        bitrate: 128000,
        sampleRate: 44100,
        channels: 2,
        fingerprint: 'fp-1',
        filename: 'primary.m4b',
        streamUrl: `/api/books/${id}/stream/${id}-t1`,
        downloadUrl: `/api/books/${id}/download/${id}-t1`,
      },
    ],
    chapters: [],
    bookmarks: [],
    ebooks: [],
  };
}

describe('error boundary, progress cache invalidation, and offline detail', () => {
  let dom: DomTestEnvironment;
  const spies: Array<{ mockRestore: () => void }> = [];

  beforeEach(() => {
    dom = setupDomEnvironment();
    localStorage.clear();
    clearAppQueryCache();
    clearSessionDetailCache();
    spies.push(
      spyOn(authApi, 'me').mockResolvedValue({ user: ADMIN_USER, sessionId: 'sess-admin-1' }),
      spyOn(api, 'getUnmonitoredMissingBooks').mockResolvedValue({ items: [], keys: [] }),
      spyOn(api, 'getPreferences').mockResolvedValue({} as never)
    );
  });

  afterEach(async () => {
    for (const s of spies.splice(0)) s.mockRestore();
    delete (window as unknown as Record<string, unknown>).AudiobookNative;
    await act(async () => {
      cleanup();
    });
    clearAppQueryCache();
    clearSessionDetailCache();
    dom.cleanup();
  });

  it('AppErrorBoundary with fallback and suppressReload isolates lazy chunk errors without crashing siblings', () => {
    const consoleErr = spyOn(console, 'error').mockImplementation(() => {});
    spies.push(consoleErr);

    function BrokenChunk(): never {
      const err = new Error('Failed to fetch dynamically imported module');
      err.name = 'ChunkLoadError';
      throw err;
    }

    const { getByText } = render(
      <div>
        <span>Active Audio Player</span>
        <AppErrorBoundary resetKey="aux-modal" fallback={null} suppressReload>
          <BrokenChunk />
        </AppErrorBoundary>
      </div>
    );

    expect(getByText('Active Audio Player')).toBeTruthy();
  });

  it('invalidateProgressQueries with refetchType=none & clearSessionCache=false marks stale without refetching active queries or wiping sessionStorage', async () => {
    writeSessionDetail('book:book-1', { id: 'book-1', title: 'Cached Book' });
    let fetchCount = 0;
    const queryKey = queryKeys.books.detail('book-1');
    await appQueryClient.fetchQuery({
      queryKey,
      queryFn: async () => {
        fetchCount++;
        return { id: 'book-1', title: 'Fetched Book' };
      },
    });
    expect(fetchCount).toBe(1);

    invalidateProgressQueries(['book-1'], {
      refetchType: 'none',
      clearSessionCache: false,
    });

    expect(appQueryClient.getQueryState(queryKey)?.isInvalidated).toBe(true);
    expect(fetchCount).toBe(1);
    expect(readSessionDetail('book:book-1')).toEqual({ id: 'book-1', title: 'Cached Book' });
  });

  it('MissingSeriesDetailPage handles literal % in seriesName without crashing via double decodeURIComponent', async () => {
    const queryClient = createAppQueryClient();
    spies.push(
      spyOn(api, 'getMissingSeriesDetail').mockResolvedValue({
        seriesName: '100% Pure',
        authorName: 'Percent Author',
        region: 'us',
        trackedSeriesId: null,
        ownedSeriesId: null,
        books: [],
      } as never)
    );

    const { findByRole } = render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <MemoryRouter initialEntries={[`/missing-series/${encodeURIComponent('100% Pure')}`]}>
            <Routes>
              <Route
                path="/missing-series/:seriesName"
                element={
                  <MissingSeriesDetailPage
                    activeLibraryId="lib-1"
                    libraries={[]}
                    onEntityUpdated={() => {}}
                  />
                }
              />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>
    );

    await findByRole('heading', { name: '100% Pure' });
    queryClient.clear();
  });

  it('createMemoizedLoader with timeoutMs=0 clears rejected promises so subsequent calls recover', async () => {
    let attempts = 0;
    const loader = createMemoizedLoader(async () => {
      attempts++;
      if (attempts === 1) throw new Error('503 Offline');
      return { ok: true };
    }, 0);

    await expect(loader()).rejects.toThrow('503 Offline');
    await expect(loader()).resolves.toEqual({ ok: true });
    expect(attempts).toBe(2);
  });

  it('normalizeNativeOfflineBookDetail preserves activeVersionId and versions', () => {
    const sample = makeBookDetail('book-native-1', 'Native Book', 'ver-alt');
    (window as unknown as Record<string, unknown>).AudiobookNative = {
      isAndroid: () => true,
      getDownloadedBookJson: () => JSON.stringify(sample),
    };

    const parsed = getNativeOfflineBookDetail('book-native-1');
    expect(parsed?.activeVersionId).toBe('ver-alt');
    expect(parsed?.versions).toHaveLength(2);
    expect(parsed?.versions?.[1]?.id).toBe('ver-alt');
  });

  it('BookDetailPage resets selectedVersionId synchronously when switching to another book', async () => {
    const queryClient = createAppQueryClient();
    const calls: Array<{ id: string; versionId?: string }> = [];
    spies.push(
      spyOn(api, 'getBook').mockImplementation(async (id: string, versionId?: string) => {
        calls.push({ id, versionId });
        return makeBookDetail(
          id,
          id === 'book-a' ? 'Book Alpha' : 'Book Beta',
          versionId ?? 'ver-primary'
        );
      }),
      spyOn(api, 'getEmbedStatus').mockResolvedValue({ job: null } as never),
      spyOn(api, 'getBookHistory').mockResolvedValue({ entries: [], total: 0 } as never)
    );

    let navTo!: ReturnType<typeof useNavigate>;
    function NavHelper() {
      navTo = useNavigate();
      return null;
    }

    const { getByRole, findByRole } = render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <PlayerProvider>
            <DownloadsProvider>
              <MemoryRouter initialEntries={['/books/book-a']}>
                <NavHelper />
                <Routes>
                  <Route
                    path="/books/:id"
                    element={
                      <BookDetailPage
                        activeLibraryId="lib-1"
                        libraries={[]}
                        coverVersions={{}}
                        refreshKey={0}
                        embedJobs={{}}
                        onEmbedJobUpdate={() => {}}
                        onProgressChanged={() => {}}
                        onBookUpdated={() => {}}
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

    await findByRole('heading', { name: 'Book Alpha' });

    // Open Audio Versions accordion and select alternate version on Book A
    fireEvent.click(getByRole('button', { name: /audio versions/i }));
    const altVersionBtn = getByRole('button', { name: /alternate mp3/i });
    fireEvent.click(altVersionBtn);
    await waitFor(() => {
      expect(calls.some((c) => c.id === 'book-a' && c.versionId === 'ver-alt')).toBe(true);
    });

    calls.length = 0;
    await act(async () => {
      await navTo('/books/book-b');
    });
    await findByRole('heading', { name: 'Book Beta' });

    // Book B must NEVER have been queried with Book A's `ver-alt`
    expect(calls.some((c) => c.id === 'book-b' && c.versionId === 'ver-alt')).toBe(false);
    expect(calls.some((c) => c.id === 'book-b' && c.versionId === undefined)).toBe(true);
    queryClient.clear();
  });

  it('BookDetailPage falls back to getNativeOfflineBookDetail on Android and skips download reconciliation on alternate versions', async () => {
    const queryClient = createAppQueryClient();
    const offlineBook = makeBookDetail('book-offline', 'Offline Native Book', 'ver-primary');
    (window as unknown as Record<string, unknown>).AudiobookNative = {
      isAndroid: () => true,
      getDownloadedBookJson: (id: string) =>
        id === 'book-offline' ? JSON.stringify(offlineBook) : null,
      getDownloadsJson: () => JSON.stringify({ items: [], pendingSyncCount: 0 }),
      requestStateSync: () => {},
    };
    spies.push(
      spyOn(api, 'getBook').mockRejectedValue(new Error('Network offline')),
      spyOn(api, 'getEmbedStatus').mockResolvedValue({ job: null } as never),
      spyOn(api, 'getBookHistory').mockResolvedValue({ entries: [], total: 0 } as never)
    );

    const { findByRole, unmount } = render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <PlayerProvider>
            <DownloadsProvider>
              <MemoryRouter initialEntries={['/books/book-offline']}>
                <Routes>
                  <Route
                    path="/books/:id"
                    element={
                      <BookDetailPage
                        activeLibraryId="lib-1"
                        libraries={[]}
                        coverVersions={{}}
                        refreshKey={0}
                        embedJobs={{}}
                        onEmbedJobUpdate={() => {}}
                        onProgressChanged={() => {}}
                        onBookUpdated={() => {}}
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

    await findByRole('heading', { name: 'Offline Native Book' });
    unmount();
    queryClient.clear();

    // Alternate version selection must not invoke reconcileWithBookDetail
    const queryClient2 = createAppQueryClient();
    for (const s of spies.splice(0)) s.mockRestore();
    delete (window as unknown as Record<string, unknown>).AudiobookNative;
    spies.push(
      spyOn(authApi, 'me').mockResolvedValue({ user: ADMIN_USER, sessionId: 'sess-admin-1' }),
      spyOn(api, 'getUnmonitoredMissingBooks').mockResolvedValue({ items: [], keys: [] }),
      spyOn(api, 'getPreferences').mockResolvedValue({} as never),
      spyOn(api, 'getBook').mockImplementation(async (id: string, versionId?: string) =>
        makeBookDetail(id, 'Versioned Book', versionId ?? 'ver-primary')
      ),
      spyOn(api, 'getEmbedStatus').mockResolvedValue({ job: null } as never),
      spyOn(api, 'getBookHistory').mockResolvedValue({ entries: [], total: 0 } as never)
    );
    const { useDownloadsStore } = await import('../src/stores/downloads-store');
    const reconcileSpy = spyOn(useDownloadsStore.getState(), 'reconcileWithBookDetail');
    spies.push(reconcileSpy);

    const view2 = render(
      <QueryClientProvider client={queryClient2}>
        <AuthProvider>
          <PlayerProvider>
            <DownloadsProvider>
              <MemoryRouter initialEntries={['/books/book-v']}>
                <Routes>
                  <Route
                    path="/books/:id"
                    element={
                      <BookDetailPage
                        activeLibraryId="lib-1"
                        libraries={[]}
                        coverVersions={{}}
                        refreshKey={0}
                        embedJobs={{}}
                        onEmbedJobUpdate={() => {}}
                        onProgressChanged={() => {}}
                        onBookUpdated={() => {}}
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

    await view2.findByRole('heading', { name: 'Versioned Book' });
    const countAfterInitial = reconcileSpy.mock.calls.length;
    fireEvent.click(view2.getByRole('button', { name: /audio versions/i }));
    fireEvent.click(view2.getByRole('button', { name: /alternate mp3/i }));
    await waitFor(() => {
      expect(view2.queryByRole('button', { name: /alternate mp3/i })).toBeTruthy();
    });
    expect(reconcileSpy.mock.calls.length).toBe(countAfterInitial);
    queryClient2.clear();
  });
});

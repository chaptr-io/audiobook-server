import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { AuthProvider, OFFLINE_OWNER_USER_ID_KEY, useAuth } from '../src/context/AuthContext';
import { readCachedHomeCollections, writeCachedHomeCollections } from '../src/lib/home-cache';
import { readCachedLibraries, writeCachedLibraries } from '../src/lib/library-cache';
import { readCachedPlayerStandby, writeCachedPlayerStandby } from '../src/lib/player-standby-cache';
import { appQueryClient } from '../src/lib/query-client';
import { queryKeys } from '../src/lib/query-keys';
import type { BookDetail, User } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const DEFAULT_PERMISSIONS = {
  canAccessAllLibraries: true,
  canDownload: true,
  canAccessExplicit: true,
  allowedLibraryIds: [] as string[],
};

const USER_A: User = {
  id: 'user-a',
  username: 'alice',
  role: 'user',
  permissions: DEFAULT_PERMISSIONS,
  isActive: true,
  createdAt: '2026-01-01T00:00:00Z',
};

const USER_B: User = {
  id: 'user-b',
  username: 'bob',
  role: 'user',
  permissions: DEFAULT_PERMISSIONS,
  isActive: true,
  createdAt: '2026-01-01T00:00:00Z',
};

const SAMPLE_BOOK_DETAIL: BookDetail = {
  id: 'book-1',
  libraryId: 'lib-1',
  title: 'Test Book',
  subtitle: null,
  author: 'Author',
  authors: [],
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
  durationSec: 600,
  sizeBytes: 1000,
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
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  progress: null,
  folderId: 'folder-1',
  folderFullPath: '/books',
  relativePath: 'Test Book',
  fullPath: '/books/Test Book',
  pathKind: 'file',
  tracks: [
    {
      id: 'track-1',
      bookId: 'book-1',
      trackIndex: 0,
      discNumber: null,
      trackNumber: 1,
      title: 'Track 1',
      relativePath: 'Test Book/track1.m4b',
      fullPath: '/books/Test Book/track1.m4b',
      durationSec: 600,
      sizeBytes: 1000,
      mimeType: 'audio/mp4',
      codec: 'aac',
      bitrate: 128000,
      sampleRate: 44100,
      channels: 2,
      fingerprint: 'fp-track-1',
      filename: 'track1.m4b',
      streamUrl: '/api/books/book-1/stream/track-1',
      downloadUrl: '/api/books/book-1/download/track-1',
    },
  ],
  chapters: [],
  bookmarks: [],
  ebooks: [],
};

function AuthProbe({ onReady }: { onReady?: (auth: ReturnType<typeof useAuth>) => void }) {
  const auth = useAuth();
  onReady?.(auth);
  return (
    <div>
      <span data-testid="loading">{String(auth.loading)}</span>
      <span data-testid="user">{auth.user ? auth.user.username : 'none'}</span>
      <span data-testid="offline">{String(auth.isOfflineAuth)}</span>
    </div>
  );
}

function seedUserCaches() {
  appQueryClient.setQueryData(queryKeys.books.detail('book-1'), SAMPLE_BOOK_DETAIL);
  writeCachedLibraries([
    {
      id: 'lib-1',
      name: 'Main',
      icon: 'headphones',
      usePathFallback: false,
      organization: {
        seriesFolderTemplate: '{author}/{series}/{title}',
        standaloneFolderTemplate: '{author}/{title}',
        renameAudioFiles: false,
        singleFileTemplate: '{title}',
        multiFileTemplate: '{trackNumber} - {title}',
        bookNumberPadding: 'auto',
        groupMultiAuthorSeries: false,
        cleanEmptyFolders: false,
      },
      displayOrder: 0,
      bookCount: 1,
      isScanning: false,
      folders: [
        {
          id: 'folder-1',
          fullPath: '/books',
          clientPath: null,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ]);
  writeCachedHomeCollections([
    {
      id: 'col-1',
      userId: USER_A.id,
      ownerUsername: USER_A.username,
      name: 'Favorites',
      description: null,
      isShared: false,
      isSmart: false,
      smartRules: null,
      canEdit: true,
      bookCount: 1,
      bookIds: ['book-1'],
      previewCoverUrls: [],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ]);
  writeCachedPlayerStandby({
    book: SAMPLE_BOOK_DETAIL,
    trackIndex: 0,
    currentTime: 42,
    duration: 600,
  });
}

describe('AuthProvider (DOM behavioral tests)', () => {
  let dom: DomTestEnvironment;
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    dom = setupDomEnvironment();
    appQueryClient.clear();
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })) as unknown as typeof fetch;
  });

  afterEach(async () => {
    await act(async () => {
      cleanup();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    appQueryClient.clear();
    globalThis.fetch = origFetch;
    dom.cleanup();
  });

  it('resolves unauthenticated state cleanly when /api/auth/me returns 401', async () => {
    const { getByTestId } = render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('loading').textContent).toBe('false');
    });
    expect(getByTestId('user').textContent).toBe('none');
    expect(getByTestId('offline').textContent).toBe('false');
  });

  it('clears User A caches before activating User B after session expiry, but preserves them when User A re-logs in', async () => {
    let loginUser: User = USER_A;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/auth/login')) {
        return new Response(
          JSON.stringify({
            user: loginUser,
            sessionId: `sess-${loginUser.id}`,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    // Simulate User A having an expired session with preserved offline caches & owner marker
    localStorage.setItem(OFFLINE_OWNER_USER_ID_KEY, USER_A.id);
    seedUserCaches();

    let latestAuth: ReturnType<typeof useAuth> | null = null;
    const { getByTestId } = render(
      <AuthProvider>
        <AuthProbe
          onReady={(auth) => {
            latestAuth = auth;
          }}
        />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('loading').textContent).toBe('false');
    });

    // 1. User A re-logs in -> offline caches must be preserved
    loginUser = USER_A;
    await act(async () => {
      await latestAuth!.login('alice', 'secret');
    });
    expect(getByTestId('user').textContent).toBe('alice');
    expect(localStorage.getItem(OFFLINE_OWNER_USER_ID_KEY)).toBe(USER_A.id);
    expect(appQueryClient.getQueryData(queryKeys.books.detail('book-1'))).toBeDefined();
    expect(readCachedLibraries()).toHaveLength(1);
    expect(readCachedHomeCollections()).toHaveLength(1);
    expect(readCachedPlayerStandby()?.book.id).toBe('book-1');

    // 2. Simulate User A session expiring (cached auth cleared, owner preserved, caches preserved)
    // and then User B logging in -> all User A caches must be cleared before User B activates
    loginUser = USER_B;
    await act(async () => {
      await latestAuth!.login('bob', 'secret');
    });
    expect(getByTestId('user').textContent).toBe('bob');
    expect(localStorage.getItem(OFFLINE_OWNER_USER_ID_KEY)).toBe(USER_B.id);
    expect(appQueryClient.getQueryData(queryKeys.books.detail('book-1'))).toBeUndefined();
    expect(readCachedLibraries()).toHaveLength(0);
    expect(readCachedHomeCollections()).toHaveLength(0);
    expect(readCachedPlayerStandby()).toBeNull();
  });

  it('ignores stale hydrate() / refreshUser() api.me() resolutions after logout()', async () => {
    let resolveMe!: (res: Response) => void;
    let meCalls = 0;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/auth/me')) {
        meCalls += 1;
        return new Promise<Response>((resolve) => {
          resolveMe = resolve;
        });
      }
      if (url.endsWith('/api/auth/logout')) {
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    }) as unknown as typeof fetch;

    let latestAuth: ReturnType<typeof useAuth> | null = null;
    const { getByTestId } = render(
      <AuthProvider>
        <AuthProbe
          onReady={(auth) => {
            latestAuth = auth;
          }}
        />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(meCalls).toBe(1);
    });

    // User logs out while initial hydrate() /api/auth/me is still in flight
    await act(async () => {
      await latestAuth!.logout();
    });

    // Stale /api/auth/me resolves with USER_A after logout
    await act(async () => {
      resolveMe(
        new Response(JSON.stringify({ user: USER_A, sessionId: 'sess-a' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
      await Promise.resolve();
    });

    expect(getByTestId('user').textContent).toBe('none');

    // Now start refreshUser() and call logout() before it resolves
    let refreshPromise!: Promise<void>;
    await act(async () => {
      refreshPromise = latestAuth!.refreshUser();
      await waitFor(() => {
        expect(meCalls).toBe(2);
      });
      await latestAuth!.logout();
      resolveMe(
        new Response(JSON.stringify({ user: USER_A, sessionId: 'sess-a-2' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
      await refreshPromise;
    });

    expect(getByTestId('user').textContent).toBe('none');
  });

  it('does not invoke onBeforeReload when addAccount fails', async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/auth/login')) {
        return new Response(JSON.stringify({ error: 'Invalid credentials' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    let latestAuth: ReturnType<typeof useAuth> | null = null;
    const { getByTestId } = render(
      <AuthProvider>
        <AuthProbe
          onReady={(auth) => {
            latestAuth = auth;
          }}
        />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('loading').textContent).toBe('false');
    });

    let beforeReloadCalls = 0;
    let caughtError: unknown = null;
    await act(async () => {
      try {
        await latestAuth!.addAccount('alice', 'wrong-password', 'Browser', {
          onBeforeReload: () => {
            beforeReloadCalls += 1;
          },
        });
      } catch (err) {
        caughtError = err;
      }
    });

    expect(caughtError).not.toBeNull();
    expect(beforeReloadCalls).toBe(0);
  });
});

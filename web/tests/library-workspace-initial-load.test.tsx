import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { StrictMode, useRef } from 'react';
import type { NavigateFunction } from 'react-router-dom';
import type { usePlayerState } from '../src/context/PlayerContext';
import {
  useLibraryWorkspaceData,
  type WorkspaceExternalBridge,
} from '../src/hooks/useLibraryWorkspaceData';
import { booksApi } from '../src/lib/api/books';
import { browseApi } from '../src/lib/api/browse';
import { librariesApi } from '../src/lib/api/libraries';
import { scansApi } from '../src/lib/api/scans';
import * as eventsModule from '../src/lib/events';
import * as librarySnapshotIdb from '../src/lib/library-snapshot-idb';
import { clearAppQueryCache } from '../src/lib/query-client';
import type { BookSummary, LibrarySummary, SeriesSummary } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeBridge(): WorkspaceExternalBridge {
  return {
    hasScanningLibraries: () => false,
    upsertEmbedJob: () => {},
    refreshRunningEmbedJobs: () => {},
    syncServerBatchJobs: () => {},
    refreshRunningScans: () => {},
    handleScanProgressEvent: () => {},
    handleBatchProgressEvent: () => {},
    handleBatchJobsDismissedEvent: () => {},
    refreshAndroidApk: () => {},
    applyAndroidApkUpdate: () => {},
    refreshWebVersion: () => {},
    refreshInboxCount: () => {},
  };
}

function makePlayer(): ReturnType<typeof usePlayerState> {
  return {
    book: null,
    updateActiveBookMetadata: () => {},
    subscribeProgress: () => () => {},
    applyRemoteProgress: () => {},
  } as unknown as ReturnType<typeof usePlayerState>;
}

const noopNavigate = (() => {}) as unknown as NavigateFunction;
const noopAsync = async () => {};

function WorkspaceProbe({ pathname, isAdmin = false }: { pathname: string; isAdmin?: boolean }) {
  const bridgeRef = useRef<WorkspaceExternalBridge>(makeBridge());
  const playerRef = useRef(makePlayer());
  const data = useLibraryWorkspaceData({
    isAdmin,
    sessionId: null,
    pathname,
    locationState: null,
    navigate: noopNavigate,
    player: playerRef.current,
    logout: noopAsync,
    refreshUser: noopAsync,
    bridgeRef,
  });

  return (
    <div>
      <span data-testid="loading">{String(data.loading)}</span>
      <span data-testid="full">{String(data.hasFullLibraryData)}</span>
      <span data-testid="libraries-loaded">{String(data.librariesLoaded)}</span>
      <span data-testid="books-count">{String(data.books.length)}</span>
      <span data-testid="first-book-title">{data.books[0]?.title ?? ''}</span>
      <span data-testid="first-book-org">{String(data.books[0]?.isOrganized ?? null)}</span>
    </div>
  );
}

describe('useLibraryWorkspaceData initial load', () => {
  let dom: DomTestEnvironment;
  const spies: Array<{ mockRestore: () => void }> = [];

  beforeEach(() => {
    dom = setupDomEnvironment();
    localStorage.clear();
    clearAppQueryCache();
    spies.push(spyOn(eventsModule, 'subscribeServerEvents').mockImplementation(() => () => {}));
  });

  afterEach(() => {
    for (const spy of spies.splice(0)) {
      spy.mockRestore();
    }
    cleanup();
    clearAppQueryCache();
    dom.cleanup();
  });

  it('does not abort and restart books/series loading when listLibraries resolves for a known URL library', async () => {
    const librariesDeferred = createDeferred<{ items: LibrarySummary[] }>();
    const booksDeferred = createDeferred<{ total: number; items: [] }>();
    const seriesDeferred = createDeferred<{ items: [] }>();
    const bookSignals: Array<AbortSignal | undefined> = [];
    const seriesSignals: Array<AbortSignal | undefined> = [];

    const listLibrariesSpy = spyOn(librariesApi, 'listLibraries').mockImplementation(
      () => librariesDeferred.promise
    );
    const listAllBooksSpy = spyOn(booksApi, 'listAllBooks').mockImplementation(
      (_params, signal) => {
        bookSignals.push(signal);
        return booksDeferred.promise;
      }
    );
    const listSeriesSpy = spyOn(browseApi, 'listSeries').mockImplementation(
      (_search, _libId, signal) => {
        seriesSignals.push(signal);
        return seriesDeferred.promise;
      }
    );
    const listAuthorsSpy = spyOn(browseApi, 'listAuthors').mockResolvedValue({ items: [] });
    const listNarratorsSpy = spyOn(browseApi, 'listNarrators').mockResolvedValue({ items: [] });
    const listTrackedBooksSpy = spyOn(browseApi, 'listTrackedBooks').mockResolvedValue({
      items: [],
    });
    spies.push(
      listLibrariesSpy,
      listAllBooksSpy,
      listSeriesSpy,
      listAuthorsSpy,
      listNarratorsSpy,
      listTrackedBooksSpy
    );

    const { getByTestId } = render(<WorkspaceProbe pathname="/library/lib-1/books" />);

    await waitFor(() => {
      expect(listAllBooksSpy).toHaveBeenCalledTimes(1);
      expect(listSeriesSpy).toHaveBeenCalledTimes(1);
    });

    // Resolving GET /api/libraries flips librariesLoaded false -> true while books/series are in flight.
    await act(async () => {
      librariesDeferred.resolve({
        items: [
          {
            id: 'lib-1',
            name: 'litrpg',
            icon: 'sword',
            bookCount: 300,
          } as unknown as LibrarySummary,
        ],
      });
      await librariesDeferred.promise;
    });

    await waitFor(() => {
      expect(getByTestId('libraries-loaded').textContent).toBe('true');
    });

    // The in-flight books and series requests must NOT have been aborted or restarted.
    expect(listAllBooksSpy).toHaveBeenCalledTimes(1);
    expect(listSeriesSpy).toHaveBeenCalledTimes(1);
    expect(bookSignals[0]?.aborted).toBe(false);
    expect(seriesSignals[0]?.aborted).toBe(false);

    await act(async () => {
      booksDeferred.resolve({ total: 0, items: [] });
      seriesDeferred.resolve({ items: [] });
      await Promise.all([booksDeferred.promise, seriesDeferred.promise]);
    });

    await waitFor(() => {
      expect(getByTestId('full').textContent).toBe('true');
      expect(getByTestId('loading').textContent).toBe('false');
    });
  });

  it('clears loading state on cold visit to / when server has no libraries', async () => {
    const librariesDeferred = createDeferred<{ items: LibrarySummary[] }>();

    const listLibrariesSpy = spyOn(librariesApi, 'listLibraries').mockImplementation(
      () => librariesDeferred.promise
    );
    const listAllBooksSpy = spyOn(booksApi, 'listAllBooks').mockResolvedValue({
      total: 0,
      items: [],
    });
    const listSeriesSpy = spyOn(browseApi, 'listSeries').mockResolvedValue({ items: [] });
    spies.push(listLibrariesSpy, listAllBooksSpy, listSeriesSpy);

    const { getByTestId } = render(<WorkspaceProbe pathname="/" />);

    expect(getByTestId('loading').textContent).toBe('true');
    expect(listAllBooksSpy).toHaveBeenCalledTimes(0);

    await act(async () => {
      librariesDeferred.resolve({ items: [] });
      await librariesDeferred.promise;
    });

    await waitFor(() => {
      expect(getByTestId('libraries-loaded').textContent).toBe('true');
      expect(getByTestId('loading').textContent).toBe('false');
    });
    expect(listAllBooksSpy).toHaveBeenCalledTimes(0);
  });

  it('hydrates full library data from IndexedDB snapshot before network requests finish', async () => {
    const idbDeferred = createDeferred<librarySnapshotIdb.FullLibrarySnapshotRecord | null>();
    const booksDeferred = createDeferred<{ total: number; items: BookSummary[] }>();
    const seriesDeferred = createDeferred<{ items: SeriesSummary[] }>();

    const readIdbSpy = spyOn(
      librarySnapshotIdb,
      'readCachedFullLibrarySnapshot'
    ).mockImplementation(() => idbDeferred.promise);
    const writeIdbSpy = spyOn(
      librarySnapshotIdb,
      'writeCachedFullLibrarySnapshot'
    ).mockResolvedValue(true);
    const listLibrariesSpy = spyOn(librariesApi, 'listLibraries').mockResolvedValue({
      items: [{ id: 'lib-1', name: 'litrpg' } as unknown as LibrarySummary],
    });
    const listAllBooksSpy = spyOn(booksApi, 'listAllBooks').mockImplementation(
      () => booksDeferred.promise
    );
    const listSeriesSpy = spyOn(browseApi, 'listSeries').mockImplementation(
      () => seriesDeferred.promise
    );
    const listAuthorsSpy = spyOn(browseApi, 'listAuthors').mockResolvedValue({ items: [] });
    const listNarratorsSpy = spyOn(browseApi, 'listNarrators').mockResolvedValue({ items: [] });
    const listTrackedBooksSpy = spyOn(browseApi, 'listTrackedBooks').mockResolvedValue({
      items: [],
    });
    spies.push(
      readIdbSpy,
      writeIdbSpy,
      listLibrariesSpy,
      listAllBooksSpy,
      listSeriesSpy,
      listAuthorsSpy,
      listNarratorsSpy,
      listTrackedBooksSpy
    );

    const { getByTestId } = render(<WorkspaceProbe pathname="/library/lib-1/books" />);

    expect(getByTestId('full').textContent).toBe('false');
    expect(getByTestId('loading').textContent).toBe('true');

    // IndexedDB resolves first while network requests are still pending.
    await act(async () => {
      idbDeferred.resolve({
        libraryId: 'lib-1',
        books: [{ id: 'b1', title: 'Cached Book' } as unknown as BookSummary],
        seriesList: [],
        savedAt: Date.now(),
      });
      await idbDeferred.promise;
    });

    await waitFor(() => {
      expect(getByTestId('full').textContent).toBe('true');
      expect(getByTestId('loading').textContent).toBe('false');
      expect(getByTestId('first-book-title').textContent).toBe('Cached Book');
    });

    // Fresh network response replaces cached data seamlessly.
    await act(async () => {
      booksDeferred.resolve({
        total: 2,
        items: [
          { id: 'b1', title: 'Fresh Book' } as unknown as BookSummary,
          { id: 'b2', title: 'Second Book' } as unknown as BookSummary,
        ],
      });
      seriesDeferred.resolve({ items: [] });
      await Promise.all([booksDeferred.promise, seriesDeferred.promise]);
    });

    await waitFor(() => {
      expect(getByTestId('books-count').textContent).toBe('2');
      expect(getByTestId('first-book-title').textContent).toBe('Fresh Book');
    });
  });

  it('does not overwrite fresh network data when IndexedDB snapshot resolves late', async () => {
    const idbDeferred = createDeferred<librarySnapshotIdb.FullLibrarySnapshotRecord | null>();
    const booksDeferred = createDeferred<{ total: number; items: BookSummary[] }>();
    const seriesDeferred = createDeferred<{ items: SeriesSummary[] }>();

    const readIdbSpy = spyOn(
      librarySnapshotIdb,
      'readCachedFullLibrarySnapshot'
    ).mockImplementation(() => idbDeferred.promise);
    const writeIdbSpy = spyOn(
      librarySnapshotIdb,
      'writeCachedFullLibrarySnapshot'
    ).mockResolvedValue(true);
    const listLibrariesSpy = spyOn(librariesApi, 'listLibraries').mockResolvedValue({
      items: [{ id: 'lib-1', name: 'litrpg' } as unknown as LibrarySummary],
    });
    const listAllBooksSpy = spyOn(booksApi, 'listAllBooks').mockImplementation(
      () => booksDeferred.promise
    );
    const listSeriesSpy = spyOn(browseApi, 'listSeries').mockImplementation(
      () => seriesDeferred.promise
    );
    const listAuthorsSpy = spyOn(browseApi, 'listAuthors').mockResolvedValue({ items: [] });
    const listNarratorsSpy = spyOn(browseApi, 'listNarrators').mockResolvedValue({ items: [] });
    const listTrackedBooksSpy = spyOn(browseApi, 'listTrackedBooks').mockResolvedValue({
      items: [],
    });
    spies.push(
      readIdbSpy,
      writeIdbSpy,
      listLibrariesSpy,
      listAllBooksSpy,
      listSeriesSpy,
      listAuthorsSpy,
      listNarratorsSpy,
      listTrackedBooksSpy
    );

    const { getByTestId } = render(<WorkspaceProbe pathname="/library/lib-1/books" />);

    // Network finishes first.
    await act(async () => {
      booksDeferred.resolve({
        total: 1,
        items: [{ id: 'b1', title: 'Fresh Network Book' } as unknown as BookSummary],
      });
      seriesDeferred.resolve({ items: [] });
      await Promise.all([booksDeferred.promise, seriesDeferred.promise]);
    });

    await waitFor(() => {
      expect(getByTestId('first-book-title').textContent).toBe('Fresh Network Book');
    });

    // Late IndexedDB snapshot must be ignored.
    await act(async () => {
      idbDeferred.resolve({
        libraryId: 'lib-1',
        books: [{ id: 'b-old', title: 'Stale Cached Book' } as unknown as BookSummary],
        seriesList: [],
        savedAt: Date.now() - 60_000,
      });
      await idbDeferred.promise;
    });

    expect(getByTestId('first-book-title').textContent).toBe('Fresh Network Book');
    expect(getByTestId('books-count').textContent).toBe('1');
  });

  it('loads books, series, and admin orgStatus under React StrictMode without abort-poisoning fetchQuery', async () => {
    const withAbort = <T,>(
      deferred: ReturnType<typeof createDeferred<T>>,
      signal?: AbortSignal
    ): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const onAbort = () => reject(new DOMException('The operation was aborted.', 'AbortError'));
        if (signal?.aborted) {
          onAbort();
          return;
        }
        signal?.addEventListener('abort', onAbort, { once: true });
        deferred.promise.then(
          (val) => {
            signal?.removeEventListener('abort', onAbort);
            resolve(val);
          },
          (err) => {
            signal?.removeEventListener('abort', onAbort);
            reject(err);
          }
        );
      });

    const booksDeferred = createDeferred<{ total: number; items: BookSummary[] }>();
    const seriesDeferred = createDeferred<{ items: SeriesSummary[] }>();
    const orgStatusDeferred = createDeferred<{ statuses: Record<string, boolean> }>();

    spies.push(
      spyOn(librarySnapshotIdb, 'readCachedFullLibrarySnapshot').mockResolvedValue(null),
      spyOn(librariesApi, 'listLibraries').mockResolvedValue({
        items: [
          {
            id: 'lib-strict',
            name: 'fantasy',
            icon: 'sword',
            bookCount: 1,
          } as unknown as LibrarySummary,
        ],
      }),
      spyOn(booksApi, 'listAllBooks').mockImplementation((_params, signal) =>
        withAbort(booksDeferred, signal)
      ),
      spyOn(browseApi, 'listSeries').mockImplementation((_search, _libId, signal) =>
        withAbort(seriesDeferred, signal)
      ),
      spyOn(browseApi, 'listAuthors').mockResolvedValue({ items: [] }),
      spyOn(browseApi, 'listNarrators').mockResolvedValue({ items: [] }),
      spyOn(browseApi, 'listTrackedBooks').mockResolvedValue({ items: [] }),
      spyOn(scansApi, 'listMissingBooks').mockResolvedValue({
        total: 0,
        items: [],
        orphanedTracksCount: 0,
        booksWithMissingTracks: [],
      }),
      spyOn(booksApi, 'getBooksOrgStatus').mockImplementation((_params, signal) =>
        withAbort(orgStatusDeferred, signal)
      )
    );

    const { getByTestId } = render(
      <StrictMode>
        <WorkspaceProbe pathname="/library/lib-strict/books" isAdmin />
      </StrictMode>
    );

    await act(async () => {
      booksDeferred.resolve({
        total: 1,
        items: [
          {
            id: 'b-strict-1',
            title: 'Talon of the Silver Hawk',
            isOrganized: null,
          } as unknown as BookSummary,
        ],
      });
      seriesDeferred.resolve({ items: [] });
      await Promise.all([booksDeferred.promise, seriesDeferred.promise]);
    });

    await waitFor(() => {
      expect(getByTestId('books-count').textContent).toBe('1');
      expect(getByTestId('first-book-title').textContent).toBe('Talon of the Silver Hawk');
    });

    await act(async () => {
      orgStatusDeferred.resolve({ statuses: { 'b-strict-1': false } });
      await orgStatusDeferred.promise;
    });

    await waitFor(() => {
      expect(getByTestId('first-book-org').textContent).toBe('false');
    });
  });

  it('reuses the shared all-libraries books and org-status queries on /books when multiple libraries exist and All Libraries is enabled', async () => {
    const libs = [
      { id: 'lib-1', name: 'litrpg', icon: 'sword', bookCount: 1 },
      { id: 'lib-2', name: 'scifi', icon: 'rocket', bookCount: 1 },
    ] as unknown as LibrarySummary[];
    localStorage.setItem('audiobook_cached_libraries_v1', JSON.stringify(libs));

    const listAllBooksSpy = spyOn(booksApi, 'listAllBooks').mockResolvedValue({
      total: 2,
      items: [
        {
          id: 'b-1',
          libraryId: 'lib-1',
          title: 'LitRPG Book',
          isOrganized: null,
        } as unknown as BookSummary,
        {
          id: 'b-2',
          libraryId: 'lib-2',
          title: 'SciFi Book',
          isOrganized: null,
        } as unknown as BookSummary,
      ],
    });
    const getOrgStatusSpy = spyOn(booksApi, 'getBooksOrgStatus').mockResolvedValue({
      statuses: { 'b-1': true, 'b-2': false },
    });

    spies.push(
      spyOn(librarySnapshotIdb, 'readCachedFullLibrarySnapshot').mockResolvedValue(null),
      spyOn(librariesApi, 'listLibraries').mockResolvedValue({ items: libs }),
      listAllBooksSpy,
      getOrgStatusSpy,
      spyOn(browseApi, 'listSeries').mockResolvedValue({ items: [] }),
      spyOn(browseApi, 'listAuthors').mockResolvedValue({ items: [] }),
      spyOn(browseApi, 'listNarrators').mockResolvedValue({ items: [] }),
      spyOn(browseApi, 'listTrackedBooks').mockResolvedValue({ items: [] }),
      spyOn(scansApi, 'listMissingBooks').mockResolvedValue({
        total: 0,
        items: [],
        orphanedTracksCount: 0,
        booksWithMissingTracks: [],
      })
    );

    const { getByTestId } = render(<WorkspaceProbe pathname="/library/lib-1/books" isAdmin />);

    await waitFor(() => {
      expect(getByTestId('books-count').textContent).toBe('1');
      expect(getByTestId('first-book-title').textContent).toBe('LitRPG Book');
      expect(getByTestId('first-book-org').textContent).toBe('true');
    });

    expect(listAllBooksSpy).toHaveBeenCalledTimes(1);
    expect(listAllBooksSpy.mock.calls[0]?.[0]).toEqual({ includeOrgStatus: false });
    expect(getOrgStatusSpy).toHaveBeenCalledTimes(1);
    expect(getOrgStatusSpy.mock.calls[0]?.[0]).toBeUndefined();
  });
});

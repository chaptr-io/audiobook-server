import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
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
import { AuthorDetailPage } from '../src/pages/AuthorDetailPage';
import type { AuthorDetail, BatchJob, BookSummary, NarratorDetail } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const ADMIN_USER = {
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

const REGULAR_USER = {
  id: 'user-regular',
  username: 'listener',
  role: 'user' as const,
  isActive: true,
  permissions: {
    canAccessAllLibraries: true,
    allowedLibraryIds: [],
    canDownload: true,
    canAccessExplicit: true,
  },
  createdAt: '2026-01-01T00:00:00.000Z',
};

function makeBook(overrides: Partial<BookSummary> = {}): BookSummary {
  return {
    id: 'book-1',
    libraryId: 'lib-1',
    title: 'The Way of Kings',
    subtitle: null,
    author: 'Brandon Sanderson',
    narrator: 'Michael Kramer',
    series: 'The Stormlight Archive',
    seriesIndex: '1',
    authors: [{ id: 'author-1', name: 'Brandon Sanderson' }],
    narrators: [{ id: 'narrator-1', name: 'Michael Kramer' }],
    seriesList: [{ id: 'series-1', name: 'The Stormlight Archive', sequence: '1' }],
    publisher: null,
    description: null,
    publishedYear: 2010,
    publishedDate: '2010-08-31',
    genres: ['Fantasy'],
    tags: [],
    language: 'en',
    asin: 'B003ZWFO7E',
    isbn: null,
    explicit: false,
    abridged: false,
    durationSec: 162000,
    sizeBytes: 1_200_000_000,
    chapterCount: 75,
    isSingleFile: true,
    isOrganized: true,
    organizedAt: null,
    fileMetadataSynced: true,
    fileMetadataDiffCount: 0,
    hasCover: false,
    coverUrl: null,
    loudness: null,
    rating: 4.9,
    ratingCount: 50000,
    ratingSource: 'audible',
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

function makeBatchDeleteJob(totalBooks: number): BatchJob {
  const now = '2026-12-27T03:00:00.000Z';
  return {
    jobId: 'job-batch-delete-1',
    kind: 'batch_delete',
    status: 'running',
    totalBooks,
    completedBooks: 0,
    succeededCount: 0,
    skippedCount: 0,
    failedCount: 0,
    currentBookId: null,
    currentBookTitle: null,
    percent: 0,
    startedAt: now,
    finishedAt: null,
    results: [],
    error: null,
  };
}

function setCachedUser(user: typeof ADMIN_USER | typeof REGULAR_USER) {
  window.localStorage.setItem(
    'audiobook_cached_auth_v1',
    JSON.stringify({ user, sessionId: 'sess-1', nativeServerId: null })
  );
}

describe('Author & Narrator detail Manage menu — Delete All Books', () => {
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

  it('lets an admin delete all books from AuthorDetailPage via BatchDeleteModal and navigates to Authors', async () => {
    const books = [
      makeBook({ id: 'book-1', title: 'The Way of Kings' }),
      makeBook({ id: 'book-2', title: 'Words of Radiance', seriesIndex: '2' }),
    ];
    const authorDetail: AuthorDetail = {
      id: 'author-1',
      name: 'Brandon Sanderson',
      bio: null,
      imageUrl: null,
      updatedAt: '2026-01-01T00:00:00.000Z',
      bookCount: books.length,
      completedCount: 0,
      totalDurationSec: 324000,
      audibleMissingCount: null,
      audibleCheckedAt: null,
      audibleCheckedRegion: null,
      audibleMissingBooks: null,
      series: [],
      books,
    };
    const job = makeBatchDeleteJob(books.length);
    const onBatchJobStarted = mock(() => {});

    setCachedUser(ADMIN_USER);
    const meSpy = spyOn(authApi, 'me').mockResolvedValue({
      user: ADMIN_USER,
      sessionId: 'sess-1',
    });
    const unmonitoredSpy = spyOn(browseApi, 'getUnmonitoredMissingBooks').mockResolvedValue({
      items: [],
      keys: [],
    });
    const getAuthorSpy = spyOn(api, 'getAuthor').mockResolvedValue(authorDetail);
    const startDeleteSpy = spyOn(api, 'startBatchDelete').mockResolvedValue(job);

    try {
      appQueryClient.setQueryData(queryKeys.authors.detail('author-1', 'lib-1'), authorDetail);

      const { getByLabelText, findByRole, findByText } = render(
        <AuthProvider>
          <PlayerProvider>
            <DownloadsProvider>
              <MemoryRouter initialEntries={['/library/lib-1/authors/author-1']}>
                <Routes>
                  <Route
                    path="/library/:libraryId/authors/:id"
                    element={
                      <AuthorDetailPage
                        libraryId="lib-1"
                        libraryBooks={books}
                        seriesList={[]}
                        search=""
                        isAdmin={true}
                        coverVersions={{}}
                        refreshKey={0}
                        activeBookId={null}
                        isPlaying={false}
                        onQuickPlay={mock(() => {})}
                        onEntityUpdated={mock(() => {})}
                        selectedIds={new Set()}
                        onToggleSelect={mock(() => {})}
                        onToggleSelectBooks={mock(() => {})}
                        onVisibleBooksChange={mock(() => {})}
                        onBatchJobStarted={onBatchJobStarted}
                      />
                    }
                  />
                  <Route
                    path="/library/:libraryId/authors"
                    element={<div>Authors List View</div>}
                  />
                </Routes>
              </MemoryRouter>
            </DownloadsProvider>
          </PlayerProvider>
        </AuthProvider>
      );

      await findByRole('heading', { name: 'Brandon Sanderson' });

      fireEvent.click(getByLabelText('Manage'));
      const deleteItem = await findByRole('menuitem', { name: /Delete All Books/i });
      expect(deleteItem.textContent).toContain('Move all 2 books to Recycle Bin or delete');
      fireEvent.click(deleteItem);

      // Standard BatchDeleteModal opens with author title and book preview
      const dialog = await findByRole('dialog', {
        name: 'Delete All Books by "Brandon Sanderson"?',
      });
      await within(dialog).findByText('The Way of Kings');
      await within(dialog).findByText('Words of Radiance');

      fireEvent.click(
        await within(dialog).findByRole('button', { name: /Move 2 to Recycle Bin/i })
      );

      await waitFor(() => {
        expect(startDeleteSpy).toHaveBeenCalledWith(['book-1', 'book-2'], {
          mode: 'recycle_bin',
          batchLabel: 'Author: Brandon Sanderson',
        });
      });
      expect(onBatchJobStarted).toHaveBeenCalledWith(job);
      await findByText('Authors List View');
    } finally {
      meSpy.mockRestore();
      unmonitoredSpy.mockRestore();
      getAuthorSpy.mockRestore();
      startDeleteSpy.mockRestore();
    }
  });

  it('lets an admin delete all books from NarratorDetailView via BatchDeleteModal and navigates to Narrators', async () => {
    const books = [
      makeBook({ id: 'book-1', title: 'The Way of Kings' }),
      makeBook({ id: 'book-2', title: 'Words of Radiance', seriesIndex: '2' }),
    ];
    const narratorDetail: NarratorDetail = {
      id: 'narrator-1',
      name: 'Michael Kramer',
      bookCount: books.length,
      totalDurationSec: 324000,
      audibleMissingCount: null,
      audibleCheckedAt: null,
      audibleCheckedRegion: null,
      audibleIncludeHardcover: null,
      audibleMissingBooks: null,
      books,
    };
    const job = makeBatchDeleteJob(books.length);
    const onBatchJobStarted = mock(() => {});

    setCachedUser(ADMIN_USER);
    const meSpy = spyOn(authApi, 'me').mockResolvedValue({
      user: ADMIN_USER,
      sessionId: 'sess-1',
    });
    const unmonitoredSpy = spyOn(browseApi, 'getUnmonitoredMissingBooks').mockResolvedValue({
      items: [],
      keys: [],
    });
    const getNarratorSpy = spyOn(api, 'getNarrator').mockResolvedValue(narratorDetail);
    const startDeleteSpy = spyOn(api, 'startBatchDelete').mockResolvedValue(job);

    try {
      appQueryClient.setQueryData(
        queryKeys.narrators.detail('narrator-1', 'lib-1'),
        narratorDetail
      );

      const { getByLabelText, findByRole, findByText } = render(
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
                        onBatchJobStarted={onBatchJobStarted}
                      />
                    }
                  />
                  <Route
                    path="/library/:libraryId/narrators"
                    element={<div>Narrators List View</div>}
                  />
                </Routes>
              </MemoryRouter>
            </DownloadsProvider>
          </PlayerProvider>
        </AuthProvider>
      );

      await findByRole('heading', { name: 'Michael Kramer' });

      fireEvent.click(getByLabelText('Manage Michael Kramer'));
      const deleteItem = await findByRole('menuitem', { name: /Delete All Books/i });
      expect(deleteItem.textContent).toContain('Move all 2 books to Recycle Bin or delete');
      fireEvent.click(deleteItem);

      await findByRole('heading', { name: 'Delete All Books by "Michael Kramer"?' });
      fireEvent.click(await findByRole('radio', { name: /Permanently delete immediately/i }));
      fireEvent.click(await findByRole('button', { name: /Permanently Delete 2/i }));

      await waitFor(() => {
        expect(startDeleteSpy).toHaveBeenCalledWith(['book-1', 'book-2'], {
          mode: 'permanent',
          batchLabel: 'Narrator: Michael Kramer',
        });
      });
      expect(onBatchJobStarted).toHaveBeenCalledWith(job);
      await findByText('Narrators List View');
    } finally {
      meSpy.mockRestore();
      unmonitoredSpy.mockRestore();
      getNarratorSpy.mockRestore();
      startDeleteSpy.mockRestore();
    }
  });

  it('hides Delete All Books for non-admin users on Author and Narrator detail pages', async () => {
    const books = [makeBook()];
    const authorDetail: AuthorDetail = {
      id: 'author-1',
      name: 'Brandon Sanderson',
      bio: null,
      imageUrl: null,
      updatedAt: '2026-01-01T00:00:00.000Z',
      bookCount: 1,
      completedCount: 0,
      totalDurationSec: 162000,
      audibleMissingCount: null,
      audibleCheckedAt: null,
      audibleCheckedRegion: null,
      audibleMissingBooks: null,
      series: [],
      books,
    };
    const narratorDetail: NarratorDetail = {
      id: 'narrator-1',
      name: 'Michael Kramer',
      bookCount: 1,
      totalDurationSec: 162000,
      audibleMissingCount: null,
      audibleCheckedAt: null,
      audibleCheckedRegion: null,
      audibleIncludeHardcover: null,
      audibleMissingBooks: null,
      books,
    };

    setCachedUser(REGULAR_USER);
    const meSpy = spyOn(authApi, 'me').mockResolvedValue({
      user: REGULAR_USER,
      sessionId: 'sess-1',
    });
    const unmonitoredSpy = spyOn(browseApi, 'getUnmonitoredMissingBooks').mockResolvedValue({
      items: [],
      keys: [],
    });
    const getAuthorSpy = spyOn(api, 'getAuthor').mockResolvedValue(authorDetail);
    const getNarratorSpy = spyOn(api, 'getNarrator').mockResolvedValue(narratorDetail);

    try {
      appQueryClient.setQueryData(queryKeys.authors.detail('author-1', 'lib-1'), authorDetail);
      const authorRender = render(
        <AuthProvider>
          <PlayerProvider>
            <DownloadsProvider>
              <MemoryRouter initialEntries={['/library/lib-1/authors/author-1']}>
                <Routes>
                  <Route
                    path="/library/:libraryId/authors/:id"
                    element={
                      <AuthorDetailPage
                        libraryId="lib-1"
                        libraryBooks={books}
                        seriesList={[]}
                        search=""
                        isAdmin={false}
                        coverVersions={{}}
                        refreshKey={0}
                        activeBookId={null}
                        isPlaying={false}
                        onQuickPlay={mock(() => {})}
                        onEntityUpdated={mock(() => {})}
                        selectedIds={new Set()}
                        onToggleSelect={mock(() => {})}
                        onToggleSelectBooks={mock(() => {})}
                        onVisibleBooksChange={mock(() => {})}
                      />
                    }
                  />
                </Routes>
              </MemoryRouter>
            </DownloadsProvider>
          </PlayerProvider>
        </AuthProvider>
      );

      await authorRender.findByRole('heading', { name: 'Brandon Sanderson' });
      fireEvent.click(authorRender.getByLabelText('Manage'));
      await authorRender.findByRole('menuitem', { name: /Check for Missing & Upcoming/i });
      expect(authorRender.queryByRole('menuitem', { name: /Delete All Books/i })).toBeNull();
      cleanup();

      appQueryClient.setQueryData(
        queryKeys.narrators.detail('narrator-1', 'lib-1'),
        narratorDetail
      );
      const narratorRender = render(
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

      await narratorRender.findByRole('heading', { name: 'Michael Kramer' });
      fireEvent.click(narratorRender.getByLabelText('Manage Michael Kramer'));
      await narratorRender.findByRole('menuitem', { name: /Check for Books/i });
      expect(narratorRender.queryByRole('menuitem', { name: /Delete All Books/i })).toBeNull();
    } finally {
      meSpy.mockRestore();
      unmonitoredSpy.mockRestore();
      getAuthorSpy.mockRestore();
      getNarratorSpy.mockRestore();
    }
  });

  it('hides Delete All Books for admins when the author or narrator has zero books', async () => {
    const emptyAuthor: AuthorDetail = {
      id: 'author-empty',
      name: 'Empty Author',
      bio: null,
      imageUrl: null,
      updatedAt: '2026-01-01T00:00:00.000Z',
      bookCount: 0,
      completedCount: 0,
      totalDurationSec: 0,
      audibleMissingCount: null,
      audibleCheckedAt: null,
      audibleCheckedRegion: null,
      audibleMissingBooks: null,
      series: [],
      books: [],
    };
    const emptyNarrator: NarratorDetail = {
      id: 'narrator-empty',
      name: 'Empty Narrator',
      bookCount: 0,
      totalDurationSec: 0,
      audibleMissingCount: null,
      audibleCheckedAt: null,
      audibleCheckedRegion: null,
      audibleIncludeHardcover: null,
      audibleMissingBooks: null,
      books: [],
    };

    setCachedUser(ADMIN_USER);
    const meSpy = spyOn(authApi, 'me').mockResolvedValue({
      user: ADMIN_USER,
      sessionId: 'sess-1',
    });
    const unmonitoredSpy = spyOn(browseApi, 'getUnmonitoredMissingBooks').mockResolvedValue({
      items: [],
      keys: [],
    });
    const getAuthorSpy = spyOn(api, 'getAuthor').mockResolvedValue(emptyAuthor);
    const getNarratorSpy = spyOn(api, 'getNarrator').mockResolvedValue(emptyNarrator);

    try {
      appQueryClient.setQueryData(queryKeys.authors.detail('author-empty', 'lib-1'), emptyAuthor);
      const authorRender = render(
        <AuthProvider>
          <PlayerProvider>
            <DownloadsProvider>
              <MemoryRouter initialEntries={['/library/lib-1/authors/author-empty']}>
                <Routes>
                  <Route
                    path="/library/:libraryId/authors/:id"
                    element={
                      <AuthorDetailPage
                        libraryId="lib-1"
                        libraryBooks={[]}
                        seriesList={[]}
                        search=""
                        isAdmin={true}
                        coverVersions={{}}
                        refreshKey={0}
                        activeBookId={null}
                        isPlaying={false}
                        onQuickPlay={mock(() => {})}
                        onEntityUpdated={mock(() => {})}
                        selectedIds={new Set()}
                        onToggleSelect={mock(() => {})}
                        onToggleSelectBooks={mock(() => {})}
                        onVisibleBooksChange={mock(() => {})}
                      />
                    }
                  />
                </Routes>
              </MemoryRouter>
            </DownloadsProvider>
          </PlayerProvider>
        </AuthProvider>
      );

      await authorRender.findByRole('heading', { name: 'Empty Author' });
      fireEvent.click(authorRender.getByLabelText('Manage'));
      await authorRender.findByRole('menuitem', { name: /Edit Author/i });
      expect(authorRender.queryByRole('menuitem', { name: /Delete All Books/i })).toBeNull();
      cleanup();

      appQueryClient.setQueryData(
        queryKeys.narrators.detail('narrator-empty', 'lib-1'),
        emptyNarrator
      );
      const narratorRender = render(
        <AuthProvider>
          <PlayerProvider>
            <DownloadsProvider>
              <MemoryRouter initialEntries={['/library/lib-1/narrators/narrator-empty']}>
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

      await narratorRender.findByRole('heading', { name: 'Empty Narrator' });
      fireEvent.click(narratorRender.getByLabelText('Manage Empty Narrator'));
      await narratorRender.findByRole('menuitem', { name: /Rename Narrator/i });
      expect(narratorRender.queryByRole('menuitem', { name: /Delete All Books/i })).toBeNull();
    } finally {
      meSpy.mockRestore();
      unmonitoredSpy.mockRestore();
      getAuthorSpy.mockRestore();
      getNarratorSpy.mockRestore();
    }
  });
});

import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { AuthProvider } from '../src/context/AuthContext';
import { DownloadsProvider } from '../src/context/DownloadsContext';
import { PlayerProvider } from '../src/context/PlayerContext';
import { api } from '../src/lib/api';
import { authApi } from '../src/lib/api/auth';
import { clearAppQueryCache, createAppQueryClient } from '../src/lib/query-client';
import { queryKeys } from '../src/lib/query-keys';
import { AuthorDetailPage } from '../src/pages/AuthorDetailPage';
import type { AuthorDetail, BookSummary, LibrarySummary, User } from '../src/types/api';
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

const LIBRARIES: LibrarySummary[] = [
  { id: 'lib-1', name: 'Fantasy', bookCount: 2, seriesCount: 1 } as unknown as LibrarySummary,
  { id: 'lib-2', name: 'Sci-Fi', bookCount: 1, seriesCount: 0 } as unknown as LibrarySummary,
];

function makeBook(id: string, title: string): BookSummary {
  return {
    id,
    title,
    subtitle: null,
    author: 'Jim Butcher',
    authors: [{ id: 'author-a', name: 'Jim Butcher' }],
    narrator: 'James Marsters',
    narrators: [{ id: 'narr-1', name: 'James Marsters' }],
    series: null,
    seriesId: null,
    seriesSequence: null,
    seriesList: [],
    durationSec: 36000,
    sizeBytes: 1024 * 1024 * 100,
    coverUrl: null,
    coverPalette: null,
    publishedYear: 2000,
    publishedDate: '2000-04-01',
    addedAt: '2026-01-01T00:00:00Z',
    rating: 4.8,
    myRating: null,
    progress: null,
    libraryId: 'lib-1',
    genres: ['Fantasy'],
    tags: [],
    trackCount: 1,
    codec: 'aac',
    bitrate: 128,
    format: 'm4b',
    explicit: false,
    matchedAt: '2026-01-01T00:00:00Z',
    organized: true,
    fileMetadataStatus: 'in_sync',
  } as unknown as BookSummary;
}

function makeAuthorDetail(
  id: string,
  name: string,
  bio: string | null,
  books: BookSummary[] = []
): AuthorDetail {
  return {
    id,
    name,
    bio,
    asin: null,
    imageUrl: null,
    bookCount: books.length,
    books,
    series: [],
    audibleMissingBooks: [],
    audibleCheckedAt: null,
    audibleRegion: null,
  } as unknown as AuthorDetail;
}

describe('AuthorDetailPage layout & biography accordion', () => {
  let dom: DomTestEnvironment;
  let queryClient: ReturnType<typeof createAppQueryClient>;
  const spies: Array<{ mockRestore: () => void }> = [];

  beforeEach(() => {
    dom = setupDomEnvironment();
    localStorage.clear();
    clearAppQueryCache();
    queryClient = createAppQueryClient();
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
    await queryClient.cancelQueries();
    queryClient.clear();
    clearAppQueryCache();
    dom.cleanup();
  });

  it('hides the biography inside a collapsed accordion by default and resets when switching authors', async () => {
    const authorA = makeAuthorDetail('author-a', 'Jim Butcher', 'Bestselling fantasy author.');
    const authorB = makeAuthorDetail('author-b', 'Brandon Sanderson', 'Cosmere architect.');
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

    const { findByRole, getByRole, queryByText, getByText } = render(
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
                        libraries={LIBRARIES}
                        libraryBooks={[]}
                        seriesList={[]}
                        search=""
                        isAdmin={false}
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

    const bioButton = await findByRole('button', { name: 'Biography' });
    expect(bioButton.getAttribute('aria-expanded')).toBe('false');
    expect(queryByText('Bestselling fantasy author.')).toBeNull();

    // Expand biography
    fireEvent.click(bioButton);
    expect(bioButton.getAttribute('aria-expanded')).toBe('true');
    expect(getByText('Bestselling fantasy author.')).toBeTruthy();

    // Collapse biography
    fireEvent.click(bioButton);
    expect(bioButton.getAttribute('aria-expanded')).toBe('false');
    expect(queryByText('Bestselling fantasy author.')).toBeNull();

    // Expand again, then switch to Author B — accordion should reset to collapsed
    fireEvent.click(bioButton);
    expect(getByText('Bestselling fantasy author.')).toBeTruthy();

    fireEvent.click(getByRole('button', { name: 'Go Author B' }));
    const nextBioButton = await findByRole('button', { name: 'Biography' });
    expect(nextBioButton.getAttribute('aria-expanded')).toBe('false');
    expect(queryByText('Cosmere architect.')).toBeNull();
  });

  it('places the library scope toggle and sort direction button after the bio accordion and directly above the book covers', async () => {
    const book1 = makeBook('book-1', 'Storm Front');
    const authorA = makeAuthorDetail('author-a', 'Jim Butcher', 'Author bio text.', [book1]);
    queryClient.setQueryData(queryKeys.authors.detail('author-a', 'lib-1'), authorA);
    spies.push(spyOn(api, 'getAuthor').mockResolvedValue(authorA));

    const { findByRole, getByRole } = render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <PlayerProvider>
            <DownloadsProvider>
              <MemoryRouter initialEntries={['/library/lib-1/authors/author-a']}>
                <Routes>
                  <Route
                    path="/library/:libraryId/authors/:id"
                    element={
                      <AuthorDetailPage
                        libraryId="lib-1"
                        libraries={LIBRARIES}
                        libraryBooks={[book1]}
                        seriesList={[]}
                        search=""
                        isAdmin={false}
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

    const heading = await findByRole('heading', { level: 1, name: 'Jim Butcher' });
    const bioButton = getByRole('button', { name: 'Biography' });
    const scopeGroup = getByRole('group', { name: 'Library scope' });
    const sortButton = getByRole('button', { name: /Sorted by .*Click to reverse sort order\./i });
    const bookHeading = await findByRole('heading', { level: 2, name: 'Storm Front' });

    // Verify DOM order: heading -> bio accordion -> library scope & sort -> book covers
    expect(
      Boolean(heading.compareDocumentPosition(bioButton) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true);
    expect(
      Boolean(bioButton.compareDocumentPosition(scopeGroup) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true);
    expect(
      Boolean(scopeGroup.compareDocumentPosition(sortButton) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true);
    expect(
      Boolean(sortButton.compareDocumentPosition(bookHeading) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true);
  });
});

import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DownloadsProvider } from '../src/context/DownloadsContext';
import { PlayerProvider } from '../src/context/PlayerContext';
import { booksApi } from '../src/lib/api/books';
import { browseApi } from '../src/lib/api/browse';
import { setMemoryAllLibrariesSnapshot } from '../src/lib/library-snapshot-idb';
import { appQueryClient } from '../src/lib/query-client';
import { clearUnmonitoredMissingBooksCache } from '../src/lib/useUnmonitoredMissingBooks';
import { LibraryPage } from '../src/pages/LibraryPage';
import type { BookSummary, LibrarySummary } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function makeBook(overrides: Partial<BookSummary> = {}): BookSummary {
  return {
    id: 'book-lib-1',
    libraryId: 'lib-1',
    title: 'Sci-Fi Novel',
    subtitle: null,
    author: 'Author One',
    narrator: 'Narrator One',
    series: null,
    seriesIndex: null,
    authors: [{ id: 'author-1', name: 'Author One' }],
    narrators: [{ id: 'narrator-1', name: 'Narrator One' }],
    seriesList: [],
    publisher: null,
    description: null,
    publishedYear: 2024,
    publishedDate: '2024-01-01',
    genres: ['Sci-Fi'],
    tags: [],
    language: 'en',
    asin: 'B000000001',
    isbn: null,
    explicit: false,
    abridged: false,
    durationSec: 36000,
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

function makeLibrary(id: string, name: string): LibrarySummary {
  return {
    id,
    name,
    icon: 'library',
    displayOrder: id === 'lib-1' ? 0 : 1,
    bookCount: 1,
    isScanning: false,
    usePathFallback: true,
    folders: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  } as unknown as LibrarySummary;
}

describe('LibraryPage All Libraries View option', () => {
  let dom: DomTestEnvironment;
  let spies: Array<{ mockRestore: () => void }> = [];

  beforeEach(() => {
    dom = setupDomEnvironment();
    appQueryClient.clear();
    setMemoryAllLibrariesSnapshot(null);
    clearUnmonitoredMissingBooksCache();
    spies = [];
    spies.push(
      spyOn(browseApi, 'getUnmonitoredMissingBooks').mockResolvedValue({ items: [] } as never)
    );
  });

  afterEach(() => {
    cleanup();
    for (const s of spies) s.mockRestore();
    spies = [];
    appQueryClient.clear();
    setMemoryAllLibrariesSnapshot(null);
    dom.cleanup();
  });

  it('hides the All Libraries switch when only one library exists', async () => {
    const result = render(
      <MemoryRouter initialEntries={['/library/lib-1/books']}>
        <PlayerProvider>
          <DownloadsProvider>
            <LibraryPage
              books={[makeBook()]}
              seriesList={[]}
              trackedBooks={[]}
              libraryId="lib-1"
              libraries={[makeLibrary('lib-1', 'Fiction')]}
              allowAllLibraries
              isAdmin={true}
              coverVersions={{}}
              activeBookId={null}
              isPlaying={false}
              onQuickPlay={() => {}}
              selectedIds={new Set()}
              onToggleSelect={() => {}}
              onToggleSelectBooks={() => {}}
              onVisibleBooksChange={() => {}}
            />
          </DownloadsProvider>
        </PlayerProvider>
      </MemoryRouter>
    );

    await act(async () => {
      fireEvent.click(result.getByRole('button', { name: 'View, sort, and filter library' }));
    });

    expect(result.queryByRole('switch', { name: 'All Libraries' })).toBeNull();
  });

  it('defaults to All Libraries on when multiple libraries exist and toggles back to current library', async () => {
    const lib1Book = makeBook({ id: 'book-1', libraryId: 'lib-1', title: 'Dune' });
    const lib2Book = makeBook({
      id: 'book-2',
      libraryId: 'lib-2',
      title: 'Atomic Habits',
      author: 'James Clear',
    });

    const listAllBooksSpy = spyOn(booksApi, 'listAllBooks').mockResolvedValue({
      total: 2,
      items: [lib1Book, lib2Book],
    });
    const listSeriesSpy = spyOn(browseApi, 'listSeries').mockResolvedValue({
      items: [],
    } as never);
    const listTrackedSpy = spyOn(browseApi, 'listTrackedBooks').mockResolvedValue({
      items: [],
    } as never);
    const getOrgStatusSpy = spyOn(booksApi, 'getBooksOrgStatus').mockResolvedValue({
      statuses: { 'book-1': true, 'book-2': true },
    } as never);
    spies.push(listAllBooksSpy, listSeriesSpy, listTrackedSpy, getOrgStatusSpy);

    const libraries = [makeLibrary('lib-1', 'Fiction'), makeLibrary('lib-2', 'Non-Fiction')];

    const result = render(
      <MemoryRouter initialEntries={['/library/lib-1/books']}>
        <PlayerProvider>
          <DownloadsProvider>
            <LibraryPage
              books={[lib1Book]}
              seriesList={[]}
              trackedBooks={[]}
              libraryId="lib-1"
              libraries={libraries}
              allowAllLibraries
              isAdmin={true}
              coverVersions={{}}
              activeBookId={null}
              isPlaying={false}
              onQuickPlay={() => {}}
              selectedIds={new Set()}
              onToggleSelect={() => {}}
              onToggleSelectBooks={() => {}}
              onVisibleBooksChange={() => {}}
            />
          </DownloadsProvider>
        </PlayerProvider>
      </MemoryRouter>
    );

    // Defaults ON: fetches cross-library books automatically and renders library badges
    await waitFor(() => {
      expect(result.getByRole('heading', { name: 'Atomic Habits' })).toBeTruthy();
    });

    expect(listAllBooksSpy).toHaveBeenCalledTimes(1);
    expect(listAllBooksSpy.mock.calls[0]?.[0]).toEqual({ includeOrgStatus: false });
    expect(listSeriesSpy).toHaveBeenCalledTimes(1);
    expect(listTrackedSpy).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(getOrgStatusSpy).toHaveBeenCalledTimes(1);
    });
    expect(result.getByRole('heading', { name: 'Dune' })).toBeTruthy();
    expect(result.getByText('Fiction')).toBeTruthy();
    expect(result.getByText('Non-Fiction')).toBeTruthy();
    expect(result.getByText(/All Libraries · 2 Books/)).toBeTruthy();
    expect(localStorage.getItem('audiobook_library_all_libraries_v2')).toBeNull();

    // Open View popover and toggle All Libraries OFF
    await act(async () => {
      fireEvent.click(result.getByRole('button', { name: 'View, sort, and filter library' }));
    });
    const allLibrariesSwitch = result.getByRole('switch', { name: 'All Libraries' });
    expect(allLibrariesSwitch.getAttribute('aria-checked')).toBe('true');

    await act(async () => {
      fireEvent.click(allLibrariesSwitch);
    });

    expect(allLibrariesSwitch.getAttribute('aria-checked')).toBe('false');
    expect(result.getByRole('heading', { name: 'Dune' })).toBeTruthy();
    expect(result.queryByRole('heading', { name: 'Atomic Habits' })).toBeNull();
    expect(localStorage.getItem('audiobook_library_all_libraries_v2')).toBe('false');
  });

  it('does not flash single-library books before All Libraries data arrives, and atomically switches books and series together', async () => {
    const lib1Book = makeBook({ id: 'book-1', libraryId: 'lib-1', title: 'Dune' });
    const lib2Book = makeBook({
      id: 'book-2',
      libraryId: 'lib-2',
      title: 'Atomic Habits',
      author: 'James Clear',
    });

    let resolveBooks!: (value: { total: number; items: BookSummary[] }) => void;
    const booksPromise = new Promise<{ total: number; items: BookSummary[] }>((resolve) => {
      resolveBooks = resolve;
    });

    const listAllBooksSpy = spyOn(booksApi, 'listAllBooks').mockReturnValue(booksPromise);
    const listSeriesSpy = spyOn(browseApi, 'listSeries').mockResolvedValue({
      items: [
        {
          id: 'series-2',
          name: 'Other Library Series',
          bookCount: 1,
          tracked: false,
          books: [
            {
              id: 'book-2',
              title: 'Atomic Habits',
              sequence: '1',
              coverUrl: null,
            },
          ],
          missingBooks: [
            {
              id: 'missing-1',
              title: 'Missing Sequel',
              sequence: '2',
              author: 'James Clear',
              asin: 'B000000002',
              coverUrl: null,
              publishedDate: '2025-01-01',
              releaseDate: '2025-01-01',
            },
          ],
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    } as never);
    const listTrackedSpy = spyOn(browseApi, 'listTrackedBooks').mockResolvedValue({
      items: [],
    } as never);
    const getOrgStatusSpy = spyOn(booksApi, 'getBooksOrgStatus').mockResolvedValue({
      statuses: { 'book-1': true, 'book-2': true },
    } as never);
    spies.push(listAllBooksSpy, listSeriesSpy, listTrackedSpy, getOrgStatusSpy);

    const libraries = [makeLibrary('lib-1', 'Fiction'), makeLibrary('lib-2', 'Non-Fiction')];

    const result = render(
      <MemoryRouter initialEntries={['/library/lib-1/books']}>
        <PlayerProvider>
          <DownloadsProvider>
            <LibraryPage
              books={[lib1Book]}
              seriesList={[]}
              trackedBooks={[]}
              libraryId="lib-1"
              libraries={libraries}
              allowAllLibraries
              allowMissingInLibrary
              isAdmin={true}
              coverVersions={{}}
              activeBookId={null}
              isPlaying={false}
              onQuickPlay={() => {}}
              selectedIds={new Set()}
              onToggleSelect={() => {}}
              onToggleSelectBooks={() => {}}
              onVisibleBooksChange={() => {}}
            />
          </DownloadsProvider>
        </PlayerProvider>
      </MemoryRouter>
    );

    // Wait for series query to resolve while books query is still pending
    await waitFor(() => {
      expect(listSeriesSpy).toHaveBeenCalledTimes(1);
    });

    // Must not flash single-library books, empty message, or premature missing items
    expect(result.queryByRole('heading', { name: 'Dune' })).toBeNull();
    expect(result.queryByText('No audiobooks match your current filter.')).toBeNull();
    expect(result.queryByText('Missing Sequel')).toBeNull();
    expect(result.getByText('All Libraries · Loading…')).toBeTruthy();
    expect(result.container.querySelector('[aria-busy="true"]')).toBeTruthy();

    // Once books also resolve, both libraries swap in together
    await act(async () => {
      resolveBooks({ total: 2, items: [lib1Book, lib2Book] });
      await booksPromise;
    });

    await waitFor(() => {
      expect(result.getByRole('heading', { name: 'Atomic Habits' })).toBeTruthy();
    });
    expect(result.getByRole('heading', { name: 'Dune' })).toBeTruthy();
    expect(result.container.querySelector('[aria-busy="true"]')).toBeNull();
  });
});

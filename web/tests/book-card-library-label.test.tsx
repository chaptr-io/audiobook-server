import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { BookCard } from '../src/components/library/BookCard';
import { DownloadsContext } from '../src/context/DownloadsContext';
import type { BookSummary } from '../src/types/api';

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
    genres: [],
    tags: [],
    language: 'en',
    asin: null,
    isbn: null,
    explicit: false,
    abridged: false,
    durationSec: 162000,
    sizeBytes: 1000000,
    chapterCount: 0,
    isSingleFile: true,
    isOrganized: true,
    organizedAt: null,
    fileMetadataSynced: true,
    fileMetadataDiffCount: 0,
    hasCover: true,
    coverUrl: '/api/books/book-1/cover',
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

describe('BookCard libraryLabel badge', () => {
  it('renders the bottom-left library pill even when onToggleSelect, selectionMode, and isSelected are set', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <BookCard
          book={makeBook()}
          coverVersion={1}
          libraryLabel="Sci-Fi & Fantasy"
          selectionMode
          isSelected
          onToggleSelect={() => {}}
        />
      </MemoryRouter>
    );

    expect(html).toContain('title="Library: Sci-Fi &amp; Fantasy"');
    expect(html).toContain('>Sci-Fi &amp; Fantasy</span>');
    expect(html).toContain('bottom-2 left-1.5 right-1.5 flex flex-col items-start gap-1');
  });

  it('combines the downloaded indicator into the library pill when both exist', () => {
    const downloadsMock = {
      isDownloaded: (id: string) => id === 'book-1',
      getDownload: () => undefined,
    } as unknown as React.ContextType<typeof DownloadsContext>;

    const html = renderToStaticMarkup(
      <MemoryRouter>
        <DownloadsContext.Provider value={downloadsMock}>
          <BookCard
            book={makeBook()}
            coverVersion={1}
            libraryLabel="Sci-Fi"
            onToggleSelect={() => {}}
          />
        </DownloadsContext.Provider>
      </MemoryRouter>
    );

    expect(html).toContain('title="Library: Sci-Fi · Downloaded on this device"');
    const labelIdx = html.indexOf('>Sci-Fi</span>');
    const iconIdx = html.indexOf('theme-accent-2-text h-3 w-3 shrink-0');
    expect(labelIdx).toBeGreaterThan(-1);
    expect(iconIdx).toBeGreaterThan(labelIdx);
    expect(html).not.toContain('title="Downloaded on this device"');
  });

  it('renders the standalone downloaded pill when downloaded without a libraryLabel', () => {
    const downloadsMock = {
      isDownloaded: (id: string) => id === 'book-1',
      getDownload: () => undefined,
    } as unknown as React.ContextType<typeof DownloadsContext>;

    const html = renderToStaticMarkup(
      <MemoryRouter>
        <DownloadsContext.Provider value={downloadsMock}>
          <BookCard book={makeBook()} coverVersion={1} onToggleSelect={() => {}} />
        </DownloadsContext.Provider>
      </MemoryRouter>
    );

    expect(html).toContain('title="Downloaded on this device"');
    expect(html).not.toContain('title="Library:');
  });

  it('stacks libraryLabel cleanly with the Finished badge in the bottom-left container', () => {
    const finishedBook = makeBook({
      progress: {
        bookId: 'book-1',
        trackId: 'track-1',
        positionSec: 162000,
        isFinished: true,
        finishedAt: '2026-02-01T00:00:00.000Z',
        playbackRate: 1,
        clientUpdatedAt: '2026-02-01T00:00:00.000Z',
        serverUpdatedAt: '2026-02-01T00:00:00.000Z',
      },
    });

    const html = renderToStaticMarkup(
      <MemoryRouter>
        <BookCard
          book={finishedBook}
          coverVersion={1}
          libraryLabel="Main Library"
          onToggleSelect={() => {}}
        />
      </MemoryRouter>
    );

    const finishedIdx = html.indexOf('title="Finished"');
    const libraryIdx = html.indexOf('title="Library: Main Library"');
    expect(finishedIdx).toBeGreaterThan(-1);
    expect(libraryIdx).toBeGreaterThan(finishedIdx);
  });

  it('does not render a library badge when libraryLabel is omitted', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <BookCard book={makeBook()} coverVersion={1} onToggleSelect={() => {}} />
      </MemoryRouter>
    );

    expect(html).not.toContain('title="Library:');
  });
});

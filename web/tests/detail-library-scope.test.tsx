import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { LibraryListTable } from '../src/components/library/LibraryListTable';
import { BrowseSummaryBar } from '../src/components/ui/BrowseSummaryBar';
import { libraryPaths } from '../src/lib/library-routes';
import {
  readStoredDetailLibraryScope,
  writeStoredDetailLibraryScope,
} from '../src/lib/library-scope';
import type { BookSummary } from '../src/types/api';

function makeBook(overrides: Partial<BookSummary> = {}): BookSummary {
  return {
    id: 'book-1',
    libraryId: 'lib-2',
    title: 'Project Hail Mary',
    subtitle: null,
    author: 'Andy Weir',
    narrator: 'Ray Porter',
    series: null,
    seriesIndex: null,
    authors: [{ id: 'author-1', name: 'Andy Weir' }],
    narrators: [{ id: 'narrator-1', name: 'Ray Porter' }],
    seriesList: [],
    publisher: null,
    description: null,
    publishedYear: 2021,
    publishedDate: '2021-05-04',
    genres: [],
    tags: [],
    language: 'en',
    asin: null,
    isbn: null,
    explicit: false,
    abridged: false,
    durationSec: 58000,
    sizeBytes: 500000,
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

describe('detail library scope storage', () => {
  const storage = new Map<string, string>();
  const originalLocalStorage = globalThis.localStorage;

  beforeEach(() => {
    storage.clear();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => {
          storage.set(key, value);
        },
        removeItem: (key: string) => {
          storage.delete(key);
        },
      },
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: originalLocalStorage,
    });
  });

  it('defaults to current when unset or invalid and persists all/current', () => {
    const key = 'audiobook_narrator_library_scope';
    expect(readStoredDetailLibraryScope(key)).toBe('current');

    storage.set(key, 'unexpected');
    expect(readStoredDetailLibraryScope(key)).toBe('current');

    writeStoredDetailLibraryScope(key, 'all');
    expect(readStoredDetailLibraryScope(key)).toBe('all');

    writeStoredDetailLibraryScope(key, 'current');
    expect(readStoredDetailLibraryScope(key)).toBe('current');
  });
});

describe('BrowseSummaryBar actions slot', () => {
  it('renders library scope actions alongside summary and sort controls', () => {
    const html = renderToStaticMarkup(
      <BrowseSummaryBar
        summary="12 Books · 140h"
        actions={
          <div role="group" aria-label="Library scope">
            <button type="button" aria-pressed={false}>
              Current Library
            </button>
            <button type="button" aria-pressed={true}>
              All Libraries
            </button>
          </div>
        }
        sort={{
          options: [{ value: 'title', label: 'Title', defaultDirection: 'asc' }],
          value: 'title',
          direction: 'asc',
          onToggleDirection: () => {},
        }}
      />
    );

    expect(html).toContain('12 Books · 140h');
    expect(html).toContain('aria-label="Library scope"');
    expect(html).toContain('>Current Library</button>');
    expect(html).toContain('>All Libraries</button>');
    expect(html).toContain('Title');
  });
});

describe('LibraryListTable libraryNameMap badge', () => {
  it('renders a library pill on list rows when libraryNameMap is provided', () => {
    const book = makeBook({ libraryId: 'lib-scifi' });
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <LibraryListTable
          listContainerRef={createRef<HTMLTableSectionElement>()}
          listVirtual={{ startIndex: 0, endIndex: 0, topPadding: 0, bottomPadding: 0 }}
          listRows={[{ kind: 'book', key: book.id, book, indented: false }]}
          filteredBooks={[book]}
          sort="title"
          sortDir="asc"
          hideAuthorFilter={false}
          onColumnSort={() => {}}
          activeBookId={null}
          isPlaying={false}
          selectedIds={new Set()}
          selectionMode={false}
          coverVersions={{}}
          paths={libraryPaths('lib-1')}
          libraryNameMap={new Map([['lib-scifi', 'Sci-Fi']])}
          onToggleSelect={() => {}}
          onToggleSelectBooks={() => {}}
          onToggleSeriesExpanded={() => {}}
        />
      </MemoryRouter>
    );

    expect(html).toContain('title="Library: Sci-Fi"');
    expect(html).toContain('>Sci-Fi</span>');
  });

  it('omits the library pill when libraryNameMap is not provided', () => {
    const book = makeBook({ libraryId: 'lib-scifi' });
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <LibraryListTable
          listContainerRef={createRef<HTMLTableSectionElement>()}
          listVirtual={{ startIndex: 0, endIndex: 0, topPadding: 0, bottomPadding: 0 }}
          listRows={[{ kind: 'book', key: book.id, book, indented: false }]}
          filteredBooks={[book]}
          sort="title"
          sortDir="asc"
          hideAuthorFilter={false}
          onColumnSort={() => {}}
          activeBookId={null}
          isPlaying={false}
          selectedIds={new Set()}
          selectionMode={false}
          coverVersions={{}}
          paths={libraryPaths('lib-1')}
          onToggleSelect={() => {}}
          onToggleSelectBooks={() => {}}
          onToggleSeriesExpanded={() => {}}
        />
      </MemoryRouter>
    );

    expect(html).not.toContain('title="Library:');
  });
});

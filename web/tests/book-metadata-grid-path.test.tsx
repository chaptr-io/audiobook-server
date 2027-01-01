import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { BookMetadataGrid } from '../src/components/book-detail/BookMetadataGrid';
import type { ResolvedClientTarget } from '../src/lib/client-paths';
import { libraryPaths } from '../src/lib/library-routes';
import type { BookDetail } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function makeBookDetail(): BookDetail {
  return {
    id: 'book-1',
    libraryId: 'lib-1',
    title: 'Reborn Apocalypse 05',
    subtitle: null,
    author: 'L M Kerr',
    narrator: null,
    series: null,
    seriesIndex: null,
    authors: [{ id: 'a1', name: 'L M Kerr' }],
    narrators: [],
    seriesList: [],
    publisher: null,
    description: null,
    publishedYear: 2024,
    publishedDate: null,
    genres: [],
    tags: [],
    language: 'en',
    asin: null,
    isbn: null,
    explicit: false,
    abridged: false,
    durationSec: 3600,
    sizeBytes: 1024,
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
    isMatched: false,
    matchedSource: null,
    matchedMethod: null,
    matchedAt: null,
    missingAt: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    progress: null,
    folderId: 'folder-1',
    folderFullPath: '/audiobooks',
    relativePath: '_litrpg/L M Kerr/Reborn Apocalypse/Reborn Apocalypse 05',
    fullPath: '/audiobooks/_litrpg/L M Kerr/Reborn Apocalypse/Reborn Apocalypse 05',
    pathKind: 'folder',
    tracks: [
      {
        id: 'track-1',
        bookId: 'book-1',
        trackIndex: 0,
        discNumber: null,
        trackNumber: 1,
        title: 'Part 1',
        filename: 'Reborn Apocalypse 05.m4b',
        relativePath:
          '_litrpg/L M Kerr/Reborn Apocalypse/Reborn Apocalypse 05/Reborn Apocalypse 05.m4b',
        fullPath:
          '/audiobooks/_litrpg/L M Kerr/Reborn Apocalypse/Reborn Apocalypse 05/Reborn Apocalypse 05.m4b',
        durationSec: 3600,
        sizeBytes: 1024,
        mimeType: 'audio/mp4',
        codec: null,
        bitrate: null,
        sampleRate: null,
        channels: null,
        fingerprint: 'fp-track-1',
        streamUrl: '/api/tracks/track-1/stream',
        downloadUrl: '/api/tracks/track-1/download',
      },
    ],
    chapters: [],
    bookmarks: [],
    ebooks: [],
    hardcover: { enabled: false, mapping: null },
  };
}

const WINDOWS_CLIENT_TARGET: ResolvedClientTarget = {
  clientPath: 'U:\\books\\audiobooks\\_litrpg\\L M Kerr\\Reborn Apocalypse\\Reborn Apocalypse 05',
  serverPath: '/audiobooks/_litrpg/L M Kerr/Reborn Apocalypse/Reborn Apocalypse 05',
  pathKind: 'folder',
  protocolUri:
    'library-folder://open?path=U%3A%5Cbooks%5Caudiobooks%5C_litrpg%5CL%20M%20Kerr%5CReborn%20Apocalypse%5CReborn%20Apocalypse%2005',
  source: 'configured',
  matchedFolderId: 'folder-1',
};

function setNavigatorUserAgent(ua: string) {
  Object.defineProperty(globalThis.navigator, 'userAgent', {
    value: ua,
    configurable: true,
  });
}

describe('BookMetadataGrid file path display', () => {
  let dom: DomTestEnvironment;
  let originalUserAgent: string;

  beforeEach(() => {
    dom = setupDomEnvironment();
    originalUserAgent = globalThis.navigator.userAgent;
  });

  afterEach(() => {
    setNavigatorUserAgent(originalUserAgent);
    cleanup();
    dom.cleanup();
  });

  it('shows only the client path on a compatible client without copy path buttons', () => {
    setNavigatorUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36'
    );
    const book = makeBookDetail();
    const { getByRole, queryByRole, container } = render(
      <MemoryRouter>
        <BookMetadataGrid
          displayBook={book}
          detail={book}
          hasFullDetail={true}
          isAdmin={true}
          isFinished={false}
          progressPct={0}
          assignedLibrary={null}
          paths={libraryPaths('lib-1')}
          audibleRegion="us"
          resolvedClientTarget={WINDOWS_CLIENT_TARGET}
          protocolHandlerEnabled={true}
          onOpenPathHistory={() => {}}
          onOpenClientFolderSetup={() => {}}
          onFinishedDateSaved={() => {}}
        />
      </MemoryRouter>
    );

    fireEvent.click(getByRole('button', { name: /show file path/i }));

    // Only one <code> path element is rendered — the client path
    const codeNodes = container.querySelectorAll('code');
    expect(codeNodes.length).toBe(1);
    expect(codeNodes[0]?.textContent).toBe(WINDOWS_CLIENT_TARGET.clientPath);
    expect(container.textContent).not.toContain('/audiobooks/_litrpg/');

    // Open Folder remains; both Client Path and Server Path / Copy buttons are hidden
    expect(getByRole('button', { name: /open folder/i })).toBeTruthy();
    expect(queryByRole('button', { name: /client path/i })).toBeNull();
    expect(queryByRole('button', { name: /server path/i })).toBeNull();
    expect(queryByRole('button', { name: /^copy$/i })).toBeNull();
  });

  it('falls back to only the server path on an incompatible client (e.g. Android or macOS)', () => {
    setNavigatorUserAgent(
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile Safari/537.36'
    );
    const book = makeBookDetail();
    const { getByRole, queryByRole, container } = render(
      <MemoryRouter>
        <BookMetadataGrid
          displayBook={book}
          detail={book}
          hasFullDetail={true}
          isAdmin={true}
          isFinished={false}
          progressPct={0}
          assignedLibrary={null}
          paths={libraryPaths('lib-1')}
          audibleRegion="us"
          resolvedClientTarget={WINDOWS_CLIENT_TARGET}
          protocolHandlerEnabled={true}
          onOpenPathHistory={() => {}}
          onOpenClientFolderSetup={() => {}}
          onFinishedDateSaved={() => {}}
        />
      </MemoryRouter>
    );

    fireEvent.click(getByRole('button', { name: /show file path/i }));

    const codeNodes = container.querySelectorAll('code');
    expect(codeNodes.length).toBe(1);
    expect(codeNodes[0]?.textContent).toBe(book.tracks[0]?.fullPath);
    expect(container.textContent).not.toContain('U:\\books\\');

    // Open Folder and Client Path copy buttons are hidden; Copy button is shown
    expect(queryByRole('button', { name: /open folder/i })).toBeNull();
    expect(queryByRole('button', { name: /client path/i })).toBeNull();
    expect(getByRole('button', { name: /^copy$/i })).toBeTruthy();
  });

  it('displays the audio codec inline next to Size from the active version or track fallback', () => {
    const opusBook: BookDetail = {
      ...makeBookDetail(),
      activeVersionId: 'ver-opus',
      versions: [
        {
          id: 'ver-aac',
          bookId: 'book-1',
          label: 'Original',
          format: 'm4b',
          codec: 'aac',
          bitrate: 128000,
          mono: false,
          isPrimary: true,
          storageSubdir: null,
          trackCount: 1,
          totalSizeBytes: 2048,
          durationSec: 3600,
          sourceVersionId: null,
          createdFrom: 'scan',
          trashedAt: null,
          trashedRecycleDir: null,
          trashedByUserId: null,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
        {
          id: 'ver-opus',
          bookId: 'book-1',
          label: 'Opus 48k',
          format: 'm4b',
          codec: 'opus',
          bitrate: 48000,
          mono: false,
          isPrimary: false,
          storageSubdir: null,
          trackCount: 1,
          totalSizeBytes: 1024,
          durationSec: 3600,
          sourceVersionId: 'ver-aac',
          createdFrom: 'convert',
          trashedAt: null,
          trashedRecycleDir: null,
          trashedByUserId: null,
          createdAt: '2026-01-02T00:00:00Z',
          updatedAt: '2026-01-02T00:00:00Z',
        },
      ],
    };

    const { container, rerender } = render(
      <MemoryRouter>
        <BookMetadataGrid
          displayBook={opusBook}
          detail={opusBook}
          hasFullDetail={true}
          isAdmin={false}
          isFinished={false}
          progressPct={0}
          assignedLibrary={null}
          paths={libraryPaths('lib-1')}
          audibleRegion="us"
          resolvedClientTarget={null}
          protocolHandlerEnabled={false}
          onOpenPathHistory={() => {}}
          onOpenClientFolderSetup={() => {}}
          onFinishedDateSaved={() => {}}
        />
      </MemoryRouter>
    );

    expect(container.textContent).toContain('1.0 KB');
    expect(container.textContent).toContain('Opus');

    const trackFallbackBook: BookDetail = {
      ...makeBookDetail(),
      tracks: [{ ...makeBookDetail().tracks[0]!, codec: 'aac' }],
    };

    rerender(
      <MemoryRouter>
        <BookMetadataGrid
          displayBook={trackFallbackBook}
          detail={trackFallbackBook}
          hasFullDetail={true}
          isAdmin={false}
          isFinished={false}
          progressPct={0}
          assignedLibrary={null}
          paths={libraryPaths('lib-1')}
          audibleRegion="us"
          resolvedClientTarget={null}
          protocolHandlerEnabled={false}
          onOpenPathHistory={() => {}}
          onOpenClientFolderSetup={() => {}}
          onFinishedDateSaved={() => {}}
        />
      </MemoryRouter>
    );

    expect(container.textContent).toContain('AAC');
  });

  it('links matched provider name to its web page and keeps timestamp toggle separate', () => {
    const matchedBook: BookDetail = {
      ...makeBookDetail(),
      isMatched: true,
      matchedSource: 'google_books',
      matchedSourceUrl: 'https://books.google.com/books?id=reborn5',
      matchedMethod: 'quick',
      matchedAt: '2026-06-15T12:00:00Z',
    };

    const { getByRole, container, rerender } = render(
      <MemoryRouter>
        <BookMetadataGrid
          displayBook={matchedBook}
          detail={matchedBook}
          hasFullDetail={true}
          isAdmin={true}
          isFinished={false}
          progressPct={0}
          assignedLibrary={null}
          paths={libraryPaths('lib-1')}
          audibleRegion="us"
          resolvedClientTarget={null}
          protocolHandlerEnabled={false}
          onOpenPathHistory={() => {}}
          onOpenClientFolderSetup={() => {}}
          onFinishedDateSaved={() => {}}
        />
      </MemoryRouter>
    );

    const providerLink = getByRole('link', { name: /google books/i });
    expect(providerLink.getAttribute('href')).toBe('https://books.google.com/books?id=reborn5');
    expect(providerLink.getAttribute('target')).toBe('_blank');
    expect(providerLink.getAttribute('rel')).toBe('noopener noreferrer');

    // Timestamp toggle is a separate sibling button (not wrapping the link)
    const dateToggle = getByRole('button', { name: /show match date/i });
    expect(dateToggle.contains(providerLink)).toBe(false);
    fireEvent.click(dateToggle);
    expect(dateToggle.getAttribute('aria-expanded')).toBe('true');

    // Manual match stays non-link
    const manualBook: BookDetail = {
      ...makeBookDetail(),
      isMatched: true,
      matchedSource: 'manual',
      matchedSourceUrl: null,
      matchedMethod: 'manual',
      matchedAt: '2026-06-15T12:00:00Z',
    };

    rerender(
      <MemoryRouter>
        <BookMetadataGrid
          displayBook={manualBook}
          detail={manualBook}
          hasFullDetail={true}
          isAdmin={true}
          isFinished={false}
          progressPct={0}
          assignedLibrary={null}
          paths={libraryPaths('lib-1')}
          audibleRegion="us"
          resolvedClientTarget={null}
          protocolHandlerEnabled={false}
          onOpenPathHistory={() => {}}
          onOpenClientFolderSetup={() => {}}
          onFinishedDateSaved={() => {}}
        />
      </MemoryRouter>
    );

    expect(container.querySelector('a[href*="books.google.com"]')).toBeNull();
    expect(container.textContent).toContain('Manual');
  });
});

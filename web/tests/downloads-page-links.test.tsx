import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import type { DownloadEntry } from '../src/context/DownloadsContext';
import type { DownloadsSeriesGroup } from '../src/lib/downloads-view';
import {
  DownloadedBookIdentity,
  DownloadedSeriesIdentity,
  getDeleteDownloadModalCopy,
} from '../src/pages/DownloadsPage';

const sampleBook: DownloadEntry = {
  bookId: 'book-5',
  libraryId: 'lib-scifi',
  title: 'Death World',
  author: 'B. V. Larson',
  series: 'Undying Mercenaries',
  seriesId: 'series-1',
  seriesIndex: '5',
  coverUrl: '/api/books/book-5/cover',
  localCoverObjectUrl: null,
  status: 'downloaded',
  bytesDownloaded: 379 * 1024 * 1024,
  totalBytes: 379 * 1024 * 1024,
  bytesPerSec: 0,
  durationSec: 46440,
  downloadedAt: '2026-01-01T00:00:00.000Z',
  error: null,
  syncStatus: 'current',
  tracks: [],
  progress: {
    bookId: 'book-5',
    trackId: 'track-1',
    positionSec: 464,
    isFinished: false,
    finishedAt: null,
    clientUpdatedAt: '2026-01-01T00:00:00.000Z',
    serverUpdatedAt: '2026-01-01T00:00:00.000Z',
  },
};

const sampleSeriesGroup: DownloadsSeriesGroup = {
  kind: 'series',
  key: 'series:series-1',
  seriesId: 'series-1',
  seriesName: 'Undying Mercenaries',
  libraryId: 'lib-scifi',
  primaryAuthor: 'B. V. Larson',
  books: [sampleBook],
  coverEntries: [sampleBook],
  totalInSeriesDownloaded: 1,
  totalBytes: sampleBook.totalBytes,
  totalDurationSec: sampleBook.durationSec,
  latestDownloadedAt: sampleBook.downloadedAt,
  earliestDownloadedAt: sampleBook.downloadedAt,
  lastPlayedAt: '2026-01-01T00:00:00.000Z',
  finishedCount: 0,
  inProgressCount: 1,
  progressRatio: 0.01,
  hasUpdateAvailable: false,
  hasRemoved: false,
};

function extractAnchors(html: string): string[] {
  return Array.from(html.matchAll(/<a\b[\s\S]*?<\/a>/g), (m) => m[0]);
}

describe('DownloadsPage cover-only detail links', () => {
  it('links only the book cover art and leaves book title and series subtitle as plain text', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <DownloadedBookIdentity
          entry={sampleBook}
          coverVersion={1}
          showSeriesLine
          showSequenceBadge
        />
      </MemoryRouter>
    );

    const anchors = extractAnchors(html);
    expect(anchors).toHaveLength(1);
    expect(anchors[0]).toContain('href="/books/book-5"');
    expect(anchors[0]).toContain('aria-label="Open Death World details"');
    expect(anchors[0]).not.toContain('>Death World<');
    expect(anchors[0]).not.toContain('Undying Mercenaries');
    expect(html).toContain('Death World');
    expect(html).toContain('Undying Mercenaries');
  });

  it('links only the series cover art when online and leaves the series title as plain text', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <DownloadedSeriesIdentity
          row={sampleSeriesGroup}
          isOnline
          coverVersion={1}
          countLabel="1 book"
          progressPct={1}
        />
      </MemoryRouter>
    );

    const anchors = extractAnchors(html);
    expect(anchors).toHaveLength(1);
    expect(anchors[0]).toContain('href="/library/lib-scifi/series/series-1"');
    expect(anchors[0]).toContain('aria-label="Open Undying Mercenaries series details"');
    expect(anchors[0]).not.toContain('>Undying Mercenaries<');
    expect(html).toContain('Undying Mercenaries');
  });

  it('renders no links on series rows when offline or without a seriesId', () => {
    const offlineHtml = renderToStaticMarkup(
      <MemoryRouter>
        <DownloadedSeriesIdentity
          row={sampleSeriesGroup}
          isOnline={false}
          coverVersion={1}
          countLabel="1 book"
          progressPct={1}
        />
      </MemoryRouter>
    );
    expect(extractAnchors(offlineHtml)).toHaveLength(0);

    const noIdHtml = renderToStaticMarkup(
      <MemoryRouter>
        <DownloadedSeriesIdentity
          row={{ ...sampleSeriesGroup, seriesId: null }}
          isOnline
          coverVersion={1}
          countLabel="1 book"
          progressPct={1}
        />
      </MemoryRouter>
    );
    expect(extractAnchors(noIdHtml)).toHaveLength(0);
  });
});

describe('getDeleteDownloadModalCopy', () => {
  it('builds modal copy for a single synced book download', () => {
    const copy = getDeleteDownloadModalCopy({ kind: 'book', entry: sampleBook });
    expect(copy.title).toBe('Delete Download');
    expect(copy.confirmLabel).toBe('Delete');
    expect(copy.description).toContain('Death World');
    expect(copy.description).toContain('379.0 MB');
    expect(copy.description).toContain('stream it from the server');
    expect(copy.warning).toBeNull();
  });

  it('includes a server-removed warning for a removed book download', () => {
    const copy = getDeleteDownloadModalCopy({
      kind: 'book',
      entry: { ...sampleBook, syncStatus: 'removed' },
    });
    expect(copy.description).toContain('listening progress is preserved');
    expect(copy.warning).toContain('removed from the server');
  });

  it('builds modal copy for single-book and multi-book series downloads', () => {
    const singleCopy = getDeleteDownloadModalCopy({ kind: 'series', group: sampleSeriesGroup });
    expect(singleCopy.title).toBe('Delete Download');
    expect(singleCopy.confirmLabel).toBe('Delete');
    expect(singleCopy.description).toContain('downloaded book');
    expect(singleCopy.description).toContain('Undying Mercenaries');
    expect(singleCopy.warning).toBeNull();

    const multiCopy = getDeleteDownloadModalCopy({
      kind: 'series',
      group: {
        ...sampleSeriesGroup,
        books: [sampleBook, { ...sampleBook, bookId: 'book-6', title: 'Home World' }],
        totalBytes: sampleBook.totalBytes * 2,
        hasRemoved: true,
      },
    });
    expect(multiCopy.title).toBe('Delete Series Downloads');
    expect(multiCopy.confirmLabel).toBe('Delete 2 Downloads');
    expect(multiCopy.description).toContain('2 downloaded books');
    expect(multiCopy.warning).toContain('removed from the server');
  });
});

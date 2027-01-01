import { describe, expect, test } from 'bun:test';
import type { DownloadEntry } from '../src/context/DownloadsContext';
import {
  buildDownloadsRows,
  compareDownloadEntries,
  DEFAULT_DOWNLOADS_FILTER_STATE,
  DEFAULT_DOWNLOADS_VIEW_PREFS,
  extractDownloadAuthors,
  filterDownloadEntries,
  getEntryListeningStatus,
  hasActiveDownloadsFilters,
  loadDownloadsViewPrefs,
  saveDownloadsViewPrefs,
  stripLeadingArticle,
} from '../src/lib/downloads-view';

function makeEntry(overrides: Partial<DownloadEntry> = {}): DownloadEntry {
  return {
    bookId: 'book-1',
    title: 'Sample Book',
    author: 'Jane Doe',
    coverUrl: null,
    durationSec: 3600,
    status: 'downloaded',
    bytesDownloaded: 100_000_000,
    totalBytes: 100_000_000,
    error: null,
    downloadedAt: '2026-11-20T10:00:00.000Z',
    progress: null,
    ...overrides,
  };
}

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe('stripLeadingArticle', () => {
  test('strips The / A / An case-insensitively without mutating standalone words', () => {
    expect(stripLeadingArticle('The Way of Kings')).toBe('Way of Kings');
    expect(stripLeadingArticle('a Wizard of Earthsea')).toBe('Wizard of Earthsea');
    expect(stripLeadingArticle('An Echo of Things to Come')).toBe('Echo of Things to Come');
    expect(stripLeadingArticle('There Is No Antimemetics Division')).toBe(
      'There Is No Antimemetics Division'
    );
    expect(stripLeadingArticle('The')).toBe('The');
  });
});

describe('filterDownloadEntries & extractDownloadAuthors', () => {
  const entries: DownloadEntry[] = [
    makeEntry({
      bookId: 'b1',
      title: 'The Way of Kings',
      author: 'Brandon Sanderson',
      series: 'The Stormlight Archive',
      seriesIndex: '1',
      syncStatus: 'current',
      progress: {
        bookId: 'b1',
        trackId: 't1',
        positionSec: 1800,
        isFinished: false,
        finishedAt: null,
        clientUpdatedAt: '2026-11-21T10:00:00Z',
        serverUpdatedAt: '2026-11-21T10:00:00Z',
      },
    }),
    makeEntry({
      bookId: 'b2',
      title: 'Words of Radiance',
      author: 'Brandon Sanderson',
      series: 'The Stormlight Archive',
      seriesIndex: '2',
      syncStatus: 'update_available',
      progress: {
        bookId: 'b2',
        trackId: 't2',
        positionSec: 0,
        isFinished: true,
        finishedAt: '2026-11-22T10:00:00Z',
        clientUpdatedAt: '2026-11-22T10:00:00Z',
        serverUpdatedAt: '2026-11-22T10:00:00Z',
      },
    }),
    makeEntry({
      bookId: 'b3',
      title: 'Project Hail Mary',
      author: 'Andy Weir',
      syncStatus: 'removed',
      progress: null,
    }),
    makeEntry({
      bookId: 'b4',
      title: 'Single Track Reset',
      author: 'Andy Weir',
      tracks: [{ id: 'tr1', fingerprint: 'fp', sizeBytes: 10, durationSec: 100 }],
      progress: {
        bookId: 'b4',
        trackId: 'tr1',
        positionSec: 0,
        isFinished: false,
        finishedAt: null,
        clientUpdatedAt: '2026-11-20T00:00:00Z',
        serverUpdatedAt: '2026-11-20T00:00:00Z',
      },
    }),
  ];

  test('extracts unique authors in natural order', () => {
    expect(extractDownloadAuthors(entries)).toEqual(['Andy Weir', 'Brandon Sanderson']);
  });

  test('classifies listening status accurately including single-file 0:00 edge case', () => {
    expect(getEntryListeningStatus(entries[0]!)).toBe('in_progress');
    expect(getEntryListeningStatus(entries[1]!)).toBe('finished');
    expect(getEntryListeningStatus(entries[2]!)).toBe('unstarted');
    expect(getEntryListeningStatus(entries[3]!)).toBe('unstarted');
  });

  test('filters by query (title, author, series), progress, sync, and author', () => {
    expect(
      filterDownloadEntries(entries, {
        ...DEFAULT_DOWNLOADS_FILTER_STATE,
        query: 'stormlight',
      }).map((b) => b.bookId)
    ).toEqual(['b1', 'b2']);

    expect(
      filterDownloadEntries(entries, { ...DEFAULT_DOWNLOADS_FILTER_STATE, query: 'weir' }).map(
        (b) => b.bookId
      )
    ).toEqual(['b3', 'b4']);

    expect(
      filterDownloadEntries(entries, {
        ...DEFAULT_DOWNLOADS_FILTER_STATE,
        progress: 'in_progress',
      }).map((b) => b.bookId)
    ).toEqual(['b1']);

    expect(
      filterDownloadEntries(entries, {
        ...DEFAULT_DOWNLOADS_FILTER_STATE,
        progress: 'finished',
      }).map((b) => b.bookId)
    ).toEqual(['b2']);

    expect(
      filterDownloadEntries(entries, {
        ...DEFAULT_DOWNLOADS_FILTER_STATE,
        sync: 'update_available',
      }).map((b) => b.bookId)
    ).toEqual(['b2']);

    expect(
      filterDownloadEntries(entries, {
        ...DEFAULT_DOWNLOADS_FILTER_STATE,
        sync: 'removed',
      }).map((b) => b.bookId)
    ).toEqual(['b3']);

    expect(
      filterDownloadEntries(entries, {
        ...DEFAULT_DOWNLOADS_FILTER_STATE,
        author: 'Brandon Sanderson',
        progress: 'in_progress',
      }).map((b) => b.bookId)
    ).toEqual(['b1']);

    expect(hasActiveDownloadsFilters(DEFAULT_DOWNLOADS_FILTER_STATE)).toBe(false);
    expect(
      hasActiveDownloadsFilters({ ...DEFAULT_DOWNLOADS_FILTER_STATE, author: 'Andy Weir' })
    ).toBe(true);
  });
});

describe('buildDownloadsRows & sorting', () => {
  const s10 = makeEntry({
    bookId: 's10',
    title: 'Rhythm of War',
    author: 'Brandon Sanderson',
    series: 'The Stormlight Archive',
    seriesId: 'series-stormlight',
    libraryId: 'lib-1',
    seriesIndex: '4',
    downloadedAt: '2026-11-25T12:00:00Z',
    totalBytes: 400,
    durationSec: 4000,
  });
  const s2 = makeEntry({
    bookId: 's2',
    title: 'Words of Radiance',
    author: 'Brandon Sanderson',
    series: 'The Stormlight Archive',
    seriesId: 'series-stormlight',
    libraryId: 'lib-1',
    seriesIndex: '2',
    downloadedAt: '2026-11-21T12:00:00Z',
    totalBytes: 300,
    durationSec: 3000,
    progress: {
      bookId: 's2',
      trackId: 't2',
      positionSec: 1500,
      isFinished: false,
      finishedAt: null,
      clientUpdatedAt: '2026-11-24T12:00:00Z',
      serverUpdatedAt: '2026-11-24T12:00:00Z',
    },
  });
  const sNovella = makeEntry({
    bookId: 's25',
    title: 'Edgedancer',
    author: 'Brandon Sanderson',
    series: 'The Stormlight Archive',
    seriesIndex: '2.5',
    downloadedAt: '2026-11-22T12:00:00Z',
    totalBytes: 100,
    durationSec: 1000,
  });
  const s1 = makeEntry({
    bookId: 's1',
    title: 'The Way of Kings',
    author: 'Brandon Sanderson',
    series: 'The Stormlight Archive',
    seriesIndex: '1',
    downloadedAt: '2026-11-20T12:00:00Z',
    totalBytes: 200,
    durationSec: 2000,
    progress: {
      bookId: 's1',
      trackId: 't1',
      positionSec: 0,
      isFinished: true,
      finishedAt: '2026-11-23T12:00:00Z',
      clientUpdatedAt: '2026-11-23T12:00:00Z',
      serverUpdatedAt: '2026-11-23T12:00:00Z',
    },
  });
  const soloSeries = makeEntry({
    bookId: 'dune1',
    title: 'Dune',
    author: 'Frank Herbert',
    series: 'Dune',
    seriesId: 'series-dune',
    seriesIndex: '1',
    downloadedAt: '2026-11-23T12:00:00Z',
    totalBytes: 500,
    durationSec: 5000,
  });
  const standalone = makeEntry({
    bookId: 'hail',
    title: 'A Hail Mary',
    author: 'Andy Weir',
    downloadedAt: '2026-11-24T12:00:00Z',
    totalBytes: 1500,
    durationSec: 12000,
    progress: {
      bookId: 'hail',
      trackId: 'th',
      positionSec: 9000,
      isFinished: false,
      finishedAt: null,
      clientUpdatedAt: '2026-11-26T12:00:00Z',
      serverUpdatedAt: '2026-11-26T12:00:00Z',
    },
  });

  const all = [s10, s2, sNovella, s1, soloSeries, standalone];

  test('groups books by series, keeps 1-book series grouped, orders series books by sequence, and interleaves standalone books', () => {
    const rows = buildDownloadsRows(all, all, {
      groupBySeries: true,
      sort: 'recent',
      direction: 'desc',
    });

    // Latest download: Stormlight (Nov 25) -> standalone (Nov 24) -> Dune (Nov 23)
    expect(
      rows.map((r) => (r.kind === 'series' ? `S:${r.seriesName}` : `B:${r.entry.bookId}`))
    ).toEqual(['S:The Stormlight Archive', 'B:hail', 'S:Dune']);

    const stormlight = rows[0]!;
    expect(stormlight.kind).toBe('series');
    if (stormlight.kind === 'series') {
      expect(stormlight.books.map((b) => b.bookId)).toEqual(['s1', 's2', 's25', 's10']);
      expect(stormlight.totalBytes).toBe(1000);
      expect(stormlight.totalDurationSec).toBe(10000);
      expect(stormlight.finishedCount).toBe(1);
      expect(stormlight.inProgressCount).toBe(1);
      expect(stormlight.seriesId).toBe('series-stormlight');
      expect(stormlight.libraryId).toBe('lib-1');
    }
  });

  test('sorts top-level rows by title ignoring leading articles (asc and desc)', () => {
    // Dune, (A) Hail Mary, (The) Stormlight Archive
    const asc = buildDownloadsRows(all, all, {
      groupBySeries: true,
      sort: 'title',
      direction: 'asc',
    });
    expect(asc.map((r) => (r.kind === 'series' ? r.seriesName : r.entry.title))).toEqual([
      'Dune',
      'A Hail Mary',
      'The Stormlight Archive',
    ]);

    const desc = buildDownloadsRows(all, all, {
      groupBySeries: true,
      sort: 'title',
      direction: 'desc',
    });
    expect(desc.map((r) => (r.kind === 'series' ? r.seriesName : r.entry.title))).toEqual([
      'The Stormlight Archive',
      'A Hail Mary',
      'Dune',
    ]);
  });

  test('sorts top-level rows by author, size, duration, and progress', () => {
    const byAuthor = buildDownloadsRows(all, all, {
      groupBySeries: true,
      sort: 'author',
      direction: 'asc',
    });
    expect(byAuthor.map((r) => (r.kind === 'series' ? r.primaryAuthor : r.entry.author))).toEqual([
      'Andy Weir',
      'Brandon Sanderson',
      'Frank Herbert',
    ]);

    const bySize = buildDownloadsRows(all, all, {
      groupBySeries: true,
      sort: 'size',
      direction: 'desc',
    });
    expect(bySize.map((r) => (r.kind === 'series' ? r.totalBytes : r.entry.totalBytes))).toEqual([
      1500, 1000, 500,
    ]);

    const byDuration = buildDownloadsRows(all, all, {
      groupBySeries: true,
      sort: 'duration',
      direction: 'desc',
    });
    expect(
      byDuration.map((r) => (r.kind === 'series' ? r.totalDurationSec : r.entry.durationSec))
    ).toEqual([12000, 10000, 5000]);

    // Hail Mary is 9000/12000 = 0.75, Stormlight is (2000 + 1500)/10000 = 0.35, Dune is 0
    const byProgress = buildDownloadsRows(all, all, {
      groupBySeries: true,
      sort: 'progress',
      direction: 'desc',
    });
    expect(byProgress.map((r) => (r.kind === 'series' ? r.seriesName : r.entry.title))).toEqual([
      'A Hail Mary',
      'The Stormlight Archive',
      'Dune',
    ]);
  });

  test('preserves totalInSeriesDownloaded when filtered', () => {
    const filtered = filterDownloadEntries(all, {
      ...DEFAULT_DOWNLOADS_FILTER_STATE,
      progress: 'finished',
    });
    const rows = buildDownloadsRows(filtered, all, {
      groupBySeries: true,
      sort: 'recent',
      direction: 'desc',
    });
    expect(rows).toHaveLength(1);
    const first = rows[0]!;
    expect(first.kind).toBe('series');
    if (first.kind === 'series') {
      expect(first.books.map((b) => b.bookId)).toEqual(['s1']);
      expect(first.totalInSeriesDownloaded).toBe(4);
    }
  });

  test('flat mode returns all filtered books sorted by selected field', () => {
    const rows = buildDownloadsRows([s1, standalone, soloSeries], all, {
      groupBySeries: false,
      sort: 'title',
      direction: 'asc',
    });
    expect(rows.every((r) => r.kind === 'book')).toBe(true);
    expect(rows.map((r) => (r.kind === 'book' ? r.entry.title : ''))).toEqual([
      'Dune',
      'A Hail Mary',
      'The Way of Kings',
    ]);

    // Missing authors sort last regardless of direction
    const noAuthor = makeEntry({ bookId: 'na', title: 'AAA', author: null });
    expect(compareDownloadEntries(noAuthor, soloSeries, 'author', 'asc')).toBeGreaterThan(0);
    expect(compareDownloadEntries(noAuthor, soloSeries, 'author', 'desc')).toBeGreaterThan(0);
  });
});

describe('loadDownloadsViewPrefs & saveDownloadsViewPrefs', () => {
  test('persists and sanitizes preferences safely', () => {
    const storage = createMemoryStorage();
    expect(loadDownloadsViewPrefs(storage)).toEqual(DEFAULT_DOWNLOADS_VIEW_PREFS);

    saveDownloadsViewPrefs({ groupBySeries: false, sort: 'size', direction: 'asc' }, storage);
    expect(loadDownloadsViewPrefs(storage)).toEqual({
      groupBySeries: false,
      sort: 'size',
      direction: 'asc',
    });

    storage.setItem(
      'audiobook_downloads_view_prefs',
      JSON.stringify({ groupBySeries: 'nope', sort: 'invalid', direction: 'sideways' })
    );
    expect(loadDownloadsViewPrefs(storage)).toEqual(DEFAULT_DOWNLOADS_VIEW_PREFS);

    storage.setItem('audiobook_downloads_view_prefs', '{broken json');
    expect(loadDownloadsViewPrefs(storage)).toEqual(DEFAULT_DOWNLOADS_VIEW_PREFS);
  });
});

describe('multi-track overallPositionSec progress ratio & series badges (M2)', () => {
  test('uses overallPositionSec or sums prior track durations for multi-track books', () => {
    const multiWithOverall = makeEntry({
      bookId: 'mt-1',
      title: 'Multi With Overall',
      series: 'Multi Series',
      seriesId: 'ms-1',
      seriesIndex: '1',
      durationSec: 1000,
      tracks: [
        { id: 't1', sizeBytes: 100, durationSec: 500 },
        { id: 't2', sizeBytes: 100, durationSec: 500 },
      ],
      progress: {
        bookId: 'mt-1',
        trackId: 't2',
        positionSec: 50,
        overallPositionSec: 550,
        isFinished: false,
        finishedAt: null,
        clientUpdatedAt: '2026-12-01T00:00:00Z',
        serverUpdatedAt: '2026-12-01T00:00:00Z',
      },
    });
    const multiFallbackSum = makeEntry({
      bookId: 'mt-2',
      title: 'Multi Fallback Sum',
      series: 'Multi Series',
      seriesId: 'ms-1',
      seriesIndex: '2',
      durationSec: 1000,
      tracks: [
        { id: 't1', sizeBytes: 100, durationSec: 600 },
        { id: 't2', sizeBytes: 100, durationSec: 400 },
      ],
      progress: {
        bookId: 'mt-2',
        trackId: 't2',
        positionSec: 200,
        isFinished: false,
        finishedAt: null,
        clientUpdatedAt: '2026-12-01T00:00:00Z',
        serverUpdatedAt: '2026-12-01T00:00:00Z',
      },
    });

    const rows = buildDownloadsRows(
      [multiWithOverall, multiFallbackSum],
      [multiWithOverall, multiFallbackSum],
      { groupBySeries: true, sort: 'progress', direction: 'desc' }
    );
    expect(rows).toHaveLength(1);
    const seriesRow = rows[0]!;
    expect(seriesRow.kind).toBe('series');
    if (seriesRow.kind === 'series') {
      // 550 + (600 + 200) = 1350s listened out of 2000s total -> 0.675 (NOT 250 / 2000 = 0.125!)
      expect(seriesRow.progressRatio).toBeCloseTo(0.675, 5);
    }

    const flatDesc = buildDownloadsRows(
      [multiWithOverall, multiFallbackSum],
      [multiWithOverall, multiFallbackSum],
      { groupBySeries: false, sort: 'progress', direction: 'desc' }
    );
    expect(flatDesc.map((r) => (r.kind === 'book' ? r.entry.bookId : ''))).toEqual([
      'mt-2',
      'mt-1',
    ]);
  });
});

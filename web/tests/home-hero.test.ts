import { describe, expect, it } from 'bun:test';
import { formatInProgressMeta, getHomeSurpriseMePool, resolveHomeHero } from '../src/lib/home-hero';
import type { BookSummary, Progress } from '../src/types/api';

function makeProgress(overrides: Partial<Progress> = {}): Progress {
  return {
    bookId: 'book-1',
    trackId: 'track-1',
    positionSec: 120,
    isFinished: false,
    finishedAt: null,
    clientUpdatedAt: '2026-11-25T16:00:00.000Z',
    serverUpdatedAt: '2026-11-25T16:00:00.000Z',
    ...overrides,
  };
}

function makeBook(overrides: Partial<BookSummary> = {}): BookSummary {
  const id = overrides.id ?? 'book-1';
  return {
    id,
    libraryId: 'lib-scifi',
    title: 'Sample Book',
    subtitle: null,
    author: 'Author Name',
    narrator: null,
    series: null,
    seriesIndex: null,
    authors: [],
    narrators: [],
    seriesList: [],
    publisher: null,
    description: null,
    publishedYear: null,
    publishedDate: null,
    genres: [],
    tags: [],
    language: null,
    asin: null,
    isbn: null,
    explicit: false,
    abridged: false,
    durationSec: 36000,
    sizeBytes: 0,
    chapterCount: 0,
    isSingleFile: true,
    isOrganized: null,
    organizedAt: null,
    fileMetadataSynced: null,
    fileMetadataDiffCount: null,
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
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    progress: makeProgress({ bookId: id }),
    ...overrides,
  };
}

describe('resolveHomeHero', () => {
  it('prioritizes a same-library active book and excludes it from otherContinueListening', () => {
    const bookA = makeBook({ id: 'a', title: 'Book A' });
    const bookB = makeBook({ id: 'b', title: 'Book B' });
    const bookById = new Map([
      [bookA.id, bookA],
      [bookB.id, bookB],
    ]);

    const res = resolveHomeHero({
      activeBook: bookB,
      isPlaying: false,
      bookById,
      inProgressBooks: [bookA, bookB],
    });

    expect(res.heroBook?.id).toBe('b');
    expect(res.otherContinueListening.map((b) => b.id)).toEqual(['a']);
    expect(res.inProgressCount).toBe(2);
  });

  it('ignores a cross-library active book while playing and shows the current library hero instead', () => {
    const scifiBook1 = makeBook({ id: 'scifi-1', libraryId: 'lib-scifi', title: 'Left Hand' });
    const scifiBook2 = makeBook({ id: 'scifi-2', libraryId: 'lib-scifi', title: 'Right Hand' });
    const litrpgBook = makeBook({
      id: 'litrpg-1',
      libraryId: 'lib-litrpg',
      title: 'Murder Medic 1',
    });
    const bookById = new Map([
      [scifiBook1.id, scifiBook1],
      [scifiBook2.id, scifiBook2],
    ]);

    const res = resolveHomeHero({
      activeBook: litrpgBook,
      isPlaying: true,
      bookById,
      inProgressBooks: [scifiBook1, scifiBook2],
    });

    expect(res.heroBook?.id).toBe('scifi-1');
    expect(res.otherContinueListening.map((b) => b.id)).toEqual(['scifi-2']);
    expect(res.inProgressCount).toBe(2);
  });

  it('ignores a paused cross-library active book and falls back to the current library hero', () => {
    const scifiBook1 = makeBook({ id: 'scifi-1', libraryId: 'lib-scifi' });
    const scifiBook2 = makeBook({ id: 'scifi-2', libraryId: 'lib-scifi' });
    const litrpgBook = makeBook({ id: 'litrpg-1', libraryId: 'lib-litrpg' });

    const res = resolveHomeHero({
      activeBook: litrpgBook,
      isPlaying: false,
      bookById: new Map([
        [scifiBook1.id, scifiBook1],
        [scifiBook2.id, scifiBook2],
      ]),
      inProgressBooks: [scifiBook1, scifiBook2],
    });

    expect(res.heroBook?.id).toBe('scifi-1');
    expect(res.otherContinueListening.map((b) => b.id)).toEqual(['scifi-2']);
  });

  it('shows a finished same-library book in hero while actively playing, but ignores a finished cross-library book', () => {
    const scifiBook = makeBook({ id: 'scifi-1', libraryId: 'lib-scifi' });
    const finishedSame = makeBook({
      id: 'scifi-fin',
      libraryId: 'lib-scifi',
      progress: makeProgress({ bookId: 'scifi-fin', isFinished: true }),
    });
    const finishedOther = makeBook({
      id: 'other-fin',
      libraryId: 'lib-other',
      progress: makeProgress({ bookId: 'other-fin', isFinished: true }),
    });

    const sameRes = resolveHomeHero({
      activeBook: finishedSame,
      isPlaying: true,
      bookById: new Map([
        [scifiBook.id, scifiBook],
        [finishedSame.id, finishedSame],
      ]),
      inProgressBooks: [scifiBook],
    });
    expect(sameRes.heroBook?.id).toBe('scifi-fin');
    expect(sameRes.otherContinueListening.map((b) => b.id)).toEqual(['scifi-1']);

    const crossRes = resolveHomeHero({
      activeBook: finishedOther,
      isPlaying: true,
      bookById: new Map([[scifiBook.id, scifiBook]]),
      inProgressBooks: [scifiBook],
    });
    expect(crossRes.heroBook?.id).toBe('scifi-1');
    expect(crossRes.otherContinueListening).toEqual([]);
  });

  it('falls back to current library in-progress book when active book is finished and paused, or null when empty', () => {
    const scifiBook1 = makeBook({ id: 'scifi-1', libraryId: 'lib-scifi' });
    const scifiBook2 = makeBook({ id: 'scifi-2', libraryId: 'lib-scifi' });
    const finishedSame = makeBook({
      id: 'scifi-fin',
      libraryId: 'lib-scifi',
      progress: makeProgress({ bookId: 'scifi-fin', isFinished: true }),
    });
    const litrpgBook = makeBook({ id: 'litrpg-1', libraryId: 'lib-litrpg' });

    const finishedPausedRes = resolveHomeHero({
      activeBook: finishedSame,
      isPlaying: false,
      bookById: new Map([
        [scifiBook1.id, scifiBook1],
        [scifiBook2.id, scifiBook2],
        [finishedSame.id, finishedSame],
      ]),
      inProgressBooks: [scifiBook1, scifiBook2],
    });
    expect(finishedPausedRes.heroBook?.id).toBe('scifi-1');
    expect(finishedPausedRes.otherContinueListening.map((b) => b.id)).toEqual(['scifi-2']);

    const emptyCrossRes = resolveHomeHero({
      activeBook: litrpgBook,
      isPlaying: true,
      bookById: new Map(),
      inProgressBooks: [],
    });
    expect(emptyCrossRes.heroBook).toBeNull();
    expect(emptyCrossRes.otherContinueListening).toEqual([]);

    const nullRes = resolveHomeHero({
      activeBook: null,
      isPlaying: false,
      bookById: new Map(),
      inProgressBooks: [],
    });
    expect(nullRes.heroBook).toBeNull();
    expect(nullRes.otherContinueListening).toEqual([]);
  });

  it('includes the hero book at the front of otherContinueListening when heroVisible is false', () => {
    const bookA = makeBook({ id: 'a', title: 'Book A' });
    const bookB = makeBook({ id: 'b', title: 'Book B' });
    const bookById = new Map([
      [bookA.id, bookA],
      [bookB.id, bookB],
    ]);

    // Without active book: keeps the top in-progress book in the shelf
    const noActiveRes = resolveHomeHero({
      activeBook: null,
      isPlaying: false,
      bookById,
      inProgressBooks: [bookA, bookB],
      heroVisible: false,
    });
    expect(noActiveRes.heroBook?.id).toBe('a');
    expect(noActiveRes.otherContinueListening.map((b) => b.id)).toEqual(['a', 'b']);
    expect(noActiveRes.inProgressCount).toBe(2);

    // With same-library active book: pins active book first without dropping it
    const activeRes = resolveHomeHero({
      activeBook: bookB,
      isPlaying: true,
      bookById,
      inProgressBooks: [bookA, bookB],
      heroVisible: false,
    });
    expect(activeRes.heroBook?.id).toBe('b');
    expect(activeRes.otherContinueListening.map((b) => b.id)).toEqual(['b', 'a']);
    expect(activeRes.inProgressCount).toBe(2);

    // Single in-progress book: shelf still renders it when hero is hidden
    const singleRes = resolveHomeHero({
      activeBook: null,
      isPlaying: false,
      bookById: new Map([[bookA.id, bookA]]),
      inProgressBooks: [bookA],
      heroVisible: false,
    });
    expect(singleRes.heroBook?.id).toBe('a');
    expect(singleRes.otherContinueListening.map((b) => b.id)).toEqual(['a']);
    expect(singleRes.inProgressCount).toBe(1);
  });
});

function makeSeriesBook(
  id: string,
  seriesId: string,
  seriesName: string,
  sequence: string | null,
  overrides: Partial<BookSummary> = {}
): BookSummary {
  return makeBook({
    id,
    title: `${seriesName} ${sequence ?? id}`,
    series: seriesName,
    seriesIndex: sequence,
    seriesList: [{ id: seriesId, name: seriesName, sequence }],
    progress: null,
    ...overrides,
  });
}

describe('getHomeSurpriseMePool', () => {
  it('returns an empty array for an empty library', () => {
    expect(getHomeSurpriseMePool([])).toEqual([]);
  });

  it('includes standalone unread books and only the lowest-numbered unread book per series regardless of input order', () => {
    const standalone = makeBook({ id: 'standalone-1', title: 'Standalone', progress: null });
    const s10 = makeSeriesBook('s-10', 'ser-1', 'Foundation', '10');
    const s2 = makeSeriesBook('s-2', 'ser-1', 'Foundation', '2');
    const s1 = makeSeriesBook('s-1', 'ser-1', 'Foundation', '1');

    const pool = getHomeSurpriseMePool([s10, standalone, s2, s1]);
    expect(pool.map((b) => b.id)).toEqual(['standalone-1', 's-1']);
  });

  it('picks the lowest-numbered unread book when earlier books in the series are finished', () => {
    const s1 = makeSeriesBook('s-1', 'ser-1', 'Expanse', '1', {
      progress: makeProgress({ bookId: 's-1', isFinished: true }),
    });
    const s2 = makeSeriesBook('s-2', 'ser-1', 'Expanse', '2');
    const s3 = makeSeriesBook('s-3', 'ser-1', 'Expanse', '3');

    const pool = getHomeSurpriseMePool([s3, s1, s2]);
    expect(pool.map((b) => b.id)).toEqual(['s-2']);
  });

  it('handles decimal and #-prefixed sequence numbers', () => {
    const novella = makeSeriesBook('s-0.5', 'ser-1', 'Stormlight', '#0.5');
    const book1 = makeSeriesBook('s-1', 'ser-1', 'Stormlight', '#1');
    const book2 = makeSeriesBook('s-2', 'ser-1', 'Stormlight', '#2');

    expect(getHomeSurpriseMePool([book2, book1, novella]).map((b) => b.id)).toEqual(['s-0.5']);

    const finishedNovella = makeSeriesBook('s-0.5', 'ser-1', 'Stormlight', '#0.5', {
      progress: makeProgress({ bookId: 's-0.5', isFinished: true }),
    });
    expect(getHomeSurpriseMePool([book2, book1, finishedNovella]).map((b) => b.id)).toEqual([
      's-1',
    ]);
  });

  it('excludes a series whose lowest unfinished book is currently in progress when other unread books exist, and falls back to its lowest unread book otherwise', () => {
    const standalone = makeBook({ id: 'standalone-1', progress: null });
    const s1InProgress = makeSeriesBook('s-1', 'ser-1', 'Dune', '1', {
      progress: makeProgress({ bookId: 's-1', positionSec: 300, isFinished: false }),
    });
    const s2Unread = makeSeriesBook('s-2', 'ser-1', 'Dune', '2');
    const s3Unread = makeSeriesBook('s-3', 'ser-1', 'Dune', '3');

    expect(
      getHomeSurpriseMePool([standalone, s3Unread, s1InProgress, s2Unread]).map((b) => b.id)
    ).toEqual(['standalone-1']);

    expect(getHomeSurpriseMePool([s3Unread, s1InProgress, s2Unread]).map((b) => b.id)).toEqual([
      's-2',
    ]);
  });

  it('excludes fully finished series when unread books exist', () => {
    const standalone = makeBook({ id: 'standalone-1', progress: null });
    const finishedSeries1 = makeSeriesBook('f-1', 'ser-done', 'Done Trilogy', '1', {
      progress: makeProgress({ bookId: 'f-1', isFinished: true }),
    });
    const finishedSeries2 = makeSeriesBook('f-2', 'ser-done', 'Done Trilogy', '2', {
      progress: makeProgress({ bookId: 'f-2', isFinished: true }),
    });

    expect(
      getHomeSurpriseMePool([finishedSeries1, finishedSeries2, standalone]).map((b) => b.id)
    ).toEqual(['standalone-1']);
  });

  it('falls back to standalone books and only the lowest-numbered book of each series when all books are finished', () => {
    const standalone = makeBook({
      id: 'standalone-1',
      progress: makeProgress({ bookId: 'standalone-1', isFinished: true }),
    });
    const s1 = makeSeriesBook('s-1', 'ser-1', 'Mistborn', '1', {
      progress: makeProgress({ bookId: 's-1', isFinished: true }),
    });
    const s2 = makeSeriesBook('s-2', 'ser-1', 'Mistborn', '2', {
      progress: makeProgress({ bookId: 's-2', isFinished: true }),
    });
    const s3 = makeSeriesBook('s-3', 'ser-1', 'Mistborn', '3', {
      progress: makeProgress({ bookId: 's-3', isFinished: true }),
    });

    expect(getHomeSurpriseMePool([s3, s1, standalone, s2]).map((b) => b.id)).toEqual([
      'standalone-1',
      's-1',
    ]);
  });

  it('groups and orders books using legacy series and seriesIndex fields when seriesList is empty', () => {
    const leg3 = makeBook({
      id: 'leg-3',
      title: 'Legacy 3',
      series: 'Legacy Saga',
      seriesIndex: '3',
      seriesList: [],
      progress: null,
    });
    const leg1 = makeBook({
      id: 'leg-1',
      title: 'Legacy 1',
      series: 'Legacy Saga',
      seriesIndex: '1',
      seriesList: [],
      progress: null,
    });

    expect(getHomeSurpriseMePool([leg3, leg1]).map((b) => b.id)).toEqual(['leg-1']);
  });
});

describe('formatInProgressMeta', () => {
  it('shows a single furthest percentage when a hybrid book has both audio and ebook progress', () => {
    const audioAhead = makeBook({
      durationSec: 10_000,
      hasAudio: true,
      hasEbook: true,
      progress: makeProgress({ positionSec: 8_700 }),
      readingProgressSummary: {
        ebookId: 'ebk-1',
        chapterIndex: null,
        chapterTitle: null,
        fraction: 0.83,
        serverUpdatedAt: '2026-11-25T16:05:00.000Z',
      },
    });
    expect(formatInProgressMeta(audioAhead)).toBe('21m left · 87%');

    const ebookAhead = makeBook({
      durationSec: 10_000,
      hasAudio: true,
      hasEbook: true,
      progress: makeProgress({ positionSec: 4_000 }),
      readingProgressSummary: {
        ebookId: 'ebk-1',
        chapterIndex: null,
        chapterTitle: null,
        fraction: 0.83,
        serverUpdatedAt: '2026-11-25T16:05:00.000Z',
      },
    });
    expect(formatInProgressMeta(ebookAhead)).toBe('83% read');
  });

  it('shows reading percentage for ebook-only books', () => {
    const ebookOnly = makeBook({
      durationSec: 0,
      hasAudio: false,
      hasEbook: true,
      progress: null,
      readingProgressSummary: {
        ebookId: 'ebk-2',
        chapterIndex: null,
        chapterTitle: null,
        fraction: 0.42,
        serverUpdatedAt: '2026-11-25T16:05:00.000Z',
      },
    });
    expect(formatInProgressMeta(ebookOnly)).toBe('42% read');
  });
});

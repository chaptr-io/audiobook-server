import { describe, expect, it } from 'bun:test';
import type { BookSummary, Progress, SeriesSummary } from '../src/types/api';
import { isBookNearlyFinished } from '../src/lib/progress';
import { computeUpNextInSeries } from '../src/lib/up-next';

function makeProgress(overrides: Partial<Progress> = {}): Progress {
  return {
    bookId: 'book-1',
    trackId: 'track-1',
    positionSec: 0,
    playbackRate: 1,
    isFinished: false,
    finishedAt: null,
    clientUpdatedAt: '2026-01-01T00:00:00.000Z',
    serverUpdatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeBook(id: string, durationSec: number, progress: Progress | null = null): BookSummary {
  return {
    id,
    libraryId: 'lib-1',
    title: `Book ${id}`,
    authors: ['Author'],
    narrators: [],
    seriesName: 'Test Series',
    seriesSequence: null,
    durationSec,
    trackCount: 1,
    isSingleFile: true,
    coverPath: null,
    coverHash: null,
    addedAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    progress,
  } as unknown as BookSummary;
}

function makeSeries(id: string, bookIds: string[]): SeriesSummary {
  return {
    id,
    name: `Series ${id}`,
    bookCount: bookIds.length,
    updatedAt: '2026-01-01T00:00:00.000Z',
    books: bookIds.map((bookId, idx) => ({
      id: bookId,
      title: `Book ${bookId}`,
      sequence: String(idx + 1),
      coverPath: null,
      coverHash: null,
    })),
  } as unknown as SeriesSummary;
}

describe('isBookNearlyFinished', () => {
  it('returns true at >= 95% with <= 15 minutes remaining', () => {
    const durationSec = 4 * 3600; // 4h
    const book = makeBook(
      'b1',
      durationSec,
      makeProgress({ bookId: 'b1', positionSec: durationSec - 10 * 60 }) // ~95.8%, 10m left
    );
    expect(isBookNearlyFinished(book)).toBe(true);
  });

  it('returns false on a long book at 95% with > 15 minutes remaining', () => {
    const durationSec = 40 * 3600; // 40h
    const book = makeBook(
      'b1',
      durationSec,
      makeProgress({ bookId: 'b1', positionSec: Math.round(durationSec * 0.95) }) // 95%, 2h left
    );
    expect(isBookNearlyFinished(book)).toBe(false);
  });

  it('returns true on a long book at >= 98% regardless of remaining time', () => {
    const durationSec = 40 * 3600; // 40h
    const book = makeBook(
      'b1',
      durationSec,
      makeProgress({ bookId: 'b1', positionSec: Math.round(durationSec * 0.98) }) // 98%
    );
    expect(isBookNearlyFinished(book)).toBe(true);
  });

  it('returns false when finished, unstarted, or zero duration', () => {
    const finished = makeBook('b1', 3600, makeProgress({ bookId: 'b1', isFinished: true }));
    const unstarted = makeBook('b2', 3600, null);
    const zeroDur = makeBook('b3', 0, makeProgress({ bookId: 'b3', positionSec: 100 }));
    expect(isBookNearlyFinished(finished)).toBe(false);
    expect(isBookNearlyFinished(unstarted)).toBe(false);
    expect(isBookNearlyFinished(zeroDur)).toBe(false);
  });
});

describe('computeUpNextInSeries', () => {
  it('surfaces Book 2 when Book 1 is finished', () => {
    const b1 = makeBook(
      'b1',
      3600,
      makeProgress({ bookId: 'b1', isFinished: true, finishedAt: '2026-01-02T00:00:00.000Z' })
    );
    const b2 = makeBook('b2', 3600, null);
    const series = [makeSeries('s1', ['b1', 'b2'])];
    const result = computeUpNextInSeries(
      series,
      new Map([
        ['b1', b1],
        ['b2', b2],
      ])
    );
    expect(result.map((r) => r.book.id)).toEqual(['b2']);
  });

  it('surfaces Book 2 when Book 1 is nearly finished (96%, 10m remaining)', () => {
    const durationSec = 4 * 3600;
    const b1 = makeBook(
      'b1',
      durationSec,
      makeProgress({
        bookId: 'b1',
        positionSec: durationSec - 10 * 60,
        serverUpdatedAt: '2026-01-03T00:00:00.000Z',
      })
    );
    const b2 = makeBook('b2', durationSec, null);
    const series = [makeSeries('s1', ['b1', 'b2'])];
    const result = computeUpNextInSeries(
      series,
      new Map([
        ['b1', b1],
        ['b2', b2],
      ]),
      new Set(['b1'])
    );
    expect(result.map((r) => r.book.id)).toEqual(['b2']);
    expect(result[0]?.sortKey).toBe('2026-01-03T00:00:00.000Z');
  });

  it('does not surface Book 2 when long Book 1 is at 95% with 2h remaining', () => {
    const durationSec = 40 * 3600;
    const b1 = makeBook(
      'b1',
      durationSec,
      makeProgress({ bookId: 'b1', positionSec: Math.round(durationSec * 0.95) })
    );
    const b2 = makeBook('b2', durationSec, null);
    const series = [makeSeries('s1', ['b1', 'b2'])];
    const result = computeUpNextInSeries(
      series,
      new Map([
        ['b1', b1],
        ['b2', b2],
      ])
    );
    expect(result).toEqual([]);
  });

  it('does not surface Book 3 when Book 1 is nearly finished and Book 2 is in progress', () => {
    const durationSec = 4 * 3600;
    const b1 = makeBook(
      'b1',
      durationSec,
      makeProgress({ bookId: 'b1', positionSec: durationSec - 5 * 60 })
    );
    const b2 = makeBook('b2', durationSec, makeProgress({ bookId: 'b2', positionSec: 600 }));
    const b3 = makeBook('b3', durationSec, null);
    const series = [makeSeries('s1', ['b1', 'b2', 'b3'])];
    const result = computeUpNextInSeries(
      series,
      new Map([
        ['b1', b1],
        ['b2', b2],
        ['b3', b3],
      ])
    );
    expect(result).toEqual([]);
  });

  it('returns nothing when the final book in a series is nearly finished', () => {
    const durationSec = 4 * 3600;
    const b1 = makeBook('b1', durationSec, makeProgress({ bookId: 'b1', isFinished: true }));
    const b2 = makeBook(
      'b2',
      durationSec,
      makeProgress({ bookId: 'b2', positionSec: durationSec - 5 * 60 })
    );
    const series = [makeSeries('s1', ['b1', 'b2'])];
    const result = computeUpNextInSeries(
      series,
      new Map([
        ['b1', b1],
        ['b2', b2],
      ])
    );
    expect(result).toEqual([]);
  });
});

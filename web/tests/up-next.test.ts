import { describe, expect, it } from 'bun:test';
import { computeUpNextInSeries } from '../src/lib/up-next';
import type { BookSummary, SeriesSummary } from '../src/types/api';

function makeBook(
  id: string,
  opts?: {
    isFinished?: boolean;
    positionSec?: number;
    durationSec?: number;
    finishedAt?: string | null;
    serverUpdatedAt?: string | null;
  }
): BookSummary {
  const durationSec = opts?.durationSec ?? 3600;
  const positionSec = opts?.positionSec ?? 0;
  const isFinished = opts?.isFinished ?? false;
  return {
    id,
    title: `Book ${id}`,
    durationSec,
    isSingleFile: true,
    progress:
      isFinished || positionSec > 0
        ? {
            bookId: id,
            trackId: null,
            positionSec,
            durationSec,
            isFinished,
            finishedAt: opts?.finishedAt ?? null,
            serverUpdatedAt: opts?.serverUpdatedAt ?? null,
          }
        : null,
  } as unknown as BookSummary;
}

function makeSeries(
  id: string,
  name: string,
  books: Array<{ id: string; sequence?: string | null }>,
  updatedAt = '2026-01-01T00:00:00Z'
): SeriesSummary {
  return {
    id,
    name,
    bookCount: books.length,
    updatedAt,
    books: books.map((b) => ({ id: b.id, sequence: b.sequence ?? null })),
  } as unknown as SeriesSummary;
}

describe('computeUpNextInSeries', () => {
  it('returns the first unstarted book for series with at least one finished book', () => {
    const b1 = makeBook('b1', { isFinished: true, finishedAt: '2026-02-01T00:00:00Z' });
    const b2 = makeBook('b2');
    const b3 = makeBook('b3');
    const bookById = new Map([b1, b2, b3].map((b) => [b.id, b]));
    const series = [
      makeSeries('s1', 'Dungeon Crawler Carl', [
        { id: 'b1', sequence: '1' },
        { id: 'b2', sequence: '2' },
        { id: 'b3', sequence: '3' },
      ]),
    ];

    const result = computeUpNextInSeries(series, bookById);
    expect(result).toHaveLength(1);
    expect(result[0]?.book.id).toBe('b2');
    expect(result[0]?.sequence).toBe('2');
    expect(result[0]?.seriesName).toBe('Dungeon Crawler Carl');
  });

  it('excludes series with no finished books (even if one is in progress) and completed series', () => {
    const inProg = makeBook('b1', { positionSec: 600 });
    const unread = makeBook('b2');
    const done1 = makeBook('b3', { isFinished: true, finishedAt: '2026-02-01T00:00:00Z' });
    const bookById = new Map([inProg, unread, done1].map((b) => [b.id, b]));
    const series = [
      makeSeries('s-inprog', 'Started Only', [
        { id: 'b1', sequence: '1' },
        { id: 'b2', sequence: '2' },
      ]),
      makeSeries('s-done', 'Completed', [{ id: 'b3', sequence: '1' }]),
    ];

    expect(computeUpNextInSeries(series, bookById)).toEqual([]);
  });

  it('deduplicates books across series and sorts by most recent finish timestamp', () => {
    const a1 = makeBook('a1', { isFinished: true, finishedAt: '2026-01-10T00:00:00Z' });
    const a2 = makeBook('a2');
    const c1 = makeBook('c1', { isFinished: true, finishedAt: '2026-03-10T00:00:00Z' });
    const c2 = makeBook('c2');
    const bookById = new Map([a1, a2, c1, c2].map((b) => [b.id, b]));
    const series = [
      makeSeries('s-older', 'Older Series', [
        { id: 'a1', sequence: '1' },
        { id: 'a2', sequence: '2' },
      ]),
      makeSeries('s-newer', 'Newer Series', [
        { id: 'c1', sequence: '1' },
        { id: 'c2', sequence: '2' },
      ]),
      makeSeries('s-dup', 'Duplicate Series', [
        { id: 'c1', sequence: '1' },
        { id: 'c2', sequence: '2' },
      ]),
    ];

    const result = computeUpNextInSeries(series, bookById);
    expect(result.map((r) => r.book.id)).toEqual(['c2', 'a2']);
  });

  it('excludes series while another book in the series is still in progress', () => {
    const b1 = makeBook('b1', { isFinished: true, finishedAt: '2026-02-01T00:00:00Z' });
    const b2InProgress = makeBook('b2', { positionSec: 3000, durationSec: 3600 });
    const b3 = makeBook('b3');
    const bookById = new Map([b1, b2InProgress, b3].map((b) => [b.id, b]));
    const series = [
      makeSeries('s1', 'Undying Mercenaries', [
        { id: 'b1', sequence: '1' },
        { id: 'b2', sequence: '2' },
        { id: 'b3', sequence: '3' },
      ]),
    ];

    expect(computeUpNextInSeries(series, bookById)).toEqual([]);

    // Also excluded when in-progress state comes from inProgressIds
    const b2Unstarted = makeBook('b2');
    const bookById2 = new Map([b1, b2Unstarted, b3].map((b) => [b.id, b]));
    expect(computeUpNextInSeries(series, bookById2, new Set(['b2']))).toEqual([]);

    // Once book #2 is 100% finished, book #3 appears as Up Next
    const b2Finished = makeBook('b2', { isFinished: true, finishedAt: '2026-02-10T00:00:00Z' });
    const bookById3 = new Map([b1, b2Finished, b3].map((b) => [b.id, b]));
    const result = computeUpNextInSeries(series, bookById3);
    expect(result.map((r) => r.book.id)).toEqual(['b3']);
  });
});

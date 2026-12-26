import { describe, expect, it } from 'bun:test';
import { getSeriesProgressSummary } from '../src/lib/library-display';
import type { BookSummary, Progress } from '../src/types/api';

function makeBook(id: string, overrides: Partial<BookSummary> = {}): BookSummary {
  return {
    id,
    libraryId: 'lib-1',
    title: `Book ${id}`,
    subtitle: null,
    author: 'Author',
    authors: [],
    narrator: null,
    narrators: [],
    series: 'Test Series',
    seriesIndex: id,
    seriesList: [{ id: 's1', name: 'Test Series', sequence: id }],
    publisher: null,
    description: null,
    publishedYear: null,
    publishedDate: null,
    language: null,
    asin: null,
    isbn: null,
    explicit: false,
    abridged: false,
    durationSec: 1000,
    sizeBytes: 1000,
    chapterCount: 0,
    isSingleFile: true,
    isOrganized: null,
    organizedAt: null,
    fileMetadataSynced: null,
    fileMetadataDiffCount: null,
    hasCover: true,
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
    genres: [],
    tags: [],
    progress: null,
    ...overrides,
  };
}

function makeProgress(bookId: string, overrides: Partial<Progress> = {}): Progress {
  const updatedAt = overrides.serverUpdatedAt ?? '2026-01-02T00:00:00.000Z';
  return {
    bookId,
    trackId: `t${bookId}`,
    positionSec: 0,
    overallPositionSec: 0,
    isFinished: false,
    finishedAt: overrides.isFinished ? updatedAt : null,
    clientUpdatedAt: updatedAt,
    serverUpdatedAt: updatedAt,
    ...overrides,
  };
}

describe('getSeriesProgressSummary', () => {
  it('returns 0% and hasProgress=false for unstarted series', () => {
    const summary = getSeriesProgressSummary([makeBook('1'), makeBook('2')]);
    expect(summary).toEqual({
      completedCount: 0,
      inProgressCount: 0,
      hasProgress: false,
      isComplete: false,
      percent: 0,
      activeProgressLabel: null,
    });
  });

  it('shows non-zero weighted progress when Book 1 is partially listened with 0 completed books', () => {
    const summary = getSeriesProgressSummary([
      makeBook('1', {
        durationSec: 1000,
        progress: makeProgress('1', {
          trackId: 't1',
          positionSec: 500,
          overallPositionSec: 500,
          isFinished: false,
          serverUpdatedAt: '2026-01-02T00:00:00.000Z',
        }),
      }),
      makeBook('2'),
    ]);
    expect(summary.completedCount).toBe(0);
    expect(summary.inProgressCount).toBe(1);
    expect(summary.hasProgress).toBe(true);
    expect(summary.isComplete).toBe(false);
    expect(summary.percent).toBe(25);
    expect(summary.activeProgressLabel).toBe('Book 1 · 50%');
  });

  it('caps weighted progress at 99% when not all books are finished', () => {
    const summary = getSeriesProgressSummary([
      makeBook('1', {
        progress: makeProgress('1', {
          trackId: 't1',
          positionSec: 1000,
          overallPositionSec: 1000,
          isFinished: true,
          serverUpdatedAt: '2026-01-02T00:00:00.000Z',
        }),
      }),
      makeBook('2', {
        durationSec: 1000,
        progress: makeProgress('2', {
          trackId: 't2',
          positionSec: 999,
          overallPositionSec: 999,
          isFinished: false,
          serverUpdatedAt: '2026-01-03T00:00:00.000Z',
        }),
      }),
    ]);
    expect(summary.completedCount).toBe(1);
    expect(summary.isComplete).toBe(false);
    expect(summary.percent).toBe(99);
    expect(summary.activeProgressLabel).toBe('Book 2 · 99%');
  });

  it('returns 100% and isComplete=true when all books are finished', () => {
    const summary = getSeriesProgressSummary([
      makeBook('1', {
        progress: makeProgress('1', {
          trackId: 't1',
          positionSec: 1000,
          overallPositionSec: 1000,
          isFinished: true,
          serverUpdatedAt: '2026-01-02T00:00:00.000Z',
        }),
      }),
      makeBook('2', {
        progress: makeProgress('2', {
          trackId: 't2',
          positionSec: 1000,
          overallPositionSec: 1000,
          isFinished: true,
          serverUpdatedAt: '2026-01-03T00:00:00.000Z',
        }),
      }),
    ]);
    expect(summary.isComplete).toBe(true);
    expect(summary.percent).toBe(100);
    expect(summary.activeProgressLabel).toBeNull();
  });

  it('picks the most recently played in-progress book for activeProgressLabel', () => {
    const summary = getSeriesProgressSummary([
      makeBook('1', {
        durationSec: 1000,
        progress: makeProgress('1', {
          trackId: 't1',
          positionSec: 200,
          overallPositionSec: 200,
          isFinished: false,
          serverUpdatedAt: '2026-01-02T00:00:00.000Z',
        }),
      }),
      makeBook('2', {
        durationSec: 1000,
        progress: makeProgress('2', {
          trackId: 't2',
          positionSec: 450,
          overallPositionSec: 450,
          isFinished: false,
          serverUpdatedAt: '2026-01-05T00:00:00.000Z',
        }),
      }),
    ]);
    expect(summary.activeProgressLabel).toBe('Book 2 · 45%');
  });
});

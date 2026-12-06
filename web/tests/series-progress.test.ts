import { describe, expect, it } from 'vitest';
import { getSeriesProgressSummary } from '../src/lib/library-display';
import type { BookSummary } from '../src/types/api';

function makeBook(id: string, overrides: Partial<BookSummary> = {}): BookSummary {
  return {
    id,
    title: `Book ${id}`,
    author: 'Author',
    authors: [],
    narrator: null,
    narrators: [],
    series: 'Test Series',
    seriesSequence: id,
    seriesList: [{ id: 's1', name: 'Test Series', sequence: id }],
    durationSec: 1000,
    sizeBytes: 1000,
    trackCount: 1,
    hasCover: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    genres: [],
    tags: [],
    progress: null,
    ...overrides,
  } as BookSummary;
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
        progress: {
          trackId: 't1',
          trackIndex: 0,
          positionSec: 500,
          overallPositionSec: 500,
          isFinished: false,
          serverUpdatedAt: '2026-01-02T00:00:00.000Z',
        },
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
        progress: {
          trackId: 't1',
          trackIndex: 0,
          positionSec: 1000,
          overallPositionSec: 1000,
          isFinished: true,
          serverUpdatedAt: '2026-01-02T00:00:00.000Z',
        },
      }),
      makeBook('2', {
        durationSec: 1000,
        progress: {
          trackId: 't2',
          trackIndex: 0,
          positionSec: 999,
          overallPositionSec: 999,
          isFinished: false,
          serverUpdatedAt: '2026-01-03T00:00:00.000Z',
        },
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
        progress: {
          trackId: 't1',
          trackIndex: 0,
          positionSec: 1000,
          overallPositionSec: 1000,
          isFinished: true,
          serverUpdatedAt: '2026-01-02T00:00:00.000Z',
        },
      }),
      makeBook('2', {
        progress: {
          trackId: 't2',
          trackIndex: 0,
          positionSec: 1000,
          overallPositionSec: 1000,
          isFinished: true,
          serverUpdatedAt: '2026-01-03T00:00:00.000Z',
        },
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
        progress: {
          trackId: 't1',
          trackIndex: 0,
          positionSec: 200,
          overallPositionSec: 200,
          isFinished: false,
          serverUpdatedAt: '2026-01-02T00:00:00.000Z',
        },
      }),
      makeBook('2', {
        durationSec: 1000,
        progress: {
          trackId: 't2',
          trackIndex: 0,
          positionSec: 450,
          overallPositionSec: 450,
          isFinished: false,
          serverUpdatedAt: '2026-01-05T00:00:00.000Z',
        },
      }),
    ]);
    expect(summary.activeProgressLabel).toBe('Book 2 · 45%');
  });
});

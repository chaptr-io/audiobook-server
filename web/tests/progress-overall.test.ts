import { describe, expect, test } from 'bun:test';
import {
  getBookOverallPositionSec,
  getBookProgressMetrics,
  getBookProgressPct,
} from '../src/lib/progress';

const baseProgress = {
  bookId: 'book-1',
  trackId: 'track-2',
  positionSec: 16200, // 4h 30m into Track 2
  isFinished: false,
  finishedAt: null,
  clientUpdatedAt: '2026-11-29T00:00:00.000Z',
  serverUpdatedAt: '2026-11-29T00:00:00.000Z',
};

describe('multi-track book progress', () => {
  test('uses server-provided overallPositionSec for remaining time and percentage', () => {
    // 2 tracks of 6h 30m each (23400s each, 46800s total).
    // On Track 2 at 4h 30m (16200s) -> overall = 39600s, remaining = 7200s (2h).
    const book = {
      durationSec: 46800,
      isSingleFile: false,
      progress: {
        ...baseProgress,
        overallPositionSec: 39600,
      },
    };

    expect(getBookOverallPositionSec(book)).toBe(39600);
    expect(getBookProgressPct(book)).toBe(85);
    const metrics = getBookProgressMetrics(book);
    expect(metrics.posSec).toBe(39600);
    expect(metrics.remainingSec).toBe(7200);
    expect(metrics.pct).toBe(85);
  });

  test('falls back to summing preceding tracks when overallPositionSec is absent', () => {
    const book = {
      durationSec: 46800,
      isSingleFile: false,
      tracks: [
        { id: 'track-1', durationSec: 23400 },
        { id: 'track-2', durationSec: 23400 },
      ],
      progress: baseProgress,
    };

    expect(getBookOverallPositionSec(book)).toBe(39600);
    const metrics = getBookProgressMetrics(book);
    expect(metrics.posSec).toBe(39600);
    expect(metrics.remainingSec).toBe(7200);
    expect(metrics.pct).toBe(85);
  });

  test('handles Track 2 at 0:00 as in progress with Track 1 duration counted', () => {
    const book = {
      durationSec: 46800,
      isSingleFile: false,
      progress: {
        ...baseProgress,
        positionSec: 0,
        overallPositionSec: 23400,
      },
    };

    const metrics = getBookProgressMetrics(book);
    expect(metrics.isInProgress).toBe(true);
    expect(metrics.posSec).toBe(23400);
    expect(metrics.remainingSec).toBe(23400);
    expect(metrics.pct).toBe(50);
  });

  test('clamps overallPositionSec to book durationSec', () => {
    const book = {
      durationSec: 46800,
      isSingleFile: false,
      progress: {
        ...baseProgress,
        overallPositionSec: 47000,
      },
    };

    const metrics = getBookProgressMetrics(book);
    expect(metrics.posSec).toBe(46800);
    expect(metrics.remainingSec).toBe(0);
    expect(metrics.pct).toBe(99);
  });
});

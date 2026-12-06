import { describe, expect, test } from 'bun:test';
import {
  bucketBookLengths,
  buildTrendSeries,
  computeCompletionAndPace,
  computeHourlyBreakdown,
  resolveStatsRangeBounds,
} from './aggregations';
import { createHourFormatter } from './date-utils';

describe('stats aggregations', () => {
  test('resolveStatsRangeBounds returns expected windows and granularities', () => {
    const b7 = resolveStatsRangeBounds('7d', '2026-06-15');
    expect(b7.startDateKey).toBe('2026-06-09');
    expect(b7.dayCount).toBe(7);
    expect(b7.granularity).toBe('daily');

    const bYear = resolveStatsRangeBounds('year', '2026-03-01');
    expect(bYear.startDateKey).toBe('2026-01-01');
    expect(bYear.dayCount).toBe(60);
    expect(bYear.granularity).toBe('weekly');

    const bAll = resolveStatsRangeBounds('all', '2026-06-15');
    expect(bAll.startDateKey).toBeNull();
    expect(bAll.granularity).toBe('monthly');
  });

  test('buildTrendSeries produces daily, weekly, and monthly buckets accurately', () => {
    const daily = new Map<string, number>([
      ['2026-06-10', 1800],
      ['2026-06-15', 3600],
    ]);

    const d7 = buildTrendSeries(daily, '7d', '2026-06-15');
    expect(d7.granularity).toBe('daily');
    expect(d7.points).toHaveLength(7);
    expect(d7.points[6]?.minutes).toBe(60);

    const yr = buildTrendSeries(daily, 'year', '2026-01-20');
    expect(yr.granularity).toBe('weekly');
    expect(yr.points.length).toBeGreaterThanOrEqual(3);

    const all = buildTrendSeries(
      new Map<string, number>([
        ['2026-04-05', 1200],
        ['2026-06-15', 2400],
      ]),
      'all',
      '2026-06-15'
    );
    expect(all.granularity).toBe('monthly');
    expect(all.points).toHaveLength(3);
    expect(all.points[0]?.minutes).toBe(20);
    expect(all.points[1]?.minutes).toBe(0);
    expect(all.points[2]?.minutes).toBe(40);
  });

  test('computeHourlyBreakdown buckets sessions into 24 hours with percentages', () => {
    const toHour = createHourFormatter('UTC');
    const buckets = computeHourlyBreakdown(
      [
        { startedAt: '2026-06-15T08:15:00.000Z', timeListeningSec: 1800 },
        { startedAt: '2026-06-15T21:30:00.000Z', timeListeningSec: 5400 },
      ],
      toHour
    );
    expect(buckets).toHaveLength(24);
    expect(buckets[8]?.seconds).toBe(1800);
    expect(buckets[8]?.percentage).toBe(25);
    expect(buckets[21]?.seconds).toBe(5400);
    expect(buckets[21]?.percentage).toBe(75);
  });

  test('computeCompletionAndPace calculates rate, avg days, and backlog ETA', () => {
    const daily = new Map<string, number>();
    // 1 hour/day for last 30 days => 3600s/day pace
    daily.set('2026-06-15', 3600 * 30);

    const result = computeCompletionAndPace({
      finishedBooks: [
        { bookId: 'b1', durationSec: 36000, finishedAt: '2026-06-10T12:00:00.000Z' },
        { bookId: 'b2', durationSec: 18000, finishedAt: '2026-06-14T12:00:00.000Z' },
      ],
      inProgressBooks: [{ bookId: 'b3', durationSec: 36000, positionSec: 18000 }],
      firstSessionByBook: new Map([
        ['b1', '2026-06-05T12:00:00.000Z'], // 5 days
        ['b2', '2026-06-11T12:00:00.000Z'], // 3 days
      ]),
      dailySeconds: daily,
      todayKey: '2026-06-15',
    });

    expect(result.completionRate).toBe(67);
    expect(result.avgBookDurationSec).toBe(27000);
    expect(result.avgDaysToFinish).toBe(4);
    expect(result.inProgressRemainingSec).toBe(18000);
    expect(result.recentDailyPaceSec).toBe(3600);
    expect(result.estimatedBacklogDays).toBe(5);
  });

  test('bucketBookLengths categorizes short, medium, long, and epic books', () => {
    const buckets = bucketBookLengths([
      3 * 3600,
      8 * 3600,
      15 * 3600,
      30 * 3600,
      0,
    ]);
    expect(buckets.map((b) => b.count)).toEqual([1, 1, 1, 1]);
    expect(buckets.map((b) => b.percentage)).toEqual([25, 25, 25, 25]);
  });
});

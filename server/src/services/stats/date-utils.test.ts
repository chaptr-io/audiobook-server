import { describe, expect, test } from 'bun:test';
import {
  addDaysToDateKey,
  computeStreaks,
  resolveTimeZone,
  safeParseStringArray,
  weekdayLabelForDateKey,
} from './date-utils';

describe('stats date-utils', () => {
  test('resolveTimeZone validates IANA timezones and falls back to UTC', () => {
    expect(resolveTimeZone('America/Los_Angeles')).toBe('America/Los_Angeles');
    expect(resolveTimeZone('Invalid/Zone')).toBe('UTC');
    expect(resolveTimeZone(undefined)).toBe('UTC');
  });

  test('addDaysToDateKey handles month and year boundaries', () => {
    expect(addDaysToDateKey('2025-12-31', 1)).toBe('2026-01-01');
    expect(addDaysToDateKey('2024-03-01', -1)).toBe('2024-02-29');
  });

  test('weekdayLabelForDateKey returns short weekday name', () => {
    expect(weekdayLabelForDateKey('2026-01-01')).toBe('Thu');
  });

  test('computeStreaks calculates current and longest streaks accurately', () => {
    expect(computeStreaks(new Set(), '2026-05-10')).toEqual({
      currentStreakDays: 0,
      longestStreakDays: 0,
    });

    const days = new Set([
      '2026-05-01',
      '2026-05-02',
      '2026-05-03',
      '2026-05-04',
      '2026-05-08',
      '2026-05-09',
    ]);
    // Yesterday (05-09) counts toward current streak if today (05-10) has no activity yet
    expect(computeStreaks(days, '2026-05-10')).toEqual({
      currentStreakDays: 2,
      longestStreakDays: 4,
    });
    // Gap of 2 days breaks current streak
    expect(computeStreaks(days, '2026-05-11')).toEqual({
      currentStreakDays: 0,
      longestStreakDays: 4,
    });
  });

  test('safeParseStringArray filters non-strings and empty entries', () => {
    expect(safeParseStringArray('["Sci-Fi", "", 42, "Fantasy"]')).toEqual(['Sci-Fi', 'Fantasy']);
    expect(safeParseStringArray('not-json')).toEqual([]);
    expect(safeParseStringArray(null)).toEqual([]);
  });
});

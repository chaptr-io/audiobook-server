import { describe, expect, test } from 'bun:test';
import {
  buildItemDetails,
  formatBatchBytes,
  formatBatchDuration,
  formatBatchSizeDelta,
  formatTruncatedList,
} from './result-details';

describe('result-details helpers', () => {
  test('formatBatchBytes formats B, KB, MB, GB and guards non-positive/invalid values', () => {
    expect(formatBatchBytes(0)).toBe('0 B');
    expect(formatBatchBytes(-42)).toBe('0 B');
    expect(formatBatchBytes(Number.NaN)).toBe('0 B');
    expect(formatBatchBytes(512)).toBe('512 B');
    expect(formatBatchBytes(1536)).toBe('1.5 KB');
    expect(formatBatchBytes(243.2 * 1024 * 1024)).toBe('243.2 MB');
    expect(formatBatchBytes(1.5 * 1024 * 1024 * 1024)).toBe('1.50 GB');
  });

  test('formatBatchDuration formats hours, minutes, seconds cleanly', () => {
    expect(formatBatchDuration(0)).toBe('0s');
    expect(formatBatchDuration(-10)).toBe('0s');
    expect(formatBatchDuration(Number.POSITIVE_INFINITY)).toBe('0s');
    expect(formatBatchDuration(38)).toBe('38s');
    expect(formatBatchDuration(120)).toBe('2m');
    expect(formatBatchDuration(2712)).toBe('45m 12s');
    expect(formatBatchDuration(7200)).toBe('2h');
    expect(formatBatchDuration(45240)).toBe('12h 34m');
  });

  test('formatBatchSizeDelta reports positive savings, growth warnings, and zero change', () => {
    expect(formatBatchSizeDelta(200 * 1024 * 1024, 150 * 1024 * 1024)).toEqual({
      deltaText: '-50.0 MB (-25%)',
      tone: 'positive',
    });
    expect(formatBatchSizeDelta(100 * 1024 * 1024, 110 * 1024 * 1024)).toEqual({
      deltaText: '+10.0 MB (+10%)',
      tone: 'warning',
    });
    expect(formatBatchSizeDelta(1024, 1024)).toEqual({
      deltaText: '0 B (0%)',
      tone: 'default',
    });
  });

  test('buildItemDetails filters falsy and empty-value entries and returns undefined when empty', () => {
    expect(buildItemDetails([null, undefined, false, '', 0])).toBeUndefined();
    expect(buildItemDetails([{ label: 'Empty', value: '   ' }])).toBeUndefined();
    expect(
      buildItemDetails([
        false,
        { label: 'Profile', value: 'M4B · Opus 48k mono' },
        { label: 'Blank', value: '' },
        { label: 'Output', value: 'Author/Book.m4b', mono: true, fullWidth: true },
      ])
    ).toEqual([
      { label: 'Profile', value: 'M4B · Opus 48k mono' },
      { label: 'Output', value: 'Author/Book.m4b', mono: true, fullWidth: true },
    ]);
  });

  test('formatTruncatedList caps visible items and appends +N more', () => {
    expect(formatTruncatedList([])).toBe('');
    expect(formatTruncatedList(['  ', ''])).toBe('');
    expect(formatTruncatedList(['One', 'Two', 'Three'], 5)).toBe('One, Two, Three');
    expect(formatTruncatedList(['A', 'B', 'C', 'D', 'E', 'F', 'G'], 5)).toBe(
      'A, B, C, D, E +2 more'
    );
  });
});

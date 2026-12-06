import { describe, expect, it } from 'bun:test';
import {
  formatSleepTimerLabel,
  getActiveCustomSleepDurationSec,
  parseCustomSleepDuration,
} from '../src/lib/sleep-timer';

describe('parseCustomSleepDuration', () => {
  it('parses minutes only, seconds only, and minutes + seconds', () => {
    expect(parseCustomSleepDuration('10', '')).toEqual({ seconds: 600, error: null });
    expect(parseCustomSleepDuration('', '45')).toEqual({ seconds: 45, error: null });
    expect(parseCustomSleepDuration('1', '30')).toEqual({ seconds: 90, error: null });
    expect(parseCustomSleepDuration('0', '1')).toEqual({ seconds: 1, error: null });
    expect(parseCustomSleepDuration('720', '0')).toEqual({ seconds: 43200, error: null });
  });

  it('rejects empty, zero, negative, non-numeric, or out-of-range inputs', () => {
    expect(parseCustomSleepDuration('', '').seconds).toBeNull();
    expect(parseCustomSleepDuration('0', '0').seconds).toBeNull();
    expect(parseCustomSleepDuration('-1', '10').seconds).toBeNull();
    expect(parseCustomSleepDuration('abc', '10').seconds).toBeNull();
    expect(parseCustomSleepDuration('720', '1').seconds).toBeNull();
  });
});

describe('getActiveCustomSleepDurationSec', () => {
  it('returns null for off, end_of_chapter, and preset whole-minute durations', () => {
    expect(getActiveCustomSleepDurationSec({ kind: 'off' })).toBeNull();
    expect(getActiveCustomSleepDurationSec({ kind: 'end_of_chapter' })).toBeNull();
    expect(
      getActiveCustomSleepDurationSec({ kind: 'minutes', durationSec: 15 * 60, endsAtMs: null })
    ).toBeNull();
    expect(
      getActiveCustomSleepDurationSec({ kind: 'minutes', durationSec: 60 * 60, endsAtMs: null })
    ).toBeNull();
  });

  it('returns durationSec for custom minute and minute+second durations', () => {
    expect(
      getActiveCustomSleepDurationSec({ kind: 'minutes', durationSec: 45, endsAtMs: null })
    ).toBe(45);
    expect(
      getActiveCustomSleepDurationSec({ kind: 'minutes', durationSec: 90, endsAtMs: null })
    ).toBe(90);
    expect(
      getActiveCustomSleepDurationSec({ kind: 'minutes', durationSec: 20 * 60, endsAtMs: null })
    ).toBe(1200);
  });
});

describe('formatSleepTimerLabel', () => {
  it('formats seconds, minutes, and mixed durations cleanly', () => {
    expect(formatSleepTimerLabel(30)).toBe('30 sec');
    expect(formatSleepTimerLabel(900)).toBe('15 min');
    expect(formatSleepTimerLabel(90)).toBe('1m 30s');
  });
});

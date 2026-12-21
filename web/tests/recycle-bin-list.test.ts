import { describe, expect, it } from 'bun:test';
import { formatExpiryCountdown } from '../src/lib/recycle-bin-list';

describe('formatExpiryCountdown', () => {
  const now = Date.parse('2026-12-20T12:00:00.000Z');

  it('returns null for missing or invalid dates', () => {
    expect(formatExpiryCountdown(null, now)).toBeNull();
    expect(formatExpiryCountdown(undefined, now)).toBeNull();
    expect(formatExpiryCountdown('not-a-date', now)).toBeNull();
  });

  it('formats future durations with exact units', () => {
    expect(formatExpiryCountdown('2026-12-25T15:00:00.000Z', now)).toBe('Auto-purges in 5d 3h');
    expect(formatExpiryCountdown('2026-12-22T12:00:00.000Z', now)).toBe('Auto-purges in 2d');
    expect(formatExpiryCountdown('2026-12-20T16:15:00.000Z', now)).toBe('Auto-purges in 4h 15m');
    expect(formatExpiryCountdown('2026-12-20T14:00:00.000Z', now)).toBe('Auto-purges in 2h');
    expect(formatExpiryCountdown('2026-12-20T12:45:00.000Z', now)).toBe('Auto-purges in 45m');
    expect(formatExpiryCountdown('2026-12-20T12:00:30.000Z', now)).toBe('Auto-purges in <1m');
  });

  it('formats expired durations instead of "Expires soon"', () => {
    expect(formatExpiryCountdown('2026-12-20T12:00:00.000Z', now)).toBe('Expired <1m ago');
    expect(formatExpiryCountdown('2026-12-20T11:59:30.000Z', now)).toBe('Expired <1m ago');
    expect(formatExpiryCountdown('2026-12-20T11:45:00.000Z', now)).toBe('Expired 15m ago');
    expect(formatExpiryCountdown('2026-12-20T08:40:00.000Z', now)).toBe('Expired 3h 20m ago');
    expect(formatExpiryCountdown('2026-12-18T07:00:00.000Z', now)).toBe('Expired 2d 5h ago');
    expect(formatExpiryCountdown('2026-12-05T12:00:00.000Z', now)).toBe('Expired 15d ago');
  });
});

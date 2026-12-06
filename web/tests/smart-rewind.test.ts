import { describe, expect, it } from 'bun:test';
import { clampSmartRewindMaxSec, computeSmartRewind } from '../src/lib/smart-rewind';

describe('smart-rewind', () => {
  it('clamps max rewind seconds to 5..120', () => {
    expect(clampSmartRewindMaxSec(undefined)).toBe(30);
    expect(clampSmartRewindMaxSec(2)).toBe(5);
    expect(clampSmartRewindMaxSec(300)).toBe(120);
    expect(clampSmartRewindMaxSec(45.4)).toBe(45);
  });

  it('returns 0 rewind when elapsed time is under 10 seconds', () => {
    const res = computeSmartRewind({
      elapsedMs: 9_999,
      maxRewindSec: 30,
      currentPositionSec: 120,
    });
    expect(res).toEqual({ rewindSec: 0, targetPositionSec: 120 });
  });

  it('scales rewind across elapsed time tiers for default 30s max', () => {
    expect(
      computeSmartRewind({ elapsedMs: 15_000, maxRewindSec: 30, currentPositionSec: 200 })
    ).toEqual({ rewindSec: 5, targetPositionSec: 195 });

    expect(
      computeSmartRewind({ elapsedMs: 3 * 60_000, maxRewindSec: 30, currentPositionSec: 200 })
    ).toEqual({ rewindSec: 11, targetPositionSec: 189 });

    expect(
      computeSmartRewind({ elapsedMs: 30 * 60_000, maxRewindSec: 30, currentPositionSec: 200 })
    ).toEqual({ rewindSec: 20, targetPositionSec: 180 });

    expect(
      computeSmartRewind({ elapsedMs: 2 * 3600_000, maxRewindSec: 30, currentPositionSec: 200 })
    ).toEqual({ rewindSec: 30, targetPositionSec: 170 });
  });

  it('clamps at 0:00 when near start of track', () => {
    const res = computeSmartRewind({
      elapsedMs: 2 * 3600_000,
      maxRewindSec: 30,
      currentPositionSec: 12,
    });
    expect(res).toEqual({ rewindSec: 12, targetPositionSec: 0 });
  });

  it('clamps to chapter start when well inside a chapter', () => {
    const res = computeSmartRewind({
      elapsedMs: 2 * 3600_000,
      maxRewindSec: 30,
      currentPositionSec: 110,
      chapterStartSec: 100,
    });
    expect(res).toEqual({ rewindSec: 10, targetPositionSec: 100 });
  });

  it('allows rewinding past chapter start if within 3s of chapter boundary', () => {
    const res = computeSmartRewind({
      elapsedMs: 2 * 3600_000,
      maxRewindSec: 30,
      currentPositionSec: 102,
      chapterStartSec: 100,
    });
    expect(res).toEqual({ rewindSec: 30, targetPositionSec: 72 });
  });
});

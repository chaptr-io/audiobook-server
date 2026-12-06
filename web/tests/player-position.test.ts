import { describe, expect, it } from 'bun:test';
import { resolveActivePositionSec } from '../src/context/PlayerContext';

describe('resolveActivePositionSec', () => {
  it('uses fallbackCurrentTime when native Android bridge is active even if audio element is at 0', () => {
    expect(
      resolveActivePositionSec({
        useNativeBridge: true,
        isStandbyBook: false,
        audioCurrentTime: 0,
        fallbackCurrentTime: 1425.6,
      })
    ).toBe(1425.6);
  });

  it('uses fallbackCurrentTime when book is in standby even if audio element is at 0', () => {
    expect(
      resolveActivePositionSec({
        useNativeBridge: false,
        isStandbyBook: true,
        audioCurrentTime: 0,
        fallbackCurrentTime: 812.3,
      })
    ).toBe(812.3);
  });

  it('uses audioCurrentTime during active web playback', () => {
    expect(
      resolveActivePositionSec({
        useNativeBridge: false,
        isStandbyBook: false,
        audioCurrentTime: 345.2,
        fallbackCurrentTime: 340.0,
      })
    ).toBe(345.2);
  });

  it('falls back to fallbackCurrentTime when audioCurrentTime is nullish on web', () => {
    expect(
      resolveActivePositionSec({
        useNativeBridge: false,
        isStandbyBook: false,
        audioCurrentTime: undefined,
        fallbackCurrentTime: 95.5,
      })
    ).toBe(95.5);
  });

  it('clamps negative and non-finite values to 0', () => {
    expect(
      resolveActivePositionSec({
        useNativeBridge: true,
        isStandbyBook: false,
        audioCurrentTime: 0,
        fallbackCurrentTime: -10,
      })
    ).toBe(0);
    expect(
      resolveActivePositionSec({
        useNativeBridge: false,
        isStandbyBook: false,
        audioCurrentTime: Number.NaN,
        fallbackCurrentTime: 100,
      })
    ).toBe(0);
  });
});

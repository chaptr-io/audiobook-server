import { describe, expect, test } from 'bun:test';
import {
  computeAutoNormalizeGainDb,
  computeEffectiveGainDb,
  formatSignedDb,
} from '../src/lib/volume-boost';

describe('volume-boost', () => {
  test('computeAutoNormalizeGainDb targets -16 LUFS and clamps', () => {
    expect(computeAutoNormalizeGainDb(null)).toBe(0);
    expect(computeAutoNormalizeGainDb({ integratedLufs: -24.5, truePeakDb: -2.0 })).toBe(8.5);
    expect(computeAutoNormalizeGainDb({ integratedLufs: -12.0, truePeakDb: -0.5 })).toBe(-4.0);
    expect(computeAutoNormalizeGainDb({ integratedLufs: -40.0, truePeakDb: -10.0 })).toBe(18.0);
    expect(computeAutoNormalizeGainDb({ integratedLufs: -6.0, truePeakDb: 0.0 })).toBe(-6.0);
  });

  test('computeEffectiveGainDb combines auto-normalize and manual boost', () => {
    expect(
      computeEffectiveGainDb({
        manualBoostDb: 3,
        autoNormalizeEnabled: true,
        loudness: { integratedLufs: -22.0, truePeakDb: -2.0 },
      })
    ).toBe(9.0); // 6 auto + 3 manual

    expect(
      computeEffectiveGainDb({
        manualBoostDb: 0,
        autoNormalizeEnabled: false,
        loudness: { integratedLufs: -22.0, truePeakDb: -2.0 },
      })
    ).toBe(0);
  });

  test('formatSignedDb formats positive, negative, and zero values', () => {
    expect(formatSignedDb(0)).toBe('0 dB');
    expect(formatSignedDb(6.4)).toBe('+6.4 dB');
    expect(formatSignedDb(-2.0)).toBe('-2 dB');
  });
});

import { describe, expect, it } from 'bun:test';
import {
  CARD_SIZE_STEPS,
  COMPACT_CARD_SIZE_THRESHOLD,
  DEFAULT_CARD_SIZE,
  isValidCardSize,
  readStoredCardSize,
  stepCardSize,
  writeStoredCardSize,
} from '../src/lib/card-size';

describe('card-size', () => {
  const storageKey = 'audiobook_test_card_size';

  it('uses the Library card size step scale', () => {
    expect(CARD_SIZE_STEPS).toEqual([144, 168, 192, 220, 256]);
    expect(DEFAULT_CARD_SIZE).toBe(192);
    expect(COMPACT_CARD_SIZE_THRESHOLD).toBe(156);
  });

  it('validates only configured step values', () => {
    for (const step of CARD_SIZE_STEPS) {
      expect(isValidCardSize(step)).toBe(true);
    }
    expect(isValidCardSize(176)).toBe(false);
    expect(isValidCardSize(260)).toBe(false);
    expect(isValidCardSize(0)).toBe(false);
  });

  it('reads valid stored values and falls back to default for missing, legacy, or invalid values', () => {
    expect(readStoredCardSize(storageKey, null)).toBe(DEFAULT_CARD_SIZE);
    expect(readStoredCardSize(storageKey, { getItem: () => null })).toBe(DEFAULT_CARD_SIZE);
    expect(readStoredCardSize(storageKey, { getItem: () => '176' })).toBe(DEFAULT_CARD_SIZE);
    expect(readStoredCardSize(storageKey, { getItem: () => '260' })).toBe(DEFAULT_CARD_SIZE);
    expect(readStoredCardSize(storageKey, { getItem: () => '220' })).toBe(220);
    expect(
      readStoredCardSize(storageKey, {
        getItem: () => {
          throw new Error('storage blocked');
        },
      })
    ).toBe(DEFAULT_CARD_SIZE);
  });

  it('persists only valid step values', () => {
    const writes: Array<[string, string]> = [];
    const storage = {
      setItem: (key: string, value: string) => {
        writes.push([key, value]);
      },
    };
    writeStoredCardSize(storageKey, 168, storage);
    writeStoredCardSize(storageKey, 176, storage);
    expect(writes).toEqual([[storageKey, '168']]);
  });

  it('steps within bounds and recovers from unknown sizes', () => {
    expect(stepCardSize(192, 1)).toBe(220);
    expect(stepCardSize(220, 1)).toBe(256);
    expect(stepCardSize(256, 1)).toBe(256);
    expect(stepCardSize(192, -1)).toBe(168);
    expect(stepCardSize(168, -1)).toBe(144);
    expect(stepCardSize(144, -1)).toBe(144);
    expect(stepCardSize(176, 1)).toBe(220);
  });
});

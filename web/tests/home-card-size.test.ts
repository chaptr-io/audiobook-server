import { describe, expect, test } from 'bun:test';
import {
  DEFAULT_HOME_CARD_SIZE,
  HOME_CARD_SIZE_STEPS,
  HOME_CARD_SIZE_STORAGE_KEY,
  readStoredHomeCardSize,
  stepHomeCardSize,
  writeStoredHomeCardSize,
} from '../src/lib/home-card-size';

describe('readStoredHomeCardSize', () => {
  test('returns default when storage is missing or key is absent', () => {
    expect(readStoredHomeCardSize(null)).toBe(DEFAULT_HOME_CARD_SIZE);
    expect(readStoredHomeCardSize({ getItem: () => null })).toBe(DEFAULT_HOME_CARD_SIZE);
    expect(readStoredHomeCardSize({ getItem: () => '' })).toBe(DEFAULT_HOME_CARD_SIZE);
  });

  test('returns valid stored step sizes', () => {
    expect(readStoredHomeCardSize({ getItem: () => '144' })).toBe(144);
    expect(readStoredHomeCardSize({ getItem: () => '256' })).toBe(256);
  });

  test('falls back to default for invalid values or throwing storage', () => {
    expect(readStoredHomeCardSize({ getItem: () => '999' })).toBe(DEFAULT_HOME_CARD_SIZE);
    expect(readStoredHomeCardSize({ getItem: () => 'abc' })).toBe(DEFAULT_HOME_CARD_SIZE);
    expect(
      readStoredHomeCardSize({
        getItem: () => {
          throw new Error('storage blocked');
        },
      })
    ).toBe(DEFAULT_HOME_CARD_SIZE);
  });
});

describe('writeStoredHomeCardSize', () => {
  test('writes valid step sizes under the expected key', () => {
    const writes: Array<[string, string]> = [];
    writeStoredHomeCardSize(220, {
      setItem: (key, value) => {
        writes.push([key, value]);
      },
    });
    expect(writes).toEqual([[HOME_CARD_SIZE_STORAGE_KEY, '220']]);
  });

  test('ignores invalid sizes and swallows storage errors', () => {
    const writes: Array<[string, string]> = [];
    writeStoredHomeCardSize(999, {
      setItem: (key, value) => {
        writes.push([key, value]);
      },
    });
    expect(writes).toEqual([]);

    expect(() =>
      writeStoredHomeCardSize(168, {
        setItem: () => {
          throw new Error('quota exceeded');
        },
      })
    ).not.toThrow();
  });
});

describe('stepHomeCardSize', () => {
  test('steps up and down across all configured sizes and clamps at bounds', () => {
    expect(HOME_CARD_SIZE_STEPS).toEqual([144, 168, 192, 220, 256]);
    expect(stepHomeCardSize(192, -1)).toBe(168);
    expect(stepHomeCardSize(168, -1)).toBe(144);
    expect(stepHomeCardSize(144, -1)).toBe(144);
    expect(stepHomeCardSize(192, 1)).toBe(220);
    expect(stepHomeCardSize(220, 1)).toBe(256);
    expect(stepHomeCardSize(256, 1)).toBe(256);
  });

  test('steps from default when given an unknown size', () => {
    expect(stepHomeCardSize(999, -1)).toBe(168);
    expect(stepHomeCardSize(999, 1)).toBe(220);
  });
});

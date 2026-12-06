import { describe, expect, it } from 'bun:test';
import { createRandomSeed, selectRandomHomeSeries } from '../src/lib/home-series';

interface FakeSeriesEntry {
  series: { id: string; name: string };
}

function makeItems(count: number): FakeSeriesEntry[] {
  return Array.from({ length: count }, (_, idx) => {
    const num = String(idx + 1).padStart(2, '0');
    return {
      series: {
        id: `series-${num}`,
        name: `Series ${num}`,
      },
    };
  });
}

describe('createRandomSeed', () => {
  it('returns an unsigned 32-bit integer', () => {
    for (let i = 0; i < 50; i++) {
      const seed = createRandomSeed();
      expect(Number.isInteger(seed)).toBe(true);
      expect(seed).toBeGreaterThanOrEqual(0);
      expect(seed).toBeLessThan(0x100000000);
    }
  });
});

describe('selectRandomHomeSeries', () => {
  it('returns up to limit unique series without mutating the input array', () => {
    const items = makeItems(35);
    const snapshot = items.map((item) => item.series.id);

    const selected = selectRandomHomeSeries(items, 12345);
    expect(selected).toHaveLength(20);
    expect(new Set(selected.map((item) => item.series.id)).size).toBe(20);
    expect(items.map((item) => item.series.id)).toEqual(snapshot);
  });

  it('produces identical output for the same seed regardless of input ordering', () => {
    const items = makeItems(30);
    const reversed = [...items].reverse();

    const first = selectRandomHomeSeries(items, 987654, 20);
    const second = selectRandomHomeSeries(reversed, 987654, 20);

    expect(first.map((item) => item.series.id)).toEqual(second.map((item) => item.series.id));
  });

  it('produces different orders/selections for different seeds', () => {
    const items = makeItems(30);

    const first = selectRandomHomeSeries(items, 11111, 20).map((item) => item.series.id);
    const second = selectRandomHomeSeries(items, 22222, 20).map((item) => item.series.id);

    expect(first).not.toEqual(second);
  });

  it('handles empty, single-item, fewer-than-limit, and limit <= 0 edge cases', () => {
    const single = makeItems(1);
    const few = makeItems(5);

    expect(selectRandomHomeSeries([], 42)).toEqual([]);
    expect(selectRandomHomeSeries(single, 42)).toEqual(single);
    expect(selectRandomHomeSeries(few, 42, 0)).toEqual([]);
    expect(selectRandomHomeSeries(few, 42, -5)).toEqual([]);

    const allFew = selectRandomHomeSeries(few, 42, 20);
    expect(allFew).toHaveLength(5);
    expect(new Set(allFew.map((item) => item.series.id))).toEqual(
      new Set(few.map((item) => item.series.id))
    );
  });
});

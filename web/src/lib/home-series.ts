function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates an unsigned 32-bit random seed for shuffling Home screen series.
 */
export function createRandomSeed(): number {
  return Math.floor(Math.random() * 0x100000000) >>> 0;
}

/**
 * Deterministically selects and shuffles up to `limit` series for a given `seed`.
 *
 * Normalizes input order by `series.id` before shuffling so re-enriching items
 * during playback progress updates preserves the same shelf order.
 */
export function selectRandomHomeSeries<T extends { series: { id: string } }>(
  items: readonly T[],
  seed: number,
  limit = 20
): T[] {
  if (limit <= 0 || items.length === 0) {
    return [];
  }
  if (items.length === 1) {
    return items.slice(0, 1);
  }
  const pool = [...items].sort((a, b) => a.series.id.localeCompare(b.series.id));
  const rand = mulberry32(seed);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = pool[i]!;
    pool[i] = pool[j]!;
    pool[j] = tmp;
  }
  return pool.slice(0, limit);
}

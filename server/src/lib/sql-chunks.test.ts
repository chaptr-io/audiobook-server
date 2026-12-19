import { describe, expect, test } from 'bun:test';
import { chunkArray, DEFAULT_SQL_CHUNK_SIZE, queryInChunks } from './sql-chunks';

describe('sql-chunks', () => {
  test('chunkArray splits large arrays into bounded chunks', () => {
    expect(chunkArray([])).toEqual([]);
    expect(chunkArray(['a', 'b'], 5)).toEqual([['a', 'b']]);
    const ids = Array.from({ length: DEFAULT_SQL_CHUNK_SIZE * 2 + 7 }, (_, i) => `id-${i}`);
    const chunks = chunkArray(ids);
    expect(chunks.length).toBe(3);
    expect(chunks[0]!.length).toBe(DEFAULT_SQL_CHUNK_SIZE);
    expect(chunks[1]!.length).toBe(DEFAULT_SQL_CHUNK_SIZE);
    expect(chunks[2]!.length).toBe(7);
  });

  test('queryInChunks aggregates results across all chunks and skips empty input', () => {
    let calls = 0;
    expect(
      queryInChunks([], () => {
        calls++;
        return [1];
      })
    ).toEqual([]);
    expect(calls).toBe(0);

    const out = queryInChunks(
      [1, 2, 3, 4, 5],
      (chunk) => {
        calls++;
        return chunk.map((n) => n * 10);
      },
      2
    );
    expect(calls).toBe(3);
    expect(out).toEqual([10, 20, 30, 40, 50]);
  });
});

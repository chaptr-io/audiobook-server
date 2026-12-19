export const DEFAULT_SQL_CHUNK_SIZE = 400;

export function chunkArray<T>(items: readonly T[], chunkSize = DEFAULT_SQL_CHUNK_SIZE): T[][] {
  if (items.length === 0) return [];
  const size = Math.max(1, Math.floor(chunkSize));
  if (items.length <= size) return [[...items]];
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export function queryInChunks<TId, TRow>(
  ids: readonly TId[],
  runChunk: (chunk: TId[]) => TRow[],
  chunkSize = DEFAULT_SQL_CHUNK_SIZE
): TRow[] {
  if (ids.length === 0) return [];
  const size = Math.max(1, Math.floor(chunkSize));
  if (ids.length <= size) {
    return runChunk([...ids]);
  }
  const results: TRow[] = [];
  for (let i = 0; i < ids.length; i += size) {
    const rows = runChunk(ids.slice(i, i + size));
    for (const row of rows) {
      results.push(row);
    }
  }
  return results;
}

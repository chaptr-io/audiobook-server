import { and, asc, inArray, isNull } from 'drizzle-orm';
import type { AppDatabase } from '../db';
import { type Progress, tracks } from '../db/schema';
import { queryInChunks } from './sql-chunks';

/**
 * Computes the cumulative duration (in seconds) of all tracks preceding
 * `progress.trackId` for each progress row in a single batched query.
 *
 * Returns a Map from `bookId` -> preceding track duration offset in seconds.
 * Books with `trackId === null` or on Track 0 have offset `0`.
 */
export function computeProgressTrackOffsets(
  db: AppDatabase,
  progressRows: Iterable<Pick<Progress, 'bookId' | 'trackId'> | null | undefined>
): Map<string, number> {
  const targetTrackByBook = new Map<string, string>();
  for (const row of progressRows) {
    if (row?.trackId) {
      targetTrackByBook.set(row.bookId, row.trackId);
    }
  }

  const offsets = new Map<string, number>();
  if (targetTrackByBook.size === 0) return offsets;

  const bookIds = Array.from(targetTrackByBook.keys());
  const trackRows = queryInChunks(bookIds, (chunk) =>
    db
      .select({
        id: tracks.id,
        bookId: tracks.bookId,
        versionId: tracks.versionId,
        trackIndex: tracks.trackIndex,
        durationSec: tracks.durationSec,
      })
      .from(tracks)
      .where(and(inArray(tracks.bookId, chunk), isNull(tracks.missingAt)))
      .orderBy(asc(tracks.bookId), asc(tracks.trackIndex))
      .all()
  );

  const runningSum = new Map<string, number>();
  const matched = new Set<string>();

  for (const t of trackRows) {
    if (matched.has(t.bookId)) continue;
    const targetTrackId = targetTrackByBook.get(t.bookId);
    if (!targetTrackId) continue;

    const versionKey = `${t.bookId}\0${t.versionId ?? ''}`;
    const currentOffset = runningSum.get(versionKey) ?? 0;
    if (t.id === targetTrackId) {
      offsets.set(t.bookId, currentOffset);
      matched.add(t.bookId);
    } else {
      runningSum.set(versionKey, currentOffset + Math.max(0, t.durationSec || 0));
    }
  }

  return offsets;
}

/**
 * Computes the track offset (in seconds) for a single book's progress row.
 */
export function computeSingleProgressTrackOffset(
  db: AppDatabase,
  row: Pick<Progress, 'bookId' | 'trackId'> | null | undefined
): number {
  if (!row?.trackId) return 0;
  return computeProgressTrackOffsets(db, [row]).get(row.bookId) ?? 0;
}

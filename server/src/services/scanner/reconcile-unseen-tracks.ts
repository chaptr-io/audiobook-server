import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import { type Track, tracks } from '../../db/schema';

export interface ReconcileUnseenTracksParams {
  db: AppDatabase;
  existingTracks: Track[];
  seenTrackIds: ReadonlySet<string>;
  seenBookIds: ReadonlySet<string>;
  nonPrimaryVersionIds: ReadonlySet<string>;
  nowIso: string;
}

export interface ReconcileUnseenTracksResult {
  tracksMarkedMissing: number;
  tracksReplacedPruned: number;
}

/**
 * Reconciles primary-version tracks that were not seen on disk during a scan.
 *
 * When a book is still present on disk, has at least one newly indexed track,
 * and its new on-disk duration matches the previous active duration within a
 * small tolerance (max(5s, 5%)), the unseen tracks are treated as externally
 * replaced (e.g. merged/re-encoded into a single .m4b) and hard-deleted instead
 * of soft-deleted. Otherwise, unseen tracks are soft-deleted via `missingAt`.
 */
export function reconcileUnseenTracks(
  params: ReconcileUnseenTracksParams
): ReconcileUnseenTracksResult {
  const { db, existingTracks, seenTrackIds, seenBookIds, nonPrimaryVersionIds, nowIso } = params;

  const isPrimary = (t: { versionId: string | null }) =>
    !t.versionId || !nonPrimaryVersionIds.has(t.versionId);

  const existingTrackIdSet = new Set<string>();
  const previousActiveDurationByBook = new Map<string, number>();
  const unseenTracksByBook = new Map<string, Track[]>();

  for (const t of existingTracks) {
    existingTrackIdSet.add(t.id);
    if (!isPrimary(t)) continue;
    if (t.missingAt === null) {
      previousActiveDurationByBook.set(
        t.bookId,
        (previousActiveDurationByBook.get(t.bookId) ?? 0) + t.durationSec
      );
      if (!seenTrackIds.has(t.id)) {
        const list = unseenTracksByBook.get(t.bookId);
        if (list) {
          list.push(t);
        } else {
          unseenTracksByBook.set(t.bookId, [t]);
        }
      }
    }
  }

  let tracksMarkedMissing = 0;
  let tracksReplacedPruned = 0;

  for (const [bookId, unseenTracks] of unseenTracksByBook) {
    const unseenIds = unseenTracks.map((t) => t.id);

    if (seenBookIds.has(bookId)) {
      const currentSeenPrimaryTracks = db
        .select({
          id: tracks.id,
          durationSec: tracks.durationSec,
          versionId: tracks.versionId,
        })
        .from(tracks)
        .where(and(eq(tracks.bookId, bookId), isNull(tracks.missingAt)))
        .all()
        .filter((t) => isPrimary(t) && seenTrackIds.has(t.id));

      const hasNewTrack = currentSeenPrimaryTracks.some((t) => !existingTrackIdSet.has(t.id));
      const previousDurationSec = previousActiveDurationByBook.get(bookId) ?? 0;
      const currentDurationSec = currentSeenPrimaryTracks.reduce(
        (sum, t) => sum + t.durationSec,
        0
      );
      const toleranceSec = Math.max(5, previousDurationSec * 0.05);

      if (
        hasNewTrack &&
        previousDurationSec > 0 &&
        Math.abs(currentDurationSec - previousDurationSec) <= toleranceSec
      ) {
        db.delete(tracks).where(inArray(tracks.id, unseenIds)).run();
        tracksReplacedPruned += unseenIds.length;
        continue;
      }
    }

    db.update(tracks)
      .set({ missingAt: nowIso, updatedAt: nowIso })
      .where(inArray(tracks.id, unseenIds))
      .run();
    tracksMarkedMissing += unseenIds.length;
  }

  return { tracksMarkedMissing, tracksReplacedPruned };
}

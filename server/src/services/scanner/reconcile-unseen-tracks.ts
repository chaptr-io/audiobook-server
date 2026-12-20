import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import { bookmarks, progress, type Track, tracks } from '../../db/schema';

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

function mapOverallOffsetToOrderedTracks(
  orderedTracks: ReadonlyArray<{ id: string; durationSec: number }>,
  overallSec: number
): { trackId: string | null; positionSec: number } {
  if (orderedTracks.length === 0) {
    return { trackId: null, positionSec: Math.max(0, overallSec) };
  }
  const clamped = Math.max(0, overallSec);
  let remaining = clamped;
  for (let i = 0; i < orderedTracks.length; i++) {
    const t = orderedTracks[i]!;
    const dur = Math.max(0, t.durationSec || 0);
    const isLast = i === orderedTracks.length - 1;
    if (isLast || remaining < dur) {
      return {
        trackId: t.id,
        positionSec: isLast && dur > 0 ? Math.min(remaining, dur) : remaining,
      };
    }
    remaining -= dur;
  }
  const last = orderedTracks[orderedTracks.length - 1]!;
  return { trackId: last.id, positionSec: Math.max(0, last.durationSec || 0) };
}

/**
 * Reconciles primary-version tracks that were not seen on disk during a scan.
 *
 * When a book is still present on disk, has at least one newly indexed track,
 * and its new on-disk duration matches the previous active duration within a
 * small tolerance (max(5s, 5%)), the unseen tracks are treated as externally
 * replaced (e.g. merged/re-encoded into a single .m4b) and hard-deleted instead
 * of soft-deleted — after remapping any user progress & bookmarks onto the new
 * primary tracks. Otherwise, unseen tracks are soft-deleted via `missingAt`.
 */
export function reconcileUnseenTracks(
  params: ReconcileUnseenTracksParams
): ReconcileUnseenTracksResult {
  const { db, existingTracks, seenTrackIds, seenBookIds, nonPrimaryVersionIds, nowIso } = params;

  const isPrimary = (t: { versionId: string | null }) =>
    !t.versionId || !nonPrimaryVersionIds.has(t.versionId);

  const existingTrackIdSet = new Set<string>();
  const previousActiveDurationByBook = new Map<string, number>();
  const previousPrimaryTracksByBook = new Map<string, Track[]>();
  const unseenTracksByBook = new Map<string, Track[]>();

  for (const t of existingTracks) {
    existingTrackIdSet.add(t.id);
    if (!isPrimary(t)) continue;
    if (t.missingAt === null) {
      previousActiveDurationByBook.set(
        t.bookId,
        (previousActiveDurationByBook.get(t.bookId) ?? 0) + t.durationSec
      );
      const prevList = previousPrimaryTracksByBook.get(t.bookId);
      if (prevList) {
        prevList.push(t);
      } else {
        previousPrimaryTracksByBook.set(t.bookId, [t]);
      }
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
          trackIndex: tracks.trackIndex,
          versionId: tracks.versionId,
        })
        .from(tracks)
        .where(and(eq(tracks.bookId, bookId), isNull(tracks.missingAt)))
        .orderBy(asc(tracks.trackIndex))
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
        // Compute preceding offset for each old primary track so progress & bookmarks
        // referencing unseen tracks can be remapped onto currentSeenPrimaryTracks.
        const oldOrdered = [...(previousPrimaryTracksByBook.get(bookId) ?? [])].sort(
          (a, b) => a.trackIndex - b.trackIndex
        );
        const oldOffsetByTrackId = new Map<string, number>();
        let runningOffset = 0;
        for (const oldTrack of oldOrdered) {
          oldOffsetByTrackId.set(oldTrack.id, runningOffset);
          runningOffset += Math.max(0, oldTrack.durationSec || 0);
        }

        const affectedProgress = db
          .select()
          .from(progress)
          .where(and(eq(progress.bookId, bookId), inArray(progress.trackId, unseenIds)))
          .all();
        for (const row of affectedProgress) {
          const baseOffset = row.trackId ? (oldOffsetByTrackId.get(row.trackId) ?? 0) : 0;
          const overallSec = baseOffset + Math.max(0, row.positionSec || 0);
          const mapped = mapOverallOffsetToOrderedTracks(currentSeenPrimaryTracks, overallSec);
          db.update(progress)
            .set({
              trackId: mapped.trackId,
              positionSec: mapped.positionSec,
              serverUpdatedAt: nowIso,
            })
            .where(and(eq(progress.userId, row.userId), eq(progress.bookId, row.bookId)))
            .run();
        }

        const affectedBookmarks = db
          .select()
          .from(bookmarks)
          .where(and(eq(bookmarks.bookId, bookId), inArray(bookmarks.trackId, unseenIds)))
          .all();
        for (const bm of affectedBookmarks) {
          const baseOffset = bm.trackId ? (oldOffsetByTrackId.get(bm.trackId) ?? 0) : 0;
          const overallSec = baseOffset + Math.max(0, bm.positionSec || 0);
          const mapped = mapOverallOffsetToOrderedTracks(currentSeenPrimaryTracks, overallSec);
          db.update(bookmarks)
            .set({
              trackId: mapped.trackId,
              positionSec: mapped.positionSec,
            })
            .where(eq(bookmarks.id, bm.id))
            .run();
        }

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

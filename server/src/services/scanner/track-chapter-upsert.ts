import { eq } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import { chapters, type Track, tracks } from '../../db/schema';
import { generateId } from '../../lib/crypto';
import type { ProbeResult } from '../../lib/ffprobe';

export interface ScannedTrackUpsertItem {
  id: string;
  relativePath: string;
  filename: string;
  title: string;
  discNumber: number | null;
  trackNumber: number | null;
  durationSec: number;
  sizeBytes: number;
  mtimeMs: number;
  fingerprint: string;
  mimeType: string;
  codec: string | null;
  bitrate: number | null;
  sampleRate: number | null;
  channels: number | null;
  prep?: {
    existingTrack: Track | null;
    wasSkipped?: boolean;
    wasMoved?: boolean;
  };
}

/**
 * Upserts scanned track rows and replaces/re-parents their chapters inside an active transaction.
 * Shared across `scan-single-library.ts`, `rescan-book.ts`, and `index-book-folder.ts`.
 */
export function upsertBookTracksAndChapters(params: {
  db: AppDatabase;
  bookId: string;
  folderId: string | null;
  trackPayloads: ReadonlyArray<ScannedTrackUpsertItem>;
  chaptersToWriteByTrackId: ReadonlyMap<string, ProbeResult['chapters']>;
  nowIso: string;
  preserveUnchangedUpdatedAt?: boolean;
}): void {
  const {
    db,
    bookId,
    folderId,
    trackPayloads,
    chaptersToWriteByTrackId,
    nowIso,
    preserveUnchangedUpdatedAt = false,
  } = params;

  for (let idx = 0; idx < trackPayloads.length; idx++) {
    const tp = trackPayloads[idx]!;
    const existingTrack = tp.prep?.existingTrack ?? null;
    const trackBookChanged = existingTrack !== null && existingTrack.bookId !== bookId;

    if (existingTrack) {
      const keepExistingUpdatedAt =
        preserveUnchangedUpdatedAt &&
        Boolean(tp.prep?.wasSkipped) &&
        !tp.prep?.wasMoved &&
        !trackBookChanged &&
        existingTrack.trackIndex === idx &&
        existingTrack.missingAt === null;

      db.update(tracks)
        .set({
          bookId,
          folderId,
          relativePath: tp.relativePath,
          filename: tp.filename,
          title: tp.title,
          trackIndex: idx,
          discNumber: tp.discNumber,
          trackNumber: tp.trackNumber,
          durationSec: tp.durationSec,
          sizeBytes: tp.sizeBytes,
          mtimeMs: tp.mtimeMs,
          fingerprint: tp.fingerprint,
          mimeType: tp.mimeType,
          codec: tp.codec,
          bitrate: tp.bitrate,
          sampleRate: tp.sampleRate,
          channels: tp.channels,
          missingAt: null,
          updatedAt: keepExistingUpdatedAt ? existingTrack.updatedAt : nowIso,
        })
        .where(eq(tracks.id, tp.id))
        .run();
    } else {
      db.insert(tracks)
        .values({
          id: tp.id,
          bookId,
          folderId,
          relativePath: tp.relativePath,
          filename: tp.filename,
          title: tp.title,
          trackIndex: idx,
          discNumber: tp.discNumber,
          trackNumber: tp.trackNumber,
          durationSec: tp.durationSec,
          sizeBytes: tp.sizeBytes,
          mtimeMs: tp.mtimeMs,
          fingerprint: tp.fingerprint,
          mimeType: tp.mimeType,
          codec: tp.codec,
          bitrate: tp.bitrate,
          sampleRate: tp.sampleRate,
          channels: tp.channels,
          missingAt: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();
    }

    const nextChapters = chaptersToWriteByTrackId.get(tp.id);
    if (nextChapters !== undefined) {
      if (existingTrack) {
        db.delete(chapters).where(eq(chapters.trackId, tp.id)).run();
      }
      if (nextChapters.length > 0) {
        db.insert(chapters)
          .values(
            nextChapters.map((ch) => ({
              id: generateId(),
              bookId,
              trackId: tp.id,
              chapterIndex: ch.index,
              title: ch.title,
              startSec: ch.startSec,
              endSec: ch.endSec,
            }))
          )
          .run();
      }
    } else if (trackBookChanged) {
      db.update(chapters).set({ bookId }).where(eq(chapters.trackId, tp.id)).run();
    }
  }
}

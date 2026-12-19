import type { BookDetail } from '../types/api';
import { compareTracksForUpdate } from './download-sync';

export interface MergeActiveBookMetadataResult {
  nextBook: BookDetail;
  changed: boolean;
  coverChanged: boolean;
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false;
  }
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

export interface MergeActiveBookMetadataOptions {
  includeChapters?: boolean;
}

/**
 * Merges updated book metadata into the active player's BookDetail without
 * overwriting live playback state (`progress`, `tracks`, `bookmarks`, and by
 * default `chapters`). Pass `{ includeChapters: true }` when merging a full
 * `BookDetail` after chapter edits or full book refreshes.
 * Preserves audio-structure/timeline fields (`durationSec`, `sizeBytes`,
 * `isSingleFile`, `activeVersionId`, `versions`, and `chapters`) whenever
 * `updated` comes from a different book version or omits `tracks` (e.g., a
 * `BookSummary` from a library refresh while playing an older local download).
 * Preserves referential identity when no merged fields actually changed.
 */
export function mergeActiveBookMetadata(
  prev: BookDetail,
  updated: Partial<BookDetail>,
  options?: MergeActiveBookMetadataOptions
): MergeActiveBookMetadataResult {
  if (updated.id && updated.id !== prev.id) {
    return { nextBook: prev, changed: false, coverChanged: false };
  }

  const {
    progress: _progress,
    tracks: incomingTracks,
    chapters,
    bookmarks: _bookmarks,
    durationSec: incomingDurationSec,
    sizeBytes: incomingSizeBytes,
    isSingleFile: incomingIsSingleFile,
    activeVersionId: incomingActiveVersionId,
    versions: incomingVersions,
    ...metadataPatch
  } = updated;

  const hasIncomingTracks = Array.isArray(incomingTracks) && incomingTracks.length > 0;
  const tracksMatch =
    hasIncomingTracks &&
    prev.tracks.length > 0 &&
    compareTracksForUpdate(prev.tracks, incomingTracks) === 'current';

  const patch: Record<string, unknown> = { ...metadataPatch };

  // Only allow audio-structure/version fields to change when incoming tracks match prev.tracks
  if (tracksMatch) {
    if (incomingDurationSec !== undefined) patch.durationSec = incomingDurationSec;
    if (incomingSizeBytes !== undefined) patch.sizeBytes = incomingSizeBytes;
    if (incomingIsSingleFile !== undefined) patch.isSingleFile = incomingIsSingleFile;
    if (incomingActiveVersionId !== undefined) patch.activeVersionId = incomingActiveVersionId;
    if (incomingVersions !== undefined) patch.versions = incomingVersions;
  }

  if (options?.includeChapters && chapters !== undefined) {
    const prevTrackIds = new Set(prev.tracks.map((t) => t.id));
    const chaptersCompatible =
      tracksMatch ||
      (!hasIncomingTracks && chapters.every((ch) => !ch.trackId || prevTrackIds.has(ch.trackId)));
    if (chaptersCompatible) {
      patch.chapters = chapters;
    }
  }

  const coverChanged =
    ('coverUrl' in metadataPatch && metadataPatch.coverUrl !== prev.coverUrl) ||
    ('hasCover' in metadataPatch && metadataPatch.hasCover !== prev.hasCover);

  let changed = false;
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    const prevValue = (prev as unknown as Record<string, unknown>)[key];
    if (!valuesEqual(prevValue, value)) {
      changed = true;
      break;
    }
  }

  if (!changed) {
    return { nextBook: prev, changed: false, coverChanged: false };
  }

  const nextBook: BookDetail = { ...prev };
  const target = nextBook as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) {
      target[key] = value;
    }
  }

  return { nextBook, changed: true, coverChanged };
}

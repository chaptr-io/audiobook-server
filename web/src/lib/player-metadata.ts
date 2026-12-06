import type { BookDetail } from '../types/api';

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
    tracks: _tracks,
    chapters,
    bookmarks: _bookmarks,
    ...metadataPatch
  } = updated;

  const patch: Record<string, unknown> = { ...metadataPatch };
  if (options?.includeChapters && chapters !== undefined) {
    patch.chapters = chapters;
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

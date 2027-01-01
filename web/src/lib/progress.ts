import type { Progress } from '../types/api';

export type BookProgressLike = {
  progress?: Progress | null;
  readingProgress?: { fraction: number; serverUpdatedAt?: string } | null;
  readingProgressSummary?: { fraction: number; serverUpdatedAt?: string } | null;
  ebooks?: readonly {
    readingProgress?: { fraction: number; serverUpdatedAt?: string } | null;
  }[];
  hasAudio?: boolean;
  hasEbook?: boolean;
  isSingleFile?: boolean;
  tracks?: readonly { id: string; durationSec: number }[];
};

function getBookReadingFraction(book: BookProgressLike): number {
  let maxFrac = book.readingProgress?.fraction ?? book.readingProgressSummary?.fraction ?? 0;
  if (book.ebooks && book.ebooks.length > 0) {
    for (const eb of book.ebooks) {
      const f = eb.readingProgress?.fraction ?? 0;
      if (Number.isFinite(f) && f > maxFrac) maxFrac = f;
    }
  }
  return typeof maxFrac === 'number' && Number.isFinite(maxFrac) && maxFrac > 0
    ? Math.min(1, maxFrac)
    : 0;
}

export type BookProgressMetricsLike = BookProgressLike & {
  durationSec: number;
};

export function isBookFinished(book: BookProgressLike): boolean {
  return Boolean(book.progress?.isFinished);
}

/**
 * Canonical "in progress" predicate shared across Home, Library, Series, BookCard,
 * BookDetail, and Last Played sorting.
 *
 * - Single-file books (1 track) require `positionSec > 0`, so legacy or reset rows at
 *   0:00 with a leftover trackId are never misclassified as in progress.
 * - Multi-track books also treat `positionSec === 0` with a non-null `trackId` as in
 *   progress (the server clears `trackId` for Track 0 at 0:00 and preserves Track 2+).
 */
export function isBookInProgress(book: BookProgressLike): boolean {
  const p = book.progress;
  if (p?.isFinished) return false;
  if (p) {
    if (p.positionSec > 0) return true;
    if (!book.isSingleFile && p.trackId !== null) return true;
  }
  return getBookReadingFraction(book) > 0;
}

export function isBookUnread(book: BookProgressLike): boolean {
  return !isBookFinished(book) && !isBookInProgress(book);
}

export interface SelectionProgressState {
  allFinished: boolean;
  anyHasProgress: boolean;
  unfinishedIds: string[];
  resettableIds: string[];
}

export function getSelectionProgressState<T extends BookProgressLike & { id: string }>(
  books: readonly T[]
): SelectionProgressState {
  const unfinishedIds: string[] = [];
  const resettableIds: string[] = [];

  for (const book of books) {
    if (!isBookFinished(book)) {
      unfinishedIds.push(book.id);
    }
    if (!isBookUnread(book)) {
      resettableIds.push(book.id);
    }
  }

  return {
    allFinished: books.length > 0 && unfinishedIds.length === 0,
    anyHasProgress: resettableIds.length > 0,
    unfinishedIds,
    resettableIds,
  };
}

/**
 * Resolves the cumulative playback position (in seconds) across the entire book.
 *
 * `progress.positionSec` is track-relative (position within `progress.trackId`).
 * This helper prefers server-computed `progress.overallPositionSec`, falls back
 * to summing preceding track durations when `book.tracks` is available, and
 * finally falls back to `progress.positionSec`.
 */
export function getBookOverallPositionSec(book: BookProgressLike): number {
  const p = book.progress;
  if (!p) return 0;
  if (typeof p.overallPositionSec === 'number' && Number.isFinite(p.overallPositionSec)) {
    return Math.max(0, p.overallPositionSec);
  }
  const trackPos = Math.max(0, p.positionSec ?? 0);
  if (p.trackId && book.tracks && book.tracks.length > 1) {
    let offset = 0;
    for (const t of book.tracks) {
      if (t.id === p.trackId) {
        return offset + trackPos;
      }
      offset += Math.max(0, t.durationSec || 0);
    }
  }
  return trackPos;
}

/**
 * Ensures `progress.overallPositionSec` is populated for multi-track books so
 * BookSummary consumers (which don't carry `tracks`) render cumulative book progress
 * rather than falling back to track-relative `positionSec`.
 */
export function enrichProgressWithOverallPosition(
  progress: Progress,
  tracks?: readonly { id: string; durationSec: number }[] | null,
  fallbackOverallSec?: number | null
): Progress {
  if (
    typeof progress.overallPositionSec === 'number' &&
    Number.isFinite(progress.overallPositionSec)
  ) {
    return progress;
  }
  if (progress.trackId && tracks && tracks.length > 1) {
    const overallPositionSec = getBookOverallPositionSec({ progress, tracks });
    return { ...progress, overallPositionSec };
  }
  if (typeof fallbackOverallSec === 'number' && Number.isFinite(fallbackOverallSec)) {
    return { ...progress, overallPositionSec: Math.max(0, fallbackOverallSec) };
  }
  return progress;
}

export function getBookAudioProgressPct(book: BookProgressMetricsLike): number {
  if (isBookFinished(book)) return 100;
  const durationSec = Math.max(0, book.durationSec || 0);
  const posSec = getBookOverallPositionSec(book);
  if (durationSec > 0 && posSec > 0) {
    return Math.min(99, Math.max(1, Math.round((posSec / durationSec) * 100)));
  }
  return 0;
}

export function getBookReadingProgressPct(book: BookProgressLike): number {
  const readingFraction = getBookReadingFraction(book);
  if (readingFraction > 0) {
    return Math.min(99, Math.max(1, Math.round(readingFraction * 100)));
  }
  return 0;
}

export function getBookProgressPct(book: BookProgressMetricsLike): number {
  if (isBookFinished(book)) return 100;
  if (!isBookInProgress(book)) return 0;
  const audioPct = getBookAudioProgressPct(book);
  const readingPct = getBookReadingProgressPct(book);
  if (audioPct > 0 || readingPct > 0) {
    return Math.max(audioPct, readingPct);
  }
  return 0;
}

export const UP_NEXT_NEARLY_FINISHED_MIN_PCT = 95;
export const UP_NEXT_NEARLY_FINISHED_MAX_REMAINING_SEC = 15 * 60;
export const UP_NEXT_NEARLY_FINISHED_HIGH_PCT = 98;

export function getBookProgressMetrics(book: BookProgressMetricsLike) {
  const durationSec = Math.max(0, book.durationSec || 0);
  const isFinished = isBookFinished(book);
  const isInProgress = isBookInProgress(book);
  const rawPosSec = isFinished ? durationSec : isInProgress ? getBookOverallPositionSec(book) : 0;
  const posSec = durationSec > 0 ? Math.min(durationSec, rawPosSec) : rawPosSec;
  const pct = getBookProgressPct(book);
  const remainingSec = isFinished ? 0 : Math.max(0, durationSec - posSec);
  return { durationSec, posSec, isFinished, isInProgress, pct, remainingSec };
}

/**
 * Returns true when an in-progress book is close enough to the end (e.g. credits,
 * author's notes, or next-book preview) that the next book in its series should
 * surface in "Up Next" without auto-marking this book as finished.
 */
export function isBookNearlyFinished(book: BookProgressMetricsLike): boolean {
  const { durationSec, isFinished, isInProgress, pct, remainingSec } = getBookProgressMetrics(book);
  if (isFinished || !isInProgress) return false;
  if (pct >= UP_NEXT_NEARLY_FINISHED_HIGH_PCT) return true;
  if (durationSec <= 0) return false;
  return (
    pct >= UP_NEXT_NEARLY_FINISHED_MIN_PCT &&
    remainingSec <= UP_NEXT_NEARLY_FINISHED_MAX_REMAINING_SEC
  );
}

export interface SyncProgressPositionInput {
  isNativeAndroid: boolean;
  isStandby: boolean;
  hasAudioSrc: boolean;
  audioCurrentTime: number;
  pendingSeekSec: number | null;
  overridePosition?: number;
  audioReadyState?: number;
  hasAudioError?: boolean;
  isAudioPaused?: boolean;
  hasUnsyncedLocalChange?: boolean;
  requireActiveOrDirty?: boolean;
}

/**
 * Resolves the playback position (in seconds) that is safe to sync to the server,
 * or returns `null` when syncing should be skipped (native Android bridge,
 * standby mini-player, unloaded/errored `<audio>`, or idle paused tabs with no
 * unsynced local changes).
 *
 * When a track is still loading (`pendingSeekSec !== null`), prefers `pendingSeekSec`
 * over `audioCurrentTime` (which is still 0 until `loadedmetadata` fires).
 */
export function resolveSyncableProgressPosition(input: SyncProgressPositionInput): number | null {
  if (input.isNativeAndroid || input.isStandby) return null;
  if (input.overridePosition !== undefined) {
    return Number.isFinite(input.overridePosition) ? Math.max(0, input.overridePosition) : 0;
  }
  if (!input.hasAudioSrc || input.hasAudioError) return null;
  if (input.requireActiveOrDirty && input.isAudioPaused && !input.hasUnsyncedLocalChange) {
    return null;
  }
  if (
    input.pendingSeekSec === null &&
    input.audioReadyState !== undefined &&
    input.audioReadyState < 1
  ) {
    return null;
  }
  const rawPos = input.pendingSeekSec ?? input.audioCurrentTime;
  return Number.isFinite(rawPos) ? Math.max(0, rawPos) : 0;
}

export interface ResumeProgressComparisonInput {
  localTrackId: string | null;
  localPositionSec: number;
  hasUnsyncedLocalChange: boolean;
  localUpdatedAtMs?: number | null;
  serverProgress: Progress | null | undefined;
  toleranceSec?: number;
}

export type ResumeProgressDecision =
  | { action: 'keep_local' }
  | { action: 'adopt_server'; trackId: string | null; positionSec: number };

/**
 * Decides whether resuming a paused web player should adopt fresher server progress
 * (e.g. from another device like a phone) or keep the current local position.
 */
export function resolveResumeProgressDecision(
  input: ResumeProgressComparisonInput
): ResumeProgressDecision {
  const server = input.serverProgress;
  if (!server) return { action: 'keep_local' };

  const serverMs = Date.parse(server.clientUpdatedAt || server.serverUpdatedAt);
  const localMs = input.localUpdatedAtMs ?? null;

  if (
    input.hasUnsyncedLocalChange &&
    localMs !== null &&
    Number.isFinite(localMs) &&
    (!Number.isFinite(serverMs) || localMs >= serverMs)
  ) {
    return { action: 'keep_local' };
  }

  if (
    localMs !== null &&
    Number.isFinite(localMs) &&
    Number.isFinite(serverMs) &&
    localMs > serverMs
  ) {
    return { action: 'keep_local' };
  }

  // If book was remotely finished or reset to unread and user hits Play, restart from Track 0 at 0:00
  if (server.isFinished || (server.positionSec <= 0 && server.trackId === null)) {
    return { action: 'adopt_server', trackId: null, positionSec: 0 };
  }

  const toleranceSec = input.toleranceSec ?? 2;
  const trackChanged = server.trackId !== null && server.trackId !== input.localTrackId;
  const posChanged = Math.abs(server.positionSec - input.localPositionSec) > toleranceSec;

  if (trackChanged || posChanged) {
    return {
      action: 'adopt_server',
      trackId: server.trackId,
      positionSec: Math.max(0, server.positionSec),
    };
  }

  return { action: 'keep_local' };
}

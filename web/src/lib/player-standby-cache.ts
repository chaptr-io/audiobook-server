import type { BookDetail } from '../types/api';

export const PLAYER_STANDBY_CACHE_KEY = 'audiobook_player_standby_v1';

export interface CachedPlayerStandby {
  book: BookDetail;
  trackIndex: number;
  currentTime: number;
  duration: number;
  savedAt: number;
}

export function stripBookForStandbyCache(book: BookDetail): BookDetail {
  return {
    ...book,
    description: null,
  };
}

export function readCachedPlayerStandby(
  storage: Pick<Storage, 'getItem'> | null = typeof localStorage !== 'undefined'
    ? localStorage
    : null
): CachedPlayerStandby | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(PLAYER_STANDBY_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedPlayerStandby> | null;
    const book = parsed?.book;
    if (
      !book ||
      typeof book.id !== 'string' ||
      !book.id ||
      typeof book.title !== 'string' ||
      !Array.isArray(book.tracks) ||
      book.tracks.length === 0 ||
      !Array.isArray(book.chapters) ||
      !Array.isArray(book.bookmarks)
    ) {
      return null;
    }

    const rawIdx =
      typeof parsed?.trackIndex === 'number' && Number.isFinite(parsed.trackIndex)
        ? Math.floor(parsed.trackIndex)
        : 0;
    const trackIndex = Math.max(0, Math.min(rawIdx, book.tracks.length - 1));
    const currentTime =
      typeof parsed?.currentTime === 'number' &&
      Number.isFinite(parsed.currentTime) &&
      parsed.currentTime >= 0
        ? parsed.currentTime
        : 0;
    const trackDuration = book.tracks[trackIndex]?.durationSec;
    const fallbackDuration =
      typeof trackDuration === 'number' && Number.isFinite(trackDuration) && trackDuration >= 0
        ? trackDuration
        : 0;
    const duration =
      typeof parsed?.duration === 'number' &&
      Number.isFinite(parsed.duration) &&
      parsed.duration >= 0
        ? parsed.duration
        : fallbackDuration;
    const savedAt =
      typeof parsed?.savedAt === 'number' && Number.isFinite(parsed.savedAt)
        ? parsed.savedAt
        : 0;

    return {
      book: stripBookForStandbyCache(book),
      trackIndex,
      currentTime,
      duration,
      savedAt,
    };
  } catch {
    return null;
  }
}

export function writeCachedPlayerStandby(
  snapshot: Omit<CachedPlayerStandby, 'savedAt'>,
  storage: Pick<Storage, 'setItem'> | null = typeof localStorage !== 'undefined'
    ? localStorage
    : null
): void {
  if (
    !storage ||
    !snapshot.book?.id ||
    !Array.isArray(snapshot.book.tracks) ||
    snapshot.book.tracks.length === 0
  ) {
    return;
  }
  try {
    const rawIdx = Number.isFinite(snapshot.trackIndex) ? Math.floor(snapshot.trackIndex) : 0;
    const trackIndex = Math.max(0, Math.min(rawIdx, snapshot.book.tracks.length - 1));
    const currentTime =
      Number.isFinite(snapshot.currentTime) && snapshot.currentTime >= 0
        ? snapshot.currentTime
        : 0;
    const trackDuration = snapshot.book.tracks[trackIndex]?.durationSec;
    const fallbackDuration =
      typeof trackDuration === 'number' && Number.isFinite(trackDuration) && trackDuration >= 0
        ? trackDuration
        : 0;
    const duration =
      Number.isFinite(snapshot.duration) && snapshot.duration >= 0
        ? snapshot.duration
        : fallbackDuration;

    const payload: CachedPlayerStandby = {
      book: stripBookForStandbyCache(snapshot.book),
      trackIndex,
      currentTime,
      duration,
      savedAt: Date.now(),
    };
    storage.setItem(PLAYER_STANDBY_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or serialization errors
  }
}

export function clearCachedPlayerStandby(
  storage: Pick<Storage, 'removeItem'> | null = typeof localStorage !== 'undefined'
    ? localStorage
    : null
): void {
  if (!storage) return;
  try {
    storage.removeItem(PLAYER_STANDBY_CACHE_KEY);
  } catch {
    // Ignore storage errors
  }
}

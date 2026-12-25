import type { PlaybackPositionHistoryEntry, PlaybackPositionHistoryReason } from '../types/api';

const STORAGE_PREFIX = 'audiobook_playback_history_v1:';
const INDEX_STORAGE_KEY = 'audiobook_playback_history_index_v1';
const MAX_LOCAL_ENTRIES = 50;
export const MAX_LOCAL_HISTORY_BOOKS = 75;
const DEDUP_POSITION_DELTA_SEC = 3;
const DEDUP_TIME_WINDOW_MS = 10_000;

function readHistoryBookIndex(): string[] {
  try {
    const raw = localStorage.getItem(INDEX_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === 'string' && id.length > 0);
  } catch {
    return [];
  }
}

function listStoredHistoryBookIds(): string[] {
  const ids: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(STORAGE_PREFIX)) {
        ids.push(key.slice(STORAGE_PREFIX.length));
      }
    }
  } catch {
    // ignore storage iteration errors
  }
  return ids;
}

function touchAndPruneHistoryBookIndex(bookId: string): void {
  try {
    const existingIndex = readHistoryBookIndex();
    const known = new Set(existingIndex);
    // Include any pre-existing unindexed keys so upgrades also enforce the LRU bound
    const unindexed: string[] = [];
    for (const storedId of listStoredHistoryBookIds()) {
      if (!known.has(storedId) && storedId !== bookId) {
        unindexed.push(storedId);
        known.add(storedId);
      }
    }
    const next = [...unindexed, ...existingIndex.filter((id) => id !== bookId), bookId];
    while (next.length > MAX_LOCAL_HISTORY_BOOKS) {
      const evicted = next.shift();
      if (evicted) {
        localStorage.removeItem(`${STORAGE_PREFIX}${evicted}`);
      }
    }
    localStorage.setItem(INDEX_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

export function readLocalPlaybackHistory(bookId: string): PlaybackPositionHistoryEntry[] {
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${bookId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is PlaybackPositionHistoryEntry => {
        return (
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as PlaybackPositionHistoryEntry).id === 'string' &&
          typeof (item as PlaybackPositionHistoryEntry).positionSec === 'number'
        );
      })
      .slice(0, MAX_LOCAL_ENTRIES);
  } catch {
    return [];
  }
}

export function writeLocalPlaybackHistory(
  bookId: string,
  entries: PlaybackPositionHistoryEntry[]
): void {
  try {
    localStorage.setItem(
      `${STORAGE_PREFIX}${bookId}`,
      JSON.stringify(entries.slice(0, MAX_LOCAL_ENTRIES))
    );
    touchAndPruneHistoryBookIndex(bookId);
  } catch {
    // ignore storage errors
  }
}

export function appendLocalPlaybackHistory(
  bookId: string,
  input: {
    trackId: string | null;
    positionSec: number;
    chapterTitle: string | null;
    reason: PlaybackPositionHistoryReason;
    createdAt?: string;
  }
): {
  entry: PlaybackPositionHistoryEntry;
  deduplicated: boolean;
  list: PlaybackPositionHistoryEntry[];
} {
  const existing = readLocalPlaybackHistory(bookId);
  const createdAt = input.createdAt ?? new Date().toISOString();
  const latest = existing[0];
  if (latest) {
    const posDelta = Math.abs(latest.positionSec - input.positionSec);
    const timeDelta = Math.abs(Date.parse(createdAt) - Date.parse(latest.createdAt));
    const sameTrack = (latest.trackId ?? null) === (input.trackId ?? null);
    const isPause = (reason: string) => reason === 'pause' || reason.startsWith('pause_');
    const isResume = (reason: string) => reason === 'resume' || reason.startsWith('resume_');
    const isPlayPauseFlip =
      (isPause(latest.reason) && isResume(input.reason)) ||
      (isResume(latest.reason) && isPause(input.reason)) ||
      (input.reason === 'sleep_timer_shake_reset' && latest.reason !== 'sleep_timer_shake_reset') ||
      (input.reason === 'sleep_timer_warning' && latest.reason !== 'sleep_timer_warning');
    if (
      !isPlayPauseFlip &&
      sameTrack &&
      posDelta < DEDUP_POSITION_DELTA_SEC &&
      timeDelta < DEDUP_TIME_WINDOW_MS
    ) {
      return { entry: latest, deduplicated: true, list: existing };
    }
  }

  const entry: PlaybackPositionHistoryEntry = {
    id:
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    bookId,
    trackId: input.trackId,
    positionSec: Math.max(0, input.positionSec),
    chapterTitle: input.chapterTitle,
    reason: input.reason,
    createdAt,
  };

  const next = [entry, ...existing].slice(0, MAX_LOCAL_ENTRIES);
  writeLocalPlaybackHistory(bookId, next);
  return { entry, deduplicated: false, list: next };
}

export function mergePlaybackHistory(
  serverItems: PlaybackPositionHistoryEntry[],
  localItems: PlaybackPositionHistoryEntry[]
): PlaybackPositionHistoryEntry[] {
  const byKey = new Map<string, PlaybackPositionHistoryEntry>();
  for (const item of [...serverItems, ...localItems]) {
    const key = `${item.trackId ?? ''}:${item.reason}:${Math.round(item.positionSec)}:${Math.floor(Date.parse(item.createdAt) / 5000)}`;
    if (!byKey.has(key)) {
      byKey.set(key, item);
    }
  }
  return Array.from(byKey.values())
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, MAX_LOCAL_ENTRIES);
}

export function clearLocalPlaybackHistory(bookId: string): void {
  try {
    localStorage.removeItem(`${STORAGE_PREFIX}${bookId}`);
    const next = readHistoryBookIndex().filter((id) => id !== bookId);
    if (next.length === 0) {
      localStorage.removeItem(INDEX_STORAGE_KEY);
    } else {
      localStorage.setItem(INDEX_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore
  }
}

export function clearAllLocalPlaybackHistory(): void {
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && (key.startsWith(STORAGE_PREFIX) || key === INDEX_STORAGE_KEY)) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      localStorage.removeItem(key);
    }
  } catch {
    // ignore
  }
}

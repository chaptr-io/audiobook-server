import { type EqBands, type EqPresetId, normalizeEqBands, normalizeEqPreset } from './audio-eq';
import { clampVolumeBoostDb } from './volume-boost';

export interface BookPlaybackOverride {
  playbackRate: number | null;
  volumeBoostDb: number | null;
  autoNormalizeEnabled: boolean | null;
  drcEnabled: boolean | null;
  eqPreset: EqPresetId | null;
  eqBands: EqBands | null;
}

const STORAGE_KEY = 'audiobook_per_book_playback_overrides_v1';
const MAX_STORED_BOOKS = 500;

function readAllOverrides(): Record<string, Partial<BookPlaybackOverride>> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, Partial<BookPlaybackOverride>>;
  } catch {
    return {};
  }
}

function writeAllOverrides(map: Record<string, Partial<BookPlaybackOverride>>): void {
  try {
    const keys = Object.keys(map);
    if (keys.length > MAX_STORED_BOOKS) {
      for (const key of keys.slice(0, keys.length - MAX_STORED_BOOKS)) {
        delete map[key];
      }
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export function getBookPlaybackOverride(bookId: string): BookPlaybackOverride {
  const map = readAllOverrides();
  const entry = map[bookId];
  if (!entry) {
    return {
      playbackRate: null,
      volumeBoostDb: null,
      autoNormalizeEnabled: null,
      drcEnabled: null,
      eqPreset: null,
      eqBands: null,
    };
  }
  const rate =
    typeof entry.playbackRate === 'number' &&
    Number.isFinite(entry.playbackRate) &&
    entry.playbackRate >= 0.5 &&
    entry.playbackRate <= 3
      ? Math.round(entry.playbackRate * 40) / 40
      : null;
  const boost =
    typeof entry.volumeBoostDb === 'number' && Number.isFinite(entry.volumeBoostDb)
      ? clampVolumeBoostDb(entry.volumeBoostDb)
      : null;
  const autoNormalizeEnabled =
    typeof entry.autoNormalizeEnabled === 'boolean' ? entry.autoNormalizeEnabled : null;
  const drcEnabled = typeof entry.drcEnabled === 'boolean' ? entry.drcEnabled : null;
  const eqPreset = typeof entry.eqPreset === 'string' ? normalizeEqPreset(entry.eqPreset) : null;
  const eqBands = Array.isArray(entry.eqBands) ? normalizeEqBands(entry.eqBands) : null;
  return {
    playbackRate: rate,
    volumeBoostDb: boost,
    autoNormalizeEnabled,
    drcEnabled,
    eqPreset,
    eqBands,
  };
}

export function setBookPlaybackOverride(
  bookId: string,
  patch: Partial<BookPlaybackOverride>
): BookPlaybackOverride {
  const map = readAllOverrides();
  const current = getBookPlaybackOverride(bookId);
  const next: BookPlaybackOverride = {
    playbackRate:
      patch.playbackRate !== undefined
        ? patch.playbackRate === null
          ? null
          : Math.max(0.5, Math.min(3, Math.round(patch.playbackRate * 40) / 40))
        : current.playbackRate,
    volumeBoostDb:
      patch.volumeBoostDb !== undefined
        ? patch.volumeBoostDb === null
          ? null
          : clampVolumeBoostDb(patch.volumeBoostDb)
        : current.volumeBoostDb,
    autoNormalizeEnabled:
      patch.autoNormalizeEnabled !== undefined
        ? patch.autoNormalizeEnabled === null
          ? null
          : Boolean(patch.autoNormalizeEnabled)
        : current.autoNormalizeEnabled,
    drcEnabled:
      patch.drcEnabled !== undefined
        ? patch.drcEnabled === null
          ? null
          : Boolean(patch.drcEnabled)
        : current.drcEnabled,
    eqPreset:
      patch.eqPreset !== undefined
        ? patch.eqPreset === null
          ? null
          : normalizeEqPreset(patch.eqPreset)
        : current.eqPreset,
    eqBands:
      patch.eqBands !== undefined
        ? patch.eqBands === null
          ? null
          : normalizeEqBands(patch.eqBands)
        : current.eqBands,
  };
  if (
    next.playbackRate === null &&
    next.volumeBoostDb === null &&
    next.autoNormalizeEnabled === null &&
    next.drcEnabled === null &&
    next.eqPreset === null &&
    next.eqBands === null
  ) {
    delete map[bookId];
  } else {
    map[bookId] = next;
  }
  writeAllOverrides(map);
  return next;
}

export function clearBookPlaybackOverrides(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

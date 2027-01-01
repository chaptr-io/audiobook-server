import type { PlayerPreferences } from '../types/api';
import type { playerApi } from './api/player';

export type PendingPreferencesPatchPayload = Parameters<typeof playerApi.updatePreferences>[0];

export const PENDING_PREFS_STORAGE_KEY = 'audiobook_pending_prefs_patch_v1';
export const OFFLINE_PREFERENCES_SYNCED_EVENT = 'audiobook:offline-preferences-synced';

export interface StoredPendingPreferencesPatch {
  patch: PendingPreferencesPatchPayload;
  updatedAt: string;
  version: number;
}

/**
 * Shallow-merges two preference patches while deep-merging nested `themeStyle`,
 * `androidThemeStyle`, and `readerSettings` objects so sequential offline edits
 * to different sub-fields are both preserved.
 */
export function mergePreferencePatches(
  base: PendingPreferencesPatchPayload | null | undefined,
  incoming: PendingPreferencesPatchPayload
): PendingPreferencesPatchPayload {
  if (!base) return { ...incoming };
  const merged: PendingPreferencesPatchPayload = {
    ...base,
    ...incoming,
  };
  if (base.themeStyle && incoming.themeStyle) {
    merged.themeStyle = {
      ...(base.themeStyle as Record<string, unknown>),
      ...(incoming.themeStyle as Record<string, unknown>),
    };
  }
  if (base.androidThemeStyle && incoming.androidThemeStyle) {
    merged.androidThemeStyle = {
      ...(base.androidThemeStyle as Record<string, unknown>),
      ...(incoming.androidThemeStyle as Record<string, unknown>),
    };
  }
  if (base.readerSettings && incoming.readerSettings) {
    merged.readerSettings = { ...base.readerSettings, ...incoming.readerSettings };
  }
  return merged;
}

/**
 * Overlays an unsynced local preference patch on top of a server snapshot so
 * stale GET/SSE responses never clobber offline edits before they flush.
 */
export function applyPendingPatchToServerPreferences(
  serverPrefs: PlayerPreferences,
  pendingPatch: PendingPreferencesPatchPayload | null | undefined
): PlayerPreferences {
  if (!pendingPatch || Object.keys(pendingPatch).length === 0) {
    return serverPrefs;
  }
  const merged = {
    ...serverPrefs,
    ...pendingPatch,
  } as PlayerPreferences;
  if (pendingPatch.themeStyle) {
    merged.themeStyle = {
      ...serverPrefs.themeStyle,
      ...(pendingPatch.themeStyle as Record<string, unknown>),
    } as PlayerPreferences['themeStyle'];
  }
  if (pendingPatch.androidThemeStyle) {
    merged.androidThemeStyle = {
      ...(serverPrefs.androidThemeStyle ?? serverPrefs.themeStyle),
      ...(pendingPatch.androidThemeStyle as Record<string, unknown>),
    } as PlayerPreferences['androidThemeStyle'];
  }
  if (pendingPatch.readerSettings) {
    merged.readerSettings = { ...serverPrefs.readerSettings, ...pendingPatch.readerSettings };
  }
  return merged;
}

export function readStoredPendingPreferencesPatch(): StoredPendingPreferencesPatch | null {
  try {
    const raw = localStorage.getItem(PENDING_PREFS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredPendingPreferencesPatch>;
    if (!parsed || typeof parsed.patch !== 'object' || parsed.patch === null) return null;
    if (Object.keys(parsed.patch).length === 0) return null;
    return {
      patch: parsed.patch,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
      version:
        typeof parsed.version === 'number' && Number.isFinite(parsed.version) ? parsed.version : 1,
    };
  } catch {
    return null;
  }
}

export function writeStoredPendingPreferencesPatch(
  record: StoredPendingPreferencesPatch | null
): void {
  try {
    if (!record || Object.keys(record.patch).length === 0) {
      localStorage.removeItem(PENDING_PREFS_STORAGE_KEY);
    } else {
      localStorage.setItem(PENDING_PREFS_STORAGE_KEY, JSON.stringify(record));
    }
  } catch {
    // Ignore storage errors
  }
}

export function clearStoredPendingPreferencesPatch(): void {
  writeStoredPendingPreferencesPatch(null);
}

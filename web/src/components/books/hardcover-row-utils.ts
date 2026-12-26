export const DEFAULT_HARDCOVER_MIN_PROGRESS_PERCENT = 5;

export const HARDCOVER_ENABLED_STORAGE_PREFIX = 'audiobook:hardcover-enabled:';
const lastKnownHardcoverEnabledByUser = new Map<string, boolean>();

export interface HardcoverRowVisibilityInput {
  hasMapping: boolean;
  isFinished: boolean;
  overallPositionSec: number;
  durationSec: number;
  minProgressPercent?: number | null;
}

export function shouldShowHardcoverBookRow({
  hasMapping,
  isFinished,
  overallPositionSec,
  durationSec,
  minProgressPercent,
}: HardcoverRowVisibilityInput): boolean {
  if (hasMapping || isFinished) return true;
  const posSec = Math.max(0, Number.isFinite(overallPositionSec) ? overallPositionSec : 0);
  if (posSec <= 0) return false;
  const durSec = Math.max(0, Number.isFinite(durationSec) ? durationSec : 0);
  if (durSec <= 0) {
    return posSec >= 60;
  }
  const threshold =
    typeof minProgressPercent === 'number' && Number.isFinite(minProgressPercent)
      ? Math.max(0, Math.min(100, minProgressPercent))
      : DEFAULT_HARDCOVER_MIN_PROGRESS_PERCENT;
  return (posSec / durSec) * 100 >= threshold;
}

export function readKnownHardcoverEnabled(userCacheKey: string): boolean {
  const mem = lastKnownHardcoverEnabledByUser.get(userCacheKey);
  if (mem !== undefined) return mem;
  try {
    const raw = window.localStorage.getItem(`${HARDCOVER_ENABLED_STORAGE_PREFIX}${userCacheKey}`);
    if (raw === '1') {
      lastKnownHardcoverEnabledByUser.set(userCacheKey, true);
      return true;
    }
    if (raw === '0') {
      lastKnownHardcoverEnabledByUser.set(userCacheKey, false);
      return false;
    }
  } catch {
    // ignore storage errors
  }
  return false;
}

export function writeKnownHardcoverEnabled(userCacheKey: string, enabled: boolean): void {
  lastKnownHardcoverEnabledByUser.set(userCacheKey, enabled);
  try {
    window.localStorage.setItem(
      `${HARDCOVER_ENABLED_STORAGE_PREFIX}${userCacheKey}`,
      enabled ? '1' : '0'
    );
  } catch {
    // ignore storage errors
  }
}

export function clearHardcoverEnabledCache(options?: { clearStorage?: boolean }): void {
  lastKnownHardcoverEnabledByUser.clear();
  if (options?.clearStorage !== false) {
    try {
      for (let i = window.localStorage.length - 1; i >= 0; i--) {
        const key = window.localStorage.key(i);
        if (key?.startsWith(HARDCOVER_ENABLED_STORAGE_PREFIX)) {
          window.localStorage.removeItem(key);
        }
      }
    } catch {
      // ignore storage errors
    }
  }
}

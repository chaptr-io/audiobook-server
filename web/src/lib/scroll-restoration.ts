export type ScrollNavigationType = 'POP' | 'PUSH' | 'REPLACE';

export type ScrollAction =
  | { type: 'noop' }
  | { type: 'top' }
  | { type: 'hash'; id: string }
  | { type: 'restore'; top: number };

const PERSISTENT_SCROLL_PATHNAMES = new Set(['/themes']);

export function shouldRememberPathnameScroll(pathname: string): boolean {
  return PERSISTENT_SCROLL_PATHNAMES.has(pathname);
}

export function pathnameScrollKey(pathname: string): string {
  return `path:${pathname}`;
}

export function decodeHashTargetId(hash: string): string | null {
  if (!hash || hash.length <= 1) {
    return null;
  }

  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!raw) {
    return null;
  }

  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    // Fall back to the raw hash slice if percent-encoding is malformed.
  }

  return decoded.length > 0 ? decoded : null;
}

export function resolveScrollAction(input: {
  prevPathname: string | null;
  nextPathname: string;
  navigationType: ScrollNavigationType;
  savedY: number | undefined;
  savedPathnameY?: number;
  hash: string;
}): ScrollAction {
  const { prevPathname, nextPathname, navigationType, savedY, savedPathnameY, hash } = input;

  if (prevPathname === null || prevPathname === nextPathname) {
    return { type: 'noop' };
  }

  if (navigationType === 'POP') {
    const candidate =
      savedY !== undefined
        ? savedY
        : shouldRememberPathnameScroll(nextPathname)
          ? savedPathnameY
          : undefined;
    const top =
      typeof candidate === 'number' && Number.isFinite(candidate) && candidate > 0 ? candidate : 0;
    return { type: 'restore', top };
  }

  const hashId = decodeHashTargetId(hash);
  if (hashId) {
    return { type: 'hash', id: hashId };
  }

  if (
    shouldRememberPathnameScroll(nextPathname) &&
    typeof savedPathnameY === 'number' &&
    Number.isFinite(savedPathnameY) &&
    savedPathnameY > 0
  ) {
    return { type: 'restore', top: savedPathnameY };
  }

  return { type: 'top' };
}

export class ScrollPositionStore {
  private readonly positions = new Map<string, number>();
  private readonly storage: Storage | null;
  private readonly storageKey: string;
  private readonly maxEntries: number;

  constructor(
    storage: Storage | null = null,
    storageKey = 'audiobook_scroll_positions',
    maxEntries = 100
  ) {
    this.storage = storage;
    this.storageKey = storageKey;
    this.maxEntries = Math.max(1, maxEntries);

    if (!this.storage) {
      return;
    }

    try {
      const raw = this.storage.getItem(this.storageKey);
      if (!raw) return;
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return;
      }
      for (const [key, value] of Object.entries(parsed)) {
        if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
          this.set(key, value);
        }
      }
    } catch {
      // Ignore storage read/parse errors.
    }
  }

  get(key: string): number | undefined {
    return this.positions.get(key);
  }

  set(key: string, y: number): void {
    if (!Number.isFinite(y)) {
      return;
    }
    const clamped = Math.max(0, Math.round(y));
    this.positions.delete(key);
    this.positions.set(key, clamped);

    while (this.positions.size > this.maxEntries) {
      const oldestKey = this.positions.keys().next().value;
      if (oldestKey === undefined) break;
      this.positions.delete(oldestKey);
    }
  }

  persist(): void {
    if (!this.storage) {
      return;
    }
    try {
      this.storage.setItem(this.storageKey, JSON.stringify(Object.fromEntries(this.positions)));
    } catch {
      // Ignore storage quota/security errors.
    }
  }
}

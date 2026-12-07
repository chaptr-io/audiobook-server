import { recordPendingWebReload } from './reload-diagnostics';

const CHUNK_RELOAD_STORAGE_KEY = 'audiobook_chunk_reload_at';
const CHUNK_RELOAD_COOLDOWN_MS = 15_000;

let activeSpeculativePreloads = 0;

/**
 * Returns true while any speculative (background/hover/menu-open) route preload
 * is in flight so global `vite:preloadError` listeners can ignore stale-chunk
 * failures from speculative preloads instead of forcing a surprise page reload.
 */
export function isSpeculativePreloadActive(): boolean {
  return activeSpeculativePreloads > 0;
}

/**
 * Runs a speculative lazy-chunk preload while suppressing global chunk-error
 * auto-reloads for the duration of the attempt.
 */
export async function runSpeculativePreload(loader: () => Promise<unknown>): Promise<void> {
  activeSpeculativePreloads += 1;
  try {
    await loader();
  } catch {
    // Swallow transient or stale-chunk errors during speculative preloading
  } finally {
    activeSpeculativePreloads = Math.max(0, activeSpeculativePreloads - 1);
  }
}

const CHUNK_ERROR_PATTERNS = [
  /failed to fetch dynamically imported module/i,
  /importing a module script failed/i,
  /error loading dynamically imported module/i,
  /loading chunk [\w-]+ failed/i,
  /loading css chunk [\w-]+ failed/i,
  /unable to preload css/i,
  /chunkloaderror/i,
];

export function isChunkLoadError(error: unknown): boolean {
  if (!error) return false;
  if (typeof error === 'string') {
    return CHUNK_ERROR_PATTERNS.some((pattern) => pattern.test(error));
  }
  if (typeof error === 'object') {
    const maybeErr = error as { name?: unknown; message?: unknown };
    const name = typeof maybeErr.name === 'string' ? maybeErr.name : '';
    const message = typeof maybeErr.message === 'string' ? maybeErr.message : '';
    const combined = `${name} ${message}`.trim();
    if (combined) {
      return CHUNK_ERROR_PATTERNS.some((pattern) => pattern.test(combined));
    }
  }
  return false;
}

export interface ChunkRecoveryDeps {
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  reload?: () => void;
  now?: () => number;
  isOnline?: () => boolean;
}

/**
 * Triggers a guarded single reload when a stale hashed asset/chunk fails to load
 * after a web rebuild. Uses a sessionStorage cooldown so offline or persistent
 * errors never enter a reload loop.
 */
export function tryRecoverFromChunkError(deps: ChunkRecoveryDeps = {}): boolean {
  const isOnline =
    deps.isOnline ?? (() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
  if (!isOnline()) {
    return false;
  }

  const now = (deps.now ?? Date.now)();
  const storage =
    deps.storage !== undefined
      ? deps.storage
      : typeof window !== 'undefined'
        ? (() => {
            try {
              return window.sessionStorage;
            } catch {
              return null;
            }
          })()
        : null;

  if (storage) {
    try {
      const rawLast = storage.getItem(CHUNK_RELOAD_STORAGE_KEY);
      const lastAttempt = rawLast ? Number(rawLast) : NaN;
      if (Number.isFinite(lastAttempt) && now - lastAttempt < CHUNK_RELOAD_COOLDOWN_MS) {
        return false;
      }
      storage.setItem(CHUNK_RELOAD_STORAGE_KEY, String(now));
    } catch {
      // If sessionStorage is unavailable, avoid looping blindly
      return false;
    }
  }

  const reload =
    deps.reload ??
    (() => {
      if (typeof window !== 'undefined') {
        recordPendingWebReload(
          'Chunk recovery reload',
          'Lazy-loaded module failed to fetch after an update',
          'web'
        );
        window.location.reload();
      }
    });
  reload();
  return true;
}

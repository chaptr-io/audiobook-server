const SESSION_DETAIL_CACHE_KEY = 'audiobook:book-detail-cache:v1';
const MAX_SESSION_DETAIL_ENTRIES = 12;
const MAX_SESSION_ENTRY_BYTES = 256 * 1024;
const SESSION_PERSISTED_PREFIXES = ['book:', 'series:', 'author:', 'narrator:'] as const;

function isSessionPersistedKey(key: string): boolean {
  return SESSION_PERSISTED_PREFIXES.some((prefix) => key.startsWith(prefix));
}

function readSessionMap(): Map<string, unknown> {
  const map = new Map<string, unknown>();
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return map;
    const raw = window.sessionStorage.getItem(SESSION_DETAIL_CACHE_KEY);
    if (!raw) return map;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return map;
    for (const item of parsed) {
      if (Array.isArray(item) && typeof item[0] === 'string' && item.length === 2) {
        map.set(item[0], item[1]);
      }
    }
  } catch {
    // ignore storage/parse errors
  }
  return map;
}

function writeSessionMap(map: Map<string, unknown>): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    if (map.size === 0) {
      window.sessionStorage.removeItem(SESSION_DETAIL_CACHE_KEY);
      return;
    }
    const entries = Array.from(map.entries()).slice(-MAX_SESSION_DETAIL_ENTRIES);
    window.sessionStorage.setItem(SESSION_DETAIL_CACHE_KEY, JSON.stringify(entries));
  } catch {
    // ignore quota or storage errors
  }
}

export function readSessionDetail<T>(key: string): T | undefined {
  if (!isSessionPersistedKey(key)) return undefined;
  return readSessionMap().get(key) as T | undefined;
}

export function writeSessionDetail<T>(key: string, value: T): void {
  if (!isSessionPersistedKey(key)) return;
  try {
    if (JSON.stringify(value).length > MAX_SESSION_ENTRY_BYTES) {
      return;
    }
  } catch {
    return;
  }
  const map = readSessionMap();
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > MAX_SESSION_DETAIL_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
  writeSessionMap(map);
}

export function removeSessionDetail(keyOrPrefix: string, options?: { prefix?: boolean }): void {
  const map = readSessionMap();
  if (map.size === 0) return;
  let changed = false;
  if (options?.prefix) {
    for (const key of map.keys()) {
      if (key.startsWith(keyOrPrefix)) {
        map.delete(key);
        changed = true;
      }
    }
  } else if (map.delete(keyOrPrefix)) {
    changed = true;
  }
  if (changed) {
    writeSessionMap(map);
  }
}

export function clearSessionDetailCache(): void {
  writeSessionMap(new Map());
}

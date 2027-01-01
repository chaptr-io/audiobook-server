export interface CachedNote {
  content: string;
  updatedAt: string | null;
  pendingSync: boolean;
}

export const USER_NOTE_STORAGE_PREFIX = 'audiobook_user_note_v1:';
export const USER_NOTE_SYNCED_EVENT = 'audiobook:user-note-synced';

export interface UserNoteSyncedEventDetail {
  userId: string;
  content: string;
  updatedAt: string | null;
}

export function getUserNoteCacheKey(userId: string | null): string {
  return `${USER_NOTE_STORAGE_PREFIX}${userId ?? 'anon'}`;
}

export function readCachedNote(userId: string | null): CachedNote | null {
  try {
    const raw = localStorage.getItem(getUserNoteCacheKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedNote>;
    if (typeof parsed.content !== 'string') return null;
    return {
      content: parsed.content,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
      pendingSync: Boolean(parsed.pendingSync),
    };
  } catch {
    return null;
  }
}

export function writeCachedNote(userId: string | null, note: CachedNote): void {
  try {
    localStorage.setItem(getUserNoteCacheKey(userId), JSON.stringify(note));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearCachedUserNotes(): void {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key?.startsWith(USER_NOTE_STORAGE_PREFIX)) {
        localStorage.removeItem(key);
      }
    }
  } catch {
    // Ignore storage errors
  }
}

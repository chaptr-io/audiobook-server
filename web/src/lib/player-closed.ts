export const PLAYER_CLOSED_STORAGE_KEY = 'audiobook_player_closed';

export function readPlayerClosed(
  storage: Pick<Storage, 'getItem'> | null = typeof localStorage !== 'undefined'
    ? localStorage
    : null
): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(PLAYER_CLOSED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function writePlayerClosed(
  closed: boolean,
  storage: Pick<Storage, 'setItem' | 'removeItem'> | null = typeof localStorage !== 'undefined'
    ? localStorage
    : null
): void {
  if (!storage) return;
  try {
    if (closed) {
      storage.setItem(PLAYER_CLOSED_STORAGE_KEY, 'true');
    } else {
      storage.removeItem(PLAYER_CLOSED_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

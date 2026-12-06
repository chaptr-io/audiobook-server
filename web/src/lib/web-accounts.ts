import type { User } from '../types/api';

export const WEB_ACCOUNTS_KEY = 'audiobook_web_accounts_v1';
export const WEB_ACCOUNTS_CHANGED_EVENT = 'audiobook:web-accounts-changed';

export interface SavedWebAccount {
  user: User;
  sessionId: string;
  addedAt: number;
  lastUsedAt: number;
}

function isValidSavedWebAccount(item: unknown): item is SavedWebAccount {
  if (!item || typeof item !== 'object') return false;
  const candidate = item as Partial<SavedWebAccount>;
  return (
    typeof candidate.sessionId === 'string' &&
    candidate.sessionId.length > 0 &&
    typeof candidate.addedAt === 'number' &&
    typeof candidate.lastUsedAt === 'number' &&
    !!candidate.user &&
    typeof candidate.user.id === 'string' &&
    candidate.user.id.length > 0 &&
    typeof candidate.user.username === 'string' &&
    candidate.user.username.length > 0
  );
}

function sanitizeSavedWebAccount(acc: SavedWebAccount): SavedWebAccount {
  return {
    user: acc.user,
    sessionId: acc.sessionId,
    addedAt: acc.addedAt,
    lastUsedAt: acc.lastUsedAt,
  };
}

function writeSavedWebAccounts(accounts: SavedWebAccount[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(WEB_ACCOUNTS_KEY, JSON.stringify(accounts));
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent(WEB_ACCOUNTS_CHANGED_EVENT));
    }
  } catch {
    // ignore storage errors
  }
}

export function listSavedWebAccounts(): SavedWebAccount[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(WEB_ACCOUNTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(isValidSavedWebAccount)
      .map(sanitizeSavedWebAccount)
      .sort((a, b) => a.addedAt - b.addedAt);
  } catch {
    return [];
  }
}

export function getSavedWebAccount(userId: string): SavedWebAccount | null {
  return listSavedWebAccounts().find((acc) => acc.user.id === userId) ?? null;
}

export function upsertSavedWebAccount(entry: {
  user: User;
  sessionId: string;
  nowMs?: number;
}): SavedWebAccount[] {
  const now = entry.nowMs ?? Date.now();
  const current = listSavedWebAccounts();
  const existing = current.find((acc) => acc.user.id === entry.user.id);
  const updated: SavedWebAccount = {
    user: entry.user,
    sessionId: entry.sessionId,
    addedAt: existing?.addedAt ?? now,
    lastUsedAt: now,
  };
  const next = existing
    ? current.map((acc) => (acc.user.id === entry.user.id ? updated : acc))
    : [...current, updated];
  writeSavedWebAccounts(next);
  return next;
}

export function updateSavedWebAccountTokens(entry: {
  user: User;
  sessionId: string;
  nowMs?: number;
}): SavedWebAccount[] {
  return upsertSavedWebAccount(entry);
}

export function removeSavedWebAccount(userId: string): SavedWebAccount[] {
  const next = listSavedWebAccounts().filter((acc) => acc.user.id !== userId);
  writeSavedWebAccounts(next);
  return next;
}

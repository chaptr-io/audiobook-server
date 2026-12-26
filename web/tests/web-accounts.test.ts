import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import {
  getSavedWebAccount,
  listSavedWebAccounts,
  removeSavedWebAccount,
  updateSavedWebAccountTokens,
  upsertSavedWebAccount,
  WEB_ACCOUNTS_CHANGED_EVENT,
} from '../src/lib/web-accounts';
import type { User } from '../src/types/api';

function makeMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
    removeItem(key: string) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  };
}

describe('web-accounts storage', () => {
  const originalLocalStorageDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    'localStorage'
  );

  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: makeMemoryStorage(),
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    if (originalLocalStorageDescriptor === undefined) {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    } else {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorageDescriptor);
    }
  });

  const adminUser: User = {
    id: 'u-admin',
    username: 'admin',
    role: 'admin',
    isActive: true,
    permissions: {
      canAccessAllLibraries: true,
      allowedLibraryIds: [],
      canDownload: true,
      canAccessExplicit: true,
    },
    createdAt: '2026-01-01T00:00:00Z',
  };

  const regularUser: User = {
    id: 'u-user',
    username: 'listener',
    role: 'user',
    isActive: true,
    permissions: {
      canAccessAllLibraries: true,
      allowedLibraryIds: [],
      canDownload: true,
      canAccessExplicit: true,
    },
    createdAt: '2026-01-02T00:00:00Z',
  };

  it('upserts accounts, preserves addedAt ordering, updates sessions, and removes accounts without storing refreshToken', () => {
    expect(listSavedWebAccounts()).toEqual([]);

    upsertSavedWebAccount({
      user: adminUser,
      sessionId: 'sess-1',
      nowMs: 100,
    });
    upsertSavedWebAccount({
      user: regularUser,
      sessionId: 'sess-2',
      nowMs: 200,
    });

    const listed = listSavedWebAccounts();
    expect(listed.map((a) => a.user.username)).toEqual(['admin', 'listener']);
    expect(getSavedWebAccount('u-admin')?.sessionId).toBe('sess-1');
    expect('refreshToken' in (getSavedWebAccount('u-admin') ?? {})).toBe(false);

    // Session update preserves addedAt
    updateSavedWebAccountTokens({
      user: adminUser,
      sessionId: 'sess-1b',
      nowMs: 500,
    });

    const afterRotate = listSavedWebAccounts();
    expect(afterRotate.map((a) => a.user.username)).toEqual(['admin', 'listener']);
    expect(getSavedWebAccount('u-admin')?.sessionId).toBe('sess-1b');
    expect(getSavedWebAccount('u-admin')?.addedAt).toBe(100);
    expect(getSavedWebAccount('u-admin')?.lastUsedAt).toBe(500);

    // Removing one account keeps the other intact
    removeSavedWebAccount('u-admin');
    expect(getSavedWebAccount('u-admin')).toBeNull();
    expect(listSavedWebAccounts().map((a) => a.user.username)).toEqual(['listener']);
  });

  it('ignores malformed JSON or invalid entries in localStorage', () => {
    const ls = (globalThis as { localStorage: Storage }).localStorage;
    ls.setItem('audiobook_web_accounts_v1', '{not-json');
    expect(listSavedWebAccounts()).toEqual([]);

    ls.setItem(
      'audiobook_web_accounts_v1',
      JSON.stringify([
        { bad: true },
        {
          user: adminUser,
          sessionId: 'sess-1',
          refreshToken: 'rt-1',
          addedAt: 10,
          lastUsedAt: 20,
        },
      ])
    );
    const listed = listSavedWebAccounts();
    expect(listed).toHaveLength(1);
    expect(listed[0]?.user.username).toBe('admin');
  });

  it('dispatches WEB_ACCOUNTS_CHANGED_EVENT on upsert, token rotation, and removal', () => {
    const originalWindow = (globalThis as { window?: unknown }).window;
    const target = new EventTarget();
    let eventCount = 0;
    target.addEventListener(WEB_ACCOUNTS_CHANGED_EVENT, () => {
      eventCount += 1;
    });
    (globalThis as { window?: unknown }).window = target;

    try {
      upsertSavedWebAccount({
        user: adminUser,
        sessionId: 'sess-1',
      });
      updateSavedWebAccountTokens({
        user: adminUser,
        sessionId: 'sess-1',
      });
      removeSavedWebAccount(adminUser.id);
      expect(eventCount).toBe(3);
    } finally {
      if (originalWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = originalWindow;
      }
    }
  });
});

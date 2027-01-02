import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { getOfflineMeta, setOfflineMeta } from '../src/lib/offline-db';

const OFFLINE_DB_NAME = 'audiobook_offline_v1';

describe('Offline DB v7 meta store & Service Worker sync hardening (F-07, F-25)', () => {
  const originalIndexedDbDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  const originalKeyRangeDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'IDBKeyRange');
  let factory: IDBFactory;

  beforeEach(() => {
    factory = new IDBFactory();
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      writable: true,
      value: factory,
    });
    Object.defineProperty(globalThis, 'IDBKeyRange', {
      configurable: true,
      writable: true,
      value: IDBKeyRange,
    });
  });

  afterEach(async () => {
    // deleteDatabase fires onversionchange on any cached connection in offline-db.ts, closing it and resetting dbPromise.
    await new Promise<void>((resolve) => {
      const req = factory.deleteDatabase(OFFLINE_DB_NAME);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    });
    if (originalIndexedDbDescriptor) {
      Object.defineProperty(globalThis, 'indexedDB', originalIndexedDbDescriptor);
    } else {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    }
    if (originalKeyRangeDescriptor) {
      Object.defineProperty(globalThis, 'IDBKeyRange', originalKeyRangeDescriptor);
    } else {
      delete (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange;
    }
  });

  it('persists and clears ownerUserId and offlineEpoch in IndexedDB meta store', async () => {
    await setOfflineMeta('ownerUserId', 'user-a');
    await setOfflineMeta('offlineEpoch', '3');
    expect(await getOfflineMeta('ownerUserId')).toBe('user-a');
    expect(await getOfflineMeta('offlineEpoch')).toBe('3');

    await setOfflineMeta('ownerUserId', null);
    expect(await getOfflineMeta('ownerUserId')).toBeNull();
  });

  it('sw.js uses DB v7, verifies ownerUserId & offlineEpoch via /api/auth/me, sends X-Sync-Expected-User-Id, and flushes pendingPreferences + pendingNotes', () => {
    const swPath = resolve(import.meta.dir, '../public/sw.js');
    const sw = readFileSync(swPath, 'utf8');
    expect(sw).toContain('const OFFLINE_DB_VERSION = 7;');
    expect(sw).toContain("db.createObjectStore('meta', { keyPath: 'key' })");
    expect(sw).toContain("getMetaValue('ownerUserId')");
    expect(sw).toContain("getMetaValue('offlineEpoch')");
    expect(sw).toContain("fetch('/api/auth/me'");
    expect(sw).toContain('X-Sync-Expected-User-Id');
    expect(sw).toContain("'/api/preferences'");
    expect(sw).toContain("'/api/notes'");
    // Only swSyncFetch should call swFetchWithAuthRefresh directly; every queue flush goes through swSyncFetch.
    const refreshCallCount = (sw.match(/await swFetchWithAuthRefresh\(/g) ?? []).length;
    expect(refreshCallCount).toBe(1);
    const flushBody = sw.slice(sw.indexOf('// 1. Pending progress'));
    expect(flushBody).not.toContain('await swFetchWithAuthRefresh(');
  });
});

import { beforeAll, describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import 'fake-indexeddb/auto';
import { getOfflineMeta, setOfflineMeta } from '../src/lib/offline-db';

describe('Offline DB v7 meta store & Service Worker sync hardening (F-07, F-25)', () => {
  beforeAll(() => {
    // fake-indexeddb/auto initializes globalThis.indexedDB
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

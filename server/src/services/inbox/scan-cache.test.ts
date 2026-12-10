import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppConfig } from '../../config';
import { type AppDatabase, createDatabase, runMigrations } from '../../db';
import { libraries, libraryFolders } from '../../db/schema';
import { setInboxConfig } from '../../lib/app-settings';
import { generateId } from '../../lib/crypto';
import { BatchJobManager } from '../batch-jobs';
import {
  invalidateInboxListingCache,
  listInboxBookRelativePaths,
  loadPersistedInboxScanCache,
  scanInbox,
} from './scan';

describe('Inbox scan cache & incremental scanning', () => {
  let tmpDir: string;
  let inboxDir: string;
  let libDir: string;
  let db: AppDatabase;
  let closeDb: () => void;
  let config: AppConfig;
  let libraryId: string;

  beforeEach(() => {
    invalidateInboxListingCache();
    tmpDir = mkdtempSync(join(tmpdir(), 'inbox-scan-cache-test-'));
    inboxDir = join(tmpDir, 'inbox');
    libDir = join(tmpDir, 'library');
    mkdirSync(inboxDir, { recursive: true });
    mkdirSync(libDir, { recursive: true });

    const created = createDatabase(':memory:');
    db = created.db;
    closeDb = created.close;
    runMigrations(db);

    config = {
      SCAN_CONCURRENCY: 2,
      INBOX_PATH: inboxDir,
    } as unknown as AppConfig;

    libraryId = generateId();
    const folderId = generateId();
    const now = new Date().toISOString();
    db.insert(libraries)
      .values({
        id: libraryId,
        name: 'Audiobooks',
        icon: 'book',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(libraryFolders)
      .values({
        id: folderId,
        libraryId,
        fullPath: libDir,
        createdAt: now,
      })
      .run();

    setInboxConfig(db, config, {
      inboxPath: inboxDir,
      defaultLibraryId: libraryId,
      audibleRegion: 'us',
      autoQuickMatch: true,
      excludeTranslators: true,
      writeSidecar: true,
      analyzeLoudness: false,
      routingRules: [],
    });
  });

  afterEach(() => {
    invalidateInboxListingCache();
    closeDb();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  test('listInboxBookRelativePaths caches results and refreshes after invalidation', async () => {
    const book1Dir = join(inboxDir, 'Author A', 'Book 1');
    mkdirSync(book1Dir, { recursive: true });
    writeFileSync(join(book1Dir, '01.mp3'), Buffer.from('fake-mp3-1'));

    const first = await listInboxBookRelativePaths({ config, db });
    expect(first.valid).toBe(true);
    expect(first.bookPaths).toEqual(['Author A/Book 1']);

    // Add a second book; within TTL, cached result is returned
    const book2Dir = join(inboxDir, 'Author B', 'Book 2');
    mkdirSync(book2Dir, { recursive: true });
    writeFileSync(join(book2Dir, '01.mp3'), Buffer.from('fake-mp3-2'));

    const cached = await listInboxBookRelativePaths({ config, db });
    expect(cached.bookPaths).toEqual(['Author A/Book 1']);

    // After invalidating cache, the new book is discovered
    invalidateInboxListingCache();
    const refreshed = await listInboxBookRelativePaths({ config, db });
    expect(refreshed.bookPaths.sort()).toEqual(['Author A/Book 1', 'Author B/Book 2']);
  });

  test('scanInbox persists cache to SQLite and reuses unchanged books incrementally', async () => {
    const book1Dir = join(inboxDir, 'Author A', 'Book 1');
    mkdirSync(book1Dir, { recursive: true });
    writeFileSync(join(book1Dir, '01.mp3'), Buffer.from('fake-mp3-1'));

    let fetchCalls = 0;
    const mockFetch = (async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify({ products: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const firstScan = await scanInbox({ config, db, fetchFn: mockFetch });
    expect(firstScan.items).toHaveLength(1);
    const callsAfterFirst = fetchCalls;
    expect(callsAfterFirst).toBeGreaterThan(0);

    // Persisted cache exists and a fresh BatchJobManager hydrates from it
    const persisted = loadPersistedInboxScanCache(db);
    expect(persisted).not.toBeNull();
    expect(persisted?.items).toHaveLength(1);

    const freshManager = new BatchJobManager(
      config,
      db,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      () => mockFetch
    );
    const hydrated = freshManager.getInboxScanResult();
    expect(hydrated).not.toBeNull();
    expect(hydrated?.items).toHaveLength(1);
    expect(hydrated?.items[0]?.sourceRelativePath).toBe('Author A/Book 1');

    // Second scan with no changes should reuse cached item and make 0 Audible fetches
    const secondScan = await scanInbox({ config, db, fetchFn: mockFetch });
    expect(secondScan.items).toHaveLength(1);
    expect(fetchCalls).toBe(callsAfterFirst);

    // Force rescan should bypass cache and call Audible again
    const forcedScan = await scanInbox({ config, db, fetchFn: mockFetch }, { force: true });
    expect(forcedScan.items).toHaveLength(1);
    expect(fetchCalls).toBeGreaterThan(callsAfterFirst);
  });
});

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
import { type BatchJobState, EventBus } from '../events';
import {
  invalidateInboxListingCache,
  listInboxBookRelativePaths,
  loadPersistedInboxScanCache,
  scanInbox,
  updatePersistedInboxScanItems,
  validateInboxPathAsync,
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

  test('listInboxBookRelativePaths serves cache without touching the filesystem and validateInboxPathAsync times out on hung mounts', async () => {
    const book1Dir = join(inboxDir, 'Author A', 'Book 1');
    mkdirSync(book1Dir, { recursive: true });
    writeFileSync(join(book1Dir, '01.mp3'), Buffer.from('fake-mp3-1'));

    const initial = await listInboxBookRelativePaths({ config, db });
    expect(initial.valid).toBe(true);
    expect(initial.bookPaths).toEqual(['Author A/Book 1']);

    // Remove the inbox directory on disk; within cache TTL, cached listing is returned
    // immediately without running filesystem validation.
    rmSync(inboxDir, { recursive: true, force: true });
    const cachedHit = await listInboxBookRelativePaths({ config, db });
    expect(cachedHit.valid).toBe(true);
    expect(cachedHit.bookPaths).toEqual(['Author A/Book 1']);

    // Hung filesystem probe resolves cleanly with a timeout error instead of stalling indefinitely
    const startedAt = Date.now();
    const timedOut = await validateInboxPathAsync(db, inboxDir, undefined, {
      timeoutMs: 40,
      fsOps: {
        stat: () => new Promise(() => {}),
        realpath: () => new Promise(() => {}),
      },
    });
    const elapsedMs = Date.now() - startedAt;
    expect(timedOut.valid).toBe(false);
    expect(timedOut.exists).toBe(false);
    expect(timedOut.error).toContain('timed out');
    expect(elapsedMs).toBeLessThan(500);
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
    expect(firstScan.items[0]?.selected).toBe(false);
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

  test('startInboxScanJob streams book results and details while the scan is still running', async () => {
    const book1Dir = join(inboxDir, 'Author A', 'Book 1');
    mkdirSync(book1Dir, { recursive: true });
    writeFileSync(join(book1Dir, '01.mp3'), Buffer.from('fake-mp3-1'));

    let releaseFetch!: () => void;
    const fetchGate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });
    let fetchStartedResolve!: () => void;
    const fetchStarted = new Promise<void>((resolve) => {
      fetchStartedResolve = resolve;
    });

    const mockFetch = (async () => {
      fetchStartedResolve();
      await fetchGate;
      return new Response(JSON.stringify({ products: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const events = new EventBus();
    const emittedJobs: BatchJobState[] = [];
    const unsubscribe = events.subscribe((event) => {
      if (event.type === 'batch_progress' && event.job.kind === 'inbox_scan') {
        emittedJobs.push(event.job);
      }
    });

    try {
      const manager = new BatchJobManager(
        config,
        db,
        {} as never,
        {} as never,
        {} as never,
        events,
        () => mockFetch
      );

      const started = manager.startInboxScanJob({ autoQuickMatch: true });
      await fetchStarted;

      // Wait briefly for the partial snapshot event emitted after probing and before Quick Match resolves
      const runningWithResults = emittedJobs.find(
        (job) => job.jobId === started.jobId && job.status === 'running' && job.results.length > 0
      );
      expect(runningWithResults).toBeDefined();
      expect(runningWithResults?.succeededCount).toBe(1);
      expect(runningWithResults?.results[0]?.title).toContain('Book 1');
      expect(runningWithResults?.results[0]?.details?.some((d) => d.label === 'Status')).toBe(true);
      expect(
        runningWithResults?.results[0]?.details?.some(
          (d) => d.label === 'Source' && d.value === 'Author A/Book 1'
        )
      ).toBe(true);

      const runningBookId = runningWithResults?.results[0]?.bookId;
      releaseFetch();

      let completed: BatchJobState | null = null;
      for (let i = 0; i < 100; i++) {
        const current = manager.getJob(started.jobId);
        if (current && current.status === 'completed') {
          completed = current;
          break;
        }
        await new Promise((r) => setTimeout(r, 15));
      }

      expect(completed).not.toBeNull();
      expect(completed?.results).toHaveLength(1);
      expect(completed?.results[0]?.bookId).toBe(runningBookId);
      expect(completed?.results[0]?.title).toBe(runningWithResults?.results[0]?.title);
    } finally {
      releaseFetch();
      unsubscribe();
    }
  });

  test('scanInbox with force:true and skipMatched:true preserves matched/manual items and rescans unmatched, low-confidence, new, and modified books', async () => {
    const matchedDir = join(inboxDir, 'Author A', 'Matched Book');
    const manualDir = join(inboxDir, 'Author B', 'Manual Book');
    const lowConfDir = join(inboxDir, 'Author C', 'Low Confidence Book');
    const unmatchedDir = join(inboxDir, 'Author D', 'Unmatched Book');
    mkdirSync(matchedDir, { recursive: true });
    mkdirSync(manualDir, { recursive: true });
    mkdirSync(lowConfDir, { recursive: true });
    mkdirSync(unmatchedDir, { recursive: true });
    writeFileSync(join(matchedDir, '01.mp3'), Buffer.from('fake-mp3-matched'));
    writeFileSync(join(manualDir, '01.mp3'), Buffer.from('fake-mp3-manual'));
    writeFileSync(join(lowConfDir, '01.mp3'), Buffer.from('fake-mp3-low'));
    writeFileSync(join(unmatchedDir, '01.mp3'), Buffer.from('fake-mp3-unmatched'));

    const queriedUrls: string[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      queriedUrls.push(typeof input === 'string' ? input : input.toString());
      return new Response(JSON.stringify({ products: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    // Initial scan populates persisted cache with 4 books
    const initial = await scanInbox({ config, db, fetchFn: mockFetch });
    expect(initial.items).toHaveLength(4);

    // Simulate user/prior scan statuses: matched, manual (with custom edit), low_confidence, unmatched
    const updatedItems = initial.items.map((item) => {
      if (item.sourceRelativePath.includes('Matched Book')) {
        return {
          ...item,
          title: 'Matched Book (Verified)',
          matchStatus: 'matched' as const,
          matchConfidence: 96,
          matchedSource: 'audible:us',
          matchedMethod: 'quick' as const,
        };
      }
      if (item.sourceRelativePath.includes('Manual Book')) {
        return {
          ...item,
          title: 'Manual Book (Custom Edit)',
          matchStatus: 'manual' as const,
          matchConfidence: 100,
          matchedSource: 'audible:us',
          matchedMethod: 'manual' as const,
        };
      }
      if (item.sourceRelativePath.includes('Low Confidence Book')) {
        return {
          ...item,
          matchStatus: 'low_confidence' as const,
          matchConfidence: 55,
        };
      }
      return item;
    });
    updatePersistedInboxScanItems(db, updatedItems);

    // Add a brand-new book to the inbox
    const newDir = join(inboxDir, 'Author E', 'Brand New Book');
    mkdirSync(newDir, { recursive: true });
    writeFileSync(join(newDir, '01.mp3'), Buffer.from('fake-mp3-new'));

    queriedUrls.length = 0;

    // Force rescan with skipMatched: true
    const progressUpdates: Array<{ stage: string; totalBooks: number; completedBooks: number }> =
      [];
    const partialSnapshots: number[] = [];
    const skippedRescan = await scanInbox(
      { config, db, fetchFn: mockFetch },
      {
        force: true,
        skipMatched: true,
        onProgress: (u) => {
          progressUpdates.push({
            stage: u.stage,
            totalBooks: u.totalBooks,
            completedBooks: u.completedBooks,
          });
        },
        onPartialResult: (p) => {
          partialSnapshots.push(p.items.length);
        },
      }
    );
    expect(skippedRescan.items).toHaveLength(5);

    // The 2 skipped books should be emitted immediately in the first partial snapshot,
    // and progress should track only the 3 unskipped books (never stuck at 0/5).
    expect(partialSnapshots[0]).toBe(2);
    expect(
      progressUpdates.some(
        (u) => u.stage === 'Probing audio files (2 skipped)' && u.totalBooks === 3
      )
    ).toBe(true);
    expect(
      progressUpdates.some(
        (u) =>
          u.stage === 'Quick Matching (2 skipped)' && u.totalBooks === 3 && u.completedBooks === 3
      )
    ).toBe(true);

    const matchedAfter = skippedRescan.items.find((i) =>
      i.sourceRelativePath.includes('Matched Book')
    );
    const manualAfter = skippedRescan.items.find((i) =>
      i.sourceRelativePath.includes('Manual Book')
    );
    expect(matchedAfter?.title).toBe('Matched Book (Verified)');
    expect(matchedAfter?.matchStatus).toBe('matched');
    expect(manualAfter?.title).toBe('Manual Book (Custom Edit)');
    expect(manualAfter?.matchStatus).toBe('manual');

    // External queries should NOT have been issued for Matched Book or Manual Book,
    // but SHOULD have been issued for Low Confidence Book, Unmatched Book, and Brand New Book.
    const joinedQueries = queriedUrls.join('\n');
    expect(joinedQueries).not.toContain('Matched+Book');
    expect(joinedQueries).not.toContain('Manual+Book');
    expect(joinedQueries).toContain('Low+Confidence+Book');
    expect(joinedQueries).toContain('Unmatched+Book');
    expect(joinedQueries).toContain('Brand+New+Book');

    // Modifying the files of a matched book invalidates its fingerprint so it IS rescanned
    writeFileSync(join(matchedDir, '01.mp3'), Buffer.from('fake-mp3-matched-updated-size'));
    queriedUrls.length = 0;

    const afterModify = await scanInbox(
      { config, db, fetchFn: mockFetch },
      { force: true, skipMatched: true }
    );
    expect(queriedUrls.join('\n')).toContain('Matched+Book');
    expect(queriedUrls.join('\n')).not.toContain('Manual+Book');
    const manualStillKept = afterModify.items.find((i) =>
      i.sourceRelativePath.includes('Manual Book')
    );
    expect(manualStillKept?.title).toBe('Manual Book (Custom Edit)');

    // Force rescan with skipMatched: false rescans everything including Manual Book
    queriedUrls.length = 0;
    const fullRescan = await scanInbox(
      { config, db, fetchFn: mockFetch },
      { force: true, skipMatched: false }
    );
    expect(queriedUrls.join('\n')).toContain('Manual+Book');
    const manualReset = fullRescan.items.find((i) => i.sourceRelativePath.includes('Manual Book'));
    expect(manualReset?.matchStatus).toBe('unmatched');
  });
});

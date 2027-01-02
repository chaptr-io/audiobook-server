import { afterEach, describe, expect, it } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { archivedReadingProgress, books, libraries, libraryFolders } from '../src/db/schema';
import { buildFtsQuery } from '../src/db/fts';
import {
  ALIGNMENT_UPLOAD_MAX_BODY_BYTES,
  resolveRouteBodyLimit,
} from '../src/middleware/body-limit';
import {
  createBackup,
  resetRestoreStateForTests,
  stageRestoreFromArchive,
} from '../src/services/backup';
import { validateBackupArchiveEntries } from '../src/services/backup/archive-inspect';
import { importUserData } from '../src/services/user-data-sync';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('Phase D security & reliability regressions (F-08, F-16, F-17, F-18, F-19, F-21)', () => {
  let ctx: TestContext;

  afterEach(() => {
    resetRestoreStateForTests();
    ctx?.cleanup();
  });

  it('latches restoreRestartPending until exit and validates uncompressed archive size (F-08, F-21)', async () => {
    let restartCalls = 0;
    ctx = createTestContext();
    ctx.deps.onRequestRestart = () => {
      restartCalls += 1;
    };
    const admin = await registerUser(ctx.app, 'admin');
    const created = await createBackup(ctx.deps, { trigger: 'manual', includeCovers: true });
    const archivePath = join(ctx.config.backupsDir, created.backup.filename);
    const info = await validateBackupArchiveEntries(archivePath);
    expect(info.totalUncompressedBytes).toBeGreaterThan(0);

    const staged = await stageRestoreFromArchive(ctx.deps, archivePath, {
      clearSessions: true,
    });
    expect(staged.restarting).toBe(true);
    expect(restartCalls).toBe(1);

    // Sticky latch must block HTTP writes (503) and sync mutations during the pre-exit window
    const patchRes = await ctx.app.request('/api/books/00000000-0000-4000-8000-000000000001', {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ title: 'Should Be Blocked' }),
    });
    expect(patchRes.status).toBe(503);
    const lockRes = ctx.deps.batchJobs.tryAcquireSyncMutation({ kind: 'test_mut' });
    expect(lockRes.ok).toBe(false);
  });

  it('blocks conflicting single-book PATCH and prune during active sync mutations (F-16)', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const lib = ctx.deps.db.select().from(libraries).get()!;
    const folder = ctx.deps.db.select().from(libraryFolders).get()!;
    const bookId = randomUUID();
    const now = new Date().toISOString();
    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: lib.id,
        folderId: folder.id,
        title: 'Lock Test Book',
        author: 'Author',
        durationSec: 600,
        relativePath: 'LockTest',
        isSingleFile: false,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const held = ctx.deps.batchJobs.tryAcquireSyncMutation({
      kind: 'organize',
      libraryId: lib.id,
    });
    expect(held.ok).toBe(true);
    try {
      const patchRes = await ctx.app.request(`/api/books/${bookId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${admin.body.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ title: 'Blocked' }),
      });
      expect(patchRes.status).toBe(409);

      const pruneRes = await ctx.app.request(`/api/admin/library/missing/${bookId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      });
      expect(pruneRes.status).toBe(409);
    } finally {
      if (held.ok) held.release();
    }
  });

  it('allows alignment asset uploads up to 52 MiB in body-limit middleware (F-17)', () => {
    const rule = resolveRouteBodyLimit(
      'POST',
      '/api/user-data/assets/book-ebook-alignment/book-123'
    );
    expect(rule.maxBytes).toBe(ALIGNMENT_UPLOAD_MAX_BODY_BYTES);
    expect(rule.maxBytes).toBeGreaterThanOrEqual(50 * 1024 * 1024);
  });

  it('deduplicates archived_reading_progress on repeated sync merge imports (F-18)', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const lib = ctx.deps.db.select().from(libraries).get()!;
    const folder = ctx.deps.db.select().from(libraryFolders).get()!;
    const bookId = randomUUID();
    const now = new Date().toISOString();
    mkdirSync(join(ctx.audiobooksDir, 'SyncBook'), { recursive: true });
    writeFileSync(join(ctx.audiobooksDir, 'SyncBook', 'a.mp3'), 'x');
    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: lib.id,
        folderId: folder.id,
        title: 'Sync Book',
        author: 'Sync Author',
        asin: 'B0SYNC1234',
        durationSec: 600,
        relativePath: 'SyncBook',
        isSingleFile: false,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const snapshot = {
      schemaVersion: 1 as const,
      exportedAt: now,
      source: { username: 'admin', serverVersion: '1.0.0' },
      books: {
        b1: {
          title: 'Sync Book',
          author: 'Sync Author',
          asin: 'B0SYNC1234',
          isbn: null,
          relativePath: 'SyncBook',
          trackFingerprints: [],
        },
      },
      readingProgress: [
        {
          bookKey: 'b1',
          ebookSha256: 'deadbeef'.repeat(8),
          ebookFilename: 'sync.epub',
          cfi: 'epubcfi(/6/2!/4/2)',
          fraction: 0.42,
          chapterIndex: 1,
          chapterTitle: 'Chapter 1',
          chapterFraction: 0.5,
          clientUpdatedAt: '2026-06-01T12:00:00.000Z',
          serverUpdatedAt: '2026-06-01T12:00:00.000Z',
        },
      ],
    };

    await importUserData(ctx.deps, admin.body.user.id, snapshot as never, {
      mode: 'merge',
      categories: ['readingProgress'],
    });
    const second = await importUserData(ctx.deps, admin.body.user.id, snapshot as never, {
      mode: 'merge',
      categories: ['readingProgress'],
    });
    const rows = ctx.deps.db.select().from(archivedReadingProgress).all();
    expect(rows.length).toBe(1);
    expect(second.stats.readingProgress.created).toBe(0);
    expect(second.stats.readingProgress.skipped).toBe(1);
  });

  it('caps and deduplicates FTS5 tokens and enforces search length limit (F-19)', async () => {
    const tokens = Array.from({ length: 1200 }, (_, i) => `tok${i}`).join(' ');
    const query = buildFtsQuery(tokens);
    expect(query).not.toBeNull();
    expect(query!.split(' ').length).toBeLessThanOrEqual(20);

    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const res = await ctx.app.request(`/api/books?search=${encodeURIComponent('a '.repeat(200))}`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(res.status).toBe(400);
  });
});

import { describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { createTestContext, registerUser } from '../../tests/helpers/test-app';
import { searchBookIdsFts } from '../db/fts';
import {
  books,
  bookSeries,
  libraries,
  libraryFolders,
  series,
  tracks,
  userBookRatings,
} from '../db/schema';
import { sweepLibraryAndInboxTempsAsync, sweepStartupOsAndBackupTemps } from './startup-temp-sweep';
import { exportUserData } from './user-data-sync';

describe('Wave C & D Hardening Regression Tests', () => {
  it('C5: unified sync mutation lock blocks concurrent conflicting mutations and queues batch jobs until released', async () => {
    const ctx = createTestContext();
    try {
      const lib = ctx.deps.db.select().from(libraries).get()!;
      const folder = ctx.deps.db.select().from(libraryFolders).get()!;
      const now = '2026-12-20T00:00:00.000Z';
      ctx.deps.db
        .insert(books)
        .values({
          id: 'book-lock-1',
          libraryId: lib.id,
          folderId: folder.id,
          title: 'Lock Test',
          relativePath: 'Author/Lock Test',
          durationSec: 100,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      const lock1 = ctx.deps.batchJobs.tryAcquireSyncMutation({
        kind: 'version_promote',
        bookId: 'book-lock-1',
        libraryId: lib.id,
      });
      expect(lock1.ok).toBe(true);
      if (!lock1.ok) return;

      // Second sync mutation on the same book is rejected
      const lock2 = ctx.deps.batchJobs.tryAcquireSyncMutation({
        kind: 'file_delete',
        bookId: 'book-lock-1',
        libraryId: lib.id,
      });
      expect(lock2.ok).toBe(false);

      // Scanner conflict check sees active sync mutation
      expect(ctx.deps.batchJobs.hasScanConflictingJob(lib.id)).toBe(true);

      // Starting a batch job while sync lock is held queues it cleanly
      const queued = ctx.deps.batchJobs.startBatchCheckFileMetadata(['book-lock-1']);
      expect(queued.status).toBe('queued');
      expect(queued.stage).toContain('active file operation');

      // Releasing the sync lock drains the queue and completes the job
      lock1.release();
      const finished = await ctx.deps.batchJobs.waitForJob(queued.jobId);
      expect(finished?.status).toBe('completed');
      expect(ctx.deps.batchJobs.hasScanConflictingJob(lib.id)).toBe(false);
    } finally {
      ctx.cleanup();
    }
  });

  it('J3: shutdown guard rejects mutating HTTP requests with 503 while allowing reads', async () => {
    let shuttingDown = false;
    const ctx = createTestContext();
    ctx.deps.isShuttingDown = () => shuttingDown;
    try {
      const admin = await registerUser(ctx.app, 'admin', 'AdminPass123!');
      shuttingDown = true;

      // Read requests still succeed
      const getRes = await ctx.app.request('/api/books', {
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      });
      expect(getRes.status).toBe(200);

      // Mutating requests are rejected immediately with 503
      const postRes = await ctx.app.request('/api/notes', {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${admin.body.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ content: 'blocked during shutdown' }),
      });
      expect(postRes.status).toBe(503);
    } finally {
      ctx.cleanup();
    }
  });

  it('J8: startup temp sweep removes stale temp files while preserving non-empty __org-tmp-* dirs and fresh temps', async () => {
    const ctx = createTestContext();
    const fakeOsTmp = mkdtempSync(join(tmpdir(), 'sweep-ostmp-test-'));
    try {
      const folder = ctx.deps.db.select().from(libraryFolders).get()!;
      const past = new Date(Date.now() - 60_000);
      const future = new Date(Date.now() + 60_000);
      const cutoffMs = Date.now();

      // Stale OS temp dir & stale backup staging file
      const staleOsDir = join(fakeOsTmp, 'audiobook-convert-old');
      mkdirSync(staleOsDir, { recursive: true });
      utimesSync(staleOsDir, past, past);

      const staleBackupTmp = join(ctx.deps.config.backupsDir, '.backup-stage-old');
      mkdirSync(staleBackupTmp, { recursive: true });
      utimesSync(staleBackupTmp, past, past);

      const osRes = sweepStartupOsAndBackupTemps(ctx.deps.config, {
        cutoffMs,
        osTempDir: fakeOsTmp,
      });
      expect(osRes.removedOsTemp).toBe(1);
      expect(osRes.removedBackupTemp).toBe(1);
      expect(existsSync(staleOsDir)).toBe(false);
      expect(existsSync(staleBackupTmp)).toBe(false);

      // Library temps: stale __convert-tmp- removed, fresh __embed-tmp- preserved,
      // empty __org-tmp- removed, non-empty __org-tmp- PRESERVED!
      const staleConvert = join(folder.fullPath, '__convert-tmp-abc.m4b');
      writeFileSync(staleConvert, 'x');
      utimesSync(staleConvert, past, past);

      const freshEmbed = join(folder.fullPath, '__embed-tmp-xyz.m4b');
      writeFileSync(freshEmbed, 'x');
      utimesSync(freshEmbed, future, future);

      const emptyOrgTmp = join(folder.fullPath, '__org-tmp-empty');
      mkdirSync(emptyOrgTmp, { recursive: true });
      utimesSync(emptyOrgTmp, past, past);

      const nonEmptyOrgTmp = join(folder.fullPath, '__org-tmp-precious');
      mkdirSync(nonEmptyOrgTmp, { recursive: true });
      writeFileSync(join(nonEmptyOrgTmp, 'chapter1.m4b'), 'audio-data');
      utimesSync(nonEmptyOrgTmp, past, past);

      const libRes = await sweepLibraryAndInboxTempsAsync(
        { config: ctx.deps.config, db: ctx.deps.db },
        { cutoffMs }
      );
      expect(libRes.removedLibraryTemp).toBe(2); // staleConvert + emptyOrgTmp
      expect(existsSync(staleConvert)).toBe(false);
      expect(existsSync(emptyOrgTmp)).toBe(false);
      expect(existsSync(freshEmbed)).toBe(true);
      expect(existsSync(nonEmptyOrgTmp)).toBe(true);
      expect(libRes.preservedOrgTempDirs).toContain(nonEmptyOrgTmp);
    } finally {
      rmSync(fakeOsTmp, { recursive: true, force: true });
      ctx.cleanup();
    }
  });

  it('M11: searchBookIdsFts finds books by secondary series in book_series', () => {
    const ctx = createTestContext();
    try {
      const lib = ctx.deps.db.select().from(libraries).get()!;
      const folder = ctx.deps.db.select().from(libraryFolders).get()!;
      const now = '2026-12-20T00:00:00.000Z';

      ctx.deps.db
        .insert(books)
        .values({
          id: 'book-sec-series',
          libraryId: lib.id,
          folderId: folder.id,
          title: 'The Way of Kings',
          author: 'Brandon Sanderson',
          series: 'The Stormlight Archive',
          relativePath: 'Brandon Sanderson/The Way of Kings',
          durationSec: 1000,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      ctx.deps.db
        .insert(series)
        .values([
          {
            id: 'ser-primary',
            name: 'The Stormlight Archive',
            nameLower: 'the stormlight archive',
            createdAt: now,
            updatedAt: now,
          },
          {
            id: 'ser-secondary',
            name: 'Cosmere Universe',
            nameLower: 'cosmere universe',
            createdAt: now,
            updatedAt: now,
          },
        ])
        .run();

      ctx.deps.db
        .insert(bookSeries)
        .values([
          { bookId: 'book-sec-series', seriesId: 'ser-primary', sequence: '1', position: 0 },
          { bookId: 'book-sec-series', seriesId: 'ser-secondary', sequence: '5', position: 1 },
        ])
        .run();

      const ids = searchBookIdsFts(ctx.deps.sqlite, 'Cosmere', { libraryId: lib.id });
      expect(ids).toContain('book-sec-series');
    } finally {
      ctx.cleanup();
    }
  });

  it('S17: supports gzipped POST /api/user-data/import and ?since=<ISO> delta export', async () => {
    const srcCtx = createTestContext();
    const dstCtx = createTestContext();
    try {
      const srcAdmin = await registerUser(srcCtx.app, 'admin', 'AdminPass123!');
      const dstAdmin = await registerUser(dstCtx.app, 'admin', 'AdminPass123!');
      const srcLib = srcCtx.deps.db.select().from(libraries).get()!;
      const srcFolder = srcCtx.deps.db.select().from(libraryFolders).get()!;
      const dstLib = dstCtx.deps.db.select().from(libraries).get()!;
      const dstFolder = dstCtx.deps.db.select().from(libraryFolders).get()!;

      const tOld = '2026-01-01T00:00:00.000Z';
      const tCut = '2026-06-01T00:00:00.000Z';
      const tNew = '2026-12-20T00:00:00.000Z';

      for (const [c, lib, folder, prefix] of [
        [srcCtx, srcLib, srcFolder, 'src'],
        [dstCtx, dstLib, dstFolder, 'dst'],
      ] as const) {
        c.deps.db
          .insert(books)
          .values([
            {
              id: `${prefix}-b-old`,
              libraryId: lib.id,
              folderId: folder.id,
              title: 'Old Book',
              author: 'Author',
              asin: 'B0000OLD01',
              relativePath: 'Author/Old Book',
              durationSec: 100,
              createdAt: tOld,
              updatedAt: tOld,
            },
            {
              id: `${prefix}-b-new`,
              libraryId: lib.id,
              folderId: folder.id,
              title: 'New Book',
              author: 'Author',
              asin: 'B0000NEW01',
              relativePath: 'Author/New Book',
              durationSec: 100,
              createdAt: tNew,
              updatedAt: tNew,
            },
          ])
          .run();
        c.deps.db
          .insert(tracks)
          .values([
            {
              id: `${prefix}-t-old`,
              bookId: `${prefix}-b-old`,
              relativePath: 'Author/Old Book/book.m4b',
              filename: 'book.m4b',
              trackIndex: 0,
              durationSec: 100,
              sizeBytes: 100,
              mtimeMs: 1,
              mimeType: 'audio/mp4',
              fingerprint: 'fp-old',
              createdAt: tOld,
              updatedAt: tOld,
            },
            {
              id: `${prefix}-t-new`,
              bookId: `${prefix}-b-new`,
              relativePath: 'Author/New Book/book.m4b',
              filename: 'book.m4b',
              trackIndex: 0,
              durationSec: 100,
              sizeBytes: 100,
              mtimeMs: 1,
              mimeType: 'audio/mp4',
              fingerprint: 'fp-new',
              createdAt: tNew,
              updatedAt: tNew,
            },
          ])
          .run();
      }

      srcCtx.deps.db
        .insert(userBookRatings)
        .values([
          {
            userId: srcAdmin.body.user.id,
            bookId: 'src-b-old',
            rating: 3,
            review: 'Old',
            createdAt: tOld,
            updatedAt: tOld,
          },
          {
            userId: srcAdmin.body.user.id,
            bookId: 'src-b-new',
            rating: 5,
            review: 'New',
            createdAt: tNew,
            updatedAt: tNew,
          },
        ])
        .run();

      // 1. Delta export via ?since= returns only the newer rating & trims books manifest
      const exportRes = await srcCtx.app.request(
        `/api/user-data/export?categories=userRatings&since=${encodeURIComponent(tCut)}`,
        {
          headers: { Authorization: `Bearer ${srcAdmin.body.accessToken}` },
        }
      );
      expect(exportRes.status).toBe(200);
      expect(exportRes.headers.get('x-sync-gzip-import')).toBe('1');
      const deltaSnap = (await exportRes.json()) as Awaited<ReturnType<typeof exportUserData>>;
      expect(deltaSnap.userRatings).toHaveLength(1);
      expect(deltaSnap.userRatings?.[0]?.rating).toBe(5);
      expect(Object.keys(deltaSnap.books)).toEqual(['src-b-new']);

      // 2. Gzipped POST /api/user-data/import decompresses and imports cleanly
      const compressed = Bun.gzipSync(
        new TextEncoder().encode(
          JSON.stringify({
            snapshot: deltaSnap,
            mode: 'merge',
            categories: ['userRatings'],
            dryRun: false,
          })
        )
      );
      const importRes = await dstCtx.app.request('/api/user-data/import', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${dstAdmin.body.accessToken}`,
          'Content-Type': 'application/json',
          'Content-Encoding': 'gzip',
        },
        body: compressed,
      });
      expect(importRes.status).toBe(200);
      const dstRating = dstCtx.deps.db
        .select()
        .from(userBookRatings)
        .where(eq(userBookRatings.bookId, 'dst-b-new'))
        .get();
      expect(dstRating?.rating).toBe(5);
      expect(dstRating?.review).toBe('New');
    } finally {
      srcCtx.cleanup();
      dstCtx.cleanup();
    }
  });
});

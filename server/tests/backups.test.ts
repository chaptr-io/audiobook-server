import { Database } from 'bun:sqlite';
import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { activityLog } from '../src/db/schema';
import { streamBodyToFile } from '../src/routes/backups';
import {
  applyPendingRestoreIfPresent,
  type BackupProgressUpdate,
  clearBackupMetaMemoryCache,
  createBackup,
  deleteBackup,
  estimateTarStreamBytes,
  getBackupMetaSidecarPath,
  listBackups,
  resolveBackupFilePath,
  stageRestoreFromArchive,
  validateBackupArchiveEntries,
} from '../src/services/backup';
import { PENDING_RESTORE_DIR_NAME } from '../src/services/backup/types';
import type { BatchJobState, EmbedJobState } from '../src/services/events';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

async function registerAndLogin(
  app: TestContext['app'],
  username: string,
  password: string
): Promise<{ accessToken: string }> {
  const { body } = await registerUser(app, username, password);
  return { accessToken: body.accessToken };
}

const contexts: TestContext[] = [];

function makeCtx(): TestContext {
  const ctx = createTestContext();
  contexts.push(ctx);
  return ctx;
}

afterEach(() => {
  while (contexts.length > 0) {
    contexts.pop()?.cleanup();
  }
});

describe('Admin Backups & Restore API', () => {
  test('enforces admin RBAC and rejects path traversal filenames', async () => {
    const ctx = makeCtx();
    const admin = await registerAndLogin(ctx.app, 'admin', 'password123');
    const user = await registerAndLogin(ctx.app, 'listener', 'password123');

    const unauthRes = await ctx.app.request('/api/admin/backups');
    expect(unauthRes.status).toBe(401);

    const userRes = await ctx.app.request('/api/admin/backups', {
      headers: { Authorization: `Bearer ${user.accessToken}` },
    });
    expect(userRes.status).toBe(403);

    const badDownload = await ctx.app.request('/api/admin/backups/..%2Fsecret.tar.gz/download', {
      headers: { Authorization: `Bearer ${admin.accessToken}` },
    });
    expect(badDownload.status).toBe(400);

    expect(() => resolveBackupFilePath(ctx.config.backupsDir, '../evil.tar.gz')).toThrow();
    expect(() => resolveBackupFilePath(ctx.config.backupsDir, 'not-an-archive.zip')).toThrow();
    expect(() => resolveBackupFilePath(ctx.config.backupsDir, '.hidden.tar.gz')).toThrow();
  });

  test('creates, lists, downloads, and deletes backups with and without covers', async () => {
    const ctx = makeCtx();
    const admin = await registerAndLogin(ctx.app, 'admin', 'password123');

    // Seed a cover file and a thumbnail (thumbs should be excluded from backups)
    mkdirSync(ctx.config.coverThumbsDir, { recursive: true });
    writeFileSync(join(ctx.config.coversDir, 'book-1.jpg'), Buffer.from('fake-jpeg-bytes'));
    writeFileSync(join(ctx.config.coverThumbsDir, 'book-1-320.webp'), Buffer.from('thumb-bytes'));

    // Capture batch_progress events emitted during backup jobs
    const emittedBackupEvents: Array<{ jobId: string; status: string; stage?: string | null }> = [];
    const unsubscribe = ctx.deps.events.subscribe((ev) => {
      if (ev.type === 'batch_progress' && ev.job.kind === 'backup') {
        emittedBackupEvents.push({
          jobId: ev.job.jobId,
          status: ev.job.status,
          stage: ev.job.stage,
        });
      }
    });

    try {
      // Create backup WITH covers (async 202 batch job)
      const createWithCovers = await ctx.app.request('/api/admin/backups', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${admin.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ includeCovers: true }),
      });
      expect(createWithCovers.status).toBe(202);
      const job1 = (await createWithCovers.json()) as {
        jobId: string;
        kind: string;
        status: string;
      };
      expect(job1.kind).toBe('backup');

      // Concurrent backup request while first is active should queue cleanly (202)
      const concurrentRes = await ctx.app.request('/api/admin/backups', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${admin.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ includeCovers: false }),
      });
      expect(concurrentRes.status).toBe(202);
      const queuedBackup = (await concurrentRes.json()) as {
        jobId: string;
        status: string;
      };
      expect(queuedBackup.status).toBe('queued');
      // Cancel the queued backup so it doesn't run after job1 and alter backup count assertions below
      await ctx.deps.batchJobs.cancelJob(queuedBackup.jobId);

      const done1 = await ctx.deps.batchJobs.waitForJob(job1.jobId);
      expect(done1?.status).toBe('completed');
      expect(done1?.percent).toBe(100);
      expect(done1?.succeededCount).toBe(1);
      expect(done1?.results.length).toBe(1);
      const created1 = ctx.deps.batchJobs.getBackupResult(job1.jobId)!;
      expect(created1).toBeTruthy();
      expect(created1.backup.trigger).toBe('manual');
      expect(created1.backup.includeCovers).toBe(true);
      expect(created1.backup.manifest?.coverCount).toBe(1);
      expect(created1.backup.manifest?.stats.users).toBe(1);
      expect(
        emittedBackupEvents.some((e) => e.jobId === job1.jobId && e.status === 'completed')
      ).toBe(true);

      // Create DB-only backup
      const createDbOnly = await ctx.app.request('/api/admin/backups', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${admin.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ includeCovers: false }),
      });
      expect(createDbOnly.status).toBe(202);
      const job2 = (await createDbOnly.json()) as { jobId: string; kind: string };
      const done2 = await ctx.deps.batchJobs.waitForJob(job2.jobId);
      expect(done2?.status).toBe('completed');
      const created2 = ctx.deps.batchJobs.getBackupResult(job2.jobId)!;
      expect(created2.backup.includeCovers).toBe(false);
      expect(created2.backup.manifest?.coverCount).toBe(0);

      // List backups
      const listRes = await ctx.app.request('/api/admin/backups', {
        headers: { Authorization: `Bearer ${admin.accessToken}` },
      });
      expect(listRes.status).toBe(200);
      const listBody = (await listRes.json()) as {
        backups: Array<{ filename: string }>;
        totalSizeBytes: number;
      };
      expect(listBody.backups.length).toBe(2);
      expect(listBody.totalSizeBytes).toBeGreaterThan(0);

      // Download backup
      const dlRes = await ctx.app.request(
        `/api/admin/backups/${encodeURIComponent(created1.backup.filename)}/download`,
        { headers: { Authorization: `Bearer ${admin.accessToken}` } }
      );
      expect(dlRes.status).toBe(200);
      expect(dlRes.headers.get('content-disposition')).toContain(created1.backup.filename);
      const dlBytes = new Uint8Array(await dlRes.arrayBuffer());
      expect(dlBytes.byteLength).toBe(created1.backup.sizeBytes);

      // Delete backup
      const delRes = await ctx.app.request(
        `/api/admin/backups/${encodeURIComponent(created2.backup.filename)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${admin.accessToken}` },
        }
      );
      expect(delRes.status).toBe(200);
      expect(existsSync(join(ctx.config.backupsDir, created2.backup.filename))).toBe(false);
    } finally {
      unsubscribe();
    }
  });

  test('prunes old scheduled backups according to keepCount without deleting manual backups', async () => {
    const ctx = makeCtx();
    await registerAndLogin(ctx.app, 'admin', 'password123');

    const manual = await createBackup(ctx.deps, { trigger: 'manual', includeCovers: false });
    await createBackup(ctx.deps, { trigger: 'scheduled', includeCovers: false, keepCount: 2 });
    await createBackup(ctx.deps, { trigger: 'scheduled', includeCovers: false, keepCount: 2 });
    const third = await createBackup(ctx.deps, {
      trigger: 'scheduled',
      includeCovers: false,
      keepCount: 2,
    });

    expect(third.prunedCount).toBe(1);
    expect(existsSync(join(ctx.config.backupsDir, manual.backup.filename))).toBe(true);
  });

  test('supports dev-to-prod upload restore with pre-restore safety backup, session clearing, and startup swap', async () => {
    // Source environment ("dev")
    const devCtx = makeCtx();
    const devAdmin = await registerAndLogin(devCtx.app, 'dev_admin', 'password123');
    writeFileSync(join(devCtx.config.coversDir, 'dev-cover.jpg'), Buffer.from('dev-cover-data'));

    const backupRes = await devCtx.app.request('/api/admin/backups', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${devAdmin.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ includeCovers: true }),
    });
    expect(backupRes.status).toBe(202);
    const backupJob = (await backupRes.json()) as { jobId: string };
    const doneBackup = await devCtx.deps.batchJobs.waitForJob(backupJob.jobId);
    expect(doneBackup?.status).toBe('completed');
    const devBackup = devCtx.deps.batchJobs.getBackupResult(backupJob.jobId)!.backup;
    const devArchiveBytes = readFileSync(join(devCtx.config.backupsDir, devBackup.filename));

    // Target environment ("prod")
    const prodCtx = makeCtx();
    let restartRequested = false;
    prodCtx.deps.onRequestRestart = () => {
      restartRequested = true;
    };
    const prodAdmin = await registerAndLogin(prodCtx.app, 'prod_admin', 'password123');
    mkdirSync(prodCtx.config.coverThumbsDir, { recursive: true });
    writeFileSync(join(prodCtx.config.coversDir, 'old-prod.jpg'), Buffer.from('old-cover'));
    writeFileSync(join(prodCtx.config.coverThumbsDir, 'old-thumb.webp'), Buffer.from('old-thumb'));

    const form = new FormData();
    form.append(
      'file',
      new File([devArchiveBytes], devBackup.filename, { type: 'application/gzip' })
    );
    form.append('clearSessions', 'true');

    const restoreRes = await prodCtx.app.request('/api/admin/backups/restore-upload', {
      method: 'POST',
      headers: { Authorization: `Bearer ${prodAdmin.accessToken}` },
      body: form,
    });
    expect(restoreRes.status).toBe(200);
    const restoreBody = (await restoreRes.json()) as {
      safetyBackupFilename: string;
      clearSessions: boolean;
      coverCount: number;
      restarting: boolean;
    };
    expect(restoreBody.restarting).toBe(true);
    expect(restartRequested).toBe(true);
    expect(restoreBody.clearSessions).toBe(true);
    expect(restoreBody.coverCount).toBe(1);
    expect(existsSync(join(prodCtx.config.backupsDir, restoreBody.safetyBackupFilename))).toBe(
      true
    );

    // Simulate container shutdown + startup applyPendingRestoreIfPresent
    prodCtx.deps.sqlite.close();
    const applied = applyPendingRestoreIfPresent(prodCtx.config);
    expect(applied).toBe(true);

    // Verify swapped DB has dev_admin, no prod_admin, and 0 active sessions
    const restoredDb = new Database(prodCtx.config.databasePath);
    try {
      const usernames = (
        restoredDb.query('SELECT username FROM users').all() as Array<{ username: string }>
      ).map((r) => r.username);
      expect(usernames).toEqual(['dev_admin']);

      const sessionCount = (
        restoredDb.query('SELECT COUNT(*) AS cnt FROM sessions').get() as { cnt: number }
      ).cnt;
      expect(sessionCount).toBe(0);
    } finally {
      restoredDb.close();
    }

    // Verify covers were swapped and old cover/thumbs were removed
    expect(existsSync(join(prodCtx.config.coversDir, 'dev-cover.jpg'))).toBe(true);
    expect(readFileSync(join(prodCtx.config.coversDir, 'dev-cover.jpg'), 'utf8')).toBe(
      'dev-cover-data'
    );
    expect(existsSync(join(prodCtx.config.coversDir, 'old-prod.jpg'))).toBe(false);
    expect(existsSync(join(prodCtx.config.coverThumbsDir, 'old-thumb.webp'))).toBe(false);
  });

  test('rejects invalid or corrupt uploaded backup archives', async () => {
    const ctx = makeCtx();
    const admin = await registerAndLogin(ctx.app, 'admin', 'password123');

    const badForm = new FormData();
    badForm.append('file', new File([Buffer.from('not a gzip archive')], 'corrupt.tar.gz'));

    const res = await ctx.app.request('/api/admin/backups/restore-upload', {
      method: 'POST',
      headers: { Authorization: `Bearer ${admin.accessToken}` },
      body: badForm,
    });
    expect(res.status).toBe(400);
  });

  test('returns live backup breakdown and per-archive breakdown including legacy tar fallback', async () => {
    const ctx = makeCtx();
    const admin = await registerAndLogin(ctx.app, 'admin', 'password123');

    // Seed covers and excluded thumbnails
    mkdirSync(ctx.config.coverThumbsDir, { recursive: true });
    const cover1 = Buffer.alloc(1024, 0xaa);
    const cover2 = Buffer.alloc(2048, 0xbb);
    const thumb1 = Buffer.alloc(512, 0xcc);
    writeFileSync(join(ctx.config.coversDir, 'c1.jpg'), cover1);
    writeFileSync(join(ctx.config.coversDir, 'c2.jpg'), cover2);
    writeFileSync(join(ctx.config.coverThumbsDir, 'c1-320.webp'), thumb1);

    // Create one backup with covers and one DB-only backup
    const withCovers = await createBackup(ctx.deps, { trigger: 'manual', includeCovers: true });
    const dbOnly = await createBackup(ctx.deps, { trigger: 'manual', includeCovers: false });

    expect(withCovers.backup.manifest?.coversSizeBytes).toBe(3072);
    expect(withCovers.backup.manifest?.dbBreakdown?.length).toBeGreaterThan(0);
    expect(withCovers.backup.breakdown.coversSizeBytes).toBe(3072);
    expect(withCovers.backup.breakdown.coverCount).toBe(2);
    expect(withCovers.backup.breakdown.dbSizeBytes).toBeGreaterThan(0);
    expect(dbOnly.backup.breakdown.coversSizeBytes).toBe(0);
    expect(dbOnly.backup.breakdown.coverCount).toBe(0);

    // Create a legacy backup archive without coversSizeBytes in manifest.json
    const legacyStage = join(ctx.config.backupsDir, '.legacy-stage');
    mkdirSync(join(legacyStage, 'covers'), { recursive: true });
    writeFileSync(join(legacyStage, 'audiobooks.sqlite'), Buffer.alloc(4096, 0x11));
    writeFileSync(join(legacyStage, 'covers', 'old.jpg'), Buffer.alloc(1500, 0x22));
    writeFileSync(
      join(legacyStage, 'manifest.json'),
      JSON.stringify({
        version: 1,
        createdAt: '2025-01-01T00:00:00.000Z',
        trigger: 'manual',
        includeCovers: true,
        dbSizeBytes: 4096,
        coverCount: 1,
        stats: { users: 1, libraries: 0, books: 0, tracks: 0 },
      }),
      'utf8'
    );
    const legacyArchive = join(
      ctx.config.backupsDir,
      'audiobook-backup-20250101-000000-manual.tar.gz'
    );
    const tarProc = Bun.spawn(['tar', '-czf', legacyArchive, '-C', legacyStage, '.']);
    expect(await tarProc.exited).toBe(0);

    // Fetch GET /api/admin/backups
    const listRes = await ctx.app.request('/api/admin/backups', {
      headers: { Authorization: `Bearer ${admin.accessToken}` },
    });
    expect(listRes.status).toBe(200);
    const body = (await listRes.json()) as {
      backups: Array<{
        filename: string;
        breakdown: {
          dbSizeBytes: number;
          coversSizeBytes: number;
          coverCount: number;
          uncompressedTotalBytes: number;
          compressedTotalBytes: number;
          dbCategories?: Array<{ id: string; sizeBytes: number }>;
        };
      }>;
      currentBreakdown: {
        database: {
          sizeBytes: number;
          categories: Array<{ id: string; sizeBytes: number; tables: Array<{ name: string }> }>;
        };
        covers: { count: number; sizeBytes: number };
        excluded: { coverThumbsCount: number; coverThumbsSizeBytes: number };
        estimatedUncompressedWithCoversBytes: number;
        estimatedUncompressedDbOnlyBytes: number;
      };
    };

    // Live breakdown assertions
    expect(body.currentBreakdown.covers).toEqual({ count: 2, sizeBytes: 3072 });
    expect(body.currentBreakdown.excluded).toEqual({
      coverThumbsCount: 1,
      coverThumbsSizeBytes: 512,
    });
    expect(body.currentBreakdown.database.sizeBytes).toBeGreaterThan(0);
    const catSum = body.currentBreakdown.database.categories.reduce(
      (sum, c) => sum + c.sizeBytes,
      0
    );
    expect(catSum).toBe(body.currentBreakdown.database.sizeBytes);
    expect(body.currentBreakdown.estimatedUncompressedWithCoversBytes).toBe(
      body.currentBreakdown.database.sizeBytes + 3072
    );
    expect(body.currentBreakdown.estimatedUncompressedDbOnlyBytes).toBe(
      body.currentBreakdown.database.sizeBytes
    );

    // Per-archive breakdown assertions (new + legacy)
    const foundNew = body.backups.find((b) => b.filename === withCovers.backup.filename);
    expect(foundNew?.breakdown.coversSizeBytes).toBe(3072);
    expect(foundNew?.breakdown.dbCategories?.length).toBeGreaterThan(0);

    const foundLegacy = body.backups.find(
      (b) => b.filename === 'audiobook-backup-20250101-000000-manual.tar.gz'
    );
    expect(foundLegacy?.breakdown.dbSizeBytes).toBe(4096);
    expect(foundLegacy?.breakdown.coversSizeBytes).toBe(1500);
    expect(foundLegacy?.breakdown.coverCount).toBe(1);
    expect(foundLegacy?.breakdown.uncompressedTotalBytes).toBeGreaterThan(4096 + 1500);
  });

  test('packs manifest.json first, caches metadata in sidecar, invalidates on change, and cleans up sidecars', async () => {
    const ctx = makeCtx();
    await registerAndLogin(ctx.app, 'admin', 'password123');
    writeFileSync(join(ctx.config.coversDir, 'cover-a.jpg'), Buffer.alloc(1024, 0x11));

    const created = await createBackup(ctx.deps, { trigger: 'manual', includeCovers: true });
    const archivePath = join(ctx.config.backupsDir, created.backup.filename);
    const sidecarPath = getBackupMetaSidecarPath(archivePath);

    // 1. manifest.json is packed as the first entry in the archive
    const tarList = Bun.spawnSync(['tar', '-tzf', archivePath]);
    expect(tarList.exitCode).toBe(0);
    const firstEntry = tarList.stdout.toString().trim().split('\n')[0];
    expect(firstEntry).toBe('manifest.json');

    // 2. Hidden .meta.json sidecar was written on creation
    expect(existsSync(sidecarPath)).toBe(true);

    // 3. Clearing in-memory cache still reads from sidecar without re-scanning archive
    clearBackupMetaMemoryCache();
    const sidecarJson = JSON.parse(readFileSync(sidecarPath, 'utf8')) as {
      manifest: { coverCount: number };
    };
    sidecarJson.manifest.coverCount = 999;
    writeFileSync(sidecarPath, JSON.stringify(sidecarJson), 'utf8');

    const fromSidecar = await listBackups(ctx.config.backupsDir);
    expect(fromSidecar.backups[0]?.manifest?.coverCount).toBe(999);

    // 4. Touching archive mtime invalidates both memory and sidecar cache and refreshes from archive
    const futureDate = new Date(Date.now() + 60_000);
    utimesSync(archivePath, futureDate, futureDate);
    const refreshed = await listBackups(ctx.config.backupsDir);
    expect(refreshed.backups[0]?.manifest?.coverCount).toBe(1);

    // 5. Deleting sidecar causes listBackups() to backfill it
    clearBackupMetaMemoryCache();
    rmSync(sidecarPath, { force: true });
    expect(existsSync(sidecarPath)).toBe(false);
    const backfilled = await listBackups(ctx.config.backupsDir);
    expect(backfilled.backups[0]?.manifest?.coverCount).toBe(1);
    expect(existsSync(sidecarPath)).toBe(true);

    // 6. deleteBackup() removes both archive and sidecar
    expect(deleteBackup(ctx.config.backupsDir, created.backup.filename)).toBe(true);
    expect(existsSync(archivePath)).toBe(false);
    expect(existsSync(sidecarPath)).toBe(false);

    // 7. pruneScheduledBackups() removes pruned sidecars
    const s1 = await createBackup(ctx.deps, {
      trigger: 'scheduled',
      includeCovers: false,
      keepCount: 1,
    });
    const s1Sidecar = getBackupMetaSidecarPath(join(ctx.config.backupsDir, s1.backup.filename));
    expect(existsSync(s1Sidecar)).toBe(true);

    // Ensure s2 has a strictly newer mtime than s1
    await new Promise((r) => setTimeout(r, 20));
    const s2 = await createBackup(ctx.deps, {
      trigger: 'scheduled',
      includeCovers: false,
      keepCount: 1,
    });
    expect(s2.prunedCount).toBe(1);
    expect(existsSync(s1Sidecar)).toBe(false);
    expect(
      existsSync(getBackupMetaSidecarPath(join(ctx.config.backupsDir, s2.backup.filename)))
    ).toBe(true);
  });

  test('estimateTarStreamBytes computes 512-byte-aligned tar stream size', () => {
    // 0 files, 0 dirs => just 1024-byte EOF marker
    expect(estimateTarStreamBytes([], 0)).toBe(1024);
    // 1 empty file (512 header + 0 payload) + 1 dir (512) + 1024 EOF = 2048
    expect(estimateTarStreamBytes([0], 1)).toBe(2048);
    // 1 byte file (512 + 512) + 512 byte file (512 + 512) + 513 byte file (512 + 1024) + 1024 EOF = 4608
    expect(estimateTarStreamBytes([1, 512, 513], 0)).toBe(4608);
  });

  test('emits live byte progress during cover copy and streaming archive compression', async () => {
    const ctx = makeCtx();
    const coverChunk = Buffer.alloc(64 * 1024, 0xab);
    writeFileSync(join(ctx.config.coversDir, 'c1.jpg'), coverChunk);
    writeFileSync(join(ctx.config.coversDir, 'c2.jpg'), coverChunk);
    writeFileSync(join(ctx.config.coversDir, 'c3.jpg'), coverChunk);

    const updates: BackupProgressUpdate[] = [];
    await createBackup(ctx.deps, {
      trigger: 'manual',
      includeCovers: true,
      onProgress: (update) => {
        updates.push({ ...update });
      },
    });

    // Percent should never regress
    for (let i = 1; i < updates.length; i += 1) {
      expect(updates[i]!.percent).toBeGreaterThanOrEqual(updates[i - 1]!.percent);
    }

    // Cover copy reports byte progress matching total cover size
    const coverUpdates = updates.filter((u) => u.stage.startsWith('Copying cover art'));
    expect(coverUpdates.length).toBeGreaterThanOrEqual(2);
    const lastCover = coverUpdates[coverUpdates.length - 1]!;
    expect(lastCover.totalBytes).toBe(coverChunk.length * 3);
    expect(lastCover.transferredBytes).toBe(coverChunk.length * 3);

    // Compression emits start and final updates with real byte totals and compressed archive label
    const compressUpdates = updates.filter((u) => u.stage === 'Compressing archive…');
    expect(compressUpdates.length).toBeGreaterThanOrEqual(2);
    expect(compressUpdates[0]!.percent).toBe(45);
    const lastCompress = compressUpdates[compressUpdates.length - 1]!;
    expect(lastCompress.percent).toBe(95);
    expect((lastCompress.transferredBytes ?? 0) > 0).toBe(true);
    expect((lastCompress.totalBytes ?? 0) >= (lastCompress.transferredBytes ?? 0)).toBe(true);
    expect(lastCompress.currentFile).toMatch(/archive$/);

    // Finalizing clears byte telemetry
    const finalizing = updates.find((u) => u.stage === 'Finalizing backup…');
    expect(finalizing).toBeDefined();
    expect(finalizing?.transferredBytes).toBeNull();
    expect(finalizing?.totalBytes).toBeNull();
    expect(finalizing?.currentFile).toBeNull();
  });

  test('cleans up temporary files when aborted during archive compression', async () => {
    const ctx = makeCtx();
    writeFileSync(join(ctx.config.coversDir, 'big.jpg'), Buffer.alloc(128 * 1024, 0x42));

    const ac = new AbortController();
    let caught: unknown = null;
    try {
      await createBackup(ctx.deps, {
        trigger: 'manual',
        includeCovers: true,
        signal: ac.signal,
        onProgress: (update) => {
          if (update.stage === 'Compressing archive…') {
            ac.abort();
          }
        },
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeTruthy();
    const listed = await listBackups(ctx.config.backupsDir);
    expect(listed.backups.length).toBe(0);
  });

  test('validateBackupArchiveEntries rejects archives exceeding entry-count or uncompressed-byte caps (M3)', async () => {
    const ctx = makeCtx();
    const stageDir = join(ctx.config.backupsDir, '.cap-stage');
    mkdirSync(join(stageDir, 'covers'), { recursive: true });
    writeFileSync(join(stageDir, 'audiobooks.sqlite'), Buffer.alloc(2048, 0x11));
    writeFileSync(join(stageDir, 'covers', 'a.jpg'), Buffer.alloc(2048, 0x22));
    writeFileSync(join(stageDir, 'covers', 'b.jpg'), Buffer.alloc(2048, 0x33));

    const archivePath = join(ctx.config.backupsDir, 'cap-test.tar.gz');
    const proc = Bun.spawn([
      'tar',
      '-czf',
      archivePath,
      '-C',
      stageDir,
      'audiobooks.sqlite',
      'covers/a.jpg',
      'covers/b.jpg',
    ]);
    expect(await proc.exited).toBe(0);

    // Passes under generous caps
    await validateBackupArchiveEntries(archivePath, {
      maxEntries: 10,
      maxUncompressedBytes: 10_000,
    });

    // Fails when entry count exceeds cap
    await expect(
      validateBackupArchiveEntries(archivePath, { maxEntries: 2, maxUncompressedBytes: 10_000 })
    ).rejects.toThrow(/entry count/i);

    // Fails when uncompressed byte total exceeds cap
    await expect(
      validateBackupArchiveEntries(archivePath, { maxEntries: 10, maxUncompressedBytes: 4096 })
    ).rejects.toThrow(/uncompressed/i);
  });

  test('applyPendingRestoreIfPresent keeps covers intact in .pending-restore until commit and rejects concurrent staging', async () => {
    const ctx = makeCtx();
    // Create a valid backup with a cover
    writeFileSync(join(ctx.config.coversDir, 'book-cover.jpg'), Buffer.from('fake-jpeg-data'));
    const { backup } = await createBackup(ctx.deps, {
      trigger: 'manual',
      includeCovers: true,
    });
    const archivePath = join(ctx.config.backupsDir, backup.filename);

    // Concurrent stageRestoreFromArchive calls must reject the second caller with BackupAlreadyRunningError (409)
    const [r1, r2] = await Promise.allSettled([
      stageRestoreFromArchive(ctx.deps, archivePath, { deferRestart: true }),
      stageRestoreFromArchive(ctx.deps, archivePath, { deferRestart: true }),
    ]);
    const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
    const rejected = [r1, r2].filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0]!.reason as { statusCode?: number }).statusCode).toBe(409);

    // Verify applyPendingRestoreIfPresent restores the cover cleanly
    rmSync(join(ctx.config.coversDir, 'book-cover.jpg'), { force: true });
    expect(applyPendingRestoreIfPresent(ctx.config)).toBe(true);
    expect(existsSync(join(ctx.config.coversDir, 'book-cover.jpg'))).toBe(true);
  });

  test('streamBodyToFile writes bytes cleanly, rejects write-stream errors without hanging, and cleans up partial files on reader errors', async () => {
    const ctx = makeCtx();
    mkdirSync(ctx.config.backupsDir, { recursive: true });
    const okPath = join(ctx.config.backupsDir, 'stream-ok.bin');
    const payload = Buffer.from('hello-backup-stream-payload');
    const okStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(payload.subarray(0, 10));
        controller.enqueue(payload.subarray(10));
        controller.close();
      },
    });

    const bytes = await streamBodyToFile(okStream, okPath);
    expect(bytes).toBe(payload.byteLength);
    expect(readFileSync(okPath).equals(payload)).toBe(true);

    // Passing an existing directory triggers an async EISDIR write-stream error;
    // streamBodyToFile must reject cleanly without hanging or leaking an unhandled error.
    const dirTarget = join(ctx.config.backupsDir, 'not-a-file-dir');
    mkdirSync(dirTarget, { recursive: true });
    const errTargetStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(Buffer.from('data'));
        controller.close();
      },
    });
    await expect(streamBodyToFile(errTargetStream, dirTarget)).rejects.toThrow();

    // A mid-stream reader failure must reject and delete the partial destination file
    const partialPath = join(ctx.config.backupsDir, 'stream-partial.bin');
    const failingStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(Buffer.from('partial-chunk'));
        controller.error(new Error('client disconnected'));
      },
    });
    await expect(streamBodyToFile(failingStream, partialPath)).rejects.toThrow(
      'client disconnected'
    );
    expect(existsSync(partialPath)).toBe(false);
  });

  test('restore with clearSessions=true preserves FK integrity on listening_sessions so subsequent migrations succeed', async () => {
    const { listeningSessions, sessions } = await import('../src/db/schema');
    const { createDatabase, runMigrations } = await import('../src/db');
    const ctx = makeCtx();
    const admin = await registerUser(ctx.app, 'fkadmin', 'StrongPass123!');
    const sessionRow = ctx.deps.db.select().from(sessions).all()[0]!;
    expect(sessionRow).toBeDefined();

    const now = new Date().toISOString();
    ctx.deps.db
      .insert(listeningSessions)
      .values({
        id: crypto.randomUUID(),
        userId: admin.body.user.id,
        deviceSessionId: sessionRow.id,
        bookTitle: 'FK Integrity Book',
        startedAt: now,
        endedAt: now,
        timeListeningSec: 120,
        startPositionSec: 0,
        endPositionSec: 120,
        playbackRate: 1,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const { backup } = await createBackup(ctx.deps, { trigger: 'manual', includeCovers: false });
    const archivePath = join(ctx.config.backupsDir, backup.filename);

    await stageRestoreFromArchive(ctx.deps, archivePath, {
      clearSessions: true,
      deferRestart: true,
    });
    expect(applyPendingRestoreIfPresent(ctx.config)).toBe(true);

    const reopened = createDatabase(ctx.config.databasePath);
    try {
      const fkViolations = reopened.sqlite.query('PRAGMA foreign_key_check;').all();
      expect(fkViolations).toHaveLength(0);
      const ls = reopened.db.select().from(listeningSessions).all();
      expect(ls).toHaveLength(1);
      expect(ls[0]?.deviceSessionId).toBeNull();
      expect(() => runMigrations(reopened.db)).not.toThrow();
    } finally {
      reopened.close();
    }
  });

  test('validateBackupArchiveEntries rejects PAX uname spoofing of size and allowlisted paths', async () => {
    const ctx = makeCtx();
    const stageDir = join(ctx.config.backupsDir, '.pax-spoof');
    mkdirSync(stageDir, { recursive: true });
    writeFileSync(join(stageDir, 'audiobooks.sqlite'), Buffer.alloc(512, 0x11));
    writeFileSync(join(stageDir, 'audiobooks.sqlite-wal'), Buffer.alloc(4096, 0x22));

    const archivePath = join(ctx.config.backupsDir, 'pax-spoof.tar.gz');
    const pyScript = [
      'import sys, tarfile',
      'archive, db_path, wal_path = sys.argv[1], sys.argv[2], sys.argv[3]',
      'with tarfile.open(archive, "w:gz", format=tarfile.PAX_FORMAT) as tf:',
      '    tf.add(db_path, arcname="audiobooks.sqlite")',
      '    info = tf.gettarinfo(wal_path, arcname="audiobooks.sqlite-wal")',
      '    info.uname = "a/b 0 2026-01-01 00:00 covers"',
      '    info.gname = "g"',
      '    with open(wal_path, "rb") as f:',
      '        tf.addfile(info, f)',
    ].join('\n');
    const proc = Bun.spawn([
      'python3',
      '-c',
      pyScript,
      archivePath,
      join(stageDir, 'audiobooks.sqlite'),
      join(stageDir, 'audiobooks.sqlite-wal'),
    ]);
    expect(await proc.exited).toBe(0);

    await expect(validateBackupArchiveEntries(archivePath)).rejects.toThrow(
      /Unexpected file in backup archive/i
    );
  });

  test('validateAndPrepareStagedDatabase rejects corrupt, incomplete, incompatible, foreign, and FK-violating databases', async () => {
    const ctx = makeCtx();
    await registerAndLogin(ctx.app, 'admin', 'password123');
    const packSqliteArchive = async (
      name: string,
      buildDb: (dbPath: string) => void
    ): Promise<string> => {
      const stageDir = join(ctx.config.backupsDir, `.stage-${name}`);
      rmSync(stageDir, { recursive: true, force: true });
      mkdirSync(stageDir, { recursive: true });
      const dbPath = join(stageDir, 'audiobooks.sqlite');
      buildDb(dbPath);
      const archivePath = join(ctx.config.backupsDir, `${name}.tar.gz`);
      const proc = Bun.spawn(['tar', '-czf', archivePath, '-C', stageDir, 'audiobooks.sqlite']);
      expect(await proc.exited).toBe(0);
      rmSync(stageDir, { recursive: true, force: true });
      return archivePath;
    };

    const cloneLiveDb = (destPath: string) => {
      const escaped = destPath.replace(/'/g, "''");
      ctx.deps.sqlite.exec(`VACUUM INTO '${escaped}';`);
    };

    // 1. Corrupt (non-SQLite) database file
    const corruptArchive = await packSqliteArchive('corrupt-db', (dbPath) => {
      writeFileSync(dbPath, Buffer.from('not-a-valid-sqlite-database-file-at-all'));
    });
    await expect(
      stageRestoreFromArchive(ctx.deps, corruptArchive, { deferRestart: true })
    ).rejects.toThrow(/not a database|integrity|corrupt|SQLite/i);

    // 2. Missing required schema tables
    const missingTablesArchive = await packSqliteArchive('missing-tables', (dbPath) => {
      const db = new Database(dbPath);
      try {
        db.exec('CREATE TABLE users (id TEXT PRIMARY KEY);');
      } finally {
        db.close();
      }
    });
    await expect(
      stageRestoreFromArchive(ctx.deps, missingTablesArchive, { deferRestart: true })
    ).rejects.toThrow(/missing required table "libraries"/i);

    // 3. Missing __drizzle_migrations table
    const missingMigrationsArchive = await packSqliteArchive('missing-migrations', (dbPath) => {
      const db = new Database(dbPath);
      try {
        db.exec(
          'CREATE TABLE users (id TEXT); CREATE TABLE libraries (id TEXT); CREATE TABLE books (id TEXT); CREATE TABLE tracks (id TEXT);'
        );
      } finally {
        db.close();
      }
    });
    await expect(
      stageRestoreFromArchive(ctx.deps, missingMigrationsArchive, { deferRestart: true })
    ).rejects.toThrow(/missing __drizzle_migrations table/i);

    // 4. Empty __drizzle_migrations table
    const emptyMigrationsArchive = await packSqliteArchive('empty-migrations', (dbPath) => {
      const db = new Database(dbPath);
      try {
        db.exec(
          'CREATE TABLE users (id TEXT); CREATE TABLE libraries (id TEXT); CREATE TABLE books (id TEXT); CREATE TABLE tracks (id TEXT);'
        );
        db.exec(
          'CREATE TABLE "__drizzle_migrations" (id INTEGER PRIMARY KEY AUTOINCREMENT, hash TEXT NOT NULL, created_at NUMERIC);'
        );
      } finally {
        db.close();
      }
    });
    await expect(
      stageRestoreFromArchive(ctx.deps, emptyMigrationsArchive, { deferRestart: true })
    ).rejects.toThrow(/empty __drizzle_migrations history/i);

    // 5. Newer-server migration downgrade block (created_at > maxJournalWhen with unknown hash)
    const newerServerArchive = await packSqliteArchive('newer-server', (dbPath) => {
      cloneLiveDb(dbPath);
      const db = new Database(dbPath);
      try {
        db.exec(
          `INSERT INTO "__drizzle_migrations" (hash, created_at) VALUES ('unknown-future-migration-hash', 9999999999999);`
        );
      } finally {
        db.close();
      }
    });
    await expect(
      stageRestoreFromArchive(ctx.deps, newerServerArchive, { deferRestart: true })
    ).rejects.toThrow(/newer server version with unsupported migrations/i);

    // 6. Foreign-app DB rejection (unknown hash with created_at <= maxJournalWhen, no known hashes)
    const foreignAppArchive = await packSqliteArchive('foreign-app', (dbPath) => {
      const db = new Database(dbPath);
      try {
        db.exec(
          'CREATE TABLE users (id TEXT); CREATE TABLE libraries (id TEXT); CREATE TABLE books (id TEXT); CREATE TABLE tracks (id TEXT);'
        );
        db.exec(
          'CREATE TABLE "__drizzle_migrations" (id INTEGER PRIMARY KEY AUTOINCREMENT, hash TEXT NOT NULL, created_at NUMERIC);'
        );
        db.exec(
          `INSERT INTO "__drizzle_migrations" (hash, created_at) VALUES ('completely-foreign-app-hash', 1);`
        );
      } finally {
        db.close();
      }
    });
    await expect(
      stageRestoreFromArchive(ctx.deps, foreignAppArchive, { deferRestart: true })
    ).rejects.toThrow(/migration history does not match this application/i);

    // 7. Pre-existing FK violation rejection
    const fkViolationArchive = await packSqliteArchive('fk-violation', (dbPath) => {
      cloneLiveDb(dbPath);
      const db = new Database(dbPath);
      try {
        db.exec('PRAGMA foreign_keys = OFF;');
        db.exec(`
          INSERT INTO tracks (
            id, book_id, relative_path, filename, track_index, duration_sec,
            size_bytes, mtime_ms, fingerprint, mime_type, created_at, updated_at
          ) VALUES (
            'orphan-track', 'nonexistent-book-id', 'Author/Book/01.mp3', '01.mp3',
            0, 60, 1024, 1, 'fp-orphan-track', 'audio/mpeg', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'
          );
        `);
      } finally {
        db.close();
      }
    });
    await expect(
      stageRestoreFromArchive(ctx.deps, fkViolationArchive, { deferRestart: true })
    ).rejects.toThrow(/foreign key integrity check/i);

    // Failed validations must never create .pending-restore or safety backups, and must log failures
    expect(existsSync(join(ctx.config.backupsDir, PENDING_RESTORE_DIR_NAME))).toBe(false);
    const remainingFiles = readdirSync(ctx.config.backupsDir);
    expect(remainingFiles.some((f) => f.includes('-pre-restore'))).toBe(false);
    expect(remainingFiles.some((f) => f.startsWith('.restore-stage'))).toBe(false);

    const failedRestoreLogs = ctx.deps.db
      .select()
      .from(activityLog)
      .all()
      .filter((row) => row.action === 'backup.restore' && row.status === 'failed');
    expect(failedRestoreLogs.length).toBe(7);
  });

  test('applyPendingRestoreIfPresent quarantines failed restores, cleans up .restore-tmp files, and leaves live DB untouched', async () => {
    const ctx = makeCtx();
    await registerAndLogin(ctx.app, 'live_admin', 'password123');
    writeFileSync(join(ctx.config.coversDir, 'live-cover.jpg'), Buffer.from('live-cover-bytes'));

    // Build a .pending-restore where DB and top-level cover stage cleanly into *.restore-tmp,
    // then covers/authors (a regular file instead of directory) collides with mkdirSync(stagedAuthorsDir),
    // throwing EEXIST reliably (even as root) so both *.restore-tmp cleanup and quarantine run.
    const pendingDir = join(ctx.config.backupsDir, PENDING_RESTORE_DIR_NAME);
    const pendingCoversDir = join(pendingDir, 'covers');
    mkdirSync(pendingCoversDir, { recursive: true });
    writeFileSync(join(pendingDir, 'audiobooks.sqlite'), Buffer.from('staged-db-placeholder'));
    writeFileSync(join(pendingCoversDir, 'staged-cover.jpg'), Buffer.from('staged-cover-bytes'));
    writeFileSync(join(pendingCoversDir, 'authors'), Buffer.from('regular-file-not-directory'));

    const applied = applyPendingRestoreIfPresent(ctx.config);
    expect(applied).toBe(false);

    // .pending-restore must be quarantined to .pending-restore-failed-*
    expect(existsSync(pendingDir)).toBe(false);
    const entries = readdirSync(ctx.config.backupsDir);
    const quarantined = entries.find((e) => e.startsWith(`${PENDING_RESTORE_DIR_NAME}-failed-`));
    expect(quarantined).toBeDefined();
    expect(existsSync(join(ctx.config.backupsDir, quarantined!, 'audiobooks.sqlite'))).toBe(true);

    // Partial staging files must be cleaned up
    expect(existsSync(`${ctx.config.databasePath}.restore-tmp`)).toBe(false);
    expect(existsSync(`${ctx.config.coversDir}.restore-tmp`)).toBe(false);

    // Live DB and live covers remain completely intact
    const liveUsers = ctx.deps.sqlite.query('SELECT username FROM users').all() as Array<{
      username: string;
    }>;
    expect(liveUsers.map((u) => u.username)).toEqual(['live_admin']);
    expect(readFileSync(join(ctx.config.coversDir, 'live-cover.jpg'), 'utf8')).toBe(
      'live-cover-bytes'
    );
  });

  test('returns 409 conflict when restoring while a library scan, batch job, or embed job is active', async () => {
    const ctx = makeCtx();
    const admin = await registerAndLogin(ctx.app, 'admin', 'password123');
    const { backup } = await createBackup(ctx.deps, { trigger: 'manual', includeCovers: false });
    const archiveBytes = readFileSync(join(ctx.config.backupsDir, backup.filename));
    const authHeaders = { Authorization: `Bearer ${admin.accessToken}` };

    // 1. Active library scan blocks POST /api/admin/backups/:filename/restore with 409
    const scanSpy = spyOn(ctx.deps.scanner, 'isRunning').mockReturnValue(true);
    try {
      const res = await ctx.app.request(
        `/api/admin/backups/${encodeURIComponent(backup.filename)}/restore`,
        {
          method: 'POST',
          headers: { ...authHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({ clearSessions: true }),
        }
      );
      expect(res.status).toBe(409);
      const body = (await res.json()) as { error: string };
      expect(body.error).toMatch(/scan/i);
    } finally {
      scanSpy.mockRestore();
    }

    // 2. Active mutating batch job blocks POST /api/admin/backups/restore-upload with 409
    const fakeOrganizeJob: BatchJobState = {
      jobId: 'active-organize-job-1',
      kind: 'organize',
      status: 'running',
      totalBooks: 5,
      completedBooks: 1,
      succeededCount: 1,
      skippedCount: 0,
      failedCount: 0,
      currentBookId: 'b1',
      currentBookTitle: 'Book 1',
      percent: 20,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      results: [],
      error: null,
    };
    const batchSpy = spyOn(ctx.deps.batchJobs, 'getActiveJobs').mockReturnValue([fakeOrganizeJob]);
    try {
      const res = await ctx.app.request('/api/admin/backups/restore-upload', {
        method: 'POST',
        headers: {
          ...authHeaders,
          'Content-Type': 'application/gzip',
          'X-Backup-Filename': backup.filename,
        },
        body: archiveBytes,
      });
      expect(res.status).toBe(409);
      const body = (await res.json()) as { error: string };
      expect(body.error).toMatch(/mutating library job/i);
    } finally {
      batchSpy.mockRestore();
    }

    // 3. Active embed job blocks POST /api/admin/backups/restore-upload/start with 409
    const fakeEmbedJob: EmbedJobState = {
      jobId: 'active-embed-job-1',
      bookId: 'b1',
      bookTitle: 'Book 1',
      batchJobId: null,
      status: 'running',
      stage: 'remuxing',
      currentTrack: 1,
      totalTracks: 1,
      trackFilename: '01.m4b',
      percent: 50,
      transferBytesPerSec: null,
      transferredBytes: null,
      totalBytes: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      error: null,
    };
    const embedSpy = spyOn(ctx.deps.embedder, 'getActiveJobs').mockReturnValue([fakeEmbedJob]);
    try {
      const res = await ctx.app.request('/api/admin/backups/restore-upload/start', {
        method: 'POST',
        headers: {
          ...authHeaders,
          'Content-Type': 'application/gzip',
          'X-Backup-Filename': backup.filename,
        },
        body: archiveBytes,
      });
      expect(res.status).toBe(409);
      const body = (await res.json()) as { error: string };
      expect(body.error).toMatch(/embed job/i);
    } finally {
      embedSpy.mockRestore();
    }
  });

  test('supports raw streaming application/gzip restore upload with X-Backup-Filename and X-Clear-Sessions', async () => {
    // Source server with 1 user + active session + cover
    const srcCtx = makeCtx();
    await registerAndLogin(srcCtx.app, 'stream_dev_admin', 'password123');
    writeFileSync(join(srcCtx.config.coversDir, 'stream-cover.jpg'), Buffer.from('stream-cover'));
    const { backup: srcBackup } = await createBackup(srcCtx.deps, {
      trigger: 'manual',
      includeCovers: true,
    });
    const archiveBytes = readFileSync(join(srcCtx.config.backupsDir, srcBackup.filename));

    // Target server
    const dstCtx = makeCtx();
    let restartRequested = false;
    dstCtx.deps.onRequestRestart = () => {
      restartRequested = true;
    };
    const dstAdmin = await registerAndLogin(dstCtx.app, 'stream_prod_admin', 'password123');

    // Invalid filename extension on raw streaming upload -> 400
    const badExtRes = await dstCtx.app.request('/api/admin/backups/restore-upload', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${dstAdmin.accessToken}`,
        'Content-Type': 'application/gzip',
        'X-Backup-Filename': 'not-a-backup.zip',
      },
      body: archiveBytes,
    });
    expect(badExtRes.status).toBe(400);

    // Empty body on raw streaming upload -> 400
    const emptyBodyRes = await dstCtx.app.request('/api/admin/backups/restore-upload', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${dstAdmin.accessToken}`,
        'Content-Type': 'application/gzip',
        'X-Backup-Filename': 'empty.tar.gz',
      },
      body: new Uint8Array(0),
    });
    expect(emptyBodyRes.status).toBe(400);

    // Happy-path raw streaming application/gzip upload with X-Clear-Sessions: false
    const restoreRes = await dstCtx.app.request('/api/admin/backups/restore-upload', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${dstAdmin.accessToken}`,
        'Content-Type': 'application/gzip',
        'X-Backup-Filename': encodeURIComponent('my dev backup.tar.gz'),
        'X-Clear-Sessions': 'false',
      },
      body: archiveBytes,
    });
    expect(restoreRes.status).toBe(200);
    const restoreBody = (await restoreRes.json()) as {
      safetyBackupFilename: string;
      clearSessions: boolean;
      coverCount: number;
      restarting: boolean;
    };
    expect(restoreBody.clearSessions).toBe(false);
    expect(restoreBody.coverCount).toBe(1);
    expect(restoreBody.restarting).toBe(true);
    expect(restartRequested).toBe(true);
    expect(existsSync(join(dstCtx.config.backupsDir, restoreBody.safetyBackupFilename))).toBe(true);

    // Apply pending restore and verify DB has stream_dev_admin AND preserved session (clearSessions=false)
    dstCtx.deps.sqlite.close();
    expect(applyPendingRestoreIfPresent(dstCtx.config)).toBe(true);

    const restoredDb = new Database(dstCtx.config.databasePath);
    try {
      const usernames = (
        restoredDb.query('SELECT username FROM users').all() as Array<{ username: string }>
      ).map((r) => r.username);
      expect(usernames).toEqual(['stream_dev_admin']);

      const sessionCount = (
        restoredDb.query('SELECT COUNT(*) AS cnt FROM sessions').get() as { cnt: number }
      ).cnt;
      expect(sessionCount).toBe(1);
    } finally {
      restoredDb.close();
    }
    expect(readFileSync(join(dstCtx.config.coversDir, 'stream-cover.jpg'), 'utf8')).toBe(
      'stream-cover'
    );
  });

  test('POST /api/admin/backups/:filename/restore/start tolerates empty JSON and non-JSON bodies', async () => {
    const ctx = makeCtx();
    ctx.deps.onRequestRestart = () => {};
    const admin = await registerAndLogin(ctx.app, 'restore_fallback_admin', 'password1234');
    const created = await createBackup(ctx.deps, { trigger: 'manual', includeCovers: false });

    // Empty body with Content-Type: application/json should default clearSessions=true (202, not 400)
    const emptyJsonRes = await ctx.app.request(
      `/api/admin/backups/${encodeURIComponent(created.backup.filename)}/restore/start`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${admin.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: '',
      }
    );
    expect(emptyJsonRes.status).toBe(202);
    const emptyJsonJob = (await emptyJsonRes.json()) as { jobId: string };
    await new Promise((r) => setTimeout(r, 150));

    // Non-JSON Content-Type should also fall back to clearSessions=true instead of 415
    const ctx2 = makeCtx();
    ctx2.deps.onRequestRestart = () => {};
    const admin2 = await registerAndLogin(ctx2.app, 'restore_fallback_admin2', 'password1234');
    const created2 = await createBackup(ctx2.deps, { trigger: 'manual', includeCovers: false });
    const textBodyRes = await ctx2.app.request(
      `/api/admin/backups/${encodeURIComponent(created2.backup.filename)}/restore/start`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${admin2.accessToken}`,
          'Content-Type': 'text/plain',
        },
        body: 'ignore',
      }
    );
    expect(textBodyRes.status).toBe(202);
    expect(emptyJsonJob.jobId).toBeTruthy();
    await new Promise((r) => setTimeout(r, 150));
  });

  test('validateBackupArchiveEntries allows covers/authors/* and blocks symlinks & deep nesting', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ab-backup-inspect-'));
    try {
      // Valid archive with covers/authors/*
      const validSrc = join(dir, 'valid');
      mkdirSync(join(validSrc, 'covers', 'authors'), { recursive: true });
      writeFileSync(join(validSrc, 'audiobooks.sqlite'), 'sqlite-stub');
      writeFileSync(join(validSrc, 'covers', 'book-1.jpg'), 'jpg-stub');
      writeFileSync(join(validSrc, 'covers', 'authors', 'author-1.jpg'), 'author-stub');
      const validTar = join(dir, 'valid.tar.gz');
      const p1 = Bun.spawnSync(['tar', '-czf', validTar, '-C', validSrc, '.']);
      expect(p1.exitCode).toBe(0);
      await expect(validateBackupArchiveEntries(validTar)).resolves.toEqual(
        expect.objectContaining({
          entryCount: expect.any(Number),
          totalUncompressedBytes: expect.any(Number),
        })
      );

      // Nested covers/authors/sub/evil.jpg must be rejected
      const nestedSrc = join(dir, 'nested');
      mkdirSync(join(nestedSrc, 'covers', 'authors', 'sub'), { recursive: true });
      writeFileSync(join(nestedSrc, 'audiobooks.sqlite'), 'sqlite-stub');
      writeFileSync(join(nestedSrc, 'covers', 'authors', 'sub', 'evil.jpg'), 'evil');
      const nestedTar = join(dir, 'nested.tar.gz');
      Bun.spawnSync(['tar', '-czf', nestedTar, '-C', nestedSrc, '.']);
      await expect(validateBackupArchiveEntries(nestedTar)).rejects.toThrow(/nested/i);

      // Symlink inside archive must be rejected
      const symlinkSrc = join(dir, 'symlink');
      mkdirSync(join(symlinkSrc, 'covers'), { recursive: true });
      writeFileSync(join(symlinkSrc, 'audiobooks.sqlite'), 'sqlite-stub');
      symlinkSync('/etc/passwd', join(symlinkSrc, 'covers', 'evil-link.jpg'));
      const symlinkTar = join(dir, 'symlink.tar.gz');
      Bun.spawnSync(['tar', '-czf', symlinkTar, '-C', symlinkSrc, '.']);
      await expect(validateBackupArchiveEntries(symlinkTar)).rejects.toThrow(/unsupported/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

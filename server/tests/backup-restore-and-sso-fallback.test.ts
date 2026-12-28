import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createConfig } from '../src/config';
import { ssoProviders } from '../src/db/schema';
import { setDisableLocalLogin } from '../src/lib/app-settings';
import { encryptSecret } from '../src/lib/crypto';
import { hasUsableEnabledSsoProvider, SSO_CLIENT_SECRET_PURPOSE } from '../src/routes/sso';
import { validateBackupArchiveEntries } from '../src/services/backup/archive-inspect';
import { prunePreRestoreBackups } from '../src/services/backup/catalog';
import { runTar } from '../src/services/backup/tar';
import { sweepStartupOsAndBackupTemps } from '../src/services/startup-temp-sweep';
import { createTestContext, registerUser } from './helpers/test-app';

describe('backup restore guards, pre-restore pruning, and SSO fallback', () => {
  const tempDirs: string[] = [];

  function makeTempDir(prefix = 'prod-wave3-'): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('multipart backup restore upload enforces 64 MiB cap and directs callers to application/gzip streaming', async () => {
    const ctx = createTestContext();
    try {
      const admin = (await registerUser(ctx.app, 'admin_w3', 'password1234')).body;

      // Declared Content-Length > 64 MiB on multipart/form-data fails fast with 413
      const res = await ctx.app.request('/api/admin/backups/restore-upload', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${admin.accessToken}`,
          'Content-Type': 'multipart/form-data; boundary=----test',
          'Content-Length': String(70 * 1024 * 1024),
        },
        body: '------test--',
      });
      expect(res.status).toBe(413);
      const body = (await res.json()) as { error: string };
      expect(body.error).toContain('application/gzip');
    } finally {
      ctx.cleanup();
    }
  });

  test('validateBackupArchiveEntries aborts gzip decompression bombs immediately via byte-capped gunzip stream', async () => {
    const dir = makeTempDir();
    // Create a real tar.gz containing a 2 MiB highly compressible entry so tar stays open
    // reading the member while runTarWithGunzipLimit's 64 KiB gunzip cap aborts it immediately.
    const payloadDir = join(dir, 'payload');
    mkdirSync(payloadDir, { recursive: true });
    writeFileSync(join(payloadDir, 'big.bin'), Buffer.alloc(2 * 1024 * 1024, 0x41));
    const gzPath = join(dir, 'bomb.tar.gz');
    await runTar(['-czf', gzPath, '-C', payloadDir, 'big.bin']);

    const { runTarWithGunzipLimit } = await import('../src/services/backup/tar');
    await expect(
      runTarWithGunzipLimit(gzPath, ['-tvf', '-'], {
        maxDecompressedBytes: 64 * 1024,
      })
    ).rejects.toThrow(/exceeds maximum allowed uncompressed size/);

    // Also verify runTar safely rejects stdout overflow without leaving unhandled timers
    await expect(
      runTar(['--version'], {
        maxStdoutBytes: 4,
      })
    ).rejects.toThrow(/output exceeded 4 bytes/);

    // Invalid/empty tar.gz fails cleanly through validateBackupArchiveEntries
    const badPath = join(dir, 'empty.tar.gz');
    writeFileSync(badPath, gzipSync(Buffer.alloc(1024, 0)));
    await expect(validateBackupArchiveEntries(badPath)).rejects.toThrow();
  });

  test('prunePreRestoreBackups caps retained -pre-restore archives and startup sweep cleans new OS, cover, and failed-restore temp artifacts', () => {
    const dir = makeTempDir();
    const osTmp = join(dir, 'tmp');
    const dataDir = join(dir, 'data');
    mkdirSync(osTmp, { recursive: true });
    mkdirSync(join(dataDir, 'backups'), { recursive: true });
    mkdirSync(join(dataDir, 'covers', 'authors'), { recursive: true });
    mkdirSync(join(dataDir, 'covers', 'thumbs'), { recursive: true });

    const config = createConfig({
      NODE_ENV: 'test',
      DATA_DIR: dataDir,
      AUDIOBOOKS_DIR: dir,
    });

    // Seed 7 pre-restore backups -> prune to latest 3
    for (let i = 1; i <= 7; i++) {
      const name = `audiobook-backup-2026010${i}-000000-pre-restore.tar.gz`;
      const p = join(config.backupsDir, name);
      writeFileSync(p, 'fake');
      const d = new Date(Date.now() - (10 - i) * 60_000);
      utimesSync(p, d, d);
    }
    expect(prunePreRestoreBackups(config.backupsDir, 3)).toBe(4);

    // Seed newly covered temp prefixes + stale failed restore + cover temp files
    const past = new Date(Date.now() - 48 * 60 * 60 * 1000);
    const pathsToSweep = [
      join(osTmp, 'audiobook-identify-stale'),
      join(osTmp, 'author-portrait-stale.jpg'),
      join(osTmp, 'match-cover-stale.jpg'),
      join(config.backupsDir, '.pending-restore-failed-123'),
      join(config.DATA_DIR, 'audiobooks.sqlite.restore-tmp'),
      join(config.coversDir, 'book1.jpg.cover-tmp-123'),
      join(config.coversDir, 'authors', 'a1.jpg.sync-tmp-456'),
      join(config.coverThumbsDir, '.book1.999.webp'),
    ];
    for (const p of pathsToSweep) {
      writeFileSync(p, 'temp');
      utimesSync(p, past, past);
    }
    // Live cover must NOT be touched
    const liveCover = join(config.coversDir, 'book1.jpg');
    writeFileSync(liveCover, 'real-cover');
    utimesSync(liveCover, past, past);

    const res = sweepStartupOsAndBackupTemps(config, {
      cutoffMs: Date.now(),
      osTempDir: osTmp,
    });
    expect(res.removedOsTemp).toBe(3);
    expect(res.removedBackupTemp).toBe(5);
    for (const p of pathsToSweep) {
      expect(existsSync(p)).toBe(false);
    }
    expect(existsSync(liveCover)).toBe(true);
  });

  test('undecryptable SSO secrets after JWT_SECRET change fall back to allowing local login (no admin/user lockout)', async () => {
    const ctx = createTestContext();
    try {
      await registerUser(ctx.app, 'admin_sso', 'password1234');
      const now = new Date().toISOString();
      // Insert enabled SSO provider encrypted with a DIFFERENT secret (simulating new-host backup restore)
      const wrongEncrypted = encryptSecret(
        'idp-client-secret',
        'completely-different-host-secret-value-at-least-32-chars',
        SSO_CLIENT_SECRET_PURPOSE
      );
      ctx.deps.db
        .insert(ssoProviders)
        .values({
          id: 'sso-broken-1',
          slug: 'broken-idp',
          displayName: 'Broken IdP',
          preset: 'generic',
          issuerUrl: 'https://idp.example.com',
          clientId: 'client-id',
          clientSecretEncrypted: wrongEncrypted,
          enabled: true,
          displayOrder: 0,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      setDisableLocalLogin(ctx.deps.db, true);

      expect(hasUsableEnabledSsoProvider(ctx.deps.db, ctx.config.JWT_SECRET)).toBe(false);

      // /api/auth/status must keep localLoginEnabled = true so users aren't locked out
      const statusRes = await ctx.app.request('/api/auth/status');
      expect(statusRes.status).toBe(200);
      const statusBody = (await statusRes.json()) as { localLoginEnabled: boolean };
      expect(statusBody.localLoginEnabled).toBe(true);
    } finally {
      ctx.cleanup();
    }
  });
});

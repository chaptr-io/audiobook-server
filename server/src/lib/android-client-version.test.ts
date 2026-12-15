import { beforeEach, describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { createDatabase, runMigrations } from '../db';
import { sessions, users } from '../db/schema';
import {
  clearAndroidClientVersionCache,
  compareSemver,
  extractAndroidAppVersion,
  recordAndroidClientVersion,
} from './android-client-version';

describe('extractAndroidAppVersion', () => {
  test('extracts version from Android WebView User-Agent', () => {
    const ua =
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36 AudiobookServerAndroid/1.12.13';
    expect(extractAndroidAppVersion(ua, null)).toBe('1.12.13');
  });

  test('prefers valid X-App-Version header over User-Agent', () => {
    expect(extractAndroidAppVersion('AudiobookServerAndroid/1.10.0', '1.12.14')).toBe('1.12.14');
  });

  test('ignores malformed X-App-Version header and falls back to User-Agent', () => {
    expect(
      extractAndroidAppVersion('AudiobookServerAndroid/1.12.5', 'not-a-version; drop table')
    ).toBe('1.12.5');
    expect(extractAndroidAppVersion('Mozilla/5.0 Safari/537.36', 'bad')).toBeNull();
  });

  test('returns null for desktop/browser User-Agent without header', () => {
    expect(
      extractAndroidAppVersion(
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/125.0.0.0 Safari/537.36',
        undefined
      )
    ).toBeNull();
  });
});

describe('compareSemver', () => {
  test('compares major, minor, and patch versions numerically', () => {
    expect(compareSemver('1.12.13', '1.12.13')).toBe(0);
    expect(compareSemver('1.12.9', '1.12.13')).toBeLessThan(0);
    expect(compareSemver('1.13.0', '1.12.99')).toBeGreaterThan(0);
    expect(compareSemver('2.0.0', '1.99.99')).toBeGreaterThan(0);
  });
});

describe('recordAndroidClientVersion', () => {
  beforeEach(() => {
    clearAndroidClientVersionCache();
  });

  test('persists version on first request, throttles repeats, and updates immediately on upgrade', () => {
    const conn = createDatabase(':memory:');
    const { db } = conn;
    runMigrations(db);
    try {
      const nowIso = '2026-12-15T00:00:00.000Z';
      const expiresIso = '2027-01-15T00:00:00.000Z';

      db.insert(users)
        .values({
          id: 'u1',
          username: 'alice',
          usernameLower: 'alice',
          passwordHash: 'hash',
          role: 'admin',
          isActive: true,
          canAccessAllLibraries: true,
          canDownload: true,
          canAccessExplicit: true,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();

      db.insert(sessions)
        .values({
          id: 's1',
          userId: 'u1',
          refreshTokenHash: 'rth1',
          deviceName: 'Pixel 8',
          userAgent: null,
          createdAt: nowIso,
          lastUsedAt: nowIso,
          expiresAt: expiresIso,
        })
        .run();

      const t0 = Date.parse('2026-12-15T01:00:00.000Z');
      expect(recordAndroidClientVersion(db, 's1', 'AudiobookServerAndroid/1.12.10', null, t0)).toBe(
        true
      );

      let row = db.select().from(sessions).where(eq(sessions.id, 's1')).get();
      expect(row?.androidAppVersion).toBe('1.12.10');
      expect(row?.androidAppLastSeenAt).toBe(new Date(t0).toISOString());

      // Throttled within 5 minutes for the same version
      expect(
        recordAndroidClientVersion(db, 's1', 'AudiobookServerAndroid/1.12.10', null, t0 + 60_000)
      ).toBe(false);

      // Immediate write when version changes
      const tUpgrade = t0 + 120_000;
      expect(recordAndroidClientVersion(db, 's1', null, '1.12.13', tUpgrade)).toBe(true);
      row = db.select().from(sessions).where(eq(sessions.id, 's1')).get();
      expect(row?.androidAppVersion).toBe('1.12.13');
      expect(row?.androidAppLastSeenAt).toBe(new Date(tUpgrade).toISOString());

      // Writes again after 5-minute throttle window
      const tLater = tUpgrade + 5 * 60_000 + 1_000;
      expect(recordAndroidClientVersion(db, 's1', null, '1.12.13', tLater)).toBe(true);
      row = db.select().from(sessions).where(eq(sessions.id, 's1')).get();
      expect(row?.androidAppLastSeenAt).toBe(new Date(tLater).toISOString());
    } finally {
      conn.close();
    }
  });
});

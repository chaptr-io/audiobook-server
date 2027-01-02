import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { createConfig } from '../src/config';
import { books, bookSeries, libraries, libraryFolders, series } from '../src/db/schema';
import { createAccountLockoutTracker, getClientIp } from '../src/lib/rate-limit';
import { getRequestOrigin, isRequestSecure, parseTrustProxyEnv } from '../src/lib/request-security';
import { createTestContext, registerUser } from './helpers/test-app';

describe('prod config hardening, proxy trust policy, and account lockout', () => {
  const tempDirs: string[] = [];

  function makeTempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'prod-wave2-'));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('createConfig hardens prod CORS default, empty DATABASE_PATH, strict booleans, TTL bounds, and TRUST_PROXY', () => {
    const dataDir = makeTempDir();

    // Production defaults CORS_ORIGINS to [] (same-origin only), never localhost:5173
    const prod = createConfig({
      NODE_ENV: 'production',
      DATA_DIR: dataDir,
      AUDIOBOOKS_DIR: dataDir,
      DATABASE_PATH: '',
      REFRESH_GRACE_SEC: '',
      ENABLE_ABS_COMPAT: '',
    });
    expect(prod.CORS_ORIGINS).toEqual([]);
    expect(prod.databasePath).toBe(`${dataDir}/audiobooks.sqlite`);
    expect(prod.REFRESH_GRACE_SEC).toBe(60);
    expect(prod.ENABLE_ABS_COMPAT).toBe(true);

    // Trailing slash on CORS_ORIGINS is normalized to canonical origin
    const normalizedCors = createConfig({
      NODE_ENV: 'production',
      DATA_DIR: dataDir,
      AUDIOBOOKS_DIR: dataDir,
      CORS_ORIGINS: 'https://books.example.com/, https://app.example.com:8443/path',
    });
    expect(normalizedCors.CORS_ORIGINS).toEqual([
      'https://books.example.com',
      'https://app.example.com:8443',
    ]);

    // Invalid boolean typos throw instead of silently coercing to false
    expect(() =>
      createConfig({ NODE_ENV: 'test', DATA_DIR: dataDir, ALLOW_REGISTRATION: 'yes' })
    ).toThrow(/Invalid ALLOW_REGISTRATION/);
    expect(() => createConfig({ NODE_ENV: 'test', DATA_DIR: dataDir, TRUST_PROXY: 'yes' })).toThrow(
      /Invalid TRUST_PROXY/
    );

    // TTL upper bounds prevent Date overflow on login/register
    expect(() =>
      createConfig({ NODE_ENV: 'test', DATA_DIR: dataDir, REFRESH_TOKEN_TTL_DAYS: '99999999' })
    ).toThrow();

    // Contradictory COOKIE_SECURE=true + plain HTTP PUBLIC_URL fails fast
    expect(() =>
      createConfig({
        NODE_ENV: 'production',
        DATA_DIR: dataDir,
        AUDIOBOOKS_DIR: dataDir,
        COOKIE_SECURE: 'true',
        PUBLIC_URL: 'http://books.lan:3000',
      })
    ).toThrow(/Contradictory configuration/);
  });

  test('proxy header resolution honors rightmost hop, multi-hop count, CIDR peer trust, CF-Connecting-IP, and PUBLIC_URL', async () => {
    const app = new Hono();
    const policy2 = parseTrustProxyEnv('2');
    const policyCidr = parseTrustProxyEnv('172.16.0.0/12,cloudflare');

    app.get('/probe', (c) => {
      return c.json({
        ip1: getClientIp(c, true),
        ip2: getClientIp(c, policy2),
        ipCidr: getClientIp(c, policyCidr),
        origin1: getRequestOrigin(c, { COOKIE_SECURE: 'auto', TRUST_PROXY: true }),
        origin2: getRequestOrigin(c, {
          COOKIE_SECURE: 'auto',
          TRUST_PROXY: true,
          trustProxyPolicy: policy2,
        }),
        originCookieSecure: getRequestOrigin(c, { COOKIE_SECURE: true, TRUST_PROXY: true }),
        securePublicUrl: isRequestSecure(c, {
          COOKIE_SECURE: 'auto',
          TRUST_PROXY: false,
          PUBLIC_URL: 'https://books.example.com',
        }),
      });
    });

    // Multi-hop: client -> Cloudflare (198.51.100.1) -> Nginx (172.18.0.2) -> API
    const resTrusted = await app.request(
      'http://internal:3000/probe',
      {
        headers: {
          Host: 'internal:3000',
          'X-Forwarded-For': '203.0.113.9, 198.51.100.1',
          'CF-Connecting-IP': '203.0.113.9',
          'X-Forwarded-Proto': 'https, http',
          'X-Forwarded-Host': 'books.example.com, edge.internal',
        },
      },
      { remoteAddress: '172.18.0.2' }
    );
    const bodyTrusted = (await resTrusted.json()) as Record<string, unknown>;
    expect(bodyTrusted.ip1).toBe('198.51.100.1');
    expect(bodyTrusted.ip2).toBe('203.0.113.9');
    expect(bodyTrusted.ipCidr).toBe('203.0.113.9');
    expect(bodyTrusted.origin1).toBe('http://edge.internal');
    expect(bodyTrusted.origin2).toBe('https://books.example.com');
    expect(bodyTrusted.securePublicUrl).toBe(true);

    // Direct caller from untrusted public IP cannot spoof CF-Connecting-IP / XFF when CIDR policy is set
    const resSpoof = await app.request(
      'http://internal:3000/probe',
      {
        headers: {
          Host: 'books.example.com',
          'X-Forwarded-For': '1.2.3.4',
          'CF-Connecting-IP': '1.2.3.4',
        },
      },
      { remoteAddress: '198.51.100.77' }
    );
    const bodySpoof = (await resSpoof.json()) as Record<string, unknown>;
    expect(bodySpoof.ipCidr).toBe('198.51.100.77');
    // TRUST_PROXY=true + COOKIE_SECURE=true without X-Forwarded-Proto yields https://
    expect(bodySpoof.originCookieSecure).toBe('https://books.example.com');
  });

  test('AccountLockoutTracker preserves locked victim entries under key-churn flood', () => {
    const tracker = createAccountLockoutTracker({
      maxFailures: 3,
      baseLockoutMs: 60_000,
      maxKeys: 10,
    });
    const t0 = 1_700_000_000_000;

    // Lock victim account
    tracker.recordFailure('admin', t0);
    tracker.recordFailure('admin', t0 + 1);
    const locked = tracker.recordFailure('admin', t0 + 2);
    expect(locked.locked).toBe(true);

    // Flood 50 nonexistent usernames (5x maxKeys)
    for (let i = 0; i < 50; i++) {
      tracker.recordFailure(`nonexistent-${i}`, t0 + 10 + i);
      if (i % 5 === 0) {
        expect(tracker.check('admin', t0 + 10 + i).locked).toBe(true);
      }
    }

    // Victim must still be locked!
    expect(tracker.check('admin', t0 + 100).locked).toBe(true);
  });

  test('series-collage rejects arbitrary cross-series UUIDs, disabled account returns code=account_disabled, and ABS hides non-admin fullPath', async () => {
    const ctx = createTestContext({ ALLOW_REGISTRATION: 'true' });
    try {
      const admin = (await registerUser(ctx.app, 'admin_w2', 'password1234')).body;
      const regular = (await registerUser(ctx.app, 'user_w2', 'password1234')).body;

      // Seed library + folder + 2 books in different series with covers on disk
      const libId = '11111111-1111-4111-8111-111111111111';
      const folderId = '22222222-2222-4222-8222-222222222222';
      const bookA = '33333333-3333-4333-8333-333333333333';
      const bookB = '44444444-4444-4444-8444-444444444444';
      const seriesA = '55555555-5555-4555-8555-555555555555';
      const seriesB = '66666666-6666-4666-8666-666666666666';
      const now = new Date().toISOString();

      ctx.deps.db
        .insert(libraries)
        .values({ id: libId, name: 'Main', createdAt: now, updatedAt: now })
        .run();
      ctx.deps.db
        .insert(libraryFolders)
        .values({
          id: folderId,
          libraryId: libId,
          fullPath: '/secret/host/audiobooks',
          createdAt: now,
        })
        .run();
      writeFileSync(join(ctx.config.coversDir, 'a.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
      writeFileSync(join(ctx.config.coversDir, 'b.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
      ctx.deps.db
        .insert(books)
        .values([
          {
            id: bookA,
            libraryId: libId,
            folderId,
            title: 'Book A',
            relativePath: 'book-a',
            coverPath: 'a.jpg',
            createdAt: now,
            updatedAt: now,
          },
          {
            id: bookB,
            libraryId: libId,
            folderId,
            title: 'Book B',
            relativePath: 'book-b',
            coverPath: 'b.jpg',
            createdAt: now,
            updatedAt: now,
          },
        ])
        .run();
      ctx.deps.db
        .insert(series)
        .values([
          { id: seriesA, name: 'Series A', nameLower: 'series a', createdAt: now, updatedAt: now },
          { id: seriesB, name: 'Series B', nameLower: 'series b', createdAt: now, updatedAt: now },
        ])
        .run();
      ctx.deps.db
        .insert(bookSeries)
        .values([
          { bookId: bookA, seriesId: seriesA, sequence: '1' },
          { bookId: bookB, seriesId: seriesB, sequence: '1' },
        ])
        .run();

      // Cross-series collage request must be rejected with 400
      const collageRes = await ctx.app.request(
        `/api/books/series-collage?ids=${bookA},${bookB}&size=thumb`,
        { headers: { Authorization: `Bearer ${regular.accessToken}` } }
      );
      expect(collageRes.status).toBe(400);

      // ABS /abs/api/libraries must not leak server filesystem fullPath to non-admin users
      const absLoginRes = await ctx.app.request('/abs/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'user_w2', password: 'password1234' }),
      });
      expect(absLoginRes.status).toBe(200);
      const absUserToken = ((await absLoginRes.json()) as { user: { token: string } }).user.token;
      const absUserLibs = await ctx.app.request('/abs/api/libraries', {
        headers: { Authorization: `Bearer ${absUserToken}` },
      });
      expect(absUserLibs.status).toBe(200);
      const absUserData = (await absUserLibs.json()) as {
        libraries: Array<{ folders: Array<{ fullPath: string }> }>;
      };
      expect(absUserData.libraries[0]?.folders[0]?.fullPath).not.toContain(
        '/secret/host/audiobooks'
      );

      // Disable regular user and verify /api/auth/refresh returns 403 with code="account_disabled"
      const disableRes = await ctx.app.request(`/api/admin/users/${regular.user.id}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${admin.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ isActive: false }),
      });
      expect(disableRes.status).toBe(200);

      // Disabled user login returns 403 with machine-readable code="account_disabled"
      const loginDisabled = await ctx.app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'user_w2', password: 'password1234', setCookies: false }),
      });
      expect(loginDisabled.status).toBe(403);
      const loginBody = (await loginDisabled.json()) as { error: string; code?: string };
      expect(loginBody.code).toBe('account_disabled');

      // Disabling a user also revokes existing sessions so /api/auth/refresh returns 401
      const refreshDisabled = await ctx.app.request('/api/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: regular.refreshToken, setCookies: false }),
      });
      expect(refreshDisabled.status).toBe(401);

      // CORS preflight on /abs/auth/refresh allows X-Refresh-Token
      const preflight = await ctx.app.request('/abs/auth/refresh', {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://abs-client.example',
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'X-Refresh-Token',
        },
      });
      expect(preflight.headers.get('Access-Control-Allow-Headers')).toContain('X-Refresh-Token');
    } finally {
      ctx.cleanup();
    }
  });
});

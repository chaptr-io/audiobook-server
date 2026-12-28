import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';
import type { Context } from 'hono';
import { ssoProviders } from '../src/db/schema';
import { setAllowRegistration, setDisableLocalLogin } from '../src/lib/app-settings';
import { encryptSecret } from '../src/lib/crypto';
import { signAccessToken } from '../src/lib/jwt';
import { getClientIp } from '../src/lib/rate-limit';
import { getRequestOrigin } from '../src/lib/request-security';
import { SSO_CLIENT_SECRET_PURPOSE } from '../src/routes/sso';
import { validateInboxPath } from '../src/services/inbox/scan';
import { resolveRemoteSyncTarget } from '../src/services/user-remote-sync';
import {
  createTestContext,
  extractCookieHeader,
  registerUser,
  type TestContext,
} from './helpers/test-app';

describe('security — batch RBAC, proxy client IP, and ABS login controls', () => {
  let ctx: TestContext;

  beforeEach(() => {
    ctx = createTestContext();
  });

  afterEach(() => {
    ctx.cleanup();
  });

  test('P0: non-admin user receives 403 on POST /api/books/batch/delete/start', async () => {
    setAllowRegistration(ctx.deps.db, true);
    await registerUser(ctx.app, 'adminuser', 'AdminPass123!');
    const regular = await registerUser(ctx.app, 'regularuser', 'UserPass123!');

    const res = await ctx.app.request('/api/books/batch/delete/start', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${regular.body.accessToken}`,
      },
      body: JSON.stringify({
        bookIds: [randomUUID()],
        mode: 'recycle',
      }),
    });

    expect(res.status).toBe(403);
  });

  test('High: non-admin user receives 403 on POST /api/books/batch/refresh-ratings', async () => {
    setAllowRegistration(ctx.deps.db, true);
    await registerUser(ctx.app, 'adminuser', 'AdminPass123!');
    const regular = await registerUser(ctx.app, 'regularuser', 'UserPass123!');

    const res = await ctx.app.request('/api/books/batch/refresh-ratings', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${regular.body.accessToken}`,
      },
      body: JSON.stringify({
        bookIds: [randomUUID()],
      }),
    });

    expect(res.status).toBe(403);
  });

  test('P1: getClientIp ignores spoofed CF-Connecting-IP and leftmost X-Forwarded-For', () => {
    const makeCtx = (headers: Record<string, string>, remoteAddress?: string): Context =>
      ({
        req: {
          header: (name: string) => headers[name.toLowerCase()],
        },
        env: remoteAddress ? { remoteAddress } : undefined,
      }) as unknown as Context;

    // Prefers rightmost X-Forwarded-For hop over spoofed CF-Connecting-IP / X-Real-IP
    const withRealIpAndXff = makeCtx({
      'cf-connecting-ip': '198.51.100.99',
      'x-forwarded-for': '203.0.113.1, 10.0.0.5',
      'x-real-ip': '192.0.2.10',
    });
    expect(getClientIp(withRealIpAndXff, true)).toBe('10.0.0.5');

    // Falls back to X-Real-IP when X-Forwarded-For is absent
    const withRealIpOnly = makeCtx({
      'cf-connecting-ip': '198.51.100.99',
      'x-real-ip': '192.0.2.10',
    });
    expect(getClientIp(withRealIpOnly, true)).toBe('192.0.2.10');

    // Uses rightmost X-Forwarded-For hop when X-Real-IP is absent
    const withXff = makeCtx({
      'cf-connecting-ip': '198.51.100.99',
      'x-forwarded-for': '203.0.113.1, 192.0.2.42',
    });
    expect(getClientIp(withXff, true)).toBe('192.0.2.42');

    // Ignores proxy headers when trustProxy is false and uses remoteAddress
    const direct = makeCtx(
      {
        'x-real-ip': '192.0.2.10',
        'x-forwarded-for': '192.0.2.42',
      },
      '127.0.0.1'
    );
    expect(getClientIp(direct, false)).toBe('127.0.0.1');
    expect(getClientIp(makeCtx({}), false)).toBe('direct');
  });

  test('P1: /abs/login enforces disableLocalLogin for non-admin when SSO is enabled', async () => {
    setAllowRegistration(ctx.deps.db, true);
    await registerUser(ctx.app, 'adminuser', 'AdminPass123!');
    await registerUser(ctx.app, 'regularuser', 'UserPass123!');

    const now = new Date().toISOString();
    ctx.deps.db
      .insert(ssoProviders)
      .values({
        id: randomUUID(),
        slug: 'test-oidc',
        displayName: 'Test OIDC',
        preset: 'generic',
        issuerUrl: 'https://idp.example.com',
        clientId: 'client-id',
        clientSecretEncrypted: encryptSecret(
          'test-client-secret',
          ctx.deps.config.JWT_SECRET,
          SSO_CLIENT_SECRET_PURPOSE
        ),
        scopes: 'openid email profile',
        enabled: true,
        autoRegister: false,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    setDisableLocalLogin(ctx.deps.db, true);

    const userRes = await ctx.app.request('/abs/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'regularuser', password: 'UserPass123!' }),
    });
    expect(userRes.status).toBe(403);

    // Admin can still log in as break-glass
    const adminRes = await ctx.app.request('/abs/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'adminuser', password: 'AdminPass123!' }),
    });
    expect(adminRes.status).toBe(200);
  });

  test('P1: /abs/login enforces IP rate limiting', async () => {
    await registerUser(ctx.app, 'adminuser', 'AdminPass123!');
    for (let i = 0; i < 20; i++) {
      const res = await ctx.app.request('/abs/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'adminuser', password: 'WrongPassword!' }),
      });
      expect(res.status).toBe(401);
    }
    const blocked = await ctx.app.request('/abs/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'adminuser', password: 'AdminPass123!' }),
    });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBeTruthy();
  });

  test('P2: getRequestOrigin honors PUBLIC_URL and rejects malformed X-Forwarded-Host', () => {
    const makeCtx = (headers: Record<string, string>, url = 'http://internal:3000/api/auth/sso') =>
      ({
        req: {
          url,
          header: (name: string) => headers[name.toLowerCase()],
        },
      }) as unknown as Context;

    // PUBLIC_URL takes precedence
    expect(
      getRequestOrigin(makeCtx({ 'x-forwarded-host': 'evil.example.com' }), {
        COOKIE_SECURE: 'auto',
        TRUST_PROXY: true,
        PUBLIC_URL: 'https://books.example.com',
      })
    ).toBe('https://books.example.com');

    // Malformed X-Forwarded-Host is rejected and falls back to Host
    expect(
      getRequestOrigin(
        makeCtx({
          host: 'books.example.com',
          'x-forwarded-proto': 'https',
          'x-forwarded-host': 'evil.com/path@books.example.com',
        }),
        { COOKIE_SECURE: 'auto', TRUST_PROXY: true }
      )
    ).toBe('https://books.example.com');
  });

  test('P2: /abs/* rejects JWT whose sub does not match the session userId', async () => {
    const admin = await registerUser(ctx.app, 'adminuser', 'AdminPass123!');
    const forgedToken = await signAccessToken(
      {
        userId: randomUUID(), // mismatched sub
        sessionId: admin.body.sessionId,
        username: 'adminuser',
        role: 'admin',
      },
      ctx.config.JWT_SECRET,
      300
    );

    const res = await ctx.app.request('/abs/api/authorize', {
      method: 'POST',
      headers: { Authorization: `Bearer ${forgedToken}` },
    });
    expect(res.status).toBe(401);
  });

  test('Medium #8: validateInboxPath blocks DATA_DIR, its parent/children, root, and system dirs', () => {
    const protectedDirs = [ctx.config.DATA_DIR, ctx.config.coversDir, ctx.config.backupsDir];

    expect(validateInboxPath(ctx.deps.db, '/', protectedDirs).valid).toBe(false);
    expect(validateInboxPath(ctx.deps.db, '/etc', protectedDirs).valid).toBe(false);
    expect(validateInboxPath(ctx.deps.db, ctx.config.DATA_DIR, protectedDirs).valid).toBe(false);
    expect(validateInboxPath(ctx.deps.db, ctx.rootDir, protectedDirs).valid).toBe(false);
  });

  test('Medium #2: resolveRemoteSyncTarget returns pinned addresses and rejects loopback', async () => {
    ctx.deps.dnsLookupFn = async () => ['192.168.1.50'];
    const ok = await resolveRemoteSyncTarget(ctx.deps, 'https://nas.home.arpa:3000/api/');
    expect(ok.baseUrl).toBe('https://nas.home.arpa:3000');
    expect(ok.resolvedAddresses).toEqual(['192.168.1.50']);

    ctx.deps.dnsLookupFn = async () => ['127.0.0.1'];
    await expect(resolveRemoteSyncTarget(ctx.deps, 'https://rebind.example.com')).rejects.toThrow();
  });

  test('Medium #4: ABS-issued JWT is rejected on /api/* and /abs/* rejects cookie-only auth', async () => {
    const admin = await registerUser(ctx.app, 'adminuser', 'AdminPass123!');

    const absLoginRes = await ctx.app.request('/abs/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'adminuser', password: 'AdminPass123!' }),
    });
    expect(absLoginRes.status).toBe(200);
    const absLogin = (await absLoginRes.json()) as { user: { token: string } };
    expect(absLogin.user.token).toBeTruthy();

    // ABS JWT works on /abs/api/authorize
    const absAuthRes = await ctx.app.request('/abs/api/authorize', {
      method: 'POST',
      headers: { Authorization: `Bearer ${absLogin.user.token}` },
    });
    expect(absAuthRes.status).toBe(200);

    // ABS JWT is rejected on native /api/*
    const nativeMeRes = await ctx.app.request('/api/auth/me', {
      headers: { Authorization: `Bearer ${absLogin.user.token}` },
    });
    expect(nativeMeRes.status).toBe(401);

    // /abs/* rejects cookie-only auth (CSRF defense-in-depth)
    const absCookieRes = await ctx.app.request('/abs/api/authorize', {
      method: 'POST',
      headers: { Cookie: admin.cookieHeader },
    });
    expect(absCookieRes.status).toBe(401);
  });

  test('Medium #3: CSRF middleware blocks cross-site/same-site/missing-origin cookie mutations and allows same-origin or Bearer', async () => {
    const admin = await registerUser(ctx.app, 'adminuser', 'AdminPass123!');

    // Missing Origin and Sec-Fetch-Site with auth cookie -> 403
    const missingOriginRes = await ctx.app.request('/api/auth/logout', {
      method: 'POST',
      headers: { Cookie: admin.cookieHeader },
    });
    expect(missingOriginRes.status).toBe(403);

    // Cross-site cookie mutation -> 403
    const crossSiteRes = await ctx.app.request('/api/auth/logout', {
      method: 'POST',
      headers: {
        Cookie: admin.cookieHeader,
        Origin: 'https://evil.example.com',
        'Sec-Fetch-Site': 'cross-site',
      },
    });
    expect(crossSiteRes.status).toBe(403);

    // Sibling subdomain (same-site) not in CORS_ORIGINS -> 403
    const siblingRes = await ctx.app.request('/api/auth/logout', {
      method: 'POST',
      headers: {
        Cookie: admin.cookieHeader,
        Origin: 'https://other.localhost',
        'Sec-Fetch-Site': 'same-site',
      },
    });
    expect(siblingRes.status).toBe(403);

    // Bearer-authenticated mutation without Origin -> allowed (not blocked by CSRF)
    const bearerRes = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ playbackSpeed: 1.25 }),
    });
    expect(bearerRes.status).toBe(200);

    // Same-origin cookie mutation -> allowed
    const sameOriginRes = await ctx.app.request('/api/auth/logout', {
      method: 'POST',
      headers: {
        Cookie: admin.cookieHeader,
        Origin: 'http://localhost',
        'Sec-Fetch-Site': 'same-origin',
      },
    });
    expect(sameOriginRes.status).toBe(200);
  });

  test('Medium #5: cookie-mode login, register, and cookie refresh omit raw tokens from JSON', async () => {
    const regRes = await ctx.app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'cookieuser',
        password: 'Password123!',
        setCookies: true,
      }),
    });
    expect(regRes.status).toBe(201);
    const regBody = (await regRes.json()) as Record<string, unknown>;
    expect(regBody.accessToken).toBeUndefined();
    expect(regBody.refreshToken).toBeUndefined();
    const cookies = extractCookieHeader(regRes);
    expect(cookies).toContain('access_token=');
    expect(cookies).toContain('refresh_token=');

    // Cookie-authenticated refresh never returns raw tokens in JSON
    const refreshRes = await ctx.app.request('/api/auth/refresh', {
      method: 'POST',
      headers: {
        Cookie: cookies,
        Origin: 'http://localhost',
        'Sec-Fetch-Site': 'same-origin',
      },
    });
    expect(refreshRes.status).toBe(200);
    const refreshBody = (await refreshRes.json()) as Record<string, unknown>;
    expect(refreshBody.accessToken).toBeUndefined();
    expect(refreshBody.refreshToken).toBeUndefined();

    // Bearer-mode login (setCookies: false) still returns tokens for native/API clients
    const nativeLoginRes = await ctx.app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'cookieuser',
        password: 'Password123!',
        setCookies: false,
      }),
    });
    expect(nativeLoginRes.status).toBe(200);
    const nativeBody = (await nativeLoginRes.json()) as Record<string, unknown>;
    expect(typeof nativeBody.accessToken).toBe('string');
    expect(typeof nativeBody.refreshToken).toBe('string');
  });

  test('Medium #7: raw application/gzip backup upload validates filename and rejects invalid extensions', async () => {
    const admin = await registerUser(ctx.app, 'adminuser', 'AdminPass123!');

    const badExtRes = await ctx.app.request('/api/admin/backups/restore-upload/start', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/gzip',
        'X-Backup-Filename': 'not-a-backup.zip',
      },
      body: new Uint8Array([1, 2, 3]),
    });
    expect(badExtRes.status).toBe(400);
  });
});

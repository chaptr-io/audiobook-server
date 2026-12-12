import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';
import type { Context } from 'hono';
import { ssoProviders } from '../src/db/schema';
import { setAllowRegistration, setDisableLocalLogin } from '../src/lib/app-settings';
import { signAccessToken } from '../src/lib/jwt';
import { getClientIp } from '../src/lib/rate-limit';
import { getRequestOrigin } from '../src/lib/request-security';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('Audit P0/P1 security regressions', () => {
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

  test('P1: getClientIp ignores spoofed CF-Connecting-IP and leftmost X-Forwarded-For', () => {
    const makeCtx = (headers: Record<string, string>, remoteAddress?: string): Context =>
      ({
        req: {
          header: (name: string) => headers[name.toLowerCase()],
        },
        env: remoteAddress ? { remoteAddress } : undefined,
      }) as unknown as Context;

    // Prefers X-Real-IP over spoofed CF-Connecting-IP / X-Forwarded-For
    const withRealIp = makeCtx({
      'cf-connecting-ip': '198.51.100.99',
      'x-forwarded-for': '203.0.113.1, 10.0.0.5',
      'x-real-ip': '192.0.2.10',
    });
    expect(getClientIp(withRealIp, true)).toBe('192.0.2.10');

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
        clientSecretEncrypted: 'encrypted-secret',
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
});

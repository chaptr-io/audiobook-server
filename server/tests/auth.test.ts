import { afterEach, describe, expect, it } from 'bun:test';
import { eq } from 'drizzle-orm';
import { createConfig } from '../src/config';
import { sessions } from '../src/db/schema';
import {
  createTestContext,
  extractCookieHeader,
  registerUser,
  type TestContext,
} from './helpers/test-app';

describe('Multi-device Auth & Sessions', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('defaults ALLOW_REGISTRATION to false when unset', () => {
    const config = createConfig({
      NODE_ENV: 'test',
      JWT_SECRET: 'test-jwt-secret-that-is-plenty-long-123456',
    });
    expect(config.ALLOW_REGISTRATION).toBe(false);
  });

  it('promotes first registered user to admin and enforces ALLOW_REGISTRATION', async () => {
    ctx = createTestContext({ ALLOW_REGISTRATION: 'false' });

    // First user always succeeds even with ALLOW_REGISTRATION=false and becomes admin
    const first = await registerUser(ctx.app, 'Alice', 'secretpass123', 'Web Chrome');
    expect(first.res.status).toBe(201);
    expect(first.body.user.role).toBe('admin');

    // Second user is blocked when ALLOW_REGISTRATION=false
    const second = await registerUser(ctx.app, 'Bob', 'secretpass123');
    expect(second.res.status).toBe(403);
  });

  it('registers subsequent users as regular users when ALLOW_REGISTRATION=true', async () => {
    ctx = createTestContext({ ALLOW_REGISTRATION: 'true' });

    const admin = await registerUser(ctx.app, 'admin_user');
    expect(admin.body.user.role).toBe('admin');

    const regular = await registerUser(ctx.app, 'listener1');
    expect(regular.res.status).toBe(201);
    expect(regular.body.user.role).toBe('user');

    // Duplicate username (case-insensitive) returns 409
    const dup = await registerUser(ctx.app, 'LISTENER1');
    expect(dup.res.status).toBe(409);
  });

  it('supports concurrent Web (HttpOnly cookie) and Phone (Bearer) sessions seamlessly', async () => {
    ctx = createTestContext();

    // 1. Web login via register -> gets HttpOnly cookies
    const web = await registerUser(ctx.app, 'commuter', 'password1234', 'Desktop Browser');
    expect(web.res.status).toBe(201);
    expect(web.cookieHeader).toContain('access_token=');
    expect(web.cookieHeader).toContain('refresh_token=');

    // 2. Phone login for the same user -> uses Bearer token only
    const phoneRes = await ctx.app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'commuter',
        password: 'password1234',
        deviceName: 'iPhone 16',
        setCookies: false,
      }),
    });
    expect(phoneRes.status).toBe(200);
    const phone = (await phoneRes.json()) as {
      accessToken: string;
      refreshToken: string;
      sessionId: string;
    };
    expect(phone.sessionId).not.toBe(web.body.sessionId);

    // 3. Both Web (cookie only) and Phone (Bearer only) authenticate simultaneously
    const webMe = await ctx.app.request('/api/auth/me', {
      headers: { Cookie: web.cookieHeader },
    });
    expect(webMe.status).toBe(200);
    expect(((await webMe.json()) as { sessionId: string }).sessionId).toBe(web.body.sessionId);

    const phoneMe = await ctx.app.request('/api/auth/me', {
      headers: { Authorization: `Bearer ${phone.accessToken}` },
    });
    expect(phoneMe.status).toBe(200);
    expect(((await phoneMe.json()) as { sessionId: string }).sessionId).toBe(phone.sessionId);

    // 4. Active sessions lists both devices
    const sessionsRes = await ctx.app.request('/api/auth/sessions', {
      headers: { Authorization: `Bearer ${phone.accessToken}` },
    });
    expect(sessionsRes.status).toBe(200);
    const sessionsJson = (await sessionsRes.json()) as {
      sessions: Array<{ id: string; deviceName: string | null; isCurrent: boolean }>;
    };
    expect(sessionsJson.sessions).toHaveLength(2);
    expect(sessionsJson.sessions.find((s) => s.id === phone.sessionId)?.isCurrent).toBe(true);
    expect(sessionsJson.sessions.find((s) => s.id === web.body.sessionId)?.isCurrent).toBe(false);

    // 5. Logging out Phone revokes ONLY Phone; Web stays logged in!
    const logoutPhone = await ctx.app.request('/api/auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${phone.accessToken}` },
    });
    expect(logoutPhone.status).toBe(200);

    const phoneMeAfter = await ctx.app.request('/api/auth/me', {
      headers: { Authorization: `Bearer ${phone.accessToken}` },
    });
    expect(phoneMeAfter.status).toBe(401);

    const webMeAfter = await ctx.app.request('/api/auth/me', {
      headers: { Cookie: web.cookieHeader },
    });
    expect(webMeAfter.status).toBe(200);
  });

  it('rotates refresh tokens with mobile-safe grace window and revokes on post-grace reuse', async () => {
    ctx = createTestContext({ REFRESH_GRACE_SEC: '20' });

    const reg = await registerUser(ctx.app, 'mobileuser', 'password1234', 'Android Phone');
    const tokenA = reg.body.refreshToken;

    // 1. First refresh rotates tokenA -> tokenB
    const r1 = await ctx.app.request('/api/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: tokenA, setCookies: false }),
    });
    expect(r1.status).toBe(200);
    const b1 = (await r1.json()) as { accessToken: string; refreshToken: string };
    expect(b1.refreshToken).not.toBe(tokenA);

    // 2. Concurrent / retried refresh with tokenA within grace window returns identical tokenB!
    const r2 = await ctx.app.request('/api/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: tokenA, setCookies: false }),
    });
    expect(r2.status).toBe(200);
    const b2 = (await r2.json()) as { accessToken: string; refreshToken: string };
    expect(b2.refreshToken).toBe(b1.refreshToken);
    expect(b2.accessToken).toBe(b1.accessToken);

    // 3. Expire the grace window in DB and retry tokenA -> reuse detected -> session revoked!
    const pastIso = new Date(Date.now() - 5000).toISOString();
    ctx.deps.db
      .update(sessions)
      .set({ prevTokenGraceUntil: pastIso })
      .where(eq(sessions.id, reg.body.sessionId))
      .run();

    const r3 = await ctx.app.request('/api/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: tokenA, setCookies: false }),
    });
    expect(r3.status).toBe(401);

    // Access token & tokenB for that compromised session are now immediately invalid
    const meAfterReuse = await ctx.app.request('/api/auth/me', {
      headers: { Authorization: `Bearer ${b1.accessToken}` },
    });
    expect(meAfterReuse.status).toBe(401);
  });

  it('does not rotate or invalidate refresh token when the client request is already aborted', async () => {
    ctx = createTestContext({ REFRESH_GRACE_SEC: '60' });

    const reg = await registerUser(ctx.app, 'aborteduser', 'password1234', 'Browser');
    const tokenA = reg.body.refreshToken;

    const controller = new AbortController();
    controller.abort();

    const abortedReq = new Request('http://localhost/api/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: tokenA, setCookies: false }),
      signal: controller.signal,
    });
    const abortedRes = await ctx.app.fetch(abortedReq);
    expect(abortedRes.status).toBe(499);

    // Token A must still be active and untouched (not rotated into prevRefreshTokenHash)
    const retryRes = await ctx.app.request('/api/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: tokenA, setCookies: false }),
    });
    expect(retryRes.status).toBe(200);
    const retryBody = (await retryRes.json()) as { accessToken: string; refreshToken: string };
    expect(retryBody.refreshToken).not.toBe(tokenA);
  });

  it('refreshes via HttpOnly cookie for web clients and allows revoking another device session', async () => {
    ctx = createTestContext();

    const web = await registerUser(ctx.app, 'alice', 'password1234', 'Firefox');
    const refreshRes = await ctx.app.request('/api/auth/refresh', {
      method: 'POST',
      headers: { Cookie: web.cookieHeader, Origin: 'http://localhost' },
    });
    expect(refreshRes.status).toBe(200);
    const refreshedCookies = extractCookieHeader(refreshRes);
    expect(refreshedCookies).toContain('access_token=');

    const phoneRes = await ctx.app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'alice',
        password: 'password1234',
        deviceName: 'Lost Phone',
        setCookies: false,
      }),
    });
    const phone = (await phoneRes.json()) as { accessToken: string; sessionId: string };

    // Revoke the lost phone from Web session
    const revokeRes = await ctx.app.request(`/api/auth/sessions/${phone.sessionId}`, {
      method: 'DELETE',
      headers: { Cookie: refreshedCookies, Origin: 'http://localhost' },
    });
    expect(revokeRes.status).toBe(200);

    const lostPhoneMe = await ctx.app.request('/api/auth/me', {
      headers: { Authorization: `Bearer ${phone.accessToken}` },
    });
    expect(lostPhoneMe.status).toBe(401);
  });

  it('requires authentication and validates current/new password on change-password', async () => {
    ctx = createTestContext();

    // Unauthenticated -> 401
    const unauthRes = await ctx.app.request('/api/auth/change-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        currentPassword: 'password1234',
        newPassword: 'newpassword1234',
      }),
    });
    expect(unauthRes.status).toBe(401);

    const user = await registerUser(ctx.app, 'alice', 'password1234', 'Desktop');

    // Wrong current password -> 400
    const wrongCurrent = await ctx.app.request('/api/auth/change-password', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: user.cookieHeader,
        Origin: 'http://localhost',
      },
      body: JSON.stringify({
        currentPassword: 'wrongpassword',
        newPassword: 'newpassword1234',
      }),
    });
    expect(wrongCurrent.status).toBe(400);

    // Too-short new password -> 400
    const tooShort = await ctx.app.request('/api/auth/change-password', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.body.accessToken}`,
      },
      body: JSON.stringify({
        currentPassword: 'password1234',
        newPassword: 'short',
      }),
    });
    expect(tooShort.status).toBe(400);

    // Same as current password -> 400
    const samePass = await ctx.app.request('/api/auth/change-password', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.body.accessToken}`,
      },
      body: JSON.stringify({
        currentPassword: 'password1234',
        newPassword: 'password1234',
      }),
    });
    expect(samePass.status).toBe(400);
  });

  it('changes password, keeps current session active, and revokes all other device sessions', async () => {
    ctx = createTestContext();

    const web = await registerUser(ctx.app, 'alice', 'password1234', 'Web Browser');

    const phoneRes = await ctx.app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'alice',
        password: 'password1234',
        deviceName: 'iPhone',
        setCookies: false,
      }),
    });
    expect(phoneRes.status).toBe(200);
    const phone = (await phoneRes.json()) as {
      accessToken: string;
      refreshToken: string;
      sessionId: string;
    };

    // Change password from Web session
    const changeRes = await ctx.app.request('/api/auth/change-password', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: web.cookieHeader,
        Origin: 'http://localhost',
      },
      body: JSON.stringify({
        currentPassword: 'password1234',
        newPassword: 'updated-password-99',
      }),
    });
    expect(changeRes.status).toBe(200);
    const changeBody = (await changeRes.json()) as { ok: boolean; revokedOtherSessions: number };
    expect(changeBody).toEqual({ ok: true, revokedOtherSessions: 1 });

    // Current Web session remains active
    const webMe = await ctx.app.request('/api/auth/me', {
      headers: { Cookie: web.cookieHeader },
    });
    expect(webMe.status).toBe(200);

    // Phone session is immediately revoked (both access and refresh fail)
    const phoneMe = await ctx.app.request('/api/auth/me', {
      headers: { Authorization: `Bearer ${phone.accessToken}` },
    });
    expect(phoneMe.status).toBe(401);

    const phoneRefresh = await ctx.app.request('/api/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: phone.refreshToken, setCookies: false }),
    });
    expect(phoneRefresh.status).toBe(401);

    // Old password is rejected on login; new password succeeds
    const oldLogin = await ctx.app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 'password1234', setCookies: false }),
    });
    expect(oldLogin.status).toBe(401);

    const newLogin = await ctx.app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'alice',
        password: 'updated-password-99',
        deviceName: 'iPad',
        setCookies: false,
      }),
    });
    expect(newLogin.status).toBe(200);
  });

  it('allows admins to toggle user registration at runtime and exposes public auth status', async () => {
    ctx = createTestContext({ ALLOW_REGISTRATION: 'false' });

    // Before any users exist, initial setup is true and registration is open even when env default is false
    const statusBefore = await ctx.app.request('/api/auth/status');
    expect(statusBefore.status).toBe(200);
    expect(await statusBefore.json()).toEqual({
      registrationOpen: true,
      isInitialSetup: true,
      localLoginEnabled: true,
      ssoProviders: [],
    });

    // First user becomes admin
    const admin = await registerUser(ctx.app, 'admin_toggle', 'secretpass123');
    expect(admin.res.status).toBe(201);
    expect(admin.body.user.role).toBe('admin');

    // Now initial setup is false and registration reflects ALLOW_REGISTRATION=false
    const statusAfterFirst = await ctx.app.request('/api/auth/status');
    expect(statusAfterFirst.status).toBe(200);
    expect(await statusAfterFirst.json()).toEqual({
      registrationOpen: false,
      isInitialSetup: false,
      localLoginEnabled: true,
      ssoProviders: [],
    });

    // Unauthenticated access to admin settings returns 401
    const unauthSettings = await ctx.app.request('/api/admin/settings');
    expect(unauthSettings.status).toBe(401);

    // Admin reads current settings (default from env = false)
    const getInitial = await ctx.app.request('/api/admin/settings', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(getInitial.status).toBe(200);
    expect(await getInitial.json()).toMatchObject({ allowRegistration: false });

    // Admin enables registration at runtime
    const enableRes = await ctx.app.request('/api/admin/settings', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${admin.body.accessToken}`,
      },
      body: JSON.stringify({ allowRegistration: true }),
    });
    expect(enableRes.status).toBe(200);
    expect(await enableRes.json()).toMatchObject({ allowRegistration: true });

    // Public auth status now reports registrationOpen: true
    const statusEnabled = await ctx.app.request('/api/auth/status');
    expect(statusEnabled.status).toBe(200);
    expect(await statusEnabled.json()).toEqual({
      registrationOpen: true,
      isInitialSetup: false,
      localLoginEnabled: true,
      ssoProviders: [],
    });

    // New user can now register
    const listener = await registerUser(ctx.app, 'listener_toggle', 'secretpass123');
    expect(listener.res.status).toBe(201);
    expect(listener.body.user.role).toBe('user');

    // Non-admin user cannot view or change admin settings
    const userGetSettings = await ctx.app.request('/api/admin/settings', {
      headers: { Authorization: `Bearer ${listener.body.accessToken}` },
    });
    expect(userGetSettings.status).toBe(403);

    const userPatchSettings = await ctx.app.request('/api/admin/settings', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${listener.body.accessToken}`,
      },
      body: JSON.stringify({ allowRegistration: false }),
    });
    expect(userPatchSettings.status).toBe(403);

    // Admin disables registration at runtime
    const disableRes = await ctx.app.request('/api/admin/settings', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${admin.body.accessToken}`,
      },
      body: JSON.stringify({ allowRegistration: false }),
    });
    expect(disableRes.status).toBe(200);
    expect(await disableRes.json()).toMatchObject({ allowRegistration: false });

    // Public status reflects closed registration and new registration is blocked with 403
    const statusDisabled = await ctx.app.request('/api/auth/status');
    expect(statusDisabled.status).toBe(200);
    expect(await statusDisabled.json()).toEqual({
      registrationOpen: false,
      isInitialSetup: false,
      localLoginEnabled: true,
      ssoProviders: [],
    });

    const blocked = await registerUser(ctx.app, 'blocked_user', 'secretpass123');
    expect(blocked.res.status).toBe(403);
  });

  it('lists active device sessions sorted by lastUsedAt descending (most recently active first)', async () => {
    ctx = createTestContext();

    const first = await registerUser(ctx.app, 'sorter', 'password1234', 'Oldest Device');
    const secondLogin = await ctx.app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'sorter',
        password: 'password1234',
        deviceName: 'Middle Device',
        setCookies: false,
      }),
    });
    expect(secondLogin.status).toBe(200);
    const second = (await secondLogin.json()) as { accessToken: string; sessionId: string };

    const thirdLogin = await ctx.app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'sorter',
        password: 'password1234',
        deviceName: 'Newest Created Device',
        setCookies: false,
      }),
    });
    expect(thirdLogin.status).toBe(200);
    const third = (await thirdLogin.json()) as { accessToken: string; sessionId: string };

    // Assign explicit timestamps so the oldest-created session has the most recent lastUsedAt
    ctx.deps.db
      .update(sessions)
      .set({ createdAt: '2026-01-01T00:00:00.000Z', lastUsedAt: '2026-01-05T12:00:00.000Z' })
      .where(eq(sessions.id, first.body.sessionId))
      .run();
    ctx.deps.db
      .update(sessions)
      .set({ createdAt: '2026-01-02T00:00:00.000Z', lastUsedAt: '2026-01-03T12:00:00.000Z' })
      .where(eq(sessions.id, second.sessionId))
      .run();
    ctx.deps.db
      .update(sessions)
      .set({ createdAt: '2026-01-04T00:00:00.000Z', lastUsedAt: '2026-01-04T12:00:00.000Z' })
      .where(eq(sessions.id, third.sessionId))
      .run();

    const listRes = await ctx.app.request('/api/auth/sessions', {
      headers: { Authorization: `Bearer ${third.accessToken}` },
    });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      sessions: Array<{ id: string; deviceName: string | null; lastUsedAt: string }>;
    };
    expect(listBody.sessions.map((s) => s.id)).toEqual([
      first.body.sessionId,
      third.sessionId,
      second.sessionId,
    ]);
  });

  it('returns identical rotated tokens on concurrent refresh requests and invalidates authCache on reuse revocation', async () => {
    ctx = createTestContext();
    const reg = await registerUser(ctx.app, 'concurrentuser');

    // Concurrent refresh with the same refresh token must return identical tokens
    const [r1, r2] = await Promise.all([
      ctx.app.request('/api/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: reg.body.refreshToken, setCookies: false }),
      }),
      ctx.app.request('/api/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: reg.body.refreshToken, setCookies: false }),
      }),
    ]);

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    const b1 = (await r1.json()) as { accessToken: string; refreshToken: string };
    const b2 = (await r2.json()) as { accessToken: string; refreshToken: string };
    expect(b1.refreshToken).toBe(b2.refreshToken);
    expect(b1.accessToken).toBe(b2.accessToken);

    // Populate authCache with the valid access token
    const meBefore = await ctx.app.request('/api/auth/me', {
      headers: { Authorization: `Bearer ${b1.accessToken}` },
    });
    expect(meBefore.status).toBe(200);

    // Expire the grace window in DB and replay the old refresh token -> triggers reuse revocation
    ctx.deps.sqlite
      .prepare('UPDATE sessions SET prev_token_grace_until = ? WHERE id = ?')
      .run('2020-01-01T00:00:00.000Z', reg.body.sessionId);

    const reuseRes = await ctx.app.request('/api/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: reg.body.refreshToken, setCookies: false }),
    });
    expect(reuseRes.status).toBe(401);

    // Access token must be rejected immediately (not served from stale authCache)
    const meAfter = await ctx.app.request('/api/auth/me', {
      headers: { Authorization: `Bearer ${b1.accessToken}` },
    });
    expect(meAfter.status).toBe(401);
  });

  it('invalidates authCache on refresh-only logout and scopes ab_saved_accounts cookie to /api/auth', async () => {
    ctx = createTestContext();
    const regRes = await ctx.app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'cookieuser',
        password: 'password1234',
        deviceName: 'Web Browser',
        setCookies: true,
        includeTokens: true,
      }),
    });
    expect(regRes.status).toBe(201);
    const setCookies = regRes.headers.getSetCookie?.() ?? [regRes.headers.get('set-cookie') ?? ''];
    const jarCookie = setCookies.find(
      (c) => c.startsWith('ab_saved_accounts=') && !c.includes('Max-Age=0')
    );
    expect(jarCookie).toBeTruthy();
    expect(jarCookie).toContain('Path=/api/auth');

    const regBody = (await regRes.json()) as { accessToken: string; refreshToken: string };

    // Populate the 5s authCache
    const meBefore = await ctx.app.request('/api/auth/me', {
      headers: { Authorization: `Bearer ${regBody.accessToken}` },
    });
    expect(meBefore.status).toBe(200);

    // Logout using only the refresh token (no Authorization header / access cookie)
    const logoutRes = await ctx.app.request('/api/auth/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: regBody.refreshToken }),
    });
    expect(logoutRes.status).toBe(200);

    // Cached access token must be invalidated immediately
    const meAfter = await ctx.app.request('/api/auth/me', {
      headers: { Authorization: `Bearer ${regBody.accessToken}` },
    });
    expect(meAfter.status).toBe(401);
  });
});

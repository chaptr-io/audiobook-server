import { afterEach, describe, expect, it } from 'bun:test';
import { createHash, randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import {
  authors,
  bookAuthors,
  bookmarks,
  bookNarrators,
  bookSeries,
  books,
  collectionBooks,
  collections,
  libraries,
  libraryFolders,
  listeningSessions,
  narrators,
  progress,
  series,
  sessions,
  trackedBooks,
  userBookRatings,
  users,
} from '../src/db/schema';
import { clearOidcCaches, type FetchLike } from '../src/lib/oidc';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

const activeContexts: TestContext[] = [];

function trackCtx(ctx: TestContext): TestContext {
  activeContexts.push(ctx);
  return ctx;
}

/**
 * Mounts the full createApp() pipeline with a mocked fetchFn.
 * createSsoRoutes / createAdminSsoRoutes currently capture their default `fetch`
 * parameter at mount time instead of reading `deps.fetchFn`, so we bind globalThis.fetch
 * strictly for synchronous createTestContext() construction and restore it immediately
 * in finally (while also assigning ctx.deps.fetchFn).
 */
function createAppWithMockedFetch(
  mockFetch: FetchLike,
  envOverrides: Record<string, string> = {}
): TestContext {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockFetch as typeof fetch;
  try {
    const ctx = createTestContext(envOverrides);
    ctx.deps.fetchFn = mockFetch;
    return trackCtx(ctx);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

afterEach(() => {
  clearOidcCaches();
  while (activeContexts.length > 0) {
    activeContexts.pop()?.cleanup();
  }
});

/**
 * Parses Set-Cookie headers into a map of live (non-deleted) cookie values,
 * ignoring Max-Age=0 deletion headers (such as the legacy Path=/ ab_saved_accounts clear).
 */
function extractLiveCookies(res: Response): Record<string, string> {
  const result: Record<string, string> = {};
  const setCookies = res.headers.getSetCookie?.() ?? [];
  for (const raw of setCookies) {
    const segments = raw.split(';').map((s) => s.trim());
    const pair = segments[0] ?? '';
    const eqIdx = pair.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = pair.slice(0, eqIdx);
    const value = pair.slice(eqIdx + 1);
    const isDelete = segments.some((s) => /^max-age=0$/i.test(s)) || value.length === 0;
    if (isDelete) {
      continue;
    }
    result[name] = value;
  }
  return result;
}

function serializeCookies(cookies: Record<string, string>): string {
  return Object.entries(cookies)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function getSetCookieHeaders(res: Response): string[] {
  return res.headers.getSetCookie?.() ?? [];
}

async function createMockIdp(options?: { issuer?: string; includeUserInfoEndpoint?: boolean }) {
  const issuer = options?.issuer ?? 'https://idp.boundary.test';
  const includeUserInfoEndpoint = options?.includeUserInfoEndpoint ?? true;

  const keyPair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  );
  const publicJwk = (await crypto.subtle.exportKey('jwk', keyPair.publicKey)) as JsonWebKey & {
    kid?: string;
    alg?: string;
    use?: string;
  };
  publicJwk.kid = 'boundary-idp-key-1';
  publicJwk.alg = 'RS256';
  publicJwk.use = 'sig';

  let nextIdTokenClaims: Record<string, unknown> = {
    sub: 'idp-sub-default',
    email: 'default@example.com',
    email_verified: true,
    preferred_username: 'defaultuser',
    groups: ['listeners'],
  };
  let nextUserInfo: Record<string, unknown> | null = null;
  let capturedNonce = '';
  let lastTokenRequestForm: URLSearchParams | null = null;
  let userInfoCallCount = 0;
  let lastUserInfoAuthHeader: string | null = null;
  const expectedAccessToken = 'mock-idp-access-token';

  const signIdToken = async (nonce: string) => {
    const nowSec = Math.floor(Date.now() / 1000);
    const header = Buffer.from(
      JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'boundary-idp-key-1' })
    ).toString('base64url');
    const body = Buffer.from(
      JSON.stringify({
        iss: issuer,
        aud: 'boundary-client-id',
        exp: nowSec + 300,
        nonce,
        ...nextIdTokenClaims,
      })
    ).toString('base64url');
    const signingInput = `${header}.${body}`;
    const sigBuf = await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      keyPair.privateKey,
      new TextEncoder().encode(signingInput)
    );
    return `${signingInput}.${Buffer.from(sigBuf).toString('base64url')}`;
  };

  const fetchFn: FetchLike = async (input, init) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    if (url === `${issuer}/.well-known/openid-configuration`) {
      return new Response(
        JSON.stringify({
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/jwks`,
          ...(includeUserInfoEndpoint ? { userinfo_endpoint: `${issuer}/userinfo` } : {}),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url === `${issuer}/jwks`) {
      return new Response(JSON.stringify({ keys: [publicJwk] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (url === `${issuer}/token`) {
      const rawBody = typeof init?.body === 'string' ? init.body : '';
      lastTokenRequestForm = new URLSearchParams(rawBody);
      const idToken = await signIdToken(capturedNonce);
      return new Response(
        JSON.stringify({
          id_token: idToken,
          access_token: expectedAccessToken,
          token_type: 'Bearer',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url === `${issuer}/userinfo`) {
      userInfoCallCount += 1;
      const hdrs = new Headers(init?.headers);
      lastUserInfoAuthHeader = hdrs.get('authorization');
      if (lastUserInfoAuthHeader !== `Bearer ${expectedAccessToken}`) {
        return new Response('Unauthorized', { status: 401 });
      }
      if (!nextUserInfo) {
        return new Response('Not Found', { status: 404 });
      }
      return new Response(JSON.stringify(nextUserInfo), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return new Response('Not Found', { status: 404 });
  };

  return {
    issuer,
    fetchFn,
    expectedAccessToken,
    setNextIdTokenClaims(claims: Record<string, unknown>) {
      nextIdTokenClaims = claims;
    },
    setNextUserInfo(info: Record<string, unknown> | null) {
      nextUserInfo = info;
    },
    setCapturedNonce(nonce: string) {
      capturedNonce = nonce;
    },
    getLastTokenRequestForm: () => lastTokenRequestForm,
    getUserInfoCallCount: () => userInfoCallCount,
    getLastUserInfoAuthHeader: () => lastUserInfoAuthHeader,
  };
}

async function runMountedSsoFlow(
  app: TestContext['app'],
  idp: Awaited<ReturnType<typeof createMockIdp>>,
  slug: string,
  options?: {
    client?: 'web' | 'android';
    deviceName?: string;
    codeChallenge?: string;
    baseUrl?: string;
    extraHeaders?: Record<string, string>;
  }
) {
  const baseUrl = options?.baseUrl ?? 'http://localhost';
  const params = new URLSearchParams();
  if (options?.client) params.set('client', options.client);
  if (options?.deviceName) params.set('deviceName', options.deviceName);
  if (options?.codeChallenge) {
    params.set('code_challenge', options.codeChallenge);
    params.set('code_challenge_method', 'S256');
  }
  const qs = params.toString();
  const startUrl = `${baseUrl}/api/auth/sso/${encodeURIComponent(slug)}/start${qs ? `?${qs}` : ''}`;
  const startRes = await app.request(startUrl, {
    headers: options?.extraHeaders,
  });
  expect(startRes.status).toBe(302);
  const authUrl = new URL(startRes.headers.get('location')!);
  const state = authUrl.searchParams.get('state')!;
  const nonce = authUrl.searchParams.get('nonce')!;
  idp.setCapturedNonce(nonce);

  const csrfCookies = extractLiveCookies(startRes);
  const callbackUrl = `${baseUrl}/api/auth/sso/${encodeURIComponent(slug)}/callback?code=auth-code-123&state=${encodeURIComponent(state)}`;
  const callbackRes = await app.request(callbackUrl, {
    headers: {
      ...options?.extraHeaders,
      Cookie: serializeCookies(csrfCookies),
    },
  });
  return { startRes, authUrl, callbackRes };
}

describe('Saved accounts cookie jar (ab_saved_accounts) and CSRF boundaries', () => {
  it('switches saved accounts via POST /api/auth/refresh { userId } without leaking raw tokens', async () => {
    const ctx = trackCtx(createTestContext());

    // Register user A (cookie mode)
    const regA = await ctx.app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'acct_alpha',
        password: 'password1234',
        deviceName: 'Browser',
        setCookies: true,
      }),
    });
    expect(regA.status).toBe(201);
    const bodyA = (await regA.json()) as {
      user: { id: string; username: string };
      sessionId: string;
    };
    const cookiesA = extractLiveCookies(regA);
    expect(cookiesA.ab_saved_accounts).toBeTruthy();

    // Register user B passing existing ab_saved_accounts jar so both accounts live in the jar
    const regB = await ctx.app.request('/api/auth/register', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `ab_saved_accounts=${cookiesA.ab_saved_accounts}`,
        Origin: 'http://localhost',
      },
      body: JSON.stringify({
        username: 'acct_beta',
        password: 'password1234',
        deviceName: 'Browser',
        setCookies: true,
      }),
    });
    expect(regB.status).toBe(201);
    const bodyB = (await regB.json()) as {
      user: { id: string; username: string };
      sessionId: string;
    };
    const cookiesB = extractLiveCookies(regB);
    expect(cookiesB.ab_saved_accounts).toBeTruthy();

    // Active cookie session is currently user B
    const meBefore = await ctx.app.request('/api/auth/me', {
      headers: { Cookie: serializeCookies(cookiesB) },
    });
    expect(meBefore.status).toBe(200);
    expect(((await meBefore.json()) as { user: { id: string } }).user.id).toBe(bodyB.user.id);

    // Switch to user A via POST /api/auth/refresh { userId }
    const switchToA = await ctx.app.request('/api/auth/refresh', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: serializeCookies(cookiesB),
        Origin: 'http://localhost',
      },
      body: JSON.stringify({ userId: bodyA.user.id }),
    });
    expect(switchToA.status).toBe(200);
    const switchABody = (await switchToA.json()) as Record<string, unknown> & {
      user: { id: string; username: string };
      sessionId: string;
    };
    expect(switchABody.user.id).toBe(bodyA.user.id);
    expect(switchABody.sessionId).toBe(bodyA.sessionId);
    // Cookie-jar refresh must NOT leak raw tokens in JSON
    expect(switchABody.accessToken).toBeUndefined();
    expect(switchABody.refreshToken).toBeUndefined();

    const cookiesAfterSwitchA = extractLiveCookies(switchToA);
    expect(cookiesAfterSwitchA.access_token).toBeTruthy();
    expect(cookiesAfterSwitchA.ab_saved_accounts).toBeTruthy();

    const meAsA = await ctx.app.request('/api/auth/me', {
      headers: { Cookie: serializeCookies(cookiesAfterSwitchA) },
    });
    expect(meAsA.status).toBe(200);
    expect(((await meAsA.json()) as { user: { id: string } }).user.id).toBe(bodyA.user.id);

    // User B remains preserved in the rotated jar -> can switch right back
    const switchToB = await ctx.app.request('/api/auth/refresh', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: serializeCookies(cookiesAfterSwitchA),
        Origin: 'http://localhost',
      },
      body: JSON.stringify({ userId: bodyB.user.id }),
    });
    expect(switchToB.status).toBe(200);
    expect(((await switchToB.json()) as { user: { id: string } }).user.id).toBe(bodyB.user.id);
  });

  it('removes saved account via DELETE /api/auth/saved-accounts/:userId, revokes session, and clears empty jar', async () => {
    const ctx = trackCtx(createTestContext());

    const regA = await registerUser(ctx.app, 'jar_one', 'password1234', 'Web');
    const jarA = extractLiveCookies(regA.res).ab_saved_accounts!;
    expect(jarA).toBeTruthy();

    // Populate authCache for user A so we verify immediate cache invalidation on removal
    const meABefore = await ctx.app.request('/api/auth/me', {
      headers: { Authorization: `Bearer ${regA.body.accessToken}` },
    });
    expect(meABefore.status).toBe(200);

    const regBRes = await ctx.app.request('/api/auth/register', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `ab_saved_accounts=${jarA}`,
        Origin: 'http://localhost',
      },
      body: JSON.stringify({
        username: 'jar_two',
        password: 'password1234',
        deviceName: 'Web',
        setCookies: true,
        includeTokens: true,
      }),
    });
    expect(regBRes.status).toBe(201);
    const bodyB = (await regBRes.json()) as {
      accessToken: string;
      sessionId: string;
      user: { id: string };
    };
    const twoAccountJar = extractLiveCookies(regBRes).ab_saved_accounts!;

    const revokedEvents: Array<{ userId: string; sessionId?: string }> = [];
    const unsub = ctx.deps.events.subscribe((ev) => {
      if (ev.type === 'session_revoked') {
        revokedEvents.push({ userId: ev.userId, sessionId: ev.sessionId });
      }
    });

    try {
      const delA = await ctx.app.request(`/api/auth/saved-accounts/${regA.body.user.id}`, {
        method: 'DELETE',
        headers: {
          Cookie: `ab_saved_accounts=${twoAccountJar}`,
          Origin: 'http://localhost',
        },
      });
      expect(delA.status).toBe(200);
      expect(await delA.json()).toEqual({ ok: true });

      // Session A is revoked in DB, emitted via SSE, and evicted from authCache
      const dbSessionA = ctx.deps.db
        .select()
        .from(sessions)
        .where(eq(sessions.id, regA.body.sessionId))
        .get();
      expect(dbSessionA?.revokedAt).toBeTruthy();
      expect(revokedEvents).toContainEqual({
        userId: regA.body.user.id,
        sessionId: regA.body.sessionId,
      });

      const meAAfter = await ctx.app.request('/api/auth/me', {
        headers: { Authorization: `Bearer ${regA.body.accessToken}` },
      });
      expect(meAAfter.status).toBe(401);

      const jarAfterDelA = extractLiveCookies(delA).ab_saved_accounts!;
      expect(jarAfterDelA).toBeTruthy();

      // User A is gone from the jar, while user B can still refresh from it
      const refreshGoneA = await ctx.app.request('/api/auth/refresh', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `ab_saved_accounts=${jarAfterDelA}`,
          Origin: 'http://localhost',
        },
        body: JSON.stringify({ userId: regA.body.user.id }),
      });
      expect(refreshGoneA.status).toBe(401);

      const refreshStillB = await ctx.app.request('/api/auth/refresh', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `ab_saved_accounts=${jarAfterDelA}`,
          Origin: 'http://localhost',
        },
        body: JSON.stringify({ userId: bodyB.user.id }),
      });
      expect(refreshStillB.status).toBe(200);
      const jarWithOnlyB = extractLiveCookies(refreshStillB).ab_saved_accounts!;

      // Deleting the last account clears ab_saved_accounts with Max-Age=0 and revokes session B
      const delB = await ctx.app.request(`/api/auth/saved-accounts/${bodyB.user.id}`, {
        method: 'DELETE',
        headers: {
          Cookie: `ab_saved_accounts=${jarWithOnlyB}`,
          Origin: 'http://localhost',
        },
      });
      expect(delB.status).toBe(200);
      expect(extractLiveCookies(delB).ab_saved_accounts).toBeUndefined();
      const setCookies = getSetCookieHeaders(delB);
      expect(
        setCookies.some(
          (sc) =>
            sc.startsWith('ab_saved_accounts=') &&
            sc.includes('Max-Age=0') &&
            sc.includes('Path=/api/auth')
        )
      ).toBe(true);

      const dbSessionB = ctx.deps.db
        .select()
        .from(sessions)
        .where(eq(sessions.id, bodyB.sessionId))
        .get();
      expect(dbSessionB?.revokedAt).toBeTruthy();
    } finally {
      unsub();
    }
  });

  it('triggers CSRF enforcement when ONLY ab_saved_accounts cookie is present', async () => {
    const ctx = trackCtx(createTestContext());
    const reg = await registerUser(ctx.app, 'jar_csrf_user', 'password1234', 'Web');
    const jarOnlyCookie = `ab_saved_accounts=${extractLiveCookies(reg.res).ab_saved_accounts!}`;

    // Missing Origin/Referer/Sec-Fetch-Site -> 403 on refresh and saved-accounts DELETE
    const noHeadersRefresh = await ctx.app.request('/api/auth/refresh', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: jarOnlyCookie,
      },
      body: JSON.stringify({ userId: reg.body.user.id }),
    });
    expect(noHeadersRefresh.status).toBe(403);

    const noHeadersDelete = await ctx.app.request(`/api/auth/saved-accounts/${reg.body.user.id}`, {
      method: 'DELETE',
      headers: { Cookie: jarOnlyCookie },
    });
    expect(noHeadersDelete.status).toBe(403);

    // Cross-site with untrusted Origin -> 403
    const crossSiteRefresh = await ctx.app.request('/api/auth/refresh', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: jarOnlyCookie,
        Origin: 'https://evil.example',
        'Sec-Fetch-Site': 'cross-site',
      },
      body: JSON.stringify({ userId: reg.body.user.id }),
    });
    expect(crossSiteRefresh.status).toBe(403);

    // Same-origin header with ONLY ab_saved_accounts -> 200
    const allowedRefresh = await ctx.app.request('/api/auth/refresh', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: jarOnlyCookie,
        Origin: 'http://localhost',
      },
      body: JSON.stringify({ userId: reg.body.user.id }),
    });
    expect(allowedRefresh.status).toBe(200);
  });

  it('supports Referer-only CSRF fallback and CORS_ORIGINS allowlist override of Sec-Fetch-Site: cross-site', async () => {
    const ctx = trackCtx(
      createTestContext({
        CORS_ORIGINS: 'https://web.trusted.example,http://localhost:5173',
      })
    );
    const reg = await registerUser(ctx.app, 'csrf_fallback', 'password1234', 'Web');
    const cookieHeader = serializeCookies(extractLiveCookies(reg.res));

    // 1. Referer-only fallback (Origin & Sec-Fetch-Site absent)
    const sameOriginReferer = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieHeader,
        Referer: 'http://localhost/settings/playback?section=speed',
      },
      body: JSON.stringify({ playbackSpeed: 1.25 }),
    });
    expect(sameOriginReferer.status).toBe(200);

    const allowlistedReferer = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieHeader,
        Referer: 'https://web.trusted.example/library/books',
      },
      body: JSON.stringify({ playbackSpeed: 1.5 }),
    });
    expect(allowlistedReferer.status).toBe(200);

    const untrustedReferer = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieHeader,
        Referer: 'https://evil.example/attack.html',
      },
      body: JSON.stringify({ playbackSpeed: 1.75 }),
    });
    expect(untrustedReferer.status).toBe(403);

    const nonHttpReferer = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieHeader,
        Referer: 'javascript:alert(1)',
      },
      body: JSON.stringify({ playbackSpeed: 1.75 }),
    });
    expect(nonHttpReferer.status).toBe(403);

    // 2. CORS_ORIGINS allowlist overrides Sec-Fetch-Site: cross-site when explicit Origin matches
    const allowedCrossSite = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieHeader,
        'Sec-Fetch-Site': 'cross-site',
        Origin: 'https://web.trusted.example',
      },
      body: JSON.stringify({ playbackSpeed: 1.1 }),
    });
    expect(allowedCrossSite.status).toBe(200);
    expect(allowedCrossSite.headers.get('access-control-allow-origin')).toBe(
      'https://web.trusted.example'
    );

    // Sec-Fetch-Site: cross-site with ONLY Referer (no explicit Origin) must still be rejected
    const crossSiteRefererOnly = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieHeader,
        'Sec-Fetch-Site': 'cross-site',
        Referer: 'https://web.trusted.example/library',
      },
      body: JSON.stringify({ playbackSpeed: 1.2 }),
    });
    expect(crossSiteRefererOnly.status).toBe(403);

    // Sec-Fetch-Site: cross-site with non-allowlisted Origin -> 403
    const deniedCrossSite = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieHeader,
        'Sec-Fetch-Site': 'cross-site',
        Origin: 'https://not-allowlisted.example',
      },
      body: JSON.stringify({ playbackSpeed: 1.2 }),
    });
    expect(deniedCrossSite.status).toBe(403);
  });
});

describe('TRUST_PROXY=true end-to-end through createApp', () => {
  it('sets Secure auth cookies and aligns CSRF expectedOrigin with X-Forwarded-Proto and X-Forwarded-Host', async () => {
    const trustedCtx = trackCtx(
      createTestContext({
        TRUST_PROXY: 'true',
        COOKIE_SECURE: 'auto',
      })
    );

    const regRes = await trustedCtx.app.request('http://internal-api:3000/api/auth/register', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-Proto': 'https',
        'X-Forwarded-Host': 'audiobooks.example.com',
      },
      body: JSON.stringify({
        username: 'proxy_user',
        password: 'password1234',
        deviceName: 'Web',
        setCookies: true,
      }),
    });
    expect(regRes.status).toBe(201);

    const setCookies = getSetCookieHeaders(regRes);
    const accessSetCookie = setCookies.find((c) => c.startsWith('access_token='));
    const refreshSetCookie = setCookies.find((c) => c.startsWith('refresh_token='));
    const jarSetCookie = setCookies.find(
      (c) => c.startsWith('ab_saved_accounts=') && !c.includes('Max-Age=0')
    );
    expect(accessSetCookie).toContain('; Secure');
    expect(refreshSetCookie).toContain('; Secure');
    expect(jarSetCookie).toContain('; Secure');

    // Single trusted proxy (1 hop) honors rightmost X-Forwarded-Proto entry (immune to client-spoofed leftmost)
    const multiHopLogin = await trustedCtx.app.request('http://internal-api:3000/api/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-Proto': 'http, https',
        'X-Forwarded-Host': 'spoof.invalid, audiobooks.example.com',
      },
      body: JSON.stringify({
        username: 'proxy_user',
        password: 'password1234',
        setCookies: true,
      }),
    });
    expect(multiHopLogin.status).toBe(200);
    expect(getSetCookieHeaders(multiHopLogin).find((c) => c.startsWith('access_token='))).toContain(
      '; Secure'
    );

    // Plain http forwarded proto does NOT mark cookies Secure
    const httpLogin = await trustedCtx.app.request('http://internal-api:3000/api/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-Proto': 'http',
        'X-Forwarded-Host': 'audiobooks.example.com',
      },
      body: JSON.stringify({
        username: 'proxy_user',
        password: 'password1234',
        setCookies: true,
      }),
    });
    expect(httpLogin.status).toBe(200);
    expect(getSetCookieHeaders(httpLogin).find((c) => c.startsWith('access_token='))).not.toContain(
      '; Secure'
    );

    // CSRF expectedOrigin uses the forwarded https://audiobooks.example.com origin
    const liveCookies = serializeCookies(extractLiveCookies(regRes));
    const forwardedOriginOk = await trustedCtx.app.request(
      'http://internal-api:3000/api/preferences',
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Cookie: liveCookies,
          'X-Forwarded-Proto': 'https',
          'X-Forwarded-Host': 'audiobooks.example.com',
          Origin: 'https://audiobooks.example.com',
        },
        body: JSON.stringify({ playbackSpeed: 1.3 }),
      }
    );
    expect(forwardedOriginOk.status).toBe(200);

    // Raw internal origin is rejected when forwarded origin is active
    const rawOriginRejected = await trustedCtx.app.request(
      'http://internal-api:3000/api/preferences',
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Cookie: liveCookies,
          'X-Forwarded-Proto': 'https',
          'X-Forwarded-Host': 'audiobooks.example.com',
          Origin: 'http://internal-api:3000',
        },
        body: JSON.stringify({ playbackSpeed: 1.4 }),
      }
    );
    expect(rawOriginRejected.status).toBe(403);

    // Scheme mismatch (http vs forwarded https) is also rejected
    const schemeMismatch = await trustedCtx.app.request(
      'http://internal-api:3000/api/preferences',
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Cookie: liveCookies,
          'X-Forwarded-Proto': 'https',
          'X-Forwarded-Host': 'audiobooks.example.com',
          Origin: 'http://audiobooks.example.com',
        },
        body: JSON.stringify({ playbackSpeed: 1.4 }),
      }
    );
    expect(schemeMismatch.status).toBe(403);

    // Contrast: with TRUST_PROXY=false, forwarded headers are ignored
    const untrustedCtx = trackCtx(
      createTestContext({
        TRUST_PROXY: 'false',
        COOKIE_SECURE: 'auto',
      })
    );
    const untrustedReg = await untrustedCtx.app.request(
      'http://internal-api:3000/api/auth/register',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-Proto': 'https',
          'X-Forwarded-Host': 'audiobooks.example.com',
        },
        body: JSON.stringify({
          username: 'untrusted_proxy_user',
          password: 'password1234',
          setCookies: true,
        }),
      }
    );
    expect(untrustedReg.status).toBe(201);
    expect(
      getSetCookieHeaders(untrustedReg).find((c) => c.startsWith('access_token='))
    ).not.toContain('; Secure');
  });

  it('uses forwarded origin for SSO redirect_uri and Secure OIDC cookies under TRUST_PROXY=true', async () => {
    const idp = await createMockIdp();
    const ctx = createAppWithMockedFetch(idp.fetchFn, {
      TRUST_PROXY: 'true',
      COOKIE_SECURE: 'auto',
    });

    const admin = await registerUser(ctx.app, 'sso_proxy_admin', 'password1234');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
      'X-Forwarded-Proto': 'https',
      'X-Forwarded-Host': 'listen.example.org',
    };

    const createRes = await ctx.app.request('http://internal:3000/api/admin/sso/providers', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        slug: 'proxy-oidc',
        displayName: 'Proxy OIDC',
        issuerUrl: idp.issuer,
        clientId: 'boundary-client-id',
        autoRegister: true,
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { provider: { callbackUrl: string } };
    expect(created.provider.callbackUrl).toBe(
      'https://listen.example.org/api/auth/sso/proxy-oidc/callback'
    );

    const { startRes, authUrl, callbackRes } = await runMountedSsoFlow(ctx.app, idp, 'proxy-oidc', {
      client: 'web',
      baseUrl: 'http://internal:3000',
      extraHeaders: {
        'X-Forwarded-Proto': 'https',
        'X-Forwarded-Host': 'listen.example.org',
      },
    });

    expect(authUrl.searchParams.get('redirect_uri')).toBe(
      'https://listen.example.org/api/auth/sso/proxy-oidc/callback'
    );
    expect(getSetCookieHeaders(startRes).find((c) => c.startsWith('sso_oidc_csrf='))).toContain(
      '; Secure'
    );

    expect(callbackRes.status).toBe(302);
    expect(callbackRes.headers.get('location')).toBe('/');
    expect(idp.getLastTokenRequestForm()?.get('redirect_uri')).toBe(
      'https://listen.example.org/api/auth/sso/proxy-oidc/callback'
    );
    expect(getSetCookieHeaders(callbackRes).find((c) => c.startsWith('access_token='))).toContain(
      '; Secure'
    );
  });

  it('isolates rate limits per rightmost X-Forwarded-For IP when TRUST_PROXY=true and shares direct bucket when false', async () => {
    const trustedCtx = trackCtx(
      createTestContext({
        TRUST_PROXY: 'true',
        ALLOW_REGISTRATION: 'false',
      })
    );
    // Register first user so subsequent /api/auth/register fast-fails with 403 before Argon2
    await registerUser(trustedCtx.app, 'first_admin', 'password1234');

    // Exhaust registerLimiter (max=10) for rightmost IP 203.0.113.10
    for (let i = 0; i < 10; i += 1) {
      const res = await trustedCtx.app.request('/api/auth/register', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': `198.51.100.${i + 1}, 203.0.113.10`,
        },
        body: JSON.stringify({ username: `blocked_${i}`, password: 'password1234' }),
      });
      expect(res.status).toBe(403);
      expect(res.headers.get('x-ratelimit-remaining')).toBe(String(9 - i));
    }

    // Spoofing a new leftmost IP with the same rightmost proxy IP is still rate-limited (429)
    const spoofedRes = await trustedCtx.app.request('/api/auth/register', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '198.51.100.250, 203.0.113.10',
      },
      body: JSON.stringify({ username: 'spoofed_ip', password: 'password1234' }),
    });
    expect(spoofedRes.status).toBe(429);
    expect(Number(spoofedRes.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);

    // Distinct rightmost IP gets an independent fresh bucket
    const otherIpRes = await trustedCtx.app.request('/api/auth/register', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '203.0.113.11',
      },
      body: JSON.stringify({ username: 'other_ip_user', password: 'password1234' }),
    });
    expect(otherIpRes.status).toBe(403);
    expect(otherIpRes.headers.get('x-ratelimit-remaining')).toBe('9');

    // Contrast: with TRUST_PROXY=false, X-Forwarded-For is ignored so both IPs share 'direct'
    const untrustedCtx = trackCtx(
      createTestContext({
        TRUST_PROXY: 'false',
        ALLOW_REGISTRATION: 'false',
      })
    );
    await registerUser(untrustedCtx.app, 'first_admin', 'password1234');
    // Note: first registerUser already consumed 1 of 10 on 'direct', so 9 more fill the bucket
    for (let i = 0; i < 9; i += 1) {
      const res = await untrustedCtx.app.request('/api/auth/register', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '203.0.113.10',
        },
        body: JSON.stringify({ username: `direct_${i}`, password: 'password1234' }),
      });
      expect(res.status).toBe(403);
    }

    const ignoredHeaderRes = await untrustedCtx.app.request('/api/auth/register', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '203.0.113.99',
      },
      body: JSON.stringify({ username: 'direct_blocked', password: 'password1234' }),
    });
    expect(ignoredHeaderRes.status).toBe(429);
  });
});

describe('Full SSO & Admin SSO mounted through createApp', () => {
  it('rejects mismatched non-empty PKCE codeVerifier and expired Android tickets via /api/auth/sso', async () => {
    const idp = await createMockIdp();
    const ctx = createAppWithMockedFetch(idp.fetchFn);

    const admin = await registerUser(ctx.app, 'sso_pkce_admin', 'password1234');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const createRes = await ctx.app.request('/api/admin/sso/providers', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        slug: 'android-oidc',
        displayName: 'Android OIDC',
        issuerUrl: idp.issuer,
        clientId: 'boundary-client-id',
        autoRegister: true,
      }),
    });
    expect(createRes.status).toBe(201);

    // 1. Mismatched non-empty PKCE codeVerifier rejected with 400 and consumes ticket
    const validVerifier = 'v'.repeat(48);
    const wrongVerifier = 'w'.repeat(48);
    const challenge = createHash('sha256').update(validVerifier).digest('base64url');

    const flow1 = await runMountedSsoFlow(ctx.app, idp, 'android-oidc', {
      client: 'android',
      deviceName: 'Pixel 9',
      codeChallenge: challenge,
    });
    expect(flow1.callbackRes.status).toBe(302);
    const deepLink1 = new URL(flow1.callbackRes.headers.get('location')!);
    expect(deepLink1.protocol).toBe('audiobookserver:');
    const ticket1 = deepLink1.searchParams.get('ticket')!;
    expect(ticket1.length).toBeGreaterThan(10);

    const badVerifierRes = await ctx.app.request('/api/auth/sso/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ticket: ticket1,
        codeVerifier: wrongVerifier,
        setCookies: false,
      }),
    });
    expect(badVerifierRes.status).toBe(400);
    expect(((await badVerifierRes.json()) as { error: string }).error).toContain(
      'Invalid PKCE codeVerifier'
    );

    // Ticket is already consumed after failed PKCE verification
    const retryValidRes = await ctx.app.request('/api/auth/sso/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ticket: ticket1,
        codeVerifier: validVerifier,
        setCookies: false,
      }),
    });
    expect(retryValidRes.status).toBe(400);
    expect(((await retryValidRes.json()) as { error: string }).error).toContain(
      'Invalid or expired SSO exchange ticket'
    );

    // 2. Expired Android ticket (> 60s TTL) rejected with 400
    const flow2 = await runMountedSsoFlow(ctx.app, idp, 'android-oidc', {
      client: 'android',
      deviceName: 'Pixel 9',
    });
    expect(flow2.callbackRes.status).toBe(302);
    const ticket2 = new URL(flow2.callbackRes.headers.get('location')!).searchParams.get('ticket')!;
    expect(ticket2).toBeTruthy();

    const realDateNow = Date.now;
    const futureMs = realDateNow() + 61_000;
    Date.now = () => futureMs;
    try {
      const expiredRes = await ctx.app.request('/api/auth/sso/exchange', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticket: ticket2, setCookies: false }),
      });
      expect(expiredRes.status).toBe(400);
      expect(((await expiredRes.json()) as { error: string }).error).toContain(
        'Invalid or expired SSO exchange ticket'
      );
    } finally {
      Date.now = realDateNow;
    }
  });

  it('provisions JIT users with unique username collision handling and userinfo_endpoint fallback', async () => {
    const idp = await createMockIdp({ includeUserInfoEndpoint: true });
    const ctx = createAppWithMockedFetch(idp.fetchFn);

    const admin = await registerUser(ctx.app, 'jit_admin', 'password1234');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // Pre-create local user "sam" to force username collision during JIT provisioning
    const existingRes = await ctx.app.request('/api/admin/users', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        username: 'sam',
        password: 'password1234',
        role: 'user',
      }),
    });
    expect(existingRes.status).toBe(201);

    const createProviderRes = await ctx.app.request('/api/admin/sso/providers', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        slug: 'jit-oidc',
        displayName: 'JIT OIDC',
        issuerUrl: idp.issuer,
        clientId: 'boundary-client-id',
        autoRegister: true,
        allowedGroups: ['readers'],
      }),
    });
    expect(createProviderRes.status).toBe(201);

    // 1. First JIT user colliding with "sam" gets "sam_1"
    idp.setNextIdTokenClaims({
      sub: 'jit-sub-1',
      email: 'sam.one@example.com',
      email_verified: true,
      preferred_username: 'sam',
      groups: ['readers'],
    });
    const flow1 = await runMountedSsoFlow(ctx.app, idp, 'jit-oidc', { client: 'web' });
    expect(flow1.callbackRes.status).toBe(302);
    expect(flow1.callbackRes.headers.get('location')).toBe('/');

    const me1Res = await ctx.app.request('/api/auth/me', {
      headers: { Cookie: serializeCookies(extractLiveCookies(flow1.callbackRes)) },
    });
    expect(me1Res.status).toBe(200);
    const me1 = (await me1Res.json()) as {
      user: { id: string; username: string; email: string | null; hasPassword: boolean };
    };
    expect(me1.user.username).toBe('sam_1');
    expect(me1.user.email).toBe('sam.one@example.com');
    expect(me1.user.hasPassword).toBe(false);

    // 2. Second distinct JIT user also requesting "sam" gets "sam_2"
    idp.setNextIdTokenClaims({
      sub: 'jit-sub-2',
      email: 'sam.two@example.com',
      email_verified: true,
      preferred_username: 'sam',
      groups: ['readers'],
    });
    const flow2 = await runMountedSsoFlow(ctx.app, idp, 'jit-oidc', { client: 'web' });
    expect(flow2.callbackRes.status).toBe(302);
    expect(flow2.callbackRes.headers.get('location')).toBe('/');

    const me2Res = await ctx.app.request('/api/auth/me', {
      headers: { Cookie: serializeCookies(extractLiveCookies(flow2.callbackRes)) },
    });
    expect(me2Res.status).toBe(200);
    expect(((await me2Res.json()) as { user: { username: string } }).user.username).toBe('sam_2');

    // Re-authenticating jit-sub-1 reuses existing sam_1 account without creating sam_3
    idp.setNextIdTokenClaims({
      sub: 'jit-sub-1',
      email: 'sam.one@example.com',
      email_verified: true,
      preferred_username: 'sam',
      groups: ['readers'],
    });
    const flow1Again = await runMountedSsoFlow(ctx.app, idp, 'jit-oidc', { client: 'web' });
    expect(flow1Again.callbackRes.status).toBe(302);
    expect(flow1Again.callbackRes.headers.get('location')).toBe('/');
    const me1Again = (await (
      await ctx.app.request('/api/auth/me', {
        headers: { Cookie: serializeCookies(extractLiveCookies(flow1Again.callbackRes)) },
      })
    ).json()) as { user: { id: string; username: string } };
    expect(me1Again.user.id).toBe(me1.user.id);
    expect(me1Again.user.username).toBe('sam_1');

    // 3. userinfo_endpoint fallback when id_token omits email & groups
    const countBefore = idp.getUserInfoCallCount();
    idp.setNextIdTokenClaims({
      sub: 'userinfo-sub-1',
    });
    idp.setNextUserInfo({
      sub: 'userinfo-sub-1',
      email: 'fallback@example.com',
      email_verified: true,
      preferred_username: 'userinfo_listener',
      groups: ['readers'],
    });

    const userInfoFlow = await runMountedSsoFlow(ctx.app, idp, 'jit-oidc', { client: 'web' });
    expect(userInfoFlow.callbackRes.status).toBe(302);
    expect(userInfoFlow.callbackRes.headers.get('location')).toBe('/');
    expect(idp.getUserInfoCallCount()).toBe(countBefore + 1);
    expect(idp.getLastUserInfoAuthHeader()).toBe(`Bearer ${idp.expectedAccessToken}`);

    const meUserInfoRes = await ctx.app.request('/api/auth/me', {
      headers: { Cookie: serializeCookies(extractLiveCookies(userInfoFlow.callbackRes)) },
    });
    expect(meUserInfoRes.status).toBe(200);
    const meUserInfo = (await meUserInfoRes.json()) as {
      user: { username: string; email: string | null };
    };
    expect(meUserInfo.user.username).toBe('userinfo_listener');
    expect(meUserInfo.user.email).toBe('fallback@example.com');
  });

  it('denies sign-in via allowedEmails and allowedDomains policies without provisioning users', async () => {
    const idp = await createMockIdp();
    const ctx = createAppWithMockedFetch(idp.fetchFn);

    const admin = await registerUser(ctx.app, 'policy_admin', 'password1234');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // Provider 1: allowedEmails
    const emailProvRes = await ctx.app.request('/api/admin/sso/providers', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        slug: 'email-gated',
        displayName: 'Email Gated',
        issuerUrl: idp.issuer,
        clientId: 'boundary-client-id',
        autoRegister: true,
        allowedEmails: ['vip@example.com'],
      }),
    });
    expect(emailProvRes.status).toBe(201);

    // Disallowed email -> denied
    idp.setNextIdTokenClaims({
      sub: 'denied-email-sub',
      email: 'outsider@example.com',
      email_verified: true,
      preferred_username: 'outsider',
    });
    const deniedEmail = await runMountedSsoFlow(ctx.app, idp, 'email-gated', { client: 'web' });
    expect(deniedEmail.callbackRes.status).toBe(302);
    expect(deniedEmail.callbackRes.headers.get('location')).toBe('/?sso_error=email_not_allowed');
    expect(extractLiveCookies(deniedEmail.callbackRes).access_token).toBeUndefined();
    expect(
      ctx.deps.db.select().from(users).where(eq(users.usernameLower, 'outsider')).get()
    ).toBeUndefined();

    // Matching email but unverified -> still denied
    idp.setNextIdTokenClaims({
      sub: 'unverified-vip-sub',
      email: 'vip@example.com',
      email_verified: false,
      preferred_username: 'unverified_vip',
    });
    const unverifiedVip = await runMountedSsoFlow(ctx.app, idp, 'email-gated', { client: 'web' });
    expect(unverifiedVip.callbackRes.status).toBe(302);
    expect(unverifiedVip.callbackRes.headers.get('location')).toBe('/?sso_error=email_not_allowed');

    // Verified email matching case-insensitively -> allowed
    idp.setNextIdTokenClaims({
      sub: 'verified-vip-sub',
      email: 'VIP@EXAMPLE.COM',
      email_verified: true,
      preferred_username: 'vip_user',
    });
    const allowedVip = await runMountedSsoFlow(ctx.app, idp, 'email-gated', { client: 'web' });
    expect(allowedVip.callbackRes.status).toBe(302);
    expect(allowedVip.callbackRes.headers.get('location')).toBe('/');
    expect(extractLiveCookies(allowedVip.callbackRes).access_token).toBeTruthy();

    // Provider 2: allowedDomains
    const domainProvRes = await ctx.app.request('/api/admin/sso/providers', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        slug: 'domain-gated',
        displayName: 'Domain Gated',
        issuerUrl: idp.issuer,
        clientId: 'boundary-client-id',
        autoRegister: true,
        allowedDomains: ['@corp.example'],
      }),
    });
    expect(domainProvRes.status).toBe(201);

    idp.setNextIdTokenClaims({
      sub: 'denied-domain-sub',
      email: 'person@other.example',
      email_verified: true,
      preferred_username: 'other_domain',
    });
    const deniedDomain = await runMountedSsoFlow(ctx.app, idp, 'domain-gated', { client: 'web' });
    expect(deniedDomain.callbackRes.status).toBe(302);
    expect(deniedDomain.callbackRes.headers.get('location')).toBe('/?sso_error=domain_not_allowed');
    expect(extractLiveCookies(deniedDomain.callbackRes).access_token).toBeUndefined();
    expect(
      ctx.deps.db.select().from(users).where(eq(users.usernameLower, 'other_domain')).get()
    ).toBeUndefined();

    idp.setNextIdTokenClaims({
      sub: 'allowed-domain-sub',
      email: 'member@corp.example',
      email_verified: true,
      preferred_username: 'corp_member',
    });
    const allowedDomain = await runMountedSsoFlow(ctx.app, idp, 'domain-gated', { client: 'web' });
    expect(allowedDomain.callbackRes.status).toBe(302);
    expect(allowedDomain.callbackRes.headers.get('location')).toBe('/');
    expect(extractLiveCookies(allowedDomain.callbackRes).access_token).toBeTruthy();
  });

  it('supports admin-sso CRUD, discovery, RBAC, and ensureLocalLoginGuard on disable/delete of last enabled provider', async () => {
    const idp = await createMockIdp({ includeUserInfoEndpoint: true });
    const ctx = createAppWithMockedFetch(idp.fetchFn);

    const admin = await registerUser(ctx.app, 'sso_crud_admin', 'password1234');
    const listener = await registerUser(ctx.app, 'sso_crud_user', 'password1234');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const userHeaders = {
      Authorization: `Bearer ${listener.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // Unauthenticated -> 401; non-admin -> 403
    expect((await ctx.app.request('/api/admin/sso/providers')).status).toBe(401);
    expect(
      (await ctx.app.request('/api/admin/sso/providers', { headers: userHeaders })).status
    ).toBe(403);
    expect(
      (
        await ctx.app.request('/api/admin/sso/providers/discover', {
          method: 'POST',
          headers: userHeaders,
          body: JSON.stringify({ issuerUrl: idp.issuer }),
        })
      ).status
    ).toBe(403);

    // Discovery succeeds via mounted admin-sso route
    const discoverRes = await ctx.app.request('/api/admin/sso/providers/discover', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ issuerUrl: idp.issuer }),
    });
    expect(discoverRes.status).toBe(200);
    expect(await discoverRes.json()).toEqual({
      issuer: idp.issuer,
      authorizationEndpoint: `${idp.issuer}/authorize`,
      tokenEndpoint: `${idp.issuer}/token`,
      userinfoEndpoint: `${idp.issuer}/userinfo`,
      jwksUri: `${idp.issuer}/jwks`,
    });

    // POST validation errors
    const badIssuer = await ctx.app.request('/api/admin/sso/providers', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        slug: 'bad-url',
        displayName: 'Bad',
        issuerUrl: 'ftp://idp.example.com',
        clientId: 'cid',
      }),
    });
    expect(badIssuer.status).toBe(400);

    // Create provider 1 (normalizes slug + deduplicates lists + hides clientSecret)
    const create1 = await ctx.app.request('/api/admin/sso/providers', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        slug: 'Provider One!',
        displayName: 'Provider One',
        displayOrder: 2,
        issuerUrl: `${idp.issuer}/`,
        clientId: 'cid-1',
        clientSecret: 'secret-1',
        allowedEmails: ['a@example.com', 'a@example.com', 'b@example.com'],
      }),
    });
    expect(create1.status).toBe(201);
    const p1 = (
      (await create1.json()) as {
        provider: {
          id: string;
          slug: string;
          hasClientSecret: boolean;
          allowedEmails: string[];
          clientSecret?: string;
        };
      }
    ).provider;
    expect(p1.slug).toBe('provider-one');
    expect(p1.hasClientSecret).toBe(true);
    expect(p1.clientSecret).toBeUndefined();
    expect(p1.allowedEmails).toEqual(['a@example.com', 'b@example.com']);
    expect(create1.headers.get('location')).toBe(`/api/admin/sso/providers/${p1.id}`);

    // Duplicate slug -> 409
    const dupSlug = await ctx.app.request('/api/admin/sso/providers', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        slug: 'provider-one',
        displayName: 'Duplicate',
        issuerUrl: idp.issuer,
        clientId: 'cid-dup',
      }),
    });
    expect(dupSlug.status).toBe(409);

    // Create provider 2 with lower displayOrder -> appears first in GET list
    const create2 = await ctx.app.request('/api/admin/sso/providers', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        slug: 'provider-two',
        displayName: 'Provider Two',
        displayOrder: 1,
        issuerUrl: idp.issuer,
        clientId: 'cid-2',
      }),
    });
    expect(create2.status).toBe(201);
    const p2 = ((await create2.json()) as { provider: { id: string; slug: string } }).provider;

    // GET list ordered by displayOrder
    const listRes = await ctx.app.request('/api/admin/sso/providers', { headers: adminHeaders });
    expect(listRes.status).toBe(200);
    const listed = (await listRes.json()) as { providers: Array<{ id: string; slug: string }> };
    expect(listed.providers.map((p) => p.slug)).toEqual(['provider-two', 'provider-one']);

    // PATCH provider 1 (update fields, clearClientSecret, conflict & 404 checks)
    const patch1 = await ctx.app.request(`/api/admin/sso/providers/${p1.id}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        displayName: 'Provider One Updated',
        clearClientSecret: true,
        autoRegister: true,
      }),
    });
    expect(patch1.status).toBe(200);
    const p1Updated = (
      (await patch1.json()) as {
        provider: { displayName: string; hasClientSecret: boolean; autoRegister: boolean };
      }
    ).provider;
    expect(p1Updated.displayName).toBe('Provider One Updated');
    expect(p1Updated.hasClientSecret).toBe(false);
    expect(p1Updated.autoRegister).toBe(true);

    const patchConflict = await ctx.app.request(`/api/admin/sso/providers/${p1.id}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ slug: 'provider-two' }),
    });
    expect(patchConflict.status).toBe(409);

    const patchMissing = await ctx.app.request(`/api/admin/sso/providers/${randomUUID()}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ displayName: 'Ghost' }),
    });
    expect(patchMissing.status).toBe(404);

    // Enable disableLocalLogin while both providers are enabled -> blocks non-admin password login
    const disableLocalRes = await ctx.app.request('/api/admin/settings', {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ disableLocalLogin: true }),
    });
    expect(disableLocalRes.status).toBe(200);
    expect(
      ((await (await ctx.app.request('/api/auth/status')).json()) as { localLoginEnabled: boolean })
        .localLoginEnabled
    ).toBe(false);

    const blockedLogin = await ctx.app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'sso_crud_user',
        password: 'password1234',
        setCookies: false,
      }),
    });
    expect(blockedLogin.status).toBe(403);

    // Disable p1 while p2 is still enabled -> disableLocalLogin stays true
    const disableP1 = await ctx.app.request(`/api/admin/sso/providers/${p1.id}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ enabled: false }),
    });
    expect(disableP1.status).toBe(200);
    expect(
      (
        (await (
          await ctx.app.request('/api/admin/settings', { headers: adminHeaders })
        ).json()) as { disableLocalLogin: boolean }
      ).disableLocalLogin
    ).toBe(true);

    // Disable p2 (LAST enabled provider) -> ensureLocalLoginGuard automatically re-enables local login!
    const disableP2 = await ctx.app.request(`/api/admin/sso/providers/${p2.id}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ enabled: false }),
    });
    expect(disableP2.status).toBe(200);
    expect(
      (
        (await (
          await ctx.app.request('/api/admin/settings', { headers: adminHeaders })
        ).json()) as { disableLocalLogin: boolean }
      ).disableLocalLogin
    ).toBe(false);
    expect(
      ((await (await ctx.app.request('/api/auth/status')).json()) as { localLoginEnabled: boolean })
        .localLoginEnabled
    ).toBe(true);

    const loginRestoredAfterDisable = await ctx.app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'sso_crud_user',
        password: 'password1234',
        setCookies: false,
      }),
    });
    expect(loginRestoredAfterDisable.status).toBe(200);

    // Re-enable p2, re-enable disableLocalLogin, then DELETE p2 -> ensureLocalLoginGuard fires on delete too!
    expect(
      (
        await ctx.app.request(`/api/admin/sso/providers/${p2.id}`, {
          method: 'PATCH',
          headers: adminHeaders,
          body: JSON.stringify({ enabled: true }),
        })
      ).status
    ).toBe(200);
    expect(
      (
        await ctx.app.request('/api/admin/settings', {
          method: 'PATCH',
          headers: adminHeaders,
          body: JSON.stringify({ disableLocalLogin: true }),
        })
      ).status
    ).toBe(200);

    const deleteP2 = await ctx.app.request(`/api/admin/sso/providers/${p2.id}`, {
      method: 'DELETE',
      headers: adminHeaders,
    });
    expect(deleteP2.status).toBe(200);
    expect(await deleteP2.json()).toEqual({ ok: true });

    expect(
      (
        (await (
          await ctx.app.request('/api/admin/settings', { headers: adminHeaders })
        ).json()) as { disableLocalLogin: boolean }
      ).disableLocalLogin
    ).toBe(false);
    expect(
      ((await (await ctx.app.request('/api/auth/status')).json()) as { localLoginEnabled: boolean })
        .localLoginEnabled
    ).toBe(true);

    const loginRestoredAfterDelete = await ctx.app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'sso_crud_user',
        password: 'password1234',
        setCookies: false,
      }),
    });
    expect(loginRestoredAfterDelete.status).toBe(200);

    // Deleting unknown provider returns 404
    const deleteMissing = await ctx.app.request(`/api/admin/sso/providers/${randomUUID()}`, {
      method: 'DELETE',
      headers: adminHeaders,
    });
    expect(deleteMissing.status).toBe(404);
  });
});

describe('/abs compatibility boundary gaps', () => {
  it('POST /abs/auth/refresh rejects cookie-only refresh_token with 401 (no cookie fallback)', async () => {
    const ctx = trackCtx(createTestContext());
    const webReg = await registerUser(ctx.app, 'abs_refresh_user', 'password1234', 'Web');
    const webCookies = serializeCookies(extractLiveCookies(webReg.res));

    const absLoginRes = await ctx.app.request('/abs/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-return-tokens': 'true',
      },
      body: JSON.stringify({ username: 'abs_refresh_user', password: 'password1234' }),
    });
    expect(absLoginRes.status).toBe(200);
    const absLogin = (await absLoginRes.json()) as {
      user: { accessToken: string; refreshToken: string };
    };
    const absRefreshToken = absLogin.user.refreshToken;
    expect(absRefreshToken).toBeTruthy();

    // Valid ABS refresh token sent ONLY in refresh_token cookie -> rejected with 401
    const absTokenInCookie = await ctx.app.request('/abs/auth/refresh', {
      method: 'POST',
      headers: { Cookie: `refresh_token=${absRefreshToken}` },
    });
    expect(absTokenInCookie.status).toBe(401);

    // Native web cookies sent to /abs/auth/refresh -> rejected with 401
    const nativeCookiesOnly = await ctx.app.request('/abs/auth/refresh', {
      method: 'POST',
      headers: { Cookie: webCookies },
    });
    expect(nativeCookiesOnly.status).toBe(401);

    // Same ABS refresh token sent via x-refresh-token header -> succeeds (200)
    const headerRefresh = await ctx.app.request('/abs/auth/refresh', {
      method: 'POST',
      headers: { 'x-refresh-token': absRefreshToken },
    });
    expect(headerRefresh.status).toBe(200);
    const refreshed = (await headerRefresh.json()) as {
      user: { accessToken: string; refreshToken: string };
    };
    expect(refreshed.user.refreshToken).toBeTruthy();
    expect(refreshed.user.refreshToken).not.toBe(absRefreshToken);
  });

  it('scopes GET /abs/api/me/stats/year/:year and GET /abs/api/stats/year/:year for admin vs non-admin', async () => {
    const ctx = trackCtx(createTestContext());
    const admin = await registerUser(ctx.app, 'year_admin', 'password1234');
    const listener = await registerUser(ctx.app, 'year_listener', 'password1234');
    const lib = ctx.deps.db.select().from(libraries).get()!;
    const folder = ctx.deps.db.select().from(libraryFolders).get()!;
    const now = new Date().toISOString();

    const bookAId = randomUUID();
    const bookBId = randomUUID();
    ctx.deps.db
      .insert(books)
      .values([
        {
          id: bookAId,
          libraryId: lib.id,
          folderId: folder.id,
          relativePath: 'Author A/Book A',
          title: 'Book A',
          author: 'Author Alpha',
          narrator: 'Narrator Alpha',
          genresJson: JSON.stringify(['Sci-Fi']),
          coverPath: `${bookAId}.jpg`,
          durationSec: 3600,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: bookBId,
          libraryId: lib.id,
          folderId: folder.id,
          relativePath: 'Author B/Book B',
          title: 'Book B',
          author: 'Author Beta',
          narrator: 'Narrator Beta',
          genresJson: JSON.stringify(['Mystery']),
          coverPath: `${bookBId}.jpg`,
          durationSec: 2400,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    // Seed 2025 sessions for admin (1800s) and listener (600s), plus a 2024 session that must be excluded
    ctx.deps.db
      .insert(listeningSessions)
      .values([
        {
          id: randomUUID(),
          userId: admin.body.user.id,
          bookId: bookAId,
          libraryId: lib.id,
          bookTitle: 'Book A',
          bookAuthor: 'Author Alpha',
          startedAt: '2025-03-15T10:00:00.000Z',
          endedAt: '2025-03-15T10:30:00.000Z',
          timeListeningSec: 1800,
          startPositionSec: 0,
          endPositionSec: 1800,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: randomUUID(),
          userId: listener.body.user.id,
          bookId: bookBId,
          libraryId: lib.id,
          bookTitle: 'Book B',
          bookAuthor: 'Author Beta',
          startedAt: '2025-06-10T12:00:00.000Z',
          endedAt: '2025-06-10T12:10:00.000Z',
          timeListeningSec: 600,
          startPositionSec: 0,
          endPositionSec: 600,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: randomUUID(),
          userId: admin.body.user.id,
          bookId: bookAId,
          libraryId: lib.id,
          bookTitle: 'Book A',
          bookAuthor: 'Author Alpha',
          startedAt: '2024-11-01T10:00:00.000Z',
          endedAt: '2024-11-01T10:05:00.000Z',
          timeListeningSec: 300,
          startPositionSec: 0,
          endPositionSec: 300,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    ctx.deps.db
      .insert(progress)
      .values([
        {
          userId: admin.body.user.id,
          bookId: bookAId,
          positionSec: 3600,
          isFinished: true,
          finishedAt: '2025-03-16T00:00:00.000Z',
          clientUpdatedAt: now,
          serverUpdatedAt: now,
        },
        {
          userId: listener.body.user.id,
          bookId: bookBId,
          positionSec: 2400,
          isFinished: true,
          finishedAt: '2025-06-11T00:00:00.000Z',
          clientUpdatedAt: now,
          serverUpdatedAt: now,
        },
      ])
      .run();

    const adminAbsLogin = (await (
      await ctx.app.request('/abs/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'year_admin', password: 'password1234' }),
      })
    ).json()) as { user: { token: string } };
    const listenerAbsLogin = (await (
      await ctx.app.request('/abs/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'year_listener', password: 'password1234' }),
      })
    ).json()) as { user: { token: string } };

    const adminHeaders = { Authorization: `Bearer ${adminAbsLogin.user.token}` };
    const listenerHeaders = { Authorization: `Bearer ${listenerAbsLogin.user.token}` };

    type YearStats = {
      numBooksFinished: number;
      numBooksListened: number;
      numListeningSessions: number;
      totalListeningTime: number;
      topAuthors: Array<{ id: string; name: string; time: number }>;
      topGenres: Array<{ genre: string; time: number }>;
      topNarrators: Array<{ name: string; time: number }>;
      mostListenedMonth: { month: number; time: number };
      mostListenedDay: { date: string; time: number };
    };

    // Admin /me/stats/year/2025 is self-scoped (1800s, 1 finished)
    const adminMeRes = await ctx.app.request('/abs/api/me/stats/year/2025', {
      headers: adminHeaders,
    });
    expect(adminMeRes.status).toBe(200);
    const adminMe = (await adminMeRes.json()) as YearStats;
    expect(adminMe.totalListeningTime).toBe(1800);
    expect(adminMe.numListeningSessions).toBe(1);
    expect(adminMe.numBooksFinished).toBe(1);
    expect(adminMe.mostListenedMonth).toEqual({ month: 2, time: 1800 });
    expect(adminMe.mostListenedDay).toEqual({ date: '2025-03-15', time: 1800 });
    expect(adminMe.topAuthors).toEqual([{ id: 'Author Alpha', name: 'Author Alpha', time: 1800 }]);
    expect(adminMe.topGenres).toEqual([{ genre: 'Sci-Fi', time: 1800 }]);
    expect(adminMe.topNarrators).toEqual([{ name: 'Narrator Alpha', time: 1800 }]);

    // Admin /stats/year/2025 aggregates across ALL users (1800 + 600 = 2400s, 2 finished)
    const adminGlobalRes = await ctx.app.request('/abs/api/stats/year/2025', {
      headers: adminHeaders,
    });
    expect(adminGlobalRes.status).toBe(200);
    const adminGlobal = (await adminGlobalRes.json()) as YearStats;
    expect(adminGlobal.totalListeningTime).toBe(2400);
    expect(adminGlobal.numListeningSessions).toBe(2);
    expect(adminGlobal.numBooksFinished).toBe(2);
    expect(adminGlobal.numBooksListened).toBe(2);

    // Non-admin /me/stats/year/2025 AND /stats/year/2025 are BOTH strictly self-scoped
    const listenerMeRes = await ctx.app.request('/abs/api/me/stats/year/2025', {
      headers: listenerHeaders,
    });
    expect(listenerMeRes.status).toBe(200);
    const listenerMe = (await listenerMeRes.json()) as YearStats;
    expect(listenerMe.totalListeningTime).toBe(600);
    expect(listenerMe.numListeningSessions).toBe(1);
    expect(listenerMe.numBooksFinished).toBe(1);

    const listenerGlobalRes = await ctx.app.request('/abs/api/stats/year/2025', {
      headers: listenerHeaders,
    });
    expect(listenerGlobalRes.status).toBe(200);
    const listenerGlobal = (await listenerGlobalRes.json()) as YearStats;
    expect(listenerGlobal.totalListeningTime).toBe(600);
    expect(listenerGlobal.numListeningSessions).toBe(1);
    expect(listenerGlobal.numBooksFinished).toBe(1);
    expect(listenerGlobal.topAuthors.map((a) => a.name)).toEqual(['Author Beta']);

    // Invalid year bounds rejected with 400
    expect(
      (await ctx.app.request('/abs/api/me/stats/year/1969', { headers: listenerHeaders })).status
    ).toBe(400);
    expect(
      (await ctx.app.request('/abs/api/stats/year/2101', { headers: adminHeaders })).status
    ).toBe(400);
    expect(
      (await ctx.app.request('/abs/api/stats/year/notayear', { headers: adminHeaders })).status
    ).toBe(400);
  });

  it('scopes GET /abs/api/libraries/:id?include=filterdata and GET /abs/api/libraries/:id/collections', async () => {
    const ctx = trackCtx(createTestContext());
    const admin = await registerUser(ctx.app, 'abs_filter_admin', 'password1234');
    const listener = await registerUser(ctx.app, 'abs_filter_user', 'password1234');
    const lib1 = ctx.deps.db.select().from(libraries).get()!;
    const folder1 = ctx.deps.db.select().from(libraryFolders).get()!;
    const now = new Date().toISOString();

    const lib2Id = randomUUID();
    const folder2Id = randomUUID();
    ctx.deps.db
      .insert(libraries)
      .values({ id: lib2Id, name: 'Restricted ABS Lib', createdAt: now, updatedAt: now })
      .run();
    ctx.deps.db
      .insert(libraryFolders)
      .values({ id: folder2Id, libraryId: lib2Id, fullPath: '/tmp/abs-lib2', createdAt: now })
      .run();

    const cleanBookId = randomUUID();
    const explicitBookId = randomUUID();
    const lib2BookId = randomUUID();
    const cleanAuthorId = randomUUID();
    const explicitAuthorId = randomUUID();
    const cleanSeriesId = randomUUID();
    const explicitSeriesId = randomUUID();

    ctx.deps.db
      .insert(authors)
      .values([
        {
          id: cleanAuthorId,
          name: 'Clean Author',
          nameLower: 'clean author',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: explicitAuthorId,
          name: 'Explicit Author',
          nameLower: 'explicit author',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    ctx.deps.db
      .insert(series)
      .values([
        {
          id: cleanSeriesId,
          name: 'Clean Series',
          nameLower: 'clean series',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: explicitSeriesId,
          name: 'Explicit Series',
          nameLower: 'explicit series',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    ctx.deps.db
      .insert(books)
      .values([
        {
          id: cleanBookId,
          libraryId: lib1.id,
          folderId: folder1.id,
          relativePath: 'Clean Author/Clean Book',
          title: 'Clean Book',
          author: 'Clean Author',
          narrator: 'Clean Narrator',
          genresJson: JSON.stringify(['Fantasy']),
          tagsJson: JSON.stringify(['Cozy']),
          language: 'English',
          explicit: false,
          durationSec: 1200,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: explicitBookId,
          libraryId: lib1.id,
          folderId: folder1.id,
          relativePath: 'Explicit Author/Explicit Book',
          title: 'Explicit Book',
          author: 'Explicit Author',
          narrator: 'Explicit Narrator',
          genresJson: JSON.stringify(['Adult']),
          tagsJson: JSON.stringify(['Mature']),
          language: 'French',
          explicit: true,
          durationSec: 1200,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: lib2BookId,
          libraryId: lib2Id,
          folderId: folder2Id,
          relativePath: 'Secret/Lib2 Book',
          title: 'Lib2 Book',
          author: 'Secret Author',
          durationSec: 1200,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    ctx.deps.db
      .insert(bookAuthors)
      .values([
        { bookId: cleanBookId, authorId: cleanAuthorId, position: 0 },
        { bookId: explicitBookId, authorId: explicitAuthorId, position: 0 },
      ])
      .run();
    ctx.deps.db
      .insert(bookSeries)
      .values([
        { bookId: cleanBookId, seriesId: cleanSeriesId, sequence: '1', position: 0 },
        { bookId: explicitBookId, seriesId: explicitSeriesId, sequence: '1', position: 0 },
      ])
      .run();

    // Seed listener's collection with clean lib1, explicit lib1, and lib2 books; plus admin's own collection
    const listenerColId = randomUUID();
    const adminColId = randomUUID();
    ctx.deps.db
      .insert(collections)
      .values([
        {
          id: listenerColId,
          userId: listener.body.user.id,
          name: 'My Shelf',
          description: 'Listener books',
          isShared: false,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: adminColId,
          userId: admin.body.user.id,
          name: 'Admin Private Shelf',
          description: null,
          isShared: false,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();
    ctx.deps.db
      .insert(collectionBooks)
      .values([
        { collectionId: listenerColId, bookId: cleanBookId, sortOrder: 0, addedAt: now },
        { collectionId: listenerColId, bookId: explicitBookId, sortOrder: 1, addedAt: now },
        { collectionId: listenerColId, bookId: lib2BookId, sortOrder: 2, addedAt: now },
        { collectionId: adminColId, bookId: cleanBookId, sortOrder: 0, addedAt: now },
      ])
      .run();

    // Restrict listener to lib1 only + no explicit
    const patchPerm = await ctx.app.request(`/api/admin/users/${listener.body.user.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        canAccessAllLibraries: false,
        allowedLibraryIds: [lib1.id],
        canAccessExplicit: false,
      }),
    });
    expect(patchPerm.status).toBe(200);

    const adminAbsToken = (
      (await (
        await ctx.app.request('/abs/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'abs_filter_admin', password: 'password1234' }),
        })
      ).json()) as { user: { token: string } }
    ).user.token;
    const listenerAbsToken = (
      (await (
        await ctx.app.request('/abs/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'abs_filter_user', password: 'password1234' }),
        })
      ).json()) as { user: { token: string } }
    ).user.token;

    type FilterDataRes = {
      library: { id: string };
      filterdata: {
        authors: Array<{ id: string; name: string }>;
        series: Array<{ id: string; name: string }>;
        genres: string[];
        tags: string[];
        narrators: string[];
        languages: string[];
      };
      issues: number;
      numUserPlaylists: number;
    };

    // Admin sees both clean & explicit filterdata
    const adminFilterRes = await ctx.app.request(
      `/abs/api/libraries/${lib1.id}?include=filterdata`,
      { headers: { Authorization: `Bearer ${adminAbsToken}` } }
    );
    expect(adminFilterRes.status).toBe(200);
    const adminFilter = (await adminFilterRes.json()) as FilterDataRes;
    expect(adminFilter.library.id).toBe(lib1.id);
    expect(adminFilter.filterdata.authors.map((a) => a.name)).toEqual([
      'Clean Author',
      'Explicit Author',
    ]);
    expect(adminFilter.filterdata.genres).toEqual(['Adult', 'Fantasy']);
    expect(adminFilter.filterdata.languages).toEqual(['English', 'French']);

    // Restricted listener sees ONLY clean book metadata in filterdata
    const userFilterRes = await ctx.app.request(
      `/abs/api/libraries/${lib1.id}?include=filterdata`,
      { headers: { Authorization: `Bearer ${listenerAbsToken}` } }
    );
    expect(userFilterRes.status).toBe(200);
    const userFilter = (await userFilterRes.json()) as FilterDataRes;
    expect(userFilter.filterdata.authors.map((a) => a.name)).toEqual(['Clean Author']);
    expect(userFilter.filterdata.series.map((s) => s.name)).toEqual(['Clean Series']);
    expect(userFilter.filterdata.genres).toEqual(['Fantasy']);
    expect(userFilter.filterdata.tags).toEqual(['Cozy']);
    expect(userFilter.filterdata.narrators).toEqual(['Clean Narrator']);
    expect(userFilter.filterdata.languages).toEqual(['English']);

    // Restricted listener gets 404 on disallowed library filterdata & collections
    expect(
      (
        await ctx.app.request(`/abs/api/libraries/${lib2Id}?include=filterdata`, {
          headers: { Authorization: `Bearer ${listenerAbsToken}` },
        })
      ).status
    ).toBe(404);
    expect(
      (
        await ctx.app.request(`/abs/api/libraries/${lib2Id}/collections`, {
          headers: { Authorization: `Bearer ${listenerAbsToken}` },
        })
      ).status
    ).toBe(404);

    // GET /abs/api/libraries/:id/collections returns only listener's own collection with clean lib1 books only
    const colsRes = await ctx.app.request(`/abs/api/libraries/${lib1.id}/collections`, {
      headers: { Authorization: `Bearer ${listenerAbsToken}` },
    });
    expect(colsRes.status).toBe(200);
    const colsBody = (await colsRes.json()) as {
      total: number;
      results: Array<{
        id: string;
        libraryId: string;
        userId: string;
        name: string;
        books: Array<{ id: string }>;
      }>;
    };
    expect(colsBody.total).toBe(1);
    expect(colsBody.results[0]!.id).toBe(listenerColId);
    expect(colsBody.results[0]!.libraryId).toBe(lib1.id);
    expect(colsBody.results[0]!.books.map((b) => b.id)).toEqual([cleanBookId]);
  });

  it('updates bookmarks via PATCH /abs/api/me/item/:id/bookmark with tolerance matching, SSE event, and user isolation', async () => {
    const ctx = trackCtx(createTestContext());
    const userA = await registerUser(ctx.app, 'bm_user_a', 'password1234');
    await registerUser(ctx.app, 'bm_user_b', 'password1234');
    const lib = ctx.deps.db.select().from(libraries).get()!;
    const now = new Date().toISOString();
    const bookId = randomUUID();

    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: lib.id,
        relativePath: 'Author/Bookmark Book',
        title: 'Bookmark Book',
        durationSec: 1800,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const tokenA = (
      (await (
        await ctx.app.request('/abs/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'bm_user_a', password: 'password1234' }),
        })
      ).json()) as { user: { token: string } }
    ).user.token;
    const tokenB = (
      (await (
        await ctx.app.request('/abs/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'bm_user_b', password: 'password1234' }),
        })
      ).json()) as { user: { token: string } }
    ).user.token;

    const headersA = { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' };
    const headersB = { Authorization: `Bearer ${tokenB}`, 'Content-Type': 'application/json' };

    const createRes = await ctx.app.request(`/abs/api/me/item/${bookId}/bookmark`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ time: 120, title: 'Original Note' }),
    });
    expect(createRes.status).toBe(200);

    let sawBookmarkEvent = false;
    const unsub = ctx.deps.events.subscribe((ev) => {
      if (
        ev.type === 'bookmarks_updated' &&
        ev.userId === userA.body.user.id &&
        ev.bookId === bookId
      ) {
        sawBookmarkEvent = true;
      }
    });

    try {
      // Tolerance match (within 0.5s of 120s) updates title & emits bookmarks_updated event
      const patchRes = await ctx.app.request(`/abs/api/me/item/${bookId}/bookmark`, {
        method: 'PATCH',
        headers: headersA,
        body: JSON.stringify({ time: 120.25, title: 'Renamed Bookmark' }),
      });
      expect(patchRes.status).toBe(200);
      const patched = (await patchRes.json()) as {
        libraryItemId: string;
        time: number;
        title: string;
      };
      expect(patched.libraryItemId).toBe(bookId);
      expect(patched.time).toBe(120);
      expect(patched.title).toBe('Renamed Bookmark');
      expect(sawBookmarkEvent).toBe(true);

      const dbRow = ctx.deps.db
        .select()
        .from(bookmarks)
        .where(and(eq(bookmarks.userId, userA.body.user.id), eq(bookmarks.bookId, bookId)))
        .get();
      expect(dbRow?.title).toBe('Renamed Bookmark');

      // Another user cannot patch user A's bookmark
      const crossUserPatch = await ctx.app.request(`/abs/api/me/item/${bookId}/bookmark`, {
        method: 'PATCH',
        headers: headersB,
        body: JSON.stringify({ time: 120, title: 'Hijacked' }),
      });
      expect(crossUserPatch.status).toBe(404);

      // Missing timestamp -> 404; invalid JSON -> 400
      const missingTimePatch = await ctx.app.request(`/abs/api/me/item/${bookId}/bookmark`, {
        method: 'PATCH',
        headers: headersA,
        body: JSON.stringify({ time: 999, title: 'Nope' }),
      });
      expect(missingTimePatch.status).toBe(404);

      const badJsonPatch = await ctx.app.request(`/abs/api/me/item/${bookId}/bookmark`, {
        method: 'PATCH',
        headers: headersA,
        body: '{invalid-json',
      });
      expect(badJsonPatch.status).toBe(400);
    } finally {
      unsub();
    }
  });
});

describe('Mobile unauthenticated 401 and restricted-library RBAC boundaries', () => {
  it('returns 401 for unauthenticated requests to /api/mobile/android and /api/mobile/android/apk', async () => {
    const ctx = trackCtx(createTestContext());
    const fakeApk = join(ctx.rootDir, 'audiobook-server-v1.9.0.apk');
    writeFileSync(fakeApk, Buffer.from('PK\x03\x04test-apk-bytes'));
    ctx.config.ANDROID_APK_PATH = fakeApk;

    const unauthInfo = await ctx.app.request('/api/mobile/android');
    expect(unauthInfo.status).toBe(401);

    const unauthApk = await ctx.app.request('/api/mobile/android/apk');
    expect(unauthApk.status).toBe(401);

    // Authenticated user succeeds
    const user = await registerUser(ctx.app, 'mobile_user', 'password1234');
    const authHeaders = { Authorization: `Bearer ${user.body.accessToken}` };
    expect((await ctx.app.request('/api/mobile/android', { headers: authHeaders })).status).toBe(
      200
    );
    expect(
      (await ctx.app.request('/api/mobile/android/apk', { headers: authHeaders })).status
    ).toBe(200);
  });

  it('enforces auth, per-user isolation, and suspension on /api/notes for restricted-library users', async () => {
    const ctx = trackCtx(createTestContext());
    const admin = await registerUser(ctx.app, 'notes_admin', 'password1234');
    const listener = await registerUser(ctx.app, 'notes_restricted', 'password1234');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const listenerHeaders = {
      Authorization: `Bearer ${listener.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // Restrict listener to zero libraries
    const restrictRes = await ctx.app.request(`/api/admin/users/${listener.body.user.id}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ canAccessAllLibraries: false, allowedLibraryIds: [] }),
    });
    expect(restrictRes.status).toBe(200);

    // Admin writes private note
    expect(
      (
        await ctx.app.request('/api/notes', {
          method: 'PUT',
          headers: adminHeaders,
          body: JSON.stringify({ content: 'Admin confidential scratchpad' }),
        })
      ).status
    ).toBe(200);

    // Restricted-library user still accesses ONLY their own scratchpad, never admin's
    const listenerGetBefore = await ctx.app.request('/api/notes', { headers: listenerHeaders });
    expect(listenerGetBefore.status).toBe(200);
    expect(await listenerGetBefore.json()).toEqual({ content: '', updatedAt: null });

    const listenerPut = await ctx.app.request('/api/notes', {
      method: 'PUT',
      headers: listenerHeaders,
      body: JSON.stringify({ content: 'Listener personal note' }),
    });
    expect(listenerPut.status).toBe(200);

    // Admin note remains untouched
    const adminGetAfter = await ctx.app.request('/api/notes', { headers: adminHeaders });
    expect(((await adminGetAfter.json()) as { content: string }).content).toBe(
      'Admin confidential scratchpad'
    );

    // Suspending the user immediately blocks /api/notes with 401
    expect(
      (
        await ctx.app.request(`/api/admin/users/${listener.body.user.id}`, {
          method: 'PATCH',
          headers: adminHeaders,
          body: JSON.stringify({ isActive: false }),
        })
      ).status
    ).toBe(200);
    expect((await ctx.app.request('/api/notes', { headers: listenerHeaders })).status).toBe(401);
    expect(
      (
        await ctx.app.request('/api/notes', {
          method: 'PUT',
          headers: listenerHeaders,
          body: JSON.stringify({ content: 'Should fail' }),
        })
      ).status
    ).toBe(401);
  });

  it('enforces restricted-library and explicit RBAC on /api/collections, /api/search, and /api/books/:id/user-rating', async () => {
    const ctx = trackCtx(createTestContext());
    const admin = await registerUser(ctx.app, 'rbac_gap_admin', 'password1234');
    const listener = await registerUser(ctx.app, 'rbac_gap_user', 'password1234');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const listenerHeaders = {
      Authorization: `Bearer ${listener.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const lib1 = ctx.deps.db.select().from(libraries).get()!;
    const folder1 = ctx.deps.db.select().from(libraryFolders).get()!;
    const now = new Date().toISOString();

    const lib2Id = randomUUID();
    const folder2Id = randomUUID();
    ctx.deps.db
      .insert(libraries)
      .values({ id: lib2Id, name: 'Private Vault', createdAt: now, updatedAt: now })
      .run();
    ctx.deps.db
      .insert(libraryFolders)
      .values({ id: folder2Id, libraryId: lib2Id, fullPath: '/tmp/rbac-lib2', createdAt: now })
      .run();

    const lib1CleanId = randomUUID();
    const lib1ExplicitId = randomUUID();
    const lib2SecretId = randomUUID();
    const authorCleanId = randomUUID();
    const authorExplicitId = randomUUID();
    const authorSecretId = randomUUID();
    const narratorCleanId = randomUUID();
    const narratorSecretId = randomUUID();
    const seriesCleanId = randomUUID();
    const seriesSecretId = randomUUID();

    ctx.deps.db
      .insert(authors)
      .values([
        {
          id: authorCleanId,
          name: 'Nebula Clean Author',
          nameLower: 'nebula clean author',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: authorExplicitId,
          name: 'Nebula Explicit Author',
          nameLower: 'nebula explicit author',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: authorSecretId,
          name: 'Nebula Secret Author',
          nameLower: 'nebula secret author',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    ctx.deps.db
      .insert(narrators)
      .values([
        {
          id: narratorCleanId,
          name: 'Nebula Clean Narrator',
          nameLower: 'nebula clean narrator',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: narratorSecretId,
          name: 'Nebula Secret Narrator',
          nameLower: 'nebula secret narrator',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    ctx.deps.db
      .insert(series)
      .values([
        {
          id: seriesCleanId,
          name: 'Nebula Clean Series',
          nameLower: 'nebula clean series',
          audibleMissingJson: JSON.stringify([
            {
              asin: 'B00CLEAN01',
              title: 'Nebula Clean Missing',
              authors: ['Nebula Clean Author'],
              narrators: ['Nebula Clean Narrator'],
              publishedDate: '2020-01-01',
              audibleUrl: 'https://www.audible.com/pd/B00CLEAN01',
              region: 'us',
            },
          ]),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: seriesSecretId,
          name: 'Nebula Secret Series',
          nameLower: 'nebula secret series',
          audibleMissingJson: JSON.stringify([
            {
              asin: 'B00SECRET1',
              title: 'Nebula Secret Missing',
              authors: ['Nebula Secret Author'],
              narrators: ['Nebula Secret Narrator'],
              publishedDate: '2020-01-01',
              audibleUrl: 'https://www.audible.com/pd/B00SECRET1',
              region: 'us',
            },
          ]),
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    ctx.deps.db
      .insert(trackedBooks)
      .values({
        id: randomUUID(),
        asin: 'B00TRACK02',
        title: 'Nebula Secret Tracked Release',
        authorsJson: JSON.stringify(['Nebula Secret Author']),
        narratorsJson: JSON.stringify(['Nebula Secret Narrator']),
        publishedDate: '2099-05-01',
        audibleUrl: 'https://www.audible.com/pd/B00TRACK02',
        region: 'us',
        libraryId: lib2Id,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db
      .insert(books)
      .values([
        {
          id: lib1CleanId,
          libraryId: lib1.id,
          folderId: folder1.id,
          relativePath: 'Nebula/Clean',
          title: 'Nebula Clean Book',
          author: 'Nebula Clean Author',
          narrator: 'Nebula Clean Narrator',
          series: 'Nebula Clean Series',
          coverPath: `${lib1CleanId}.jpg`,
          explicit: false,
          durationSec: 1800,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: lib1ExplicitId,
          libraryId: lib1.id,
          folderId: folder1.id,
          relativePath: 'Nebula/Explicit',
          title: 'Nebula Explicit Book',
          author: 'Nebula Explicit Author',
          coverPath: `${lib1ExplicitId}.jpg`,
          explicit: true,
          durationSec: 1800,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: lib2SecretId,
          libraryId: lib2Id,
          folderId: folder2Id,
          relativePath: 'Nebula/Secret',
          title: 'Nebula Secret Book',
          author: 'Nebula Secret Author',
          narrator: 'Nebula Secret Narrator',
          series: 'Nebula Secret Series',
          coverPath: `${lib2SecretId}.jpg`,
          explicit: false,
          durationSec: 1800,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    ctx.deps.db
      .insert(bookAuthors)
      .values([
        { bookId: lib1CleanId, authorId: authorCleanId, position: 0 },
        { bookId: lib1ExplicitId, authorId: authorExplicitId, position: 0 },
        { bookId: lib2SecretId, authorId: authorSecretId, position: 0 },
      ])
      .run();
    ctx.deps.db
      .insert(bookNarrators)
      .values([
        { bookId: lib1CleanId, narratorId: narratorCleanId, position: 0 },
        { bookId: lib2SecretId, narratorId: narratorSecretId, position: 0 },
      ])
      .run();
    ctx.deps.db
      .insert(bookSeries)
      .values([
        { bookId: lib1CleanId, seriesId: seriesCleanId, sequence: '1', position: 0 },
        { bookId: lib2SecretId, seriesId: seriesSecretId, sequence: '1', position: 0 },
      ])
      .run();

    // Before restricting listener: capture search ETag and seed a rating on lib2SecretId
    const preSearchRes = await ctx.app.request('/api/search?q=Nebula', {
      headers: listenerHeaders,
    });
    expect(preSearchRes.status).toBe(200);
    const preSearchEtag = preSearchRes.headers.get('etag')!;
    expect(((await preSearchRes.json()) as { totalBooks: number }).totalBooks).toBe(3);

    const preRateLib2 = await ctx.app.request(`/api/books/${lib2SecretId}/user-rating`, {
      method: 'PUT',
      headers: listenerHeaders,
      body: JSON.stringify({ rating: 4.5, review: 'Rated before restriction' }),
    });
    expect(preRateLib2.status).toBe(200);

    // Admin creates a shared collection with all 3 books and a private collection
    const sharedColRes = await ctx.app.request('/api/collections', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'Shared Nebula Picks', isShared: true }),
    });
    expect(sharedColRes.status).toBe(201);
    const sharedColId = ((await sharedColRes.json()) as { collection: { id: string } }).collection
      .id;
    expect(
      (
        await ctx.app.request(`/api/collections/${sharedColId}/books`, {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({ bookIds: [lib1CleanId, lib1ExplicitId, lib2SecretId] }),
        })
      ).status
    ).toBe(200);

    const privateAdminColRes = await ctx.app.request('/api/collections', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'Admin Secret Shelf', isShared: false }),
    });
    const privateAdminColId = ((await privateAdminColRes.json()) as { collection: { id: string } })
      .collection.id;

    // Restrict listener to lib1 only + no explicit
    expect(
      (
        await ctx.app.request(`/api/admin/users/${listener.body.user.id}`, {
          method: 'PATCH',
          headers: adminHeaders,
          body: JSON.stringify({
            canAccessAllLibraries: false,
            allowedLibraryIds: [lib1.id],
            canAccessExplicit: false,
          }),
        })
      ).status
    ).toBe(200);

    // --- 1. /api/collections RBAC ---
    const colListRes = await ctx.app.request('/api/collections', { headers: listenerHeaders });
    expect(colListRes.status).toBe(200);
    const colList = (await colListRes.json()) as {
      items: Array<{
        id: string;
        bookCount: number;
        bookIds: string[];
        previewCoverUrls: string[];
      }>;
    };
    const sharedEntry = colList.items.find((c) => c.id === sharedColId)!;
    expect(sharedEntry).toBeDefined();
    expect(sharedEntry.bookCount).toBe(1);
    expect(sharedEntry.bookIds).toEqual([lib1CleanId]);
    expect(sharedEntry.previewCoverUrls).toEqual([`/api/books/${lib1CleanId}/cover`]);
    expect(colList.items.some((c) => c.id === privateAdminColId)).toBe(false);

    const sharedDetailRes = await ctx.app.request(`/api/collections/${sharedColId}`, {
      headers: listenerHeaders,
    });
    expect(sharedDetailRes.status).toBe(200);
    const sharedDetail = (
      (await sharedDetailRes.json()) as { collection: { books: Array<{ id: string }> } }
    ).collection;
    expect(sharedDetail.books.map((b) => b.id)).toEqual([lib1CleanId]);

    // Private collection of another user returns 404
    expect(
      (await ctx.app.request(`/api/collections/${privateAdminColId}`, { headers: listenerHeaders }))
        .status
    ).toBe(404);

    // Listener's own collection filters out disallowed/explicit books on add
    const ownColRes = await ctx.app.request('/api/collections', {
      method: 'POST',
      headers: listenerHeaders,
      body: JSON.stringify({ name: 'Listener Shelf' }),
    });
    expect(ownColRes.status).toBe(201);
    const ownColId = ((await ownColRes.json()) as { collection: { id: string } }).collection.id;

    const addAttempt = await ctx.app.request(`/api/collections/${ownColId}/books`, {
      method: 'POST',
      headers: listenerHeaders,
      body: JSON.stringify({ bookIds: [lib1CleanId, lib1ExplicitId, lib2SecretId] }),
    });
    expect(addAttempt.status).toBe(200);
    expect(await addAttempt.json()).toEqual({ addedCount: 1 });

    const storedMembers = ctx.deps.db
      .select({ bookId: collectionBooks.bookId })
      .from(collectionBooks)
      .where(eq(collectionBooks.collectionId, ownColId))
      .all();
    expect(storedMembers.map((m) => m.bookId)).toEqual([lib1CleanId]);

    // --- 2. /api/search RBAC ---
    // Old ETag from before restriction must NOT return 304
    const searchRes = await ctx.app.request('/api/search?q=Nebula', {
      headers: { ...listenerHeaders, 'If-None-Match': preSearchEtag },
    });
    expect(searchRes.status).toBe(200);
    const searchBody = (await searchRes.json()) as {
      books: Array<{ id: string }>;
      series: Array<{ id: string }>;
      authors: Array<{ id: string }>;
      narrators: Array<{ id: string }>;
      missingBooks: Array<{ book: { asin: string } }>;
      upcomingBooks: Array<{ book: { asin: string } }>;
      totalCount: number;
    };
    expect(searchBody.books.map((b) => b.id)).toEqual([lib1CleanId]);
    expect(searchBody.series.map((s) => s.id)).toEqual([seriesCleanId]);
    expect(searchBody.authors.map((a) => a.id)).toEqual([authorCleanId]);
    expect(searchBody.narrators.map((n) => n.id)).toEqual([narratorCleanId]);
    expect(searchBody.missingBooks.map((m) => m.book.asin)).toEqual(['B00CLEAN01']);
    expect(searchBody.upcomingBooks).toEqual([]);

    // Explicitly querying disallowed libraryId returns empty results with zero leaks
    const disallowedLibSearch = await ctx.app.request(
      `/api/search?q=Nebula&libraryId=${encodeURIComponent(lib2Id)}`,
      { headers: listenerHeaders }
    );
    expect(disallowedLibSearch.status).toBe(200);
    expect(((await disallowedLibSearch.json()) as { totalCount: number }).totalCount).toBe(0);

    // Admin search still sees all libraries and tracked books
    const adminSearch = (await (
      await ctx.app.request('/api/search?q=Nebula', { headers: adminHeaders })
    ).json()) as {
      books: Array<{ id: string }>;
      upcomingBooks: Array<{ book: { asin: string } }>;
    };
    expect(adminSearch.books.map((b) => b.id).sort()).toEqual(
      [lib1CleanId, lib1ExplicitId, lib2SecretId].sort()
    );
    expect(adminSearch.upcomingBooks.map((u) => u.book.asin)).toEqual(['B00TRACK02']);

    // --- 3. /api/books/:id/user-rating RBAC ---
    expect(
      (
        await ctx.app.request(`/api/books/${lib1CleanId}/user-rating`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rating: 5 }),
        })
      ).status
    ).toBe(401);
    expect(
      (
        await ctx.app.request(`/api/books/${lib1CleanId}/user-rating`, {
          method: 'DELETE',
        })
      ).status
    ).toBe(401);

    // Allowed clean book in lib1 succeeds
    const rateAllowed = await ctx.app.request(`/api/books/${lib1CleanId}/user-rating`, {
      method: 'PUT',
      headers: listenerHeaders,
      body: JSON.stringify({ rating: 4.5, review: 'Loved it' }),
    });
    expect(rateAllowed.status).toBe(200);
    expect(((await rateAllowed.json()) as { rating: number }).rating).toBe(4.5);

    const deleteAllowed = await ctx.app.request(`/api/books/${lib1CleanId}/user-rating`, {
      method: 'DELETE',
      headers: listenerHeaders,
    });
    expect(deleteAllowed.status).toBe(200);

    // Restricted library book (PUT & DELETE) -> 404, leaving pre-existing rating row intact
    expect(
      (
        await ctx.app.request(`/api/books/${lib2SecretId}/user-rating`, {
          method: 'PUT',
          headers: listenerHeaders,
          body: JSON.stringify({ rating: 1, review: 'Should be blocked' }),
        })
      ).status
    ).toBe(404);
    expect(
      (
        await ctx.app.request(`/api/books/${lib2SecretId}/user-rating`, {
          method: 'DELETE',
          headers: listenerHeaders,
        })
      ).status
    ).toBe(404);

    const untouchedRating = ctx.deps.db
      .select()
      .from(userBookRatings)
      .where(
        and(
          eq(userBookRatings.userId, listener.body.user.id),
          eq(userBookRatings.bookId, lib2SecretId)
        )
      )
      .get();
    expect(untouchedRating?.rating).toBe(4.5);
    expect(untouchedRating?.review).toBe('Rated before restriction');

    // Explicit book (PUT & DELETE) -> 404
    expect(
      (
        await ctx.app.request(`/api/books/${lib1ExplicitId}/user-rating`, {
          method: 'PUT',
          headers: listenerHeaders,
          body: JSON.stringify({ rating: 3 }),
        })
      ).status
    ).toBe(404);
    expect(
      (
        await ctx.app.request(`/api/books/${lib1ExplicitId}/user-rating`, {
          method: 'DELETE',
          headers: listenerHeaders,
        })
      ).status
    ).toBe(404);

    // Admin can rate lib2SecretId
    expect(
      (
        await ctx.app.request(`/api/books/${lib2SecretId}/user-rating`, {
          method: 'PUT',
          headers: adminHeaders,
          body: JSON.stringify({ rating: 5, review: 'Admin review' }),
        })
      ).status
    ).toBe(200);
  });
});

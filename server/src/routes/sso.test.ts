import { afterEach, describe, expect, it } from 'bun:test';
import {
  createTestContext,
  extractCookieHeader,
  registerUser,
  type TestContext,
} from '../../tests/helpers/test-app';
import { clearOidcCaches, type FetchLike } from '../lib/oidc';
import { createSsoRoutes } from './sso';

async function createMockIdp(issuer = 'https://idp.test') {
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
  publicJwk.kid = 'idp-key-1';
  publicJwk.alg = 'RS256';
  publicJwk.use = 'sig';

  let nextClaims: Record<string, unknown> = {
    sub: 'google-sub-1',
    email: 'listener@example.com',
    email_verified: true,
    preferred_username: 'listener',
    groups: ['audiobooks'],
  };

  let capturedNonce = '';

  const signIdToken = async (nonce: string) => {
    const nowSec = Math.floor(Date.now() / 1000);
    const header = Buffer.from(
      JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'idp-key-1' })
    ).toString('base64url');
    const body = Buffer.from(
      JSON.stringify({
        iss: issuer,
        aud: 'test-client-id',
        exp: nowSec + 300,
        nonce,
        ...nextClaims,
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

  const fetchFn: FetchLike = async (input) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url === `${issuer}/.well-known/openid-configuration`) {
      return new Response(
        JSON.stringify({
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/jwks`,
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
      const idToken = await signIdToken(capturedNonce);
      return new Response(JSON.stringify({ id_token: idToken, access_token: 'mock-access' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('Not Found', { status: 404 });
  };

  return {
    issuer,
    fetchFn,
    setNextClaims(claims: Record<string, unknown>) {
      nextClaims = claims;
    },
    setCapturedNonce(nonce: string) {
      capturedNonce = nonce;
    },
  };
}

describe('OIDC SSO routes & Admin SSO management', () => {
  let ctx: TestContext;

  afterEach(() => {
    clearOidcCaches();
    ctx?.cleanup();
  });

  it('supports invite-only pre-provisioned SSO-only user matching, Android ticket exchange, and disableLocalLogin', async () => {
    ctx = createTestContext();
    const idp = await createMockIdp();
    const ssoApp = createSsoRoutes(ctx.deps, idp.fetchFn);

    const admin = await registerUser(ctx.app, 'admin', 'adminpass123');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // 1. Admin creates an invite-only OIDC provider with a client secret
    const createProviderRes = await ctx.app.request('/api/admin/sso/providers', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        slug: 'google',
        displayName: 'Google',
        preset: 'google',
        issuerUrl: idp.issuer,
        clientId: 'test-client-id',
        clientSecret: 'super-secret-value',
        autoRegister: false,
      }),
    });
    expect(createProviderRes.status).toBe(201);
    const createdProviderBody = (await createProviderRes.json()) as {
      provider: { id: string; hasClientSecret: boolean; clientSecret?: string };
    };
    expect(createdProviderBody.provider.hasClientSecret).toBe(true);
    expect(createdProviderBody.provider.clientSecret).toBeUndefined();

    // 2. Public auth status lists the enabled provider
    const statusRes = await ctx.app.request('/api/auth/status');
    expect(statusRes.status).toBe(200);
    const statusBody = (await statusRes.json()) as {
      localLoginEnabled: boolean;
      ssoProviders: Array<{ slug: string }>;
    };
    expect(statusBody.localLoginEnabled).toBe(true);
    expect(statusBody.ssoProviders.map((p) => p.slug)).toEqual(['google']);

    // 3. Unprovisioned email is rejected when autoRegister is false
    const start1 = await ssoApp.request('/google/start?client=web');
    expect(start1.status).toBe(302);
    const authUrl1 = new URL(start1.headers.get('location')!);
    idp.setCapturedNonce(authUrl1.searchParams.get('nonce')!);
    const cb1 = await ssoApp.request(
      `/google/callback?code=abc&state=${encodeURIComponent(authUrl1.searchParams.get('state')!)}`,
      { headers: { Cookie: extractCookieHeader(start1) } }
    );
    expect(cb1.status).toBe(302);
    expect(cb1.headers.get('location')).toBe('/?sso_error=account_not_provisioned');

    // 4. Admin pre-creates an SSO-only user (no password) with matching email
    const createUserRes = await ctx.app.request('/api/admin/users', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        username: 'listener',
        email: 'listener@example.com',
        role: 'user',
      }),
    });
    expect(createUserRes.status).toBe(201);
    const createdUser = (await createUserRes.json()) as {
      user: { id: string; hasPassword: boolean; email: string };
    };
    expect(createdUser.user.hasPassword).toBe(false);
    expect(createdUser.user.email).toBe('listener@example.com');

    // Password login for SSO-only account is rejected
    const pwLoginRes = await ctx.app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'listener', password: 'anypassword123' }),
    });
    expect(pwLoginRes.status).toBe(401);

    // 5. Web SSO login matches by verified email, links identity, and sets session cookies
    const start2 = await ssoApp.request('/google/start?client=web');
    const authUrl2 = new URL(start2.headers.get('location')!);
    idp.setCapturedNonce(authUrl2.searchParams.get('nonce')!);
    const cb2 = await ssoApp.request(
      `/google/callback?code=abc&state=${encodeURIComponent(authUrl2.searchParams.get('state')!)}`,
      { headers: { Cookie: extractCookieHeader(start2) } }
    );
    expect(cb2.status).toBe(302);
    expect(cb2.headers.get('location')).toBe('/');
    expect(cb2.headers.get('set-cookie')).toContain('access_token=');

    // 6. Android SSO flow returns deep link with single-use ticket
    const start3 = await ssoApp.request('/google/start?client=android&deviceName=Pixel+9');
    const authUrl3 = new URL(start3.headers.get('location')!);
    idp.setCapturedNonce(authUrl3.searchParams.get('nonce')!);
    const cb3 = await ssoApp.request(
      `/google/callback?code=xyz&state=${encodeURIComponent(authUrl3.searchParams.get('state')!)}`,
      { headers: { Cookie: extractCookieHeader(start3) } }
    );
    expect(cb3.status).toBe(302);
    const deepLink = new URL(cb3.headers.get('location')!);
    expect(deepLink.protocol).toBe('audiobookserver:');
    const ticket = deepLink.searchParams.get('ticket')!;
    expect(ticket.length).toBeGreaterThan(10);

    // Exchange ticket once -> succeeds
    const exchange1 = await ssoApp.request('/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket, setCookies: false }),
    });
    expect(exchange1.status).toBe(200);
    const exchangeBody = (await exchange1.json()) as {
      accessToken: string;
      user: { username: string };
    };
    expect(exchangeBody.accessToken.length).toBeGreaterThan(10);
    expect(exchangeBody.user.username).toBe('listener');

    // Reusing ticket fails (single-use)
    const exchange2 = await ssoApp.request('/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket, setCookies: false }),
    });
    expect(exchange2.status).toBe(400);

    // 7. Enabling disableLocalLogin blocks non-admin password login, allows admin recovery
    const localUserRes = await ctx.app.request('/api/admin/users', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        username: 'localuser',
        password: 'password1234',
        role: 'user',
      }),
    });
    expect(localUserRes.status).toBe(201);

    const disableRes = await ctx.app.request('/api/admin/settings', {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ disableLocalLogin: true }),
    });
    expect(disableRes.status).toBe(200);

    const blockedLocalLogin = await ctx.app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'localuser', password: 'password1234' }),
    });
    expect(blockedLocalLogin.status).toBe(403);

    const adminRecoveryLogin = await ctx.app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'adminpass123' }),
    });
    expect(adminRecoveryLogin.status).toBe(200);

    // 8. OIDC Login CSRF binding rejects callbacks missing or mismatching the sso_oidc_csrf cookie
    const startMissingCookie = await ssoApp.request('/google/start?client=web');
    const missingCookieUrl = new URL(startMissingCookie.headers.get('location')!);
    const missingCookieCb = await ssoApp.request(
      `/google/callback?code=abc&state=${encodeURIComponent(missingCookieUrl.searchParams.get('state')!)}`
    );
    expect(missingCookieCb.status).toBe(302);
    expect(missingCookieCb.headers.get('location')).toBe('/?sso_error=invalid_state');
    expect(missingCookieCb.headers.get('set-cookie') ?? '').not.toContain('access_token=');

    const startWrongCookie = await ssoApp.request('/google/start?client=android');
    const wrongCookieUrl = new URL(startWrongCookie.headers.get('location')!);
    const wrongCookieCb = await ssoApp.request(
      `/google/callback?code=abc&state=${encodeURIComponent(wrongCookieUrl.searchParams.get('state')!)}`,
      { headers: { Cookie: 'sso_oidc_csrf=forged-csrf-token' } }
    );
    expect(wrongCookieCb.status).toBe(302);
    expect(wrongCookieCb.headers.get('location')).toBe(
      'audiobookserver://auth/sso-callback?error=invalid_state'
    );

    // 9. Android SSO PKCE binding: when code_challenge is provided on /start, /exchange requires matching codeVerifier
    const { createHash } = await import('node:crypto');
    const pkceVerifier = 'a'.repeat(48);
    const pkceChallenge = createHash('sha256').update(pkceVerifier).digest('base64url');
    const pkceStart = await ssoApp.request(
      `/google/start?client=android&code_challenge=${encodeURIComponent(pkceChallenge)}&code_challenge_method=S256`
    );
    expect(pkceStart.status).toBe(302);
    const pkceStartUrl = new URL(pkceStart.headers.get('location')!);
    idp.setCapturedNonce(pkceStartUrl.searchParams.get('nonce')!);
    const pkceCsrfCookie = extractCookieHeader(pkceStart);
    const pkceCb = await ssoApp.request(
      `/google/callback?code=valid-code&state=${encodeURIComponent(pkceStartUrl.searchParams.get('state')!)}`,
      { headers: { Cookie: pkceCsrfCookie } }
    );
    expect(pkceCb.status).toBe(302);
    const pkceTicket = new URL(pkceCb.headers.get('location')!).searchParams.get('ticket')!;
    expect(pkceTicket).toBeTruthy();

    // Missing codeVerifier -> 400 (ticket is consumed on failure)
    const missingVerifierRes = await ssoApp.request('/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket: pkceTicket, setCookies: false }),
    });
    expect(missingVerifierRes.status).toBe(400);

    // Fresh PKCE-bound ticket with matching codeVerifier -> 200
    const pkceStart2 = await ssoApp.request(
      `/google/start?client=android&code_challenge=${encodeURIComponent(pkceChallenge)}&code_challenge_method=S256`
    );
    const pkceStartUrl2 = new URL(pkceStart2.headers.get('location')!);
    idp.setCapturedNonce(pkceStartUrl2.searchParams.get('nonce')!);
    const pkceCsrfCookie2 = extractCookieHeader(pkceStart2);
    const pkceCb2 = await ssoApp.request(
      `/google/callback?code=valid-code&state=${encodeURIComponent(pkceStartUrl2.searchParams.get('state')!)}`,
      { headers: { Cookie: pkceCsrfCookie2 } }
    );
    const pkceTicket2 = new URL(pkceCb2.headers.get('location')!).searchParams.get('ticket')!;
    const okVerifierRes = await ssoApp.request('/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ticket: pkceTicket2,
        codeVerifier: pkceVerifier,
        setCookies: false,
      }),
    });
    expect(okVerifierRes.status).toBe(200);

    // 10. SSO /start enforces IP rate limiting (returns 429 after 30 requests in window)
    let got429 = false;
    for (let i = 0; i < 35; i += 1) {
      const r = await ssoApp.request('/google/start?client=web');
      if (r.status === 429) {
        got429 = true;
        expect(r.headers.get('retry-after')).toBeTruthy();
        break;
      }
    }
    expect(got429).toBe(true);
  });
});

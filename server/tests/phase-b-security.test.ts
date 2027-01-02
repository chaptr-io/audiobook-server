import { afterEach, describe, expect, it } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import {
  bookEbooks,
  books,
  libraries,
  libraryFolders,
  listeningSessions,
  readingProgress,
  ssoProviders,
  users,
} from '../src/db/schema';
import { encryptSecret } from '../src/lib/crypto';
import {
  clearOidcCaches,
  discoverOidcProvider,
  type FetchLike,
  verifyIdToken,
} from '../src/lib/oidc';
import { getClientIp } from '../src/lib/rate-limit';
import { SSO_CLIENT_SECRET_PURPOSE } from '../src/services/auth-sessions';
import { createSsoRoutes } from '../src/routes/sso';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

function decodeJwtPayload(token: string): Record<string, unknown> {
  const part = token.split('.')[1]!;
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>;
}

describe('Phase B security hardening regressions (F-05, F-10, F-11, F-12, F-19)', () => {
  let ctx: TestContext;

  afterEach(() => {
    clearOidcCaches();
    ctx?.cleanup();
  });

  it('canonicalizes IPv4-mapped and IPv6 /64 client IPs in getClientIp (F-05)', async () => {
    const app = new Hono();
    app.get('/ip', (c) =>
      c.text(getClientIp(c, { enabled: true, hops: 1, cidrs: [], trustCfHeader: false }))
    );

    const req = (xff: string, remote = '10.0.0.1') =>
      app.fetch(new Request('http://local/ip', { headers: { 'X-Forwarded-For': xff } }), {
        remoteAddress: remote,
      });

    expect(await (await req('::ffff:203.0.113.9')).text()).toBe('203.0.113.9');
    expect(await (await req('::ffff:cb00:7109')).text()).toBe('203.0.113.9');
    expect(await (await req('2001:0db8:0000:0001::1')).text()).toBe('2001:db8:0:1::/64');
    expect(await (await req('2001:db8:0:1:aaaa:bbbb:cccc:dddd')).text()).toBe('2001:db8:0:1::/64');
  });

  it('isolates ABS auth audience and shortens JWT TTL when x-return-tokens is true (F-10)', async () => {
    ctx = createTestContext({ ACCESS_TOKEN_TTL_SEC: '900', REFRESH_TOKEN_TTL_DAYS: '30' });
    const admin = await registerUser(ctx.app, 'admin');

    // Native token must be rejected by /abs/api/* and /abs/logout
    const meRes = await ctx.app.request('/abs/api/me', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(meRes.status).toBe(401);
    const logoutRes = await ctx.app.request('/abs/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(logoutRes.status).toBe(401);

    // Native session remains intact
    const nativeMe = await ctx.app.request('/api/auth/me', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(nativeMe.status).toBe(200);

    // ABS login with x-return-tokens: true gets <= 1 hour TTL; legacy gets ~30 days
    const modernRes = await ctx.app.request('/abs/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-return-tokens': 'true' },
      body: JSON.stringify({ username: 'admin', password: 'password1234' }),
    });
    expect(modernRes.status).toBe(200);
    const modernJson = (await modernRes.json()) as { user: { token: string; accessToken: string } };
    const modernPayload = decodeJwtPayload(modernJson.user.accessToken);
    expect(modernPayload.aud).toBe('abs');
    expect(Number(modernPayload.exp) - Number(modernPayload.iat)).toBeLessThanOrEqual(3600);

    const legacyRes = await ctx.app.request('/abs/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'password1234' }),
    });
    expect(legacyRes.status).toBe(200);
    const legacyJson = (await legacyRes.json()) as { user: { token: string } };
    const legacyPayload = decodeJwtPayload(legacyJson.user.token);
    expect(legacyPayload.aud).toBe('abs');
    expect(Number(legacyPayload.exp) - Number(legacyPayload.iat)).toBeGreaterThan(86_400 * 29);
  });

  it('filters revoked/explicit/trashed books in reading-progress and ABS stats/sessions, validates offset timestamps, and caps ABS bookmark titles (F-11, F-19)', async () => {
    ctx = createTestContext();
    await registerUser(ctx.app, 'admin');
    const listener = await registerUser(ctx.app, 'listener');
    const listenerId = listener.body.user.id;
    const defaultLib = ctx.deps.db.select().from(libraries).get()!;
    const folder = ctx.deps.db
      .select()
      .from(libraryFolders)
      .where(eq(libraryFolders.libraryId, defaultLib.id))
      .get();

    const makeBook = (title: string, explicit: boolean, trashedAt: string | null) => {
      const id = randomUUID();
      const ebookId = randomUUID();
      const now = new Date().toISOString();
      const dir = join(ctx.audiobooksDir, id);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'book.pdf'), '%PDF-1.7\n%%EOF');
      ctx.deps.db
        .insert(books)
        .values({
          id,
          libraryId: defaultLib.id,
          folderId: folder?.id ?? null,
          title,
          author: 'Author',
          durationSec: 1200,
          relativePath: id,
          isSingleFile: false,
          explicit,
          trashedAt,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      ctx.deps.db
        .insert(bookEbooks)
        .values({
          id: ebookId,
          bookId: id,
          relativePath: `${id}/book.pdf`,
          filename: 'book.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 14,
          sha256: id.replaceAll('-', ''),
          mtimeMs: Date.now(),
          isPrimary: true,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      ctx.deps.db
        .insert(readingProgress)
        .values({
          userId: listenerId,
          bookId: id,
          ebookId,
          fraction: 0.5,
          clientUpdatedAt: '2026-01-01T10:00:00.000Z',
          serverUpdatedAt: '2026-01-01T10:00:00.000Z',
        })
        .run();
      ctx.deps.db
        .insert(listeningSessions)
        .values({
          id: randomUUID(),
          userId: listenerId,
          libraryId: defaultLib.id,
          bookId: id,
          bookTitle: title,
          bookAuthor: 'Author',
          startedAt: '2026-01-01T10:00:00.000Z',
          endedAt: '2026-01-01T10:10:00.000Z',
          timeListeningSec: 600,
          startPositionSec: 0,
          endPositionSec: 600,
          createdAt: '2026-01-01T10:10:00.000Z',
          updatedAt: '2026-01-01T10:10:00.000Z',
        })
        .run();
      return { id, ebookId };
    };

    const allowed = makeBook('Allowed Book', false, null);
    makeBook('Explicit Book', true, null);
    makeBook('Trashed Book', false, new Date().toISOString());

    // Revoke explicit access
    ctx.deps.db
      .update(users)
      .set({ canAccessExplicit: false })
      .where(eq(users.id, listenerId))
      .run();

    const userHeaders = {
      Authorization: `Bearer ${listener.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // Offset timestamp accepted on PUT and since
    const putRes = await ctx.app.request(
      `/api/books/${allowed.id}/ebooks/${allowed.ebookId}/reading-progress`,
      {
        method: 'PUT',
        headers: userHeaders,
        body: JSON.stringify({
          fraction: 0.6,
          updatedAt: '2026-01-01T12:00:00+02:00',
        }),
      }
    );
    expect(putRes.status).toBe(200);

    const rpRes = await ctx.app.request(
      `/api/reading-progress?since=${encodeURIComponent('2025-12-31T23:00:00-02:00')}`,
      { headers: userHeaders }
    );
    expect(rpRes.status).toBe(200);
    const rpJson = (await rpRes.json()) as { items: Array<{ bookId: string }> };
    expect(rpJson.items.map((i) => i.bookId)).toEqual([allowed.id]);

    const badSince = await ctx.app.request('/api/reading-progress?since=not-a-timestamp', {
      headers: userHeaders,
    });
    expect(badSince.status).toBe(400);

    // ABS listening stats / sessions / year stats filter out explicit & trashed books
    const absLogin = await ctx.app.request('/abs/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-return-tokens': 'true' },
      body: JSON.stringify({ username: 'listener', password: 'password1234' }),
    });
    const absToken = ((await absLogin.json()) as { user: { accessToken: string } }).user
      .accessToken;
    const absHeaders = { Authorization: `Bearer ${absToken}`, 'Content-Type': 'application/json' };

    const statsRes = await ctx.app.request('/abs/api/me/listening-stats', { headers: absHeaders });
    expect(statsRes.status).toBe(200);
    const statsJson = (await statsRes.json()) as {
      totalTime: number;
      recentSessions: Array<{ libraryItemId: string }>;
    };
    expect(statsJson.totalTime).toBe(600);
    expect(statsJson.recentSessions.map((s) => s.libraryItemId)).toEqual([allowed.id]);

    const sessionsRes = await ctx.app.request(
      '/abs/api/me/listening-sessions?page=0&itemsPerPage=10',
      {
        headers: absHeaders,
      }
    );
    expect(sessionsRes.status).toBe(200);
    const sessionsJson = (await sessionsRes.json()) as {
      total: number;
      sessions: Array<{ libraryItemId: string }>;
    };
    expect(sessionsJson.total).toBe(1);
    expect(sessionsJson.sessions.map((s) => s.libraryItemId)).toEqual([allowed.id]);

    const yearRes = await ctx.app.request('/abs/api/stats/year/2026', { headers: absHeaders });
    expect(yearRes.status).toBe(200);
    const yearJson = (await yearRes.json()) as { totalListeningTime: number };
    expect(yearJson.totalListeningTime).toBe(600);

    // ABS bookmark title > 500 chars rejected with 400
    const longBm = await ctx.app.request(`/abs/api/me/item/${allowed.id}/bookmark`, {
      method: 'POST',
      headers: absHeaders,
      body: JSON.stringify({ time: 10, title: 'x'.repeat(501) }),
    });
    expect(longBm.status).toBe(400);
  });

  it('rejects mismatched OIDC discovery issuer, invalid multi-aud azp, and admin email auto-link (F-12)', async () => {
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
    const pubJwk = (await crypto.subtle.exportKey('jwk', keyPair.publicKey)) as JsonWebKey & {
      kid?: string;
      alg?: string;
      use?: string;
    };
    pubJwk.kid = 'k1';
    pubJwk.alg = 'RS256';
    pubJwk.use = 'sig';

    const signToken = async (claims: Record<string, unknown>) => {
      const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'k1' })).toString(
        'base64url'
      );
      const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
      const sig = await crypto.subtle.sign(
        'RSASSA-PKCS1-v1_5',
        keyPair.privateKey,
        new TextEncoder().encode(`${header}.${body}`)
      );
      return `${header}.${body}.${Buffer.from(sig).toString('base64url')}`;
    };

    const issuer = 'https://idp.example';
    const mismatchFetch: FetchLike = async () =>
      Response.json({
        issuer: 'https://other-idp.example',
        authorization_endpoint: `${issuer}/auth`,
        token_endpoint: `${issuer}/token`,
        jwks_uri: `${issuer}/jwks`,
      });
    await expect(discoverOidcProvider(issuer, mismatchFetch, true)).rejects.toThrow(
      /issuer mismatch/i
    );

    const nowSec = Math.floor(Date.now() / 1000);
    const multiAudNoAzp = await signToken({
      iss: issuer,
      aud: ['other-client', 'my-client'],
      exp: nowSec + 300,
      nonce: 'n1',
      sub: 's1',
    });
    const jwksFetch: FetchLike = async () => Response.json({ keys: [pubJwk] });
    await expect(
      verifyIdToken(
        {
          idToken: multiAudNoAzp,
          expectedIssuer: issuer,
          expectedAudience: 'my-client',
          expectedNonce: 'n1',
          jwksUri: `${issuer}/jwks`,
        },
        jwksFetch
      )
    ).rejects.toThrow(/azp/i);

    const wrongAzp = await signToken({
      iss: issuer,
      aud: ['my-client'],
      azp: 'attacker-client',
      exp: nowSec + 300,
      nonce: 'n1',
      sub: 's1',
    });
    await expect(
      verifyIdToken(
        {
          idToken: wrongAzp,
          expectedIssuer: issuer,
          expectedAudience: 'my-client',
          expectedNonce: 'n1',
          jwksUri: `${issuer}/jwks`,
        },
        jwksFetch
      )
    ).rejects.toThrow(/azp/i);

    // Admin verified-email auto-link is denied
    ctx = createTestContext();
    const adminReg = await registerUser(ctx.app, 'admin');
    ctx.deps.db
      .update(users)
      .set({ email: 'admin@example.com', emailLower: 'admin@example.com' })
      .where(eq(users.id, adminReg.body.user.id))
      .run();

    let capturedNonce = '';
    const ssoFetch: FetchLike = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === `${issuer}/.well-known/openid-configuration`) {
        return Response.json({
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/jwks`,
        });
      }
      if (url === `${issuer}/jwks`) return Response.json({ keys: [pubJwk] });
      if (url === `${issuer}/token`) {
        const idToken = await signToken({
          iss: issuer,
          aud: 'my-client',
          azp: 'my-client',
          exp: Math.floor(Date.now() / 1000) + 300,
          nonce: capturedNonce,
          sub: 'evil-idp-sub',
          email: 'admin@example.com',
          email_verified: true,
        });
        return Response.json({ id_token: idToken, access_token: 'tok' });
      }
      return new Response('not found', { status: 404 });
    };

    const now = new Date().toISOString();
    ctx.deps.db
      .insert(ssoProviders)
      .values({
        id: randomUUID(),
        slug: 'idp',
        displayName: 'Test IdP',
        preset: 'generic',
        issuerUrl: issuer,
        clientId: 'my-client',
        clientSecretEncrypted: encryptSecret(
          'secret',
          ctx.config.JWT_SECRET,
          SSO_CLIENT_SECRET_PURPOSE
        ),
        enabled: true,
        autoRegister: true,
        scopes: 'openid email profile',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const ssoApp = new Hono();
    ssoApp.route('/api/auth/sso', createSsoRoutes(ctx.deps, ssoFetch));

    const startRes = await ssoApp.request('/api/auth/sso/idp/start');
    expect(startRes.status).toBe(302);
    const authUrl = new URL(startRes.headers.get('location')!);
    capturedNonce = authUrl.searchParams.get('nonce')!;
    const state = authUrl.searchParams.get('state')!;
    const setCookie = startRes.headers.get('set-cookie')!;
    const csrfCookie = setCookie.split(';')[0]!;

    const cbRes = await ssoApp.request(
      `/api/auth/sso/idp/callback?code=abc&state=${encodeURIComponent(state)}`,
      { headers: { Cookie: csrfCookie } }
    );
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.get('location')).toBe('/?sso_error=admin_auto_link_denied');
  });
});

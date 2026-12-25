import { createHash, timingSafeEqual } from 'node:crypto';
import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { and, eq } from 'drizzle-orm';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { ssoProviders, type User, userIdentities, users } from '../db/schema';
import { decryptSecret, generateId } from '../lib/crypto';
import {
  buildAuthorizationUrl,
  deriveUniqueUsername,
  discoverOidcProvider,
  evaluateSsoAccessPolicy,
  exchangeAuthorizationCode,
  extractOidcClaims,
  type FetchLike,
  fetchOidcUserInfo,
  generateOidcToken,
  generatePkcePair,
  verifyIdToken,
} from '../lib/oidc';
import { createRateLimiter, getClientIp, setRateLimitHeaders } from '../lib/rate-limit';
import { getRequestOrigin, isRequestSecure } from '../lib/request-security';
import { recordActivity } from '../services/activity-log';
import type { AppDependencies, HonoEnv } from '../types';
import { createDeviceSession } from './auth';
import { AuthTokensResponseSchema, ErrorSchema } from './schemas';

export const SSO_CLIENT_SECRET_PURPOSE = 'sso-client-secret';
export const ANDROID_SSO_CALLBACK_URI = 'audiobookserver://auth/sso-callback';

/**
 * Verifies at least one enabled SSO provider has a usable (decryptable) client secret.
 * Prevents full sign-in lockout when a backup archive is restored onto a new host with
 * a newly generated `.jwt-secret` while `disable_local_login` was enabled.
 */
export function hasUsableEnabledSsoProvider(db: AppDependencies['db'], jwtSecret: string): boolean {
  const providers = db
    .select({
      slug: ssoProviders.slug,
      clientSecretEncrypted: ssoProviders.clientSecretEncrypted,
    })
    .from(ssoProviders)
    .where(eq(ssoProviders.enabled, true))
    .all();
  if (providers.length === 0) return false;

  let undecryptableCount = 0;
  for (const p of providers) {
    if (!p.clientSecretEncrypted) {
      return true;
    }
    try {
      const decrypted = decryptSecret(
        p.clientSecretEncrypted,
        jwtSecret,
        SSO_CLIENT_SECRET_PURPOSE
      );
      if (decrypted.length > 0) {
        return true;
      }
    } catch {
      undecryptableCount++;
    }
  }
  if (undecryptableCount > 0) {
    console.warn(
      `[sso] ${undecryptableCount} enabled SSO provider(s) cannot decrypt client secrets with the current JWT_SECRET (e.g., after restoring a backup onto a new host). Falling back to allow local login until SSO secrets are re-entered.`
    );
  }
  return false;
}

const OIDC_TX_TTL_MS = 10 * 60 * 1000;
const ANDROID_TICKET_TTL_MS = 60 * 1000;
const MAX_PENDING_ENTRIES = 1000;
const OIDC_CSRF_COOKIE_NAME = 'sso_oidc_csrf';
const OIDC_CSRF_COOKIE_PATH = '/api/auth/sso';

interface PendingOidcTransaction {
  providerId: string;
  providerSlug: string;
  codeVerifier: string;
  nonce: string;
  csrfToken: string;
  redirectUri: string;
  client: 'web' | 'android';
  deviceName?: string;
  clientCodeChallenge?: string;
  expiresAtMs: number;
}

interface PendingAndroidTicket {
  userId: string;
  providerName: string;
  deviceName?: string;
  clientCodeChallenge?: string;
  expiresAtMs: number;
}

const ExchangeBodySchema = z
  .object({
    ticket: z.string().min(1),
    deviceName: z.string().trim().max(120).optional(),
    setCookies: z.boolean().optional().default(true),
    codeVerifier: z.string().trim().min(43).max(128).optional(),
  })
  .openapi('SsoExchangeRequest');

const exchangeRoute = createRoute({
  method: 'post',
  path: '/exchange',
  tags: ['Auth'],
  summary: 'Exchange a single-use Android SSO ticket for session tokens',
  request: {
    body: {
      content: { 'application/json': { schema: ExchangeBodySchema } },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'SSO ticket exchanged for access and refresh tokens',
      content: { 'application/json': { schema: AuthTokensResponseSchema } },
    },
    400: {
      description: 'Invalid or expired ticket',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'User account not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'User account is disabled',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    429: {
      description: 'Too many requests',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

function pruneExpiredEntries<T extends { expiresAtMs: number }>(
  map: Map<string, T>,
  nowMs: number
): void {
  for (const [key, value] of map.entries()) {
    if (value.expiresAtMs <= nowMs) {
      map.delete(key);
    }
  }
}

function pruneMap<T extends { expiresAtMs: number }>(map: Map<string, T>, nowMs: number): void {
  pruneExpiredEntries(map, nowMs);
  while (map.size >= MAX_PENDING_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

function buildErrorRedirect(client: 'web' | 'android', code: string): string {
  const encoded = encodeURIComponent(code);
  if (client === 'android') {
    return `${ANDROID_SSO_CALLBACK_URI}?error=${encoded}`;
  }
  return `/?sso_error=${encoded}`;
}

export function createSsoRoutes(deps: AppDependencies, fetchFn: FetchLike = fetch) {
  const app = new OpenAPIHono<HonoEnv>();
  const pendingTxs = new Map<string, PendingOidcTransaction>();
  const pendingTickets = new Map<string, PendingAndroidTicket>();
  const SSO_WINDOW_MS = 60_000;
  const ssoStartLimiter = createRateLimiter({ windowMs: SSO_WINDOW_MS, max: 30 });
  const ssoCallbackLimiter = createRateLimiter({ windowMs: SSO_WINDOW_MS, max: 30 });
  const ssoExchangeLimiter = createRateLimiter({ windowMs: SSO_WINDOW_MS, max: 30 });

  const makeSsoRateLimit =
    (limiter: ReturnType<typeof createRateLimiter>, scope: string, method: 'GET' | 'POST') =>
    async (c: import('hono').Context<HonoEnv>, next: () => Promise<void>) => {
      if (c.req.method !== method) {
        await next();
        return;
      }
      const ip = getClientIp(c, deps.config.trustProxyPolicy ?? deps.config.TRUST_PROXY);
      const result = limiter.check(`${scope}:${ip}`);
      setRateLimitHeaders(c, result);
      if (!result.allowed) {
        return c.json({ error: 'Too many requests. Please try again later.' }, 429);
      }
      await next();
    };

  app.use('/:slug/start', makeSsoRateLimit(ssoStartLimiter, 'sso-start', 'GET'));
  app.use('/:slug/callback', makeSsoRateLimit(ssoCallbackLimiter, 'sso-callback', 'GET'));
  app.use('/exchange', makeSsoRateLimit(ssoExchangeLimiter, 'sso-exchange', 'POST'));

  const ssoStartRoute = createRoute({
    method: 'get',
    path: '/{slug}/start',
    tags: ['Auth'],
    summary: 'Initiate OIDC SSO authorization redirect for a provider',
    request: {
      params: z.object({ slug: z.string().trim().min(1).max(64) }),
      query: z.object({
        client: z.enum(['web', 'android']).optional(),
        deviceName: z.string().trim().max(120).optional(),
        code_challenge: z
          .string()
          .trim()
          .regex(/^[A-Za-z0-9_-]{43,128}$/)
          .optional(),
        code_challenge_method: z.literal('S256').optional(),
      }),
    },
    responses: {
      302: { description: 'Redirect to identity provider or error page' },
      429: {
        description: 'Too many requests',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  app.openapi(ssoStartRoute, async (c) => {
    const slug = c.req.valid('param').slug.toLowerCase();
    const { client, deviceName, code_challenge: clientCodeChallenge } = c.req.valid('query');
    const clientParam = client === 'android' ? 'android' : 'web';

    const provider = deps.db
      .select()
      .from(ssoProviders)
      .where(and(eq(ssoProviders.slug, slug), eq(ssoProviders.enabled, true)))
      .get();

    if (!provider) {
      return c.redirect(buildErrorRedirect(clientParam, 'provider_not_found'), 302);
    }

    try {
      const discovery = await discoverOidcProvider(provider.issuerUrl, fetchFn);
      const { codeVerifier, codeChallenge } = generatePkcePair();
      const state = generateOidcToken(24);
      const nonce = generateOidcToken(24);
      const csrfToken = generateOidcToken(24);
      const origin = getRequestOrigin(c, deps.config);
      const redirectUri = `${origin}/api/auth/sso/${encodeURIComponent(provider.slug)}/callback`;

      const nowMs = Date.now();
      pruneExpiredEntries(pendingTxs, nowMs);
      if (pendingTxs.size >= MAX_PENDING_ENTRIES) {
        c.header('Retry-After', '30');
        return c.json(
          { error: 'Too many active sign-in requests. Please try again shortly.' },
          503 as never
        );
      }
      pendingTxs.set(state, {
        providerId: provider.id,
        providerSlug: provider.slug,
        codeVerifier,
        nonce,
        csrfToken,
        redirectUri,
        client: clientParam,
        deviceName,
        ...(clientParam === 'android' && clientCodeChallenge ? { clientCodeChallenge } : {}),
        expiresAtMs: nowMs + OIDC_TX_TTL_MS,
      });

      setCookie(c, OIDC_CSRF_COOKIE_NAME, csrfToken, {
        httpOnly: true,
        sameSite: 'Lax',
        secure: isRequestSecure(c, deps.config),
        path: OIDC_CSRF_COOKIE_PATH,
        maxAge: Math.floor(OIDC_TX_TTL_MS / 1000),
      });

      const authUrl = buildAuthorizationUrl({
        authorizationEndpoint: discovery.authorization_endpoint,
        clientId: provider.clientId,
        redirectUri,
        scopes: provider.scopes,
        state,
        nonce,
        codeChallenge,
      });

      return c.redirect(authUrl, 302);
    } catch {
      return c.redirect(buildErrorRedirect(clientParam, 'provider_discovery_failed'), 302);
    }
  });

  const ssoCallbackRoute = createRoute({
    method: 'get',
    path: '/{slug}/callback',
    tags: ['Auth'],
    summary: 'Handle OIDC SSO authorization callback from identity provider',
    request: {
      params: z.object({ slug: z.string().trim().min(1).max(64) }),
      query: z.object({
        state: z.string().optional(),
        code: z.string().optional(),
        error: z.string().optional(),
      }),
    },
    responses: {
      302: { description: 'Redirect to app with session or Android SSO ticket' },
      429: {
        description: 'Too many requests',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  app.openapi(ssoCallbackRoute, async (c) => {
    const slug = c.req.valid('param').slug.toLowerCase();
    const query = c.req.valid('query');
    const state = query.state?.trim() ?? '';
    const code = query.code?.trim() ?? '';
    const idpError = query.error?.trim();
    const csrfCookie = getCookie(c, OIDC_CSRF_COOKIE_NAME) ?? '';

    deleteCookie(c, OIDC_CSRF_COOKIE_NAME, {
      path: OIDC_CSRF_COOKIE_PATH,
      secure: isRequestSecure(c, deps.config),
      sameSite: 'Lax',
    });

    const tx = state ? pendingTxs.get(state) : undefined;
    if (state) {
      pendingTxs.delete(state);
    }

    const clientMode = tx?.client ?? 'web';
    const nowMs = Date.now();
    const cookieBuf = Buffer.from(csrfCookie, 'utf8');
    const expectedBuf = tx ? Buffer.from(tx.csrfToken, 'utf8') : null;
    const csrfValid =
      expectedBuf !== null &&
      cookieBuf.length > 0 &&
      cookieBuf.length === expectedBuf.length &&
      timingSafeEqual(cookieBuf, expectedBuf);

    if (!tx || tx.expiresAtMs <= nowMs || tx.providerSlug !== slug || !csrfValid) {
      return c.redirect(buildErrorRedirect(clientMode, 'invalid_state'), 302);
    }

    if (idpError) {
      return c.redirect(buildErrorRedirect(clientMode, 'idp_denied'), 302);
    }

    if (!code) {
      return c.redirect(buildErrorRedirect(clientMode, 'missing_code'), 302);
    }

    const provider = deps.db
      .select()
      .from(ssoProviders)
      .where(and(eq(ssoProviders.id, tx.providerId), eq(ssoProviders.enabled, true)))
      .get();

    if (!provider) {
      return c.redirect(buildErrorRedirect(clientMode, 'provider_not_found'), 302);
    }

    let clientSecret: string | null = null;
    if (provider.clientSecretEncrypted) {
      try {
        clientSecret = decryptSecret(
          provider.clientSecretEncrypted,
          deps.config.JWT_SECRET,
          SSO_CLIENT_SECRET_PURPOSE
        );
      } catch {
        return c.redirect(buildErrorRedirect(clientMode, 'provider_misconfigured'), 302);
      }
    }

    try {
      const discovery = await discoverOidcProvider(provider.issuerUrl, fetchFn);
      const tokenResult = await exchangeAuthorizationCode(
        {
          tokenEndpoint: discovery.token_endpoint,
          code,
          redirectUri: tx.redirectUri,
          clientId: provider.clientId,
          clientSecret,
          codeVerifier: tx.codeVerifier,
        },
        fetchFn
      );

      const idTokenPayload = await verifyIdToken(
        {
          idToken: tokenResult.idToken,
          expectedIssuer: discovery.issuer,
          expectedAudience: provider.clientId,
          expectedNonce: tx.nonce,
          jwksUri: discovery.jwks_uri,
        },
        fetchFn
      );

      let userInfoPayload: Record<string, unknown> | null = null;
      const needsUserInfo =
        Boolean(discovery.userinfo_endpoint) &&
        Boolean(tokenResult.accessToken) &&
        (typeof idTokenPayload.email !== 'string' ||
          idTokenPayload[provider.groupsClaim] === undefined);

      if (needsUserInfo && discovery.userinfo_endpoint && tokenResult.accessToken) {
        userInfoPayload = await fetchOidcUserInfo(
          discovery.userinfo_endpoint,
          tokenResult.accessToken,
          fetchFn
        );
      }

      const claims = extractOidcClaims(idTokenPayload, userInfoPayload, provider.groupsClaim);
      const policy = evaluateSsoAccessPolicy(provider, claims);
      if (!policy.allowed) {
        const ssoUa = c.req.header('user-agent')?.slice(0, 160);
        const rawSsoIp = getClientIp(c, deps.config.trustProxyPolicy ?? deps.config.TRUST_PROXY);
        const ssoIp =
          rawSsoIp && rawSsoIp !== 'unknown' && rawSsoIp !== 'direct'
            ? rawSsoIp.slice(0, 64)
            : undefined;
        recordActivity(deps.db, {
          category: 'auth',
          action: 'sso_login_denied',
          status: 'failed',
          summary: `SSO sign-in denied by ${provider.displayName} policy (${policy.code})`,
          details: {
            providerName: provider.displayName,
            providerSlug: provider.slug,
            client: clientMode,
            reason: policy.code,
            email: claims.email,
            ...(ssoIp ? { ip: ssoIp } : {}),
            ...(ssoUa ? { userAgent: ssoUa } : {}),
          },
        });
        return c.redirect(buildErrorRedirect(clientMode, policy.code), 302);
      }

      const nowIso = new Date().toISOString();
      const resolved = deps.db.transaction(
        (): { ok: true; user: User; created: boolean } | { ok: false; code: string } => {
          // 1. Existing linked identity by (providerId, subject)
          const existingIdentity = deps.db
            .select()
            .from(userIdentities)
            .where(
              and(
                eq(userIdentities.providerId, provider.id),
                eq(userIdentities.subject, claims.subject)
              )
            )
            .get();

          if (existingIdentity) {
            const user = deps.db
              .select()
              .from(users)
              .where(eq(users.id, existingIdentity.userId))
              .get();
            if (!user) {
              return { ok: false, code: 'account_not_provisioned' };
            }
            if (!user.isActive) {
              return { ok: false, code: 'account_disabled' };
            }
            deps.db
              .update(userIdentities)
              .set({
                email: claims.email ?? existingIdentity.email,
                lastLoginAt: nowIso,
              })
              .where(eq(userIdentities.id, existingIdentity.id))
              .run();
            return { ok: true, user, created: false };
          }

          // 2. Match pre-created user by verified email
          if (claims.email && claims.emailVerified) {
            const emailLower = claims.email.toLowerCase();
            const matchedUser = deps.db
              .select()
              .from(users)
              .where(eq(users.emailLower, emailLower))
              .get();

            if (matchedUser) {
              if (!matchedUser.isActive) {
                return { ok: false, code: 'account_disabled' };
              }
              deps.db
                .insert(userIdentities)
                .values({
                  id: generateId(),
                  userId: matchedUser.id,
                  providerId: provider.id,
                  subject: claims.subject,
                  email: claims.email,
                  createdAt: nowIso,
                  lastLoginAt: nowIso,
                })
                .run();
              return { ok: true, user: matchedUser, created: false };
            }
          }

          // 3. Optional auto-register (JIT provisioning)
          if (provider.autoRegister) {
            const username = deriveUniqueUsername(deps.db, claims.usernameHint, claims.email);
            const verifiedEmail = claims.emailVerified && claims.email ? claims.email : null;
            const userId = generateId();
            const newUser: User = {
              id: userId,
              username,
              usernameLower: username.toLowerCase(),
              email: verifiedEmail,
              emailLower: verifiedEmail ? verifiedEmail.toLowerCase() : null,
              passwordHash: null,
              role: 'user',
              isActive: true,
              canAccessAllLibraries: true,
              canDownload: true,
              canAccessExplicit: true,
              createdAt: nowIso,
              updatedAt: nowIso,
            };
            deps.db.insert(users).values(newUser).run();
            deps.db
              .insert(userIdentities)
              .values({
                id: generateId(),
                userId,
                providerId: provider.id,
                subject: claims.subject,
                email: claims.email,
                createdAt: nowIso,
                lastLoginAt: nowIso,
              })
              .run();
            return { ok: true, user: newUser, created: true };
          }

          return {
            ok: false,
            code:
              claims.email && !claims.emailVerified
                ? 'email_unverified'
                : 'account_not_provisioned',
          };
        }
      );

      const ssoUa = c.req.header('user-agent')?.slice(0, 160);
      const rawSsoIp = getClientIp(c, deps.config.trustProxyPolicy ?? deps.config.TRUST_PROXY);
      const ssoIp =
        rawSsoIp && rawSsoIp !== 'unknown' && rawSsoIp !== 'direct'
          ? rawSsoIp.slice(0, 64)
          : undefined;

      if (!resolved.ok) {
        recordActivity(deps.db, {
          category: 'auth',
          action: 'sso_login_denied',
          status: 'failed',
          summary: `SSO sign-in rejected via ${provider.displayName} (${resolved.code})`,
          details: {
            providerName: provider.displayName,
            providerSlug: provider.slug,
            client: clientMode,
            reason: resolved.code,
            email: claims.email,
            ...(ssoIp ? { ip: ssoIp } : {}),
            ...(ssoUa ? { userAgent: ssoUa } : {}),
          },
        });
        return c.redirect(buildErrorRedirect(clientMode, resolved.code), 302);
      }

      recordActivity(deps.db, {
        category: 'auth',
        action: resolved.created ? 'sso_auto_register' : 'sso_login',
        status: 'info',
        actorUserId: resolved.user.id,
        actorUsername: resolved.user.username,
        summary: resolved.created
          ? `Auto-registered ${resolved.user.username} via ${provider.displayName}`
          : `${resolved.user.username} signed in via ${provider.displayName}`,
        details: {
          providerName: provider.displayName,
          providerSlug: provider.slug,
          client: clientMode,
          ...(claims.email ? { email: claims.email } : {}),
          ...(ssoIp ? { ip: ssoIp } : {}),
          ...(ssoUa ? { userAgent: ssoUa } : {}),
        },
      });

      if (clientMode === 'android') {
        const ticket = generateOidcToken(32);
        const ticketNowMs = Date.now();
        pruneMap(pendingTickets, ticketNowMs);
        pendingTickets.set(ticket, {
          userId: resolved.user.id,
          providerName: provider.displayName,
          deviceName: tx.deviceName,
          ...(tx.clientCodeChallenge ? { clientCodeChallenge: tx.clientCodeChallenge } : {}),
          expiresAtMs: ticketNowMs + ANDROID_TICKET_TTL_MS,
        });
        return c.redirect(`${ANDROID_SSO_CALLBACK_URI}?ticket=${encodeURIComponent(ticket)}`, 302);
      }

      await createDeviceSession(c, deps, resolved.user, tx.deviceName ?? 'Web Browser', true);
      return c.redirect('/', 302);
    } catch {
      return c.redirect(buildErrorRedirect(clientMode, 'token_exchange_failed'), 302);
    }
  });

  app.openapi(exchangeRoute, async (c) => {
    const body = c.req.valid('json');
    const ticketEntry = pendingTickets.get(body.ticket);
    pendingTickets.delete(body.ticket);

    if (!ticketEntry || ticketEntry.expiresAtMs <= Date.now()) {
      return c.json({ error: 'Invalid or expired SSO exchange ticket' }, 400);
    }

    // COMPAT(android < 1.16.8): older APKs omit PKCE code_challenge/code_verifier on Android SSO.
    // Whenever a client binds the SSO start request with code_challenge, enforce matching codeVerifier.
    if (ticketEntry.clientCodeChallenge) {
      if (!body.codeVerifier) {
        return c.json({ error: 'Missing PKCE codeVerifier for SSO exchange ticket' }, 400);
      }
      const computedChallenge = createHash('sha256').update(body.codeVerifier).digest('base64url');
      const expectedBuf = Buffer.from(ticketEntry.clientCodeChallenge, 'utf8');
      const actualBuf = Buffer.from(computedChallenge, 'utf8');
      if (expectedBuf.length !== actualBuf.length || !timingSafeEqual(expectedBuf, actualBuf)) {
        return c.json({ error: 'Invalid PKCE codeVerifier for SSO exchange ticket' }, 400);
      }
    }

    const user = deps.db.select().from(users).where(eq(users.id, ticketEntry.userId)).get();
    if (!user) {
      return c.json({ error: 'User account not found' }, 401);
    }
    if (!user.isActive) {
      return c.json({ error: 'Account is disabled', code: 'account_disabled' }, 403);
    }

    const sessionResult = await createDeviceSession(
      c,
      deps,
      user,
      body.deviceName ?? ticketEntry.deviceName ?? 'Android App',
      body.setCookies,
      true
    );

    return c.json(sessionResult, 200);
  });

  return app;
}

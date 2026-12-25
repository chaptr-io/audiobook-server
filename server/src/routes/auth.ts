import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, count, desc, eq, gt, isNull, ne } from 'drizzle-orm';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { sessions, ssoProviders, type User, users } from '../db/schema';
import {
  readSavedAccountJar,
  removeSavedAccountFromJar,
  upsertSavedAccountInJar,
} from '../lib/account-jar';
import { getAllowRegistration, getDisableLocalLogin } from '../lib/app-settings';
import { generateId, generateRefreshToken, sha256Hex } from '../lib/crypto';
import { signAccessToken } from '../lib/jwt';
import { loadUserAllowedLibraryIds, serializeUserPermissions } from '../lib/permissions';
import {
  createAccountLockoutTracker,
  createRateLimiter,
  getClientIp,
  setRateLimitHeaders,
} from '../lib/rate-limit';
import { isRequestSecure } from '../lib/request-security';
import {
  ACCESS_COOKIE_NAME,
  createAuthMiddleware,
  invalidateAuthCacheForSession,
  invalidateAuthCacheForUser,
  REFRESH_COOKIE_NAME,
} from '../middleware/auth';
import { recordActivity } from '../services/activity-log';
import type { AppDependencies, HonoEnv } from '../types';
import {
  AuthStatusSchema,
  AuthTokensResponseSchema,
  ErrorSchema,
  SessionSchema,
  UserSchema,
} from './schemas';

const RegisterBodySchema = z
  .object({
    username: z
      .string()
      .trim()
      .min(3, 'Username must be at least 3 characters')
      .max(64, 'Username must be at most 64 characters')
      .regex(/^[a-zA-Z0-9._-]+$/, 'Username may only contain letters, numbers, ., _, -'),
    password: z.string().min(8, 'Password must be at least 8 characters').max(256),
    deviceName: z.string().trim().max(120).optional(),
    setCookies: z.boolean().optional().default(true),
    includeTokens: z.boolean().optional(),
  })
  .openapi('RegisterRequest');

const LoginBodySchema = z
  .object({
    username: z.string().trim().min(1),
    password: z.string().min(1),
    deviceName: z.string().trim().max(120).optional(),
    setCookies: z.boolean().optional().default(true),
    includeTokens: z.boolean().optional(),
  })
  .openapi('LoginRequest');

const RefreshBodySchema = z
  .object({
    refreshToken: z.string().min(1).optional(),
    userId: z.string().min(1).optional(),
    setCookies: z.boolean().optional().default(true),
  })
  .openapi('RefreshRequest');

const LogoutBodySchema = z
  .object({
    refreshToken: z.string().min(1).optional(),
  })
  .openapi('LogoutRequest');

const ChangePasswordBodySchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required'),
    newPassword: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .max(256, 'Password must be at most 256 characters'),
  })
  .openapi('ChangePasswordRequest');

export interface SerializedUserSsoIdentity {
  id: string;
  providerId: string;
  providerSlug: string;
  providerName: string;
  providerPreset: 'google' | 'pocket_id' | 'authentik' | 'generic';
  subject: string;
  email: string | null;
  createdAt: string;
  lastLoginAt: string;
}

export function serializeUser(
  u: Pick<
    User,
    | 'id'
    | 'username'
    | 'email'
    | 'passwordHash'
    | 'role'
    | 'isActive'
    | 'canAccessAllLibraries'
    | 'canDownload'
    | 'canAccessExplicit'
    | 'createdAt'
  >,
  allowedLibraryIds: string[] = [],
  effective = true,
  ssoIdentities?: SerializedUserSsoIdentity[]
) {
  return {
    id: u.id,
    username: u.username,
    email: u.email ?? null,
    hasPassword: Boolean(u.passwordHash),
    role: u.role,
    isActive: u.isActive,
    permissions: serializeUserPermissions(u, allowedLibraryIds, effective),
    ...(ssoIdentities !== undefined ? { ssoIdentities } : {}),
    createdAt: u.createdAt,
  };
}

function setAuthCookies(
  c: Context,
  deps: AppDependencies,
  accessToken: string,
  refreshToken: string
): void {
  const secure = isRequestSecure(c, deps.config);
  setCookie(c, ACCESS_COOKIE_NAME, accessToken, {
    httpOnly: true,
    sameSite: 'Lax',
    secure,
    path: '/',
    maxAge: deps.config.ACCESS_TOKEN_TTL_SEC,
  });
  setCookie(c, REFRESH_COOKIE_NAME, refreshToken, {
    httpOnly: true,
    sameSite: 'Lax',
    secure,
    path: '/api/auth',
    maxAge: deps.config.REFRESH_TOKEN_TTL_DAYS * 86400,
  });
}

function clearAuthCookies(c: Context, deps: AppDependencies): void {
  const secure = isRequestSecure(c, deps.config);
  deleteCookie(c, ACCESS_COOKIE_NAME, { path: '/', secure, sameSite: 'Lax' });
  deleteCookie(c, REFRESH_COOKIE_NAME, { path: '/api/auth', secure, sameSite: 'Lax' });
}

export const MAX_REFRESH_GRACE_ENTRIES = 5_000;

export function pruneExpiredGraceEntries(
  deps: AppDependencies,
  maxEntries = MAX_REFRESH_GRACE_ENTRIES
): void {
  const nowMs = Date.now();
  for (const [k, v] of deps.refreshGraceCache.entries()) {
    if (v.expiresAtMs <= nowMs) {
      deps.refreshGraceCache.delete(k);
    }
  }
  const effectiveMax = Math.max(1, maxEntries);
  while (deps.refreshGraceCache.size >= effectiveMax) {
    const oldest = deps.refreshGraceCache.keys().next().value;
    if (oldest === undefined) break;
    deps.refreshGraceCache.delete(oldest);
  }
}

export async function createDeviceSession(
  c: Context,
  deps: AppDependencies,
  user: User,
  deviceName?: string,
  shouldSetCookies = true,
  includeTokens = !shouldSetCookies
) {
  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAtIso = new Date(
    now.getTime() + deps.config.REFRESH_TOKEN_TTL_DAYS * 86400 * 1000
  ).toISOString();

  const sessionId = generateId();
  const refreshToken = generateRefreshToken();
  const refreshTokenHash = sha256Hex(refreshToken);
  const userAgent = c.req.header('user-agent') ?? null;

  deps.db
    .insert(sessions)
    .values({
      id: sessionId,
      userId: user.id,
      refreshTokenHash,
      prevRefreshTokenHash: null,
      prevTokenGraceUntil: null,
      deviceName: deviceName ?? null,
      userAgent,
      createdAt: nowIso,
      lastUsedAt: nowIso,
      expiresAt: expiresAtIso,
      revokedAt: null,
    })
    .run();

  const accessToken = await signAccessToken(
    {
      userId: user.id,
      sessionId,
      username: user.username,
      role: user.role,
    },
    deps.config.JWT_SECRET,
    deps.config.ACCESS_TOKEN_TTL_SEC
  );

  if (shouldSetCookies) {
    setAuthCookies(c, deps, accessToken, refreshToken);
    upsertSavedAccountInJar(c as Context<HonoEnv>, deps, user.id, { sessionId, refreshToken });
  }

  const allowedLibraryIds =
    user.role !== 'admin' && !user.canAccessAllLibraries
      ? loadUserAllowedLibraryIds(deps.db, user.id)
      : [];

  return {
    ...(includeTokens ? { accessToken, refreshToken } : {}),
    expiresIn: deps.config.ACCESS_TOKEN_TTL_SEC,
    sessionId,
    user: serializeUser(user, allowedLibraryIds),
  };
}

const authStatusRoute = createRoute({
  method: 'get',
  path: '/status',
  tags: ['Auth'],
  summary: 'Get public authentication and registration status',
  responses: {
    200: {
      description: 'Current registration availability and initial setup status',
      content: { 'application/json': { schema: AuthStatusSchema } },
    },
  },
});

const registerRoute = createRoute({
  method: 'post',
  path: '/register',
  tags: ['Auth'],
  summary: 'Register a new user account',
  description:
    'The first user registered automatically becomes admin. Subsequent registrations require registration to be enabled.',
  request: {
    body: {
      content: { 'application/json': { schema: RegisterBodySchema } },
      required: true,
    },
  },
  responses: {
    201: {
      description: 'User registered and session created',
      content: { 'application/json': { schema: AuthTokensResponseSchema } },
    },
    403: {
      description: 'Registration is disabled',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Username already exists',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    429: {
      description: 'Too many requests',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const loginRoute = createRoute({
  method: 'post',
  path: '/login',
  tags: ['Auth'],
  summary: 'Login and create a per-device session',
  request: {
    body: {
      content: { 'application/json': { schema: LoginBodySchema } },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Authenticated successfully',
      content: { 'application/json': { schema: AuthTokensResponseSchema } },
    },
    401: {
      description: 'Invalid credentials',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Account is disabled',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    429: {
      description: 'Too many requests or account temporarily locked',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const refreshRoute = createRoute({
  method: 'post',
  path: '/refresh',
  tags: ['Auth'],
  summary: 'Rotate refresh token and issue a new access token',
  description:
    'Accepts refreshToken in JSON body (mobile) or HttpOnly refresh_token cookie (web). Includes a short grace window for concurrent mobile requests.',
  request: {
    body: {
      content: { 'application/json': { schema: RefreshBodySchema } },
      required: false,
    },
  },
  responses: {
    200: {
      description: 'Tokens refreshed',
      content: { 'application/json': { schema: AuthTokensResponseSchema } },
    },
    401: {
      description: 'Missing, invalid, expired, or reused refresh token',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Account is disabled',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const logoutRoute = createRoute({
  method: 'post',
  path: '/logout',
  tags: ['Auth'],
  summary: 'Revoke the current device session and clear auth cookies',
  request: {
    body: {
      content: { 'application/json': { schema: LogoutBodySchema } },
      required: false,
    },
  },
  responses: {
    200: {
      description: 'Logged out',
      content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } },
    },
  },
});

const meRoute = createRoute({
  method: 'get',
  path: '/me',
  tags: ['Auth'],
  summary: 'Get current authenticated user and session ID',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'Current user profile',
      content: {
        'application/json': {
          schema: z.object({
            user: UserSchema,
            sessionId: z.string().uuid(),
          }),
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const listSessionsRoute = createRoute({
  method: 'get',
  path: '/sessions',
  tags: ['Auth'],
  summary: 'List active device sessions for the current user',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'Active sessions',
      content: {
        'application/json': {
          schema: z.object({
            sessions: z.array(SessionSchema),
          }),
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const revokeSessionRoute = createRoute({
  method: 'delete',
  path: '/sessions/{id}',
  tags: ['Auth'],
  summary: 'Revoke a specific device session belonging to the current user',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
  },
  responses: {
    200: {
      description: 'Session revoked',
      content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Session not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const changePasswordRoute = createRoute({
  method: 'post',
  path: '/change-password',
  tags: ['Auth'],
  summary: 'Change the current user password and revoke all other device sessions',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      content: { 'application/json': { schema: ChangePasswordBodySchema } },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Password updated and other sessions revoked',
      content: {
        'application/json': {
          schema: z.object({
            ok: z.boolean(),
            revokedOtherSessions: z.number().int().nonnegative(),
          }),
        },
      },
    },
    400: {
      description: 'Incorrect current password or invalid new password',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

let dummyPasswordHashPromise: Promise<string> | null = null;
export function getDummyPasswordHash(): Promise<string> {
  if (!dummyPasswordHashPromise) {
    dummyPasswordHashPromise = Bun.password.hash('audiobook-server-dummy-password-for-timing');
  }
  return dummyPasswordHashPromise;
}

export function createAuthRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();
  const requireAuth = createAuthMiddleware(deps);

  const WINDOW_MS = 15 * 60 * 1000;
  const loginLimiter = createRateLimiter({ windowMs: WINDOW_MS, max: 20 });
  const accountLockout = createAccountLockoutTracker();
  const registerLimiter = createRateLimiter({ windowMs: WINDOW_MS, max: 10 });
  const refreshLimiter = createRateLimiter({ windowMs: WINDOW_MS, max: 60 });
  const changePasswordLimiter = createRateLimiter({ windowMs: WINDOW_MS, max: 10 });

  const makeRateLimitMiddleware =
    (limiter: ReturnType<typeof createRateLimiter>, scope: string) =>
    async (c: Context<HonoEnv>, next: () => Promise<void>) => {
      if (c.req.method !== 'POST') {
        await next();
        return;
      }
      const ip = getClientIp(c, deps.config.TRUST_PROXY);
      const result = limiter.check(`${scope}:${ip}`);
      setRateLimitHeaders(c, result);
      if (!result.allowed) {
        return c.json({ error: 'Too many requests. Please try again later.' }, 429);
      }
      await next();
    };

  router.use('/login', makeRateLimitMiddleware(loginLimiter, 'login'));
  router.use('/register', makeRateLimitMiddleware(registerLimiter, 'register'));
  router.use('/refresh', makeRateLimitMiddleware(refreshLimiter, 'refresh'));
  router.use('/change-password', makeRateLimitMiddleware(changePasswordLimiter, 'change-password'));

  router.openapi(authStatusRoute, (c) => {
    const totalRow = deps.db.select({ value: count() }).from(users).get();
    const isInitialSetup = (totalRow?.value ?? 0) === 0;
    const registrationOpen = isInitialSetup || getAllowRegistration(deps.db, deps.config);
    const enabledProviders = deps.db
      .select({
        id: ssoProviders.id,
        slug: ssoProviders.slug,
        displayName: ssoProviders.displayName,
        preset: ssoProviders.preset,
      })
      .from(ssoProviders)
      .where(eq(ssoProviders.enabled, true))
      .orderBy(asc(ssoProviders.displayOrder), asc(ssoProviders.displayName))
      .all();

    const disableLocal =
      !isInitialSetup && enabledProviders.length > 0 && getDisableLocalLogin(deps.db);

    return c.json(
      {
        registrationOpen,
        isInitialSetup,
        localLoginEnabled: !disableLocal,
        ssoProviders: enabledProviders,
      },
      200
    );
  });

  router.openapi(registerRoute, async (c) => {
    const body = c.req.valid('json');
    const usernameLower = body.username.toLowerCase();

    // Fast-fail before burning Argon2 CPU when registration is closed (re-checked atomically inside transaction)
    const preTotalRow = deps.db.select({ value: count() }).from(users).get();
    if ((preTotalRow?.value ?? 0) > 0 && !getAllowRegistration(deps.db, deps.config)) {
      return c.json({ error: 'User registration is disabled' }, 403);
    }

    const passwordHash = await Bun.password.hash(body.password);
    const nowIso = new Date().toISOString();

    const createUserTx = deps.sqlite.transaction(
      (): { status: 'ok'; user: User } | { status: 'disabled' } | { status: 'conflict' } => {
        const totalRow = deps.db.select({ value: count() }).from(users).get();
        const isFirstUser = (totalRow?.value ?? 0) === 0;

        if (!isFirstUser && !getAllowRegistration(deps.db, deps.config)) {
          return { status: 'disabled' };
        }

        const existing = deps.db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.usernameLower, usernameLower))
          .get();
        if (existing) {
          return { status: 'conflict' };
        }

        const newUser: User = {
          id: generateId(),
          username: body.username,
          usernameLower,
          email: null,
          emailLower: null,
          passwordHash,
          role: isFirstUser ? 'admin' : 'user',
          isActive: true,
          canAccessAllLibraries: true,
          canDownload: true,
          canAccessExplicit: true,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        deps.db.insert(users).values(newUser).run();
        return { status: 'ok', user: newUser };
      }
    );

    const outcome = createUserTx();
    if (outcome.status === 'disabled') {
      return c.json({ error: 'User registration is disabled' }, 403);
    }
    if (outcome.status === 'conflict') {
      return c.json({ error: 'Username already exists' }, 409);
    }

    const result = await createDeviceSession(
      c,
      deps,
      outcome.user,
      body.deviceName,
      body.setCookies,
      !body.setCookies || body.includeTokens === true
    );
    c.header('Location', `/api/auth/me`);
    return c.json(result, 201);
  });

  router.openapi(loginRoute, async (c) => {
    const body = c.req.valid('json');
    const usernameLower = body.username.toLowerCase();

    const lockCheck = accountLockout.check(usernameLower);
    if (lockCheck.locked) {
      c.header('Retry-After', String(lockCheck.retryAfterSec));
      return c.json(
        {
          error: `Too many failed login attempts for this account. Try again in ${lockCheck.retryAfterSec} seconds.`,
        },
        429
      );
    }

    const user = deps.db.select().from(users).where(eq(users.usernameLower, usernameLower)).get();

    const recordFailedAttempt = () => {
      const failResult = accountLockout.recordFailure(usernameLower);
      if (failResult.locked) {
        const clientIp = getClientIp(c, deps.config.TRUST_PROXY);
        const userAgent = c.req.header('user-agent')?.slice(0, 160);
        console.warn(
          `[auth] Account "${usernameLower}" locked for ${failResult.retryAfterSec}s after ${failResult.failures} failed attempts (ip=${clientIp})`
        );
        recordActivity(deps.db, {
          category: 'auth',
          action: 'login_locked',
          status: 'failed',
          summary: `Temporarily locked account "${usernameLower}" for ${failResult.retryAfterSec}s after ${failResult.failures} failed login attempts`,
          actorUsername: usernameLower,
          details: {
            failures: failResult.failures,
            retryAfterSec: failResult.retryAfterSec,
            ip: clientIp,
            ...(userAgent ? { userAgent } : {}),
          },
        });
      }
    };

    if (!user) {
      await Bun.password.verify(body.password, await getDummyPasswordHash());
      recordFailedAttempt();
      return c.json({ error: 'Invalid username or password' }, 401);
    }

    if (!user.passwordHash) {
      await Bun.password.verify(body.password, await getDummyPasswordHash());
      return c.json(
        { error: 'This account uses Single Sign-On. Please sign in with your SSO provider.' },
        401
      );
    }

    const valid = await Bun.password.verify(body.password, user.passwordHash);
    if (!valid) {
      recordFailedAttempt();
      return c.json({ error: 'Invalid username or password' }, 401);
    }

    if (!user.isActive) {
      return c.json({ error: 'Account is disabled' }, 403);
    }

    if (user.role !== 'admin' && getDisableLocalLogin(deps.db)) {
      const enabledSsoCount =
        deps.db
          .select({ value: count() })
          .from(ssoProviders)
          .where(eq(ssoProviders.enabled, true))
          .get()?.value ?? 0;
      if (enabledSsoCount > 0) {
        return c.json(
          { error: 'Local password sign-in is disabled. Please sign in with SSO.' },
          403
        );
      }
    }

    accountLockout.recordSuccess(usernameLower);

    const result = await createDeviceSession(
      c,
      deps,
      user,
      body.deviceName,
      body.setCookies,
      !body.setCookies || body.includeTokens === true
    );
    return c.json(result, 200);
  });

  router.openapi(refreshRoute, async (c) => {
    let bodyToken: string | undefined;
    let bodyUserId: string | undefined;
    let shouldSetCookies = true;
    const contentType = c.req.header('content-type') ?? '';
    if (contentType.includes('application/json')) {
      try {
        const parsed = RefreshBodySchema.parse(await c.req.json());
        bodyToken = parsed.refreshToken;
        bodyUserId = parsed.userId;
        shouldSetCookies = parsed.setCookies;
      } catch {
        // Ignore empty body when refreshing via cookie
      }
    }

    const jarToken = bodyUserId
      ? readSavedAccountJar(c, deps)[bodyUserId]?.refreshToken
      : undefined;
    const rawRefreshToken = bodyToken ?? jarToken ?? getCookie(c, REFRESH_COOKIE_NAME);
    if (!rawRefreshToken) {
      return c.json({ error: 'Refresh token required' }, 401);
    }

    pruneExpiredGraceEntries(deps);

    const tokenHash = sha256Hex(rawRefreshToken);
    const now = new Date();
    const nowIso = now.toISOString();

    // 1. Primary lookup: current active refresh token (native sessions only)
    const currentSession = deps.db
      .select()
      .from(sessions)
      .where(and(eq(sessions.refreshTokenHash, tokenHash), eq(sessions.audience, 'native')))
      .get();

    if (currentSession) {
      if (currentSession.revokedAt !== null || currentSession.expiresAt <= nowIso) {
        clearAuthCookies(c, deps);
        return c.json({ error: 'Session revoked or expired' }, 401);
      }

      const user = deps.db.select().from(users).where(eq(users.id, currentSession.userId)).get();
      if (!user) {
        return c.json({ error: 'User not found' }, 401);
      }
      if (!user.isActive) {
        clearAuthCookies(c, deps);
        return c.json({ error: 'Account is disabled' }, 403);
      }

      const newRefreshToken = generateRefreshToken();
      const newRefreshHash = sha256Hex(newRefreshToken);
      const newExpiresAt = new Date(
        now.getTime() + deps.config.REFRESH_TOKEN_TTL_DAYS * 86400 * 1000
      ).toISOString();
      const graceMs = deps.config.REFRESH_GRACE_SEC * 1000;
      const graceUntilIso = graceMs > 0 ? new Date(now.getTime() + graceMs).toISOString() : null;

      const accessToken = await signAccessToken(
        {
          userId: user.id,
          sessionId: currentSession.id,
          username: user.username,
          role: user.role,
        },
        deps.config.JWT_SECRET,
        deps.config.ACCESS_TOKEN_TTL_SEC
      );

      const updatedRows = deps.db
        .update(sessions)
        .set({
          refreshTokenHash: newRefreshHash,
          prevRefreshTokenHash: tokenHash,
          prevTokenGraceUntil: graceUntilIso,
          lastUsedAt: nowIso,
          expiresAt: newExpiresAt,
        })
        .where(
          and(
            eq(sessions.id, currentSession.id),
            eq(sessions.refreshTokenHash, tokenHash),
            isNull(sessions.revokedAt)
          )
        )
        .returning({ id: sessions.id })
        .all();

      if (updatedRows.length === 0) {
        const cached = deps.refreshGraceCache.get(tokenHash);
        if (cached && cached.expiresAtMs > Date.now()) {
          if (shouldSetCookies) {
            setAuthCookies(c, deps, cached.accessToken, cached.refreshToken);
            upsertSavedAccountInJar(c, deps, user.id, {
              sessionId: currentSession.id,
              refreshToken: cached.refreshToken,
            });
          }
          const allowedLibraryIds =
            user.role !== 'admin' && !user.canAccessAllLibraries
              ? loadUserAllowedLibraryIds(deps.db, user.id)
              : [];
          // Only return raw tokens in JSON when authenticated via explicit body refreshToken
          // (never leak tokens on HttpOnly cookie-authenticated refreshes).
          const includeTokens = Boolean(bodyToken);
          return c.json(
            {
              ...(includeTokens
                ? { accessToken: cached.accessToken, refreshToken: cached.refreshToken }
                : {}),
              expiresIn: deps.config.ACCESS_TOKEN_TTL_SEC,
              sessionId: currentSession.id,
              user: serializeUser(user, allowedLibraryIds),
            },
            200
          );
        }
        clearAuthCookies(c, deps);
        return c.json({ error: 'Invalid refresh token' }, 401);
      }

      if (graceMs > 0) {
        pruneExpiredGraceEntries(deps);
        deps.refreshGraceCache.set(tokenHash, {
          accessToken,
          refreshToken: newRefreshToken,
          expiresAtMs: now.getTime() + graceMs,
        });
      }

      if (shouldSetCookies) {
        setAuthCookies(c, deps, accessToken, newRefreshToken);
        upsertSavedAccountInJar(c, deps, user.id, {
          sessionId: currentSession.id,
          refreshToken: newRefreshToken,
        });
      }

      const allowedLibraryIds =
        user.role !== 'admin' && !user.canAccessAllLibraries
          ? loadUserAllowedLibraryIds(deps.db, user.id)
          : [];

      const includeTokens = Boolean(bodyToken);
      return c.json(
        {
          ...(includeTokens ? { accessToken, refreshToken: newRefreshToken } : {}),
          expiresIn: deps.config.ACCESS_TOKEN_TTL_SEC,
          sessionId: currentSession.id,
          user: serializeUser(user, allowedLibraryIds),
        },
        200
      );
    }

    // 2. Grace-window / reuse detection lookup: previous refresh token (native sessions only)
    const prevSession = deps.db
      .select()
      .from(sessions)
      .where(and(eq(sessions.prevRefreshTokenHash, tokenHash), eq(sessions.audience, 'native')))
      .get();

    if (prevSession) {
      if (prevSession.revokedAt !== null || prevSession.expiresAt <= nowIso) {
        clearAuthCookies(c, deps);
        return c.json({ error: 'Session revoked or expired' }, 401);
      }

      const withinGrace =
        prevSession.prevTokenGraceUntil !== null && prevSession.prevTokenGraceUntil >= nowIso;

      if (!withinGrace) {
        // Token reuse outside grace window -> compromise detected, revoke session immediately
        deps.db
          .update(sessions)
          .set({ revokedAt: nowIso })
          .where(eq(sessions.id, prevSession.id))
          .run();
        invalidateAuthCacheForSession(prevSession.id);
        deps.events.emitSessionRevoked(prevSession.userId, { sessionId: prevSession.id });
        clearAuthCookies(c, deps);
        return c.json({ error: 'Refresh token reuse detected; session revoked' }, 401);
      }

      const user = deps.db.select().from(users).where(eq(users.id, prevSession.userId)).get();
      if (!user) {
        return c.json({ error: 'User not found' }, 401);
      }
      if (!user.isActive) {
        clearAuthCookies(c, deps);
        return c.json({ error: 'Account is disabled' }, 403);
      }

      const allowedLibraryIds =
        user.role !== 'admin' && !user.canAccessAllLibraries
          ? loadUserAllowedLibraryIds(deps.db, user.id)
          : [];

      // Return identical rotated tokens from in-memory grace cache so parallel mobile requests never diverge
      const cached = deps.refreshGraceCache.get(tokenHash);
      if (cached && cached.expiresAtMs > Date.now()) {
        if (shouldSetCookies) {
          setAuthCookies(c, deps, cached.accessToken, cached.refreshToken);
          upsertSavedAccountInJar(c, deps, user.id, {
            sessionId: prevSession.id,
            refreshToken: cached.refreshToken,
          });
        }
        const includeTokens = Boolean(bodyToken);
        return c.json(
          {
            ...(includeTokens
              ? { accessToken: cached.accessToken, refreshToken: cached.refreshToken }
              : {}),
            expiresIn: deps.config.ACCESS_TOKEN_TTL_SEC,
            sessionId: prevSession.id,
            user: serializeUser(user, allowedLibraryIds),
          },
          200
        );
      }

      // Fallback if server restarted during grace window: rotate cleanly without revoking
      const fallbackRefresh = generateRefreshToken();
      const fallbackHash = sha256Hex(fallbackRefresh);
      deps.db
        .update(sessions)
        .set({
          refreshTokenHash: fallbackHash,
          lastUsedAt: nowIso,
        })
        .where(eq(sessions.id, prevSession.id))
        .run();

      const accessToken = await signAccessToken(
        {
          userId: user.id,
          sessionId: prevSession.id,
          username: user.username,
          role: user.role,
        },
        deps.config.JWT_SECRET,
        deps.config.ACCESS_TOKEN_TTL_SEC
      );

      // Repopulate grace cache so concurrent retries hitting this cache-miss fallback
      // receive the same rotated token pair instead of overwriting each other.
      const graceExpiresMs = prevSession.prevTokenGraceUntil
        ? Math.max(Date.now() + 5_000, Date.parse(prevSession.prevTokenGraceUntil))
        : Date.now() + 60_000;
      deps.refreshGraceCache.set(tokenHash, {
        accessToken,
        refreshToken: fallbackRefresh,
        expiresAtMs: graceExpiresMs,
      });

      if (shouldSetCookies) {
        setAuthCookies(c, deps, accessToken, fallbackRefresh);
        upsertSavedAccountInJar(c, deps, user.id, {
          sessionId: prevSession.id,
          refreshToken: fallbackRefresh,
        });
      }

      const includeTokens = Boolean(bodyToken);
      return c.json(
        {
          ...(includeTokens ? { accessToken, refreshToken: fallbackRefresh } : {}),
          expiresIn: deps.config.ACCESS_TOKEN_TTL_SEC,
          sessionId: prevSession.id,
          user: serializeUser(user, allowedLibraryIds),
        },
        200
      );
    }

    clearAuthCookies(c, deps);
    return c.json({ error: 'Invalid refresh token' }, 401);
  });

  router.openapi(logoutRoute, async (c) => {
    const nowIso = new Date().toISOString();

    // Try identifying session via access token first, then refresh token body/cookie
    let revoked = false;
    let logoutUserId: string | null = null;
    const authHeader = c.req.header('authorization');
    const accessToken = authHeader?.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : getCookie(c, ACCESS_COOKIE_NAME);

    if (accessToken) {
      const { verifyAccessToken } = await import('../lib/jwt');
      const payload = await verifyAccessToken(accessToken, deps.config.JWT_SECRET);
      if (payload) {
        logoutUserId = payload.sub;
        deps.db
          .update(sessions)
          .set({ revokedAt: nowIso })
          .where(and(eq(sessions.id, payload.sid), isNull(sessions.revokedAt)))
          .run();
        invalidateAuthCacheForSession(payload.sid);
        deps.events.emitSessionRevoked(payload.sub, { sessionId: payload.sid });
        revoked = true;
      }
    }

    if (!revoked) {
      let bodyRefresh: string | undefined;
      const contentType = c.req.header('content-type') ?? '';
      if (contentType.includes('application/json')) {
        try {
          const parsed = LogoutBodySchema.parse(await c.req.json());
          bodyRefresh = parsed.refreshToken;
        } catch {
          // ignore
        }
      }
      const rawRefresh = bodyRefresh ?? getCookie(c, REFRESH_COOKIE_NAME);
      if (rawRefresh) {
        const hash = sha256Hex(rawRefresh);
        const sessionRow = deps.db
          .select({ id: sessions.id, userId: sessions.userId })
          .from(sessions)
          .where(eq(sessions.refreshTokenHash, hash))
          .get();
        if (sessionRow) {
          logoutUserId = sessionRow.userId;
        }
        deps.db
          .update(sessions)
          .set({ revokedAt: nowIso })
          .where(and(eq(sessions.refreshTokenHash, hash), isNull(sessions.revokedAt)))
          .run();
        if (sessionRow) {
          invalidateAuthCacheForSession(sessionRow.id);
          deps.events.emitSessionRevoked(sessionRow.userId, { sessionId: sessionRow.id });
        }
      }
    }

    if (logoutUserId) {
      const userRow = deps.db
        .select({ id: users.id, username: users.username, role: users.role })
        .from(users)
        .where(eq(users.id, logoutUserId))
        .get();
      if (userRow) {
        c.set('auth', {
          userId: userRow.id,
          sessionId: '',
          username: userRow.username,
          role: userRow.role,
          permissions: {
            canAccessAllLibraries: userRow.role === 'admin',
            canDownload: true,
            canAccessExplicit: true,
            allowedLibraryIds: null,
          },
        });
      }
    }

    clearAuthCookies(c, deps);
    return c.json({ ok: true }, 200);
  });

  router.use('/me', requireAuth);
  router.openapi(meRoute, (c) => {
    const auth = c.get('auth');
    const user = deps.db.select().from(users).where(eq(users.id, auth.userId)).get();
    if (!user) {
      return c.json({ error: 'User not found' }, 401);
    }
    const allowedLibraryIds =
      user.role !== 'admin' && !user.canAccessAllLibraries
        ? loadUserAllowedLibraryIds(deps.db, user.id)
        : [];
    return c.json(
      {
        user: serializeUser(user, allowedLibraryIds),
        sessionId: auth.sessionId,
      },
      200
    );
  });

  router.use('/sessions', requireAuth);
  router.openapi(listSessionsRoute, (c) => {
    const auth = c.get('auth');
    const nowIso = new Date().toISOString();
    const rows = deps.db
      .select()
      .from(sessions)
      .where(
        and(
          eq(sessions.userId, auth.userId),
          isNull(sessions.revokedAt),
          gt(sessions.expiresAt, nowIso)
        )
      )
      .orderBy(desc(sessions.lastUsedAt), desc(sessions.createdAt))
      .all();

    return c.json(
      {
        sessions: rows.map((s) => ({
          id: s.id,
          deviceName: s.deviceName,
          userAgent: s.userAgent,
          createdAt: s.createdAt,
          lastUsedAt: s.lastUsedAt,
          expiresAt: s.expiresAt,
          isCurrent: s.id === auth.sessionId,
        })),
      },
      200
    );
  });

  router.use('/sessions/:id', requireAuth);
  router.openapi(revokeSessionRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const existing = deps.db
      .select()
      .from(sessions)
      .where(and(eq(sessions.id, id), eq(sessions.userId, auth.userId), isNull(sessions.revokedAt)))
      .get();

    if (!existing) {
      return c.json({ error: 'Session not found' }, 404);
    }

    deps.db
      .update(sessions)
      .set({ revokedAt: new Date().toISOString() })
      .where(eq(sessions.id, id))
      .run();
    invalidateAuthCacheForSession(id);
    deps.events.emitSessionRevoked(auth.userId, { sessionId: id });

    if (id === auth.sessionId) {
      clearAuthCookies(c, deps);
    }

    return c.json({ ok: true }, 200);
  });

  const deleteSavedAccountRoute = createRoute({
    method: 'delete',
    path: '/saved-accounts/{userId}',
    tags: ['Auth'],
    summary: 'Remove a saved account from the browser account-switcher cookie jar',
    request: { params: z.object({ userId: z.string().uuid() }) },
    responses: {
      200: {
        description: 'Saved account removed',
        content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } },
      },
    },
  });

  router.openapi(deleteSavedAccountRoute, (c) => {
    const { userId } = c.req.valid('param');
    const removed = removeSavedAccountFromJar(c, deps, userId);
    if (removed) {
      deps.db
        .update(sessions)
        .set({ revokedAt: new Date().toISOString() })
        .where(and(eq(sessions.id, removed.sessionId), isNull(sessions.revokedAt)))
        .run();
      invalidateAuthCacheForSession(removed.sessionId);
      deps.events.emitSessionRevoked(userId, { sessionId: removed.sessionId });
    }
    return c.json({ ok: true }, 200);
  });

  router.use('/change-password', requireAuth);
  router.openapi(changePasswordRoute, async (c) => {
    const auth = c.get('auth');
    const body = c.req.valid('json');

    const user = deps.db.select().from(users).where(eq(users.id, auth.userId)).get();
    if (!user) {
      return c.json({ error: 'User not found' }, 401);
    }

    if (!user.passwordHash) {
      return c.json({ error: 'Password change is not available for SSO-only accounts' }, 400);
    }

    const valid = await Bun.password.verify(body.currentPassword, user.passwordHash);
    if (!valid) {
      return c.json({ error: 'Current password is incorrect' }, 400);
    }

    if (body.newPassword === body.currentPassword) {
      return c.json({ error: 'New password must be different from your current password' }, 400);
    }

    const newPasswordHash = await Bun.password.hash(body.newPassword);
    const nowIso = new Date().toISOString();

    const revokedOtherSessions = deps.sqlite.transaction(() => {
      deps.db
        .update(users)
        .set({
          passwordHash: newPasswordHash,
          updatedAt: nowIso,
        })
        .where(eq(users.id, user.id))
        .run();

      const revokedRows = deps.db
        .update(sessions)
        .set({ revokedAt: nowIso })
        .where(
          and(
            eq(sessions.userId, user.id),
            ne(sessions.id, auth.sessionId),
            isNull(sessions.revokedAt)
          )
        )
        .returning({ id: sessions.id })
        .all();

      return revokedRows.length;
    })();

    invalidateAuthCacheForUser(user.id);
    deps.events.emitSessionRevoked(user.id, { exceptSessionId: auth.sessionId });

    return c.json({ ok: true, revokedOtherSessions }, 200);
  });

  return router;
}

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { and, count, eq, isNull } from 'drizzle-orm';
import type { Context, Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { createMiddleware } from 'hono/factory';
import {
  bookmarks,
  books,
  libraries,
  progress,
  sessions,
  ssoProviders,
  users,
} from '../../db/schema';
import { getDisableLocalLogin } from '../../lib/app-settings';
import { signAccessToken, verifyAccessToken } from '../../lib/jwt';
import {
  canAccessLibrary,
  loadUserAllowedLibraryIds,
  resolveEffectivePermissions,
} from '../../lib/permissions';
import { createAccountLockoutTracker, createRateLimiter, getClientIp } from '../../lib/rate-limit';
import { ACCESS_COOKIE_NAME, invalidateAuthCacheForSession } from '../../middleware/auth';
import type { AppDependencies, AuthContext, HonoEnv } from '../../types';
import {
  ABS_SERVER_VERSION,
  buildAbsServerSettings,
  mapAbsBookmark,
  mapAbsMediaProgress,
  mapAbsUser,
} from './mappers';

export type AbsEnv = HonoEnv & {
  Variables: HonoEnv['Variables'] & {
    absToken: string;
  };
};

export function createAbsAuthMiddleware(deps: AppDependencies) {
  return createMiddleware<AbsEnv>(async (c, next) => {
    let token: string | undefined;

    const authHeader = c.req.header('authorization');
    if (authHeader?.toLowerCase().startsWith('bearer ')) {
      token = authHeader.slice(7).trim();
    }
    if (!token) {
      token = c.req.query('token')?.trim() || undefined;
    }
    if (!token) {
      token = getCookie(c, ACCESS_COOKIE_NAME);
    }

    if (!token) {
      return c.json({ error: 'Authentication required' }, 401);
    }

    const payload = await verifyAccessToken(token, deps.config.JWT_SECRET);
    if (!payload) {
      return c.json({ error: 'Invalid or expired token' }, 401);
    }

    const nowIso = new Date().toISOString();
    const sessionRow = deps.db
      .select({
        id: sessions.id,
        expiresAt: sessions.expiresAt,
        revokedAt: sessions.revokedAt,
        userId: users.id,
        username: users.username,
        role: users.role,
        isActive: users.isActive,
        canAccessAllLibraries: users.canAccessAllLibraries,
        canDownload: users.canDownload,
        canAccessExplicit: users.canAccessExplicit,
      })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(
        and(
          eq(sessions.id, payload.sid),
          eq(sessions.userId, payload.sub),
          isNull(sessions.revokedAt)
        )
      )
      .get();

    if (!sessionRow?.isActive || sessionRow.expiresAt <= nowIso) {
      return c.json({ error: 'Session expired or revoked' }, 401);
    }

    const allowedLibraryIds =
      sessionRow.role === 'admin' || sessionRow.canAccessAllLibraries
        ? []
        : loadUserAllowedLibraryIds(deps.db, sessionRow.userId);

    const auth: AuthContext = {
      userId: sessionRow.userId,
      username: sessionRow.username,
      role: sessionRow.role as 'admin' | 'user',
      sessionId: sessionRow.id,
      permissions: resolveEffectivePermissions(sessionRow, allowedLibraryIds),
    };

    c.set('auth', auth);
    c.set('absToken', token);
    await next();
  });
}

export function buildAbsLoginResponse(
  deps: AppDependencies,
  auth: AuthContext,
  token: string,
  refreshToken?: string,
  omitLegacyToken = false
) {
  const userRow = deps.db.select().from(users).where(eq(users.id, auth.userId)).get();
  if (!userRow) return null;

  const allowedLibraryIds =
    userRow.role === 'admin' || userRow.canAccessAllLibraries
      ? []
      : loadUserAllowedLibraryIds(deps.db, userRow.id);

  const progressRows = deps.db
    .select({
      prog: progress,
      book: {
        id: books.id,
        durationSec: books.durationSec,
      },
    })
    .from(progress)
    .innerJoin(books, eq(progress.bookId, books.id))
    .where(and(eq(progress.userId, userRow.id), isNull(books.trashedAt)))
    .all();

  const mediaProgress = progressRows.map((r) => mapAbsMediaProgress(r.prog, r.book));

  const bookmarkRows = deps.db
    .select()
    .from(bookmarks)
    .where(eq(bookmarks.userId, userRow.id))
    .all();

  const mappedBookmarks = bookmarkRows.map(mapAbsBookmark);

  const allLibs = deps.db.select().from(libraries).all();
  const accessibleLibs = allLibs
    .filter((lib) => canAccessLibrary(auth, lib.id))
    .sort((a, b) => a.displayOrder - b.displayOrder);

  return {
    user: mapAbsUser(
      userRow,
      token,
      allowedLibraryIds,
      mediaProgress,
      mappedBookmarks,
      refreshToken,
      omitLegacyToken
    ),
    userDefaultLibraryId: accessibleLibs[0]?.id ?? null,
    serverSettings: buildAbsServerSettings(),
    Source: 'local',
    ...(refreshToken ? { accessToken: token, refreshToken } : {}),
  };
}

export function registerAbsAuthRoutes(router: Hono<AbsEnv>, deps: AppDependencies) {
  const requireAbsAuth = createAbsAuthMiddleware(deps);
  const loginLimiter = createRateLimiter({
    windowMs: 15 * 60_000,
    max: 20,
  });
  const accountLockout = createAccountLockoutTracker();

  // Redirect /abs and /abs/ to the main web UI ("Go to Web Client" in ABS apps)
  router.get('/', (c) => c.redirect('/', 302));

  router.get('/ping', (c) => c.json({ success: true }));

  router.get('/status', (c) =>
    c.json({
      app: 'audiobookshelf',
      serverVersion: ABS_SERVER_VERSION,
      isInit: true,
      language: 'en-us',
      authMethods: ['local'],
      authFormData: {},
    })
  );

  router.post('/login', async (c: Context<AbsEnv>) => {
    const clientIp = getClientIp(c, deps.config.TRUST_PROXY);
    const rl = loginLimiter.check(`abs-login:${clientIp}`);
    if (!rl.allowed) {
      c.header('Retry-After', String(rl.retryAfterSec));
      return c.json({ error: 'Too many login attempts. Please try again later.' }, 429);
    }

    let body: { username?: unknown; password?: unknown };
    try {
      body = (await c.req.json()) as { username?: unknown; password?: unknown };
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!username || !password) {
      return c.json({ error: 'Username and password are required' }, 400);
    }

    const usernameLower = username.toLowerCase();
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

    const userRow = deps.db
      .select()
      .from(users)
      .where(eq(users.usernameLower, usernameLower))
      .get();

    if (!userRow?.isActive || !userRow.passwordHash) {
      accountLockout.recordFailure(usernameLower);
      return c.json({ error: 'Invalid username or password' }, 401);
    }

    const valid = await Bun.password.verify(password, userRow.passwordHash);
    if (!valid) {
      accountLockout.recordFailure(usernameLower);
      return c.json({ error: 'Invalid username or password' }, 401);
    }

    if (userRow.role !== 'admin' && getDisableLocalLogin(deps.db)) {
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

    const now = new Date();
    const ttlDays = Math.max(1, deps.config.REFRESH_TOKEN_TTL_DAYS);
    const ttlSec = ttlDays * 86_400;
    const expiresAt = new Date(now.getTime() + ttlSec * 1000).toISOString();
    const sessionId = randomUUID();
    const refreshToken = randomBytes(32).toString('hex');
    const refreshTokenHash = createHash('sha256').update(refreshToken).digest('hex');

    deps.db
      .insert(sessions)
      .values({
        id: sessionId,
        userId: userRow.id,
        refreshTokenHash,
        deviceName: 'ABS Client',
        userAgent: c.req.header('user-agent') ?? null,
        createdAt: now.toISOString(),
        lastUsedAt: now.toISOString(),
        expiresAt,
      })
      .run();

    const token = await signAccessToken(
      {
        userId: userRow.id,
        sessionId,
        username: userRow.username,
        role: userRow.role as 'admin' | 'user',
      },
      deps.config.JWT_SECRET,
      ttlSec
    );

    const allowedLibraryIds =
      userRow.role === 'admin' || userRow.canAccessAllLibraries
        ? []
        : loadUserAllowedLibraryIds(deps.db, userRow.id);

    const auth: AuthContext = {
      userId: userRow.id,
      username: userRow.username,
      role: userRow.role as 'admin' | 'user',
      sessionId,
      permissions: resolveEffectivePermissions(userRow, allowedLibraryIds),
    };

    const returnTokens = c.req.header('x-return-tokens')?.toLowerCase() === 'true';
    const payload = buildAbsLoginResponse(deps, auth, token, refreshToken, returnTokens);
    if (!payload) {
      return c.json({ error: 'User not found' }, 404);
    }
    return c.json(payload);
  });

  router.post('/auth/refresh', async (c: Context<AbsEnv>) => {
    const rawRefresh =
      c.req.header('x-refresh-token')?.trim() || getCookie(c, 'refresh_token') || '';
    if (!rawRefresh) {
      return c.json({ error: 'Refresh token required' }, 401);
    }

    const tokenHash = createHash('sha256').update(rawRefresh).digest('hex');
    const now = new Date();
    const nowIso = now.toISOString();

    const sessionRow = deps.db
      .select({
        id: sessions.id,
        expiresAt: sessions.expiresAt,
        userId: users.id,
        username: users.username,
        role: users.role,
        isActive: users.isActive,
        canAccessAllLibraries: users.canAccessAllLibraries,
        canDownload: users.canDownload,
        canAccessExplicit: users.canAccessExplicit,
      })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(and(eq(sessions.refreshTokenHash, tokenHash), isNull(sessions.revokedAt)))
      .get();

    if (!sessionRow?.isActive || sessionRow.expiresAt <= nowIso) {
      return c.json({ error: 'Invalid or expired refresh token' }, 401);
    }

    const ttlDays = Math.max(1, deps.config.REFRESH_TOKEN_TTL_DAYS);
    const ttlSec = ttlDays * 86_400;
    const expiresAt = new Date(now.getTime() + ttlSec * 1000).toISOString();
    const newRefreshToken = randomBytes(32).toString('hex');
    const newRefreshHash = createHash('sha256').update(newRefreshToken).digest('hex');

    deps.db
      .update(sessions)
      .set({
        refreshTokenHash: newRefreshHash,
        lastUsedAt: nowIso,
        expiresAt,
      })
      .where(eq(sessions.id, sessionRow.id))
      .run();

    const newAccessToken = await signAccessToken(
      {
        userId: sessionRow.userId,
        sessionId: sessionRow.id,
        username: sessionRow.username,
        role: sessionRow.role as 'admin' | 'user',
      },
      deps.config.JWT_SECRET,
      ttlSec
    );

    const allowedLibraryIds =
      sessionRow.role === 'admin' || sessionRow.canAccessAllLibraries
        ? []
        : loadUserAllowedLibraryIds(deps.db, sessionRow.userId);

    const auth: AuthContext = {
      userId: sessionRow.userId,
      username: sessionRow.username,
      role: sessionRow.role as 'admin' | 'user',
      sessionId: sessionRow.id,
      permissions: resolveEffectivePermissions(sessionRow, allowedLibraryIds),
    };

    const payload = buildAbsLoginResponse(deps, auth, newAccessToken, newRefreshToken, true);
    if (!payload) {
      return c.json({ error: 'User not found' }, 404);
    }
    return c.json(payload);
  });

  router.post('/logout', requireAbsAuth, (c) => {
    const auth = c.get('auth');
    const nowIso = new Date().toISOString();
    deps.db
      .update(sessions)
      .set({ revokedAt: nowIso })
      .where(eq(sessions.id, auth.sessionId))
      .run();
    invalidateAuthCacheForSession(auth.sessionId);
    return c.body(null, 200);
  });

  router.post('/api/authorize', requireAbsAuth, (c) => {
    const auth = c.get('auth');
    const token = c.get('absToken');
    const payload = buildAbsLoginResponse(deps, auth, token, undefined, true);
    if (!payload) {
      return c.json({ error: 'User not found' }, 404);
    }
    return c.json(payload);
  });
}

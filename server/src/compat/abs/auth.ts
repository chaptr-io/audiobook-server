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
import { invalidateAuthCacheForSession } from '../../middleware/auth';
import { getDummyPasswordHash, pruneExpiredGraceEntries } from '../../routes/auth';
import type { AppDependencies, AuthContext, HonoEnv } from '../../types';
import {
  ABS_SERVER_VERSION,
  buildAbsServerSettings,
  computeAbsOverallPositionSec,
  mapAbsBookmark,
  mapAbsMediaProgress,
  mapAbsUser,
} from './mappers';
import { loadPrimaryTracksByBookIds } from './routes-shared';

export type AbsEnv = HonoEnv & {
  Variables: HonoEnv['Variables'] & {
    absToken: string;
  };
};

const ABS_QUERY_TOKEN_STREAM_PATH_RE =
  /\/api\/items\/[^/]+\/(?:file\/[^/]+(?:\/download)?|download)\/?$/;

function isAbsQueryTokenAllowed(method: string, path: string): boolean {
  return (method === 'GET' || method === 'HEAD') && ABS_QUERY_TOKEN_STREAM_PATH_RE.test(path);
}

export function createAbsAuthMiddleware(deps: AppDependencies) {
  return createMiddleware<AbsEnv>(async (c, next) => {
    let token: string | undefined;

    const authHeader = c.req.header('authorization');
    if (authHeader?.toLowerCase().startsWith('bearer ')) {
      token = authHeader.slice(7).trim();
    }
    if (!token && isAbsQueryTokenAllowed(c.req.method, c.req.path)) {
      token = c.req.query('token')?.trim() || undefined;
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

  const primaryTracksByBook = loadPrimaryTracksByBookIds(
    deps,
    progressRows.map((r) => r.book.id)
  );
  const mediaProgress = progressRows.map((r) =>
    mapAbsMediaProgress(
      r.prog,
      r.book,
      computeAbsOverallPositionSec(r.prog, primaryTracksByBook.get(r.book.id) ?? [])
    )
  );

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
  const refreshLimiter = createRateLimiter({
    windowMs: 15 * 60_000,
    max: 60,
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

    const hashToVerify = userRow?.passwordHash ?? (await getDummyPasswordHash());
    const valid = await Bun.password.verify(password, hashToVerify);
    if (!valid || !userRow?.isActive || !userRow.passwordHash) {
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
        audience: 'abs',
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
        aud: 'abs',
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
    const clientIp = getClientIp(c, deps.config.TRUST_PROXY);
    const rl = refreshLimiter.check(`abs-refresh:${clientIp}`);
    if (!rl.allowed) {
      c.header('Retry-After', String(rl.retryAfterSec));
      return c.json({ error: 'Too many refresh attempts. Please try again later.' }, 429);
    }

    const rawRefresh =
      c.req.header('x-refresh-token')?.trim() || getCookie(c, 'refresh_token') || '';
    if (!rawRefresh) {
      return c.json({ error: 'Refresh token required' }, 401);
    }

    const tokenHash = createHash('sha256').update(rawRefresh).digest('hex');
    const now = new Date();
    const nowIso = now.toISOString();
    const ttlDays = Math.max(1, deps.config.REFRESH_TOKEN_TTL_DAYS);
    const ttlSec = ttlDays * 86_400;
    const expiresAt = new Date(now.getTime() + ttlSec * 1000).toISOString();
    const graceMs = Math.max(0, deps.config.REFRESH_GRACE_SEC) * 1000;

    const buildAuthContextForRow = (row: {
      id: string;
      userId: string;
      username: string;
      role: 'admin' | 'user';
      canAccessAllLibraries: boolean;
      canDownload: boolean;
      canAccessExplicit: boolean;
    }): AuthContext => {
      const allowedLibraryIds =
        row.role === 'admin' || row.canAccessAllLibraries
          ? []
          : loadUserAllowedLibraryIds(deps.db, row.userId);
      return {
        userId: row.userId,
        username: row.username,
        role: row.role,
        sessionId: row.id,
        permissions: resolveEffectivePermissions(row, allowedLibraryIds),
      };
    };

    // 1. Active refresh token lookup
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
      .where(and(eq(sessions.refreshTokenHash, tokenHash), eq(sessions.audience, 'abs')))
      .get();

    if (sessionRow) {
      if (sessionRow.revokedAt !== null || !sessionRow.isActive || sessionRow.expiresAt <= nowIso) {
        return c.json({ error: 'Invalid or expired refresh token' }, 401);
      }

      const newRefreshToken = randomBytes(32).toString('hex');
      const newRefreshHash = createHash('sha256').update(newRefreshToken).digest('hex');
      const prevTokenGraceUntil =
        graceMs > 0 ? new Date(now.getTime() + graceMs).toISOString() : null;

      const newAccessToken = await signAccessToken(
        {
          userId: sessionRow.userId,
          sessionId: sessionRow.id,
          username: sessionRow.username,
          role: sessionRow.role as 'admin' | 'user',
          aud: 'abs',
        },
        deps.config.JWT_SECRET,
        ttlSec
      );

      const updated = deps.db
        .update(sessions)
        .set({
          refreshTokenHash: newRefreshHash,
          prevRefreshTokenHash: tokenHash,
          prevTokenGraceUntil,
          lastUsedAt: nowIso,
          expiresAt,
        })
        .where(
          and(
            eq(sessions.id, sessionRow.id),
            eq(sessions.refreshTokenHash, tokenHash),
            isNull(sessions.revokedAt)
          )
        )
        .returning({ id: sessions.id })
        .all();

      const auth = buildAuthContextForRow(sessionRow);

      if (updated.length === 0) {
        const cached = deps.refreshGraceCache.get(tokenHash);
        if (cached && cached.expiresAtMs > Date.now()) {
          const payload = buildAbsLoginResponse(
            deps,
            auth,
            cached.accessToken,
            cached.refreshToken,
            true
          );
          if (!payload) return c.json({ error: 'User not found' }, 404);
          return c.json(payload);
        }
        return c.json({ error: 'Invalid or expired refresh token' }, 401);
      }

      if (graceMs > 0) {
        pruneExpiredGraceEntries(deps);
        deps.refreshGraceCache.set(tokenHash, {
          accessToken: newAccessToken,
          refreshToken: newRefreshToken,
          expiresAtMs: now.getTime() + graceMs,
        });
      }

      const payload = buildAbsLoginResponse(deps, auth, newAccessToken, newRefreshToken, true);
      if (!payload) {
        return c.json({ error: 'User not found' }, 404);
      }
      return c.json(payload);
    }

    // 2. Previous refresh token lookup: honor grace window or revoke on reuse outside grace
    const prevRow = deps.db
      .select({
        id: sessions.id,
        expiresAt: sessions.expiresAt,
        revokedAt: sessions.revokedAt,
        prevTokenGraceUntil: sessions.prevTokenGraceUntil,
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
      .where(and(eq(sessions.prevRefreshTokenHash, tokenHash), eq(sessions.audience, 'abs')))
      .get();

    if (prevRow) {
      if (prevRow.revokedAt !== null || prevRow.expiresAt <= nowIso) {
        return c.json({ error: 'Session revoked or expired' }, 401);
      }
      const withinGrace =
        prevRow.prevTokenGraceUntil !== null && prevRow.prevTokenGraceUntil >= nowIso;
      if (!withinGrace) {
        deps.db
          .update(sessions)
          .set({ revokedAt: nowIso })
          .where(eq(sessions.id, prevRow.id))
          .run();
        invalidateAuthCacheForSession(prevRow.id);
        return c.json({ error: 'Refresh token reuse detected; session revoked' }, 401);
      }
      if (!prevRow.isActive) {
        return c.json({ error: 'Account is disabled' }, 403);
      }

      const auth = buildAuthContextForRow(prevRow);
      const cached = deps.refreshGraceCache.get(tokenHash);
      if (cached && cached.expiresAtMs > Date.now()) {
        const payload = buildAbsLoginResponse(
          deps,
          auth,
          cached.accessToken,
          cached.refreshToken,
          true
        );
        if (!payload) return c.json({ error: 'User not found' }, 404);
        return c.json(payload);
      }

      // Fallback if server restarted during grace window
      const fallbackRefresh = randomBytes(32).toString('hex');
      const fallbackHash = createHash('sha256').update(fallbackRefresh).digest('hex');
      deps.db
        .update(sessions)
        .set({ refreshTokenHash: fallbackHash, lastUsedAt: nowIso })
        .where(eq(sessions.id, prevRow.id))
        .run();
      const fallbackAccess = await signAccessToken(
        {
          userId: prevRow.userId,
          sessionId: prevRow.id,
          username: prevRow.username,
          role: prevRow.role as 'admin' | 'user',
          aud: 'abs',
        },
        deps.config.JWT_SECRET,
        ttlSec
      );
      const graceExpiresMs = prevRow.prevTokenGraceUntil
        ? Math.max(Date.now() + 5_000, Date.parse(prevRow.prevTokenGraceUntil))
        : Date.now() + 60_000;
      deps.refreshGraceCache.set(tokenHash, {
        accessToken: fallbackAccess,
        refreshToken: fallbackRefresh,
        expiresAtMs: graceExpiresMs,
      });
      const payload = buildAbsLoginResponse(deps, auth, fallbackAccess, fallbackRefresh, true);
      if (!payload) return c.json({ error: 'User not found' }, 404);
      return c.json(payload);
    }

    return c.json({ error: 'Invalid or expired refresh token' }, 401);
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

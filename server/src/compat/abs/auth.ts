import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import type { Context, Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { z } from 'zod';
import { bookmarks, books, libraries, progress, sessions, users } from '../../db/schema';
import { getDisableLocalLogin } from '../../lib/app-settings';
import { signAccessToken, verifyAccessToken } from '../../lib/jwt';
import {
  canAccessBook,
  canAccessLibrary,
  loadUserAllowedLibraryIds,
  resolveEffectivePermissions,
} from '../../lib/permissions';
import { createAccountLockoutTracker, createRateLimiter, getClientIp } from '../../lib/rate-limit';
import { rotateRefreshTokenSession } from '../../lib/refresh-rotation';
import { invalidateAuthCacheForSession } from '../../middleware/auth';
import {
  getDummyPasswordHash,
  hasUsableEnabledSsoProvider,
  type SharedAuthProtection,
} from '../../services/auth-sessions';
import { recordActivity } from '../../services/activity-log';
import type { AppDependencies, AuthContext, HonoEnv } from '../../types';
import { parseAbsJsonBody } from './routes-shared';
import {
  ABS_SERVER_VERSION,
  buildAbsServerSettings,
  mapAbsBookmark,
  mapAbsMediaProgress,
  mapAbsUser,
} from './mappers';
import { computeAbsOverallPositionsByBook } from './routes-shared';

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
    if (!payload || payload.aud !== 'abs') {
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
          eq(sessions.audience, 'abs'),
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
        libraryId: books.libraryId,
        explicit: books.explicit,
        missingAt: books.missingAt,
        durationSec: books.durationSec,
      },
    })
    .from(progress)
    .innerJoin(books, eq(progress.bookId, books.id))
    .where(and(eq(progress.userId, userRow.id), isNull(books.trashedAt)))
    .all()
    .filter((r) => !r.book.missingAt && canAccessBook(auth, r.book));

  const overallPosByBook = computeAbsOverallPositionsByBook(
    deps,
    progressRows.map((r) => r.prog)
  );
  const mediaProgress = progressRows.map((r) =>
    mapAbsMediaProgress(r.prog, r.book, overallPosByBook.get(r.book.id) ?? 0)
  );

  const bookmarkRows = deps.db
    .select({
      bm: bookmarks,
      book: {
        libraryId: books.libraryId,
        explicit: books.explicit,
        missingAt: books.missingAt,
      },
    })
    .from(bookmarks)
    .innerJoin(books, eq(bookmarks.bookId, books.id))
    .where(and(eq(bookmarks.userId, userRow.id), isNull(books.trashedAt)))
    .all()
    .filter((r) => !r.book.missingAt && canAccessBook(auth, r.book))
    .map((r) => r.bm);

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

export function registerAbsAuthRoutes(
  router: Hono<AbsEnv>,
  deps: AppDependencies,
  sharedProtection?: SharedAuthProtection
) {
  const requireAbsAuth = createAbsAuthMiddleware(deps);
  const loginLimiter =
    sharedProtection?.loginLimiter ??
    createRateLimiter({
      windowMs: 15 * 60_000,
      max: 20,
    });
  const refreshLimiter = createRateLimiter({
    windowMs: 15 * 60_000,
    max: 60,
  });
  const accountLockout = sharedProtection?.accountLockout ?? createAccountLockoutTracker();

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
    const clientIp = getClientIp(c, deps.config.trustProxyPolicy ?? deps.config.TRUST_PROXY);
    const rl = loginLimiter.check(`login:${clientIp}`);
    if (!rl.allowed) {
      c.header('Retry-After', String(rl.retryAfterSec));
      return c.json({ error: 'Too many login attempts. Please try again later.' }, 429);
    }

    const parsed = await parseAbsJsonBody(
      c,
      z.object({
        username: z.string().optional().catch(undefined),
        password: z.string().optional().catch(undefined),
      })
    );
    if (!parsed.ok) {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const username = parsed.data.username?.trim() ?? '';
    const password = parsed.data.password ?? '';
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
      const failResult = accountLockout.recordFailure(usernameLower);
      if (failResult.locked) {
        const userAgent = c.req.header('user-agent')?.slice(0, 160);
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
            source: 'abs',
            ...(userAgent ? { userAgent } : {}),
          },
        });
      }
      return c.json({ error: 'Invalid username or password' }, 401);
    }

    if (userRow.role !== 'admin' && getDisableLocalLogin(deps.db)) {
      if (hasUsableEnabledSsoProvider(deps.db, deps.config.JWT_SECRET)) {
        return c.json(
          { error: 'Local password sign-in is disabled. Please sign in with SSO.' },
          403
        );
      }
    }

    accountLockout.recordSuccess(usernameLower);

    const returnTokens = c.req.header('x-return-tokens')?.toLowerCase() === 'true';
    const now = new Date();
    const ttlDays = Math.max(1, deps.config.REFRESH_TOKEN_TTL_DAYS);
    const sessionTtlSec = ttlDays * 86_400;
    // Modern ABS clients opting into `x-return-tokens: true` support `/abs/auth/refresh`,
    // so keep their access JWT short-lived; preserve session-length tokens for legacy clients.
    const accessTokenTtlSec = returnTokens
      ? Math.min(sessionTtlSec, Math.max(deps.config.ACCESS_TOKEN_TTL_SEC, 3600))
      : sessionTtlSec;
    const expiresAt = new Date(now.getTime() + sessionTtlSec * 1000).toISOString();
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
      accessTokenTtlSec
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

    const payload = buildAbsLoginResponse(deps, auth, token, refreshToken, returnTokens);
    if (!payload) {
      return c.json({ error: 'User not found' }, 404);
    }
    return c.json(payload);
  });

  router.post('/auth/refresh', async (c: Context<AbsEnv>) => {
    const clientIp = getClientIp(c, deps.config.trustProxyPolicy ?? deps.config.TRUST_PROXY);
    const rl = refreshLimiter.check(`abs-refresh:${clientIp}`);
    if (!rl.allowed) {
      c.header('Retry-After', String(rl.retryAfterSec));
      return c.json({ error: 'Too many refresh attempts. Please try again later.' }, 429);
    }

    const rawRefresh = c.req.header('x-refresh-token')?.trim() || '';
    if (!rawRefresh) {
      return c.json({ error: 'Refresh token required' }, 401);
    }

    if (c.req.raw.signal?.aborted) {
      return new Response(null, { status: 499 });
    }

    const ttlDays = Math.max(1, deps.config.REFRESH_TOKEN_TTL_DAYS);
    const ttlSec = ttlDays * 86_400;
    const result = await rotateRefreshTokenSession(deps, {
      audience: 'abs',
      rawRefreshToken: rawRefresh,
      accessTokenTtlSec: ttlSec,
      inactiveActiveStatus: 401,
      signal: c.req.raw.signal,
    });

    if (!result.ok) {
      if (result.aborted) {
        return new Response(null, { status: 499 });
      }
      return c.json({ error: result.error }, result.status);
    }

    const { sessionId, user, accessToken, refreshToken } = result;
    const allowedLibraryIds =
      user.role === 'admin' || user.canAccessAllLibraries
        ? []
        : loadUserAllowedLibraryIds(deps.db, user.id);
    const auth: AuthContext = {
      userId: user.id,
      username: user.username,
      role: user.role,
      sessionId,
      permissions: resolveEffectivePermissions(user, allowedLibraryIds),
    };

    const payload = buildAbsLoginResponse(deps, auth, accessToken, refreshToken, true);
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

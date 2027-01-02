import { and, eq, isNull } from 'drizzle-orm';
import { getCookie } from 'hono/cookie';
import { createMiddleware } from 'hono/factory';
import { sessions, users } from '../db/schema';
import { recordAndroidClientVersion } from '../lib/android-client-version';
import { verifyAccessToken } from '../lib/jwt';
import { loadUserAllowedLibraryIds, resolveEffectivePermissions } from '../lib/permissions';
import type { AppDependencies, AuthContext, HonoEnv } from '../types';

export const ACCESS_COOKIE_NAME = 'access_token';
export const REFRESH_COOKIE_NAME = 'refresh_token';

const AUTH_CACHE_TTL_MS = 5_000;
const AUTH_CACHE_MAX_ENTRIES = 500;

interface CachedAuthEntry {
  auth: AuthContext;
  expiresAtMs: number;
}

const authCache = new Map<string, CachedAuthEntry>();

export function invalidateAuthCacheForSession(sessionId: string): void {
  for (const [token, entry] of authCache) {
    if (entry.auth.sessionId === sessionId) {
      authCache.delete(token);
    }
  }
}

export function invalidateAuthCacheForUser(userId: string): void {
  for (const [token, entry] of authCache) {
    if (entry.auth.userId === userId) {
      authCache.delete(token);
    }
  }
}

export function clearAuthCache(): void {
  authCache.clear();
}

function getCachedAuth(token: string, nowMs: number): AuthContext | null {
  const entry = authCache.get(token);
  if (!entry) return null;
  if (entry.expiresAtMs <= nowMs) {
    authCache.delete(token);
    return null;
  }
  return entry.auth;
}

function setCachedAuth(
  token: string,
  auth: AuthContext,
  sessionExpiresAtIso: string,
  nowMs: number
): void {
  const sessionExpMs = Date.parse(sessionExpiresAtIso);
  const expiresAtMs = Number.isFinite(sessionExpMs)
    ? Math.min(nowMs + AUTH_CACHE_TTL_MS, sessionExpMs)
    : nowMs + AUTH_CACHE_TTL_MS;
  if (expiresAtMs <= nowMs) return;

  if (authCache.size >= AUTH_CACHE_MAX_ENTRIES && !authCache.has(token)) {
    const oldestKey = authCache.keys().next().value;
    if (oldestKey !== undefined) {
      authCache.delete(oldestKey);
    }
  }
  authCache.set(token, { auth, expiresAtMs });
}

export function createAuthMiddleware(deps: AppDependencies) {
  return createMiddleware<HonoEnv>(async (c, next) => {
    let token: string | undefined;

    const authHeader = c.req.header('authorization');
    if (authHeader?.toLowerCase().startsWith('bearer ')) {
      token = authHeader.slice(7).trim();
    }

    if (!token) {
      token = getCookie(c, ACCESS_COOKIE_NAME);
    }

    if (!token) {
      return c.json({ error: 'Authentication required' }, 401);
    }

    const nowMs = Date.now();
    const userAgent = c.req.header('user-agent');
    const appVersionHeader = c.req.header('x-app-version');
    const cachedAuth = getCachedAuth(token, nowMs);
    const expectedSyncUserId = c.req.header('x-sync-expected-user-id')?.trim();
    if (cachedAuth) {
      if (expectedSyncUserId && expectedSyncUserId !== cachedAuth.userId) {
        return c.json({ error: 'Sync user mismatch' }, 409);
      }
      recordAndroidClientVersion(deps.db, cachedAuth.sessionId, userAgent, appVersionHeader, nowMs);
      c.set('auth', cachedAuth);
      await next();
      return;
    }

    const payload = await verifyAccessToken(token, deps.config.JWT_SECRET);
    if (!payload || payload.aud === 'abs') {
      return c.json({ error: 'Invalid or expired access token' }, 401);
    }

    // Verify session is still active (ensures immediate logout/revocation across devices)
    const nowIso = new Date(nowMs).toISOString();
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
          eq(sessions.audience, 'native'),
          isNull(sessions.revokedAt)
        )
      )
      .get();

    if (!sessionRow || sessionRow.expiresAt <= nowIso) {
      return c.json({ error: 'Session revoked or expired' }, 401);
    }

    if (!sessionRow.isActive) {
      return c.json({ error: 'Account is disabled' }, 401);
    }

    const allowedLibraryIds =
      sessionRow.role !== 'admin' && !sessionRow.canAccessAllLibraries
        ? loadUserAllowedLibraryIds(deps.db, sessionRow.userId)
        : [];

    const authContext: AuthContext = {
      userId: sessionRow.userId,
      sessionId: sessionRow.id,
      username: sessionRow.username,
      role: sessionRow.role,
      permissions: resolveEffectivePermissions(sessionRow, allowedLibraryIds),
    };
    if (expectedSyncUserId && expectedSyncUserId !== authContext.userId) {
      return c.json({ error: 'Sync user mismatch' }, 409);
    }
    setCachedAuth(token, authContext, sessionRow.expiresAt, nowMs);
    recordAndroidClientVersion(deps.db, authContext.sessionId, userAgent, appVersionHeader, nowMs);
    c.set('auth', authContext);

    await next();
  });
}

export const requireAdmin = createMiddleware<HonoEnv>(async (c, next) => {
  const auth = c.get('auth');
  if (auth?.role !== 'admin') {
    return c.json({ error: 'Admin privileges required' }, 403);
  }
  await next();
});

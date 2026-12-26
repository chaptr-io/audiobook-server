import { and, eq, isNull } from 'drizzle-orm';
import { sessions, type User, users } from '../db/schema';
import { generateRefreshToken, sha256Hex } from './crypto';
import { signAccessToken } from './jwt';
import { invalidateAuthCacheForSession } from '../middleware/auth';
import { pruneExpiredGraceEntries } from '../routes/auth';
import type { AppDependencies } from '../types';

export type RefreshRotationResult =
  | {
      ok: true;
      sessionId: string;
      user: User;
      accessToken: string;
      refreshToken: string;
    }
  | {
      ok: false;
      status: 401 | 403;
      error: string;
      code?: 'account_disabled';
      clearCookies: boolean;
    };

export interface RotateRefreshTokenOptions {
  audience: 'native' | 'abs';
  rawRefreshToken: string;
  accessTokenTtlSec: number;
  /** HTTP status when an active session's user is disabled (default 403). */
  inactiveActiveStatus?: 401 | 403;
}

/**
 * Shared refresh-token rotation + grace-window + reuse-detection handler used by
 * both `/api/auth/refresh` (native) and `/abs/auth/refresh` (Audiobookshelf).
 */
export async function rotateRefreshTokenSession(
  deps: AppDependencies,
  opts: RotateRefreshTokenOptions
): Promise<RefreshRotationResult> {
  const { audience, rawRefreshToken, accessTokenTtlSec, inactiveActiveStatus = 403 } = opts;

  pruneExpiredGraceEntries(deps);

  const tokenHash = sha256Hex(rawRefreshToken);
  const now = new Date();
  const nowIso = now.toISOString();
  const ttlDays = Math.max(1, deps.config.REFRESH_TOKEN_TTL_DAYS);
  const newExpiresAt = new Date(now.getTime() + ttlDays * 86_400 * 1000).toISOString();
  const graceMs = Math.max(0, deps.config.REFRESH_GRACE_SEC) * 1000;

  const signForUser = (user: User, sessionId: string) =>
    signAccessToken(
      {
        userId: user.id,
        sessionId,
        username: user.username,
        role: user.role,
        ...(audience === 'abs' ? { aud: 'abs' as const } : {}),
      },
      deps.config.JWT_SECRET,
      accessTokenTtlSec
    );

  // 1. Primary lookup: current active refresh token
  const currentSession = deps.db
    .select()
    .from(sessions)
    .where(and(eq(sessions.refreshTokenHash, tokenHash), eq(sessions.audience, audience)))
    .get();

  if (currentSession) {
    if (currentSession.revokedAt !== null || currentSession.expiresAt <= nowIso) {
      return {
        ok: false,
        status: 401,
        error:
          audience === 'abs' ? 'Invalid or expired refresh token' : 'Session revoked or expired',
        clearCookies: true,
      };
    }

    const user = deps.db.select().from(users).where(eq(users.id, currentSession.userId)).get();
    if (!user) {
      return { ok: false, status: 401, error: 'User not found', clearCookies: false };
    }
    if (!user.isActive) {
      return {
        ok: false,
        status: inactiveActiveStatus,
        error:
          inactiveActiveStatus === 401 ? 'Invalid or expired refresh token' : 'Account is disabled',
        ...(inactiveActiveStatus === 403 ? { code: 'account_disabled' as const } : {}),
        clearCookies: true,
      };
    }

    const newRefreshToken = generateRefreshToken();
    const newRefreshHash = sha256Hex(newRefreshToken);
    const graceUntilIso = graceMs > 0 ? new Date(now.getTime() + graceMs).toISOString() : null;
    const accessToken = await signForUser(user, currentSession.id);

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
        return {
          ok: true,
          sessionId: currentSession.id,
          user,
          accessToken: cached.accessToken,
          refreshToken: cached.refreshToken,
        };
      }
      return {
        ok: false,
        status: 401,
        error: audience === 'abs' ? 'Invalid or expired refresh token' : 'Invalid refresh token',
        clearCookies: true,
      };
    }

    if (graceMs > 0) {
      pruneExpiredGraceEntries(deps);
      deps.refreshGraceCache.set(tokenHash, {
        accessToken,
        refreshToken: newRefreshToken,
        expiresAtMs: now.getTime() + graceMs,
      });
    }

    return {
      ok: true,
      sessionId: currentSession.id,
      user,
      accessToken,
      refreshToken: newRefreshToken,
    };
  }

  // 2. Grace-window / reuse detection lookup: previous refresh token
  const prevSession = deps.db
    .select()
    .from(sessions)
    .where(and(eq(sessions.prevRefreshTokenHash, tokenHash), eq(sessions.audience, audience)))
    .get();

  if (prevSession) {
    if (prevSession.revokedAt !== null || prevSession.expiresAt <= nowIso) {
      return {
        ok: false,
        status: 401,
        error: 'Session revoked or expired',
        clearCookies: true,
      };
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
      return {
        ok: false,
        status: 401,
        error: 'Refresh token reuse detected; session revoked',
        clearCookies: true,
      };
    }

    const user = deps.db.select().from(users).where(eq(users.id, prevSession.userId)).get();
    if (!user) {
      return { ok: false, status: 401, error: 'User not found', clearCookies: false };
    }
    if (!user.isActive) {
      return {
        ok: false,
        status: inactiveActiveStatus,
        code: 'account_disabled',
        error: 'Account is disabled',
        clearCookies: true,
      };
    }

    const cached = deps.refreshGraceCache.get(tokenHash);
    if (cached && cached.expiresAtMs > Date.now()) {
      return {
        ok: true,
        sessionId: prevSession.id,
        user,
        accessToken: cached.accessToken,
        refreshToken: cached.refreshToken,
      };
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

    const accessToken = await signForUser(user, prevSession.id);
    const graceExpiresMs = prevSession.prevTokenGraceUntil
      ? Math.max(Date.now() + 5_000, Date.parse(prevSession.prevTokenGraceUntil))
      : Date.now() + 60_000;
    pruneExpiredGraceEntries(deps);
    deps.refreshGraceCache.set(tokenHash, {
      accessToken,
      refreshToken: fallbackRefresh,
      expiresAtMs: graceExpiresMs,
    });

    return {
      ok: true,
      sessionId: prevSession.id,
      user,
      accessToken,
      refreshToken: fallbackRefresh,
    };
  }

  return {
    ok: false,
    status: 401,
    error: audience === 'abs' ? 'Invalid or expired refresh token' : 'Invalid refresh token',
    clearCookies: true,
  };
}

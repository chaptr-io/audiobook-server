import { and, eq, isNull } from 'drizzle-orm';
import { sessions, type User, users } from '../db/schema';
import { generateRefreshToken, sha256Hex } from './crypto';
import { signAccessToken } from './jwt';
import { invalidateAuthCacheForSession } from '../middleware/auth';
import { pruneExpiredGraceEntries } from '../services/auth-sessions';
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
      aborted: true;
    }
  | {
      ok: false;
      aborted?: false;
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
  /** Optional request abort signal; prevents mutating/rotating tokens after client disconnect. */
  signal?: AbortSignal;
}

export interface RefreshSessionSnapshot {
  id: string;
  userId: string;
  audience: 'native' | 'abs';
  revokedAt: string | null;
  expiresAt: string;
  prevTokenGraceUntil: string | null;
}

export interface RefreshUserSnapshot {
  isActive: boolean;
}

export interface RefreshGraceCacheEntry {
  accessToken: string;
  refreshToken: string;
  expiresAtMs: number;
}

export interface EvaluateRefreshRotationInput {
  audience: 'native' | 'abs';
  nowMs: number;
  inactiveActiveStatus?: 401 | 403;
  match:
    | { kind: 'none' }
    | {
        kind: 'current' | 'previous';
        session: RefreshSessionSnapshot;
        user: RefreshUserSnapshot | null;
      };
  graceCacheHit: RefreshGraceCacheEntry | null;
}

export type RefreshRotationDecision =
  | { action: 'rotate_current' }
  | { action: 'return_grace_cache'; accessToken: string; refreshToken: string }
  | { action: 'rotate_grace_fallback' }
  | {
      action: 'revoke_reuse';
      sessionId: string;
      userId: string;
      status: 401;
      error: string;
      clearCookies: true;
    }
  | {
      action: 'reject';
      status: 401 | 403;
      error: string;
      code?: 'account_disabled';
      clearCookies: boolean;
    };

/**
 * Pure state-machine decision function for refresh-token rotation, grace-window
 * replay, reuse-detection revocation, expiry, disabled accounts, and audience
 * isolation. Called by `rotateRefreshTokenSession` and exhaustively verified by
 * property tests.
 */
export function evaluateRefreshRotation(
  input: EvaluateRefreshRotationInput
): RefreshRotationDecision {
  const { audience, nowMs, inactiveActiveStatus = 403, match, graceCacheHit } = input;

  if (match.kind === 'none' || match.session.audience !== audience) {
    return {
      action: 'reject',
      status: 401,
      error: audience === 'abs' ? 'Invalid or expired refresh token' : 'Invalid refresh token',
      clearCookies: true,
    };
  }

  const nowIso = new Date(nowMs).toISOString();
  const { session, user } = match;

  if (match.kind === 'current') {
    if (session.revokedAt !== null || session.expiresAt <= nowIso) {
      return {
        action: 'reject',
        status: 401,
        error:
          audience === 'abs' ? 'Invalid or expired refresh token' : 'Session revoked or expired',
        clearCookies: true,
      };
    }

    if (!user) {
      return { action: 'reject', status: 401, error: 'User not found', clearCookies: false };
    }

    if (!user.isActive) {
      return {
        action: 'reject',
        status: inactiveActiveStatus,
        error:
          inactiveActiveStatus === 401 ? 'Invalid or expired refresh token' : 'Account is disabled',
        ...(inactiveActiveStatus === 403 ? { code: 'account_disabled' as const } : {}),
        clearCookies: true,
      };
    }

    return { action: 'rotate_current' };
  }

  // match.kind === 'previous'
  if (session.revokedAt !== null || session.expiresAt <= nowIso) {
    return {
      action: 'reject',
      status: 401,
      error: 'Session revoked or expired',
      clearCookies: true,
    };
  }

  const withinGrace = session.prevTokenGraceUntil !== null && session.prevTokenGraceUntil >= nowIso;

  if (!withinGrace) {
    return {
      action: 'revoke_reuse',
      sessionId: session.id,
      userId: session.userId,
      status: 401,
      error: 'Refresh token reuse detected; session revoked',
      clearCookies: true,
    };
  }

  if (!user) {
    return { action: 'reject', status: 401, error: 'User not found', clearCookies: false };
  }

  if (!user.isActive) {
    return {
      action: 'reject',
      status: inactiveActiveStatus,
      code: 'account_disabled',
      error: 'Account is disabled',
      clearCookies: true,
    };
  }

  if (graceCacheHit && graceCacheHit.expiresAtMs > nowMs) {
    return {
      action: 'return_grace_cache',
      accessToken: graceCacheHit.accessToken,
      refreshToken: graceCacheHit.refreshToken,
    };
  }

  return { action: 'rotate_grace_fallback' };
}

/**
 * Shared refresh-token rotation + grace-window + reuse-detection handler used by
 * both `/api/auth/refresh` (native) and `/abs/auth/refresh` (Audiobookshelf).
 */
export async function rotateRefreshTokenSession(
  deps: AppDependencies,
  opts: RotateRefreshTokenOptions
): Promise<RefreshRotationResult> {
  const { audience, rawRefreshToken, accessTokenTtlSec, inactiveActiveStatus = 403, signal } = opts;

  if (signal?.aborted) {
    return { ok: false, aborted: true };
  }

  pruneExpiredGraceEntries(deps);

  const tokenHash = sha256Hex(rawRefreshToken);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const ttlDays = Math.max(1, deps.config.REFRESH_TOKEN_TTL_DAYS);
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
    const user =
      currentSession.revokedAt === null && currentSession.expiresAt > nowIso
        ? (deps.db.select().from(users).where(eq(users.id, currentSession.userId)).get() ?? null)
        : null;

    const decision = evaluateRefreshRotation({
      audience,
      nowMs,
      inactiveActiveStatus,
      match: {
        kind: 'current',
        session: {
          id: currentSession.id,
          userId: currentSession.userId,
          audience: currentSession.audience as 'native' | 'abs',
          revokedAt: currentSession.revokedAt,
          expiresAt: currentSession.expiresAt,
          prevTokenGraceUntil: currentSession.prevTokenGraceUntil,
        },
        user,
      },
      graceCacheHit: null,
    });

    if (decision.action === 'reject') {
      return {
        ok: false,
        status: decision.status,
        error: decision.error,
        ...(decision.code ? { code: decision.code } : {}),
        clearCookies: decision.clearCookies,
      };
    }

    if (decision.action !== 'rotate_current' || !user) {
      return { ok: false, status: 401, error: 'Invalid refresh token', clearCookies: true };
    }

    const newRefreshToken = generateRefreshToken();
    const newRefreshHash = sha256Hex(newRefreshToken);
    const accessToken = await signForUser(user, currentSession.id);

    if (signal?.aborted) {
      return { ok: false, aborted: true };
    }

    // Compute commit/grace timestamps right before persisting so any async or event-loop
    // pause prior to the DB write never eats into the grace window.
    const commitNow = new Date();
    const commitNowIso = commitNow.toISOString();
    const newExpiresAt = new Date(commitNow.getTime() + ttlDays * 86_400 * 1000).toISOString();
    const graceUntilIso =
      graceMs > 0 ? new Date(commitNow.getTime() + graceMs).toISOString() : null;

    const updatedRows = deps.db
      .update(sessions)
      .set({
        refreshTokenHash: newRefreshHash,
        prevRefreshTokenHash: tokenHash,
        prevTokenGraceUntil: graceUntilIso,
        lastUsedAt: commitNowIso,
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
        expiresAtMs: commitNow.getTime() + graceMs,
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
    const withinGrace =
      prevSession.revokedAt === null &&
      prevSession.expiresAt > nowIso &&
      prevSession.prevTokenGraceUntil !== null &&
      prevSession.prevTokenGraceUntil >= nowIso;
    const user = withinGrace
      ? (deps.db.select().from(users).where(eq(users.id, prevSession.userId)).get() ?? null)
      : null;
    const cached = deps.refreshGraceCache.get(tokenHash) ?? null;

    const decision = evaluateRefreshRotation({
      audience,
      nowMs,
      inactiveActiveStatus,
      match: {
        kind: 'previous',
        session: {
          id: prevSession.id,
          userId: prevSession.userId,
          audience: prevSession.audience as 'native' | 'abs',
          revokedAt: prevSession.revokedAt,
          expiresAt: prevSession.expiresAt,
          prevTokenGraceUntil: prevSession.prevTokenGraceUntil,
        },
        user,
      },
      graceCacheHit: cached,
    });

    if (decision.action === 'revoke_reuse') {
      // Token reuse outside grace window -> compromise detected, revoke session immediately
      deps.db
        .update(sessions)
        .set({ revokedAt: nowIso })
        .where(eq(sessions.id, decision.sessionId))
        .run();
      invalidateAuthCacheForSession(decision.sessionId);
      deps.events.emitSessionRevoked(decision.userId, { sessionId: decision.sessionId });
      return {
        ok: false,
        status: decision.status,
        error: decision.error,
        clearCookies: decision.clearCookies,
      };
    }

    if (decision.action === 'reject') {
      return {
        ok: false,
        status: decision.status,
        error: decision.error,
        ...(decision.code ? { code: decision.code } : {}),
        clearCookies: decision.clearCookies,
      };
    }

    if (decision.action === 'return_grace_cache' && user) {
      return {
        ok: true,
        sessionId: prevSession.id,
        user,
        accessToken: decision.accessToken,
        refreshToken: decision.refreshToken,
      };
    }

    if (decision.action === 'rotate_grace_fallback' && user) {
      // Fallback if server restarted during grace window: rotate cleanly without revoking
      const fallbackRefresh = generateRefreshToken();
      const fallbackHash = sha256Hex(fallbackRefresh);
      const accessToken = await signForUser(user, prevSession.id);
      if (signal?.aborted) {
        return { ok: false, aborted: true };
      }
      const fallbackNowIso = new Date().toISOString();
      deps.db
        .update(sessions)
        .set({
          refreshTokenHash: fallbackHash,
          lastUsedAt: fallbackNowIso,
        })
        .where(eq(sessions.id, prevSession.id))
        .run();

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
  }

  const noneDecision = evaluateRefreshRotation({
    audience,
    nowMs,
    inactiveActiveStatus,
    match: { kind: 'none' },
    graceCacheHit: null,
  });
  return {
    ok: false,
    status: noneDecision.action === 'reject' ? noneDecision.status : 401,
    error: noneDecision.action === 'reject' ? noneDecision.error : 'Invalid refresh token',
    clearCookies: true,
  };
}

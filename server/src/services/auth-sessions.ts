import { eq } from 'drizzle-orm';
import type { Context } from 'hono';
import { deleteCookie, setCookie } from 'hono/cookie';
import { sessions, ssoProviders, type User } from '../db/schema';
import { upsertSavedAccountInJar } from '../lib/account-jar';
import { decryptSecret, generateId, generateRefreshToken, sha256Hex } from '../lib/crypto';
import { signAccessToken } from '../lib/jwt';
import { loadUserAllowedLibraryIds, serializeUserPermissions } from '../lib/permissions';
import type { createAccountLockoutTracker, createRateLimiter } from '../lib/rate-limit';
import { isRequestSecure } from '../lib/request-security';
import { ACCESS_COOKIE_NAME, REFRESH_COOKIE_NAME } from '../middleware/auth';
import type { AppDependencies, HonoEnv } from '../types';

export const SSO_CLIENT_SECRET_PURPOSE = 'sso-client-secret';
export const MAX_REFRESH_GRACE_ENTRIES = 5_000;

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

export interface SharedAuthProtection {
  loginLimiter: ReturnType<typeof createRateLimiter>;
  accountLockout: ReturnType<typeof createAccountLockoutTracker>;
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

export function setAuthCookies(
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

export function clearAuthCookies(c: Context, deps: AppDependencies): void {
  const secure = isRequestSecure(c, deps.config);
  deleteCookie(c, ACCESS_COOKIE_NAME, { path: '/', secure, sameSite: 'Lax' });
  deleteCookie(c, REFRESH_COOKIE_NAME, { path: '/api/auth', secure, sameSite: 'Lax' });
}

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

let dummyPasswordHashPromise: Promise<string> | null = null;
export function getDummyPasswordHash(): Promise<string> {
  if (!dummyPasswordHashPromise) {
    dummyPasswordHashPromise = Bun.password.hash('audiobook-server-dummy-password-for-timing');
  }
  return dummyPasswordHashPromise;
}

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

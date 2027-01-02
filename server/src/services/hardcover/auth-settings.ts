import { eq, sql } from 'drizzle-orm';
import type { AppConfig } from '../../config';
import type { AppDatabase } from '../../db';
import {
  type UserHardcoverSettingsRow,
  userHardcoverBooks,
  userHardcoverSettings,
  users,
} from '../../db/schema';
import { decryptSecret, encryptSecret } from '../../lib/crypto';
import {
  HardcoverApiError,
  type HardcoverClient,
  normalizeHardcoverToken,
} from '../../lib/hardcover';
import { invalidateSharedHardcoverClient } from '../../lib/hardcover-pool';
import { loadUserAllowedLibraryIds, resolveEffectivePermissions } from '../../lib/permissions';
import type { AuthContext } from '../../types';

export const HARDCOVER_TOKEN_PURPOSE = 'hardcover-token';
export const DEFAULT_MIN_PROGRESS_PERCENT = 5;
export const DEFAULT_MIN_MATCH_CONFIDENCE = 0.85;

export interface SerializedHardcoverSettings {
  hasToken: boolean;
  hardcoverUserId: number | null;
  hardcoverUsername: string | null;
  enabled: boolean;
  autoSync: boolean;
  syncReviews: boolean;
  minProgressPercent: number;
  minMatchConfidence: number;
  lastSyncedAt: string | null;
  lastError: string | null;
  matchedBooksCount: number;
  syncedBooksCount: number;
}

export function getUserHardcoverToken(
  db: AppDatabase,
  config: AppConfig,
  userId: string | null | undefined
): string | null {
  if (!userId) return null;
  const row = db
    .select()
    .from(userHardcoverSettings)
    .where(eq(userHardcoverSettings.userId, userId))
    .get();
  if (!row?.encryptedToken) return null;
  try {
    return decryptSecret(row.encryptedToken, config.JWT_SECRET, HARDCOVER_TOKEN_PURPOSE);
  } catch {
    return null;
  }
}

export function getAnyAdminHardcoverToken(db: AppDatabase, config: AppConfig): string | null {
  const rows = db
    .select({
      encryptedToken: userHardcoverSettings.encryptedToken,
    })
    .from(userHardcoverSettings)
    .innerJoin(users, eq(userHardcoverSettings.userId, users.id))
    .where(eq(users.role, 'admin'))
    .all();

  for (const row of rows) {
    if (!row.encryptedToken) continue;
    try {
      const token = decryptSecret(row.encryptedToken, config.JWT_SECRET, HARDCOVER_TOKEN_PURPOSE);
      if (token.trim()) return token;
    } catch {
      // Try next admin token if decryption fails
    }
  }
  return null;
}

export function getSettingsRow(db: AppDatabase, userId: string): UserHardcoverSettingsRow | null {
  return (
    db.select().from(userHardcoverSettings).where(eq(userHardcoverSettings.userId, userId)).get() ??
    null
  );
}

export function decryptSettingsToken(
  config: AppConfig,
  row: UserHardcoverSettingsRow | null
): string | null {
  if (!row?.encryptedToken) return null;
  try {
    return decryptSecret(row.encryptedToken, config.JWT_SECRET, HARDCOVER_TOKEN_PURPOSE);
  } catch {
    return null;
  }
}

export function hasUndecryptableSettingsToken(
  config: AppConfig,
  row: UserHardcoverSettingsRow | null
): boolean {
  return Boolean(row?.encryptedToken) && decryptSettingsToken(config, row) === null;
}

export function loadUserAuthContext(db: AppDatabase, userId: string): AuthContext | null {
  const user = db
    .select({
      id: users.id,
      username: users.username,
      role: users.role,
      canAccessAllLibraries: users.canAccessAllLibraries,
      canDownload: users.canDownload,
      canAccessExplicit: users.canAccessExplicit,
    })
    .from(users)
    .where(eq(users.id, userId))
    .get();
  if (!user) return null;
  const allowedLibraryIds = loadUserAllowedLibraryIds(db, userId);
  return {
    userId: user.id,
    username: user.username,
    role: user.role,
    permissions: resolveEffectivePermissions(user, allowedLibraryIds),
    sessionId: '',
  };
}

export function getUserSyncConfigFromDb(
  db: AppDatabase,
  config: AppConfig,
  userId: string
): {
  hasToken: boolean;
  enabled: boolean;
  syncReviews: boolean;
  minProgressPercent: number;
} {
  const row = getSettingsRow(db, userId);
  const hasToken = Boolean(decryptSettingsToken(config, row));
  return {
    hasToken,
    enabled: Boolean(row?.enabled && hasToken),
    syncReviews: Boolean(row?.syncReviews),
    minProgressPercent: row?.minProgressPercent ?? DEFAULT_MIN_PROGRESS_PERCENT,
  };
}

export function getSerializedSettings(
  db: AppDatabase,
  config: AppConfig,
  userId: string
): SerializedHardcoverSettings {
  const row = getSettingsRow(db, userId);
  const undecryptable = hasUndecryptableSettingsToken(config, row);
  const hasToken = Boolean(row?.encryptedToken) && !undecryptable;
  const counts = db
    .select({
      matchedBooksCount: sql<number>`count(*)`,
      syncedBooksCount: sql<number>`coalesce(sum(case when ${userHardcoverBooks.lastSyncedAt} is not null then 1 else 0 end), 0)`,
    })
    .from(userHardcoverBooks)
    .where(eq(userHardcoverBooks.userId, userId))
    .get();

  const matchedBooksCount = Number(counts?.matchedBooksCount ?? 0);
  const syncedBooksCount = Number(counts?.syncedBooksCount ?? 0);

  return {
    hasToken,
    hardcoverUserId: row?.hardcoverUserId ?? null,
    hardcoverUsername: row?.hardcoverUsername ?? null,
    enabled: Boolean(row?.enabled),
    autoSync: row ? Boolean(row.autoSync) : true,
    syncReviews: Boolean(row?.syncReviews),
    minProgressPercent: row?.minProgressPercent ?? DEFAULT_MIN_PROGRESS_PERCENT,
    minMatchConfidence: row?.minMatchConfidence ?? DEFAULT_MIN_MATCH_CONFIDENCE,
    lastSyncedAt: row?.lastSyncedAt ?? null,
    lastError: undecryptable
      ? row?.lastError ||
        'Saved Hardcover API token could not be decrypted. Please reconnect your token.'
      : (row?.lastError ?? null),
    matchedBooksCount,
    syncedBooksCount,
  };
}

export async function testHardcoverConnection(
  config: AppConfig,
  db: AppDatabase,
  createClientForToken: (token: string) => HardcoverClient,
  userId: string,
  rawToken?: string | null
): Promise<{ ok: boolean; user?: { id: number; username: string }; error?: string }> {
  try {
    const token =
      rawToken && rawToken.trim().length > 0
        ? normalizeHardcoverToken(rawToken)
        : decryptSettingsToken(config, getSettingsRow(db, userId));

    if (!token) {
      return { ok: false, error: 'No Hardcover API token provided or saved' };
    }

    const client = createClientForToken(token);
    const me = await client.getMe();
    return { ok: true, user: me };
  } catch (err) {
    const msg = err instanceof HardcoverApiError ? err.message : 'Failed to connect to Hardcover';
    return { ok: false, error: msg };
  }
}

export async function updateHardcoverSettings(
  deps: {
    config: AppConfig;
    db: AppDatabase;
    createClientForToken: (token: string) => HardcoverClient;
    setClientForUser: (userId: string, tokenHash: string, client: HardcoverClient) => void;
    deleteClientForUser: (userId: string) => void;
    clearPendingTimersForUser: (userId: string) => void;
  },
  userId: string,
  patch: {
    token?: string | null;
    clearToken?: boolean;
    enabled?: boolean;
    autoSync?: boolean;
    syncReviews?: boolean;
    minProgressPercent?: number;
    minMatchConfidence?: number;
  }
): Promise<SerializedHardcoverSettings> {
  const { config, db } = deps;
  const nowIso = new Date().toISOString();
  const existing = getSettingsRow(db, userId);

  let nextEncryptedToken = existing?.encryptedToken ?? null;
  let nextHardcoverUserId = existing?.hardcoverUserId ?? null;
  let nextHardcoverUsername = existing?.hardcoverUsername ?? null;
  let nextLastError = existing?.lastError ?? null;
  let shouldResetRemoteMappings = false;

  if (patch.clearToken) {
    nextEncryptedToken = null;
    nextHardcoverUserId = null;
    nextHardcoverUsername = null;
    nextLastError = null;
    shouldResetRemoteMappings = true;
    const prevToken = decryptSettingsToken(config, existing);
    if (prevToken) invalidateSharedHardcoverClient(prevToken);
    deps.deleteClientForUser(userId);
  } else if (typeof patch.token === 'string' && patch.token.trim().length > 0) {
    const normalized = normalizeHardcoverToken(patch.token);
    const client = deps.createClientForToken(normalized);
    const me = await client.getMe();
    if (existing?.hardcoverUserId != null && me.id !== existing.hardcoverUserId) {
      shouldResetRemoteMappings = true;
    }
    nextEncryptedToken = encryptSecret(normalized, config.JWT_SECRET, HARDCOVER_TOKEN_PURPOSE);
    nextHardcoverUserId = me.id;
    nextHardcoverUsername = me.username;
    nextLastError = null;
    deps.setClientForUser(userId, nextEncryptedToken, client);
  }

  const nextEnabled = patch.clearToken
    ? false
    : patch.enabled !== undefined
      ? patch.enabled
      : existing
        ? existing.enabled
        : Boolean(nextEncryptedToken);
  const nextAutoSync =
    patch.autoSync !== undefined ? patch.autoSync : existing ? existing.autoSync : true;
  const nextSyncReviews =
    patch.syncReviews !== undefined ? patch.syncReviews : existing ? existing.syncReviews : false;
  const nextMinProgress =
    patch.minProgressPercent !== undefined
      ? Math.max(0, Math.min(100, patch.minProgressPercent))
      : (existing?.minProgressPercent ?? DEFAULT_MIN_PROGRESS_PERCENT);
  const nextMinMatchConfidence =
    patch.minMatchConfidence !== undefined
      ? Math.max(0, Math.min(1, patch.minMatchConfidence))
      : (existing?.minMatchConfidence ?? DEFAULT_MIN_MATCH_CONFIDENCE);

  db.transaction((tx) => {
    if (shouldResetRemoteMappings) {
      tx.update(userHardcoverBooks)
        .set({
          hardcoverUserBookId: null,
          hardcoverReadId: null,
          lastSyncedAt: null,
          lastSyncedPositionSec: null,
          lastSyncedFinished: false,
          lastSyncedRating: null,
          lastSyncedReview: null,
          lastError: null,
          updatedAt: nowIso,
        })
        .where(eq(userHardcoverBooks.userId, userId))
        .run();
    }
    if (existing) {
      tx.update(userHardcoverSettings)
        .set({
          encryptedToken: nextEncryptedToken,
          hardcoverUserId: nextHardcoverUserId,
          hardcoverUsername: nextHardcoverUsername,
          enabled: nextEnabled,
          autoSync: nextAutoSync,
          syncReviews: nextSyncReviews,
          minProgressPercent: nextMinProgress,
          minMatchConfidence: nextMinMatchConfidence,
          lastError: nextLastError,
          updatedAt: nowIso,
        })
        .where(eq(userHardcoverSettings.userId, userId))
        .run();
    } else {
      tx.insert(userHardcoverSettings)
        .values({
          userId,
          encryptedToken: nextEncryptedToken,
          hardcoverUserId: nextHardcoverUserId,
          hardcoverUsername: nextHardcoverUsername,
          enabled: nextEnabled,
          autoSync: nextAutoSync,
          syncReviews: nextSyncReviews,
          minProgressPercent: nextMinProgress,
          minMatchConfidence: nextMinMatchConfidence,
          lastSyncedAt: null,
          lastError: nextLastError,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();
    }
  });

  if (patch.clearToken || !nextEnabled || !nextAutoSync) {
    deps.clearPendingTimersForUser(userId);
  }

  return getSerializedSettings(db, config, userId);
}

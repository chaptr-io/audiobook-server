import { and, eq, isNotNull, isNull, lte, or } from 'drizzle-orm';
import { z } from 'zod';
import { type UserRemoteSyncSettingsRow, userRemoteSyncSettings, users } from '../../db/schema';
import { decryptSecret, encryptSecret } from '../../lib/crypto';
import type { AppDependencies } from '../../types';
import { recordActivity } from '../activity-log';
import {
  USER_DATA_SYNC_CATEGORIES,
  type UserDataImportResult,
  type UserDataSyncCategory,
  UserDataSyncCategorySchema,
} from '../user-data-sync';
import {
  type ExecuteRemoteSyncOutput,
  executeRemoteSyncWithToken,
  type RemoteSyncProgressUpdate,
} from './execute';
import {
  assertNotRedirect,
  createPinnedRemoteSyncFetch,
  createTimeoutSignal,
  extractRemoteError,
  formatHostLabel,
  formatRemoteSyncFetchError,
  REMOTE_SYNC_MAX_AUTH_BYTES,
  RemoteSyncAlreadyRunningError,
  RemoteSyncAuthExpiredError,
  RemoteSyncError,
  type ResolvedRemoteSyncTarget,
  readJsonSafe,
  resolveRemoteSyncTarget,
  type UserDataRemoteDirection,
} from './http';

const REMOTE_SYNC_TOKEN_PURPOSE = 'user-remote-sync-refresh-token';
const SCHEDULER_TICK_MS = 60_000;

function parseCategoriesJson(raw: string | null | undefined): UserDataSyncCategory[] {
  if (!raw) return [...USER_DATA_SYNC_CATEGORIES];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...USER_DATA_SYNC_CATEGORIES];
    const valid: UserDataSyncCategory[] = [];
    for (const item of parsed) {
      const res = UserDataSyncCategorySchema.safeParse(item);
      if (res.success && !valid.includes(res.data)) {
        valid.push(res.data);
      }
    }
    return valid.length > 0 ? valid : [...USER_DATA_SYNC_CATEGORIES];
  } catch {
    return [...USER_DATA_SYNC_CATEGORIES];
  }
}

function countChanges(result: UserDataImportResult | undefined): number {
  if (!result) return 0;
  return Object.values(result.stats ?? {}).reduce(
    (sum, s) => sum + (s?.created ?? 0) + (s?.updated ?? 0),
    0
  );
}

export interface SerializedUserRemoteSyncSettings {
  connected: boolean;
  remoteUrl: string | null;
  remoteUsername: string | null;
  direction: UserDataRemoteDirection;
  categories: UserDataSyncCategory[];
  autoSyncEnabled: boolean;
  intervalMinutes: number;
  nextSyncAt: string | null;
  lastSyncedAt: string | null;
  lastStatus: 'completed' | 'up_to_date' | 'failed' | null;
  lastSummary: string | null;
  lastError: string | null;
  isRunning: boolean;
}

interface ConnectAutoSyncInput {
  remoteUrl: string;
  username: string;
  password: string;
  direction?: UserDataRemoteDirection;
  categories?: UserDataSyncCategory[];
  autoSyncEnabled?: boolean;
  intervalMinutes?: number;
}

interface UpdateAutoSyncInput {
  direction?: UserDataRemoteDirection;
  categories?: UserDataSyncCategory[];
  autoSyncEnabled?: boolean;
  intervalMinutes?: number;
}

export class UserRemoteSyncService {
  private readonly deps: AppDependencies;
  private readonly inFlightUsers = new Map<string, AbortController>();
  private readonly inFlightPromises = new Set<Promise<unknown>>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private tickRunning = false;
  private stopped = false;

  constructor(deps: AppDependencies) {
    this.deps = deps;
  }

  start(): void {
    this.stopped = false;
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.runDueAutoSyncs().catch((err) => {
        console.error('[user-remote-sync] Unhandled error in auto-sync tick:', err);
      });
    }, SCHEDULER_TICK_MS);
    this.timer.unref?.();
  }

  async stop(timeoutMs = 8_000): Promise<void> {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    for (const controller of this.inFlightUsers.values()) {
      controller.abort();
    }
    const active = Array.from(this.inFlightPromises);
    if (active.length > 0) {
      await Promise.race([
        Promise.allSettled(active),
        new Promise<void>((resolve) => {
          const t = setTimeout(resolve, timeoutMs);
          t.unref?.();
        }),
      ]);
    }
  }

  private serialize(
    row: UserRemoteSyncSettingsRow | undefined,
    userId: string
  ): SerializedUserRemoteSyncSettings {
    if (!row?.encryptedRefreshToken) {
      return {
        connected: false,
        remoteUrl: row?.remoteUrl ?? null,
        remoteUsername: row?.remoteUsername ?? null,
        direction: (row?.direction as UserDataRemoteDirection) ?? 'bidirectional',
        categories: parseCategoriesJson(row?.categoriesJson),
        autoSyncEnabled: false,
        intervalMinutes: row?.intervalMinutes ?? 60,
        nextSyncAt: null,
        lastSyncedAt: row?.lastSyncedAt ?? null,
        lastStatus: (row?.lastStatus as SerializedUserRemoteSyncSettings['lastStatus']) ?? null,
        lastSummary: row?.lastSummary ?? null,
        lastError: row?.lastError ?? null,
        isRunning: this.inFlightUsers.has(userId),
      };
    }

    return {
      connected: true,
      remoteUrl: row.remoteUrl,
      remoteUsername: row.remoteUsername,
      direction: row.direction as UserDataRemoteDirection,
      categories: parseCategoriesJson(row.categoriesJson),
      autoSyncEnabled: Boolean(row.autoSyncEnabled),
      intervalMinutes: row.intervalMinutes,
      nextSyncAt: row.nextSyncAt ?? null,
      lastSyncedAt: row.lastSyncedAt ?? null,
      lastStatus: (row.lastStatus as SerializedUserRemoteSyncSettings['lastStatus']) ?? null,
      lastSummary: row.lastSummary ?? null,
      lastError: row.lastError ?? null,
      isRunning: this.inFlightUsers.has(userId),
    };
  }

  getSettings(userId: string): SerializedUserRemoteSyncSettings {
    const row = this.deps.db
      .select()
      .from(userRemoteSyncSettings)
      .where(eq(userRemoteSyncSettings.userId, userId))
      .get();
    return this.serialize(row, userId);
  }

  private async bestEffortRevokeRemoteToken(baseUrl: string, encryptedToken: string | null) {
    if (!encryptedToken) return;
    let refreshToken: string;
    try {
      refreshToken = decryptSecret(
        encryptedToken,
        this.deps.config.JWT_SECRET,
        REMOTE_SYNC_TOKEN_PURPOSE
      );
    } catch {
      return;
    }
    try {
      const target = await resolveRemoteSyncTarget(this.deps, baseUrl);
      const fetchImpl = createPinnedRemoteSyncFetch(this.deps, target.resolvedAddresses);
      await fetchImpl(`${target.baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
        redirect: 'error',
        signal: AbortSignal.timeout(5_000),
      });
    } catch {
      // Ignore cleanup errors
    }
  }

  async connect(
    userId: string,
    input: ConnectAutoSyncInput
  ): Promise<SerializedUserRemoteSyncSettings> {
    const target = await resolveRemoteSyncTarget(this.deps, input.remoteUrl);
    const baseUrl = target.baseUrl;

    const fetchImpl = createPinnedRemoteSyncFetch(this.deps, target.resolvedAddresses);
    let loginRes: Response;
    try {
      loginRes = await fetchImpl(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: input.username.trim(),
          password: input.password,
          deviceName: 'Advanced Audiobook Server Auto-Sync',
          setCookies: false,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      throw new RemoteSyncError(
        formatRemoteSyncFetchError(err, 'Could not reach remote server'),
        502
      );
    }

    assertNotRedirect(loginRes, 'Could not reach remote server');
    const loginJson = await readJsonSafe(loginRes, REMOTE_SYNC_MAX_AUTH_BYTES);
    if (!loginRes.ok) {
      const msg = extractRemoteError(loginJson, `Remote login failed with HTTP ${loginRes.status}`);
      throw new RemoteSyncError(`Remote server authentication failed: ${msg}`, 401);
    }

    const loginParsed = z
      .object({
        accessToken: z.string().min(1),
        refreshToken: z.string().min(1),
        user: z.object({ username: z.string() }).optional(),
      })
      .safeParse(loginJson);

    if (!loginParsed.success) {
      throw new RemoteSyncError(
        'Remote server did not return a refreshable session token. Verify the server URL.',
        502
      );
    }

    const remoteUsername = loginParsed.data.user?.username ?? input.username.trim();
    const encryptedRefreshToken = encryptSecret(
      loginParsed.data.refreshToken,
      this.deps.config.JWT_SECRET,
      REMOTE_SYNC_TOKEN_PURPOSE
    );

    const existing = this.deps.db
      .select()
      .from(userRemoteSyncSettings)
      .where(eq(userRemoteSyncSettings.userId, userId))
      .get();

    this.inFlightUsers.get(userId)?.abort();

    if (existing?.encryptedRefreshToken) {
      await this.bestEffortRevokeRemoteToken(existing.remoteUrl, existing.encryptedRefreshToken);
    }

    const nowIso = new Date().toISOString();
    const direction: UserDataRemoteDirection = input.direction ?? 'bidirectional';
    const categories =
      input.categories && input.categories.length > 0
        ? Array.from(new Set(input.categories))
        : [...USER_DATA_SYNC_CATEGORIES];
    const autoSyncEnabled = input.autoSyncEnabled ?? true;
    const intervalMinutes = Math.max(5, Math.min(10080, Math.round(input.intervalMinutes ?? 60)));
    const nextSyncAt = autoSyncEnabled
      ? new Date(Date.now() + intervalMinutes * 60_000).toISOString()
      : null;

    this.deps.db
      .insert(userRemoteSyncSettings)
      .values({
        userId,
        remoteUrl: baseUrl,
        remoteUsername,
        encryptedRefreshToken,
        direction,
        categoriesJson: JSON.stringify(categories),
        autoSyncEnabled,
        intervalMinutes,
        nextSyncAt,
        lastSyncedAt: null,
        lastStatus: null,
        lastSummary: null,
        lastError: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .onConflictDoUpdate({
        target: userRemoteSyncSettings.userId,
        set: {
          remoteUrl: baseUrl,
          remoteUsername,
          encryptedRefreshToken,
          direction,
          categoriesJson: JSON.stringify(categories),
          autoSyncEnabled,
          intervalMinutes,
          nextSyncAt,
          lastError: null,
          updatedAt: nowIso,
        },
      })
      .run();

    return this.getSettings(userId);
  }

  updateSettings(userId: string, patch: UpdateAutoSyncInput): SerializedUserRemoteSyncSettings {
    const existing = this.deps.db
      .select()
      .from(userRemoteSyncSettings)
      .where(eq(userRemoteSyncSettings.userId, userId))
      .get();
    if (!existing?.encryptedRefreshToken) {
      throw new RemoteSyncError('No saved remote sync connection found. Connect first.', 404);
    }

    const nowIso = new Date().toISOString();
    const nextDirection = patch.direction ?? (existing.direction as UserDataRemoteDirection);
    const nextCategories =
      patch.categories && patch.categories.length > 0
        ? Array.from(new Set(patch.categories))
        : parseCategoriesJson(existing.categoriesJson);
    const nextAutoSync =
      patch.autoSyncEnabled !== undefined
        ? patch.autoSyncEnabled
        : Boolean(existing.autoSyncEnabled);
    const nextInterval =
      patch.intervalMinutes !== undefined
        ? Math.max(5, Math.min(10080, Math.round(patch.intervalMinutes)))
        : existing.intervalMinutes;

    let nextSyncAt = existing.nextSyncAt;
    if (!nextAutoSync) {
      nextSyncAt = null;
    } else if (
      !existing.autoSyncEnabled ||
      patch.intervalMinutes !== undefined ||
      !existing.nextSyncAt
    ) {
      nextSyncAt = new Date(Date.now() + nextInterval * 60_000).toISOString();
    }

    this.deps.db
      .update(userRemoteSyncSettings)
      .set({
        direction: nextDirection,
        categoriesJson: JSON.stringify(nextCategories),
        autoSyncEnabled: nextAutoSync,
        intervalMinutes: nextInterval,
        nextSyncAt,
        updatedAt: nowIso,
      })
      .where(eq(userRemoteSyncSettings.userId, userId))
      .run();

    return this.getSettings(userId);
  }

  async disconnect(userId: string): Promise<SerializedUserRemoteSyncSettings> {
    this.inFlightUsers.get(userId)?.abort();

    const existing = this.deps.db
      .select()
      .from(userRemoteSyncSettings)
      .where(eq(userRemoteSyncSettings.userId, userId))
      .get();

    if (existing) {
      await this.bestEffortRevokeRemoteToken(existing.remoteUrl, existing.encryptedRefreshToken);
      this.deps.db
        .delete(userRemoteSyncSettings)
        .where(eq(userRemoteSyncSettings.userId, userId))
        .run();
    }

    return this.getSettings(userId);
  }

  async runSavedSync(
    userId: string,
    options?: {
      dryRun?: boolean;
      trigger?: 'manual' | 'scheduled';
      directionOverride?: UserDataRemoteDirection;
      categoriesOverride?: UserDataSyncCategory[];
      sessionId?: string | null;
      actorUsername?: string | null;
      signal?: AbortSignal;
      onProgress?: (update: RemoteSyncProgressUpdate) => void;
    }
  ): Promise<ExecuteRemoteSyncOutput & { settings: SerializedUserRemoteSyncSettings }> {
    if (this.stopped || this.deps.isShuttingDown?.()) {
      throw new RemoteSyncError('Server is shutting down.', 503);
    }
    if (this.inFlightUsers.has(userId)) {
      throw new RemoteSyncAlreadyRunningError();
    }

    const row = this.deps.db
      .select()
      .from(userRemoteSyncSettings)
      .where(eq(userRemoteSyncSettings.userId, userId))
      .get();
    if (!row?.encryptedRefreshToken) {
      throw new RemoteSyncError('No saved remote sync connection found. Connect first.', 404);
    }

    const trigger = options?.trigger ?? 'manual';
    const dryRun = Boolean(options?.dryRun);
    const direction = options?.directionOverride ?? (row.direction as UserDataRemoteDirection);
    const categories =
      options?.categoriesOverride && options.categoriesOverride.length > 0
        ? Array.from(new Set(options.categoriesOverride))
        : parseCategoriesJson(row.categoriesJson);

    const controller = new AbortController();
    const onExternalAbort = () => controller.abort();
    if (options?.signal) {
      if (options.signal.aborted) {
        controller.abort();
      } else {
        options.signal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }
    const syncSignal = controller.signal;
    this.inFlightUsers.set(userId, controller);
    let resolveTracked!: () => void;
    const trackedPromise = new Promise<void>((resolve) => {
      resolveTracked = resolve;
    });
    this.inFlightPromises.add(trackedPromise);
    const startedAtMs = Date.now();

    try {
      let refreshToken: string;
      try {
        refreshToken = decryptSecret(
          row.encryptedRefreshToken,
          this.deps.config.JWT_SECRET,
          REMOTE_SYNC_TOKEN_PURPOSE
        );
      } catch {
        const msg =
          'Could not decrypt saved remote sync token (server secret may have changed). Please reconnect.';
        this.markAuthExpired(userId, msg, trigger, options?.actorUsername ?? null);
        throw new RemoteSyncAuthExpiredError(msg);
      }

      const hostLabel = formatHostLabel(row.remoteUrl);
      options?.onProgress?.({
        stage: `Connecting to ${hostLabel}…`,
        percent: 2,
      });

      // Re-validate saved remote URL before outbound connection (guards against DNS rebinding / policy changes)
      let safeTarget: ResolvedRemoteSyncTarget;
      try {
        safeTarget = await resolveRemoteSyncTarget(this.deps, row.remoteUrl);
      } catch (err) {
        const msg =
          err instanceof RemoteSyncError ? err.message : 'Remote server URL is no longer allowed.';
        if (!dryRun) {
          this.markTransientFailure(row, msg, trigger, options?.actorUsername ?? null);
        }
        throw err instanceof RemoteSyncError ? err : new RemoteSyncError(msg, 400);
      }
      const safeRemoteUrl = safeTarget.baseUrl;
      const fetchImpl = createPinnedRemoteSyncFetch(this.deps, safeTarget.resolvedAddresses);

      options?.onProgress?.({
        stage: `Refreshing session on ${hostLabel}…`,
        percent: 5,
      });

      // Refresh accessToken + rotate stored refreshToken
      let refreshRes: Response;
      try {
        refreshRes = await fetchImpl(`${safeRemoteUrl}/api/auth/refresh`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken }),
          redirect: 'error',
          signal: createTimeoutSignal(syncSignal, 15_000),
        });
      } catch (err) {
        if (syncSignal.aborted) {
          throw new RemoteSyncError('Remote sync cancelled.', 499);
        }
        const msg = formatRemoteSyncFetchError(err, 'Could not reach remote server');
        if (!dryRun) {
          this.markTransientFailure(row, msg, trigger, options?.actorUsername ?? null);
        }
        throw new RemoteSyncError(msg, 502);
      }

      assertNotRedirect(refreshRes, 'Could not reach remote server');
      const refreshJson = await readJsonSafe(refreshRes, REMOTE_SYNC_MAX_AUTH_BYTES);
      if (refreshRes.status === 401 || refreshRes.status === 403) {
        const msg = 'Remote sync session expired or was revoked. Please reconnect.';
        this.markAuthExpired(userId, msg, trigger, options?.actorUsername ?? null);
        throw new RemoteSyncAuthExpiredError(msg);
      }
      if (!refreshRes.ok) {
        const msg = extractRemoteError(
          refreshJson,
          `Remote session refresh failed with HTTP ${refreshRes.status}`
        );
        if (!dryRun) {
          this.markTransientFailure(row, msg, trigger, options?.actorUsername ?? null);
        }
        throw new RemoteSyncError(msg, 502);
      }

      const refreshParsed = z
        .object({
          accessToken: z.string().min(1),
          refreshToken: z.string().min(1),
        })
        .safeParse(refreshJson);
      if (!refreshParsed.success) {
        const msg = 'Remote server returned an unexpected refresh response.';
        if (!dryRun) {
          this.markTransientFailure(row, msg, trigger, options?.actorUsername ?? null);
        }
        throw new RemoteSyncError(msg, 502);
      }

      if (syncSignal.aborted) {
        throw new RemoteSyncError('Remote sync cancelled.', 499);
      }

      // Immediately persist the rotated refresh token so it is never lost
      const rotatedEncrypted = encryptSecret(
        refreshParsed.data.refreshToken,
        this.deps.config.JWT_SECRET,
        REMOTE_SYNC_TOKEN_PURPOSE
      );
      this.deps.db
        .update(userRemoteSyncSettings)
        .set({
          encryptedRefreshToken: rotatedEncrypted,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(userRemoteSyncSettings.userId, userId))
        .run();

      // Execute Smart Merge sync
      let syncOutput: ExecuteRemoteSyncOutput;
      try {
        syncOutput = await executeRemoteSyncWithToken(this.deps, userId, {
          baseUrl: row.remoteUrl,
          accessToken: refreshParsed.data.accessToken,
          remoteUsername: row.remoteUsername,
          direction,
          mode: 'merge',
          categories,
          dryRun,
          sessionId: options?.sessionId ?? null,
          actorUsername: options?.actorUsername ?? null,
          signal: syncSignal,
          onProgress: options?.onProgress,
        });
      } catch (err) {
        if (syncSignal.aborted) {
          throw new RemoteSyncError('Remote sync cancelled.', 499);
        }
        const msg = err instanceof Error ? err.message : 'Remote sync failed';
        if (!dryRun) {
          this.markTransientFailure(row, msg, trigger, options?.actorUsername ?? null);
        }
        throw err;
      }

      if (syncSignal.aborted) {
        throw new RemoteSyncError('Remote sync cancelled.', 499);
      }

      if (!dryRun) {
        const pulledChanges = countChanges(syncOutput.pullResult);
        const pushedChanges = countChanges(syncOutput.pushResult);
        const totalChanges = pulledChanges + pushedChanges;
        const status: 'completed' | 'up_to_date' = totalChanges > 0 ? 'completed' : 'up_to_date';

        let summary: string;
        if (totalChanges === 0) {
          summary = 'Already up to date';
        } else if (direction === 'bidirectional') {
          summary = `Pulled ${pulledChanges} change${pulledChanges === 1 ? '' : 's'}, pushed ${pushedChanges} change${pushedChanges === 1 ? '' : 's'}`;
        } else if (direction === 'pull') {
          summary = `Pulled ${pulledChanges} change${pulledChanges === 1 ? '' : 's'}`;
        } else {
          summary = `Pushed ${pushedChanges} change${pushedChanges === 1 ? '' : 's'}`;
        }

        const nowIso = new Date().toISOString();
        const latestSchedule = this.deps.db
          .select({
            autoSyncEnabled: userRemoteSyncSettings.autoSyncEnabled,
            intervalMinutes: userRemoteSyncSettings.intervalMinutes,
          })
          .from(userRemoteSyncSettings)
          .where(eq(userRemoteSyncSettings.userId, userId))
          .get();
        const nextSyncAt = latestSchedule?.autoSyncEnabled
          ? new Date(Date.now() + latestSchedule.intervalMinutes * 60_000).toISOString()
          : null;

        this.deps.db
          .update(userRemoteSyncSettings)
          .set({
            lastSyncedAt: nowIso,
            lastStatus: status,
            lastSummary: summary,
            lastError: null,
            nextSyncAt,
            updatedAt: nowIso,
          })
          .where(eq(userRemoteSyncSettings.userId, userId))
          .run();

        const durationMs = Date.now() - startedAtMs;
        recordActivity(this.deps.db, {
          category: 'sync',
          action: trigger === 'scheduled' ? 'user_data_auto_sync' : 'user_data_saved_sync',
          status: totalChanges > 0 ? 'completed' : 'info',
          summary: `${trigger === 'scheduled' ? 'Auto-sync' : 'Remote sync'} (${direction}) with ${row.remoteUrl}: ${summary}`,
          actorUserId: userId,
          actorUsername: options?.actorUsername ?? null,
          details: {
            trigger,
            direction,
            mode: 'merge',
            categories,
            remoteUrl: row.remoteUrl,
            remoteUsername: row.remoteUsername,
            durationMs,
            pulledChanges,
            pushedChanges,
            ...(syncOutput.pullResult
              ? {
                  pull: {
                    bookMatching: syncOutput.pullResult.bookMatching,
                    stats: syncOutput.pullResult.stats,
                    changes: syncOutput.pullResult.changes ?? [],
                    totalChangeItems: syncOutput.pullResult.totalChangeItems ?? 0,
                  },
                }
              : {}),
            ...(syncOutput.pushResult
              ? {
                  push: {
                    bookMatching: syncOutput.pushResult.bookMatching,
                    stats: syncOutput.pushResult.stats,
                    changes: syncOutput.pushResult.changes ?? [],
                    totalChangeItems: syncOutput.pushResult.totalChangeItems ?? 0,
                  },
                }
              : {}),
          },
        });
      }

      if (this.inFlightUsers.get(userId) === controller) {
        this.inFlightUsers.delete(userId);
      }

      return {
        ...syncOutput,
        settings: this.getSettings(userId),
      };
    } finally {
      options?.signal?.removeEventListener('abort', onExternalAbort);
      if (this.inFlightUsers.get(userId) === controller) {
        this.inFlightUsers.delete(userId);
      }
      this.inFlightPromises.delete(trackedPromise);
      resolveTracked();
    }
  }

  private markAuthExpired(
    userId: string,
    message: string,
    trigger: 'manual' | 'scheduled',
    actorUsername: string | null
  ) {
    const nowIso = new Date().toISOString();
    this.deps.db
      .update(userRemoteSyncSettings)
      .set({
        autoSyncEnabled: false,
        nextSyncAt: null,
        lastStatus: 'failed',
        lastError: message,
        updatedAt: nowIso,
      })
      .where(eq(userRemoteSyncSettings.userId, userId))
      .run();

    recordActivity(this.deps.db, {
      category: 'sync',
      action: trigger === 'scheduled' ? 'user_data_auto_sync' : 'user_data_saved_sync',
      status: 'failed',
      summary: `Remote sync paused: ${message}`,
      actorUserId: userId,
      actorUsername,
      details: {
        trigger,
        error: message,
      },
    });
  }

  private markTransientFailure(
    row: UserRemoteSyncSettingsRow,
    message: string,
    trigger: 'manual' | 'scheduled',
    actorUsername: string | null
  ) {
    const nowIso = new Date().toISOString();
    const latestSchedule = this.deps.db
      .select({
        autoSyncEnabled: userRemoteSyncSettings.autoSyncEnabled,
        intervalMinutes: userRemoteSyncSettings.intervalMinutes,
      })
      .from(userRemoteSyncSettings)
      .where(eq(userRemoteSyncSettings.userId, row.userId))
      .get();
    const nextSyncAt = latestSchedule?.autoSyncEnabled
      ? new Date(Date.now() + latestSchedule.intervalMinutes * 60_000).toISOString()
      : null;

    this.deps.db
      .update(userRemoteSyncSettings)
      .set({
        lastStatus: 'failed',
        lastError: message,
        nextSyncAt,
        updatedAt: nowIso,
      })
      .where(eq(userRemoteSyncSettings.userId, row.userId))
      .run();

    recordActivity(this.deps.db, {
      category: 'sync',
      action: trigger === 'scheduled' ? 'user_data_auto_sync' : 'user_data_saved_sync',
      status: 'failed',
      summary: `${trigger === 'scheduled' ? 'Auto-sync' : 'Remote sync'} with ${row.remoteUrl} failed: ${message}`,
      actorUserId: row.userId,
      actorUsername,
      details: {
        trigger,
        direction: row.direction,
        remoteUrl: row.remoteUrl,
        remoteUsername: row.remoteUsername,
        error: message,
      },
    });
  }

  async runDueAutoSyncs(nowMs = Date.now()): Promise<number> {
    if (this.tickRunning) return 0;
    this.tickRunning = true;
    let processed = 0;
    try {
      const nowIso = new Date(nowMs).toISOString();
      const queue = this.deps.db
        .select({
          userId: userRemoteSyncSettings.userId,
          username: users.username,
        })
        .from(userRemoteSyncSettings)
        .innerJoin(users, eq(users.id, userRemoteSyncSettings.userId))
        .where(
          and(
            eq(users.isActive, true),
            eq(users.role, 'admin'),
            eq(userRemoteSyncSettings.autoSyncEnabled, true),
            isNotNull(userRemoteSyncSettings.encryptedRefreshToken),
            or(
              isNull(userRemoteSyncSettings.nextSyncAt),
              eq(userRemoteSyncSettings.nextSyncAt, ''),
              lte(userRemoteSyncSettings.nextSyncAt, nowIso)
            )
          )
        )
        .all();

      for (const item of queue) {
        if (this.stopped || this.deps.isShuttingDown?.()) break;
        if (this.inFlightUsers.has(item.userId)) continue;
        try {
          await this.runSavedSync(item.userId, {
            dryRun: false,
            trigger: 'scheduled',
            actorUsername: item.username,
          });
          processed++;
        } catch (err) {
          // Errors are already recorded on the row & activity log
          if (this.deps.config.NODE_ENV !== 'test') {
            console.error(
              `[user-remote-sync] Scheduled sync failed for user ${item.username}:`,
              err instanceof Error ? err.message : err
            );
          }
        }
      }
    } finally {
      this.tickRunning = false;
    }
    return processed;
  }
}

import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, count, eq, gt, isNotNull, isNull } from 'drizzle-orm';
import { libraryFolders, sessions, ssoProviders, users } from '../db/schema';
import { resolveAndroidApkInfo } from '../lib/android-apk';
import { compareSemver } from '../lib/android-client-version';
import {
  getAllowRegistration,
  getAutoMatchSettings,
  getBookHistoryEnabled,
  getDisableLocalLogin,
  getGoogleBooksSettingsSummary,
  setAllowRegistration,
  setAutoMatchSettings,
  setBookHistoryEnabled,
  setDisableLocalLogin,
  setGoogleBooksApiKey,
} from '../lib/app-settings';
import { METADATA_PROVIDERS } from '../lib/metadata-providers';
import { naturalCompare } from '../lib/natural-sort';
import { isRealPathInsideAnyRoot } from '../lib/path-safety';
import { isInternalTempName } from '../lib/temp-names';
import { clearAllBookHistory, getBookHistoryStats } from '../services/book-history';
import { normalizeFolderPath } from '../services/libraries';
import { formatServerLogsAsText, getServerLogBuffer } from '../services/server-logs';
import { getSystemDiagnosticsTracker } from '../services/system-diagnostics';
import type { AppDependencies, HonoEnv } from '../types';
import {
  AdminSettingsSchema,
  ErrorSchema,
  FilesystemBrowseResponseSchema,
  UpdateAdminSettingsSchema,
} from './schemas';

const browseFilesystemRoute = createRoute({
  method: 'get',
  path: '/filesystem',
  tags: ['Admin'],
  summary: 'Browse directories on the server filesystem for selecting library folders (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      path: z.string().trim().optional(),
    }),
  },
  responses: {
    200: {
      description: 'Subdirectories of the requested path',
      content: { 'application/json': { schema: FilesystemBrowseResponseSchema } },
    },
    400: {
      description: 'Path does not exist or is not a readable directory',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const clearAllBookHistoryRoute = createRoute({
  method: 'delete',
  path: '/book-history',
  tags: ['Admin'],
  summary: 'Clear all recorded book change history (admin only)',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'Book history cleared',
      content: {
        'application/json': {
          schema: z.object({
            deletedCount: z.number().int().nonnegative(),
          }),
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getSettingsRoute = createRoute({
  method: 'get',
  path: '/settings',
  tags: ['Admin'],
  summary: 'Get server admin settings (admin only)',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'Current server admin settings',
      content: { 'application/json': { schema: AdminSettingsSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const updateSettingsRoute = createRoute({
  method: 'patch',
  path: '/settings',
  tags: ['Admin'],
  summary: 'Update server admin settings (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      content: { 'application/json': { schema: UpdateAdminSettingsSchema } },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Updated server admin settings',
      content: { 'application/json': { schema: AdminSettingsSchema } },
    },
    400: {
      description: 'Validation error',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const ServerLogEntrySchema = z.object({
  seq: z.number().int(),
  timestamp: z.string(),
  level: z.enum(['debug', 'info', 'warn', 'error']),
  scope: z.string(),
  message: z.string(),
});

const getServerLogsRoute = createRoute({
  method: 'get',
  path: '/logs',
  tags: ['Admin'],
  summary: 'Query buffered server logs (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      level: z.enum(['debug', 'info', 'warn', 'error']).optional(),
      scope: z.string().optional(),
      q: z.string().optional(),
      afterSeq: z.coerce.number().int().min(0).optional(),
      limit: z.coerce.number().int().min(1).max(2000).optional(),
    }),
  },
  responses: {
    200: {
      description: 'Buffered server log entries',
      content: {
        'application/json': {
          schema: z.object({
            entries: z.array(ServerLogEntrySchema),
            totalBuffered: z.number().int(),
            scopes: z.array(z.string()),
            latestSeq: z.number().int(),
          }),
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const clearServerLogsRoute = createRoute({
  method: 'delete',
  path: '/logs',
  tags: ['Admin'],
  summary: 'Clear buffered server logs (admin only)',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'Buffer cleared',
      content: { 'application/json': { schema: z.object({ cleared: z.boolean() }) } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const MemorySampleSchema = z.object({
  timestamp: z.string(),
  rssBytes: z.number(),
  heapUsedBytes: z.number(),
  containerCurrentBytes: z.number().nullable(),
});

const getSystemDiagnosticsRoute = createRoute({
  method: 'get',
  path: '/system',
  tags: ['Admin'],
  summary: 'Get live server memory and runtime diagnostics (admin only)',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'Live server memory and runtime diagnostics',
      content: {
        'application/json': {
          schema: z.object({
            timestamp: z.string(),
            uptimeSec: z.number(),
            runtime: z.object({
              bunVersion: z.string(),
              platform: z.string(),
              arch: z.string(),
            }),
            process: z.object({
              rssBytes: z.number(),
              peakRssBytes: z.number(),
              heapUsedBytes: z.number(),
              heapTotalBytes: z.number(),
              externalBytes: z.number(),
              arrayBuffersBytes: z.number(),
            }),
            container: z.object({
              currentBytes: z.number().nullable(),
              limitBytes: z.number().nullable(),
              peakBytes: z.number().nullable(),
            }),
            host: z.object({
              totalBytes: z.number(),
              freeBytes: z.number(),
            }),
            history: z.array(MemorySampleSchema),
          }),
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function registerAdminSystemRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
  router.openapi(browseFilesystemRoute, (c) => {
    const { path: requestedPath } = c.req.valid('query');
    const defaultPath = normalizeFolderPath(deps.config.AUDIOBOOKS_DIR);
    const targetPath = normalizeFolderPath(requestedPath || defaultPath);

    const allowedRoots = new Set<string>([defaultPath]);
    if (deps.config.INBOX_DIR) {
      allowedRoots.add(normalizeFolderPath(deps.config.INBOX_DIR));
    }
    for (const folder of deps.db
      .select({ fullPath: libraryFolders.fullPath })
      .from(libraryFolders)
      .all()) {
      if (folder.fullPath) {
        allowedRoots.add(normalizeFolderPath(folder.fullPath));
      }
    }
    const isWithinAllowedRoots = (candidate: string): boolean =>
      isRealPathInsideAnyRoot(allowedRoots, candidate);

    if (!isWithinAllowedRoots(targetPath)) {
      return c.json(
        { error: `Access denied: ${targetPath} is outside configured media roots` },
        400
      );
    }

    try {
      if (!existsSync(targetPath)) {
        return c.json({ error: `Directory does not exist: ${targetPath}` }, 400);
      }
      const st = statSync(targetPath);
      if (!st.isDirectory()) {
        return c.json({ error: `Path is not a directory: ${targetPath}` }, 400);
      }

      const entries = readdirSync(targetPath, { withFileTypes: true });
      const directories: Array<{ name: string; fullPath: string }> = [];
      for (const entry of entries) {
        if (entry.name.startsWith('.') || entry.name === '@eaDir' || isInternalTempName(entry.name))
          continue;
        const fullPath = resolve(join(targetPath, entry.name));
        let isDir = entry.isDirectory();
        if (!isDir && entry.isSymbolicLink()) {
          try {
            isDir = statSync(fullPath).isDirectory() && isWithinAllowedRoots(fullPath);
          } catch {
            isDir = false;
          }
        }
        if (isDir) {
          directories.push({ name: entry.name, fullPath });
        }
      }

      directories.sort((a, b) => naturalCompare(a.name, b.name));

      const parent = dirname(targetPath);
      const parentPath = parent !== targetPath && isWithinAllowedRoots(parent) ? parent : null;

      return c.json(
        {
          currentPath: targetPath,
          parentPath,
          defaultPath,
          directories,
        },
        200
      );
    } catch {
      return c.json({ error: `Unable to read directory: ${targetPath}` }, 400);
    }
  });

  router.openapi(getSettingsRoute, (c) => {
    return c.json(
      {
        allowRegistration: getAllowRegistration(deps.db, deps.config),
        disableLocalLogin: getDisableLocalLogin(deps.db),
        bookHistoryEnabled: getBookHistoryEnabled(deps.db),
        bookHistoryStats: getBookHistoryStats(deps.db),
      },
      200
    );
  });

  router.openapi(updateSettingsRoute, (c) => {
    const body = c.req.valid('json');
    if (body.disableLocalLogin === true) {
      const enabledSsoCount =
        deps.db
          .select({ value: count() })
          .from(ssoProviders)
          .where(eq(ssoProviders.enabled, true))
          .get()?.value ?? 0;
      if (enabledSsoCount === 0) {
        return c.json(
          { error: 'Enable at least one SSO provider before disabling local password login' },
          400
        );
      }
    }
    if (body.allowRegistration !== undefined) {
      setAllowRegistration(deps.db, body.allowRegistration);
    }
    if (body.disableLocalLogin !== undefined) {
      setDisableLocalLogin(deps.db, body.disableLocalLogin);
    }
    if (body.bookHistoryEnabled !== undefined) {
      setBookHistoryEnabled(deps.db, body.bookHistoryEnabled);
    }
    return c.json(
      {
        allowRegistration: getAllowRegistration(deps.db, deps.config),
        disableLocalLogin: getDisableLocalLogin(deps.db),
        bookHistoryEnabled: getBookHistoryEnabled(deps.db),
        bookHistoryStats: getBookHistoryStats(deps.db),
      },
      200
    );
  });

  router.openapi(clearAllBookHistoryRoute, (c) => {
    const deletedCount = clearAllBookHistory(deps.db);
    return c.json({ deletedCount }, 200);
  });

  router.openapi(getServerLogsRoute, (c) => {
    const query = c.req.valid('query');
    const result = getServerLogBuffer().query({
      level: query.level,
      scope: query.scope,
      q: query.q,
      afterSeq: query.afterSeq,
      limit: query.limit,
    });
    return c.json(result, 200);
  });

  router.openapi(clearServerLogsRoute, (c) => {
    getServerLogBuffer().clear();
    return c.json({ cleared: true }, 200);
  });

  const downloadServerLogsRoute = createRoute({
    method: 'get',
    path: '/logs/download',
    tags: ['Admin'],
    summary: 'Download buffered server logs as plain text (admin only)',
    security: [{ BearerAuth: [] }],
    responses: {
      200: { description: 'Plain-text server log download' },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: {
        description: 'Admin privileges required',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(downloadServerLogsRoute, (_c) => {
    const text = formatServerLogsAsText(getServerLogBuffer().getAll());
    return new Response(`${text}\n`, {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': 'attachment; filename="audiobook-server.log"',
        'Cache-Control': 'no-store',
      },
    });
  });

  router.openapi(getSystemDiagnosticsRoute, (c) => {
    const snapshot = getSystemDiagnosticsTracker().getSnapshot();
    return c.json(snapshot, 200);
  });

  const GoogleBooksSettingsSummarySchema = z.object({
    hasApiKey: z.boolean(),
    configured: z.boolean(),
    source: z.enum(['db', 'env', 'none']),
  });

  const getGoogleBooksSettingsRoute = createRoute({
    method: 'get',
    path: '/google-books-settings',
    tags: ['Admin'],
    summary: 'Get Google Books metadata provider configuration summary (admin only)',
    security: [{ BearerAuth: [] }],
    responses: {
      200: {
        description: 'Google Books settings summary',
        content: { 'application/json': { schema: GoogleBooksSettingsSummarySchema } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: {
        description: 'Admin privileges required',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  const updateGoogleBooksSettingsRoute = createRoute({
    method: 'put',
    path: '/google-books-settings',
    tags: ['Admin'],
    summary: 'Update Google Books API key (admin only)',
    security: [{ BearerAuth: [] }],
    request: {
      body: {
        content: {
          'application/json': {
            schema: z.object({
              apiKey: z.string().max(512).optional(),
              clear: z.boolean().optional(),
            }),
          },
        },
      },
    },
    responses: {
      200: {
        description: 'Updated Google Books settings summary',
        content: { 'application/json': { schema: GoogleBooksSettingsSummarySchema } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: {
        description: 'Admin privileges required',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(getGoogleBooksSettingsRoute, (c) => {
    return c.json(getGoogleBooksSettingsSummary(deps.db, deps.config), 200);
  });

  router.openapi(updateGoogleBooksSettingsRoute, (c) => {
    const body = c.req.valid('json');
    const summary = setGoogleBooksApiKey(deps.db, deps.config, body);
    return c.json(summary, 200);
  });

  const AutoMatchProviderEntrySchema = z.object({
    id: z.enum(METADATA_PROVIDERS),
    enabled: z.boolean(),
  });

  const AutoMatchSettingsSchema = z.object({
    providers: z.array(AutoMatchProviderEntrySchema).min(1),
    enrichAudibleWithAudnexus: z.boolean(),
    dramatizedInSeries: z.boolean(),
    minConfidence: z.number().int().min(40).max(95),
    confidentMatchThreshold: z.number().int().min(50).max(95),
  });

  const getAutoMatchSettingsRoute = createRoute({
    method: 'get',
    path: '/auto-match-settings',
    tags: ['Admin'],
    summary: 'Get Auto Match provider order and options (admin only)',
    security: [{ BearerAuth: [] }],
    responses: {
      200: {
        description: 'Auto Match settings',
        content: { 'application/json': { schema: AutoMatchSettingsSchema } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: {
        description: 'Admin privileges required',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  const updateAutoMatchSettingsRoute = createRoute({
    method: 'put',
    path: '/auto-match-settings',
    tags: ['Admin'],
    summary: 'Update Auto Match provider order and options (admin only)',
    security: [{ BearerAuth: [] }],
    request: {
      body: {
        content: {
          'application/json': {
            schema: z.object({
              providers: z.array(AutoMatchProviderEntrySchema).min(1).optional(),
              enrichAudibleWithAudnexus: z.boolean().optional(),
              dramatizedInSeries: z.boolean().optional(),
              minConfidence: z.number().int().min(40).max(95).optional(),
              confidentMatchThreshold: z.number().int().min(50).max(95).optional(),
            }),
          },
        },
      },
    },
    responses: {
      200: {
        description: 'Updated Auto Match settings',
        content: { 'application/json': { schema: AutoMatchSettingsSchema } },
      },
      400: {
        description: 'Invalid Auto Match settings',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: {
        description: 'Admin privileges required',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(getAutoMatchSettingsRoute, (c) => {
    return c.json(getAutoMatchSettings(deps.db), 200);
  });

  router.openapi(updateAutoMatchSettingsRoute, (c) => {
    const body = c.req.valid('json');
    if (body.providers && !body.providers.some((p) => p.enabled)) {
      return c.json({ error: 'At least one metadata provider must be enabled' }, 400);
    }
    const updated = setAutoMatchSettings(deps.db, body);
    return c.json(updated, 200);
  });

  const AndroidClientVersionSummarySchema = z.object({
    version: z.string(),
    sessionCount: z.number().int(),
    userCount: z.number().int(),
    lastSeenAt: z.string(),
    isOutdated: z.boolean(),
  });

  const AndroidClientEntrySchema = z.object({
    sessionId: z.string(),
    username: z.string(),
    deviceName: z.string().nullable(),
    appVersion: z.string(),
    lastSeenAt: z.string(),
    isOutdated: z.boolean(),
  });

  const getAndroidClientsRoute = createRoute({
    method: 'get',
    path: '/android-clients',
    tags: ['Admin'],
    summary: 'List active Android app versions and devices seen by the server (admin only)',
    security: [{ BearerAuth: [] }],
    responses: {
      200: {
        description: 'Active Android app versions and client sessions',
        content: {
          'application/json': {
            schema: z.object({
              latestApkVersion: z.string().nullable(),
              versions: z.array(AndroidClientVersionSummarySchema),
              clients: z.array(AndroidClientEntrySchema),
            }),
          },
        },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: {
        description: 'Admin privileges required',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(getAndroidClientsRoute, (c) => {
    const nowIso = new Date().toISOString();
    const apkInfo = resolveAndroidApkInfo(deps.config.ANDROID_APK_PATH);
    const latestApkVersion = apkInfo.version;

    const rows = deps.db
      .select({
        sessionId: sessions.id,
        userId: sessions.userId,
        username: users.username,
        deviceName: sessions.deviceName,
        appVersion: sessions.androidAppVersion,
        lastSeenAt: sessions.androidAppLastSeenAt,
        fallbackLastUsedAt: sessions.lastUsedAt,
      })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(
        and(
          isNull(sessions.revokedAt),
          gt(sessions.expiresAt, nowIso),
          isNotNull(sessions.androidAppVersion)
        )
      )
      .all();

    const versionBuckets = new Map<
      string,
      { sessionCount: number; userIds: Set<string>; lastSeenAt: string }
    >();

    const clients = rows
      .filter((r): r is typeof r & { appVersion: string } => Boolean(r.appVersion))
      .map((row) => {
        const lastSeenAt = row.lastSeenAt ?? row.fallbackLastUsedAt;
        const isOutdated =
          latestApkVersion !== null && compareSemver(row.appVersion, latestApkVersion) < 0;

        const bucket = versionBuckets.get(row.appVersion);
        if (bucket) {
          bucket.sessionCount += 1;
          bucket.userIds.add(row.userId);
          if (lastSeenAt > bucket.lastSeenAt) {
            bucket.lastSeenAt = lastSeenAt;
          }
        } else {
          versionBuckets.set(row.appVersion, {
            sessionCount: 1,
            userIds: new Set([row.userId]),
            lastSeenAt,
          });
        }

        return {
          sessionId: row.sessionId,
          username: row.username,
          deviceName: row.deviceName,
          appVersion: row.appVersion,
          lastSeenAt,
          isOutdated,
        };
      })
      .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));

    const versions = Array.from(versionBuckets.entries())
      .map(([version, bucket]) => ({
        version,
        sessionCount: bucket.sessionCount,
        userCount: bucket.userIds.size,
        lastSeenAt: bucket.lastSeenAt,
        isOutdated: latestApkVersion !== null && compareSemver(version, latestApkVersion) < 0,
      }))
      .sort((a, b) => compareSemver(b.version, a.version));

    return c.json(
      {
        latestApkVersion,
        versions,
        clients,
      },
      200
    );
  });
}

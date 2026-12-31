import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, count, eq, gt, isNotNull, isNull } from 'drizzle-orm';
import { libraryFolders, sessions, ssoProviders, users } from '../db/schema';
import { DEFAULT_ANDROID_APK_MOUNT_DIR, resolveAndroidApkInfo } from '../lib/android-apk';
import { compareSemver } from '../lib/android-client-version';
import {
  getAllowRegistration,
  getAudioIdentifyResolvedConfig,
  getAudioIdentifySettings,
  getAutoMatchSettings,
  getBookHistoryEnabled,
  getDefaultOrganizationConfig,
  getDisableLocalLogin,
  getGoogleBooksSettingsSummary,
  getScanUsePathFallback,
  getWriteSidecarCover,
  getWriteSidecarMetadata,
  setAllowRegistration,
  setAudioIdentifySettings,
  setAutoMatchSettings,
  setBookHistoryEnabled,
  setDefaultOrganizationConfig,
  setDisableLocalLogin,
  setGoogleBooksApiKey,
  setScanUsePathFallback,
  setWriteSidecarCover,
  setWriteSidecarMetadata,
} from '../lib/app-settings';
import {
  listGeminiModels,
  testAudioIdentifyConnection,
  validateAudioIdentifyBaseUrlSyntax,
} from '../lib/audio-identify';
import { detectHostGpuMemory, detectSupportedWhisperBackends } from '../lib/host-gpu';
import {
  controlWhisperContainer,
  listWhisperContainers,
  WhisperDockerError,
} from '../lib/whisper-docker';
import { METADATA_PROVIDERS } from '../lib/metadata-providers';
import { naturalCompare } from '../lib/natural-sort';
import { isRealPathInsideAnyRoot } from '../lib/path-safety';
import { isInternalTempName } from '../lib/temp-names';
import { recordActivity } from '../services/activity-log';
import { clearAllBookHistory, getBookHistoryStats } from '../services/book-history';
import { normalizeFolderPath } from '../services/libraries';
import { formatServerLogsAsText, getServerLogBuffer } from '../services/server-logs';
import { getSystemDiagnosticsTracker } from '../services/system-diagnostics';
import { tolerateOptionalJsonBody } from '../middleware/optional-json-body';
import type { AppDependencies, HonoEnv } from '../types';
import { nullableRef } from './schemas/helpers';
import {
  AdminSettingsSchema,
  ErrorSchema,
  FilesystemBrowseResponseSchema,
  LibraryOrganizationConfigSchema,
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
        scanUsePathFallback: getScanUsePathFallback(deps.db, deps.config),
        writeSidecarMetadata: getWriteSidecarMetadata(deps.db),
        writeSidecarCover: getWriteSidecarCover(deps.db),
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
    if (body.scanUsePathFallback !== undefined && deps.config.NODE_ENV !== 'production') {
      setScanUsePathFallback(deps.db, body.scanUsePathFallback);
    }
    if (body.writeSidecarMetadata !== undefined) {
      setWriteSidecarMetadata(deps.db, body.writeSidecarMetadata);
    }
    if (body.writeSidecarCover !== undefined) {
      setWriteSidecarCover(deps.db, body.writeSidecarCover);
    }
    return c.json(
      {
        allowRegistration: getAllowRegistration(deps.db, deps.config),
        disableLocalLogin: getDisableLocalLogin(deps.db),
        bookHistoryEnabled: getBookHistoryEnabled(deps.db),
        bookHistoryStats: getBookHistoryStats(deps.db),
        scanUsePathFallback: getScanUsePathFallback(deps.db, deps.config),
        writeSidecarMetadata: getWriteSidecarMetadata(deps.db),
        writeSidecarCover: getWriteSidecarCover(deps.db),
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
        required: true,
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

  const EbookAutoMatchProviderEntrySchema = z.object({
    id: z.enum(['hardcover', 'itunes', 'google_books', 'open_library']),
    enabled: z.boolean(),
  });

  const AutoMatchSettingsSchema = z.object({
    providers: z.array(AutoMatchProviderEntrySchema).min(1),
    ebookProviders: z.array(EbookAutoMatchProviderEntrySchema).min(1),
    enrichAudibleWithAudnexus: z.boolean(),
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
        required: true,
        content: {
          'application/json': {
            schema: z.object({
              providers: z.array(AutoMatchProviderEntrySchema).min(1).optional(),
              ebookProviders: z.array(EbookAutoMatchProviderEntrySchema).min(1).optional(),
              enrichAudibleWithAudnexus: z.boolean().optional(),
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
    if (body.ebookProviders && !body.ebookProviders.some((p) => p.enabled)) {
      return c.json({ error: 'At least one ebook metadata provider must be enabled' }, 400);
    }
    const updated = setAutoMatchSettings(deps.db, body);
    return c.json(updated, 200);
  });

  const getOrganizationSettingsRoute = createRoute({
    method: 'get',
    path: '/organization-settings',
    tags: ['Admin'],
    summary: 'Get server-default folder and file organization settings (admin only)',
    security: [{ BearerAuth: [] }],
    responses: {
      200: {
        description: 'Server-default organization config',
        content: { 'application/json': { schema: LibraryOrganizationConfigSchema } },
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

  const updateOrganizationSettingsRoute = createRoute({
    method: 'put',
    path: '/organization-settings',
    tags: ['Admin'],
    summary: 'Update server-default folder and file organization settings (admin only)',
    security: [{ BearerAuth: [] }],
    request: {
      body: {
        required: true,
        content: {
          'application/json': {
            schema: LibraryOrganizationConfigSchema.partial(),
          },
        },
      },
    },
    responses: {
      200: {
        description: 'Updated server-default organization config',
        content: { 'application/json': { schema: LibraryOrganizationConfigSchema } },
      },
      400: {
        description: 'Invalid organization template',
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

  router.openapi(getOrganizationSettingsRoute, (c) => {
    return c.json(getDefaultOrganizationConfig(deps.db), 200);
  });

  router.openapi(updateOrganizationSettingsRoute, (c) => {
    const body = c.req.valid('json');
    try {
      const updated = setDefaultOrganizationConfig(deps.db, body);
      return c.json(updated, 200);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Invalid organization settings' },
        400
      );
    }
  });

  const AudioIdentifyProviderSchema = z.enum(['gemini', 'openai_compatible']);

  const HostGpuMemorySchema = z
    .object({
      name: z.string(),
      vramTotalBytes: z.number(),
      vramUsedBytes: z.number(),
      vramFreeBytes: z.number(),
      gttTotalBytes: z.number().nullable(),
      gttFreeBytes: z.number().nullable(),
    })
    .openapi('HostGpuMemory');

  const AudioIdentifySettingsSchema = z
    .object({
      enabled: z.boolean(),
      provider: AudioIdentifyProviderSchema,
      geminiModel: z.string(),
      openaiBaseUrl: z.string(),
      openaiModel: z.string(),
      introSeconds: z.number().int(),
      outroSeconds: z.number().int(),
      autoFallbackInInbox: z.boolean(),
      hasApiKey: z.boolean(),
      configured: z.boolean(),
      hostGpu: nullableRef(HostGpuMemorySchema).optional(),
      supportedWhisperBackends: z
        .array(z.enum(['cpu', 'nvidia', 'vulkan']))
        .nullable()
        .optional(),
    })
    .openapi('AudioIdentifySettings');

  const getAudioIdentifySettingsRoute = createRoute({
    method: 'get',
    path: '/audio-identify-settings',
    tags: ['Admin'],
    summary: 'Get Audio Intro/Outro Identification settings (admin only)',
    security: [{ BearerAuth: [] }],
    responses: {
      200: {
        description: 'Audio identification settings (API key redacted)',
        content: { 'application/json': { schema: AudioIdentifySettingsSchema } },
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

  const updateAudioIdentifySettingsRoute = createRoute({
    method: 'put',
    path: '/audio-identify-settings',
    tags: ['Admin'],
    summary: 'Update Audio Intro/Outro Identification settings (admin only)',
    security: [{ BearerAuth: [] }],
    request: {
      body: {
        required: true,
        content: {
          'application/json': {
            schema: z.object({
              enabled: z.boolean().optional(),
              provider: AudioIdentifyProviderSchema.optional(),
              geminiModel: z.string().trim().min(1).max(120).optional(),
              openaiBaseUrl: z.string().trim().max(300).optional(),
              openaiModel: z.string().trim().min(1).max(120).optional(),
              introSeconds: z.number().int().min(15).max(180).optional(),
              outroSeconds: z.number().int().min(0).max(120).optional(),
              autoFallbackInInbox: z.boolean().optional(),
              apiKey: z.string().max(500).optional(),
              clearApiKey: z.boolean().optional(),
            }),
          },
        },
      },
    },
    responses: {
      200: {
        description: 'Updated audio identification settings',
        content: { 'application/json': { schema: AudioIdentifySettingsSchema } },
      },
      400: {
        description: 'Invalid settings',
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

  const testAudioIdentifySettingsRoute = createRoute({
    method: 'post',
    path: '/audio-identify-settings/test',
    tags: ['Admin'],
    summary: 'Test connectivity for Audio Intro/Outro Identification backend (admin only)',
    security: [{ BearerAuth: [] }],
    middleware: [tolerateOptionalJsonBody] as const,
    request: {
      body: {
        required: false,
        content: {
          'application/json': {
            schema: z
              .object({
                provider: AudioIdentifyProviderSchema.optional(),
                geminiModel: z.string().trim().max(120).optional(),
                openaiBaseUrl: z.string().trim().max(300).optional(),
                openaiModel: z.string().trim().max(120).optional(),
                apiKey: z.string().max(500).optional(),
              })
              .optional(),
          },
        },
      },
    },
    responses: {
      200: {
        description: 'Connection test result',
        content: {
          'application/json': {
            schema: z.object({ ok: z.boolean(), message: z.string() }),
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

  router.openapi(getAudioIdentifySettingsRoute, (c) => {
    return c.json(
      {
        ...getAudioIdentifySettings(deps.db, deps.config),
        hostGpu: detectHostGpuMemory(),
        supportedWhisperBackends: detectSupportedWhisperBackends(),
      },
      200
    );
  });

  router.openapi(updateAudioIdentifySettingsRoute, (c) => {
    const body = c.req.valid('json');
    if (body.openaiBaseUrl !== undefined && body.openaiBaseUrl.trim().length > 0) {
      try {
        validateAudioIdentifyBaseUrlSyntax(body.openaiBaseUrl);
      } catch (err) {
        return c.json(
          { error: err instanceof Error ? err.message : 'Invalid OpenAI-compatible base URL' },
          400
        );
      }
    }
    const updated = setAudioIdentifySettings(deps.db, deps.config, body);
    return c.json(
      {
        ...updated,
        hostGpu: detectHostGpuMemory(),
        supportedWhisperBackends: detectSupportedWhisperBackends(),
      },
      200
    );
  });

  router.openapi(testAudioIdentifySettingsRoute, async (c) => {
    const body = c.req.valid('json') ?? {};
    const current = getAudioIdentifyResolvedConfig(deps.db, deps.config);
    const provider = body.provider ?? current.provider;
    const requestedBaseUrl = body.openaiBaseUrl?.trim() || current.openaiBaseUrl;

    if (provider === 'openai_compatible' && requestedBaseUrl) {
      try {
        validateAudioIdentifyBaseUrlSyntax(requestedBaseUrl);
      } catch (err) {
        return c.json(
          {
            ok: false,
            message: err instanceof Error ? err.message : 'Invalid OpenAI-compatible base URL',
          },
          200
        );
      }
    }

    // Never forward the stored encrypted API key to a different provider or different base URL.
    const normalizedCurrentBase = current.openaiBaseUrl.trim().replace(/\/+$/, '');
    const normalizedRequestedBase = requestedBaseUrl.trim().replace(/\/+$/, '');
    const canReuseStoredKey =
      provider === current.provider &&
      (provider === 'gemini' || normalizedRequestedBase === normalizedCurrentBase);
    const apiKey = body.apiKey?.trim()
      ? body.apiKey.trim()
      : canReuseStoredKey
        ? current.apiKey
        : null;

    const result = await testAudioIdentifyConnection({
      provider,
      geminiModel: body.geminiModel?.trim() || current.geminiModel,
      openaiBaseUrl: requestedBaseUrl,
      openaiModel: body.openaiModel?.trim() || current.openaiModel,
      apiKey,
      fetchFn: deps.fetchFn,
      signal: c.req.raw.signal,
    });
    return c.json(result, 200);
  });

  const listAudioIdentifyGeminiModelsRoute = createRoute({
    method: 'post',
    path: '/audio-identify-settings/gemini-models',
    tags: ['Admin'],
    summary: 'List available Gemini models for Audio Intro Identification (admin only)',
    security: [{ BearerAuth: [] }],
    middleware: [tolerateOptionalJsonBody] as const,
    request: {
      body: {
        required: false,
        content: {
          'application/json': {
            schema: z
              .object({
                apiKey: z.string().max(500).optional(),
              })
              .optional(),
          },
        },
      },
    },
    responses: {
      200: {
        description: 'Available Gemini models',
        content: {
          'application/json': {
            schema: z.object({
              models: z.array(z.object({ id: z.string(), displayName: z.string() })),
            }),
          },
        },
      },
      400: {
        description: 'API key missing',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      502: {
        description: 'Failed to list models',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(listAudioIdentifyGeminiModelsRoute, async (c) => {
    const body = c.req.valid('json') ?? {};
    const current = getAudioIdentifyResolvedConfig(deps.db, deps.config);
    const apiKey = body.apiKey?.trim()
      ? body.apiKey.trim()
      : current.provider === 'gemini'
        ? current.apiKey
        : null;
    if (!apiKey) {
      return c.json({ error: 'Gemini API key is required to load models' }, 400);
    }
    try {
      const models = await listGeminiModels({
        apiKey,
        fetchFn: deps.fetchFn,
        signal: c.req.raw.signal,
      });
      return c.json({ models }, 200);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Failed to load Gemini models' },
        502
      );
    }
  });

  const WhisperContainerIdSchema = z.enum(['cpu', 'nvidia', 'vulkan']);
  const WhisperContainerActionSchema = z.enum(['start', 'stop']);
  const WhisperContainerStateSchema = z.enum([
    'running',
    'starting',
    'stopped',
    'not_created',
    'error',
  ]);

  const WhisperContainerStatusSchema = z
    .object({
      id: WhisperContainerIdSchema,
      serviceName: z.string(),
      label: z.string(),
      baseUrl: z.string(),
      profile: z.string(),
      devFlag: z.string(),
      state: WhisperContainerStateSchema,
      dockerState: z.string().nullable(),
      statusText: z.string().nullable(),
      containerName: z.string().nullable(),
      canStart: z.boolean(),
      canStop: z.boolean(),
    })
    .openapi('WhisperContainerStatus');

  const WhisperContainersResponseSchema = z
    .object({
      available: z.boolean(),
      reason: z.string().nullable(),
      composeProject: z.string().nullable(),
      containers: z.array(WhisperContainerStatusSchema),
    })
    .openapi('WhisperContainersResponse');

  const getWhisperContainersRoute = createRoute({
    method: 'get',
    path: '/audio-identify-settings/whisper-containers',
    tags: ['Admin'],
    summary: 'List local Whisper Docker container statuses (admin only)',
    security: [{ BearerAuth: [] }],
    responses: {
      200: {
        description: 'Status of the local Whisper Docker containers',
        content: { 'application/json': { schema: WhisperContainersResponseSchema } },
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

  const controlWhisperContainerRoute = createRoute({
    method: 'post',
    path: '/audio-identify-settings/whisper-containers/{id}/{action}',
    tags: ['Admin'],
    summary: 'Start or stop a local Whisper Docker container (admin only)',
    security: [{ BearerAuth: [] }],
    request: {
      params: z.object({
        id: WhisperContainerIdSchema,
        action: WhisperContainerActionSchema,
      }),
    },
    responses: {
      200: {
        description: 'Updated Whisper Docker container statuses',
        content: {
          'application/json': {
            schema: z.object({
              changed: z.boolean(),
              container: WhisperContainerStatusSchema,
              available: z.boolean(),
              reason: z.string().nullable(),
              composeProject: z.string().nullable(),
              containers: z.array(WhisperContainerStatusSchema),
            }),
          },
        },
      },
      400: {
        description: 'Invalid container ID or action',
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
      404: {
        description: 'Whisper container has not been created yet',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      502: {
        description: 'Docker proxy error',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      503: {
        description: 'Docker proxy unavailable or disabled',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(getWhisperContainersRoute, async (c) => {
    const result = await listWhisperContainers(deps.config, {
      fetchFn: deps.fetchFn,
      signal: c.req.raw.signal,
    });
    return c.json(result, 200);
  });

  router.openapi(controlWhisperContainerRoute, async (c) => {
    const { id, action } = c.req.valid('param');
    const auth = c.get('auth');
    try {
      const result = await controlWhisperContainer(deps.config, id, action, {
        fetchFn: deps.fetchFn,
        signal: c.req.raw.signal,
      });
      recordActivity(deps.db, {
        category: 'admin',
        action: `whisper_container_${action}`,
        status: 'completed',
        summary: `${action === 'start' ? 'Started' : 'Stopped'} Whisper container (${result.container.label})`,
        actorUserId: auth?.userId ?? null,
        actorUsername: auth?.username ?? null,
        targetType: 'whisper_container',
        targetId: result.container.serviceName,
        targetLabel: result.container.label,
        details: {
          containerId: id,
          serviceName: result.container.serviceName,
          containerName: result.container.containerName,
          changed: result.changed,
          state: result.container.state,
        },
      });
      return c.json(
        {
          changed: result.changed,
          container: result.container,
          available: result.list.available,
          reason: result.list.reason,
          composeProject: result.list.composeProject,
          containers: result.list.containers,
        },
        200
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : `Failed to ${action} Whisper container`;
      const status = err instanceof WhisperDockerError ? err.statusCode : 502;
      recordActivity(deps.db, {
        category: 'admin',
        action: `whisper_container_${action}`,
        status: 'failed',
        summary: `Failed to ${action} Whisper container (${id}): ${message}`,
        actorUserId: auth?.userId ?? null,
        actorUsername: auth?.username ?? null,
        targetType: 'whisper_container',
        targetId: id,
        details: { containerId: id, action, error: message },
      });
      return c.json({ error: message }, status);
    }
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
    const apkInfo = resolveAndroidApkInfo(
      deps.config.ANDROID_APK_PATH,
      deps.config.NODE_ENV === 'test' ? [] : [DEFAULT_ANDROID_APK_MOUNT_DIR]
    );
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

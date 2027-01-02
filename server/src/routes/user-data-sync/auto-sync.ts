import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { safeClientError } from '../../lib/error-response';
import { tolerateOptionalJsonBody } from '../../middleware/optional-json-body';
import { UserDataSyncCategorySchema } from '../../services/user-data-sync';
import {
  RemoteSyncAlreadyRunningError,
  RemoteSyncError,
  UserDataRemoteDirectionSchema,
  type UserRemoteSyncService,
} from '../../services/user-remote-sync';
import type { AppDependencies, HonoEnv } from '../../types';
import { BatchJobSchema, ErrorSchema } from '../schemas';
import {
  formatSyncDirectionShort,
  formatSyncHost,
  RemoteUserDataSyncResponseSchema,
  UserAutoSyncSettingsSchema,
} from './shared';

const ConnectAutoSyncBodySchema = z.object({
  remoteUrl: z.string().min(1).max(500),
  username: z.string().min(1).max(200),
  password: z.string().min(1).max(500),
  direction: UserDataRemoteDirectionSchema.optional().default('bidirectional'),
  categories: z.array(UserDataSyncCategorySchema).min(1).optional(),
  autoSyncEnabled: z.boolean().optional().default(true),
  intervalMinutes: z.number().int().min(5).max(10080).optional().default(60),
});

const UpdateAutoSyncBodySchema = z.object({
  direction: UserDataRemoteDirectionSchema.optional(),
  categories: z.array(UserDataSyncCategorySchema).min(1).optional(),
  autoSyncEnabled: z.boolean().optional(),
  intervalMinutes: z.number().int().min(5).max(10080).optional(),
});

const RunAutoSyncBodySchema = z.object({
  dryRun: z.boolean().optional().default(false),
  direction: UserDataRemoteDirectionSchema.optional(),
  categories: z.array(UserDataSyncCategorySchema).min(1).optional(),
});

const RunAutoSyncResponseSchema = RemoteUserDataSyncResponseSchema.extend({
  settings: UserAutoSyncSettingsSchema,
}).openapi('RunAutoSyncResponse');

const ServerSyncJobResultResponseSchema = RemoteUserDataSyncResponseSchema.extend({
  settings: UserAutoSyncSettingsSchema.optional(),
}).openapi('ServerSyncJobResultResponse');

const getAutoSyncRoute = createRoute({
  method: 'get',
  path: '/auto-sync',
  tags: ['User Data Sync'],
  summary: 'Get saved remote sync connection & auto-sync settings for the current user',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'Saved auto-sync settings',
      content: { 'application/json': { schema: UserAutoSyncSettingsSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const connectAutoSyncRoute = createRoute({
  method: 'post',
  path: '/auto-sync/connect',
  tags: ['User Data Sync'],
  summary: 'Connect and save an encrypted revocable session for auto-sync',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: ConnectAutoSyncBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'Connected and saved auto-sync settings',
      content: { 'application/json': { schema: UserAutoSyncSettingsSchema } },
    },
    400: {
      description: 'Invalid URL or parameters',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Authentication failed',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    502: {
      description: 'Remote server unreachable',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const updateAutoSyncRoute = createRoute({
  method: 'patch',
  path: '/auto-sync',
  tags: ['User Data Sync'],
  summary: 'Update saved auto-sync schedule, direction, or categories',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: UpdateAutoSyncBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'Updated auto-sync settings',
      content: { 'application/json': { schema: UserAutoSyncSettingsSchema } },
    },
    404: {
      description: 'No saved connection found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    500: {
      description: 'Failed to update auto-sync settings',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const runAutoSyncRoute = createRoute({
  method: 'post',
  path: '/auto-sync/run',
  tags: ['User Data Sync'],
  summary: 'Trigger a 1-click Smart Merge sync (or dry-run preview) using the saved connection',
  security: [{ BearerAuth: [] }],
  middleware: [tolerateOptionalJsonBody] as const,
  request: {
    body: {
      required: false,
      content: { 'application/json': { schema: RunAutoSyncBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'Sync or dry-run preview result with updated settings',
      content: { 'application/json': { schema: RunAutoSyncResponseSchema } },
    },
    400: {
      description: 'Invalid request body',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Remote session expired or revoked',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'No saved connection found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Sync already in progress',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    502: {
      description: 'Remote server error',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const disconnectAutoSyncRoute = createRoute({
  method: 'delete',
  path: '/auto-sync',
  tags: ['User Data Sync'],
  summary: 'Revoke remote sync session and delete saved auto-sync connection',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'Disconnected auto-sync settings',
      content: { 'application/json': { schema: UserAutoSyncSettingsSchema } },
    },
  },
});

const runAutoSyncAsyncRoute = createRoute({
  method: 'post',
  path: '/auto-sync/run-async',
  tags: ['User Data Sync'],
  summary:
    'Start a background server sync job using the saved connection (streams via BatchJobToast)',
  security: [{ BearerAuth: [] }],
  middleware: [tolerateOptionalJsonBody] as const,
  request: {
    body: {
      required: false,
      content: { 'application/json': { schema: RunAutoSyncBodySchema } },
    },
  },
  responses: {
    202: {
      description: 'Server sync batch job started',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    400: {
      description: 'Invalid request body',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'No saved connection found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Sync already in progress',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    503: {
      description: 'Background jobs unavailable',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getServerSyncJobResultRoute = createRoute({
  method: 'get',
  path: '/sync-jobs/{jobId}/result',
  tags: ['User Data Sync'],
  summary: 'Retrieve detailed sync summary for a completed manual server sync job',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      jobId: z.string().min(1).max(128),
    }),
  },
  responses: {
    200: {
      description: 'Detailed server sync result',
      content: { 'application/json': { schema: ServerSyncJobResultResponseSchema } },
    },
    404: {
      description: 'Sync job result not found or expired',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function registerAutoSyncRoutes(
  router: OpenAPIHono<HonoEnv>,
  deps: AppDependencies,
  getRemoteSyncService: () => UserRemoteSyncService
) {
  router.openapi(getAutoSyncRoute, (c) => {
    const auth = c.get('auth');
    const settings = getRemoteSyncService().getSettings(auth.userId);
    return c.json(settings, 200);
  });

  router.openapi(connectAutoSyncRoute, async (c) => {
    const auth = c.get('auth');
    const body = c.req.valid('json');
    try {
      const settings = await getRemoteSyncService().connect(auth.userId, body);
      return c.json(settings, 200);
    } catch (err) {
      if (err instanceof RemoteSyncError) {
        const status = err.status === 400 ? 400 : err.status === 401 ? 401 : 502;
        return c.json({ error: err.message }, status);
      }
      return c.json(
        {
          error: safeClientError(err, 'Failed to connect', {
            logContext: 'user-data-auto-sync-connect',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        502
      );
    }
  });

  router.openapi(updateAutoSyncRoute, (c) => {
    const auth = c.get('auth');
    const body = c.req.valid('json');
    try {
      const settings = getRemoteSyncService().updateSettings(auth.userId, body);
      return c.json(settings, 200);
    } catch (err) {
      if (err instanceof RemoteSyncError && err.status === 404) {
        return c.json({ error: err.message }, 404);
      }
      return c.json(
        {
          error: safeClientError(err, 'Failed to update auto-sync settings', {
            logContext: 'user-data-auto-sync-update',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        500
      );
    }
  });

  router.openapi(runAutoSyncRoute, async (c) => {
    const auth = c.get('auth');
    const parsedBody = c.req.valid('json') ?? { dryRun: false };

    try {
      const result = await getRemoteSyncService().runSavedSync(auth.userId, {
        dryRun: parsedBody.dryRun,
        trigger: 'manual',
        directionOverride: parsedBody.direction,
        categoriesOverride: parsedBody.categories,
        sessionId: auth.sessionId,
        actorUsername: auth.username,
        signal: AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(300_000)]),
      });
      return c.json(result, 200);
    } catch (err) {
      if (err instanceof RemoteSyncError) {
        const status =
          err.status === 400
            ? 400
            : err.status === 401
              ? 401
              : err.status === 404
                ? 404
                : err.status === 409
                  ? 409
                  : 502;
        return c.json({ error: err.message }, status);
      }
      return c.json(
        {
          error: safeClientError(err, 'Sync failed', {
            logContext: 'user-data-auto-sync-run',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        502
      );
    }
  });

  router.openapi(disconnectAutoSyncRoute, async (c) => {
    const auth = c.get('auth');
    const settings = await getRemoteSyncService().disconnect(auth.userId);
    return c.json(settings, 200);
  });

  router.openapi(runAutoSyncAsyncRoute, async (c) => {
    const auth = c.get('auth');
    if (!deps.batchJobs) {
      return c.json({ error: 'Background jobs are not available on this server.' }, 503);
    }

    const parsedBody = c.req.valid('json') ?? { dryRun: false };

    const remoteSync = getRemoteSyncService();
    const currentSettings = remoteSync.getSettings(auth.userId);
    if (!currentSettings.connected || !currentSettings.remoteUrl) {
      return c.json({ error: 'No saved remote sync connection found. Connect first.' }, 404);
    }
    if (currentSettings.isRunning) {
      return c.json({ error: 'A remote sync is already running for your account.' }, 409);
    }

    const effectiveDirection = parsedBody.direction ?? currentSettings.direction;
    const label = `${formatSyncDirectionShort(effectiveDirection)} · ${formatSyncHost(currentSettings.remoteUrl)}`;

    try {
      const job = deps.batchJobs.startServerSyncJob({
        userId: auth.userId,
        label,
        executor: async ({ signal, onProgress }) => {
          const runResult = await remoteSync.runSavedSync(auth.userId, {
            dryRun: false,
            trigger: 'manual',
            directionOverride: parsedBody.direction,
            categoriesOverride: parsedBody.categories,
            sessionId: auth.sessionId,
            actorUsername: auth.username,
            signal,
            onProgress,
          });
          const { settings, ...output } = runResult;
          return { output, settings };
        },
      });
      return c.json(job, 202);
    } catch (err) {
      if (err instanceof RemoteSyncAlreadyRunningError) {
        return c.json({ error: err.message }, 409);
      }
      return c.json(
        {
          error: safeClientError(err, 'Failed to start server sync job', {
            logContext: 'user-data-auto-sync-run-async',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        400
      );
    }
  });

  router.openapi(getServerSyncJobResultRoute, (c) => {
    const auth = c.get('auth');
    const { jobId } = c.req.valid('param');
    const entry = deps.batchJobs?.getServerSyncResult(jobId, auth.userId) ?? null;
    if (!entry) {
      return c.json({ error: 'Server sync job result not found or expired.' }, 404);
    }
    return c.json(
      {
        ...entry.output,
        ...(entry.settings ? { settings: entry.settings } : {}),
      },
      200
    );
  });
}

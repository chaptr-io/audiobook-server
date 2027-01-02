import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { safeClientError } from '../../lib/error-response';
import { USER_DATA_SYNC_CATEGORIES } from '../../services/user-data-sync';
import {
  createPinnedRemoteSyncFetch,
  executeRemoteSyncWithToken,
  extractRemoteError,
  formatRemoteSyncFetchError,
  REMOTE_SYNC_MAX_AUTH_BYTES,
  RemoteSyncAlreadyRunningError,
  RemoteSyncError,
  type RemoteSyncProgressUpdate,
  type ResolvedRemoteSyncTarget,
  readJsonSafe,
  resolveRemoteSyncTarget,
} from '../../services/user-remote-sync';
import type { AppDependencies, HonoEnv } from '../../types';
import { BatchJobSchema, ErrorSchema } from '../schemas';
import {
  formatSyncDirectionShort,
  formatSyncHost,
  recordOneOffRemoteSyncActivity,
  RemoteSyncBodySchema,
  RemoteUserDataSyncResponseSchema,
} from './shared';

const remoteSyncRoute = createRoute({
  method: 'post',
  path: '/remote-sync',
  tags: ['User Data Sync'],
  summary: 'Directly pull, push, or bi-directionally sync user metadata with another server',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: RemoteSyncBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'Remote sync or dry-run preview result',
      content: { 'application/json': { schema: RemoteUserDataSyncResponseSchema } },
    },
    400: {
      description: 'Invalid remote URL or options',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized locally or on remote server',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    502: {
      description: 'Could not reach or communicate with remote server',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const remoteSyncAsyncRoute = createRoute({
  method: 'post',
  path: '/remote-sync/async',
  tags: ['User Data Sync'],
  summary: 'Start a background one-off server-to-server sync job (streams via BatchJobToast)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: RemoteSyncBodySchema } },
    },
  },
  responses: {
    202: {
      description: 'Server sync batch job started',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    400: {
      description: 'Invalid remote URL or options',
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

export function registerRemoteSyncRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
  router.openapi(remoteSyncRoute, async (c) => {
    const auth = c.get('auth');
    const body = c.req.valid('json');
    let target: ResolvedRemoteSyncTarget;
    try {
      target = await resolveRemoteSyncTarget(deps, body.remoteUrl);
    } catch (err) {
      return c.json(
        {
          error:
            err instanceof RemoteSyncError
              ? err.message
              : 'Remote server URL must be a valid http:// or https:// URL.',
        },
        400
      );
    }
    const baseUrl = target.baseUrl;
    const fetchImpl = createPinnedRemoteSyncFetch(deps, target.resolvedAddresses);

    const categories = body.categories ?? [...USER_DATA_SYNC_CATEGORIES];
    const hasBinaryAssets =
      categories.includes('bookCovers') || categories.includes('authorSeriesProfiles');
    const syncSignal = AbortSignal.any([
      c.req.raw.signal,
      AbortSignal.timeout(hasBinaryAssets ? 300_000 : 120_000),
    ]);

    // 1. Authenticate against remote server
    let loginRes: Response;
    try {
      loginRes = await fetchImpl(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: body.username.trim(),
          password: body.password,
          deviceName: 'Advanced Audiobook Server Sync',
          setCookies: false,
        }),
        redirect: 'error',
        signal: AbortSignal.any([syncSignal, AbortSignal.timeout(15_000)]),
      });
    } catch (err) {
      return c.json(
        { error: formatRemoteSyncFetchError(err, 'Could not reach remote server') },
        502
      );
    }

    if (loginRes.status >= 300 && loginRes.status < 400) {
      return c.json(
        { error: 'Could not reach remote server: remote server returned a disallowed redirect.' },
        502
      );
    }

    let loginJson: unknown;
    try {
      loginJson = await readJsonSafe(loginRes, REMOTE_SYNC_MAX_AUTH_BYTES);
    } catch (err) {
      return c.json(
        { error: err instanceof RemoteSyncError ? err.message : 'Remote login response invalid' },
        502
      );
    }
    if (!loginRes.ok) {
      const msg = extractRemoteError(loginJson, `Remote login failed with HTTP ${loginRes.status}`);
      return c.json({ error: `Remote server authentication failed: ${msg}` }, 401);
    }

    const loginParsed = z
      .object({
        accessToken: z.string().min(1),
        refreshToken: z.string().min(1).optional(),
        user: z.object({ username: z.string() }).optional(),
      })
      .safeParse(loginJson);
    if (!loginParsed.success) {
      return c.json(
        { error: 'Remote server returned an unexpected login response. Verify the URL.' },
        502
      );
    }

    const { accessToken, refreshToken } = loginParsed.data;
    const remoteUsername = loginParsed.data.user?.username ?? body.username.trim();

    const startedAtMs = Date.now();
    try {
      const effectiveMode = body.direction === 'bidirectional' ? 'merge' : body.mode;
      const syncOut = await executeRemoteSyncWithToken(deps, auth.userId, {
        baseUrl,
        accessToken,
        remoteUsername,
        direction: body.direction,
        mode: effectiveMode,
        categories,
        dryRun: body.dryRun,
        sessionId: auth.sessionId,
        actorUsername: auth.username,
        signal: syncSignal,
      });

      if (!body.dryRun) {
        recordOneOffRemoteSyncActivity(deps, {
          userId: auth.userId,
          username: auth.username,
          baseUrl,
          remoteUsername,
          direction: body.direction,
          mode: effectiveMode,
          categories,
          durationMs: Date.now() - startedAtMs,
          syncOut,
        });
      }

      return c.json(syncOut, 200);
    } catch (err) {
      if (err instanceof RemoteSyncError) {
        const status = err.status === 401 ? 401 : err.status === 400 ? 400 : 502;
        return c.json({ error: err.message }, status);
      }
      return c.json(
        {
          error: safeClientError(err, 'Remote sync failed', {
            logContext: 'user-data-remote-sync',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        502
      );
    } finally {
      if (refreshToken) {
        try {
          await fetchImpl(`${baseUrl}/api/auth/logout`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ refreshToken }),
            redirect: 'error',
            signal: AbortSignal.timeout(5_000),
          });
        } catch {
          // Ignore logout cleanup failure
        }
      }
    }
  });

  router.openapi(remoteSyncAsyncRoute, async (c) => {
    const auth = c.get('auth');
    if (!deps.batchJobs) {
      return c.json({ error: 'Background jobs are not available on this server.' }, 503);
    }

    const body = c.req.valid('json');
    let target: ResolvedRemoteSyncTarget;
    try {
      target = await resolveRemoteSyncTarget(deps, body.remoteUrl);
    } catch (err) {
      return c.json(
        {
          error:
            err instanceof RemoteSyncError
              ? err.message
              : 'Remote server URL must be a valid http:// or https:// URL.',
        },
        400
      );
    }

    const baseUrl = target.baseUrl;
    const hostLabel = formatSyncHost(baseUrl);
    const categories = body.categories ?? [...USER_DATA_SYNC_CATEGORIES];
    const effectiveMode = body.direction === 'bidirectional' ? 'merge' : body.mode;
    const label = `${formatSyncDirectionShort(body.direction)} · ${hostLabel}`;

    try {
      const job = deps.batchJobs.startServerSyncJob({
        userId: auth.userId,
        label,
        executor: async ({ signal, onProgress }) => {
          const fetchImpl = createPinnedRemoteSyncFetch(deps, target.resolvedAddresses);
          const emit = (update: RemoteSyncProgressUpdate) => onProgress(update);

          emit({ stage: `Connecting to ${hostLabel}…`, percent: 3 });

          let loginRes: Response;
          try {
            loginRes = await fetchImpl(`${baseUrl}/api/auth/login`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                username: body.username.trim(),
                password: body.password,
                deviceName: 'Advanced Audiobook Server Sync',
                setCookies: false,
              }),
              redirect: 'error',
              signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
            });
          } catch (err) {
            if (signal.aborted) {
              throw new RemoteSyncError('Remote sync cancelled.', 499);
            }
            throw new RemoteSyncError(
              formatRemoteSyncFetchError(err, 'Could not reach remote server'),
              502
            );
          }

          if (loginRes.status >= 300 && loginRes.status < 400) {
            throw new RemoteSyncError(
              'Could not reach remote server: remote server returned a disallowed redirect.',
              502
            );
          }

          const loginJson = await readJsonSafe(loginRes, REMOTE_SYNC_MAX_AUTH_BYTES, signal);
          if (!loginRes.ok) {
            const msg = extractRemoteError(
              loginJson,
              `Remote login failed with HTTP ${loginRes.status}`
            );
            throw new RemoteSyncError(`Remote server authentication failed: ${msg}`, 401);
          }

          const loginParsed = z
            .object({
              accessToken: z.string().min(1),
              refreshToken: z.string().min(1).optional(),
              user: z.object({ username: z.string() }).optional(),
            })
            .safeParse(loginJson);
          if (!loginParsed.success) {
            throw new RemoteSyncError(
              'Remote server returned an unexpected login response. Verify the URL.',
              502
            );
          }

          const { accessToken, refreshToken } = loginParsed.data;
          const remoteUsername = loginParsed.data.user?.username ?? body.username.trim();
          const startedAtMs = Date.now();

          try {
            const syncOut = await executeRemoteSyncWithToken(deps, auth.userId, {
              baseUrl,
              accessToken,
              remoteUsername,
              direction: body.direction,
              mode: effectiveMode,
              categories,
              dryRun: false,
              sessionId: auth.sessionId,
              actorUsername: auth.username,
              signal,
              onProgress: emit,
            });

            recordOneOffRemoteSyncActivity(deps, {
              userId: auth.userId,
              username: auth.username,
              baseUrl,
              remoteUsername,
              direction: body.direction,
              mode: effectiveMode,
              categories,
              durationMs: Date.now() - startedAtMs,
              syncOut,
            });

            return { output: syncOut };
          } finally {
            if (refreshToken) {
              try {
                await fetchImpl(`${baseUrl}/api/auth/logout`, {
                  method: 'POST',
                  headers: {
                    Authorization: `Bearer ${accessToken}`,
                    'Content-Type': 'application/json',
                  },
                  body: JSON.stringify({ refreshToken }),
                  redirect: 'error',
                  signal: AbortSignal.timeout(5_000),
                });
              } catch {
                // Ignore logout cleanup failure
              }
            }
          }
        },
      });
      return c.json(job, 202);
    } catch (err) {
      if (err instanceof RemoteSyncAlreadyRunningError) {
        return c.json({ error: err.message }, 409);
      }
      return c.json(
        {
          error: safeClientError(err, 'Failed to start remote sync job', {
            logContext: 'user-data-remote-sync-async',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        400
      );
    }
  });
}

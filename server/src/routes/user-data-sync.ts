import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { createAuthMiddleware } from '../middleware/auth';
import { recordActivity } from '../services/activity-log';
import {
  exportUserData,
  importUserData,
  USER_DATA_SYNC_CATEGORIES,
  UserDataExportV1Schema,
  type UserDataImportResult,
  type UserDataSyncCategory,
  UserDataSyncCategorySchema,
  UserDataSyncModeSchema,
} from '../services/user-data-sync';
import type { AppDependencies, HonoEnv } from '../types';
import { ErrorSchema } from './schemas';

const ExportQuerySchema = z.object({
  categories: z.string().optional(),
  download: z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) => v === 'true' || v === '1'),
});

const ImportBodySchema = z.object({
  snapshot: UserDataExportV1Schema,
  mode: UserDataSyncModeSchema.default('merge'),
  categories: z.array(UserDataSyncCategorySchema).min(1).optional(),
  dryRun: z.boolean().optional().default(false),
});

const RemoteSyncBodySchema = z.object({
  remoteUrl: z.string().min(1).max(500),
  username: z.string().min(1).max(200),
  password: z.string().min(1).max(500),
  direction: z.enum(['pull', 'push']),
  mode: UserDataSyncModeSchema.default('merge'),
  categories: z.array(UserDataSyncCategorySchema).min(1).optional(),
  dryRun: z.boolean().optional().default(false),
});

function parseCategoriesParam(raw: string | undefined): UserDataSyncCategory[] | undefined {
  if (!raw?.trim()) return undefined;
  const parts = raw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  const valid: UserDataSyncCategory[] = [];
  for (const part of parts) {
    const parsed = UserDataSyncCategorySchema.safeParse(part);
    if (parsed.success && !valid.includes(parsed.data)) {
      valid.push(parsed.data);
    }
  }
  return valid.length > 0 ? valid : undefined;
}

function normalizeRemoteBaseUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  if (!parsed.hostname) return null;
  // Strip trailing slashes and any accidental /api suffix
  const cleanPath = parsed.pathname.replace(/\/+$/, '').replace(/\/api$/i, '');
  return `${parsed.origin}${cleanPath}`;
}

async function readJsonSafe(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

function extractRemoteError(body: unknown, fallback: string): string {
  if (body && typeof body === 'object' && 'error' in body && typeof body.error === 'string') {
    return body.error;
  }
  return fallback;
}

const exportRoute = createRoute({
  method: 'get',
  path: '/export',
  tags: ['User Data Sync'],
  summary: 'Export portable user-specific metadata snapshot',
  security: [{ BearerAuth: [] }],
  request: {
    query: ExportQuerySchema,
  },
  responses: {
    200: { description: 'Portable user data export snapshot (JSON)' },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const importRoute = createRoute({
  method: 'post',
  path: '/import',
  tags: ['User Data Sync'],
  summary: 'Import or preview (dryRun) a portable user-specific metadata snapshot',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: ImportBodySchema } },
    },
  },
  responses: {
    200: { description: 'Import or dry-run preview summary' },
    400: {
      description: 'Invalid snapshot or options',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const remoteSyncRoute = createRoute({
  method: 'post',
  path: '/remote-sync',
  tags: ['User Data Sync'],
  summary: 'Directly pull from or push user-specific metadata to another Audiobook Server instance',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: RemoteSyncBodySchema } },
    },
  },
  responses: {
    200: { description: 'Remote sync or dry-run preview result' },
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

export function createUserDataSyncRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();
  const requireAuth = createAuthMiddleware(deps);

  router.use('*', requireAuth);

  router.openapi(exportRoute, (c) => {
    const auth = c.get('auth');
    const query = c.req.valid('query');
    const categories = parseCategoriesParam(query.categories);
    const snapshot = exportUserData(deps, auth.userId, { categories });

    if (query.download) {
      const safeUser = auth.username.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40) || 'user';
      const dateStr = new Date().toISOString().slice(0, 10);
      c.header(
        'Content-Disposition',
        `attachment; filename="audiobook-user-data-${safeUser}-${dateStr}.json"`
      );
      c.header('Cache-Control', 'no-store');
    }

    return c.json(snapshot, 200);
  });

  router.openapi(importRoute, (c) => {
    const auth = c.get('auth');
    const body = c.req.valid('json');
    const result = importUserData(deps, auth.userId, body.snapshot, {
      mode: body.mode,
      categories: body.categories,
      dryRun: body.dryRun,
      sessionId: auth.sessionId,
      actorUsername: auth.username,
      sourceLabel: `JSON (${body.snapshot.source.username})`,
    });
    return c.json(result, 200);
  });

  router.openapi(remoteSyncRoute, async (c) => {
    const auth = c.get('auth');
    const body = c.req.valid('json');
    const fetchImpl = deps.fetchFn ?? fetch;
    const baseUrl = normalizeRemoteBaseUrl(body.remoteUrl);
    if (!baseUrl) {
      return c.json({ error: 'Remote server URL must be a valid http:// or https:// URL.' }, 400);
    }

    const categories = body.categories ?? [...USER_DATA_SYNC_CATEGORIES];

    // 1. Authenticate against remote server
    let loginRes: Response;
    try {
      loginRes = await fetchImpl(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: body.username.trim(),
          password: body.password,
          deviceName: 'Audiobook Server Sync',
        }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Connection failed';
      return c.json({ error: `Could not reach remote server (${baseUrl}): ${detail}` }, 502);
    }

    const loginJson = await readJsonSafe(loginRes);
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

    try {
      if (body.direction === 'pull') {
        const params = new URLSearchParams();
        params.set('categories', categories.join(','));
        let exportRes: Response;
        try {
          exportRes = await fetchImpl(`${baseUrl}/api/user-data/export?${params.toString()}`, {
            method: 'GET',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              Accept: 'application/json',
            },
            signal: AbortSignal.timeout(60_000),
          });
        } catch (err) {
          const detail = err instanceof Error ? err.message : 'Request failed';
          return c.json({ error: `Failed to download data from remote server: ${detail}` }, 502);
        }

        const exportJson = await readJsonSafe(exportRes);
        if (!exportRes.ok) {
          const msg = extractRemoteError(
            exportJson,
            exportRes.status === 404
              ? 'Remote server does not support User Data Sync yet (update remote server first).'
              : `Remote export failed with HTTP ${exportRes.status}`
          );
          return c.json({ error: msg }, 502);
        }

        const parsedSnapshot = UserDataExportV1Schema.safeParse(exportJson);
        if (!parsedSnapshot.success) {
          return c.json(
            { error: 'Remote server returned an invalid user data export snapshot.' },
            502
          );
        }

        const result = importUserData(deps, auth.userId, parsedSnapshot.data, {
          mode: body.mode,
          categories,
          dryRun: body.dryRun,
          sessionId: auth.sessionId,
          actorUsername: auth.username,
          sourceLabel: `${baseUrl} (@${remoteUsername})`,
        });

        return c.json(
          {
            direction: 'pull' as const,
            remoteUrl: baseUrl,
            remoteUser: { username: remoteUsername },
            result,
          },
          200
        );
      }

      // Push: export locally, import into remote server
      const localSnapshot = exportUserData(deps, auth.userId, { categories });
      let importRes: Response;
      try {
        importRes = await fetchImpl(`${baseUrl}/api/user-data/import`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            snapshot: localSnapshot,
            mode: body.mode,
            categories,
            dryRun: body.dryRun,
          }),
          signal: AbortSignal.timeout(60_000),
        });
      } catch (err) {
        const detail = err instanceof Error ? err.message : 'Request failed';
        return c.json({ error: `Failed to push data to remote server: ${detail}` }, 502);
      }

      const importJson = await readJsonSafe(importRes);
      if (!importRes.ok) {
        const msg = extractRemoteError(
          importJson,
          importRes.status === 404
            ? 'Remote server does not support User Data Sync yet (update remote server first).'
            : `Remote import failed with HTTP ${importRes.status}`
        );
        return c.json({ error: msg }, 502);
      }

      const result = importJson as UserDataImportResult;
      if (!body.dryRun) {
        const totalChanged = Object.values(result.stats ?? {}).reduce(
          (sum, s) => sum + (s?.created ?? 0) + (s?.updated ?? 0),
          0
        );
        recordActivity(deps.db, {
          category: 'user',
          action: 'user_data_remote_push',
          status: 'completed',
          summary: `Pushed user data to ${baseUrl} (@${remoteUsername}) (${body.mode}, ${totalChanged} changes)`,
          actorUserId: auth.userId,
          actorUsername: auth.username,
          details: {
            remoteUrl: baseUrl,
            remoteUsername,
            mode: body.mode,
            categories,
            bookMatching: result.bookMatching
              ? {
                  totalSourceBooks: result.bookMatching.totalSourceBooks,
                  matchedBooks: result.bookMatching.matchedBooks,
                  unmatchedBooks: result.bookMatching.unmatchedBooks,
                }
              : undefined,
          },
        });
      }

      return c.json(
        {
          direction: 'push' as const,
          remoteUrl: baseUrl,
          remoteUser: { username: remoteUsername },
          result,
        },
        200
      );
    } finally {
      // Best-effort cleanup of the temporary remote session
      if (refreshToken) {
        try {
          await fetchImpl(`${baseUrl}/api/auth/logout`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ refreshToken }),
            signal: AbortSignal.timeout(5_000),
          });
        } catch {
          // Ignore logout cleanup failure
        }
      }
    }
  });

  return router;
}

import { accessSync, constants } from 'node:fs';
import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import type { AppDependencies, HonoEnv } from '../types';

const HealthResponseSchema = z
  .object({
    status: z.enum(['ok', 'error']),
    database: z.enum(['ok', 'error']),
    uptimeSec: z.number(),
  })
  .openapi('HealthResponse');

const healthRoute = createRoute({
  method: 'get',
  path: '/health',
  tags: ['System'],
  summary: 'Health check',
  responses: {
    200: {
      description: 'Service and database are healthy',
      content: { 'application/json': { schema: HealthResponseSchema } },
    },
    503: {
      description: 'Database check failed',
      content: { 'application/json': { schema: HealthResponseSchema } },
    },
  },
});

function probeDatabaseHealth(deps: AppDependencies): void {
  // Query sqlite_master so SQLite acquires a real read lock and reads database pages
  // (unlike `SELECT 1`, which VDBE evaluates without touching disk or locks).
  deps.sqlite.query('SELECT name FROM sqlite_master LIMIT 1').get();

  const dbPath = deps.config?.databasePath;
  const dataDir = deps.config?.DATA_DIR;
  if (dbPath && dbPath !== ':memory:') {
    if (dataDir) {
      accessSync(dataDir, constants.R_OK | constants.W_OK);
    }
    // Non-mutating write-lock probe detects read-only filesystems (EROFS), corrupt WAL headers,
    // or permanently wedged writers without modifying any pages.
    let began = false;
    try {
      deps.sqlite.exec('BEGIN IMMEDIATE;');
      began = true;
    } finally {
      if (began) {
        try {
          deps.sqlite.exec('ROLLBACK;');
        } catch {
          // ignore rollback errors if handle already failed
        }
      }
    }
  }
}

export function createHealthRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();

  router.openapi(healthRoute, (c) => {
    if (deps.isShuttingDown?.()) {
      return c.json(
        {
          status: 'error' as const,
          database: 'ok' as const,
          uptimeSec: Math.floor(process.uptime()),
        },
        503
      );
    }
    try {
      probeDatabaseHealth(deps);
      return c.json(
        {
          status: 'ok' as const,
          database: 'ok' as const,
          uptimeSec: Math.floor(process.uptime()),
        },
        200
      );
    } catch {
      return c.json(
        {
          status: 'error' as const,
          database: 'error' as const,
          uptimeSec: Math.floor(process.uptime()),
        },
        503
      );
    }
  });

  return router;
}

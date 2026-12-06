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
      deps.sqlite.query('SELECT 1 AS ok').get();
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

import type { OpenAPIHono } from '@hono/zod-openapi';
import type { AppDependencies, HonoEnv } from '../../types';
import { batchDeleteStartRoute } from './schemas';

export function registerBatchDeleteRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
  // Async Batch Delete / Trash (Admin only, 202 Accepted)
  router.openapi(batchDeleteStartRoute, (c) => {
    const body = c.req.valid('json');
    const auth = c.get('auth');
    const rawMode = body.mode ?? (body.deleteFiles ? 'delete_files' : 'recycle_bin');
    const mode = rawMode === 'permanent' ? 'delete_files' : rawMode;
    const job = deps.batchJobs.startBatchDeleteJob(body.bookIds, {
      mode,
      actorUserId: auth?.userId ?? null,
      actorUsername: auth?.username ?? null,
      batchLabel: body.batchLabel ?? null,
    });
    return c.json(job, 202);
  });
}

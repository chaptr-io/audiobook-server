import { OpenAPIHono } from '@hono/zod-openapi';
import { createAuthMiddleware, requireAdmin } from '../middleware/auth';
import type { AppDependencies, HonoEnv } from '../types';
import { registerBatchDeleteRoutes } from './batch/delete';
import { registerBatchDownloadRoutes } from './batch/download';
import { registerBatchEditRoutes } from './batch/edit';
import { registerBatchJobRoutes } from './batch/jobs';

export function createBatchRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();
  const requireAuth = createAuthMiddleware(deps);

  router.use('*', requireAuth);

  // Default-deny non-admins across /api/books/batch/* so new admin batch endpoints
  // cannot be accidentally exposed. Only explicitly user-scoped routes are exempt:
  // - /progress: updates the caller's own listening progress
  // - /download: downloads books the caller can access
  // - /jobs and /jobs/*: enforce admin-only for global jobs and owner-only for user-scoped jobs (e.g. hardcover_sync)
  const nonAdminBatchPathRe =
    /^\/api\/books\/batch\/(progress|download(?:\/ticket)?|jobs(?:\/.*)?)$/;
  router.use('*', async (c, next) => {
    if (nonAdminBatchPathRe.test(c.req.path)) {
      await next();
      return;
    }
    return requireAdmin(c, next);
  });

  registerBatchEditRoutes(router, deps);
  registerBatchDeleteRoutes(router, deps);
  registerBatchJobRoutes(router, deps);
  registerBatchDownloadRoutes(router, deps);

  return router;
}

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

  // Admin-only routes
  router.use('/metadata', requireAdmin);
  router.use('/manual-match', requireAdmin);
  router.use('/delete', requireAdmin);
  router.use('/delete/*', requireAdmin);
  router.use('/embed', requireAdmin);
  router.use('/quick-match', requireAdmin);
  router.use('/rescan', requireAdmin);
  router.use('/import-file-metadata', requireAdmin);
  router.use('/check-file-metadata', requireAdmin);
  router.use('/sync-sidecars', requireAdmin);
  router.use('/analyze-loudness', requireAdmin);
  // Note: /jobs routes enforce admin-only for global jobs and owner-only for user-scoped jobs (e.g. hardcover_sync)

  registerBatchEditRoutes(router, deps);
  registerBatchDeleteRoutes(router, deps);
  registerBatchJobRoutes(router, deps);
  registerBatchDownloadRoutes(router, deps);

  return router;
}

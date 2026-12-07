import { OpenAPIHono } from '@hono/zod-openapi';
import { createAuthMiddleware, requireAdmin } from '../middleware/auth';
import type { AppDependencies, HonoEnv } from '../types';
import { registerAdminRecycleBinRoutes } from './admin-recycle-bin';
import { registerAdminScanRoutes } from './admin-scans';
import { registerAdminSystemRoutes } from './admin-system';
import { registerAdminUserRoutes } from './admin-users';

export function createAdminRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();
  const requireAuth = createAuthMiddleware(deps);

  router.use('*', requireAuth, requireAdmin);

  registerAdminScanRoutes(router, deps);
  registerAdminUserRoutes(router, deps);
  registerAdminRecycleBinRoutes(router, deps);
  registerAdminSystemRoutes(router, deps);

  return router;
}

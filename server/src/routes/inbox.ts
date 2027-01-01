import { OpenAPIHono } from '@hono/zod-openapi';
import { createAuthMiddleware, requireAdmin } from '../middleware/auth';
import type { AppDependencies, HonoEnv } from '../types';
import { registerInboxAudibleSearchRoutes } from './inbox/audible-search';
import { registerInboxConfigAndScanRoutes } from './inbox/config-and-scan';
import { registerInboxImportUploadDeleteRoutes } from './inbox/import-upload-delete';
import { registerInboxMediaAndMetadataRoutes } from './inbox/media-and-metadata';

export function createInboxRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();
  const requireAuth = createAuthMiddleware(deps);

  router.use('*', requireAuth, requireAdmin);

  const protectedInboxDirs = [deps.config.DATA_DIR, deps.config.coversDir, deps.config.backupsDir];

  registerInboxConfigAndScanRoutes(router, deps, protectedInboxDirs);
  registerInboxAudibleSearchRoutes(router, deps);
  registerInboxImportUploadDeleteRoutes(router, deps, protectedInboxDirs);
  registerInboxMediaAndMetadataRoutes(router, deps, protectedInboxDirs);

  return router;
}

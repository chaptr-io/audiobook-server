import { OpenAPIHono } from '@hono/zod-openapi';
import { createAuthMiddleware, requireAdmin } from '../../middleware/auth';
import { UserRemoteSyncService } from '../../services/user-remote-sync';
import type { AppDependencies, HonoEnv } from '../../types';
import { registerAssetSyncRoutes } from './assets';
import { registerAutoSyncRoutes } from './auto-sync';
import { registerLocalSyncRoutes } from './local-sync';
import { registerRemoteSyncRoutes } from './remote-sync';

export function createUserDataSyncRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();
  const requireAuth = createAuthMiddleware(deps);
  const getRemoteSyncService = () => {
    if (!deps.userRemoteSync) {
      deps.userRemoteSync = new UserRemoteSyncService(deps);
    }
    return deps.userRemoteSync;
  };

  router.use('*', requireAuth, requireAdmin);

  registerLocalSyncRoutes(router, deps);
  registerRemoteSyncRoutes(router, deps);
  registerAutoSyncRoutes(router, deps, getRemoteSyncService);
  registerAssetSyncRoutes(router, deps);

  return router;
}

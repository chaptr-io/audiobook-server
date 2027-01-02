import type { OpenAPIHono } from '@hono/zod-openapi';
import { requireAdmin } from '../../middleware/auth';
import type { AppDependencies, HonoEnv } from '../../types';
import { registerBookMatchApplyRoutes } from './apply';
import { registerBookMatchIdentifyRoutes } from './identify';
import { registerBookMatchReviewsRoutes } from './reviews';
import { registerBookMatchSearchRoutes } from './search';

export function registerBookMatchRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
  router.use('/audible/*', requireAdmin);
  router.use('/:id/match', requireAdmin);
  router.use('/:id/match/*', requireAdmin);
  router.use('/:id/audible/*', requireAdmin);

  registerBookMatchSearchRoutes(router, deps);
  registerBookMatchApplyRoutes(router, deps);
  registerBookMatchReviewsRoutes(router, deps);
  registerBookMatchIdentifyRoutes(router, deps);
}

import { Hono } from 'hono';
import type { SharedAuthProtection } from '../../routes/auth';
import type { AppDependencies } from '../../types';
import { type AbsEnv, registerAbsAuthRoutes } from './auth';
import { registerAbsApiRoutes } from './routes';

export function createAbsCompatApp(deps: AppDependencies, sharedProtection?: SharedAuthProtection) {
  const router = new Hono<AbsEnv>();
  registerAbsAuthRoutes(router, deps, sharedProtection);
  registerAbsApiRoutes(router, deps);
  return router;
}

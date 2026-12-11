import { Hono } from 'hono';
import type { AppDependencies } from '../../types';
import { type AbsEnv, registerAbsAuthRoutes } from './auth';
import { registerAbsApiRoutes } from './routes';

export function createAbsCompatApp(deps: AppDependencies) {
  const router = new Hono<AbsEnv>();
  registerAbsAuthRoutes(router, deps);
  registerAbsApiRoutes(router, deps);
  return router;
}

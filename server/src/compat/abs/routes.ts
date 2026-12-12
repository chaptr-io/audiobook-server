import type { Hono } from 'hono';
import type { AppDependencies } from '../../types';
import { type AbsEnv, createAbsAuthMiddleware } from './auth';
import { registerAbsEntityRoutes } from './routes-entities';
import { registerAbsLibraryRoutes } from './routes-libraries';
import { registerAbsPlaybackRoutes, registerAbsPublicCoverRoute } from './routes-playback';
import { registerAbsUserRoutes } from './routes-user';

export {
  ABS_PLAYBACK_SESSION_IDLE_TTL_MS,
  ABS_PLAYBACK_SESSION_MAX_TTL_MS,
  type ActiveAbsPlaybackSession,
  isAbsPlaybackSessionExpired,
  MAX_ABS_ITEMS_LIMIT,
  MAX_ABS_LOCAL_SESSIONS,
  MAX_ABS_TIME_LISTENING_SEC,
  MAX_ACTIVE_ABS_PLAYBACK_SESSIONS,
  pruneAbsPlaybackSessions,
} from './routes-shared';

export function registerAbsApiRoutes(router: Hono<AbsEnv>, deps: AppDependencies) {
  const requireAbsAuth = createAbsAuthMiddleware(deps);

  // ABS v2.26+ serves item covers without auth so <img> tags don't leak tokens in URLs.
  registerAbsPublicCoverRoute(router, deps);

  router.use('/api/*', requireAbsAuth);

  registerAbsUserRoutes(router, deps);
  registerAbsLibraryRoutes(router, deps);
  registerAbsEntityRoutes(router, deps);
  registerAbsPlaybackRoutes(router, deps);
}

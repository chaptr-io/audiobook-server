import { OpenAPIHono } from '@hono/zod-openapi';
import { createAuthMiddleware, requireAdmin } from '../middleware/auth';
import type { AppDependencies, HonoEnv } from '../types';
import { registerAuthorBrowseRoutes } from './browse/authors';
import { registerMissingBookBrowseRoutes } from './browse/missing-books';
import { registerMissingSeriesBrowseRoutes } from './browse/missing-series';
import { registerNarratorBrowseRoutes } from './browse/narrators';
import { registerReleaseBrowseRoutes } from './browse/releases';
import { registerSeriesBrowseRoutes } from './browse/series';
import { registerTrackedBookBrowseRoutes } from './browse/tracked-books';

export function createBrowseRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();
  const requireAuth = createAuthMiddleware(deps);

  // Scope auth strictly to browse paths so sibling /api/openapi.json & /api/docs remain public
  for (const p of [
    '/series',
    '/series/discover',
    '/series/track',
    '/series/batch/check-audible',
    '/series/:id',
    '/series/:id/audible-missing',
    '/authors',
    '/authors/audnexus/search',
    '/authors/batch/match',
    '/authors/batch/check-audible',
    '/authors/merge',
    '/authors/merge/batch',
    '/authors/normalize-roles',
    '/authors/:id',
    '/authors/:id/audible-missing',
    '/authors/:id/image',
    '/authors/:id/audnexus/apply',
    '/narrators',
    '/narrators/merge',
    '/narrators/merge/batch',
    '/narrators/:id',
    '/missing-books/unmonitored',
    '/missing-books/unmonitored/:key',
    '/missing-books/audible/:asin',
    '/missing-books/gap/:seriesId/:sequence',
    '/missing-series/detail',
    '/tracked-books',
    '/tracked-books/discover',
    '/tracked-books/:id',
    '/releases/window',
  ]) {
    router.use(p, requireAuth);
  }
  router.use('/tracked-books', async (c, next) => {
    if (c.req.method === 'POST') return requireAdmin(c, next);
    return next();
  });
  router.use('/tracked-books/:id', async (c, next) => {
    if (c.req.method === 'PATCH' || c.req.method === 'DELETE') return requireAdmin(c, next);
    return next();
  });
  router.use('/tracked-books/discover', requireAdmin);
  router.use('/missing-books/unmonitored', async (c, next) => {
    if (c.req.method === 'POST') return requireAdmin(c, next);
    return next();
  });
  router.use('/missing-books/unmonitored/:key', async (c, next) => {
    if (c.req.method === 'DELETE') return requireAdmin(c, next);
    return next();
  });
  for (const p of ['/series/:id', '/authors/:id', '/narrators/:id']) {
    router.use(p, async (c, next) => {
      if (c.req.method === 'PATCH' || (p === '/series/:id' && c.req.method === 'DELETE')) {
        return requireAdmin(c, next);
      }
      return next();
    });
  }
  router.use('/series/discover', requireAdmin);
  router.use('/series/track', requireAdmin);
  router.use('/series/batch/check-audible', requireAdmin);
  router.use('/authors/audnexus/search', requireAdmin);
  router.use('/authors/batch/match', requireAdmin);
  router.use('/authors/batch/check-audible', requireAdmin);
  router.use('/authors/merge', requireAdmin);
  router.use('/authors/merge/batch', requireAdmin);
  router.use('/authors/normalize-roles', requireAdmin);
  router.use('/narrators/merge', requireAdmin);
  router.use('/narrators/merge/batch', requireAdmin);
  router.use('/authors/:id/audnexus/apply', requireAdmin);
  router.use('/authors/:id/image', async (c, next) => {
    if (c.req.method === 'PUT' || c.req.method === 'DELETE') {
      return requireAdmin(c, next);
    }
    return next();
  });

  registerSeriesBrowseRoutes(router, deps);
  registerAuthorBrowseRoutes(router, deps);
  registerNarratorBrowseRoutes(router, deps);
  registerReleaseBrowseRoutes(router, deps);
  registerTrackedBookBrowseRoutes(router, deps);
  registerMissingBookBrowseRoutes(router, deps);
  registerMissingSeriesBrowseRoutes(router, deps);

  return router;
}

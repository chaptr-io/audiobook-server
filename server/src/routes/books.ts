import { OpenAPIHono } from '@hono/zod-openapi';
import { createAuthMiddleware } from '../middleware/auth';
import type { AppDependencies, HonoEnv } from '../types';
import { registerBookAudibleRoutes } from './book-audible';
import { registerBookChapterRoutes } from './book-chapters';
import { registerBookCoverRoutes } from './book-covers';
import { registerBookEbookRoutes } from './book-ebooks';
import { registerBookEmbedRoutes } from './book-embed';
import { registerBookFileRoutes } from './book-files';
import { registerBookHistoryRoutes } from './book-history';
import { registerBookMetadataSourceRoutes } from './book-metadata-sources';
import { registerBookCheckRoutes } from './books/checks';
import { registerBookDetailRoutes } from './books/detail';
import { registerBookListRoutes } from './books/list';
import { registerBookVersionAndConvertRoutes } from './books/versions-and-convert';

export function createBookRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();
  const requireAuth = createAuthMiddleware(deps);

  router.use('*', requireAuth);

  registerBookListRoutes(router, deps);
  registerBookCheckRoutes(router, deps);

  // Register static/sub-resource routes before parameterized `/{id}` so static paths
  // like `/audible/search` and `/series-collage` are not captured by `GET /{id}` UUID validation.
  registerBookAudibleRoutes(router, deps);
  registerBookCoverRoutes(router, deps);
  registerBookEbookRoutes(router, deps);

  registerBookDetailRoutes(router, deps);
  registerBookVersionAndConvertRoutes(router, deps);

  registerBookEmbedRoutes(router, deps);
  registerBookChapterRoutes(router, deps);
  registerBookFileRoutes(router, deps);
  registerBookMetadataSourceRoutes(router, deps);
  registerBookHistoryRoutes(router, deps);

  return router;
}

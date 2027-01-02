import { existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { OpenAPIHono } from '@hono/zod-openapi';
import { Scalar } from '@scalar/hono-api-reference';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import serverPkg from '../package.json';
import { createAbsCompatApp } from './compat/abs';
import { resolvePathInsideRoot } from './lib/path-safety';
import { isRestoreRestartPending } from './services/backup';
import {
  createAccountLockoutTracker,
  createRateLimiter,
  createRateLimitMiddleware,
} from './lib/rate-limit';
import { BodyTooLargeError } from './lib/read-body';
import { createBodyLimitMiddleware } from './middleware/body-limit';
import { createCsrfMiddleware } from './middleware/csrf';
import { createRequestLoggerMiddleware } from './middleware/request-logger';
import { createSecurityHeadersMiddleware } from './middleware/security-headers';
import { createActivityRoutes } from './routes/activity';
import { createAdminRoutes } from './routes/admin';
import { createAdminSsoRoutes } from './routes/admin-sso';
import { createAuthRoutes } from './routes/auth';
import { createBackupRoutes } from './routes/backups';
import { createBatchRoutes } from './routes/batch';
import { createBookmarkRoutes } from './routes/bookmarks';
import { createBookRoutes } from './routes/books';
import { createUserRatingRoutes } from './routes/user-ratings';
import { createBrowseRoutes } from './routes/browse';
import { createChangelogRoutes } from './routes/changelog';
import { createCollectionRoutes } from './routes/collections';
import { createEventRoutes } from './routes/events';
import { createHardcoverRoutes } from './routes/hardcover';
import { createHealthRoutes } from './routes/health';
import { createInboxRoutes } from './routes/inbox';
import { createLibraryRoutes } from './routes/libraries';
import { createMobileRoutes } from './routes/mobile';
import { createNoteRoutes } from './routes/notes';
import { createOrganizeRoutes } from './routes/organize';
import { createPlaybackHistoryRoutes } from './routes/playback-history';
import { createPreferenceRoutes } from './routes/preferences';
import { createProgressRoutes } from './routes/progress';
import { createReadingProgressRoutes } from './routes/reading-progress';
import { createScheduleRoutes } from './routes/schedules';
import { createSearchRoutes } from './routes/search';
import { createSsoRoutes } from './routes/sso';
import { createStatsRoutes } from './routes/stats';
import { createStreamRoutes } from './routes/stream';
import { createUserDataSyncRoutes } from './routes/user-data-sync';
import {
  attachActivityEventRecorder,
  createActivityAuditMiddleware,
} from './services/activity-log';
import { BatchJobConflictError } from './services/batch/types';
import type { AppDependencies, HonoEnv } from './types';

export function createApp(deps: AppDependencies) {
  const app = new OpenAPIHono<HonoEnv>({
    defaultHook: (result, c) => {
      if (!result.success) {
        return c.json(
          {
            error: 'Validation error',
            issues: result.error.issues.map((i) => ({
              path: i.path.join('.'),
              message: i.message,
            })),
          },
          400
        );
      }
    },
  });

  if (deps.config.NODE_ENV !== 'test') {
    app.use('*', createRequestLoggerMiddleware(deps));
  }

  app.use('*', async (c, next) => {
    await next();

    const acceptEncoding = c.req.header('accept-encoding') ?? '';
    if (!/\bgzip\b/i.test(acceptEncoding)) return;

    const reqPath = c.req.path;
    if (
      reqPath === '/api/events' ||
      reqPath.startsWith('/api/tracks/') ||
      reqPath.startsWith('/api/mobile/android/apk') ||
      (reqPath.includes('/api/items/') && reqPath.includes('/file/')) ||
      reqPath.endsWith('/cover') ||
      reqPath.endsWith('/download')
    ) {
      return;
    }

    const res = c.res;
    if (res?.status !== 200 || !res.body) return;
    if (res.headers.get('content-encoding')) return;

    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    if (contentType.includes('text/event-stream')) return;
    const isCompressible =
      contentType.includes('application/json') ||
      contentType.startsWith('text/') ||
      contentType.includes('javascript') ||
      contentType.includes('image/svg+xml') ||
      contentType.includes('application/manifest+json');
    if (!isCompressible) return;

    const contentLength = Number.parseInt(res.headers.get('content-length') ?? '', 10);
    if (Number.isFinite(contentLength) && contentLength < 1024) {
      return;
    }

    // Hono's c.json() omits Content-Length; buffer at most 64 KiB so small payloads get
    // sync gzip with exact Content-Length while multi-MB payloads stream without heap spikes.
    if (!Number.isFinite(contentLength) && contentType.includes('application/json')) {
      const reader = res.body.getReader();
      const prefixChunks: Uint8Array[] = [];
      let prefixBytes = 0;
      let streamDone = false;

      while (prefixBytes <= 64 * 1024) {
        const { done, value } = await reader.read();
        if (done) {
          streamDone = true;
          break;
        }
        if (value && value.byteLength > 0) {
          prefixChunks.push(value);
          prefixBytes += value.byteLength;
        }
      }

      if (streamDone && prefixBytes < 1024) {
        reader.releaseLock();
        const combined = new Uint8Array(prefixBytes);
        let offset = 0;
        for (const chunk of prefixChunks) {
          combined.set(chunk, offset);
          offset += chunk.byteLength;
        }
        const passthroughHeaders = new Headers(res.headers);
        passthroughHeaders.set('Content-Length', String(combined.byteLength));
        c.res = new Response(combined, {
          status: res.status,
          statusText: res.statusText,
          headers: passthroughHeaders,
        });
        return;
      }

      const headers = new Headers(res.headers);
      headers.set('Content-Encoding', 'gzip');
      const vary = headers.get('Vary');
      if (!vary) {
        headers.set('Vary', 'Accept-Encoding');
      } else if (!vary.toLowerCase().includes('accept-encoding')) {
        headers.set('Vary', `${vary}, Accept-Encoding`);
      }

      if (streamDone && prefixBytes <= 64 * 1024) {
        reader.releaseLock();
        const combined = new Uint8Array(prefixBytes);
        let offset = 0;
        for (const chunk of prefixChunks) {
          combined.set(chunk, offset);
          offset += chunk.byteLength;
        }
        const compressed = Bun.gzipSync(combined);
        headers.set('Content-Length', String(compressed.byteLength));
        c.res = new Response(compressed, {
          status: res.status,
          statusText: res.statusText,
          headers,
        });
        return;
      }

      headers.delete('Content-Length');
      const replayStream = new ReadableStream<Uint8Array<ArrayBuffer>>({
        start(controller) {
          for (const chunk of prefixChunks) {
            controller.enqueue(chunk as Uint8Array<ArrayBuffer>);
          }
          if (streamDone) {
            reader.releaseLock();
            controller.close();
          }
        },
        async pull(controller) {
          const { done, value } = await reader.read();
          if (done) {
            reader.releaseLock();
            controller.close();
            return;
          }
          if (value && value.byteLength > 0) {
            controller.enqueue(value as Uint8Array<ArrayBuffer>);
          }
        },
        cancel(reason) {
          return reader.cancel(reason);
        },
      });
      const compressedStream = replayStream.pipeThrough(new CompressionStream('gzip'));
      c.res = new Response(compressedStream, {
        status: res.status,
        statusText: res.statusText,
        headers,
      });
      return;
    }

    const headers = new Headers(res.headers);
    headers.set('Content-Encoding', 'gzip');
    headers.delete('Content-Length');
    const vary = headers.get('Vary');
    if (!vary) {
      headers.set('Vary', 'Accept-Encoding');
    } else if (!vary.toLowerCase().includes('accept-encoding')) {
      headers.set('Vary', `${vary}, Accept-Encoding`);
    }

    const compressedStream = res.body.pipeThrough(new CompressionStream('gzip'));
    c.res = new Response(compressedStream, {
      status: res.status,
      statusText: res.statusText,
      headers,
    });
  });

  app.use('*', createSecurityHeadersMiddleware(deps.config));

  app.use(
    '/api/*',
    cors({
      origin: (origin) => {
        if (!origin) return origin;
        return deps.config.CORS_ORIGINS.includes(origin) ? origin : undefined;
      },
      credentials: true,
      allowMethods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: [
        'Authorization',
        'Content-Type',
        'Content-Encoding',
        'Range',
        'If-None-Match',
        'If-Range',
        'X-App-Version',
        'X-Backup-Filename',
        'X-Clear-Sessions',
      ],
      exposeHeaders: [
        'Accept-Ranges',
        'Content-Length',
        'Content-Range',
        'Content-Disposition',
        'ETag',
        'Last-Modified',
        'Retry-After',
        'X-RateLimit-Limit',
        'X-RateLimit-Remaining',
        'X-RateLimit-Reset',
      ],
    })
  );

  app.use(
    '/abs/*',
    cors({
      origin: '*',
      allowMethods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: [
        'Authorization',
        'Content-Type',
        'Range',
        'If-None-Match',
        'If-Range',
        'X-Refresh-Token',
        'X-Return-Tokens',
        'X-Backup-Filename',
        'X-Clear-Sessions',
      ],
      exposeHeaders: [
        'Accept-Ranges',
        'Content-Length',
        'Content-Range',
        'Content-Disposition',
        'ETag',
        'Last-Modified',
        'Retry-After',
        'X-RateLimit-Limit',
        'X-RateLimit-Remaining',
        'X-RateLimit-Reset',
      ],
    })
  );

  app.openAPIRegistry.registerComponent('securitySchemes', 'BearerAuth', {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'JWT',
  });

  const bodyLimitMiddleware = createBodyLimitMiddleware();
  const shutdownGuardMiddleware: Parameters<typeof app.use>[1] = async (c, next) => {
    if (
      (deps.isShuttingDown?.() || isRestoreRestartPending()) &&
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(c.req.method.toUpperCase())
    ) {
      return c.json({ error: 'Server is shutting down; please retry shortly.' }, 503);
    }
    return next();
  };
  app.use('/api/*', shutdownGuardMiddleware);
  app.use('/abs/*', shutdownGuardMiddleware);
  app.use('/api/*', createCsrfMiddleware(deps.config));
  app.use('/api/*', bodyLimitMiddleware);
  app.use('/abs/*', bodyLimitMiddleware);

  const trustProxy = deps.config.trustProxyPolicy ?? deps.config.TRUST_PROXY;

  app.use('/api/*', createActivityAuditMiddleware(deps.db, { trustProxy }));

  // Rate limiting for public, outbound-network, and CPU/disk-heavy endpoints
  const publicInfoLimiter = createRateLimiter({ windowMs: 60_000, max: 120 });
  const outboundSyncLimiter = createRateLimiter({ windowMs: 60_000, max: 30 });
  const externalLookupLimiter = createRateLimiter({ windowMs: 60_000, max: 60 });
  const heavyJobLimiter = createRateLimiter({ windowMs: 60_000, max: 30 });
  const searchLimiter = createRateLimiter({ windowMs: 60_000, max: 120 });
  const seriesCollageLimiter = createRateLimiter({ windowMs: 60_000, max: 600 });
  const sseConnectLimiter = createRateLimiter({ windowMs: 60_000, max: 60 });
  const absApiLimiter = createRateLimiter({ windowMs: 60_000, max: 300 });
  const absCoverLimiter = createRateLimiter({ windowMs: 60_000, max: 180 });

  app.use(
    '/api/changelog',
    createRateLimitMiddleware({
      limiter: publicInfoLimiter,
      scope: 'changelog',
      trustProxy,
      methods: ['GET'],
    })
  );
  app.use(
    '/api/auth/status',
    createRateLimitMiddleware({
      limiter: publicInfoLimiter,
      scope: 'auth-status',
      trustProxy,
      methods: ['GET'],
    })
  );
  for (const p of [
    '/api/user-data/remote-sync',
    '/api/user-data/auto-sync/connect',
    '/api/user-data/auto-sync/run',
  ]) {
    app.use(
      p,
      createRateLimitMiddleware({
        limiter: outboundSyncLimiter,
        scope: 'user-data-remote',
        trustProxy,
        methods: ['POST'],
      })
    );
  }
  for (const p of [
    '/api/hardcover/test',
    '/api/hardcover/sync-all',
    '/api/hardcover/search',
    '/api/hardcover/books/:bookId/sync',
    '/api/books/cover-search',
    '/api/books/:id/reviews',
    '/api/books/:id/cover/from-url',
    '/api/authors/:id/image',
    '/api/missing-books/audible/:asin',
    '/api/inbox/audible-search',
    '/api/missing-series/detail',
    '/api/admin/sso/providers/discover',
    '/api/admin/audio-identify-settings/test',
    '/api/admin/audio-identify-settings/gemini-models',
  ]) {
    app.use(
      p,
      createRateLimitMiddleware({
        limiter: externalLookupLimiter,
        scope: 'external-lookup',
        trustProxy,
      })
    );
  }
  for (const p of [
    '/api/books/batch/convert',
    '/api/books/batch/download',
    '/api/books/batch/download/ticket',
    '/api/books/:id/convert-preview',
    '/api/books/:id/embed',
    '/api/books/:id/chapters/detect-silence',
    '/api/books/:id/identify-audio/start',
    '/api/inbox/identify-audio/start',
    '/api/libraries/:id/scan',
    '/api/admin/scan',
    '/api/admin/backups',
  ]) {
    app.use(
      p,
      createRateLimitMiddleware({
        limiter: heavyJobLimiter,
        scope: 'heavy-job',
        trustProxy,
        methods: ['POST'],
      })
    );
  }
  app.use(
    '/api/search',
    createRateLimitMiddleware({
      limiter: searchLimiter,
      scope: 'search',
      trustProxy,
      methods: ['GET'],
    })
  );
  app.use(
    '/api/books/series-collage',
    createRateLimitMiddleware({
      limiter: seriesCollageLimiter,
      scope: 'series-collage',
      trustProxy,
      methods: ['GET'],
    })
  );
  app.use(
    '/api/events',
    createRateLimitMiddleware({
      limiter: sseConnectLimiter,
      scope: 'sse-connect',
      trustProxy,
      methods: ['GET'],
    })
  );
  app.use(
    '/abs/api/items/:id/cover',
    createRateLimitMiddleware({
      limiter: absCoverLimiter,
      scope: 'abs-cover',
      trustProxy,
      methods: ['GET'],
    })
  );
  app.use(
    '/abs/api/*',
    createRateLimitMiddleware({
      limiter: absApiLimiter,
      scope: 'abs-api',
      trustProxy,
    })
  );

  const sharedLoginLimiter = createRateLimiter({ windowMs: 15 * 60_000, max: 20 });
  const sharedAccountLockout = createAccountLockoutTracker();
  const sharedAuthProtection = {
    loginLimiter: sharedLoginLimiter,
    accountLockout: sharedAccountLockout,
  };

  app.route('/', createHealthRoutes(deps));
  app.route('/api/changelog', createChangelogRoutes(deps));
  app.route('/api/auth/sso', createSsoRoutes(deps));
  app.route('/api/auth', createAuthRoutes(deps, sharedAuthProtection));
  app.route('/api/libraries', createLibraryRoutes(deps));
  app.route('/api/inbox', createInboxRoutes(deps));
  app.route('/api/mobile', createMobileRoutes(deps));
  app.route('/api/organize', createOrganizeRoutes(deps));
  app.route('/api/books/batch', createBatchRoutes(deps));
  app.route('/api/books', createBookRoutes(deps));
  app.route('/api/tracks', createStreamRoutes(deps));
  app.route('/api', createBrowseRoutes(deps));
  app.route('/api', createSearchRoutes(deps));
  app.route('/api', createEventRoutes(deps));
  app.route('/api', createProgressRoutes(deps));
  app.route('/api', createReadingProgressRoutes(deps));
  app.route('/api', createPlaybackHistoryRoutes(deps));
  app.route('/api', createBookmarkRoutes(deps));
  app.route('/api', createUserRatingRoutes(deps));
  app.route('/api/preferences', createPreferenceRoutes(deps));
  app.route('/api/user-data', createUserDataSyncRoutes(deps));
  app.route('/api/hardcover', createHardcoverRoutes(deps));
  app.route('/api/notes', createNoteRoutes(deps));
  app.route('/api/collections', createCollectionRoutes(deps));
  app.route('/api', createStatsRoutes(deps));
  app.route('/api', createActivityRoutes(deps));
  app.route('/api/admin/backups', createBackupRoutes(deps));
  app.route('/api/admin/schedules', createScheduleRoutes(deps));
  app.route('/api/admin/sso', createAdminSsoRoutes(deps));
  app.route('/api/admin', createAdminRoutes(deps));

  if (deps.config.ENABLE_ABS_COMPAT) {
    app.route('/abs', createAbsCompatApp(deps, sharedAuthProtection));
  }

  attachActivityEventRecorder(deps.db, deps.events);

  if (deps.config.ENABLE_API_DOCS) {
    app.doc('/api/openapi.json', {
      openapi: '3.1.0',
      info: {
        title: 'Advanced Audiobook Server API',
        version: serverPkg.version,
        description:
          'Self-hosted audiobook server API supporting concurrent Web (HttpOnly cookie) and Mobile (Bearer JWT + refresh rotation) clients, Range streaming, and conflict-safe offline progress sync.',
      },
    });

    app.get(
      '/api/docs',
      Scalar({
        url: '/api/openapi.json',
        pageTitle: 'Advanced Audiobook Server API Docs',
      })
    );
  }

  // Serve built React SPA static files in production when WEB_DIST_DIR is present
  const webDistDir = deps.config.WEB_DIST_DIR ? resolve(deps.config.WEB_DIST_DIR) : null;
  const webIndexPath = webDistDir ? join(webDistDir, 'index.html') : null;
  if (webDistDir && webIndexPath && existsSync(webIndexPath)) {
    app.get('*', async (c, next) => {
      const reqPath = c.req.path;
      if (
        reqPath.startsWith('/api/') ||
        reqPath === '/api' ||
        reqPath.startsWith('/abs/') ||
        reqPath === '/abs' ||
        reqPath === '/health'
      ) {
        return next();
      }

      const relPath = reqPath.replace(/^\/+/, '');
      if (relPath) {
        const candidate = resolvePathInsideRoot(webDistDir, relPath, { strict: true });
        if (candidate) {
          try {
            const st = await stat(candidate);
            if (st.isFile()) {
              const file = Bun.file(candidate);
              const headers: Record<string, string> = {
                'Content-Type': file.type || 'application/octet-stream',
              };
              const weakEtag = `W/"${st.size.toString(16)}-${Math.trunc(st.mtimeMs).toString(16)}"`;
              if (reqPath === '/sw.js') {
                headers['Cache-Control'] = 'no-cache';
                headers['ETag'] = weakEtag;
              } else if (reqPath === '/changelog.json' || reqPath === '/precache-manifest.json') {
                headers['Content-Type'] = 'application/json; charset=utf-8';
                headers['Cache-Control'] = 'no-store';
              } else if (reqPath === '/manifest.webmanifest') {
                headers['Content-Type'] = 'application/manifest+json';
                headers['Cache-Control'] = 'no-cache';
                headers['ETag'] = weakEtag;
              } else if (reqPath.startsWith('/assets/')) {
                headers['Cache-Control'] = 'public, max-age=31536000, immutable';
              } else {
                headers['Cache-Control'] = 'no-cache';
                headers['ETag'] = weakEtag;
              }
              if (headers['ETag'] && c.req.header('if-none-match') === headers['ETag']) {
                return new Response(null, { status: 304, headers });
              }
              return new Response(file, { status: 200, headers });
            }
          } catch {
            // fall through to SPA index.html
          }
        }
      }

      if (reqPath.startsWith('/assets/')) {
        return new Response('Not found', {
          status: 404,
          headers: {
            'Cache-Control': 'no-store',
          },
        });
      }

      let indexEtag: string | undefined;
      try {
        const indexStat = await stat(webIndexPath);
        indexEtag = `W/"${indexStat.size.toString(16)}-${Math.trunc(indexStat.mtimeMs).toString(16)}"`;
      } catch {
        // best-effort ETag
      }
      const indexHeaders: Record<string, string> = {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache',
        ...(indexEtag ? { ETag: indexEtag } : {}),
      };
      if (indexEtag && c.req.header('if-none-match') === indexEtag) {
        return new Response(null, { status: 304, headers: indexHeaders });
      }
      return new Response(Bun.file(webIndexPath), {
        status: 200,
        headers: indexHeaders,
      });
    });
  }

  app.notFound((c) => c.json({ error: 'Not found', code: 'NOT_FOUND' }, 404));

  app.onError((err, c) => {
    if (err instanceof BodyTooLargeError) {
      return c.json({ error: err.message, code: 'PAYLOAD_TOO_LARGE' }, 413);
    }
    if (err instanceof BatchJobConflictError) {
      return c.json({ error: err.message, code: 'CONFLICT' }, 409);
    }
    if (err instanceof HTTPException) {
      if (err.res) {
        return err.getResponse();
      }
      return c.json({ error: err.message || 'Request failed' }, err.status);
    }
    if (deps.config.NODE_ENV !== 'test') {
      console.error('Unhandled error:', err);
    }
    return c.json({ error: 'Internal server error', code: 'INTERNAL_ERROR' }, 500);
  });

  return app;
}

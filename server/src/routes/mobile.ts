import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import {
  buildApkDownloadFilename,
  resolveAndroidApkInfo,
  resolveApkStat,
  resolveApkVersion,
} from '../lib/android-apk';
import { createAuthMiddleware } from '../middleware/auth';
import type { AppDependencies, HonoEnv } from '../types';
import { ErrorSchema } from './schemas';

const AndroidApkInfoSchema = z
  .object({
    available: z.boolean(),
    filename: z.string().nullable(),
    version: z.string().nullable(),
    sizeBytes: z.number().int().nullable(),
    updatedAt: z.string().datetime().nullable(),
  })
  .openapi('AndroidApkInfo');

const getAndroidInfoRoute = createRoute({
  method: 'get',
  path: '/android',
  tags: ['Mobile (Dev Only)'],
  summary: 'Check if a local dev Android debug APK is available for download',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'APK availability metadata',
      content: { 'application/json': { schema: AndroidApkInfoSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Unavailable in production',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const downloadAndroidApkRoute = createRoute({
  method: 'get',
  path: '/android/apk',
  tags: ['Mobile (Dev Only)'],
  summary: 'Download the latest local dev Android debug APK',
  security: [{ BearerAuth: [] }],
  responses: {
    200: { description: 'Android APK binary' },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'APK not built or unavailable in production',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function createMobileRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();
  const requireAuth = createAuthMiddleware(deps);

  router.use('*', requireAuth);

  router.openapi(getAndroidInfoRoute, (c) => {
    if (deps.config.NODE_ENV === 'production') {
      return c.json({ error: 'Not found' }, 404);
    }

    c.header('Cache-Control', 'no-store');
    return c.json(resolveAndroidApkInfo(deps.config.ANDROID_APK_PATH), 200);
  });

  router.openapi(downloadAndroidApkRoute, (c) => {
    if (deps.config.NODE_ENV === 'production') {
      return c.json({ error: 'Not found' }, 404);
    }

    const found = resolveApkStat(deps.config.ANDROID_APK_PATH);
    c.header('Cache-Control', 'no-store');
    if (!found) {
      return c.json({ error: 'Android APK not built yet' }, 404);
    }

    const downloadFilename = buildApkDownloadFilename(resolveApkVersion(found.apkPath));

    return new Response(Bun.file(found.apkPath), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.android.package-archive',
        'Content-Disposition': `attachment; filename="${downloadFilename}"`,
        'Content-Length': String(found.stat.size),
        'Cache-Control': 'no-store',
      },
    });
  });

  return router;
}

import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import {
  buildApkDownloadFilename,
  DEFAULT_ANDROID_APK_MOUNT_DIR,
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
  tags: ['Mobile'],
  summary: 'Check if an Android APK is available for sideload download',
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
  },
});

const downloadAndroidApkRoute = createRoute({
  method: 'get',
  path: '/android/apk',
  tags: ['Mobile'],
  summary: 'Download the latest Android APK',
  security: [{ BearerAuth: [] }],
  responses: {
    200: { description: 'Android APK binary' },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'APK not configured or not found on disk',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function createMobileRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();
  const requireAuth = createAuthMiddleware(deps);

  router.use('*', requireAuth);

  const getFallbackDirs = () =>
    deps.config.NODE_ENV === 'test' ? [] : [DEFAULT_ANDROID_APK_MOUNT_DIR];

  router.openapi(getAndroidInfoRoute, (c) => {
    c.header('Cache-Control', 'no-store');
    return c.json(resolveAndroidApkInfo(deps.config.ANDROID_APK_PATH, getFallbackDirs()), 200);
  });

  router.openapi(downloadAndroidApkRoute, (c) => {
    const found = resolveApkStat(deps.config.ANDROID_APK_PATH, getFallbackDirs());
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

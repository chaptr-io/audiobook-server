import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import { books } from '../db/schema';
import { canAccessBook } from '../lib/permissions';
import { createAuthMiddleware, requireAdmin } from '../middleware/auth';
import {
  type ActivityCategory,
  type ActivityStatus,
  pruneActivityLog,
  queryActivityLog,
  recordActivity,
} from '../services/activity-log';
import type { AppDependencies, HonoEnv } from '../types';
import { ErrorSchema } from './schemas';

const ActivityCategoryEnum = z.enum([
  'scan',
  'job',
  'convert',
  'book',
  'inbox',
  'transfer',
  'admin',
  'auth',
  'user',
  'sync',
  'playback',
]);

const ActivityStatusEnum = z.enum(['completed', 'failed', 'cancelled', 'info']);

const ActivityEntrySchema = z.object({
  id: z.string(),
  category: ActivityCategoryEnum,
  action: z.string(),
  status: ActivityStatusEnum,
  summary: z.string(),
  actorUserId: z.string().nullable(),
  actorUsername: z.string().nullable(),
  targetType: z.string().nullable(),
  targetId: z.string().nullable(),
  targetLabel: z.string().nullable(),
  details: z.record(z.string(), z.unknown()),
  createdAt: z.string(),
});

const AdminHistoryResponseSchema = z.object({
  entries: z.array(ActivityEntrySchema),
  total: z.number().int(),
  hasMore: z.boolean(),
  categoryCounts: z.record(z.string(), z.number().int()),
  actors: z.array(z.object({ id: z.string(), username: z.string() })),
});

const ClientActivityBodySchema = z.object({
  kind: z.enum(['download', 'upload']),
  status: z.enum(['completed', 'failed', 'cancelled']),
  title: z.string().min(1).max(300),
  bookId: z.string().uuid().nullable().optional(),
  transferredBytes: z.number().nonnegative().optional(),
  totalBytes: z.number().nonnegative().optional(),
  bytesPerSec: z.number().nonnegative().optional(),
  durationMs: z.number().nonnegative().optional(),
  itemCount: z.number().int().nonnegative().optional(),
  error: z.string().max(1000).nullable().optional(),
});

const PlaybackEventBodySchema = z.object({
  event: z.enum([
    'play_started',
    'play_paused',
    'sleep_timer_set',
    'sleep_timer_cancelled',
    'sleep_timer_expired',
    'sleep_timer_shake_reset',
    'sleep_timer_warning',
  ]),
  bookId: z.string().uuid(),
  bookTitle: z.string().min(1).max(300),
  trackId: z.string().uuid().nullable().optional(),
  positionSec: z.number().nonnegative().nullable().optional(),
  overallPositionSec: z.number().nonnegative().nullable().optional(),
  chapterTitle: z.string().max(300).nullable().optional(),
  sleepTimerLabel: z.string().max(100).nullable().optional(),
  remainingSecBeforeReset: z.number().nonnegative().nullable().optional(),
  pauseReason: z
    .enum([
      'pause',
      'pause_noisy',
      'pause_audio_focus',
      'pause_media_button',
      'pause_sleep_timer',
      'pause_remote',
      'pause_keyboard',
    ])
    .nullable()
    .optional(),
  device: z.enum(['web', 'android']).optional(),
  occurredAt: z.string().datetime({ offset: true }).nullable().optional(),
});

const PAUSE_REASON_LABELS: Record<string, string> = {
  pause: 'In-app',
  pause_noisy: 'Headset disconnected',
  pause_audio_focus: 'Audio focus lost',
  pause_media_button: 'Media button / headset',
  pause_sleep_timer: 'Sleep timer',
  pause_remote: 'Remote',
  pause_keyboard: 'Keyboard shortcut',
};

function formatPlaybackTimestamp(sec: number | undefined): string {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function createActivityRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();
  const authMiddleware = createAuthMiddleware(deps);

  // Admin: GET /api/admin/history
  const getHistoryRoute = createRoute({
    method: 'get',
    path: '/admin/history',
    tags: ['Admin', 'History'],
    summary: 'List tracked activity and toast history across the app (admin only)',
    security: [{ BearerAuth: [] }],
    middleware: [authMiddleware, requireAdmin] as const,
    request: {
      query: z.object({
        category: ActivityCategoryEnum.optional(),
        status: ActivityStatusEnum.optional(),
        userId: z.string().max(64).optional(),
        q: z.string().max(200).optional(),
        limit: z.coerce.number().int().min(1).max(200).optional(),
        offset: z.coerce.number().int().min(0).optional(),
        includeMeta: z.enum(['true', 'false']).optional(),
      }),
    },
    responses: {
      200: {
        description: 'Paginated activity history',
        content: { 'application/json': { schema: AdminHistoryResponseSchema } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorSchema } } },
    },
  });

  router.openapi(getHistoryRoute, (c) => {
    const query = c.req.valid('query');
    const result = queryActivityLog(deps.db, {
      category: query.category as ActivityCategory | undefined,
      status: query.status as ActivityStatus | undefined,
      actorUserId: query.userId || undefined,
      q: query.q || undefined,
      limit: query.limit,
      offset: query.offset,
      includeMeta: query.includeMeta !== 'false',
    });
    return c.json(result, 200);
  });

  // Admin: DELETE /api/admin/history
  const pruneHistoryRoute = createRoute({
    method: 'delete',
    path: '/admin/history',
    tags: ['Admin', 'History'],
    summary: 'Prune old or all activity history entries (admin only)',
    security: [{ BearerAuth: [] }],
    middleware: [authMiddleware, requireAdmin] as const,
    request: {
      query: z.object({
        olderThanDays: z.coerce.number().int().min(1).max(3650).optional(),
      }),
    },
    responses: {
      200: {
        description: 'Prune result',
        content: {
          'application/json': {
            schema: z.object({ deletedCount: z.number().int() }),
          },
        },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorSchema } } },
    },
  });

  router.openapi(pruneHistoryRoute, (c) => {
    const { olderThanDays } = c.req.valid('query');
    const auth = c.get('auth');
    const result = pruneActivityLog(deps.db, { olderThanDays });
    if (olderThanDays) {
      recordActivity(deps.db, {
        category: 'admin',
        action: 'history_prune',
        summary: `Pruned ${result.deletedCount} history entries older than ${olderThanDays} days`,
        actorUserId: auth.userId,
        actorUsername: auth.username,
        details: { olderThanDays, deletedCount: result.deletedCount },
      });
    }
    return c.json(result, 200);
  });

  // Authenticated: POST /api/activity/client-event
  const clientEventRoute = createRoute({
    method: 'post',
    path: '/activity/client-event',
    tags: ['History'],
    summary: 'Record a client-side transfer event (download/upload toast outcome)',
    security: [{ BearerAuth: [] }],
    middleware: [authMiddleware] as const,
    request: {
      body: {
        required: true,
        content: {
          'application/json': {
            schema: ClientActivityBodySchema,
          },
        },
      },
    },
    responses: {
      201: {
        description: 'Recorded',
        content: { 'application/json': { schema: z.object({ recorded: z.boolean() }) } },
      },
      400: {
        description: 'Invalid request body',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      404: {
        description: 'Book not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(clientEventRoute, (c) => {
    const body = c.req.valid('json');
    const auth = c.get('auth');
    let targetLabel = body.title;
    if (body.bookId) {
      const book = deps.db
        .select({
          id: books.id,
          title: books.title,
          libraryId: books.libraryId,
          explicit: books.explicit,
          missingAt: books.missingAt,
          trashedAt: books.trashedAt,
        })
        .from(books)
        .where(eq(books.id, body.bookId))
        .get();
      if (!book || !canAccessBook(auth, book)) {
        return c.json({ error: 'Book not found' }, 404);
      }
      targetLabel = book.title;
    }
    const verb = body.kind === 'download' ? 'Download' : 'Upload';
    const statusLabel =
      body.status === 'completed'
        ? 'completed'
        : body.status === 'cancelled'
          ? 'cancelled'
          : 'failed';
    const summary = `${verb} ${statusLabel}: ${targetLabel}`;

    recordActivity(deps.db, {
      category: 'transfer',
      action: `${body.kind}_${body.status}`,
      status: body.status,
      summary,
      actorUserId: auth.userId,
      actorUsername: auth.username,
      targetType: body.bookId ? 'book' : null,
      targetId: body.bookId ?? null,
      targetLabel,
      details: {
        kind: body.kind,
        transferredBytes: body.transferredBytes,
        totalBytes: body.totalBytes,
        bytesPerSec: body.bytesPerSec,
        durationMs: body.durationMs,
        itemCount: body.itemCount,
        error: body.error ?? undefined,
      },
    });

    return c.json({ recorded: true }, 201);
  });

  // Authenticated: POST /api/activity/playback-event
  const playbackEventRoute = createRoute({
    method: 'post',
    path: '/activity/playback-event',
    tags: ['History'],
    summary: 'Record a playback session or sleep timer lifecycle event',
    security: [{ BearerAuth: [] }],
    middleware: [authMiddleware] as const,
    request: {
      body: {
        required: true,
        content: {
          'application/json': {
            schema: PlaybackEventBodySchema,
          },
        },
      },
    },
    responses: {
      201: {
        description: 'Recorded',
        content: { 'application/json': { schema: z.object({ recorded: z.boolean() }) } },
      },
      400: {
        description: 'Invalid request body',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      404: {
        description: 'Book not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(playbackEventRoute, (c) => {
    const body = c.req.valid('json');
    const auth = c.get('auth');
    const book = deps.db
      .select({
        id: books.id,
        title: books.title,
        libraryId: books.libraryId,
        explicit: books.explicit,
        missingAt: books.missingAt,
        trashedAt: books.trashedAt,
      })
      .from(books)
      .where(eq(books.id, body.bookId))
      .get();
    if (!book || !canAccessBook(auth, book)) {
      return c.json({ error: 'Book not found' }, 404);
    }
    const posStr = formatPlaybackTimestamp(
      body.overallPositionSec ?? body.positionSec ?? undefined
    );
    const title = book.title;

    let summary: string;
    switch (body.event) {
      case 'play_started':
        summary = `Started playing "${title}" at ${posStr}`;
        break;
      case 'play_paused': {
        const reasonLabel = body.pauseReason ? PAUSE_REASON_LABELS[body.pauseReason] : undefined;
        summary = `Paused "${title}" at ${posStr}${reasonLabel ? ` (${reasonLabel})` : ''}`;
        break;
      }
      case 'sleep_timer_set':
        summary = `Sleep timer set${body.sleepTimerLabel ? ` (${body.sleepTimerLabel})` : ''} on "${title}" at ${posStr}`;
        break;
      case 'sleep_timer_cancelled':
        summary = `Sleep timer cancelled on "${title}" at ${posStr}`;
        break;
      case 'sleep_timer_expired':
        summary = `Sleep timer expired on "${title}" at ${posStr}`;
        break;
      case 'sleep_timer_shake_reset': {
        const remStr =
          typeof body.remainingSecBeforeReset === 'number'
            ? ` (${formatPlaybackTimestamp(body.remainingSecBeforeReset)} remaining)`
            : '';
        summary = `Sleep timer reset by shake on "${title}" at ${posStr}${remStr}`;
        break;
      }
      case 'sleep_timer_warning':
        summary = `Sleep timer warning tone played on "${title}" at ${posStr}`;
        break;
    }

    recordActivity(deps.db, {
      category: 'playback',
      action: body.event,
      status: 'completed',
      summary,
      actorUserId: auth.userId,
      actorUsername: auth.username,
      targetType: 'book',
      targetId: body.bookId,
      targetLabel: title,
      details: {
        trackId: body.trackId ?? undefined,
        positionSec: body.positionSec ?? undefined,
        overallPositionSec: body.overallPositionSec ?? undefined,
        chapterTitle: body.chapterTitle ?? undefined,
        sleepTimerLabel: body.sleepTimerLabel ?? undefined,
        remainingSecBeforeReset: body.remainingSecBeforeReset ?? undefined,
        pauseReason: body.pauseReason ?? undefined,
        device: body.device ?? undefined,
        clientOccurredAt: body.occurredAt ?? undefined,
      },
    });

    return c.json({ recorded: true }, 201);
  });

  return router;
}

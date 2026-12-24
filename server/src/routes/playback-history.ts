import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { and, desc, eq, inArray } from 'drizzle-orm';
import {
  books,
  type PlaybackPositionHistoryRow,
  playbackPositionHistory,
  tracks,
} from '../db/schema';
import { canAccessBook } from '../lib/permissions';
import { createAuthMiddleware } from '../middleware/auth';
import type { AppDependencies, HonoEnv } from '../types';
import {
  ErrorSchema,
  PlaybackPositionHistoryEntrySchema,
  PlaybackPositionHistoryReasonSchema,
} from './schemas';

const MAX_HISTORY_ENTRIES_PER_BOOK = 50;
const DEDUP_POSITION_DELTA_SEC = 3;
const DEDUP_TIME_WINDOW_MS = 10_000;

function serializeHistoryRow(row: PlaybackPositionHistoryRow) {
  const reason = PlaybackPositionHistoryReasonSchema.safeParse(row.reason);
  return {
    id: row.id,
    bookId: row.bookId,
    trackId: row.trackId,
    positionSec: row.positionSec,
    chapterTitle: row.chapterTitle,
    reason: reason.success ? reason.data : ('seek' as const),
    createdAt: row.createdAt,
  };
}

const listPlaybackHistoryRoute = createRoute({
  method: 'get',
  path: '/books/{id}/playback-history',
  tags: ['Progress & Sync'],
  summary: 'List recent playback position history entries for a book',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({ id: z.string().uuid() }),
  },
  responses: {
    200: {
      description: 'Playback position history entries (newest first)',
      content: {
        'application/json': {
          schema: z.object({
            items: z.array(PlaybackPositionHistoryEntrySchema),
          }),
        },
      },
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

const createPlaybackHistoryRoute = createRoute({
  method: 'post',
  path: '/books/{id}/playback-history',
  tags: ['Progress & Sync'],
  summary: 'Record a playback position snapshot for a book',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({ id: z.string().uuid() }),
    body: {
      content: {
        'application/json': {
          schema: z.object({
            trackId: z.string().uuid().nullable().optional(),
            positionSec: z.number().min(0),
            chapterTitle: z.string().max(300).nullable().optional(),
            reason: PlaybackPositionHistoryReasonSchema.optional().default('seek'),
            createdAt: z.string().datetime({ offset: true }).nullable().optional(),
          }),
        },
      },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Recorded or deduplicated playback position entry',
      content: {
        'application/json': {
          schema: z.object({
            entry: PlaybackPositionHistoryEntrySchema,
            deduplicated: z.boolean(),
          }),
        },
      },
    },
    400: {
      description: 'Invalid trackId for this book',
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

const clearPlaybackHistoryRoute = createRoute({
  method: 'delete',
  path: '/books/{id}/playback-history',
  tags: ['Progress & Sync'],
  summary: 'Clear playback position history for a book',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({ id: z.string().uuid() }),
  },
  responses: {
    200: {
      description: 'Cleared playback position history',
      content: {
        'application/json': {
          schema: z.object({ deleted: z.number().int().nonnegative() }),
        },
      },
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

export function createPlaybackHistoryRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();
  const requireAuth = createAuthMiddleware(deps);

  router.use('/books/:id/playback-history', requireAuth);

  router.openapi(listPlaybackHistoryRoute, (c) => {
    const auth = c.get('auth');
    const { id: bookId } = c.req.valid('param');

    const book = deps.db
      .select({
        id: books.id,
        libraryId: books.libraryId,
        explicit: books.explicit,
        missingAt: books.missingAt,
        trashedAt: books.trashedAt,
      })
      .from(books)
      .where(eq(books.id, bookId))
      .get();
    if (!book || !canAccessBook(auth, book)) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const rows = deps.db
      .select()
      .from(playbackPositionHistory)
      .where(
        and(
          eq(playbackPositionHistory.userId, auth.userId),
          eq(playbackPositionHistory.bookId, bookId)
        )
      )
      .orderBy(desc(playbackPositionHistory.createdAt))
      .limit(MAX_HISTORY_ENTRIES_PER_BOOK)
      .all();

    return c.json({ items: rows.map(serializeHistoryRow) }, 200);
  });

  router.openapi(createPlaybackHistoryRoute, (c) => {
    const auth = c.get('auth');
    const { id: bookId } = c.req.valid('param');
    const body = c.req.valid('json');

    const book = deps.db
      .select({
        id: books.id,
        libraryId: books.libraryId,
        explicit: books.explicit,
        missingAt: books.missingAt,
        trashedAt: books.trashedAt,
      })
      .from(books)
      .where(eq(books.id, bookId))
      .get();
    if (!book || !canAccessBook(auth, book)) {
      return c.json({ error: 'Book not found' }, 404);
    }

    if (body.trackId) {
      const track = deps.db
        .select({ id: tracks.id, bookId: tracks.bookId })
        .from(tracks)
        .where(eq(tracks.id, body.trackId))
        .get();
      if (!track || track.bookId !== bookId) {
        return c.json({ error: 'trackId does not belong to this book' }, 400);
      }
    }

    const nowMs = Date.now();
    const parsedCreatedMs = body.createdAt ? Date.parse(body.createdAt) : nowMs;
    const createdAt = new Date(
      Number.isFinite(parsedCreatedMs) && parsedCreatedMs <= nowMs + 60_000
        ? parsedCreatedMs
        : nowMs
    ).toISOString();

    const latest = deps.db
      .select()
      .from(playbackPositionHistory)
      .where(
        and(
          eq(playbackPositionHistory.userId, auth.userId),
          eq(playbackPositionHistory.bookId, bookId)
        )
      )
      .orderBy(desc(playbackPositionHistory.createdAt))
      .limit(1)
      .get();

    if (latest) {
      const latestMs = Date.parse(latest.createdAt);
      const timeDelta = Math.abs(Date.parse(createdAt) - latestMs);
      const posDelta = Math.abs(latest.positionSec - body.positionSec);
      const sameTrack = (latest.trackId ?? null) === (body.trackId ?? null);
      const nextReason = body.reason ?? 'seek';
      const isPause = (reason: string) => reason === 'pause' || reason.startsWith('pause_');
      const isResume = (reason: string) => reason === 'resume' || reason.startsWith('resume_');
      const isPlayPauseFlip =
        (isPause(latest.reason) && isResume(nextReason)) ||
        (isResume(latest.reason) && isPause(nextReason)) ||
        (nextReason === 'sleep_timer_shake_reset' && latest.reason !== 'sleep_timer_shake_reset') ||
        (nextReason === 'sleep_timer_warning' && latest.reason !== 'sleep_timer_warning');
      if (
        !isPlayPauseFlip &&
        sameTrack &&
        posDelta < DEDUP_POSITION_DELTA_SEC &&
        timeDelta < DEDUP_TIME_WINDOW_MS
      ) {
        return c.json({ entry: serializeHistoryRow(latest), deduplicated: true }, 200);
      }
    }

    const row: PlaybackPositionHistoryRow = {
      id: crypto.randomUUID(),
      userId: auth.userId,
      bookId,
      trackId: body.trackId ?? null,
      positionSec: Math.max(0, body.positionSec),
      chapterTitle: body.chapterTitle?.trim() || null,
      reason: body.reason ?? 'seek',
      createdAt,
    };

    deps.db.insert(playbackPositionHistory).values(row).run();

    // Prune older entries beyond MAX_HISTORY_ENTRIES_PER_BOOK
    const overflow = deps.db
      .select({ id: playbackPositionHistory.id })
      .from(playbackPositionHistory)
      .where(
        and(
          eq(playbackPositionHistory.userId, auth.userId),
          eq(playbackPositionHistory.bookId, bookId)
        )
      )
      .orderBy(desc(playbackPositionHistory.createdAt))
      .limit(1000)
      .offset(MAX_HISTORY_ENTRIES_PER_BOOK)
      .all();

    if (overflow.length > 0) {
      deps.db
        .delete(playbackPositionHistory)
        .where(
          inArray(
            playbackPositionHistory.id,
            overflow.map((o) => o.id)
          )
        )
        .run();
    }

    return c.json({ entry: serializeHistoryRow(row), deduplicated: false }, 200);
  });

  router.openapi(clearPlaybackHistoryRoute, (c) => {
    const auth = c.get('auth');
    const { id: bookId } = c.req.valid('param');

    const book = deps.db
      .select({
        id: books.id,
        libraryId: books.libraryId,
        explicit: books.explicit,
        missingAt: books.missingAt,
        trashedAt: books.trashedAt,
      })
      .from(books)
      .where(eq(books.id, bookId))
      .get();
    if (!book || !canAccessBook(auth, book)) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const existing = deps.db
      .select({ id: playbackPositionHistory.id })
      .from(playbackPositionHistory)
      .where(
        and(
          eq(playbackPositionHistory.userId, auth.userId),
          eq(playbackPositionHistory.bookId, bookId)
        )
      )
      .all();

    if (existing.length > 0) {
      deps.db
        .delete(playbackPositionHistory)
        .where(
          and(
            eq(playbackPositionHistory.userId, auth.userId),
            eq(playbackPositionHistory.bookId, bookId)
          )
        )
        .run();
    }

    return c.json({ deleted: existing.length }, 200);
  });

  return router;
}

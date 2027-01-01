import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, eq, gte } from 'drizzle-orm';
import { books, bookVersions, type Progress, progress, tracks } from '../db/schema';
import { canAccessBook, isContentRestricted } from '../lib/permissions';
import {
  computeProgressTrackOffsets,
  computeSingleProgressTrackOffset,
} from '../lib/progress-offset';
import { serializeProgressRecord as serializeProgress } from '../lib/serializers';
import { createAuthMiddleware } from '../middleware/auth';
import { recordActivity } from '../services/activity-log';
import { mapOverallPositionToVersion, resolveBookVersion } from '../services/book-versions';
import type { AppDependencies, HonoEnv } from '../types';
import {
  BookVersionIdSchema,
  EqBandsSchema,
  EqPresetSchema,
  ErrorSchema,
  ProgressSchema,
} from './schemas';

const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000; // 5 minutes

const UpsertProgressBodySchema = z
  .object({
    trackId: z.string().uuid().nullable().optional(),
    preferredVersionId: BookVersionIdSchema.nullable().optional(),
    positionSec: z.number().min(0),
    overallPositionSec: z.number().min(0).nullable().optional(),
    isFinished: z.boolean().optional().default(false),
    finishedAt: z.string().datetime({ offset: true }).nullable().optional(),
    creditDuration: z.boolean().nullable().optional(),
    playbackRate: z.number().min(0.5).max(3).nullable().optional(),
    volumeBoostDb: z.number().int().min(0).max(12).nullable().optional(),
    autoNormalizeEnabled: z.boolean().nullable().optional(),
    drcEnabled: z.boolean().nullable().optional(),
    eqPreset: EqPresetSchema.nullable().optional(),
    eqBands: EqBandsSchema.nullable().optional(),
    updatedAt: z.string().datetime({ offset: true }).optional(),
  })
  .openapi('UpsertProgressRequest');

const UpsertProgressResponseSchema = z
  .object({
    applied: z.boolean(),
    progress: ProgressSchema,
  })
  .openapi('UpsertProgressResponse');

const putBookProgressRoute = createRoute({
  method: 'put',
  path: '/books/{id}/progress',
  tags: ['Progress & Sync'],
  summary: 'Update per-user listening progress (conflict-safe LWW)',
  description:
    'Compares client updatedAt against the stored clientUpdatedAt (clamping extreme future clock skew). If stale, leaves server state intact and returns applied=false with the latest server progress.',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    body: {
      content: { 'application/json': { schema: UpsertProgressBodySchema } },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Progress saved or reconciled',
      content: { 'application/json': { schema: UpsertProgressResponseSchema } },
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

const deltaSyncRoute = createRoute({
  method: 'get',
  path: '/progress',
  tags: ['Progress & Sync'],
  summary: 'Fetch user progress delta since a timestamp for cross-device sync',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      since: z.string().datetime({ offset: true }).optional(),
      limit: z.coerce.number().int().min(1).max(2000).optional(),
      offset: z.coerce.number().int().min(0).optional(),
    }),
  },
  responses: {
    200: {
      description: 'Updated progress entries',
      content: {
        'application/json': {
          schema: z.object({
            serverTime: z.string().datetime(),
            items: z.array(ProgressSchema),
          }),
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function createProgressRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();
  const requireAuth = createAuthMiddleware(deps);

  router.use('/books/:id/progress', requireAuth);
  router.use('/progress', requireAuth);

  router.openapi(putBookProgressRoute, (c) => {
    const auth = c.get('auth');
    const { id: bookId } = c.req.valid('param');
    const body = c.req.valid('json');

    const book = deps.db
      .select({
        id: books.id,
        title: books.title,
        libraryId: books.libraryId,
        explicit: books.explicit,
        missingAt: books.missingAt,
        trashedAt: books.trashedAt,
        author: books.author,
        durationSec: books.durationSec,
      })
      .from(books)
      .where(eq(books.id, bookId))
      .get();
    if (!book || !canAccessBook(auth, book)) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const existing = deps.db
      .select()
      .from(progress)
      .where(and(eq(progress.userId, auth.userId), eq(progress.bookId, bookId)))
      .get();

    const effectivePreferredVersionId =
      body.preferredVersionId !== undefined
        ? body.preferredVersionId
        : (existing?.preferredVersionId ?? null);

    let validatedTrackIndex: number | null = null;
    let resolvedBodyTrackId: string | null | undefined = body.trackId;
    let resolvedBodyPositionSec = body.positionSec;
    const hasOverallPos =
      typeof body.overallPositionSec === 'number' &&
      Number.isFinite(body.overallPositionSec) &&
      body.overallPositionSec >= 0;

    if (body.trackId) {
      const track = deps.db
        .select({
          id: tracks.id,
          bookId: tracks.bookId,
          trackIndex: tracks.trackIndex,
          missingAt: tracks.missingAt,
          versionTrashedAt: bookVersions.trashedAt,
        })
        .from(tracks)
        .leftJoin(bookVersions, eq(tracks.versionId, bookVersions.id))
        .where(eq(tracks.id, body.trackId))
        .get();
      const isActiveTrack = Boolean(
        track &&
        track.bookId === bookId &&
        track.missingAt === null &&
        track.versionTrashedAt === null
      );
      if (!isActiveTrack) {
        if (hasOverallPos) {
          // Stale trackId (e.g., offline client synced after book conversion/replacement):
          // remap overallPositionSec onto the active version instead of failing 400.
          const activeVersion = resolveBookVersion(deps.db, bookId, {
            userPreferredVersionId: effectivePreferredVersionId,
          });
          if (activeVersion) {
            const mapped = mapOverallPositionToVersion(
              deps.db,
              activeVersion.id,
              body.overallPositionSec!
            );
            resolvedBodyTrackId = mapped.trackId;
            resolvedBodyPositionSec = mapped.positionSec;
            if (mapped.trackId) {
              const mappedTrack = deps.db
                .select({ trackIndex: tracks.trackIndex })
                .from(tracks)
                .where(eq(tracks.id, mapped.trackId))
                .get();
              validatedTrackIndex = mappedTrack?.trackIndex ?? null;
            }
          } else {
            resolvedBodyTrackId = null;
            resolvedBodyPositionSec = body.overallPositionSec!;
          }
        } else {
          return c.json({ error: 'trackId does not belong to this book' }, 400);
        }
      } else {
        validatedTrackIndex = track!.trackIndex;
      }
    } else if (
      (body.trackId === null || body.trackId === undefined) &&
      hasOverallPos &&
      body.overallPositionSec! > 0
    ) {
      const activeVersion = resolveBookVersion(deps.db, bookId, {
        userPreferredVersionId: effectivePreferredVersionId,
      });
      if (activeVersion) {
        const mapped = mapOverallPositionToVersion(
          deps.db,
          activeVersion.id,
          body.overallPositionSec!
        );
        if (mapped.trackId) {
          resolvedBodyTrackId = mapped.trackId;
          resolvedBodyPositionSec = mapped.positionSec;
          const mappedTrack = deps.db
            .select({ trackIndex: tracks.trackIndex })
            .from(tracks)
            .where(eq(tracks.id, mapped.trackId))
            .get();
          validatedTrackIndex = mappedTrack?.trackIndex ?? null;
        }
      }
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    let incomingClientMs = body.updatedAt ? Date.parse(body.updatedAt) : nowMs;
    if (!Number.isFinite(incomingClientMs)) {
      incomingClientMs = nowMs;
    }
    // Clamp future clock skew so a misconfigured device can't lock out future updates
    if (incomingClientMs > nowMs + MAX_FUTURE_SKEW_MS) {
      incomingClientMs = nowMs;
    }
    const incomingClientIso = new Date(incomingClientMs).toISOString();

    if (existing) {
      const existingClientMs = Date.parse(existing.clientUpdatedAt);
      if (Number.isFinite(existingClientMs) && incomingClientMs < existingClientMs) {
        const offsetSec = computeSingleProgressTrackOffset(deps.db, existing);
        return c.json(
          {
            applied: false,
            progress: serializeProgress(existing, offsetSec),
          },
          200
        );
      }
    }

    let finishedAt: string | null = null;
    if (body.isFinished) {
      if (body.finishedAt) {
        const parsedFinishedMs = Date.parse(body.finishedAt);
        finishedAt = Number.isFinite(parsedFinishedMs)
          ? new Date(parsedFinishedMs).toISOString()
          : (existing?.finishedAt ?? nowIso);
      } else {
        finishedAt = existing?.finishedAt ?? nowIso;
      }
    }

    const creditDuration = body.isFinished
      ? (body.creditDuration ?? (existing?.isFinished ? existing.creditDuration : true))
      : false;

    // Clear trackId when resetting or sitting at 0:00 on the first track so unread
    // books aren't mistaken for in-progress; preserve Track 2+ boundaries (trackIndex > 0).
    let nextTrackId =
      resolvedBodyTrackId !== undefined ? resolvedBodyTrackId : (existing?.trackId ?? null);
    if (!body.isFinished && resolvedBodyPositionSec <= 0) {
      if (resolvedBodyTrackId === undefined || resolvedBodyTrackId === null) {
        nextTrackId = null;
      } else if (validatedTrackIndex === null || validatedTrackIndex <= 0) {
        nextTrackId = null;
      }
    }

    const nextPlaybackRate =
      body.playbackRate !== undefined ? body.playbackRate : (existing?.playbackRate ?? null);
    const nextVolumeBoostDb =
      body.volumeBoostDb !== undefined ? body.volumeBoostDb : (existing?.volumeBoostDb ?? null);
    const nextAutoNormalizeEnabled =
      body.autoNormalizeEnabled !== undefined
        ? body.autoNormalizeEnabled
        : (existing?.autoNormalizeEnabled ?? null);
    const nextDrcEnabled =
      body.drcEnabled !== undefined ? body.drcEnabled : (existing?.drcEnabled ?? null);
    const nextEqPreset = body.eqPreset !== undefined ? body.eqPreset : (existing?.eqPreset ?? null);
    const nextEqBands =
      body.eqBands !== undefined
        ? body.eqBands === null
          ? null
          : JSON.stringify(body.eqBands)
        : (existing?.eqBands ?? null);

    if (body.preferredVersionId !== undefined && body.preferredVersionId !== null) {
      const versionRow = deps.db
        .select({ id: bookVersions.id, trashedAt: bookVersions.trashedAt })
        .from(bookVersions)
        .where(and(eq(bookVersions.id, body.preferredVersionId), eq(bookVersions.bookId, bookId)))
        .get();
      if (!versionRow || versionRow.trashedAt !== null) {
        return c.json({ error: 'Invalid preferredVersionId for this book' }, 400);
      }
    }

    const nextPreferredVersionId =
      body.preferredVersionId !== undefined
        ? body.preferredVersionId
        : (existing?.preferredVersionId ?? null);

    const nextRow: Progress = {
      userId: auth.userId,
      bookId,
      trackId: nextTrackId,
      preferredVersionId: nextPreferredVersionId,
      positionSec: resolvedBodyPositionSec,
      isFinished: body.isFinished,
      finishedAt,
      creditDuration,
      playbackRate: nextPlaybackRate,
      volumeBoostDb: nextVolumeBoostDb,
      autoNormalizeEnabled: nextAutoNormalizeEnabled,
      drcEnabled: nextDrcEnabled,
      eqPreset: nextEqPreset,
      eqBands: nextEqBands,
      clientUpdatedAt: incomingClientIso,
      serverUpdatedAt: nowIso,
    };

    if (existing) {
      deps.db
        .update(progress)
        .set({
          trackId: nextRow.trackId,
          preferredVersionId: nextRow.preferredVersionId,
          positionSec: nextRow.positionSec,
          isFinished: nextRow.isFinished,
          finishedAt: nextRow.finishedAt,
          creditDuration: nextRow.creditDuration,
          playbackRate: nextRow.playbackRate,
          volumeBoostDb: nextRow.volumeBoostDb,
          autoNormalizeEnabled: nextRow.autoNormalizeEnabled,
          drcEnabled: nextRow.drcEnabled,
          eqPreset: nextRow.eqPreset,
          eqBands: nextRow.eqBands,
          clientUpdatedAt: nextRow.clientUpdatedAt,
          serverUpdatedAt: nextRow.serverUpdatedAt,
        })
        .where(and(eq(progress.userId, auth.userId), eq(progress.bookId, bookId)))
        .run();
    } else {
      deps.db.insert(progress).values(nextRow).run();
    }

    const offsetSec =
      validatedTrackIndex === 0 ? 0 : computeSingleProgressTrackOffset(deps.db, nextRow);
    const serialized = serializeProgress(nextRow, offsetSec);
    deps.events.emitProgress(auth.userId, auth.sessionId, serialized);

    // Record only meaningful playback milestones (exclude routine progress ticks)
    const wasFinished = Boolean(existing?.isFinished);
    deps.hardcoverSync?.scheduleProgressSync(auth.userId, bookId, {
      overallPositionSec: serialized.overallPositionSec,
      isFinished: nextRow.isFinished,
      finishedAt: nextRow.finishedAt,
      wasFinished,
      durationSec: book.durationSec,
    });
    const durationSec =
      typeof book.durationSec === 'number' &&
      Number.isFinite(book.durationSec) &&
      book.durationSec > 0
        ? book.durationSec
        : undefined;
    const percentComplete =
      durationSec !== undefined
        ? Math.min(
            100,
            Math.max(
              0,
              Math.round(
                ((serialized.overallPositionSec ?? nextRow.positionSec) / durationSec) * 100
              )
            )
          )
        : undefined;
    const progressDetails = {
      author: book.author ?? undefined,
      trackId: nextRow.trackId ?? undefined,
      positionSec: nextRow.positionSec,
      overallPositionSec: serialized.overallPositionSec,
      durationSec,
      percentComplete,
      finishedAt: nextRow.finishedAt ?? undefined,
      ...(existing ? { previousPositionSec: existing.positionSec } : {}),
    };

    const nextOverallPosSec =
      serialized.overallPositionSec ?? offsetSec + Math.max(0, nextRow.positionSec);

    if (!wasFinished && nextRow.isFinished) {
      recordActivity(deps.db, {
        category: 'playback',
        action: 'book_finished',
        summary: `Finished "${book.title}"`,
        actorUserId: auth.userId,
        actorUsername: auth.username,
        targetType: 'book',
        targetId: book.id,
        targetLabel: book.title,
        details: progressDetails,
      });
    } else if (wasFinished && !nextRow.isFinished) {
      recordActivity(deps.db, {
        category: 'playback',
        action: 'book_unfinished',
        summary: `Marked "${book.title}" as unfinished`,
        actorUserId: auth.userId,
        actorUsername: auth.username,
        targetType: 'book',
        targetId: book.id,
        targetLabel: book.title,
        details: progressDetails,
      });
    } else if (!existing && nextOverallPosSec > 0) {
      recordActivity(deps.db, {
        category: 'playback',
        action: 'book_started',
        summary: `Started listening to "${book.title}"`,
        actorUserId: auth.userId,
        actorUsername: auth.username,
        targetType: 'book',
        targetId: book.id,
        targetLabel: book.title,
        details: progressDetails,
      });
    } else if (existing && nextOverallPosSec === 0 && !nextRow.isFinished) {
      const prevOverallPosSec =
        (existing.trackId === nextRow.trackId
          ? offsetSec
          : computeSingleProgressTrackOffset(deps.db, existing)) +
        Math.max(0, existing.positionSec);
      if (prevOverallPosSec > 0) {
        recordActivity(deps.db, {
          category: 'playback',
          action: 'progress_reset',
          summary: `Reset playback progress for "${book.title}"`,
          actorUserId: auth.userId,
          actorUsername: auth.username,
          targetType: 'book',
          targetId: book.id,
          targetLabel: book.title,
          details: progressDetails,
        });
      }
    }

    return c.json(
      {
        applied: true,
        progress: serialized,
      },
      200
    );
  });

  router.openapi(deltaSyncRoute, (c) => {
    const auth = c.get('auth');
    const { since, limit, offset } = c.req.valid('query');

    const normalizedSince = since ? new Date(Date.parse(since)).toISOString() : null;
    const whereClause = normalizedSince
      ? and(eq(progress.userId, auth.userId), gte(progress.serverUpdatedAt, normalizedSince))
      : eq(progress.userId, auth.userId);
    const start = offset ?? 0;

    let pagedRows: Progress[];
    if (isContentRestricted(auth)) {
      const joined = deps.db
        .select({
          progress,
          libraryId: books.libraryId,
          explicit: books.explicit,
          missingAt: books.missingAt,
          trashedAt: books.trashedAt,
        })
        .from(progress)
        .innerJoin(books, eq(progress.bookId, books.id))
        .where(whereClause)
        .orderBy(asc(progress.serverUpdatedAt), asc(progress.bookId))
        .all();
      const accessible = joined.filter((r) => canAccessBook(auth, r)).map((r) => r.progress);
      pagedRows =
        limit !== undefined ? accessible.slice(start, start + limit) : accessible.slice(start);
    } else {
      const baseQuery = deps.db
        .select()
        .from(progress)
        .where(whereClause)
        .orderBy(asc(progress.serverUpdatedAt), asc(progress.bookId));
      if (limit !== undefined) {
        pagedRows = baseQuery.limit(limit).offset(start).all();
      } else if (start > 0) {
        pagedRows = baseQuery.limit(-1).offset(start).all();
      } else {
        pagedRows = baseQuery.all();
      }
    }

    const serverTime = new Date().toISOString();
    const trackOffsets = computeProgressTrackOffsets(deps.db, pagedRows);

    return c.json(
      {
        serverTime,
        items: pagedRows.map((row) => serializeProgress(row, trackOffsets.get(row.bookId) ?? 0)),
      },
      200
    );
  });

  return router;
}

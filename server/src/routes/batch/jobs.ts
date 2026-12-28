import type { OpenAPIHono } from '@hono/zod-openapi';
import { and, asc, eq, inArray, isNotNull, isNull, or } from 'drizzle-orm';
import { bookSeries, books, series } from '../../db/schema';
import { requireAdmin } from '../../middleware/auth';
import { getBatchConvertSourceInfo } from '../../services/audio-converter';
import { BatchJobConflictError } from '../../services/batch/types';
import { getUserHardcoverToken } from '../../services/hardcover-sync';
import type { AppDependencies, HonoEnv } from '../../types';
import {
  batchAnalyzeLoudnessRoute,
  batchCheckFileMetadataRoute,
  batchConvertInfoRoute,
  batchConvertRoute,
  batchEmbedRoute,
  batchImportFileMetadataRoute,
  batchQuickMatchRoute,
  batchRefreshRatingsRoute,
  batchRescanRoute,
  batchSyncSidecarsRoute,
  cancelBatchJobRoute,
  dismissBatchJobRoute,
  dismissFinishedBatchJobsRoute,
  getAudioIdentifyJobResultRoute,
  getBatchJobRoute,
  listBatchJobsRoute,
  pauseBatchJobRoute,
  resumeBatchJobRoute,
  retryBatchJobRoute,
} from './schemas';

export function registerBatchJobRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
  // 4. Batch Quick Embed Metadata (Admin only)
  router.openapi(batchEmbedRoute, (c) => {
    const body = c.req.valid('json');
    const job = deps.batchJobs.startBatchEmbed(body.bookIds, {
      embedCover: body.embedCover,
    });
    return c.json(job, 202);
  });

  // 5. Batch Quick Match (Admin only)
  router.openapi(batchQuickMatchRoute, (c) => {
    const body = c.req.valid('json');
    const job = deps.batchJobs.startBatchQuickMatch(body.bookIds, {
      region: body.region,
      provider: body.provider,
      overwriteFields: body.overwriteFields,
      overwriteFieldList: body.overwriteFieldList,
      overwriteCover: body.overwriteCover,
      skipMatched: body.skipMatched,
      skipIfAsin: body.skipIfAsin,
      writeSidecar: body.writeSidecar,
      excludeTranslators: body.excludeTranslators,
      hardcoverToken:
        getUserHardcoverToken(deps.db, deps.config, c.get('auth').userId) ?? undefined,
    });
    return c.json(job, 202);
  });

  // 6. Batch Re-Scan (Admin only)
  router.openapi(batchRescanRoute, (c) => {
    const body = c.req.valid('json');
    const job = deps.batchJobs.startBatchRescan(body.bookIds, {
      rescanMetadata: body.rescanMetadata,
    });
    return c.json(job, 202);
  });

  // 6b. Batch Import from Embedded Audio File Metadata (Admin only)
  router.openapi(batchImportFileMetadataRoute, (c) => {
    const body = c.req.valid('json');
    let targetBookIds: string[];

    if (body.bookIds && body.bookIds.length > 0) {
      targetBookIds = body.bookIds;
    } else if (body.libraryId) {
      targetBookIds = deps.db
        .select({ id: books.id })
        .from(books)
        .where(
          and(eq(books.libraryId, body.libraryId), isNull(books.missingAt), isNull(books.trashedAt))
        )
        .orderBy(asc(books.title))
        .all()
        .map((b) => b.id);
    } else {
      targetBookIds = [];
    }

    if (targetBookIds.length === 0) {
      return c.json({ error: 'No active audiobooks found to import metadata for' }, 400);
    }

    const job = deps.batchJobs.startBatchImportFileMetadata(targetBookIds, {
      writeSidecar: body.writeSidecar,
      importCover: body.importCover,
    });
    return c.json(job, 202);
  });

  // 6c. Batch Check Embedded Audio File Metadata Sync (Admin only)
  router.openapi(batchCheckFileMetadataRoute, (c) => {
    const body = c.req.valid('json');
    let targetBookIds: string[];

    if (body.bookIds && body.bookIds.length > 0) {
      targetBookIds = body.bookIds;
    } else if (body.libraryId) {
      targetBookIds = deps.db
        .select({ id: books.id })
        .from(books)
        .where(
          and(eq(books.libraryId, body.libraryId), isNull(books.missingAt), isNull(books.trashedAt))
        )
        .orderBy(asc(books.title))
        .all()
        .map((b) => b.id);
    } else {
      targetBookIds = [];
    }

    if (targetBookIds.length === 0) {
      return c.json({ error: 'No active audiobooks found to check metadata for' }, 400);
    }

    const job = deps.batchJobs.startBatchCheckFileMetadata(targetBookIds, {
      onlyUnchecked: body.onlyUnchecked,
    });
    return c.json(job, 202);
  });

  // 6c-2. Batch Sync metadata.json Sidecars (Admin only)
  router.openapi(batchSyncSidecarsRoute, (c) => {
    const body = c.req.valid('json') ?? { skipUpToDate: true };
    const scope =
      body.scope ??
      (body.onlyMatched === false
        ? 'all'
        : body.onlyMatched === true
          ? 'matched'
          : 'matched_or_analyzed');
    const skipUpToDate = body.skipUpToDate ?? true;
    let targetBookIds: string[];

    if (body.bookIds && body.bookIds.length > 0) {
      targetBookIds = body.bookIds;
    } else {
      const conditions = [isNull(books.missingAt), isNull(books.trashedAt)];
      if (body.libraryId) {
        conditions.push(eq(books.libraryId, body.libraryId));
      }
      if (scope === 'matched') {
        conditions.push(or(isNotNull(books.matchedSource), isNotNull(books.matchedAt))!);
      } else if (scope === 'matched_or_analyzed') {
        conditions.push(
          or(
            isNotNull(books.matchedSource),
            isNotNull(books.matchedAt),
            isNotNull(books.loudnessI),
            isNotNull(books.metadataUpdatedAt),
            isNotNull(books.chaptersUpdatedAt),
            isNotNull(books.audioTranscript)
          )!
        );
      }
      targetBookIds = deps.db
        .select({ id: books.id })
        .from(books)
        .where(and(...conditions))
        .orderBy(asc(books.title))
        .all()
        .map((b) => b.id);
    }

    if (targetBookIds.length === 0) {
      return c.json(
        {
          error:
            scope === 'matched'
              ? 'No matched audiobooks found to sync metadata.json for'
              : scope === 'matched_or_analyzed'
                ? 'No matched or loudness-analyzed audiobooks found to sync metadata.json for'
                : 'No active audiobooks found to sync metadata.json for',
        },
        400
      );
    }

    const job = deps.batchJobs.startBatchSyncSidecars(targetBookIds, {
      scope,
      skipUpToDate,
    });
    return c.json(job, 202);
  });

  // 6d. Batch Analyze Loudness (Admin only)
  router.openapi(batchAnalyzeLoudnessRoute, (c) => {
    const body = c.req.valid('json') ?? {};
    let targetBookIds: string[];

    if (body.bookIds && body.bookIds.length > 0) {
      targetBookIds = body.bookIds;
    } else if (body.libraryId) {
      targetBookIds = deps.db
        .select({ id: books.id })
        .from(books)
        .where(
          and(eq(books.libraryId, body.libraryId), isNull(books.missingAt), isNull(books.trashedAt))
        )
        .orderBy(asc(books.title))
        .all()
        .map((b) => b.id);
    } else {
      targetBookIds = deps.db
        .select({ id: books.id })
        .from(books)
        .where(and(isNull(books.missingAt), isNull(books.trashedAt)))
        .orderBy(asc(books.title))
        .all()
        .map((b) => b.id);
    }

    if (targetBookIds.length === 0) {
      return c.json({ error: 'No active audiobooks found to analyze loudness for' }, 400);
    }

    const job = deps.batchJobs.startBatchAnalyzeLoudness(targetBookIds, {
      force: body.force,
    });
    return c.json(job, 202);
  });

  // 6e. Batch Refresh Ratings (Admin only)
  router.openapi(batchRefreshRatingsRoute, (c) => {
    const body = c.req.valid('json') ?? {};
    let targetBookIds: string[];

    if (body.bookIds && body.bookIds.length > 0) {
      targetBookIds = body.bookIds;
    } else if (body.libraryId) {
      targetBookIds = deps.db
        .select({ id: books.id })
        .from(books)
        .where(
          and(
            eq(books.libraryId, body.libraryId),
            isNull(books.missingAt),
            isNull(books.trashedAt),
            body.onlyMissing ? isNull(books.rating) : undefined
          )
        )
        .orderBy(asc(books.title))
        .all()
        .map((b) => b.id);
    } else {
      targetBookIds = deps.db
        .select({ id: books.id })
        .from(books)
        .where(
          and(
            isNull(books.missingAt),
            isNull(books.trashedAt),
            body.onlyMissing ? isNull(books.rating) : undefined
          )
        )
        .orderBy(asc(books.title))
        .all()
        .map((b) => b.id);
    }

    if (targetBookIds.length === 0) {
      return c.json(
        {
          error: body.onlyMissing
            ? 'All active audiobooks already have ratings'
            : 'No active audiobooks found to refresh ratings for',
        },
        400
      );
    }

    const hardcoverToken = getUserHardcoverToken(deps.db, deps.config, c.get('auth').userId);

    if (body.seriesIds && body.seriesIds.length > 0) {
      const requestedSeriesIds = Array.from(new Set(body.seriesIds));
      const linkedRows = deps.db
        .select({ seriesId: bookSeries.seriesId })
        .from(bookSeries)
        .innerJoin(
          books,
          and(
            eq(bookSeries.bookId, books.id),
            isNull(books.missingAt),
            isNull(books.trashedAt),
            body.libraryId ? eq(books.libraryId, body.libraryId) : undefined
          )
        )
        .where(inArray(bookSeries.seriesId, requestedSeriesIds))
        .all();

      const activeSeriesIds = new Set(linkedRows.map((row) => row.seriesId));
      const targetSeriesIds =
        activeSeriesIds.size > 0
          ? deps.db
              .select({ id: series.id })
              .from(series)
              .where(inArray(series.id, Array.from(activeSeriesIds)))
              .orderBy(asc(series.nameLower))
              .all()
              .map((row) => row.id)
          : [];

      if (targetSeriesIds.length > 0) {
        const updatedRatingBookIds = new Set<string>();
        const seriesJob = deps.batchJobs.startBatchCheckSeriesAudible(targetSeriesIds, {
          region: body.region,
          updateOwnedRatings: true,
          onlyMissingRatings: body.onlyMissing,
          updatedRatingBookIds,
        });

        void deps.batchJobs
          .waitForJob(seriesJob.jobId)
          .then((finalSeriesJob) => {
            if (!finalSeriesJob || finalSeriesJob.status !== 'completed') return;
            const remainingBookIds = targetBookIds.filter((id) => !updatedRatingBookIds.has(id));
            if (remainingBookIds.length === 0) return;
            deps.batchJobs.startBatchRefreshRatings(remainingBookIds, {
              region: body.region,
              onlyMissing: body.onlyMissing,
              hardcoverToken,
              scopeLabel: body.scopeLabel,
            });
          })
          .catch(() => {});

        return c.json(seriesJob, 202);
      }
    }

    const job = deps.batchJobs.startBatchRefreshRatings(targetBookIds, {
      region: body.region,
      onlyMissing: body.onlyMissing,
      hardcoverToken,
      scopeLabel: body.scopeLabel,
    });
    return c.json(job, 202);
  });

  // 7. Batch Convert info & job start (Admin only)
  router.use('/convert-info', requireAdmin);
  router.openapi(batchConvertInfoRoute, (c) => {
    const { bookIds } = c.req.valid('json');
    const items = getBatchConvertSourceInfo(deps.db, bookIds);
    return c.json({ items }, 200);
  });

  router.use('/convert', requireAdmin);
  router.openapi(batchConvertRoute, (c) => {
    const auth = c.get('auth');
    const body = c.req.valid('json');
    const validBitrates =
      body.format === 'm4b' ? ['auto', '64k', '96k', '128k'] : ['auto', '32k', '48k', '64k'];
    const bitrate =
      body.bitrate && validBitrates.includes(body.bitrate)
        ? body.bitrate
        : body.format === 'm4b'
          ? 'auto'
          : '48k';

    let perBookOptions:
      | Record<
          string,
          { bitrate?: 'auto' | '32k' | '48k' | '64k' | '96k' | '128k'; mono?: boolean }
        >
      | undefined;
    if (body.perBookOptions) {
      const parsed: Record<
        string,
        { bitrate?: 'auto' | '32k' | '48k' | '64k' | '96k' | '128k'; mono?: boolean }
      > = {};
      for (const [bookId, opt] of Object.entries(body.perBookOptions)) {
        const entry: {
          bitrate?: 'auto' | '32k' | '48k' | '64k' | '96k' | '128k';
          mono?: boolean;
        } = {};
        if (opt.bitrate && validBitrates.includes(opt.bitrate)) {
          entry.bitrate = opt.bitrate;
        }
        if (typeof opt.mono === 'boolean' && body.format === 'opus') {
          entry.mono = opt.mono;
        }
        if (entry.bitrate !== undefined || entry.mono !== undefined) {
          parsed[bookId] = entry;
        }
      }
      if (Object.keys(parsed).length > 0) {
        perBookOptions = parsed;
      }
    }

    try {
      const job = deps.batchJobs.startBatchConvert(body.bookIds, {
        format: body.format,
        bitrate,
        mono: Boolean(body.mono && body.format === 'opus'),
        perBookOptions,
        sourceVersionId: body.sourceVersionId,
        originalHandling: body.originalHandling,
        actor: { userId: auth.userId, username: auth.username },
      });
      return c.json(job, 202);
    } catch (err) {
      if (err instanceof BatchJobConflictError) {
        return c.json({ error: err.message }, 409);
      }
      throw err;
    }
  });

  router.openapi(listBatchJobsRoute, (c) => {
    const auth = c.get('auth');
    const { limit, offset, status, kind } = c.req.valid('query');
    const fetchMax = limit !== undefined ? Math.min(200, (offset ?? 0) + limit + 25) : 25;
    const all = deps.batchJobs.listJobs({ maxResults: fetchMax });
    const dismissedJobIds = deps.batchJobs.getDismissedJobIds(auth.userId);
    const dismissedSet = new Set(dismissedJobIds);
    const visible = all.filter((j) => {
      const allowed = j.ownerUserId ? j.ownerUserId === auth.userId : auth.role === 'admin';
      if (!allowed) return false;
      if (status && j.status !== status) return false;
      if (kind && j.kind !== kind) return false;
      const isVisibleAlways =
        j.status === 'queued' ||
        j.status === 'running' ||
        j.status === 'pausing' ||
        j.status === 'paused' ||
        j.status === 'cancelling';
      if (!isVisibleAlways && dismissedSet.has(j.jobId)) return false;
      return true;
    });
    const total = visible.length;
    const start = offset ?? 0;
    const items = limit !== undefined ? visible.slice(start, start + limit) : visible.slice(start);
    return c.json({ items, dismissedJobIds, total }, 200);
  });

  router.openapi(dismissFinishedBatchJobsRoute, (c) => {
    const auth = c.get('auth');
    const body = c.req.valid('json');
    const dismissedJobIds = deps.batchJobs.dismissFinishedJobs(
      auth.userId,
      auth.role === 'admin',
      body?.jobIds
    );
    if (dismissedJobIds.length > 0) {
      deps.events.emitBatchJobsDismissed(auth.userId, auth.sessionId, dismissedJobIds);
    }
    return c.json({ dismissedJobIds }, 200);
  });

  router.openapi(dismissBatchJobRoute, (c) => {
    const auth = c.get('auth');
    const { jobId } = c.req.valid('param');
    const existing = deps.batchJobs.getJob(jobId);
    if (existing) {
      const allowed = existing.ownerUserId
        ? existing.ownerUserId === auth.userId
        : auth.role === 'admin';
      if (!allowed) {
        return c.json({ error: 'Forbidden' }, 403);
      }
    }
    const outcome = deps.batchJobs.dismissJob(auth.userId, jobId);
    if (outcome === 'running') {
      return c.json({ error: 'Cannot dismiss a running batch job' }, 409);
    }
    deps.events.emitBatchJobsDismissed(auth.userId, auth.sessionId, [jobId]);
    return c.json({ dismissed: true as const, jobId }, 200);
  });

  router.openapi(getBatchJobRoute, (c) => {
    const auth = c.get('auth');
    const { jobId } = c.req.valid('param');
    const job = deps.batchJobs.getJob(jobId);
    if (!job) {
      if (auth.role !== 'admin') {
        return c.json({ error: 'Admin access required' }, 403);
      }
      return c.json({ error: 'Batch job not found' }, 404);
    }
    const allowed = job.ownerUserId ? job.ownerUserId === auth.userId : auth.role === 'admin';
    if (!allowed) {
      return c.json({ error: 'Forbidden' }, 403);
    }
    return c.json(job, 200);
  });

  router.openapi(cancelBatchJobRoute, async (c) => {
    const auth = c.get('auth');
    const { jobId } = c.req.valid('param');
    const existing = deps.batchJobs.getJob(jobId);
    if (!existing) {
      if (auth.role !== 'admin') {
        return c.json({ error: 'Admin access required' }, 403);
      }
      return c.json({ error: 'Batch job not found' }, 404);
    }
    const allowed = existing.ownerUserId
      ? existing.ownerUserId === auth.userId
      : auth.role === 'admin';
    if (!allowed) {
      return c.json({ error: 'Forbidden' }, 403);
    }
    const result = await deps.batchJobs.cancelJob(jobId);
    if (result.outcome === 'not_found') {
      return c.json({ error: 'Batch job not found' }, 404);
    }
    if (result.outcome === 'not_running') {
      return c.json(
        {
          error: 'Batch job is not currently running',
          job: result.job,
        },
        409
      );
    }
    if (result.outcome === 'cancelling') {
      return c.json(result.job, 202);
    }
    return c.json(result.job, 200);
  });

  router.openapi(pauseBatchJobRoute, async (c) => {
    const auth = c.get('auth');
    const { jobId } = c.req.valid('param');
    const existing = deps.batchJobs.getJob(jobId);
    if (!existing) {
      if (auth.role !== 'admin') {
        return c.json({ error: 'Admin access required' }, 403);
      }
      return c.json({ error: 'Batch job not found' }, 404);
    }
    const allowed = existing.ownerUserId
      ? existing.ownerUserId === auth.userId
      : auth.role === 'admin';
    if (!allowed) {
      return c.json({ error: 'Forbidden' }, 403);
    }

    const result = await deps.batchJobs.pauseJob(jobId);
    if (result.outcome === 'not_found') {
      return c.json({ error: 'Batch job not found' }, 404);
    }
    if (result.outcome === 'not_pausable') {
      return c.json({ error: 'This batch job does not support pausing', job: result.job }, 409);
    }
    if (result.outcome === 'not_running') {
      return c.json(
        { error: 'Batch job is not currently running or queued', job: result.job },
        409
      );
    }
    if (result.outcome === 'pausing') {
      return c.json(result.job, 202);
    }
    return c.json(result.job, 200);
  });

  router.openapi(resumeBatchJobRoute, (c) => {
    const auth = c.get('auth');
    const { jobId } = c.req.valid('param');
    const existing = deps.batchJobs.getJob(jobId);
    if (!existing) {
      if (auth.role !== 'admin') {
        return c.json({ error: 'Admin access required' }, 403);
      }
      return c.json({ error: 'Batch job not found' }, 404);
    }
    const allowed = existing.ownerUserId
      ? existing.ownerUserId === auth.userId
      : auth.role === 'admin';
    if (!allowed) {
      return c.json({ error: 'Forbidden' }, 403);
    }

    const result = deps.batchJobs.resumeJob(jobId, {
      actorUserId: auth.userId,
      actorUsername: auth.username,
      hardcoverSync: deps.hardcoverSync,
    });
    if (result.outcome === 'not_found') {
      return c.json({ error: 'Batch job not found' }, 404);
    }
    if (result.outcome === 'not_paused') {
      return c.json({ error: 'Batch job is not currently paused', job: result.job }, 409);
    }
    if (result.outcome === 'failed') {
      return c.json(
        { error: result.job.error ?? 'Unable to resume batch job', job: result.job },
        409
      );
    }
    return c.json(result.job, 200);
  });

  router.openapi(retryBatchJobRoute, (c) => {
    const auth = c.get('auth');
    const { jobId } = c.req.valid('param');
    const existing = deps.batchJobs.getJob(jobId);
    if (!existing) {
      if (auth.role !== 'admin') {
        return c.json({ error: 'Admin access required' }, 403);
      }
      return c.json({ error: 'Batch job not found' }, 404);
    }
    const allowed = existing.ownerUserId
      ? existing.ownerUserId === auth.userId
      : auth.role === 'admin';
    if (!allowed) {
      return c.json({ error: 'Forbidden' }, 403);
    }

    const result = deps.batchJobs.retryJob(jobId, {
      actorUserId: auth.userId,
      actorUsername: auth.username,
      hardcoverSync: deps.hardcoverSync,
    });
    if (result.outcome === 'not_found') {
      return c.json({ error: 'Batch job not found' }, 404);
    }
    if (result.outcome === 'not_retryable') {
      return c.json({ error: result.reason, job: result.job }, 409);
    }

    // Auto-dismiss the old failed/cancelled job card for the requesting user (synced across devices)
    const dismissOutcome = deps.batchJobs.dismissJob(auth.userId, jobId);
    if (dismissOutcome === 'dismissed') {
      deps.events.emitBatchJobsDismissed(auth.userId, auth.sessionId, [jobId]);
    }
    return c.json(result.job, 202);
  });

  router.openapi(getAudioIdentifyJobResultRoute, (c) => {
    if (c.get('auth').role !== 'admin') {
      return c.json({ error: 'Admin privileges required' }, 403);
    }
    const { jobId } = c.req.valid('param');
    const entry = deps.batchJobs.getAudioIdentifyResult(jobId);
    if (!entry) {
      return c.json({ error: 'Audio identification result not found' }, 404);
    }
    return c.json(entry.result, 200);
  });
}

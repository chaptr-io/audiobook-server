import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { books, chapters, tracks } from '../db/schema';
import { AUDIBLE_REGIONS, type AudibleRegion, fetchAudibleChapters } from '../lib/audible';
import {
  type MappedTrackChapter,
  mapBookChaptersToTracks,
  parsePlainTextChapters,
} from '../lib/chapters';
import { generateId } from '../lib/crypto';
import { parseCueSheet } from '../lib/cue';
import { resolvePathInsideRoot } from '../lib/path-safety';
import { getWriteSidecarMetadata } from '../lib/app-settings';
import { resolveSidecarMetadataPath, writeSidecarChaptersAsync } from '../lib/sidecar';
import { safeClientError } from '../lib/error-response';
import { requireAdmin } from '../middleware/auth';
import { tolerateOptionalJsonBody } from '../middleware/optional-json-body';
import { recordActivity } from '../services/activity-log';
import {
  chaptersSnapshotsEqual,
  recordBookHistory,
  snapshotBookChapters,
} from '../services/book-history';
import { listBookVersions, pickBookVersion } from '../services/book-versions';
import { getBookRootDir, getTrackRootDir } from '../services/libraries';
import type { AppDependencies, HonoEnv } from '../types';
import { BatchJobSchema, ErrorSchema } from './schemas';

const ChapterInputSchema = z.object({
  title: z.string().max(500),
  startSec: z.number().min(0),
  endSec: z.number().min(0).optional(),
});

const BookChapterOutputSchema = z.object({
  id: z.string(),
  trackId: z.string(),
  chapterIndex: z.number().int(),
  title: z.string(),
  startSec: z.number(),
  endSec: z.number(),
});

const PreviewChapterSchema = z.object({
  title: z.string(),
  startSec: z.number(),
  endSec: z.number(),
});

const updateChaptersRoute = createRoute({
  method: 'put',
  path: '/{id}/chapters',
  tags: ['Books'],
  summary: 'Replace a book’s chapters and persist them to the metadata.json sidecar (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({ id: z.string().uuid() }),
    body: {
      required: true,
      content: {
        'application/json': {
          schema: z.object({
            chapters: z.array(ChapterInputSchema).max(5000),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Updated chapters',
      content: {
        'application/json': {
          schema: z.object({
            chapters: z.array(BookChapterOutputSchema),
            sidecarUpdated: z.boolean(),
          }),
        },
      },
    },
    400: {
      description: 'Invalid request',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const detectSilenceRoute = createRoute({
  method: 'post',
  path: '/{id}/chapters/detect-silence',
  tags: ['Books'],
  summary: 'Run FFmpeg silencedetect on a book’s audio to propose chapter splits (admin only)',
  security: [{ BearerAuth: [] }],
  middleware: [tolerateOptionalJsonBody] as const,
  request: {
    params: z.object({ id: z.string().uuid() }),
    body: {
      required: false,
      content: {
        'application/json': {
          schema: z.object({
            noiseDb: z.number().min(-80).max(-5).optional().default(-35),
            minSilenceSec: z.number().min(0.2).max(30).optional().default(2.0),
            minChapterSec: z.number().min(1).max(7200).optional().default(120),
          }),
        },
      },
    },
  },
  responses: {
    202: {
      description: 'Silence detection background job started',
      content: {
        'application/json': {
          schema: BatchJobSchema,
        },
      },
    },
    400: {
      description: 'Book has no tracks',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getLatestDetectSilenceRoute = createRoute({
  method: 'get',
  path: '/{id}/chapters/detect-silence/latest',
  tags: ['Books'],
  summary:
    'Fetch active silence detection job or latest completed chapter candidates for a book (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
  },
  responses: {
    200: {
      description: 'Active job, latest detected chapter candidates, or none',
      content: {
        'application/json': {
          schema: z.discriminatedUnion('status', [
            z.object({ status: z.literal('none') }),
            z.object({ status: z.literal('running'), job: BatchJobSchema }),
            z.object({
              status: z.literal('completed'),
              jobId: z.string(),
              chapters: z.array(PreviewChapterSchema),
              silenceCount: z.number().int(),
              durationSec: z.number(),
            }),
          ]),
        },
      },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getDetectSilenceResultRoute = createRoute({
  method: 'get',
  path: '/{id}/chapters/detect-silence/{jobId}',
  tags: ['Books'],
  summary: 'Fetch completed silence detection chapter candidates for a job (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
      jobId: z.string().min(1),
    }),
  },
  responses: {
    200: {
      description: 'Detected chapter candidates',
      content: {
        'application/json': {
          schema: z.object({
            chapters: z.array(PreviewChapterSchema),
            silenceCount: z.number().int(),
            durationSec: z.number(),
          }),
        },
      },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Result not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Job still running',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const fetchAudibleChaptersRoute = createRoute({
  method: 'get',
  path: '/{id}/chapters/audible',
  tags: ['Books'],
  summary:
    'Fetch official chapter markers from Audible/Audnexus using the book’s ASIN (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({ id: z.string().uuid() }),
    query: z.object({
      asin: z.string().optional(),
      region: z.enum(AUDIBLE_REGIONS).optional(),
    }),
  },
  responses: {
    200: {
      description: 'Audible chapter markers',
      content: {
        'application/json': {
          schema: z.object({
            asin: z.string(),
            region: z.string(),
            runtimeLengthSec: z.number(),
            chapters: z.array(PreviewChapterSchema),
          }),
        },
      },
    },
    400: { description: 'Missing ASIN', content: { 'application/json': { schema: ErrorSchema } } },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Book or chapters not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    502: {
      description: 'Upstream Audnexus error',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const parseChaptersRoute = createRoute({
  method: 'post',
  path: '/{id}/chapters/parse',
  tags: ['Books'],
  summary: 'Parse a .cue sheet or plain-text timestamp list into preview chapters (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({ id: z.string().uuid() }),
    body: {
      required: true,
      content: {
        'application/json': {
          schema: z.object({
            format: z.enum(['cue', 'text']),
            content: z.string().max(1_000_000),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Parsed preview chapters',
      content: {
        'application/json': {
          schema: z.object({
            chapters: z.array(PreviewChapterSchema),
          }),
        },
      },
    },
    400: { description: 'Parse failed', content: { 'application/json': { schema: ErrorSchema } } },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function registerBookChapterRoutes(
  router: OpenAPIHono<HonoEnv>,
  deps: AppDependencies
): void {
  router.use('/:id/chapters', requireAdmin);
  router.use('/:id/chapters', async (c, next) => {
    if (c.req.method !== 'PUT') {
      return next();
    }
    const lock = deps.batchJobs.tryAcquireSyncMutation({
      kind: 'chapter_edit',
      bookId: c.req.param('id'),
    });
    if (!lock.ok) {
      return c.json({ error: lock.reason }, 409);
    }
    try {
      await next();
    } finally {
      lock.release();
    }
  });
  router.use('/:id/chapters/*', requireAdmin);

  router.openapi(updateChaptersRoute, async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');

    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || book.missingAt !== null) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const allBookTracks = deps.db
      .select()
      .from(tracks)
      .where(and(eq(tracks.bookId, id), isNull(tracks.missingAt)))
      .orderBy(asc(tracks.trackIndex))
      .all();

    if (allBookTracks.length === 0) {
      return c.json({ error: 'Book has no active audio tracks' }, 400);
    }

    const activeVersions = listBookVersions(deps.db, id, { includeTrashed: false });
    const primaryVersion = pickBookVersion(activeVersions, {});
    const primaryVersionTracks = primaryVersion
      ? allBookTracks.filter((t) => t.versionId === primaryVersion.id)
      : [];
    const primaryTracks = primaryVersionTracks.length > 0 ? primaryVersionTracks : allBookTracks;

    const existingChapters = deps.db.select().from(chapters).where(eq(chapters.bookId, id)).all();
    const beforeChapters = snapshotBookChapters(primaryTracks, existingChapters);

    const { mapped: primaryMapped, normalizedBookChapters } = mapBookChaptersToTracks(
      body.chapters,
      primaryTracks.map((t) => ({ id: t.id, durationSec: t.durationSec }))
    );

    const altMapped: MappedTrackChapter[] = [];
    const activeAltTrackIds: string[] = [];
    if (primaryVersion) {
      for (const ver of activeVersions) {
        if (ver.id === primaryVersion.id) continue;
        const verTracks = allBookTracks.filter((t) => t.versionId === ver.id);
        if (verTracks.length === 0) continue;
        activeAltTrackIds.push(...verTracks.map((t) => t.id));
        const { mapped } = mapBookChaptersToTracks(
          body.chapters,
          verTracks.map((t) => ({ id: t.id, durationSec: t.durationSec }))
        );
        altMapped.push(...mapped);
      }
    }
    const replaceTrackIds = Array.from(
      new Set([...primaryTracks.map((t) => t.id), ...activeAltTrackIds])
    );

    const insertedRows: Array<{
      id: string;
      trackId: string;
      chapterIndex: number;
      title: string;
      startSec: number;
      endSec: number;
    }> = [];

    deps.db.transaction((tx) => {
      if (replaceTrackIds.length > 0) {
        tx.delete(chapters)
          .where(and(eq(chapters.bookId, id), inArray(chapters.trackId, replaceTrackIds)))
          .run();
      }
      for (const ch of primaryMapped) {
        const chId = generateId();
        tx.insert(chapters)
          .values({
            id: chId,
            bookId: id,
            trackId: ch.trackId,
            chapterIndex: ch.chapterIndex,
            title: ch.title,
            startSec: ch.startSec,
            endSec: ch.endSec,
          })
          .run();
        insertedRows.push({
          id: chId,
          trackId: ch.trackId,
          chapterIndex: ch.chapterIndex,
          title: ch.title,
          startSec: ch.startSec,
          endSec: ch.endSec,
        });
      }
      for (const ch of altMapped) {
        tx.insert(chapters)
          .values({
            id: generateId(),
            bookId: id,
            trackId: ch.trackId,
            chapterIndex: ch.chapterIndex,
            title: ch.title,
            startSec: ch.startSec,
            endSec: ch.endSec,
          })
          .run();
      }
      const nowIso = new Date().toISOString();
      tx.update(books)
        .set({ chaptersUpdatedAt: nowIso, updatedAt: nowIso })
        .where(eq(books.id, id))
        .run();
    });

    const bookRootDir = getBookRootDir(deps.db, deps.config, book);
    const sidecarPath = resolveSidecarMetadataPath(bookRootDir, book.relativePath);
    const sidecarUpdated =
      sidecarPath && getWriteSidecarMetadata(deps.db)
        ? await writeSidecarChaptersAsync(sidecarPath, normalizedBookChapters)
        : false;

    deps.batchJobs.clearSilenceDetectResultsForBook(id);

    const auth = c.get('auth');
    if (!chaptersSnapshotsEqual(beforeChapters, normalizedBookChapters)) {
      recordBookHistory(deps.db, {
        bookId: id,
        action: 'chapter_edit',
        source: 'manual',
        changes: [
          {
            field: 'chapters',
            before: beforeChapters,
            after: normalizedBookChapters,
            revertible: true,
          },
        ],
        actor: {
          userId: auth?.userId ?? null,
          username: auth?.username ?? null,
        },
      });
    }

    recordActivity(deps.db, {
      category: 'book',
      action: 'chapters_updated',
      status: 'completed',
      summary: `Updated chapters for "${book.title}" (${insertedRows.length} chapter${insertedRows.length === 1 ? '' : 's'}${sidecarUpdated ? ', synced metadata.json' : ''})`,
      targetType: 'book',
      targetId: book.id,
      targetLabel: book.title,
      actorUserId: auth?.userId ?? null,
      actorUsername: auth?.username ?? null,
      details: {
        author: book.author ?? undefined,
        chapterCount: insertedRows.length,
        previousChapterCount: beforeChapters.length,
        sidecarUpdated,
      },
    });

    deps.events.emitLibraryUpdated('book_updated', book.id);

    return c.json({ chapters: insertedRows, sidecarUpdated }, 200);
  });

  router.openapi(detectSilenceRoute, async (c) => {
    const { id } = c.req.valid('param');
    let noiseDb = -35;
    let minSilenceSec = 2.0;
    let minChapterSec = 120;
    const contentType = c.req.header('content-type') ?? '';
    if (contentType.includes('application/json')) {
      try {
        const parsed = c.req.valid('json');
        noiseDb = parsed.noiseDb;
        minSilenceSec = parsed.minSilenceSec;
        minChapterSec = parsed.minChapterSec;
      } catch {
        // use defaults
      }
    }

    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || book.missingAt !== null) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const allBookTracks = deps.db
      .select()
      .from(tracks)
      .where(and(eq(tracks.bookId, id), isNull(tracks.missingAt)))
      .orderBy(asc(tracks.trackIndex))
      .all();

    if (allBookTracks.length === 0) {
      return c.json({ error: 'Book has no active audio tracks' }, 400);
    }

    const activeVersions = listBookVersions(deps.db, id, { includeTrashed: false });
    const primaryVersion = pickBookVersion(activeVersions, {});
    const primaryVersionTracks = primaryVersion
      ? allBookTracks.filter((t) => t.versionId === primaryVersion.id)
      : [];
    const bookTracks = primaryVersionTracks.length > 0 ? primaryVersionTracks : allBookTracks;

    const trackInputs: Array<{ absPath: string; durationSec: number }> = [];
    for (const t of bookTracks) {
      const rootDir = getTrackRootDir(deps.db, deps.config, t);
      const safePath = resolvePathInsideRoot(rootDir, t.relativePath, { strict: true });
      if (!safePath) {
        return c.json({ error: 'Track path is outside the library root' }, 400);
      }
      trackInputs.push({
        absPath: safePath,
        durationSec: t.durationSec,
      });
    }

    const job = deps.batchJobs.startDetectSilenceJob(book.id, book.title, trackInputs, {
      noiseDb,
      minSilenceSec,
      minChapterSec,
    });
    return c.json(job, 202);
  });

  router.openapi(getLatestDetectSilenceRoute, async (c) => {
    const { id } = c.req.valid('param');
    const latest = deps.batchJobs.getLatestSilenceDetectForBook(id);
    if (!latest) {
      return c.json({ status: 'none' as const }, 200);
    }
    if (latest.status === 'running') {
      return c.json({ status: 'running' as const, job: latest.job }, 200);
    }
    return c.json(
      {
        status: 'completed' as const,
        jobId: latest.jobId,
        chapters: latest.result.chapters,
        silenceCount: latest.result.silenceCount,
        durationSec: latest.result.durationSec,
      },
      200
    );
  });

  router.openapi(getDetectSilenceResultRoute, async (c) => {
    const { id, jobId } = c.req.valid('param');
    const entry = deps.batchJobs.getSilenceDetectResult(jobId);
    if (entry && entry.bookId === id) {
      return c.json(entry.result, 200);
    }

    const job = deps.batchJobs.getJob(jobId);
    if (job && (job.status === 'running' || job.status === 'cancelling')) {
      return c.json({ error: 'Silence detection is still running' }, 409);
    }

    return c.json({ error: 'Silence detection result not found' }, 404);
  });

  router.openapi(fetchAudibleChaptersRoute, async (c) => {
    const { id } = c.req.valid('param');
    const query = c.req.valid('query');

    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || book.missingAt !== null) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const asin = (query.asin ?? book.asin ?? '').trim();
    if (!asin) {
      return c.json({ error: 'Book does not have an ASIN' }, 400);
    }

    const region: AudibleRegion = query.region ?? 'us';
    try {
      const result = await fetchAudibleChapters(asin, region);
      if (!result || result.chapters.length === 0) {
        return c.json({ error: `No Audible chapters found for ASIN ${asin}` }, 404);
      }
      return c.json(result, 200);
    } catch (err) {
      return c.json(
        {
          error: safeClientError(err, 'Failed to fetch Audible chapters', {
            logContext: 'book-chapters-audible',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        502
      );
    }
  });

  router.openapi(parseChaptersRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { format, content } = c.req.valid('json');

    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || book.missingAt !== null) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const totalDurationSec = book.durationSec ?? 0;

    if (format === 'text') {
      const parsed = parsePlainTextChapters(content, totalDurationSec);
      if (parsed.length === 0) {
        return c.json({ error: 'No valid timestamp lines found in text' }, 400);
      }
      return c.json({ chapters: parsed }, 200);
    }

    // CUE format
    const cueFiles = parseCueSheet(content);
    const flatTracks: Array<{ title: string; startSec: number }> = [];
    if (cueFiles.length > 1) {
      const allBookTracks = deps.db
        .select()
        .from(tracks)
        .where(and(eq(tracks.bookId, id), isNull(tracks.missingAt)))
        .orderBy(asc(tracks.trackIndex))
        .all();
      const activeVersions = listBookVersions(deps.db, id, { includeTrashed: false });
      const primaryVersion = pickBookVersion(activeVersions, {});
      const primaryVersionTracks = primaryVersion
        ? allBookTracks.filter((t) => t.versionId === primaryVersion.id)
        : [];
      const primaryTracks = primaryVersionTracks.length > 0 ? primaryVersionTracks : allBookTracks;

      const tracksWithOffset: Array<{
        filename: string;
        stemLower: string;
        baseLower: string;
        offsetSec: number;
      }> = [];
      let runningOffset = 0;
      for (const t of primaryTracks) {
        const fname = t.filename || '';
        const baseLower = fname.replace(/\\/g, '/').split('/').pop()!.toLowerCase();
        const dotIdx = baseLower.lastIndexOf('.');
        const stemLower = dotIdx > 0 ? baseLower.slice(0, dotIdx) : baseLower;
        tracksWithOffset.push({ filename: fname, stemLower, baseLower, offsetSec: runningOffset });
        runningOffset += Math.max(0, t.durationSec || 0);
      }

      for (let fIdx = 0; fIdx < cueFiles.length; fIdx++) {
        const f = cueFiles[fIdx]!;
        const refBaseLower = f.filename.replace(/\\/g, '/').split('/').pop()!.toLowerCase();
        const refDotIdx = refBaseLower.lastIndexOf('.');
        const refStemLower = refDotIdx > 0 ? refBaseLower.slice(0, refDotIdx) : refBaseLower;
        const matched =
          tracksWithOffset.find((t) => t.baseLower === refBaseLower) ??
          tracksWithOffset.find((t) => t.stemLower === refStemLower) ??
          tracksWithOffset[fIdx] ??
          null;
        const offsetSec = matched?.offsetSec ?? 0;
        for (const t of f.tracks) {
          flatTracks.push({ title: t.title, startSec: Math.max(0, offsetSec + t.startSec) });
        }
      }
    } else {
      for (const f of cueFiles) {
        for (const t of f.tracks) {
          flatTracks.push({ title: t.title, startSec: t.startSec });
        }
      }
    }
    if (flatTracks.length === 0) {
      return c.json({ error: 'No valid tracks found in CUE sheet' }, 400);
    }
    flatTracks.sort((a, b) => a.startSec - b.startSec);
    const parsed = flatTracks.map((ch, idx) => {
      const nextStart =
        idx + 1 < flatTracks.length
          ? flatTracks[idx + 1]!.startSec
          : Math.max(ch.startSec, totalDurationSec);
      return {
        title: ch.title,
        startSec: ch.startSec,
        endSec: Math.max(ch.startSec, nextStart),
      };
    });
    return c.json({ chapters: parsed }, 200);
  });
}

import { existsSync } from 'node:fs';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { books, tracks } from '../../db/schema';
import { getAudioIdentifyResolvedConfig } from '../../lib/app-settings';
import { isRealPathInsideAnyRoot, resolvePathInsideRoot } from '../../lib/path-safety';
import { requireAdmin } from '../../middleware/auth';
import { getNonPrimaryVersionIds } from '../../services/book-versions';
import { loadLibraryFolderRootMap, resolveTrackRootDirFromMap } from '../../services/libraries';
import { syncBookSidecars } from '../../services/sidecar-sync';
import type { AppDependencies, HonoEnv } from '../../types';
import { BatchJobSchema, ErrorSchema } from '../schemas';

const startIdentifyBookAudioRoute = createRoute({
  method: 'post',
  path: '/{id}/identify-audio/start',
  tags: ['Books'],
  summary:
    'Start a background job to identify book metadata from intro/outro audio clips with live progress (admin only)',
  security: [{ BearerAuth: [] }],
  middleware: [requireAdmin] as const,
  request: {
    params: z.object({ id: z.string().uuid() }),
  },
  responses: {
    202: {
      description: 'Audio identification job started',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    400: {
      description: 'Audio identification not enabled or invalid book audio',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function registerBookMatchIdentifyRoutes(
  router: OpenAPIHono<HonoEnv>,
  deps: AppDependencies
) {
  router.openapi(startIdentifyBookAudioRoute, async (c) => {
    const { id } = c.req.valid('param');
    const audioSettings = getAudioIdentifyResolvedConfig(deps.db, deps.config);
    if (!audioSettings.enabled || !audioSettings.configured) {
      return c.json(
        {
          error:
            'Audio intro identification is not enabled or configured. Configure it in Admin → Integrations.',
        },
        400
      );
    }

    const book = deps.db
      .select()
      .from(books)
      .where(and(eq(books.id, id), isNull(books.trashedAt)))
      .get();
    if (!book) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const folderRootMap = loadLibraryFolderRootMap(deps.db);
    const bookFolderIdByBookId = new Map<string, string | null>([[book.id, book.folderId]]);
    const nonPrimaryVersionIds = getNonPrimaryVersionIds(deps.db);
    const bookTracks = deps.db
      .select()
      .from(tracks)
      .where(and(eq(tracks.bookId, book.id), isNull(tracks.missingAt)))
      .orderBy(asc(tracks.trackIndex), asc(tracks.discNumber), asc(tracks.trackNumber))
      .all()
      .filter((tr) => !tr.versionId || !nonPrimaryVersionIds.has(tr.versionId));

    const safePaths: string[] = [];
    for (const tr of bookTracks) {
      const trackRoot = resolveTrackRootDirFromMap(
        folderRootMap,
        bookFolderIdByBookId,
        deps.config,
        tr
      );
      const resolved = resolvePathInsideRoot(trackRoot, tr.relativePath);
      if (resolved && existsSync(resolved) && isRealPathInsideAnyRoot([trackRoot], resolved)) {
        safePaths.push(resolved);
      }
    }

    if (safePaths.length === 0) {
      return c.json({ error: 'No readable audio tracks found for this book' }, 400);
    }

    const job = deps.batchJobs.startIdentifyAudioJob({
      targetId: book.id,
      bookId: book.id,
      title: book.title,
      trackPaths: [safePaths[0]!, safePaths[safePaths.length - 1]!],
      totalDurationSec: book.durationSec > 0 ? book.durationSec : null,
      settings: audioSettings,
      onTranscriptSaved: async () => {
        await syncBookSidecars(deps, [book.id]);
      },
    });
    return c.json(job, 202);
  });
}

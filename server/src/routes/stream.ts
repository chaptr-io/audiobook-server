import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { eq, sql } from 'drizzle-orm';
import type { Context } from 'hono';
import { books, bookVersions, libraryFolders, tracks } from '../db/schema';
import { canAccessBook, canUserDownload } from '../lib/permissions';
import { serveAudioFile } from '../lib/range';
import { createAuthMiddleware } from '../middleware/auth';
import type { AppDependencies, HonoEnv } from '../types';
import { ErrorSchema } from './schemas';

const trackIdParams = z.object({
  id: z.string().uuid(),
});

const streamResponses = {
  200: { description: 'Full audio stream' },
  206: { description: 'Partial audio stream (Range request)' },
  304: { description: 'Not Modified' },
  401: {
    description: 'Unauthorized',
    content: { 'application/json': { schema: ErrorSchema } },
  },
  403: {
    description: 'Forbidden',
    content: { 'application/json': { schema: ErrorSchema } },
  },
  404: {
    description: 'Track not found',
    content: { 'application/json': { schema: ErrorSchema } },
  },
  416: { description: 'Range Not Satisfiable' },
};

const streamGetRoute = createRoute({
  method: 'get',
  path: '/{id}/stream',
  tags: ['Streaming'],
  summary: 'Stream a track with HTTP 206 Partial Content Range support',
  security: [{ BearerAuth: [] }],
  request: { params: trackIdParams },
  responses: streamResponses,
});

const streamHeadRoute = createRoute({
  method: 'head',
  path: '/{id}/stream',
  tags: ['Streaming'],
  summary: 'Probe track headers (Content-Length, Accept-Ranges, ETag, Content-Type)',
  security: [{ BearerAuth: [] }],
  request: { params: trackIdParams },
  responses: streamResponses,
});

const downloadGetRoute = createRoute({
  method: 'get',
  path: '/{id}/download',
  tags: ['Streaming'],
  summary: 'Download a track (Range-capable for resumable mobile downloads)',
  security: [{ BearerAuth: [] }],
  request: { params: trackIdParams },
  responses: streamResponses,
});

const downloadHeadRoute = createRoute({
  method: 'head',
  path: '/{id}/download',
  tags: ['Streaming'],
  summary: 'Probe track download headers',
  security: [{ BearerAuth: [] }],
  request: { params: trackIdParams },
  responses: streamResponses,
});

import { isRealPathInsideAnyRoot, resolvePathInsideRoot } from '../lib/path-safety';

function resolveTrackPath(audiobooksDir: string, relativePath: string): string | null {
  const filePath = resolvePathInsideRoot(audiobooksDir, relativePath);
  if (!filePath || !isRealPathInsideAnyRoot([audiobooksDir], filePath)) {
    return null;
  }
  return filePath;
}

export function createStreamRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();
  const requireAuth = createAuthMiddleware(deps);

  router.use('*', requireAuth);

  async function handleTrackMedia(c: Context<HonoEnv>, id: string, download: boolean) {
    const auth = c.get('auth');
    const row = deps.db
      .select({
        track: tracks,
        versionTrashedAt: bookVersions.trashedAt,
        folderFullPath: libraryFolders.fullPath,
        book: {
          libraryId: books.libraryId,
          explicit: books.explicit,
          missingAt: books.missingAt,
          trashedAt: books.trashedAt,
          trashedFilesMoved: books.trashedFilesMoved,
        },
      })
      .from(tracks)
      .innerJoin(books, eq(tracks.bookId, books.id))
      .leftJoin(bookVersions, eq(tracks.versionId, bookVersions.id))
      .leftJoin(
        libraryFolders,
        sql`${libraryFolders.id} = COALESCE(${tracks.folderId}, ${books.folderId})`
      )
      .where(eq(tracks.id, id))
      .get();

    const isAdminRecycledTrack =
      row !== undefined &&
      auth.role === 'admin' &&
      ((row.book.trashedAt !== null && row.book.trashedFilesMoved) ||
        row.versionTrashedAt !== null);

    if (
      !row ||
      !canAccessBook(auth, row.book) ||
      (row.track.missingAt !== null && !isAdminRecycledTrack) ||
      (row.versionTrashedAt !== null && auth.role !== 'admin')
    ) {
      return c.json({ error: 'Track not found' }, 404);
    }

    if (download && !canUserDownload(auth)) {
      return c.json({ error: 'Download permission required' }, 403);
    }

    const track = row.track;
    const trackRootDir = row.folderFullPath || deps.config.AUDIOBOOKS_DIR;
    const filePath = resolveTrackPath(trackRootDir, track.relativePath);
    if (!filePath) {
      return c.json({ error: 'Invalid track path' }, 404);
    }

    const etag = `"${track.fingerprint.slice(0, 16)}-${track.sizeBytes}"`;
    return serveAudioFile(c, {
      filePath,
      mimeType: track.mimeType,
      etag,
      lastModifiedMs: track.mtimeMs,
      filename: track.filename,
      download,
    });
  }

  router.openapi(streamGetRoute, async (c) => {
    const { id } = c.req.valid('param');
    return handleTrackMedia(c, id, false);
  });

  router.openapi(streamHeadRoute, async (c) => {
    const { id } = c.req.valid('param');
    return handleTrackMedia(c, id, false);
  });

  router.openapi(downloadGetRoute, async (c) => {
    const { id } = c.req.valid('param');
    return handleTrackMedia(c, id, true);
  });

  router.openapi(downloadHeadRoute, async (c) => {
    const { id } = c.req.valid('param');
    return handleTrackMedia(c, id, true);
  });

  return router;
}

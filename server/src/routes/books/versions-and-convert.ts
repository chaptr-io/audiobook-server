import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import { books } from '../../db/schema';
import { safeClientError } from '../../lib/error-response';
import { canAccessBook } from '../../lib/permissions';
import { requireAdmin } from '../../middleware/auth';
import { generateConvertPreview, getConvertSourceInfo } from '../../services/audio-converter';
import {
  listBookVersions,
  promoteVersionToPrimary,
  purgeBookVersion,
  restoreBookVersion,
  trashBookVersion,
} from '../../services/book-versions';
import type { AppDependencies, HonoEnv } from '../../types';
import {
  BookVersionIdSchema,
  BookVersionSchema,
  ConvertSourceInfoSchema,
  ErrorSchema,
} from '../schemas';

export function registerBookVersionAndConvertRoutes(
  router: OpenAPIHono<HonoEnv>,
  deps: AppDependencies
): void {
  const getConvertInfoRoute = createRoute({
    method: 'get',
    path: '/{id}/convert-info',
    tags: ['Books'],
    summary: 'Inspect audio conversion source info for a book (admin only)',
    security: [{ BearerAuth: [] }],
    middleware: [requireAdmin] as const,
    request: {
      params: z.object({ id: z.string().uuid() }),
      query: z.object({ versionId: BookVersionIdSchema.optional() }),
    },
    responses: {
      200: {
        description: 'Conversion source info',
        content: { 'application/json': { schema: ConvertSourceInfoSchema } },
      },
      400: {
        description: 'Book has no audio tracks to convert',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      404: {
        description: 'Book not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      500: {
        description: 'Failed to inspect conversion source',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(getConvertInfoRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { versionId } = c.req.valid('query');
    try {
      const info = await getConvertSourceInfo(deps.db, id, c.req.raw.signal, versionId);
      return c.json(info, 200);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('Book not found')) {
        return c.json({ error: 'Book not found' }, 404);
      }
      if (msg.includes('no audio versions') || msg.includes('no audio tracks')) {
        return c.json({ error: 'Book has no audio tracks to convert' }, 400);
      }
      return c.json(
        {
          error: safeClientError(err, 'Failed to inspect conversion source info', {
            logContext: 'book-convert-info',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        500
      );
    }
  });

  const ConvertPreviewBodySchema = z.object({
    format: z.enum(['m4b', 'opus']),
    bitrate: z.enum(['auto', '32k', '48k', '64k', '96k', '128k']).optional(),
    mono: z.boolean().optional(),
    sourceVersionId: BookVersionIdSchema.optional(),
  });

  const convertPreviewRoute = createRoute({
    method: 'post',
    path: '/{id}/convert-preview',
    tags: ['Books'],
    summary: 'Generate a short converted audio preview clip (admin only)',
    security: [{ BearerAuth: [] }],
    middleware: [requireAdmin] as const,
    request: {
      params: z.object({ id: z.string().uuid() }),
      body: {
        required: true,
        content: { 'application/json': { schema: ConvertPreviewBodySchema } },
      },
    },
    responses: {
      200: { description: 'Preview audio stream' },
      400: {
        description: 'Invalid request',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      404: {
        description: 'Book not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      500: {
        description: 'Preview generation failed',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(convertPreviewRoute, async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');

    const validBitrates =
      body.format === 'm4b' ? ['auto', '64k', '96k', '128k'] : ['auto', '32k', '48k', '64k'];
    const bitrate =
      body.bitrate && validBitrates.includes(body.bitrate)
        ? body.bitrate
        : body.format === 'm4b'
          ? 'auto'
          : '48k';

    const previewSignal = AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(45_000)]);
    try {
      const preview = await generateConvertPreview(deps.db, id, {
        format: body.format,
        bitrate,
        mono: Boolean(body.mono && body.format === 'opus'),
        sourceVersionId: body.sourceVersionId,
        signal: previewSignal,
      });
      return new Response(new Uint8Array(preview.audioBuffer), {
        status: 200,
        headers: {
          'Content-Type': preview.mimeType,
          'Content-Length': String(preview.previewBytes),
          'Cache-Control': 'no-store',
          'X-Preview-Start-Sec': String(preview.startOffsetSec),
          'X-Preview-Track-Id': preview.trackId,
          'X-Preview-Track-Offset-Sec': String(preview.trackOffsetSec),
          'X-Preview-Duration-Sec': String(preview.previewDurationSec),
          'X-Original-Total-Bytes': String(preview.originalTotalBytes),
          'X-Estimated-Total-Bytes': String(preview.estimatedTotalBytes),
          'X-Estimated-Savings-Bytes': String(preview.estimatedSavingsBytes),
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('Book not found')) {
        return c.json({ error: 'Book not found' }, 404);
      }
      if (msg.includes('no audio versions') || msg.includes('no audio tracks')) {
        return c.json({ error: 'Book has no audio tracks to convert' }, 400);
      }
      return c.json(
        {
          error: safeClientError(err, 'Failed to generate conversion preview', {
            logContext: 'book-convert-preview',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        500
      );
    }
  });

  const listBookVersionsRoute = createRoute({
    method: 'get',
    path: '/{id}/versions',
    tags: ['Books'],
    summary: 'List audio versions for a book',
    security: [{ BearerAuth: [] }],
    request: { params: z.object({ id: z.string().uuid() }) },
    responses: {
      200: {
        description: 'Book versions',
        content: {
          'application/json': { schema: z.object({ versions: z.array(BookVersionSchema) }) },
        },
      },
      404: {
        description: 'Book not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(listBookVersionsRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const isAdmin = auth.role === 'admin';
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || !canAccessBook(auth, book)) {
      return c.json({ error: 'Book not found' }, 404);
    }
    const versions = listBookVersions(deps.db, id, { includeTrashed: isAdmin });
    return c.json({ versions }, 200);
  });

  const versionParamsSchema = z.object({
    id: z.string().uuid(),
    versionId: BookVersionIdSchema,
  });

  const acquireVersionMutationLock = (bookId: string, kind: string) => {
    const bookRow = deps.db
      .select({ libraryId: books.libraryId })
      .from(books)
      .where(eq(books.id, bookId))
      .get();
    return deps.batchJobs.tryAcquireSyncMutation({
      kind,
      bookId,
      libraryId: bookRow?.libraryId ?? null,
    });
  };

  const promoteVersionRoute = createRoute({
    method: 'post',
    path: '/{id}/versions/{versionId}/promote',
    tags: ['Books'],
    summary: 'Promote an audio version to primary (admin only)',
    security: [{ BearerAuth: [] }],
    middleware: [requireAdmin] as const,
    request: { params: versionParamsSchema },
    responses: {
      200: {
        description: 'Version promoted',
        content: { 'application/json': { schema: z.object({ version: BookVersionSchema }) } },
      },
      400: {
        description: 'Promote failed',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      409: {
        description: 'Conflicting operation in progress',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(promoteVersionRoute, async (c) => {
    const auth = c.get('auth');
    const { id, versionId } = c.req.valid('param');
    const lock = acquireVersionMutationLock(id, 'version_promote');
    if (!lock.ok) return c.json({ error: lock.reason }, 409);
    try {
      const version = await promoteVersionToPrimary(deps.db, id, versionId, {
        userId: auth.userId,
        username: auth.username,
      });
      deps.events.emitLibraryUpdated('book_updated', id);
      return c.json({ version }, 200);
    } catch (err) {
      return c.json(
        {
          error: safeClientError(err, 'Promote failed', {
            logContext: 'book-version-promote',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        400
      );
    } finally {
      lock.release();
    }
  });

  const deleteVersionRoute = createRoute({
    method: 'delete',
    path: '/{id}/versions/{versionId}',
    tags: ['Books'],
    summary: 'Move a book audio version to the recycle bin (admin only)',
    security: [{ BearerAuth: [] }],
    middleware: [requireAdmin] as const,
    request: { params: versionParamsSchema },
    responses: {
      200: {
        description: 'Version moved to recycle bin',
        content: { 'application/json': { schema: z.object({ version: BookVersionSchema }) } },
      },
      400: {
        description: 'Delete failed',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      409: {
        description: 'Conflicting operation in progress',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(deleteVersionRoute, async (c) => {
    const auth = c.get('auth');
    const { id, versionId } = c.req.valid('param');
    const lock = acquireVersionMutationLock(id, 'version_delete');
    if (!lock.ok) return c.json({ error: lock.reason }, 409);
    try {
      const version = await trashBookVersion(deps.db, id, versionId, {
        userId: auth.userId,
        username: auth.username,
      });
      deps.events.emitLibraryUpdated('book_updated', id);
      return c.json({ version }, 200);
    } catch (err) {
      return c.json(
        {
          error: safeClientError(err, 'Delete failed', {
            logContext: 'book-version-delete',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        400
      );
    } finally {
      lock.release();
    }
  });

  const restoreVersionRoute = createRoute({
    method: 'post',
    path: '/{id}/versions/{versionId}/restore',
    tags: ['Books'],
    summary: 'Restore a recycled book audio version (admin only)',
    security: [{ BearerAuth: [] }],
    middleware: [requireAdmin] as const,
    request: { params: versionParamsSchema },
    responses: {
      200: {
        description: 'Version restored',
        content: { 'application/json': { schema: z.object({ version: BookVersionSchema }) } },
      },
      400: {
        description: 'Restore failed',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      409: {
        description: 'Conflicting operation in progress',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(restoreVersionRoute, async (c) => {
    const auth = c.get('auth');
    const { id, versionId } = c.req.valid('param');
    const lock = acquireVersionMutationLock(id, 'version_restore');
    if (!lock.ok) return c.json({ error: lock.reason }, 409);
    try {
      const version = await restoreBookVersion(deps.db, id, versionId, {
        userId: auth.userId,
        username: auth.username,
      });
      deps.events.emitLibraryUpdated('book_updated', id);
      return c.json({ version }, 200);
    } catch (err) {
      return c.json(
        {
          error: safeClientError(err, 'Restore failed', {
            logContext: 'book-version-restore',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        400
      );
    } finally {
      lock.release();
    }
  });

  const purgeVersionRoute = createRoute({
    method: 'delete',
    path: '/{id}/versions/{versionId}/purge',
    tags: ['Books'],
    summary: 'Permanently purge a recycled book audio version (admin only)',
    security: [{ BearerAuth: [] }],
    middleware: [requireAdmin] as const,
    request: { params: versionParamsSchema },
    responses: {
      200: {
        description: 'Version purged',
        content: {
          'application/json': {
            schema: z.object({
              deletedFiles: z.boolean(),
              sizeBytes: z.number().int().nonnegative(),
            }),
          },
        },
      },
      400: {
        description: 'Purge failed',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      404: {
        description: 'Recycled version not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      409: {
        description: 'Conflicting operation in progress',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(purgeVersionRoute, (c) => {
    const auth = c.get('auth');
    const { id, versionId } = c.req.valid('param');
    const lock = acquireVersionMutationLock(id, 'version_purge');
    if (!lock.ok) return c.json({ error: lock.reason }, 409);
    try {
      const result = purgeBookVersion(
        deps.db,
        versionId,
        {
          userId: auth.userId,
          username: auth.username,
        },
        id
      );
      deps.events.emitLibraryUpdated('book_updated', id);
      return c.json(result, 200);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'Recycled version not found') {
        return c.json({ error: 'Recycled version not found' }, 404);
      }
      return c.json(
        {
          error: safeClientError(err, 'Purge failed', {
            logContext: 'book-version-purge',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        400
      );
    } finally {
      lock.release();
    }
  });
}

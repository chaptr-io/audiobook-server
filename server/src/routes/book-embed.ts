import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import { books } from '../db/schema';
import { requireAdmin } from '../middleware/auth';
import { tolerateOptionalJsonBody } from '../middleware/optional-json-body';
import type { AppDependencies, HonoEnv } from '../types';
import { EmbedJobSchema, ErrorSchema, nullableRef } from './schemas';

const startEmbedRoute = createRoute({
  method: 'post',
  path: '/{id}/embed',
  tags: ['Books'],
  summary:
    'Embed current database metadata and cover art into the audio file(s) using lossless ffmpeg stream copy (admin only)',
  security: [{ BearerAuth: [] }],
  middleware: [tolerateOptionalJsonBody] as const,
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    body: {
      required: false,
      content: {
        'application/json': {
          schema: z.object({
            embedCover: z.boolean().optional().default(true),
            embedChapters: z.boolean().optional().default(false),
          }),
        },
      },
    },
  },
  responses: {
    202: {
      description: 'Embed job started (live updates streamed via GET /api/events)',
      content: { 'application/json': { schema: EmbedJobSchema } },
    },
    400: {
      description: 'Book has no audio tracks to embed',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Embed job already running for this book',
      content: {
        'application/json': {
          schema: z.object({
            error: z.string(),
            job: EmbedJobSchema,
          }),
        },
      },
    },
  },
});

const getEmbedStatusRoute = createRoute({
  method: 'get',
  path: '/{id}/embed',
  tags: ['Books'],
  summary: 'Get current or most recent metadata embed job status for a book (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
  },
  responses: {
    200: {
      description: 'Latest embed job status (or null if never run)',
      content: {
        'application/json': {
          schema: z.object({
            job: nullableRef(EmbedJobSchema),
          }),
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const cancelEmbedRoute = createRoute({
  method: 'post',
  path: '/{id}/embed/cancel',
  tags: ['Books'],
  summary: 'Cancel a running metadata embed job for a book (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
  },
  responses: {
    200: {
      description: 'Cancellation requested or completed',
      content: {
        'application/json': {
          schema: z.object({
            outcome: z.enum(['cancelled', 'cancelling', 'not_running']),
            job: EmbedJobSchema,
          }),
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'No embed job found for this book',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function registerBookEmbedRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies): void {
  router.use('/:id/embed', requireAdmin);
  router.use('/:id/embed/cancel', requireAdmin);

  router.openapi(startEmbedRoute, async (c) => {
    const { id } = c.req.valid('param');
    const bookRow = deps.db
      .select({ id: books.id, libraryId: books.libraryId })
      .from(books)
      .where(eq(books.id, id))
      .get();
    if (!bookRow) {
      return c.json({ error: 'Book not found' }, 404);
    }
    if (
      deps.scanner.isRunning() ||
      deps.batchJobs.hasScanConflictingJob(bookRow.libraryId ?? undefined)
    ) {
      return c.json(
        { error: 'Cannot embed metadata while a library scan or file mutation is running' },
        409 as never
      );
    }

    let embedCover = true;
    let embedChapters = false;
    const contentType = c.req.header('content-type') ?? '';
    if (contentType.includes('application/json')) {
      try {
        const parsed = z
          .object({
            embedCover: z.boolean().optional(),
            embedChapters: z.boolean().optional(),
          })
          .safeParse(await c.req.json());
        if (parsed.success) {
          if (parsed.data.embedCover !== undefined) embedCover = parsed.data.embedCover;
          if (parsed.data.embedChapters !== undefined) embedChapters = parsed.data.embedChapters;
        }
      } catch {
        // ignore empty body
      }
    }

    const result = deps.embedder.startEmbed(id, { embedCover, embedChapters });
    if (result.status === 'not_found') {
      return c.json({ error: 'Book not found' }, 404);
    }
    if (result.status === 'no_tracks') {
      return c.json({ error: 'Book has no active audio tracks to embed' }, 400);
    }
    if (result.status === 'already_running') {
      return c.json(
        {
          error: 'An embed job is already running for this book',
          job: result.job,
        },
        409
      );
    }

    return c.json(result.job, 202);
  });

  router.openapi(getEmbedStatusRoute, (c) => {
    const { id } = c.req.valid('param');
    return c.json({ job: deps.embedder.getJob(id) }, 200);
  });

  router.openapi(cancelEmbedRoute, async (c) => {
    const { id } = c.req.valid('param');
    const result = await deps.embedder.cancelEmbed(id);
    if (result.outcome === 'not_found') {
      return c.json({ error: 'No embed job found for this book' }, 404);
    }
    return c.json({ outcome: result.outcome, job: result.job }, 200);
  });
}

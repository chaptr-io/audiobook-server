import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import { userNotes } from '../db/schema';
import { createAuthMiddleware } from '../middleware/auth';
import type { AppDependencies, HonoEnv } from '../types';
import { ErrorSchema } from './schemas';

const MAX_NOTE_LENGTH = 200_000;

const UserNoteResponseSchema = z.object({
  content: z.string(),
  updatedAt: z.string().nullable(),
});

const PutUserNoteBodySchema = z.object({
  content: z.string().max(MAX_NOTE_LENGTH),
});

export function createNoteRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();
  const authMiddleware = createAuthMiddleware(deps);

  router.use('*', authMiddleware);

  const getNoteRoute = createRoute({
    method: 'get',
    path: '/',
    tags: ['Notes'],
    summary: 'Get the authenticated user scratchpad note',
    security: [{ BearerAuth: [] }],
    responses: {
      200: {
        description: 'Current user note',
        content: {
          'application/json': {
            schema: UserNoteResponseSchema,
          },
        },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(getNoteRoute, async (c) => {
    const auth = c.get('auth');
    const row = deps.db
      .select()
      .from(userNotes)
      .where(eq(userNotes.userId, auth.userId))
      .get();

    return c.json(
      {
        content: row?.content ?? '',
        updatedAt: row?.updatedAt ?? null,
      },
      200
    );
  });

  const putNoteRoute = createRoute({
    method: 'put',
    path: '/',
    tags: ['Notes'],
    summary: 'Save the authenticated user scratchpad note',
    security: [{ BearerAuth: [] }],
    request: {
      body: {
        required: true,
        content: {
          'application/json': {
            schema: PutUserNoteBodySchema,
          },
        },
      },
    },
    responses: {
      200: {
        description: 'Saved user note',
        content: {
          'application/json': {
            schema: UserNoteResponseSchema,
          },
        },
      },
      400: {
        description: 'Validation error',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(putNoteRoute, async (c) => {
    const auth = c.get('auth');
    const { content } = c.req.valid('json');
    const updatedAt = new Date().toISOString();

    deps.db
      .insert(userNotes)
      .values({
        userId: auth.userId,
        content,
        updatedAt,
      })
      .onConflictDoUpdate({
        target: userNotes.userId,
        set: {
          content,
          updatedAt,
        },
      })
      .run();

    return c.json({ content, updatedAt }, 200);
  });

  return router;
}

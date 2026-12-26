import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import { libraries, type ScheduledTaskRunRow } from '../db/schema';
import { getNextCronDate, validateCronExpression } from '../lib/cron';
import { safeClientError } from '../lib/error-response';
import { createAuthMiddleware, requireAdmin } from '../middleware/auth';
import { TaskScheduler } from '../services/scheduler';
import type { AppDependencies, HonoEnv } from '../types';
import { ErrorSchema } from './schemas';

const TaskTypeSchema = z.enum([
  'library_scan',
  'audible_series_check',
  'audible_authors_check',
  'audible_series_and_ratings',
  'loudness_analysis',
  'refresh_ratings',
  'recycle_bin_purge',
  'database_backup',
]);

const ScheduleBuilderConfigSchema = z.object({
  mode: z.enum(['interval', 'daily', 'weekly', 'cron']),
  intervalHours: z.number().int().min(1).max(24).optional(),
  hour: z.number().int().min(0).max(23).optional(),
  minute: z.number().int().min(0).max(59).optional(),
  daysOfWeek: z.array(z.number().int().min(0).max(6)).max(7).optional(),
});

const AudibleRegionSchema = z.enum(['us', 'uk', 'ca', 'au', 'de', 'fr', 'jp', 'in', 'es', 'it']);

const TaskOptionsSchema = z.object({
  libraryId: z.string().nullable().optional(),
  force: z.boolean().optional(),
  onlyMissing: z.boolean().optional(),
  region: AudibleRegionSchema.optional(),
  skipCheckedWithinDays: z.number().int().min(0).max(365).optional(),
  skipRatingsCheckedWithinDays: z.number().int().min(0).max(365).optional(),
  includeCovers: z.boolean().optional(),
  keepCount: z.number().int().min(1).max(100).optional(),
});

const CreateScheduleBodySchema = z.object({
  name: z.string().trim().min(1).max(120),
  taskType: TaskTypeSchema,
  enabled: z.boolean().optional(),
  cronExpression: z.string().trim().max(200).optional(),
  scheduleConfig: ScheduleBuilderConfigSchema.nullable().optional(),
  options: TaskOptionsSchema.optional(),
});

const UpdateScheduleBodySchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  enabled: z.boolean().optional(),
  cronExpression: z.string().trim().max(200).optional(),
  scheduleConfig: ScheduleBuilderConfigSchema.nullable().optional(),
  options: TaskOptionsSchema.optional(),
});

const PreviewCronBodySchema = z.object({
  cronExpression: z.string().trim().max(200),
});

const ScheduledTaskRunStatusSchema = z.enum(['running', 'completed', 'failed', 'skipped']);
const ScheduledTaskTriggerSchema = z.enum(['scheduled', 'manual']);

const ScheduledTaskSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    taskType: TaskTypeSchema,
    enabled: z.boolean(),
    cronExpression: z.string(),
    scheduleConfig: ScheduleBuilderConfigSchema.nullable(),
    scheduleDescription: z.string(),
    options: TaskOptionsSchema,
    isRunning: z.boolean(),
    lastRunAt: z.string().nullable(),
    lastStatus: ScheduledTaskRunStatusSchema.nullable(),
    lastSummary: z.string().nullable(),
    nextRunAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi('ScheduledTask');

const ScheduledTaskRunSchema = z
  .object({
    id: z.string(),
    taskId: z.string(),
    trigger: ScheduledTaskTriggerSchema,
    status: ScheduledTaskRunStatusSchema,
    summary: z.string().nullable(),
    error: z.string().nullable(),
    startedAt: z.string(),
    finishedAt: z.string().nullable(),
  })
  .openapi('ScheduledTaskRun');

function serializeTaskRun(row: ScheduledTaskRunRow): z.infer<typeof ScheduledTaskRunSchema> {
  const trigger = row.trigger === 'manual' ? 'manual' : 'scheduled';
  const status =
    row.status === 'running' ||
    row.status === 'completed' ||
    row.status === 'failed' ||
    row.status === 'skipped'
      ? row.status
      : 'failed';
  return {
    id: row.id,
    taskId: row.taskId,
    trigger,
    status,
    summary: row.summary,
    error: row.error,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
  };
}

export function createScheduleRoutes(deps: AppDependencies) {
  const app = new OpenAPIHono<HonoEnv>();
  const getScheduler = () => {
    if (!deps.scheduler) {
      deps.scheduler = new TaskScheduler(deps);
    }
    return deps.scheduler;
  };

  app.use('*', createAuthMiddleware(deps), requireAdmin);

  const listRoute = createRoute({
    method: 'get',
    path: '/',
    tags: ['Admin', 'Schedules'],
    security: [{ BearerAuth: [] }],
    responses: {
      200: {
        description: 'List of scheduled tasks',
        content: {
          'application/json': {
            schema: z.object({ tasks: z.array(ScheduledTaskSchema) }),
          },
        },
      },
    },
  });

  app.openapi(listRoute, (c) => {
    const tasks = getScheduler().listTasks();
    return c.json({ tasks }, 200);
  });

  const previewCronRoute = createRoute({
    method: 'post',
    path: '/preview-cron',
    tags: ['Admin', 'Schedules'],
    security: [{ BearerAuth: [] }],
    request: {
      body: {
        required: true,
        content: {
          'application/json': {
            schema: PreviewCronBodySchema,
          },
        },
      },
    },
    responses: {
      200: {
        description: 'Cron validation and next run preview',
        content: {
          'application/json': {
            schema: z.object({
              valid: z.boolean(),
              error: z.string().nullable(),
              nextRunAt: z.string().nullable(),
            }),
          },
        },
      },
    },
  });

  app.openapi(previewCronRoute, (c) => {
    const { cronExpression } = c.req.valid('json');
    const check = validateCronExpression(cronExpression);
    if (!check.valid) {
      return c.json({ valid: false, error: check.error, nextRunAt: null }, 200);
    }
    const next = getNextCronDate(cronExpression);
    return c.json(
      {
        valid: true,
        error: null,
        nextRunAt: next ? next.toISOString() : null,
      },
      200
    );
  });

  const createTaskRoute = createRoute({
    method: 'post',
    path: '/',
    tags: ['Admin', 'Schedules'],
    security: [{ BearerAuth: [] }],
    request: {
      body: {
        required: true,
        content: {
          'application/json': {
            schema: CreateScheduleBodySchema,
          },
        },
      },
    },
    responses: {
      201: {
        description: 'Scheduled task created',
        content: {
          'application/json': {
            schema: z.object({ task: ScheduledTaskSchema }),
          },
        },
      },
      400: {
        description: 'Invalid schedule configuration',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  const validateLibraryOption = (libraryId: string | null | undefined): string | null => {
    if (!libraryId) return null;
    const lib = deps.db
      .select({ id: libraries.id })
      .from(libraries)
      .where(eq(libraries.id, libraryId))
      .get();
    return lib ? null : 'Selected library does not exist';
  };

  app.openapi(createTaskRoute, (c) => {
    const body = c.req.valid('json');
    const libErr = validateLibraryOption(body.options?.libraryId);
    if (libErr) {
      return c.json({ error: libErr }, 400);
    }
    try {
      const task = getScheduler().createTask(body);
      c.header('Location', `/api/admin/schedules/${task.id}`);
      return c.json({ task }, 201);
    } catch (err) {
      return c.json(
        {
          error: safeClientError(err, 'Invalid schedule configuration', {
            logContext: 'schedules-create',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        400
      );
    }
  });

  const updateTaskRoute = createRoute({
    method: 'patch',
    path: '/{id}',
    tags: ['Admin', 'Schedules'],
    security: [{ BearerAuth: [] }],
    request: {
      params: z.object({ id: z.string().min(1) }),
      body: {
        required: true,
        content: {
          'application/json': {
            schema: UpdateScheduleBodySchema,
          },
        },
      },
    },
    responses: {
      200: {
        description: 'Scheduled task updated',
        content: {
          'application/json': {
            schema: z.object({ task: ScheduledTaskSchema }),
          },
        },
      },
      400: {
        description: 'Invalid schedule configuration',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      404: {
        description: 'Scheduled task not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  app.openapi(updateTaskRoute, (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const libErr = validateLibraryOption(body.options?.libraryId);
    if (libErr) {
      return c.json({ error: libErr }, 400);
    }
    try {
      const task = getScheduler().updateTask(id, body);
      if (!task) {
        return c.json({ error: 'Scheduled task not found' }, 404);
      }
      return c.json({ task }, 200);
    } catch (err) {
      return c.json(
        {
          error: safeClientError(err, 'Invalid schedule configuration', {
            logContext: 'schedules-update',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        400
      );
    }
  });

  const deleteTaskRoute = createRoute({
    method: 'delete',
    path: '/{id}',
    tags: ['Admin', 'Schedules'],
    security: [{ BearerAuth: [] }],
    request: {
      params: z.object({ id: z.string().min(1) }),
    },
    responses: {
      200: {
        description: 'Scheduled task deleted',
        content: {
          'application/json': {
            schema: z.object({ deleted: z.boolean() }),
          },
        },
      },
      404: {
        description: 'Scheduled task not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  app.openapi(deleteTaskRoute, (c) => {
    const { id } = c.req.valid('param');
    const deleted = getScheduler().deleteTask(id);
    if (!deleted) {
      return c.json({ error: 'Scheduled task not found' }, 404);
    }
    return c.json({ deleted: true }, 200);
  });

  const runTaskRoute = createRoute({
    method: 'post',
    path: '/{id}/run',
    tags: ['Admin', 'Schedules'],
    security: [{ BearerAuth: [] }],
    request: {
      params: z.object({ id: z.string().min(1) }),
    },
    responses: {
      202: {
        description: 'Scheduled task triggered',
        content: {
          'application/json': {
            schema: z.object({
              started: z.boolean(),
              run: ScheduledTaskRunSchema,
            }),
          },
        },
      },
      404: {
        description: 'Scheduled task not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      409: {
        description: 'Scheduled task is already running',
        content: {
          'application/json': {
            schema: z.object({
              error: z.string(),
              run: ScheduledTaskRunSchema.optional(),
            }),
          },
        },
      },
    },
  });

  app.openapi(runTaskRoute, async (c) => {
    const { id } = c.req.valid('param');
    const auth = c.get('auth');
    const result = await getScheduler().triggerTask(id, 'manual', {
      userId: auth.userId,
      username: auth.username,
    });
    if (!result) {
      return c.json({ error: 'Scheduled task not found' }, 404);
    }
    if (result.skipped) {
      return c.json({ error: result.message, run: serializeTaskRun(result.run) }, 409);
    }
    return c.json({ started: true, run: serializeTaskRun(result.run) }, 202);
  });

  const runsRoute = createRoute({
    method: 'get',
    path: '/{id}/runs',
    tags: ['Admin', 'Schedules'],
    security: [{ BearerAuth: [] }],
    request: {
      params: z.object({ id: z.string().min(1) }),
      query: z.object({
        limit: z.coerce.number().int().min(1).max(100).optional(),
      }),
    },
    responses: {
      200: {
        description: 'Recent run history for scheduled task',
        content: {
          'application/json': {
            schema: z.object({ runs: z.array(ScheduledTaskRunSchema) }),
          },
        },
      },
      404: {
        description: 'Scheduled task not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  app.openapi(runsRoute, (c) => {
    const { id } = c.req.valid('param');
    const { limit } = c.req.valid('query');
    const scheduler = getScheduler();
    if (!scheduler.getTask(id)) {
      return c.json({ error: 'Scheduled task not found' }, 404);
    }
    const runs = scheduler.getTaskRuns(id, limit ?? 20).map(serializeTaskRun);
    return c.json({ runs }, 200);
  });

  return app;
}

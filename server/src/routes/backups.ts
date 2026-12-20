import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { createAuthMiddleware, requireAdmin } from '../middleware/auth';
import {
  BackupAlreadyRunningError,
  deleteBackup,
  getLiveBackupBreakdown,
  listBackups,
  resolveBackupFilePath,
  stageRestoreFromArchive,
} from '../services/backup';
import type { AppDependencies, HonoEnv } from '../types';

const CreateBackupBodySchema = z.object({
  includeCovers: z.boolean().optional().default(true),
});

const RestoreBackupBodySchema = z.object({
  clearSessions: z.boolean().optional().default(true),
});

const FilenameParamSchema = z.object({
  filename: z.string().min(1).max(200),
});

export function createBackupRoutes(deps: AppDependencies) {
  const app = new OpenAPIHono<HonoEnv>();

  app.use('*', createAuthMiddleware(deps), requireAdmin);

  const listRoute = createRoute({
    method: 'get',
    path: '/',
    tags: ['Admin', 'Backups'],
    security: [{ BearerAuth: [] }],
    responses: {
      200: { description: 'List of saved database & cover backups' },
    },
  });

  app.openapi(listRoute, async (c) => {
    const [result, currentBreakdown] = await Promise.all([
      listBackups(deps.config.backupsDir),
      Promise.resolve(getLiveBackupBreakdown(deps)),
    ]);
    return c.json({ ...result, currentBreakdown }, 200);
  });

  const createBackupRoute = createRoute({
    method: 'post',
    path: '/',
    tags: ['Admin', 'Backups'],
    security: [{ BearerAuth: [] }],
    request: {
      body: {
        required: false,
        content: {
          'application/json': {
            schema: CreateBackupBodySchema,
          },
        },
      },
    },
    responses: {
      202: { description: 'Backup job started' },
      400: { description: 'Invalid request body' },
      409: { description: 'A backup is already running' },
      500: { description: 'Backup creation failed' },
    },
  });

  app.openapi(createBackupRoute, async (c) => {
    const auth = c.get('auth');
    let includeCovers = true;
    const rawText = await c.req.text();
    if (rawText.trim().length > 0) {
      let rawJson: unknown;
      try {
        rawJson = JSON.parse(rawText);
      } catch {
        return c.json({ error: 'Invalid JSON request body' }, 400);
      }
      const parsed = CreateBackupBodySchema.safeParse(rawJson);
      if (!parsed.success) {
        return c.json({ error: 'Invalid backup request parameters' }, 400);
      }
      includeCovers = parsed.data.includeCovers;
    }

    try {
      const job = deps.batchJobs.startBackupJob({
        trigger: 'manual',
        includeCovers,
        actorUserId: auth.userId,
        actorUsername: auth.username,
      });
      return c.json(job, 202);
    } catch (err) {
      if (err instanceof BackupAlreadyRunningError) {
        return c.json({ error: err.message }, 409);
      }
      return c.json({ error: err instanceof Error ? err.message : 'Failed to create backup' }, 500);
    }
  });

  const downloadRoute = createRoute({
    method: 'get',
    path: '/{filename}/download',
    tags: ['Admin', 'Backups'],
    security: [{ BearerAuth: [] }],
    request: {
      params: FilenameParamSchema,
    },
    responses: {
      200: { description: 'Backup archive stream' },
      400: { description: 'Invalid filename' },
      404: { description: 'Backup not found' },
    },
  });

  app.openapi(downloadRoute, (c) => {
    const { filename } = c.req.valid('param');
    let absPath: string;
    try {
      absPath = resolveBackupFilePath(deps.config.backupsDir, filename);
    } catch {
      return c.json({ error: 'Invalid backup filename' }, 400);
    }
    if (!existsSync(absPath)) {
      return c.json({ error: 'Backup not found' }, 404);
    }

    const file = Bun.file(absPath);
    return new Response(file.stream(), {
      status: 200,
      headers: {
        'Content-Type': 'application/gzip',
        'Content-Length': String(file.size),
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    });
  });

  const deleteRoute = createRoute({
    method: 'delete',
    path: '/{filename}',
    tags: ['Admin', 'Backups'],
    security: [{ BearerAuth: [] }],
    request: {
      params: FilenameParamSchema,
    },
    responses: {
      200: { description: 'Backup deleted' },
      400: { description: 'Invalid filename' },
      404: { description: 'Backup not found' },
    },
  });

  app.openapi(deleteRoute, (c) => {
    const { filename } = c.req.valid('param');
    let deleted: boolean;
    try {
      deleted = deleteBackup(deps.config.backupsDir, filename);
    } catch {
      return c.json({ error: 'Invalid backup filename' }, 400);
    }
    if (!deleted) {
      return c.json({ error: 'Backup not found' }, 404);
    }
    return c.json({ deleted: true, filename }, 200);
  });

  const restoreExistingRoute = createRoute({
    method: 'post',
    path: '/{filename}/restore',
    tags: ['Admin', 'Backups'],
    security: [{ BearerAuth: [] }],
    request: {
      params: FilenameParamSchema,
      body: {
        required: false,
        content: {
          'application/json': {
            schema: RestoreBackupBodySchema,
          },
        },
      },
    },
    responses: {
      200: { description: 'Restore staged and server restarting' },
      400: { description: 'Invalid backup filename or corrupt archive' },
      404: { description: 'Backup not found' },
    },
  });

  app.openapi(restoreExistingRoute, async (c) => {
    const auth = c.get('auth');
    const { filename } = c.req.valid('param');
    let absPath: string;
    try {
      absPath = resolveBackupFilePath(deps.config.backupsDir, filename);
    } catch {
      return c.json({ error: 'Invalid backup filename' }, 400);
    }
    if (!existsSync(absPath)) {
      return c.json({ error: 'Backup not found' }, 404);
    }

    let clearSessions = true;
    try {
      const raw = await c.req.json();
      const parsed = RestoreBackupBodySchema.safeParse(raw);
      if (parsed.success) {
        clearSessions = parsed.data.clearSessions;
      }
    } catch {
      // default clearSessions = true
    }

    const hasActiveBackupJob = deps.batchJobs
      .getActiveJobs()
      .some((j) => j.kind === 'backup' || j.kind === 'backup_restore');
    if (hasActiveBackupJob) {
      return c.json({ error: 'Another backup or restore job is currently running' }, 409 as never);
    }

    try {
      const result = await stageRestoreFromArchive(deps, absPath, {
        clearSessions,
        actorUserId: auth.userId,
        actorUsername: auth.username,
      });
      return c.json(result, 200);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Failed to restore backup' },
        400
      );
    }
  });

  const restoreUploadRoute = createRoute({
    method: 'post',
    path: '/restore-upload',
    tags: ['Admin', 'Backups'],
    security: [{ BearerAuth: [] }],
    responses: {
      200: { description: 'Uploaded backup validated, staged, and server restarting' },
      400: { description: 'Invalid or corrupt backup upload' },
    },
  });

  app.openapi(restoreUploadRoute, async (c) => {
    const hasActiveBackupJob = deps.batchJobs
      .getActiveJobs()
      .some((j) => j.kind === 'backup' || j.kind === 'backup_restore');
    if (hasActiveBackupJob) {
      return c.json({ error: 'Another backup or restore job is currently running' }, 409 as never);
    }

    const auth = c.get('auth');
    let formData: FormData;
    try {
      formData = await c.req.formData();
    } catch {
      return c.json({ error: 'Expected multipart/form-data with a backup file' }, 400);
    }

    const fileEntry = formData.get('file');
    if (!(fileEntry instanceof File)) {
      return c.json({ error: 'Missing "file" field in upload' }, 400);
    }
    if (!fileEntry.name.toLowerCase().endsWith('.tar.gz')) {
      return c.json({ error: 'Backup file must be a .tar.gz archive' }, 400);
    }

    const clearSessionsRaw = formData.get('clearSessions');
    const clearSessions =
      typeof clearSessionsRaw !== 'string'
        ? true
        : clearSessionsRaw.toLowerCase() !== 'false' && clearSessionsRaw !== '0';

    mkdirSync(deps.config.backupsDir, { recursive: true });
    const tmpUploadPath = join(
      deps.config.backupsDir,
      `.restore-upload-${Date.now()}-${Math.random().toString(36).slice(2, 10)}.tar.gz`
    );

    try {
      await Bun.write(tmpUploadPath, fileEntry);
      const result = await stageRestoreFromArchive(deps, tmpUploadPath, {
        clearSessions,
        actorUserId: auth.userId,
        actorUsername: auth.username,
      });
      return c.json(result, 200);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Failed to restore uploaded backup' },
        400
      );
    } finally {
      rmSync(tmpUploadPath, { force: true });
    }
  });

  const startRestoreExistingRoute = createRoute({
    method: 'post',
    path: '/{filename}/restore/start',
    tags: ['Admin', 'Backups'],
    security: [{ BearerAuth: [] }],
    request: {
      params: z.object({ filename: z.string().min(1) }),
    },
    responses: {
      202: { description: 'Async backup restore job started' },
      400: { description: 'Invalid backup filename' },
      404: { description: 'Backup not found' },
      409: { description: 'A backup or restore is already running' },
    },
  });

  app.openapi(startRestoreExistingRoute, async (c) => {
    const auth = c.get('auth');
    const { filename } = c.req.valid('param');
    let absPath: string;
    try {
      absPath = resolveBackupFilePath(deps.config.backupsDir, filename);
    } catch {
      return c.json({ error: 'Invalid backup filename' }, 400);
    }
    if (!existsSync(absPath)) {
      return c.json({ error: 'Backup not found' }, 404);
    }

    let clearSessions = true;
    try {
      const raw = await c.req.json();
      const parsed = RestoreBackupBodySchema.safeParse(raw);
      if (parsed.success) {
        clearSessions = parsed.data.clearSessions;
      }
    } catch {
      // default clearSessions = true
    }

    try {
      const job = deps.batchJobs.startBackupRestoreJob(deps, absPath, {
        clearSessions,
        actorUserId: auth.userId,
        actorUsername: auth.username,
        displayName: filename,
      });
      return c.json(job, 202);
    } catch (err) {
      if (err instanceof BackupAlreadyRunningError) {
        return c.json({ error: err.message }, 409);
      }
      return c.json(
        { error: err instanceof Error ? err.message : 'Failed to start backup restore' },
        400
      );
    }
  });

  const startRestoreUploadRoute = createRoute({
    method: 'post',
    path: '/restore-upload/start',
    tags: ['Admin', 'Backups'],
    security: [{ BearerAuth: [] }],
    responses: {
      202: { description: 'Uploaded backup received and async restore job started' },
      400: { description: 'Invalid or corrupt backup upload' },
      409: { description: 'A backup or restore is already running' },
    },
  });

  app.openapi(startRestoreUploadRoute, async (c) => {
    const auth = c.get('auth');
    let formData: FormData;
    try {
      formData = await c.req.formData();
    } catch {
      return c.json({ error: 'Expected multipart/form-data with a backup file' }, 400);
    }

    const fileEntry = formData.get('file');
    if (!(fileEntry instanceof File)) {
      return c.json({ error: 'Missing "file" field in upload' }, 400);
    }
    if (!fileEntry.name.toLowerCase().endsWith('.tar.gz')) {
      return c.json({ error: 'Backup file must be a .tar.gz archive' }, 400);
    }

    const clearSessionsRaw = formData.get('clearSessions');
    const clearSessions =
      typeof clearSessionsRaw !== 'string'
        ? true
        : clearSessionsRaw.toLowerCase() !== 'false' && clearSessionsRaw !== '0';

    mkdirSync(deps.config.backupsDir, { recursive: true });
    const tmpUploadPath = join(
      deps.config.backupsDir,
      `.restore-upload-${Date.now()}-${Math.random().toString(36).slice(2, 10)}.tar.gz`
    );

    try {
      await Bun.write(tmpUploadPath, fileEntry);
      const job = deps.batchJobs.startBackupRestoreJob(deps, tmpUploadPath, {
        clearSessions,
        actorUserId: auth.userId,
        actorUsername: auth.username,
        displayName: fileEntry.name,
        deleteArchiveOnFinish: true,
      });
      return c.json(job, 202);
    } catch (err) {
      rmSync(tmpUploadPath, { force: true });
      if (err instanceof BackupAlreadyRunningError) {
        return c.json({ error: err.message }, 409);
      }
      return c.json(
        { error: err instanceof Error ? err.message : 'Failed to start uploaded backup restore' },
        400
      );
    }
  });

  const getRestoreResultRoute = createRoute({
    method: 'get',
    path: '/restore/{jobId}/result',
    tags: ['Admin', 'Backups'],
    security: [{ BearerAuth: [] }],
    request: {
      params: z.object({ jobId: z.string().min(1) }),
    },
    responses: {
      200: { description: 'Backup restore result' },
      404: { description: 'Restore result not found' },
    },
  });

  app.openapi(getRestoreResultRoute, (c) => {
    const { jobId } = c.req.valid('param');
    const result = deps.batchJobs.getBackupRestoreResult(jobId);
    if (!result) {
      return c.json({ error: 'Restore result not found' }, 404);
    }
    return c.json(result, 200);
  });

  return app;
}

import { createWriteStream, existsSync, mkdirSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { BodyTooLargeError, readStreamWithLimit } from '../lib/read-body';
import { safeClientError } from '../lib/error-response';
import { combineAbortSignals } from '../lib/spawn-utils';
import { createAuthMiddleware, requireAdmin } from '../middleware/auth';
import {
  BackupAlreadyRunningError,
  deleteBackup,
  getLiveBackupBreakdown,
  listBackups,
  resolveBackupFilePath,
  stageRestoreFromArchive,
} from '../services/backup';
import { BatchJobConflictError } from '../services/batch/types';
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

function getActiveRestoreConflict(deps: AppDependencies): string | null {
  const activeJobs = deps.batchJobs.getActiveJobs();
  if (activeJobs.some((j) => j.kind === 'backup' || j.kind === 'backup_restore')) {
    return 'Another backup or restore job is currently running';
  }
  if (deps.scanner.isRunning()) {
    return 'A library scan is currently running; wait for it to finish before restoring';
  }
  if (deps.embedder.getActiveJobs().length > 0) {
    return 'A metadata embed job is currently running; wait for it to finish before restoring';
  }
  if (
    activeJobs.some(
      (j) =>
        j.kind === 'organize' ||
        j.kind === 'move_library' ||
        j.kind === 'import' ||
        j.kind === 'batch_delete' ||
        j.kind === 'recycle_restore' ||
        j.kind === 'recycle_delete' ||
        j.kind === 'prune_missing' ||
        j.kind === 'embed' ||
        j.kind === 'convert'
    )
  ) {
    return 'A mutating library job is currently running; wait for it to finish before restoring';
  }
  return null;
}

class BackupUploadError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 413
  ) {
    super(message);
    this.name = 'BackupUploadError';
  }
}

function parseClearSessionsFlag(raw: string | null | undefined): boolean {
  if (typeof raw !== 'string' || !raw.trim()) return true;
  const normalized = raw.trim().toLowerCase();
  return normalized !== 'false' && normalized !== '0';
}

function resolveUploadedBackupFilename(raw: string | undefined): string {
  if (!raw?.trim()) return 'upload.tar.gz';
  let decoded = raw.trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // keep raw if malformed percent-encoding
  }
  const base = basename(decoded).trim();
  return base || 'upload.tar.gz';
}

export async function streamBodyToFile(
  body: ReadableStream<Uint8Array>,
  destPath: string
): Promise<number> {
  const ws = createWriteStream(destPath);
  let streamError: Error | null = null;
  let rejectPending: ((err: Error) => void) | null = null;
  ws.once('error', (err) => {
    streamError = err;
    const reject = rejectPending;
    rejectPending = null;
    reject?.(err);
  });

  const reader = body.getReader();
  let totalBytes = 0;

  try {
    while (true) {
      if (streamError) throw streamError;
      const { done, value } = await reader.read();
      if (done) break;
      if (streamError) throw streamError;
      if (!value || value.byteLength === 0) continue;
      totalBytes += value.byteLength;
      if (!ws.write(value)) {
        await new Promise<void>((resolve, reject) => {
          if (streamError) {
            reject(streamError);
            return;
          }
          rejectPending = reject;
          ws.once('drain', () => {
            rejectPending = null;
            resolve();
          });
        });
      }
    }
    if (streamError) throw streamError;
    await new Promise<void>((resolve, reject) => {
      if (streamError) {
        reject(streamError);
        return;
      }
      rejectPending = reject;
      ws.end((err?: Error | null) => {
        rejectPending = null;
        if (err) reject(err);
        else if (streamError) reject(streamError);
        else resolve();
      });
    });
    return totalBytes;
  } catch (err) {
    ws.destroy();
    rmSync(destPath, { force: true });
    throw err;
  } finally {
    reader.releaseLock();
  }
}

async function saveUploadedBackupToTempFile(
  c: Context<HonoEnv>,
  backupsDir: string
): Promise<{ tmpUploadPath: string; displayName: string; clearSessions: boolean }> {
  const contentType = (c.req.header('content-type') ?? '').toLowerCase();
  mkdirSync(backupsDir, { recursive: true });
  const tmpUploadPath = join(
    backupsDir,
    `.restore-upload-${Date.now()}-${Math.random().toString(36).slice(2, 10)}.tar.gz`
  );

  // Raw streaming upload avoids buffering up to 2 GiB multipart payloads in memory.
  if (
    contentType.startsWith('application/gzip') ||
    contentType.startsWith('application/x-gzip') ||
    contentType.startsWith('application/octet-stream')
  ) {
    const displayName = resolveUploadedBackupFilename(c.req.header('x-backup-filename'));
    if (!displayName.toLowerCase().endsWith('.tar.gz')) {
      throw new BackupUploadError('Backup file must be a .tar.gz archive', 400);
    }
    const clearSessions = parseClearSessionsFlag(c.req.header('x-clear-sessions'));
    const body = c.req.raw.body;
    if (!body) {
      throw new BackupUploadError('Missing backup archive body', 400);
    }
    try {
      const bytes = await streamBodyToFile(body, tmpUploadPath);
      if (bytes <= 0) {
        rmSync(tmpUploadPath, { force: true });
        throw new BackupUploadError('Uploaded backup archive is empty', 400);
      }
    } catch (err) {
      rmSync(tmpUploadPath, { force: true });
      if (err instanceof BackupUploadError) throw err;
      if (err instanceof BodyTooLargeError) {
        throw new BackupUploadError(err.message, 413);
      }
      throw new BackupUploadError('Failed to read uploaded backup archive', 400);
    }
    return { tmpUploadPath, displayName, clearSessions };
  }

  // Backward-compatible multipart/form-data upload path: cap at 64 MiB so Bun's FormData
  // parser cannot buffer a 2 GiB archive into heap and OOM-kill the container.
  // Larger restores stream directly to disk via Content-Type: application/gzip.
  const MAX_MULTIPART_BACKUP_BYTES = 64 * 1024 * 1024;
  const declaredLen = Number.parseInt(c.req.header('content-length') ?? '', 10);
  if (Number.isFinite(declaredLen) && declaredLen > MAX_MULTIPART_BACKUP_BYTES) {
    throw new BackupUploadError(
      'Multipart backup uploads are limited to 64 MiB. Upload larger archives with Content-Type: application/gzip (streamed directly to disk).',
      413
    );
  }
  const rawBody = c.req.raw.body;
  if (!rawBody) {
    throw new BackupUploadError('Missing backup upload body', 400);
  }
  let formData: FormData;
  try {
    const boundedBytes = await readStreamWithLimit(
      rawBody,
      MAX_MULTIPART_BACKUP_BYTES,
      c.req.raw.signal
    );
    const boundedReq = new Request(c.req.url, {
      method: c.req.method,
      headers: c.req.raw.headers,
      body: Buffer.from(boundedBytes),
    });
    formData = await boundedReq.formData();
  } catch (err) {
    if (err instanceof BodyTooLargeError) {
      throw new BackupUploadError(
        'Multipart backup uploads are limited to 64 MiB. Upload larger archives with Content-Type: application/gzip (streamed directly to disk).',
        413
      );
    }
    throw new BackupUploadError(
      'Expected multipart/form-data or application/gzip backup file',
      400
    );
  }

  const fileEntry = formData.get('file');
  if (!(fileEntry instanceof File)) {
    throw new BackupUploadError('Missing "file" field in upload', 400);
  }
  if (!fileEntry.name.toLowerCase().endsWith('.tar.gz')) {
    throw new BackupUploadError('Backup file must be a .tar.gz archive', 400);
  }

  const clearSessionsRaw = formData.get('clearSessions');
  const clearSessions = parseClearSessionsFlag(
    typeof clearSessionsRaw === 'string' ? clearSessionsRaw : undefined
  );

  try {
    await Bun.write(tmpUploadPath, fileEntry);
  } catch (err) {
    rmSync(tmpUploadPath, { force: true });
    throw err;
  }

  return { tmpUploadPath, displayName: fileEntry.name, clearSessions };
}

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
      if (err instanceof BackupAlreadyRunningError || err instanceof BatchJobConflictError) {
        return c.json({ error: err.message }, 409);
      }
      return c.json(
        {
          error: safeClientError(err, 'Failed to create backup', {
            logContext: 'backups-create',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        500
      );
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

    const activeConflict = getActiveRestoreConflict(deps);
    if (activeConflict) {
      return c.json({ error: activeConflict }, 409 as never);
    }

    const restoreAbort = combineAbortSignals(c.req.raw.signal, deps.shutdownSignal);
    try {
      const result = await stageRestoreFromArchive(deps, absPath, {
        clearSessions,
        actorUserId: auth.userId,
        actorUsername: auth.username,
        signal: restoreAbort.signal,
      });
      return c.json(result, 200);
    } catch (err) {
      if (err instanceof BackupAlreadyRunningError) {
        return c.json({ error: err.message }, 409 as never);
      }
      return c.json(
        {
          error: safeClientError(err, 'Failed to restore backup', {
            logContext: 'backups-restore',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        400
      );
    } finally {
      restoreAbort.cleanup();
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
      409: { description: 'A backup or restore is already running' },
      413: { description: 'Backup upload too large' },
    },
  });

  app.openapi(restoreUploadRoute, async (c) => {
    const initialConflict = getActiveRestoreConflict(deps);
    if (initialConflict) {
      return c.json({ error: initialConflict }, 409 as never);
    }

    const auth = c.get('auth');
    let uploaded: { tmpUploadPath: string; displayName: string; clearSessions: boolean };
    try {
      uploaded = await saveUploadedBackupToTempFile(c, deps.config.backupsDir);
    } catch (err) {
      if (err instanceof BackupUploadError) {
        return c.json({ error: err.message }, err.status as 400);
      }
      return c.json({ error: 'Failed to receive uploaded backup' }, 400);
    }

    const restoreAbort = combineAbortSignals(c.req.raw.signal, deps.shutdownSignal);
    try {
      const postUploadConflict = getActiveRestoreConflict(deps);
      if (postUploadConflict) {
        return c.json({ error: postUploadConflict }, 409 as never);
      }
      const result = await stageRestoreFromArchive(deps, uploaded.tmpUploadPath, {
        clearSessions: uploaded.clearSessions,
        actorUserId: auth.userId,
        actorUsername: auth.username,
        signal: restoreAbort.signal,
      });
      return c.json(result, 200);
    } catch (err) {
      if (err instanceof BackupAlreadyRunningError || err instanceof BatchJobConflictError) {
        return c.json({ error: err.message }, 409);
      }
      return c.json(
        {
          error: safeClientError(err, 'Failed to restore uploaded backup', {
            logContext: 'backups-restore-upload',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        400
      );
    } finally {
      restoreAbort.cleanup();
      rmSync(uploaded.tmpUploadPath, { force: true });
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
      if (err instanceof BackupAlreadyRunningError || err instanceof BatchJobConflictError) {
        return c.json({ error: err.message }, 409);
      }
      return c.json(
        {
          error: safeClientError(err, 'Failed to start backup restore', {
            logContext: 'backups-restore-start',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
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
      413: { description: 'Backup upload too large' },
    },
  });

  app.openapi(startRestoreUploadRoute, async (c) => {
    const activeConflict = getActiveRestoreConflict(deps);
    if (activeConflict) {
      return c.json({ error: activeConflict }, 409 as never);
    }

    const auth = c.get('auth');
    let uploaded: { tmpUploadPath: string; displayName: string; clearSessions: boolean };
    try {
      uploaded = await saveUploadedBackupToTempFile(c, deps.config.backupsDir);
    } catch (err) {
      if (err instanceof BackupUploadError) {
        return c.json({ error: err.message }, err.status as 400);
      }
      return c.json({ error: 'Failed to receive uploaded backup' }, 400);
    }

    try {
      const job = deps.batchJobs.startBackupRestoreJob(deps, uploaded.tmpUploadPath, {
        clearSessions: uploaded.clearSessions,
        actorUserId: auth.userId,
        actorUsername: auth.username,
        displayName: uploaded.displayName,
        deleteArchiveOnFinish: true,
      });
      return c.json(job, 202);
    } catch (err) {
      rmSync(uploaded.tmpUploadPath, { force: true });
      if (err instanceof BackupAlreadyRunningError || err instanceof BatchJobConflictError) {
        return c.json({ error: err.message }, 409);
      }
      return c.json(
        {
          error: safeClientError(err, 'Failed to start uploaded backup restore', {
            logContext: 'backups-restore-upload-start',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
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

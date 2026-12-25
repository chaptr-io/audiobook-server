import { rmSync } from 'node:fs';
import { basename } from 'node:path';
import { isAbortError } from '../../../lib/ffprobe';
import type { AppDependencies } from '../../../types';
import {
  BackupAlreadyRunningError,
  type CreateBackupOptions,
  createBackup,
  isRestoreStagingInFlight,
  type StageRestoreOptions,
  stageRestoreFromArchive,
} from '../../backup';
import type { BatchJobState } from '../../events';
import type { HardcoverSyncService } from '../../hardcover-sync';
import { buildItemDetails, formatBatchBytes } from '../result-details';
import { type BatchJobHost, MAX_RETAINED_INBOX_SCANS } from './host';

export function startHardcoverSync(
  host: BatchJobHost,
  userId: string,
  hardcoverSync: HardcoverSyncService,
  options?: { force?: boolean }
): BatchJobState {
  for (const activeJob of host.getActiveJobs()) {
    if (activeJob.kind === 'hardcover_sync' && activeJob.ownerUserId === userId) {
      return activeJob;
    }
  }

  return host.launchJob(
    'hardcover_sync',
    0,
    async (jobId, signal) => {
      try {
        const summary = await hardcoverSync.syncAllBooksForUser(userId, {
          force: options?.force,
          signal,
          onProgress: (update) => {
            const current = host.getJobRef(jobId);
            if (!current) return;
            current.totalBooks = update.totalBooks;
            current.completedBooks = update.completedBooks;
            current.succeededCount = update.succeededCount;
            current.skippedCount = update.skippedCount;
            current.failedCount = update.failedCount;
            current.currentBookId = update.currentBookId;
            current.currentBookTitle = update.currentBookTitle;
            current.stage = update.stage;
            current.percent =
              update.totalBooks > 0
                ? Math.min(99, Math.round((update.completedBooks / update.totalBooks) * 100))
                : 0;
            if (update.itemResult) {
              current.results.push(update.itemResult);
            }
            host.events.emitBatchProgress(current);
          },
        });

        const done = host.getJobRef(jobId)!;
        done.status = summary.cancelled ? 'cancelled' : 'completed';
        done.totalBooks = summary.totalBooks;
        done.completedBooks = summary.succeededCount + summary.skippedCount + summary.failedCount;
        done.succeededCount = summary.succeededCount;
        done.skippedCount = summary.skippedCount;
        done.failedCount = summary.failedCount;
        done.currentBookId = null;
        done.currentBookTitle = null;
        host.clearJobTelemetry(done);
        done.percent = summary.cancelled ? done.percent : 100;
        done.finishedAt = new Date().toISOString();
        host.events.emitBatchProgress(done);
        return host.cloneJob(done);
      } catch (err) {
        const done = host.getJobRef(jobId)!;
        const isAbort = err instanceof DOMException && err.name === 'AbortError';
        done.status = isAbort ? 'cancelled' : 'failed';
        done.currentBookId = null;
        done.currentBookTitle = null;
        host.clearJobTelemetry(done);
        if (!isAbort) {
          done.error = err instanceof Error ? err.message : 'Hardcover sync failed';
        }
        done.finishedAt = new Date().toISOString();
        host.events.emitBatchProgress(done);
        return host.cloneJob(done);
      } finally {
        host.cleanupActiveJob(jobId);
      }
    },
    undefined,
    userId
  );
}

export function startBackupJob(
  host: BatchJobHost,
  options: Omit<CreateBackupOptions, 'signal' | 'onProgress'>
): BatchJobState {
  if (isRestoreStagingInFlight()) {
    throw new BackupAlreadyRunningError('A backup restore is already running');
  }
  return host.launchJob(
    'backup',
    1,
    async (jobId, signal) => {
      try {
        const result = await createBackup(
          { config: host.config, sqlite: host.sqlite, db: host.db },
          {
            ...options,
            signal,
            onProgress: (update) => {
              const current = host.getJobRef(jobId);
              if (!current) return;
              const stageChanged = current.stage !== update.stage;
              current.stage = update.stage;
              if (update.currentFile !== undefined) {
                current.currentFile = update.currentFile;
              }
              if (update.transferredBytes !== undefined) {
                current.transferredBytes = update.transferredBytes;
              }
              if (update.totalBytes !== undefined) {
                current.totalBytes = update.totalBytes;
              }
              if (update.transferBytesPerSec !== undefined) {
                current.transferBytesPerSec = update.transferBytesPerSec;
              }
              current.percent = Math.max(current.percent, Math.min(99, update.percent));

              const now = Date.now();
              const lastEmit = host.lastTelemetryEmitMs.get(jobId) ?? 0;
              if (stageChanged || now - lastEmit >= 150) {
                host.lastTelemetryEmitMs.set(jobId, now);
                host.events.emitBatchProgress(current);
              }
            },
          }
        );

        host.backupResults.set(jobId, result);
        while (host.backupResults.size > MAX_RETAINED_INBOX_SCANS) {
          const oldestKey = host.backupResults.keys().next().value;
          if (!oldestKey || oldestKey === jobId) break;
          host.backupResults.delete(oldestKey);
        }

        const sizeMb = (result.backup.sizeBytes / (1024 * 1024)).toFixed(2);
        const detailParts = [`${sizeMb} MB`];
        if (result.backup.includeCovers && result.backup.manifest) {
          const count = result.backup.manifest.coverCount;
          detailParts.push(`${count} ${count === 1 ? 'cover' : 'covers'}`);
        } else if (result.backup.includeCovers === false) {
          detailParts.push('DB only');
        }
        if (result.prunedCount > 0) {
          detailParts.push(`pruned ${result.prunedCount} old`);
        }

        const done = host.getJobRef(jobId)!;
        done.status = 'completed';
        done.totalBooks = 1;
        done.completedBooks = 1;
        done.succeededCount = 1;
        done.skippedCount = 0;
        done.failedCount = 0;
        done.currentBookId = null;
        done.currentBookTitle = null;
        host.clearJobTelemetry(done);
        done.percent = 100;
        const backupManifest = result.backup.manifest;
        const backupDetails = buildItemDetails([
          {
            label: 'Archive size',
            value: formatBatchBytes(result.backup.sizeBytes),
            mono: true,
          },
          backupManifest && {
            label: 'Database',
            value: formatBatchBytes(backupManifest.dbSizeBytes),
            mono: true,
          },
          {
            label: 'Covers',
            value: result.backup.includeCovers
              ? backupManifest
                ? backupManifest.coversSizeBytes != null
                  ? `${backupManifest.coverCount} (${formatBatchBytes(backupManifest.coversSizeBytes)})`
                  : String(backupManifest.coverCount)
                : 'Included'
              : 'Excluded',
          },
          backupManifest && {
            label: 'Contents',
            value: `${backupManifest.stats.books} books · ${backupManifest.stats.tracks} tracks · ${backupManifest.stats.users} users`,
            fullWidth: true,
          },
          result.prunedCount > 0 && {
            label: 'Pruned old',
            value: String(result.prunedCount),
          },
          { label: 'Trigger', value: result.backup.trigger },
        ]);
        done.results = [
          {
            bookId: result.backup.filename,
            title: result.backup.filename,
            status: 'succeeded',
            message: detailParts.join(' • '),
            ...(backupDetails ? { details: backupDetails } : {}),
          },
        ];
        done.finishedAt = new Date().toISOString();
        host.events.emitBatchProgress(done);
        return host.cloneJob(done);
      } catch (err) {
        const current = host.getJobRef(jobId)!;
        current.currentBookId = null;
        current.currentBookTitle = null;
        host.clearJobTelemetry(current);
        current.finishedAt = new Date().toISOString();
        if (isAbortError(err) || signal.aborted) {
          current.status = 'cancelled';
        } else {
          current.status = 'failed';
          current.failedCount = 1;
          current.error = err instanceof Error ? err.message : String(err);
        }
        host.events.emitBatchProgress(current);
        return host.cloneJob(current);
      } finally {
        host.cleanupActiveJob(jobId);
      }
    },
    undefined,
    undefined,
    undefined,
    {
      requiresNoAnyScan: true,
      requiresNoAnyOrganize: true,
      conflictingKinds: [
        'backup',
        'backup_restore',
        'organize',
        'move_library',
        'convert',
        'embed',
        'import',
        'batch_delete',
        'recycle_restore',
        'recycle_delete',
        'prune_missing',
      ],
    }
  );
}

export function startBackupRestoreJob(
  host: BatchJobHost,
  deps: AppDependencies,
  archivePath: string,
  options: Omit<StageRestoreOptions, 'signal' | 'onProgress' | 'deferRestart'> & {
    displayName?: string;
    deleteArchiveOnFinish?: boolean;
  }
): BatchJobState {
  if (isRestoreStagingInFlight()) {
    throw new BackupAlreadyRunningError('A backup restore is already running');
  }
  for (const activeJob of host.getActiveJobs()) {
    if (activeJob.kind === 'backup_restore') {
      throw new BackupAlreadyRunningError('A backup restore is already running');
    }
  }

  const label = options.displayName ?? basename(archivePath);

  return host.launchJob(
    'backup_restore',
    1,
    async (jobId, signal) => {
      try {
        const result = await stageRestoreFromArchive(deps, archivePath, {
          clearSessions: options.clearSessions,
          actorUserId: options.actorUserId,
          actorUsername: options.actorUsername,
          signal,
          deferRestart: true,
          onProgress: (update) => {
            const current = host.getJobRef(jobId);
            if (!current) return;
            const stageChanged = current.stage !== update.stage;
            current.stage = update.stage;
            if (update.currentFile !== undefined) {
              current.currentFile = update.currentFile;
            }
            if (update.transferredBytes !== undefined) {
              current.transferredBytes = update.transferredBytes;
            }
            if (update.totalBytes !== undefined) {
              current.totalBytes = update.totalBytes;
            }
            if (update.transferBytesPerSec !== undefined) {
              current.transferBytesPerSec = update.transferBytesPerSec;
            }
            current.percent = Math.max(current.percent, Math.min(99, update.percent));

            const now = Date.now();
            const lastEmit = host.lastTelemetryEmitMs.get(jobId) ?? 0;
            if (stageChanged || now - lastEmit >= 150) {
              host.lastTelemetryEmitMs.set(jobId, now);
              host.events.emitBatchProgress(current);
            }
          },
        });

        host.backupRestoreResults.set(jobId, result);
        while (host.backupRestoreResults.size > MAX_RETAINED_INBOX_SCANS) {
          const oldestKey = host.backupRestoreResults.keys().next().value;
          if (!oldestKey || oldestKey === jobId) break;
          host.backupRestoreResults.delete(oldestKey);
        }

        const done = host.getJobRef(jobId)!;
        done.status = 'completed';
        done.totalBooks = 1;
        done.completedBooks = 1;
        done.succeededCount = 1;
        done.skippedCount = 0;
        done.failedCount = 0;
        done.currentBookId = null;
        done.currentBookTitle = null;
        host.clearJobTelemetry(done);
        done.percent = 100;
        const stagedManifest = result.stagedManifest;
        const restoreDetails = buildItemDetails([
          {
            label: 'Safety backup',
            value: result.safetyBackupFilename,
            mono: true,
            fullWidth: true,
          },
          stagedManifest && {
            label: 'Snapshot',
            value: `${stagedManifest.stats.books} books · ${stagedManifest.stats.tracks} tracks · ${stagedManifest.stats.users} users`,
            fullWidth: true,
          },
          { label: 'Covers', value: String(result.coverCount) },
          { label: 'Sessions', value: result.clearSessions ? 'Cleared' : 'Preserved' },
          {
            label: 'Server restart',
            value: result.restarting ? 'Restarting automatically' : 'Manual restart required',
          },
        ]);
        done.results = [
          {
            bookId: label,
            title: label,
            status: 'succeeded',
            message: `Safety backup: ${result.safetyBackupFilename}`,
            ...(restoreDetails ? { details: restoreDetails } : {}),
          },
        ];
        done.finishedAt = new Date().toISOString();
        host.events.emitBatchProgress(done);

        if (result.restarting) {
          // Give SSE a brief moment to deliver the completed job event before shutting down
          globalThis.setTimeout(() => {
            deps.onRequestRestart?.();
          }, 350);
        }

        return host.cloneJob(done);
      } catch (err) {
        const current = host.getJobRef(jobId)!;
        current.currentBookId = null;
        current.currentBookTitle = null;
        host.clearJobTelemetry(current);
        current.finishedAt = new Date().toISOString();
        if (isAbortError(err) || signal.aborted) {
          current.status = 'cancelled';
        } else {
          current.status = 'failed';
          current.failedCount = 1;
          current.error = err instanceof Error ? err.message : String(err);
        }
        host.events.emitBatchProgress(current);
        return host.cloneJob(current);
      } finally {
        if (options.deleteArchiveOnFinish) {
          rmSync(archivePath, { force: true });
        }
        host.cleanupActiveJob(jobId);
      }
    },
    undefined,
    null,
    { bookId: label, bookTitle: label },
    {
      requiresNoAnyScan: true,
      requiresNoAnyOrganize: true,
      conflictingKinds: [
        'backup',
        'backup_restore',
        'organize',
        'move_library',
        'convert',
        'embed',
        'import',
        'batch_delete',
        'recycle_restore',
        'recycle_delete',
        'prune_missing',
      ],
    },
    options.deleteArchiveOnFinish
      ? {
          onCancelQueued: () => {
            rmSync(archivePath, { force: true });
          },
        }
      : undefined
  );
}

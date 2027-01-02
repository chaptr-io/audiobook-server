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
import type { BatchJobItemResult, BatchJobState } from '../../events';
import type { HardcoverSyncService } from '../../hardcover-sync';
import type { UserDataImportResult } from '../../user-data-sync';
import {
  type AssetTransferOutcome,
  type ExecuteRemoteSyncOutput,
  RemoteSyncAlreadyRunningError,
  RemoteSyncError,
  type RemoteSyncProgressUpdate,
  type SerializedUserRemoteSyncSettings,
} from '../../user-remote-sync';
import { formatHostLabel } from '../../user-remote-sync/http';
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
        'align_ebook',
        'server_sync',
        'rescan',
        'merge_authors',
        'merge_narrators',
        'quick_match',
        'import_file_metadata',
        'import',
        'inbox_delete',
        'inbox_split',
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
        'align_ebook',
        'server_sync',
        'rescan',
        'merge_authors',
        'merge_narrators',
        'quick_match',
        'import_file_metadata',
        'import',
        'inbox_delete',
        'inbox_split',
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

const SYNC_CATEGORY_SHORT_LABELS: Record<string, string> = {
  preferences: 'Settings',
  progress: 'Progress',
  listeningSessions: 'Sessions',
  bookmarks: 'Bookmarks',
  playbackHistory: 'History',
  collections: 'Collections',
  notes: 'Notes',
  userRatings: 'My Ratings',
  archivedUserData: 'Archived Data',
  hardcoverMappings: 'Hardcover',
  missingAndUpcoming: 'Missing/Upcoming',
  ratings: 'Audible Ratings',
  loudness: 'Loudness',
  bookMetadata: 'Metadata',
  chapters: 'Chapters',
  bookCovers: 'Covers',
  authorSeriesProfiles: 'Author/Series',
  serverSettings: 'Server Settings',
};

const formatSyncHostLabel = formatHostLabel;

function summarizeImportCounts(result: UserDataImportResult | undefined): {
  created: number;
  updated: number;
  skipped: number;
} {
  let created = 0;
  let updated = 0;
  let skipped = 0;
  for (const stat of Object.values(result?.stats ?? {})) {
    created += stat?.created ?? 0;
    updated += stat?.updated ?? 0;
    skipped += stat?.skipped ?? 0;
  }
  return { created, updated, skipped };
}

function buildServerSyncPhaseResult(
  phase: 'pull' | 'push',
  remoteUrl: string,
  remoteUsername: string,
  result: UserDataImportResult,
  assetOutcome?: AssetTransferOutcome
): BatchJobItemResult {
  const hostLabel = formatSyncHostLabel(remoteUrl);
  const { created, updated, skipped } = summarizeImportCounts(result);
  const changed = created + updated;
  const arrow = phase === 'pull' ? '←' : '→';
  const verb = phase === 'pull' ? 'Pull' : 'Push';

  const message =
    changed === 0
      ? skipped > 0
        ? `Up to date • ${skipped.toLocaleString()} skipped`
        : 'Up to date'
      : `${created.toLocaleString()} created • ${updated.toLocaleString()} updated • ${skipped.toLocaleString()} skipped`;

  const matchParts: string[] = [];
  const mb = result.bookMatching.matchBreakdown;
  if (mb.fingerprint > 0) matchParts.push(`Fingerprint: ${mb.fingerprint.toLocaleString()}`);
  if (mb.path > 0) matchParts.push(`Path: ${mb.path.toLocaleString()}`);
  if (mb.asin > 0) matchParts.push(`ASIN: ${mb.asin.toLocaleString()}`);
  if (mb.isbn > 0) matchParts.push(`ISBN: ${mb.isbn.toLocaleString()}`);
  if (mb.titleAuthor > 0) matchParts.push(`Title & Author: ${mb.titleAuthor.toLocaleString()}`);

  const changedCategories: string[] = [];
  for (const [cat, stat] of Object.entries(result.stats ?? {})) {
    const c = stat?.created ?? 0;
    const u = stat?.updated ?? 0;
    if (c + u === 0) continue;
    const label = SYNC_CATEGORY_SHORT_LABELS[cat] ?? cat;
    const subParts: string[] = [];
    if (c > 0) subParts.push(`+${c.toLocaleString()}`);
    if (u > 0) subParts.push(`${u.toLocaleString()} upd`);
    changedCategories.push(`${label}: ${subParts.join(', ')}`);
  }

  const assetParts: string[] = [];
  if (assetOutcome) {
    if (assetOutcome.bookCoversTransferred > 0) {
      assetParts.push(`${assetOutcome.bookCoversTransferred} covers`);
    }
    if (assetOutcome.authorImagesTransferred > 0) {
      assetParts.push(`${assetOutcome.authorImagesTransferred} portraits`);
    }
    const failedAssets = assetOutcome.bookCoversFailed + assetOutcome.authorImagesFailed;
    if (failedAssets > 0) {
      assetParts.push(`${failedAssets} failed`);
    }
  }

  const details = buildItemDetails([
    result.bookMatching.totalSourceBooks > 0 && {
      label: 'Books matched',
      value: `${result.bookMatching.matchedBooks.toLocaleString()} / ${result.bookMatching.totalSourceBooks.toLocaleString()}`,
      mono: true,
    },
    result.bookMatching.unmatchedBooks > 0 && {
      label: 'Unmatched books',
      value: result.bookMatching.unmatchedBooks.toLocaleString(),
      tone: 'warning' as const,
      mono: true,
    },
    matchParts.length > 0 && {
      label: 'Match methods',
      value: matchParts.join(' · '),
      fullWidth: true,
    },
    assetParts.length > 0 && {
      label: phase === 'pull' ? 'Assets downloaded' : 'Assets uploaded',
      value: assetParts.join(' · '),
      tone:
        assetOutcome && assetOutcome.bookCoversFailed + assetOutcome.authorImagesFailed > 0
          ? ('warning' as const)
          : ('default' as const),
    },
    changedCategories.length > 0 && {
      label: 'Changed categories',
      value:
        changedCategories.slice(0, 8).join(' · ') +
        (changedCategories.length > 8 ? ` (+${changedCategories.length - 8} more)` : ''),
      fullWidth: true,
    },
  ]);

  return {
    bookId: `server-sync-${phase}`,
    title: `${verb} ${arrow} ${hostLabel} (@${remoteUsername})`,
    status: changed > 0 ? 'succeeded' : 'skipped',
    message,
    ...(details ? { details } : {}),
  };
}

export interface StartServerSyncJobOptions {
  userId: string;
  label: string;
  executor: (params: {
    signal: AbortSignal;
    onProgress: (update: RemoteSyncProgressUpdate) => void;
  }) => Promise<{
    output: ExecuteRemoteSyncOutput;
    settings?: SerializedUserRemoteSyncSettings;
  }>;
}

export function startServerSyncJob(
  host: BatchJobHost,
  options: StartServerSyncJobOptions
): BatchJobState {
  for (const activeJob of host.getActiveJobs()) {
    if (activeJob.kind === 'server_sync' && activeJob.ownerUserId === options.userId) {
      throw new RemoteSyncAlreadyRunningError();
    }
  }

  return host.launchJob(
    'server_sync',
    0,
    async (jobId, signal) => {
      const phaseItems = new Map<'pull' | 'push', BatchJobItemResult>();

      try {
        const { output, settings } = await options.executor({
          signal,
          onProgress: (update) => {
            const current = host.getJobRef(jobId);
            if (!current) return;
            const stageChanged = current.stage !== update.stage;
            current.stage = update.stage;
            if (update.currentLabel !== undefined) {
              current.currentFile = update.currentLabel;
            }
            if (update.completedItems !== undefined) {
              current.completedBooks = update.completedItems;
            }
            if (update.totalItems !== undefined) {
              current.totalBooks = update.totalItems;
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
            current.percent = Math.max(current.percent, Math.min(99, Math.round(update.percent)));

            let phaseAdded = false;
            if (update.phaseResult) {
              const item = buildServerSyncPhaseResult(
                update.phaseResult.phase,
                update.phaseResult.remoteUrl,
                update.phaseResult.remoteUsername,
                update.phaseResult.result,
                update.phaseResult.assetOutcome
              );
              phaseItems.set(update.phaseResult.phase, item);
              current.results = Array.from(phaseItems.values());
              phaseAdded = true;
            }

            const now = Date.now();
            const lastEmit = host.lastTelemetryEmitMs.get(jobId) ?? 0;
            if (stageChanged || phaseAdded || now - lastEmit >= 150) {
              host.lastTelemetryEmitMs.set(jobId, now);
              host.events.emitBatchProgress(current);
            }
          },
        });

        host.serverSyncResults.set(jobId, {
          ownerUserId: options.userId,
          output,
          ...(settings ? { settings } : {}),
        });
        while (host.serverSyncResults.size > MAX_RETAINED_INBOX_SCANS) {
          const oldestKey = host.serverSyncResults.keys().next().value;
          if (!oldestKey || oldestKey === jobId) break;
          host.serverSyncResults.delete(oldestKey);
        }

        if (output.pullResult && !phaseItems.has('pull')) {
          phaseItems.set(
            'pull',
            buildServerSyncPhaseResult(
              'pull',
              output.remoteUrl,
              output.remoteUser.username,
              output.pullResult
            )
          );
        }
        if (output.pushResult && !phaseItems.has('push')) {
          phaseItems.set(
            'push',
            buildServerSyncPhaseResult(
              'push',
              output.remoteUrl,
              output.remoteUser.username,
              output.pushResult
            )
          );
        }

        const pullCounts = summarizeImportCounts(output.pullResult);
        const pushCounts = summarizeImportCounts(output.pushResult);
        const pulledChanges = pullCounts.created + pullCounts.updated;
        const pushedChanges = pushCounts.created + pushCounts.updated;
        const totalChanges = pulledChanges + pushedChanges;

        let summaryStage: string;
        if (totalChanges === 0) {
          summaryStage = 'Already up to date';
        } else if (output.direction === 'bidirectional') {
          summaryStage = `Pulled ${pulledChanges.toLocaleString()} • Pushed ${pushedChanges.toLocaleString()}`;
        } else if (output.direction === 'pull') {
          summaryStage = `Pulled ${pulledChanges.toLocaleString()} ${pulledChanges === 1 ? 'change' : 'changes'}`;
        } else {
          summaryStage = `Pushed ${pushedChanges.toLocaleString()} ${pushedChanges === 1 ? 'change' : 'changes'}`;
        }

        const resultsList = Array.from(phaseItems.values());
        const done = host.getJobRef(jobId)!;
        done.status = 'completed';
        done.totalBooks = resultsList.length;
        done.completedBooks = resultsList.length;
        done.succeededCount =
          totalChanges > 0 ? resultsList.filter((r) => r.status === 'succeeded').length : 0;
        done.skippedCount = resultsList.filter((r) => r.status === 'skipped').length;
        done.failedCount = 0;
        done.currentBookId = null;
        done.currentBookTitle = options.label;
        host.clearJobTelemetry(done);
        done.stage = summaryStage;
        done.percent = 100;
        done.results = resultsList;
        done.finishedAt = new Date().toISOString();
        host.events.emitBatchProgress(done);
        return host.cloneJob(done);
      } catch (err) {
        const current = host.getJobRef(jobId)!;
        current.currentBookId = null;
        current.currentBookTitle = options.label;
        host.clearJobTelemetry(current);
        current.finishedAt = new Date().toISOString();
        const isCancelled =
          isAbortError(err) ||
          signal.aborted ||
          (err instanceof RemoteSyncError && err.status === 499);
        if (isCancelled) {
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
    options.userId,
    { bookId: null, bookTitle: options.label },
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
        'align_ebook',
        'rescan',
        'merge_authors',
        'merge_narrators',
        'quick_match',
        'import_file_metadata',
        'import',
        'batch_delete',
        'recycle_restore',
        'recycle_delete',
        'prune_missing',
      ],
    }
  );
}

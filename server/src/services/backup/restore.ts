import { Database } from 'bun:sqlite';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { AppConfig } from '../../config';
import type { AppDependencies } from '../../types';
import { recordActivity } from '../activity-log';
import { validateBackupArchiveEntries } from './archive-inspect';
import { createBackup } from './create';
import { runTar, uniqueTempDir } from './tar';
import {
  BackupAlreadyRunningError,
  type BackupManifest,
  PENDING_RESTORE_DIR_NAME,
  REQUIRED_SCHEMA_TABLES,
  type StageRestoreOptions,
  type StageRestoreResult,
} from './types';

let restoreStagingInFlight = false;

export function isRestoreStagingInFlight(): boolean {
  return restoreStagingInFlight;
}

function validateAndPrepareStagedDatabase(dbPath: string, clearSessions: boolean): void {
  const stagedDb = new Database(dbPath);
  try {
    // Enable foreign keys so DELETE FROM sessions cascades ON DELETE SET NULL on listening_sessions
    stagedDb.exec('PRAGMA foreign_keys = ON;');

    const checkRow = stagedDb.query('PRAGMA integrity_check;').get() as {
      integrity_check?: string;
    } | null;
    if (checkRow?.integrity_check !== 'ok') {
      throw new Error(`SQLite integrity check failed: ${checkRow?.integrity_check ?? 'unknown'}`);
    }

    const tableRows = stagedDb
      .query("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as Array<{ name: string }>;
    const tableNames = new Set(tableRows.map((row) => row.name));
    for (const required of REQUIRED_SCHEMA_TABLES) {
      if (!tableNames.has(required)) {
        throw new Error(`Backup database is missing required table "${required}"`);
      }
    }

    if (clearSessions && tableNames.has('sessions')) {
      stagedDb.exec('DELETE FROM sessions;');
    }

    const fkViolations = stagedDb.query('PRAGMA foreign_key_check;').all();
    if (fkViolations.length > 0) {
      throw new Error(
        `Backup database failed foreign key integrity check (${fkViolations.length} violation(s))`
      );
    }

    // Checkpoint and switch out of WAL so the staged file is completely self-contained
    stagedDb.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    stagedDb.exec('PRAGMA journal_mode = DELETE;');
  } finally {
    stagedDb.close();
  }
}

export async function stageRestoreFromArchive(
  deps: AppDependencies,
  archivePath: string,
  options: StageRestoreOptions = {}
): Promise<StageRestoreResult> {
  const { config, db } = deps;
  const restoreStartMs = Date.now();
  const clearSessions = options.clearSessions ?? true;

  if (!existsSync(archivePath)) {
    throw new Error('Backup archive not found');
  }

  if (restoreStagingInFlight) {
    throw new BackupAlreadyRunningError('Another backup restore is already being staged');
  }
  restoreStagingInFlight = true;

  // 1. Validate tar entries before extracting anything
  let stageDir: string | null = null;
  try {
    options.onProgress?.({
      stage: 'Validating backup archive',
      percent: 10,
      currentFile: basename(archivePath),
    });
    await validateBackupArchiveEntries(archivePath, { signal: options.signal });

    // 2. Extract into a temporary staging directory and validate SQLite integrity
    stageDir = uniqueTempDir(config.backupsDir, 'restore-stage');
    options.onProgress?.({
      stage: 'Extracting backup archive',
      percent: 22,
      currentFile: basename(archivePath),
    });
    try {
      await runTar(
        ['--no-same-owner', '--no-same-permissions', '-xzf', archivePath, '-C', stageDir],
        {
          signal: options.signal,
        }
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/unrecognized option|unknown option|illegal option/i.test(msg)) {
        await runTar(['-xzf', archivePath, '-C', stageDir], { signal: options.signal });
      } else {
        throw err;
      }
    }

    const stagedDbPath = join(stageDir, 'audiobooks.sqlite');
    if (!existsSync(stagedDbPath)) {
      throw new Error('Backup archive did not contain audiobooks.sqlite');
    }

    options.onProgress?.({
      stage: 'Verifying database integrity',
      percent: 32,
      currentFile: 'audiobooks.sqlite',
    });
    validateAndPrepareStagedDatabase(stagedDbPath, clearSessions);

    let stagedManifest: BackupManifest | null = null;
    const manifestPath = join(stageDir, 'manifest.json');
    if (existsSync(manifestPath)) {
      try {
        const parsed = JSON.parse(readFileSync(manifestPath, 'utf8')) as BackupManifest;
        if (parsed && parsed.version === 1) stagedManifest = parsed;
      } catch {
        // manifest is optional metadata
      }
    }

    let coverCount = 0;
    const stagedCoversDir = join(stageDir, 'covers');
    if (existsSync(stagedCoversDir)) {
      coverCount = readdirSync(stagedCoversDir, { withFileTypes: true }).filter((e) =>
        e.isFile()
      ).length;
    }

    // 3. Create an automatic pre-restore safety backup of the current live database & covers
    options.onProgress?.({
      stage: 'Creating pre-restore safety backup',
      percent: 38,
      currentFile: null,
    });
    const { backup: safetyBackup } = await createBackup(deps, {
      trigger: 'pre-restore',
      includeCovers: true,
      actorUserId: options.actorUserId ?? null,
      actorUsername: options.actorUsername ?? null,
      signal: options.signal,
      onProgress: (sub) => {
        const scaledPercent = Math.min(90, Math.round(38 + (sub.percent / 100) * 52));
        options.onProgress?.({
          stage: `Safety backup: ${sub.stage}`,
          percent: scaledPercent,
          currentFile: sub.currentFile,
          transferredBytes: sub.transferredBytes,
          totalBytes: sub.totalBytes,
          transferBytesPerSec: sub.transferBytesPerSec,
        });
      },
    });

    // 4. Atomically place the validated staging directory at .pending-restore
    options.onProgress?.({
      stage: 'Staging restore for restart',
      percent: 94,
      currentFile: null,
      transferredBytes: null,
      totalBytes: null,
      transferBytesPerSec: null,
    });
    const pendingDir = join(config.backupsDir, PENDING_RESTORE_DIR_NAME);
    rmSync(pendingDir, { recursive: true, force: true });
    renameSync(stageDir, pendingDir);

    recordActivity(db, {
      category: 'admin',
      action: 'backup.restore',
      status: 'completed',
      summary: `Staged restore from ${basename(archivePath)} (safety backup: ${safetyBackup.filename})`,
      actorUserId: options.actorUserId ?? null,
      actorUsername: options.actorUsername ?? null,
      targetType: 'backup',
      targetId: basename(archivePath),
      targetLabel: basename(archivePath),
      details: {
        archiveFilename: basename(archivePath),
        safetyBackupFilename: safetyBackup.filename,
        clearSessions,
        coverCount,
        restoredCreatedAt: stagedManifest?.createdAt ?? undefined,
        restarting: Boolean(deps.onRequestRestart) && !options.deferRestart,
        durationMs: Math.max(0, Date.now() - restoreStartMs),
      },
    });

    const restarting = Boolean(deps.onRequestRestart);
    if (!options.deferRestart) {
      deps.onRequestRestart?.();
    }

    return {
      stagedManifest,
      safetyBackupFilename: safetyBackup.filename,
      clearSessions,
      coverCount,
      restarting,
    };
  } catch (err) {
    if (stageDir) {
      rmSync(stageDir, { recursive: true, force: true });
    }
    const message = err instanceof Error ? err.message : String(err);
    recordActivity(db, {
      category: 'admin',
      action: 'backup.restore',
      status: 'failed',
      summary: `Failed to stage restore from ${basename(archivePath)}: ${message}`,
      actorUserId: options.actorUserId ?? null,
      actorUsername: options.actorUsername ?? null,
      targetType: 'backup',
      targetId: basename(archivePath),
      targetLabel: basename(archivePath),
      details: {
        archiveFilename: basename(archivePath),
        durationMs: Math.max(0, Date.now() - restoreStartMs),
        error: message,
      },
    });
    throw err;
  } finally {
    restoreStagingInFlight = false;
  }
}

/**
 * Runs on server startup *before* opening SQLite. If a validated restore was staged in
 * `${backupsDir}/.pending-restore`, atomically swaps the database and covers into place.
 */
export function applyPendingRestoreIfPresent(config: AppConfig): boolean {
  const pendingDir = join(config.backupsDir, PENDING_RESTORE_DIR_NAME);
  const pendingDbPath = join(pendingDir, 'audiobooks.sqlite');
  if (!existsSync(pendingDbPath)) {
    return false;
  }

  console.log('[backup] Pending restore detected; applying database and covers...');
  mkdirSync(dirname(config.databasePath), { recursive: true });

  // Stage DB onto the same filesystem as config.databasePath BEFORE touching live DB or WAL/SHM
  // so a cross-device copy failure (e.g. ENOSPC) never destroys live uncheckpointed WAL data.
  // Keep pendingDbPath intact until the entire restore (DB + covers) succeeds so crashes retry cleanly.
  const stagedDbPath = `${config.databasePath}.restore-tmp`;
  copyFileSync(pendingDbPath, stagedDbPath);

  // Stage covers onto config.coversDir's filesystem BEFORE deleting live covers
  const pendingCoversDir = join(pendingDir, 'covers');
  const hasPendingCovers = existsSync(pendingCoversDir);
  const stagedCoversDir = `${config.coversDir}.restore-tmp`;
  if (hasPendingCovers) {
    rmSync(stagedCoversDir, { recursive: true, force: true });
    mkdirSync(stagedCoversDir, { recursive: true });
    for (const entry of readdirSync(pendingCoversDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      copyFileSync(join(pendingCoversDir, entry.name), join(stagedCoversDir, entry.name));
    }
    const pendingAuthorsDir = join(pendingCoversDir, 'authors');
    if (existsSync(pendingAuthorsDir)) {
      const stagedAuthorsDir = join(stagedCoversDir, 'authors');
      mkdirSync(stagedAuthorsDir, { recursive: true });
      for (const entry of readdirSync(pendingAuthorsDir, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        copyFileSync(join(pendingAuthorsDir, entry.name), join(stagedAuthorsDir, entry.name));
      }
    }
  }

  // Commit DB swap: clear stale WAL/SHM immediately before atomic rename
  rmSync(`${config.databasePath}-wal`, { force: true });
  rmSync(`${config.databasePath}-shm`, { force: true });
  renameSync(stagedDbPath, config.databasePath);

  // Commit covers swap (same filesystem now, so renameSync cannot throw EXDEV)
  if (hasPendingCovers) {
    mkdirSync(config.coversDir, { recursive: true });
    for (const entry of readdirSync(config.coversDir, { withFileTypes: true })) {
      rmSync(join(config.coversDir, entry.name), { recursive: true, force: true });
    }
    for (const entry of readdirSync(stagedCoversDir, { withFileTypes: true })) {
      renameSync(join(stagedCoversDir, entry.name), join(config.coversDir, entry.name));
    }
    rmSync(stagedCoversDir, { recursive: true, force: true });
    mkdirSync(config.coverThumbsDir, { recursive: true });
  } else {
    // Even on DB-only restore, clear stale thumbnails so they regenerate on demand
    rmSync(config.coverThumbsDir, { recursive: true, force: true });
    mkdirSync(config.coverThumbsDir, { recursive: true });
  }

  rmSync(pendingDir, { recursive: true, force: true });
  console.log('[backup] Restore applied successfully.');
  return true;
}

import { Database } from 'bun:sqlite';
import { createHash } from 'node:crypto';
import {
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statfsSync,
  statSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import type { AppConfig } from '../../config';
import { ensureBooksFts } from '../../db/fts';
import { LEGACY_REWRITTEN_WHEN_MAP } from '../../db/index';
import type { AppDependencies } from '../../types';
import { recordActivity } from '../activity-log';
import { validateBackupArchiveEntries } from './archive-inspect';
import { prunePreRestoreBackups } from './catalog';
import { createBackup } from './create';
import { runTarWithGunzipLimit, uniqueTempDir } from './tar';
import {
  BackupAlreadyRunningError,
  type BackupManifest,
  MAX_RESTORE_UNCOMPRESSED_BYTES,
  PENDING_RESTORE_DIR_NAME,
  REQUIRED_SCHEMA_TABLES,
  type StageRestoreOptions,
  type StageRestoreResult,
} from './types';

const RESTORE_TAR_HEADER_OVERHEAD_BYTES = 128 * 1024 * 1024; // 128 MiB
const PRE_RESTORE_KEEP_COUNT = 5;

let restoreStagingInFlight = false;
let restoreRestartPending = false;
const restoreStagingEndedListeners = new Set<() => void>();

export function isRestoreStagingInFlight(): boolean {
  return restoreStagingInFlight || restoreRestartPending;
}

export function isRestoreRestartPending(): boolean {
  return restoreRestartPending;
}

export function resetRestoreStateForTests(): void {
  restoreStagingInFlight = false;
  restoreRestartPending = false;
}

export function onRestoreStagingEnded(listener: () => void): () => void {
  restoreStagingEndedListeners.add(listener);
  return () => {
    restoreStagingEndedListeners.delete(listener);
  };
}

function notifyRestoreStagingEnded(): void {
  for (const listener of restoreStagingEndedListeners) {
    try {
      listener();
    } catch {
      // ignore listener errors
    }
  }
}

function fsyncPathBestEffort(targetPath: string, isDir = false): void {
  let fd: number | null = null;
  try {
    fd = openSync(targetPath, isDir ? 'r' : 'r+');
    fsyncSync(fd);
  } catch {
    // Some platforms/filesystems disallow fsync on directories or read-only descriptors
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // ignore close error
      }
    }
  }
}

function loadKnownMigrationJournal(): {
  knownHashes: Set<string>;
  maxJournalWhen: number;
} {
  const migrationsFolder = resolve(import.meta.dir, '../../../drizzle');
  const journalPath = join(migrationsFolder, 'meta', '_journal.json');
  const knownHashes = new Set<string>();
  let maxJournalWhen = 0;
  if (!existsSync(journalPath)) {
    return { knownHashes, maxJournalWhen };
  }
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as {
    entries?: Array<{ tag?: string; when?: number }>;
  };
  for (const entry of journal.entries ?? []) {
    if (typeof entry.when === 'number' && entry.when > maxJournalWhen) {
      maxJournalWhen = entry.when;
    }
    if (typeof entry.tag === 'string') {
      const sqlPath = join(migrationsFolder, `${entry.tag}.sql`);
      if (existsSync(sqlPath)) {
        const hash = createHash('sha256').update(readFileSync(sqlPath, 'utf8')).digest('hex');
        knownHashes.add(hash);
      }
    }
  }
  return { knownHashes, maxJournalWhen };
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

    // Validate Drizzle migration history so backups from a newer server binary or DBs with
    // missing/corrupt migration history cannot silently downgrade or brick startup.
    if (!tableNames.has('__drizzle_migrations')) {
      throw new Error('Backup database is missing __drizzle_migrations table');
    }
    const appliedMigrations = stagedDb
      .query('SELECT hash, created_at FROM "__drizzle_migrations"')
      .all() as Array<{ hash?: string; created_at?: number | string }>;
    if (appliedMigrations.length === 0) {
      throw new Error('Backup database has an empty __drizzle_migrations history');
    }
    const { knownHashes, maxJournalWhen } = loadKnownMigrationJournal();
    if (knownHashes.size > 0) {
      for (const row of appliedMigrations) {
        const hash = typeof row.hash === 'string' ? row.hash : '';
        const rawCreatedAt = Number(row.created_at ?? 0);
        const createdAt = LEGACY_REWRITTEN_WHEN_MAP.get(rawCreatedAt) ?? rawCreatedAt;
        if (!knownHashes.has(hash) && createdAt > maxJournalWhen) {
          throw new Error(
            'Backup database was created by a newer server version with unsupported migrations; upgrade the server before restoring'
          );
        }
      }
      const hasAnyKnown = appliedMigrations.some(
        (r) => typeof r.hash === 'string' && knownHashes.has(r.hash)
      );
      if (!hasAnyKnown) {
        throw new Error('Backup database migration history does not match this application');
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

    // Verify FTS5 index integrity (and auto-rebuild if rowid-drifted or corrupt)
    if (tableNames.has('books_fts')) {
      ensureBooksFts(stagedDb);
    }

    // Checkpoint and switch out of WAL so the staged file is completely self-contained
    stagedDb.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    stagedDb.exec('PRAGMA journal_mode = DELETE;');
  } finally {
    stagedDb.close();
  }
}

function countStagedCoverFiles(stagedCoversDir: string): number {
  if (!existsSync(stagedCoversDir)) return 0;
  let count = readdirSync(stagedCoversDir, { withFileTypes: true }).filter((e) =>
    e.isFile()
  ).length;
  const authorsDir = join(stagedCoversDir, 'authors');
  if (existsSync(authorsDir)) {
    count += readdirSync(authorsDir, { withFileTypes: true }).filter((e) => e.isFile()).length;
  }
  const historyDir = join(stagedCoversDir, 'history');
  if (existsSync(historyDir)) {
    for (const bookEntry of readdirSync(historyDir, { withFileTypes: true })) {
      if (!bookEntry.isDirectory()) continue;
      count += readdirSync(join(historyDir, bookEntry.name), { withFileTypes: true }).filter((e) =>
        e.isFile()
      ).length;
    }
  }
  return count;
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

  if (restoreStagingInFlight || restoreRestartPending) {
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
    const validation = await validateBackupArchiveEntries(archivePath, {
      signal: options.signal,
    });

    // Free disk space pre-check using actual uncompressed size + current live DB/covers size (`F-21`).
    try {
      const archiveBytes = statSync(archivePath).size;
      const liveDbBytes = existsSync(config.databasePath) ? statSync(config.databasePath).size : 0;
      const fsStats = statfsSync(config.backupsDir);
      const availableBytes = Number(fsStats.bavail) * Number(fsStats.bsize);
      const minRequiredBytes = Math.max(
        validation.totalUncompressedBytes + liveDbBytes + archiveBytes,
        16 * 1024 * 1024
      );
      if (Number.isFinite(availableBytes) && availableBytes < minRequiredBytes) {
        throw new Error(
          `Insufficient free disk space in DATA_DIR for restore (${Math.round(availableBytes / (1024 * 1024))} MiB free, need at least ${Math.round(minRequiredBytes / (1024 * 1024))} MiB)`
        );
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Insufficient free disk space')) {
        throw err;
      }
      // Ignore statfs unavailability on exotic filesystems
    }

    // 2. Extract into a temporary staging directory and validate SQLite integrity
    stageDir = uniqueTempDir(config.backupsDir, 'restore-stage');
    options.onProgress?.({
      stage: 'Extracting backup archive',
      percent: 22,
      currentFile: basename(archivePath),
    });
    try {
      await runTarWithGunzipLimit(
        archivePath,
        ['--no-same-owner', '--no-same-permissions', '-xf', '-', '-C', stageDir],
        {
          signal: options.signal,
          maxDecompressedBytes: MAX_RESTORE_UNCOMPRESSED_BYTES + RESTORE_TAR_HEADER_OVERHEAD_BYTES,
        }
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/unrecognized option|unknown option|illegal option/i.test(msg)) {
        await runTarWithGunzipLimit(archivePath, ['-xf', '-', '-C', stageDir], {
          signal: options.signal,
          maxDecompressedBytes: MAX_RESTORE_UNCOMPRESSED_BYTES + RESTORE_TAR_HEADER_OVERHEAD_BYTES,
        });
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

    const coverCount = countStagedCoverFiles(join(stageDir, 'covers'));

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

    prunePreRestoreBackups(config.backupsDir, PRE_RESTORE_KEEP_COUNT);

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
    fsyncPathBestEffort(config.backupsDir, true);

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
    if (restarting) {
      // Latch sticky guard until process exit so no HTTP writes or queued jobs sneak in
      // during the 300-650ms shutdown delay (`F-08`), including deferred batch restores.
      restoreRestartPending = true;
    }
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
    notifyRestoreStagingEnded();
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
  const dbDir = dirname(config.databasePath);
  mkdirSync(dbDir, { recursive: true });

  // Stage DB onto the same filesystem as config.databasePath BEFORE touching live DB or WAL/SHM
  // so a cross-device copy failure (e.g. ENOSPC) never destroys live uncheckpointed WAL data.
  // Keep pendingDbPath intact until the entire restore (DB + covers) succeeds and is fsynced.
  const stagedDbPath = `${config.databasePath}.restore-tmp`;
  const pendingCoversDir = join(pendingDir, 'covers');
  const hasPendingCovers = existsSync(pendingCoversDir);
  const pendingHistoryDir = join(pendingCoversDir, 'history');
  const hasPendingHistory = hasPendingCovers && existsSync(pendingHistoryDir);
  const stagedCoversDir = `${config.coversDir}.restore-tmp`;
  const pendingEbooksDir = join(pendingDir, 'ebooks');
  const hasPendingEbooks = Boolean(config.ebooksDir) && existsSync(pendingEbooksDir);
  const stagedEbooksDir = config.ebooksDir ? `${config.ebooksDir}.restore-tmp` : '';

  try {
    copyFileSync(pendingDbPath, stagedDbPath);
    fsyncPathBestEffort(stagedDbPath, false);

    // Stage covers onto config.coversDir's filesystem BEFORE deleting live covers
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
      if (hasPendingHistory) {
        const stagedHistoryDir = join(stagedCoversDir, 'history');
        mkdirSync(stagedHistoryDir, { recursive: true });
        for (const bookEntry of readdirSync(pendingHistoryDir, { withFileTypes: true })) {
          if (!bookEntry.isDirectory()) continue;
          const srcBookDir = join(pendingHistoryDir, bookEntry.name);
          const dstBookDir = join(stagedHistoryDir, bookEntry.name);
          mkdirSync(dstBookDir, { recursive: true });
          for (const fileEntry of readdirSync(srcBookDir, { withFileTypes: true })) {
            if (!fileEntry.isFile()) continue;
            copyFileSync(join(srcBookDir, fileEntry.name), join(dstBookDir, fileEntry.name));
          }
        }
      }
    }

    // Stage managed ebooks & alignment JSONs onto config.ebooksDir's filesystem
    if (hasPendingEbooks && stagedEbooksDir) {
      rmSync(stagedEbooksDir, { recursive: true, force: true });
      mkdirSync(stagedEbooksDir, { recursive: true });
      for (const bookEntry of readdirSync(pendingEbooksDir, { withFileTypes: true })) {
        if (!bookEntry.isDirectory() || bookEntry.name.startsWith('.')) continue;
        const srcBookDir = join(pendingEbooksDir, bookEntry.name);
        const dstBookDir = join(stagedEbooksDir, bookEntry.name);
        mkdirSync(dstBookDir, { recursive: true });
        for (const fileEntry of readdirSync(srcBookDir, { withFileTypes: true })) {
          if (!fileEntry.isFile() || fileEntry.name.startsWith('.')) continue;
          copyFileSync(join(srcBookDir, fileEntry.name), join(dstBookDir, fileEntry.name));
        }
      }
    }
  } catch (err) {
    // Clean up partial staging files and quarantine .pending-restore so the server boots
    // cleanly on the untouched live database instead of entering an infinite crash loop.
    rmSync(stagedDbPath, { force: true });
    rmSync(stagedCoversDir, { recursive: true, force: true });
    if (stagedEbooksDir) {
      rmSync(stagedEbooksDir, { recursive: true, force: true });
    }
    const failedDir = join(config.backupsDir, `${PENDING_RESTORE_DIR_NAME}-failed-${Date.now()}`);
    try {
      renameSync(pendingDir, failedDir);
    } catch {
      // Leave in place only if quarantine rename itself fails
    }
    console.error(
      `[backup] Failed to stage pending restore (live database left intact; quarantined at ${failedDir}):`,
      err
    );
    return false;
  }

  // Commit DB swap: flush staged DB dir, clear stale WAL/SHM, atomically rename, fsync dir
  fsyncPathBestEffort(dbDir, true);
  rmSync(`${config.databasePath}-wal`, { force: true });
  rmSync(`${config.databasePath}-shm`, { force: true });
  renameSync(stagedDbPath, config.databasePath);
  fsyncPathBestEffort(dbDir, true);

  // Commit covers swap (same filesystem now, so renameSync cannot throw EXDEV)
  if (hasPendingCovers) {
    mkdirSync(config.coversDir, { recursive: true });
    for (const entry of readdirSync(config.coversDir, { withFileTypes: true })) {
      // Preserve existing cover history when restoring an older backup that did not archive covers/history
      if (!hasPendingHistory && entry.name === 'history') continue;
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

  // Commit managed ebooks & alignments swap when present in backup
  if (hasPendingEbooks && config.ebooksDir && stagedEbooksDir) {
    mkdirSync(config.ebooksDir, { recursive: true });
    for (const entry of readdirSync(config.ebooksDir, { withFileTypes: true })) {
      rmSync(join(config.ebooksDir, entry.name), { recursive: true, force: true });
    }
    for (const entry of readdirSync(stagedEbooksDir, { withFileTypes: true })) {
      renameSync(join(stagedEbooksDir, entry.name), join(config.ebooksDir, entry.name));
    }
    rmSync(stagedEbooksDir, { recursive: true, force: true });
  }

  rmSync(pendingDir, { recursive: true, force: true });
  fsyncPathBestEffort(config.backupsDir, true);
  console.log('[backup] Restore applied successfully.');
  return true;
}

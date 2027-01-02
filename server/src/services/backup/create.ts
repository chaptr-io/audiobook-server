import { Database } from 'bun:sqlite';
import { existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { copyFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { assertSufficientDiskSpace } from '../../lib/disk-space';
import { createAbortError, isAbortError } from '../../lib/ffprobe';
import type { AppDependencies } from '../../types';
import { recordActivity } from '../activity-log';
import { computeDatabaseBreakdown, readTableCount } from './breakdown';
import { pruneScheduledBackups, writeBackupMetaCache } from './catalog';
import {
  createTarGzArchiveWithProgress,
  estimateTarStreamBytes,
  formatBackupTimestamp,
  uniqueTempDir,
} from './tar';
import type {
  BackupArchiveBreakdown,
  BackupDbCategorySummary,
  BackupItem,
  BackupManifest,
  CreateBackupOptions,
  CreateBackupResult,
} from './types';

export async function createBackup(
  deps: Pick<AppDependencies, 'config' | 'sqlite' | 'db'>,
  options: CreateBackupOptions
): Promise<CreateBackupResult> {
  const { config, sqlite, db } = deps;
  const includeCovers = options.includeCovers ?? true;
  const signal = options.signal;
  const onProgress = options.onProgress;
  const now = new Date();
  const backupStartMs = now.getTime();
  const createdAt = now.toISOString();

  const checkAborted = () => {
    if (signal?.aborted) {
      throw createAbortError('Backup cancelled');
    }
  };

  mkdirSync(config.backupsDir, { recursive: true });
  const liveDbBytes = existsSync(config.databasePath) ? statSync(config.databasePath).size : 0;
  await assertSufficientDiskSpace(
    config.backupsDir,
    Math.max(liveDbBytes * 2, 16 * 1024 * 1024),
    'backup creation'
  );
  const stageDir = uniqueTempDir(config.backupsDir, 'backup-stage');
  const baseFilename = `audiobook-backup-${formatBackupTimestamp(now)}-${options.trigger}.tar.gz`;
  let finalFilename = baseFilename;
  let finalPath = join(config.backupsDir, finalFilename);
  let counter = 1;
  while (existsSync(finalPath)) {
    finalFilename = `audiobook-backup-${formatBackupTimestamp(now)}-${options.trigger}-${counter}.tar.gz`;
    finalPath = join(config.backupsDir, finalFilename);
    counter += 1;
  }
  const tmpArchivePath = join(config.backupsDir, `.${finalFilename}.tmp-${Date.now()}`);

  try {
    checkAborted();
    onProgress?.({ stage: 'Snapshotting database…', percent: 5 });
    // Yield once so HTTP 202 and initial SSE toast flush before synchronous VACUUM INTO
    if (onProgress) {
      await new Promise<void>((r) => setTimeout(r, 0));
    }
    checkAborted();

    const dbSnapPath = join(stageDir, 'audiobooks.sqlite');
    // Atomic, consistent online SQLite snapshot (works cleanly under WAL mode)
    const escapedPath = dbSnapPath.replace(/'/g, "''");
    sqlite.exec(`VACUUM INTO '${escapedPath}';`);
    checkAborted();

    let dbBreakdown: BackupDbCategorySummary[] | undefined;
    let snapStats = { users: 0, libraries: 0, books: 0, tracks: 0 };
    const snapDb = new Database(dbSnapPath);
    try {
      // Remove any in-progress backup job row captured by VACUUM INTO so restoring this backup
      // does not produce a spurious "Interrupted by server restart" failed backup entry.
      try {
        snapDb
          .query(
            "DELETE FROM batch_jobs WHERE kind = 'backup' AND status IN ('queued', 'running', 'pausing', 'cancelling')"
          )
          .run();
      } catch {
        // batch_jobs may not exist in legacy snapshots
      }
      snapStats = {
        users: readTableCount(snapDb, 'users'),
        libraries: readTableCount(snapDb, 'libraries'),
        books: readTableCount(snapDb, 'books'),
        tracks: readTableCount(snapDb, 'tracks'),
      };
      dbBreakdown = computeDatabaseBreakdown(snapDb).categories.map((cat) => ({
        id: cat.id,
        label: cat.label,
        sizeBytes: cat.sizeBytes,
        rowCount: cat.rowCount,
      }));
    } catch {
      dbBreakdown = undefined;
    } finally {
      snapDb.close();
    }
    const dbSizeBytes = statSync(dbSnapPath).size;

    const coverFileSizes: number[] = [];
    let coverCount = 0;
    let coversSizeBytes = 0;
    if (includeCovers && existsSync(config.coversDir)) {
      const stageCoversDir = join(stageDir, 'covers');
      mkdirSync(stageCoversDir, { recursive: true });
      const coverEntries = (await readdir(config.coversDir, { withFileTypes: true })).filter(
        (entry) => entry.isFile() && !entry.name.startsWith('.')
      );
      const authorCoversDir = join(config.coversDir, 'authors');
      const authorCoverEntries = existsSync(authorCoversDir)
        ? (await readdir(authorCoversDir, { withFileTypes: true })).filter(
            (entry) => entry.isFile() && !entry.name.startsWith('.')
          )
        : [];
      const historyCoversDir = join(config.coversDir, 'history');
      const historyCoverSources: Array<{ name: string; srcPath: string; bookSubdir: string }> = [];
      if (existsSync(historyCoversDir)) {
        const bookDirs = (await readdir(historyCoversDir, { withFileTypes: true })).filter(
          (entry) => entry.isDirectory() && !entry.name.startsWith('.')
        );
        for (const bookDir of bookDirs) {
          const bookHistoryAbs = join(historyCoversDir, bookDir.name);
          try {
            const files = (await readdir(bookHistoryAbs, { withFileTypes: true })).filter(
              (entry) => entry.isFile() && !entry.name.startsWith('.')
            );
            for (const f of files) {
              historyCoverSources.push({
                name: `history/${bookDir.name}/${f.name}`,
                srcPath: join(bookHistoryAbs, f.name),
                bookSubdir: bookDir.name,
              });
            }
          } catch {
            // Skip unreadable history subdir
          }
        }
      }
      const allCoverSources: Array<{ name: string; srcPath: string }> = [
        ...coverEntries.map((entry) => ({
          name: entry.name,
          srcPath: join(config.coversDir, entry.name),
        })),
        ...authorCoverEntries.map((entry) => ({
          name: `authors/${entry.name}`,
          srcPath: join(authorCoversDir, entry.name),
        })),
        ...historyCoverSources.map(({ name, srcPath }) => ({ name, srcPath })),
      ];
      if (authorCoverEntries.length > 0) {
        mkdirSync(join(stageCoversDir, 'authors'), { recursive: true });
      }
      if (historyCoverSources.length > 0) {
        for (const subdir of new Set(historyCoverSources.map((s) => s.bookSubdir))) {
          mkdirSync(join(stageCoversDir, 'history', subdir), { recursive: true });
        }
      }
      const coverFiles: Array<{ name: string; srcPath: string; size: number }> = [];
      let totalCoversBytes = 0;
      const COVER_CONCURRENCY = 6;

      let statIdx = 0;
      const statWorkers = Array.from(
        { length: Math.min(COVER_CONCURRENCY, allCoverSources.length) },
        async () => {
          while (statIdx < allCoverSources.length) {
            checkAborted();
            const entry = allCoverSources[statIdx++]!;
            try {
              const st = await stat(entry.srcPath);
              coverFiles.push({ name: entry.name, srcPath: entry.srcPath, size: st.size });
              totalCoversBytes += st.size;
            } catch {
              // Skip unreadable/vanished cover file
            }
          }
        }
      );
      await Promise.all(statWorkers);
      checkAborted();

      const totalCovers = coverFiles.length;
      if (totalCovers > 0) {
        const copyStartMs = Date.now();
        let lastCoverEmitMs = 0;
        onProgress?.({
          stage: `Copying cover art (0/${totalCovers})…`,
          percent: 15,
          transferredBytes: 0,
          totalBytes: totalCoversBytes,
          transferBytesPerSec: null,
          currentFile: null,
        });

        let copyIdx = 0;
        const copyWorkers = Array.from(
          { length: Math.min(COVER_CONCURRENCY, totalCovers) },
          async () => {
            while (copyIdx < totalCovers) {
              checkAborted();
              const item = coverFiles[copyIdx++]!;
              try {
                await copyFile(item.srcPath, join(stageCoversDir, item.name));
              } catch (err) {
                if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
                  continue;
                }
                throw err;
              }
              coversSizeBytes += item.size;
              coverFileSizes.push(item.size);
              coverCount += 1;
              const nowMs = Date.now();
              if (
                onProgress &&
                (coverCount === totalCovers ||
                  coverCount % 25 === 0 ||
                  nowMs - lastCoverEmitMs >= 150)
              ) {
                lastCoverEmitMs = nowMs;
                const ratio =
                  totalCoversBytes > 0
                    ? coversSizeBytes / totalCoversBytes
                    : coverCount / totalCovers;
                const pct = 15 + Math.round(Math.min(1, ratio) * 25);
                const elapsedMs = nowMs - copyStartMs;
                const transferBytesPerSec =
                  elapsedMs >= 150 && coversSizeBytes > 0
                    ? Math.round((coversSizeBytes * 1000) / elapsedMs)
                    : null;
                onProgress({
                  stage: `Copying cover art (${coverCount}/${totalCovers})…`,
                  percent: pct,
                  transferredBytes: coversSizeBytes,
                  totalBytes: totalCoversBytes,
                  transferBytesPerSec,
                  currentFile: null,
                });
              }
            }
          }
        );
        await Promise.all(copyWorkers);
      }
    }

    const hasCovers = includeCovers && coverCount > 0;
    checkAborted();
    onProgress?.({
      stage: 'Writing manifest…',
      percent: hasCovers ? 42 : 25,
      transferredBytes: null,
      totalBytes: null,
      transferBytesPerSec: null,
      currentFile: null,
    });

    const manifest: BackupManifest = {
      version: 1,
      createdAt,
      trigger: options.trigger,
      includeCovers,
      dbSizeBytes,
      coverCount,
      coversSizeBytes,
      ...(dbBreakdown ? { dbBreakdown } : {}),
      stats: snapStats,
    };
    const manifestJson = JSON.stringify(manifest, null, 2);
    const manifestSizeBytes = Buffer.byteLength(manifestJson, 'utf8');
    writeFileSync(join(stageDir, 'manifest.json'), manifestJson, 'utf8');

    // Stage managed ebooks & Whisper alignment JSONs when present
    const ebookFileSizes: number[] = [];
    let hasStagedEbooksDir = false;
    if (config.ebooksDir && existsSync(config.ebooksDir)) {
      const stageEbooksDir = join(stageDir, 'ebooks');
      const bookDirs = (await readdir(config.ebooksDir, { withFileTypes: true })).filter(
        (entry) => entry.isDirectory() && !entry.name.startsWith('.')
      );
      for (const bookDir of bookDirs) {
        checkAborted();
        const srcBookDir = join(config.ebooksDir, bookDir.name);
        let files: Array<{ name: string; isFile(): boolean }> = [];
        try {
          files = (await readdir(srcBookDir, { withFileTypes: true })).filter(
            (entry) => entry.isFile() && !entry.name.startsWith('.')
          );
        } catch {
          continue;
        }
        if (files.length === 0) continue;
        const dstBookDir = join(stageEbooksDir, bookDir.name);
        mkdirSync(dstBookDir, { recursive: true });
        for (const f of files) {
          const srcPath = join(srcBookDir, f.name);
          try {
            const st = await stat(srcPath);
            if (!st.isFile() || st.size <= 0) continue;
            await copyFile(srcPath, join(dstBookDir, f.name));
            ebookFileSizes.push(st.size);
            hasStagedEbooksDir = true;
          } catch (err) {
            if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') continue;
            throw err;
          }
        }
      }
    }

    checkAborted();
    // Pack manifest.json first so `tar --occurrence=1` can read it without scanning the entire archive
    const tarEntries = ['manifest.json', 'audiobooks.sqlite'];
    const hasStagedCoversDir = includeCovers && existsSync(join(stageDir, 'covers'));
    if (hasStagedCoversDir) {
      tarEntries.push('covers');
    }
    if (hasStagedEbooksDir) {
      tarEntries.push('ebooks');
    }
    const expectedTarBytes = estimateTarStreamBytes(
      [manifestSizeBytes, dbSizeBytes, ...coverFileSizes, ...ebookFileSizes],
      (hasStagedCoversDir ? 1 : 0) + (hasStagedEbooksDir ? 1 : 0)
    );
    await createTarGzArchiveWithProgress({
      stageDir,
      entries: tarEntries,
      outputPath: tmpArchivePath,
      expectedUncompressedBytes: expectedTarBytes,
      percentStart: hasCovers ? 45 : 30,
      percentEnd: 95,
      signal,
      onProgress,
    });
    checkAborted();

    onProgress?.({
      stage: 'Finalizing backup…',
      percent: 95,
      transferredBytes: null,
      totalBytes: null,
      transferBytesPerSec: null,
      currentFile: null,
    });
    renameSync(tmpArchivePath, finalPath);

    const finalStat = statSync(finalPath);
    const sizeBytes = finalStat.size;
    let prunedCount = 0;
    if (options.trigger === 'scheduled' && options.keepCount && options.keepCount > 0) {
      prunedCount = pruneScheduledBackups(config.backupsDir, options.keepCount);
    }

    const breakdown: BackupArchiveBreakdown = {
      dbSizeBytes,
      coversSizeBytes,
      coverCount,
      manifestSizeBytes,
      uncompressedTotalBytes: dbSizeBytes + coversSizeBytes + manifestSizeBytes,
      compressedTotalBytes: sizeBytes,
      ...(dbBreakdown ? { dbCategories: dbBreakdown } : {}),
    };

    writeBackupMetaCache(finalPath, {
      version: 1,
      archiveSizeBytes: sizeBytes,
      archiveMtimeMs: finalStat.mtimeMs,
      manifest,
      breakdown,
    });

    const backup: BackupItem = {
      filename: finalFilename,
      sizeBytes,
      createdAt,
      trigger: options.trigger,
      includeCovers,
      manifest,
      breakdown,
    };

    if (options.trigger !== 'pre-restore') {
      recordActivity(db, {
        category: 'admin',
        action: 'backup.create',
        status: 'completed',
        summary: `Created ${options.trigger} backup ${finalFilename} (${(sizeBytes / (1024 * 1024)).toFixed(2)} MB${includeCovers ? `, ${coverCount} covers` : ', DB only'})`,
        actorUserId: options.actorUserId ?? null,
        actorUsername:
          options.actorUsername ?? (options.trigger === 'scheduled' ? 'Scheduler' : null),
        targetType: 'backup',
        targetId: finalFilename,
        targetLabel: finalFilename,
        details: {
          filename: finalFilename,
          trigger: options.trigger,
          includeCovers,
          sizeBytes,
          totalBytes: sizeBytes,
          dbSizeBytes: breakdown.dbSizeBytes,
          coversSizeBytes: breakdown.coversSizeBytes,
          coverCount,
          prunedCount,
          durationMs: Math.max(0, Date.now() - backupStartMs),
        },
      });
    }

    return { backup, prunedCount };
  } catch (err) {
    rmSync(tmpArchivePath, { force: true });
    if (options.trigger !== 'pre-restore') {
      const wasCancelled = isAbortError(err) || Boolean(signal?.aborted);
      recordActivity(db, {
        category: 'admin',
        action: 'backup.create',
        status: wasCancelled ? 'cancelled' : 'failed',
        summary: wasCancelled
          ? `Cancelled ${options.trigger} backup`
          : `Failed to create ${options.trigger} backup: ${err instanceof Error ? err.message : String(err)}`,
        actorUserId: options.actorUserId ?? null,
        actorUsername:
          options.actorUsername ?? (options.trigger === 'scheduled' ? 'Scheduler' : null),
        targetType: 'backup',
        details: {
          trigger: options.trigger,
          includeCovers,
          durationMs: Math.max(0, Date.now() - backupStartMs),
          error: err instanceof Error ? err.message : String(err),
        },
      });
    }
    throw err;
  } finally {
    rmSync(stageDir, { recursive: true, force: true });
  }
}

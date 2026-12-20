import { Database } from 'bun:sqlite';
import { existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { copyFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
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
    const dbSizeBytes = statSync(dbSnapPath).size;
    checkAborted();

    let dbBreakdown: BackupDbCategorySummary[] | undefined;
    const snapDb = new Database(dbSnapPath, { readonly: true });
    try {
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
      const allCoverSources: Array<{ name: string; srcPath: string }> = [
        ...coverEntries.map((entry) => ({
          name: entry.name,
          srcPath: join(config.coversDir, entry.name),
        })),
        ...authorCoverEntries.map((entry) => ({
          name: `authors/${entry.name}`,
          srcPath: join(authorCoversDir, entry.name),
        })),
      ];
      if (authorCoverEntries.length > 0) {
        mkdirSync(join(stageCoversDir, 'authors'), { recursive: true });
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
      stats: {
        users: readTableCount(sqlite, 'users'),
        libraries: readTableCount(sqlite, 'libraries'),
        books: readTableCount(sqlite, 'books'),
        tracks: readTableCount(sqlite, 'tracks'),
      },
    };
    const manifestJson = JSON.stringify(manifest, null, 2);
    const manifestSizeBytes = Buffer.byteLength(manifestJson, 'utf8');
    writeFileSync(join(stageDir, 'manifest.json'), manifestJson, 'utf8');

    checkAborted();
    // Pack manifest.json first so `tar --occurrence=1` can read it without scanning the entire archive
    const tarEntries = ['manifest.json', 'audiobooks.sqlite'];
    const hasStagedCoversDir = includeCovers && existsSync(join(stageDir, 'covers'));
    if (hasStagedCoversDir) {
      tarEntries.push('covers');
    }
    const expectedTarBytes = estimateTarStreamBytes(
      [manifestSizeBytes, dbSizeBytes, ...coverFileSizes],
      hasStagedCoversDir ? 1 : 0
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

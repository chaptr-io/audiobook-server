import { mkdirSync } from 'node:fs';
import { and, inArray, isNotNull, isNull } from 'drizzle-orm';
import { createApp } from './app';
import { syncBookSidecars } from './routes/browse/shared';
import { createConfig } from './config';
import { createDatabase, runMigrations } from './db';
import { books } from './db/schema';
import { DEFAULT_ANDROID_APK_MOUNT_DIR } from './lib/android-apk';
import { warmCoverPalettes } from './lib/cover-palette';
import { warmCoverThumbnails } from './lib/cover-thumbs';
import { queryInChunks } from './lib/sql-chunks';
import { AndroidApkWatcher } from './services/android-apk-watcher';
import { applyPendingRestoreIfPresent } from './services/backup';
import { BatchJobManager } from './services/batch-jobs';
import { MetadataEmbedder } from './services/embedder';
import { EventBus } from './services/events';
import { HardcoverSyncService } from './services/hardcover-sync';
import { ensureDefaultLibrary } from './services/libraries';
import {
  DAILY_MAINTENANCE_INTERVAL_MS,
  runDailyMaintenance,
  shouldRunDailyMaintenanceCatchUp,
} from './services/maintenance';
import { backfillBookRelations, dedupeTypographicEntities } from './services/relations';
import { LibraryScanner } from './services/scanner';
import { TaskScheduler } from './services/scheduler';
import { installConsoleLogCapture } from './services/server-logs';
import {
  sweepLibraryAndInboxTemps,
  sweepStartupOsAndBackupTemps,
} from './services/startup-temp-sweep';
import { UserRemoteSyncService } from './services/user-remote-sync';
import type { AppDependencies } from './types';

const config = createConfig();
installConsoleLogCapture({ format: config.LOG_FORMAT });
mkdirSync(config.DATA_DIR, { recursive: true });
mkdirSync(config.coversDir, { recursive: true });
mkdirSync(config.coverThumbsDir, { recursive: true });
mkdirSync(config.backupsDir, { recursive: true });

applyPendingRestoreIfPresent(config);

const processStartedAtMs = Date.now();
const startupSweep = sweepStartupOsAndBackupTemps(config, { cutoffMs: processStartedAtMs });
if (startupSweep.removedOsTemp > 0 || startupSweep.removedBackupTemp > 0) {
  console.log(
    `[startup-sweep] Removed ${startupSweep.removedOsTemp} OS temp artifact(s) and ${startupSweep.removedBackupTemp} backup staging artifact(s).`
  );
}

const conn = createDatabase(config.databasePath);
runMigrations(conn.db);
ensureDefaultLibrary(conn.db, conn.sqlite, config.AUDIOBOOKS_DIR);
backfillBookRelations(conn.db, conn.sqlite);
const deduped = dedupeTypographicEntities(conn.db, conn.sqlite);
if (deduped.mergedSeries > 0 || deduped.mergedAuthors > 0 || deduped.mergedNarrators > 0) {
  console.log(
    `[startup] Merged typographic duplicates: ${deduped.mergedSeries} series, ${deduped.mergedAuthors} authors, ${deduped.mergedNarrators} narrators`
  );
  if (deduped.affectedBookIds.length > 0) {
    syncBookSidecars({ db: conn.db, config }, deduped.affectedBookIds);
  }
}

const events = new EventBus();
const scanner = new LibraryScanner(config, conn.db, conn.sqlite, events);
const embedder = new MetadataEmbedder(config, conn.db, events);
let shuttingDown = false;
const batchJobs = new BatchJobManager(
  config,
  conn.db,
  conn.sqlite,
  scanner,
  embedder,
  events,
  () => deps.fetchFn ?? fetch
);
const deps: AppDependencies = {
  config,
  db: conn.db,
  sqlite: conn.sqlite,
  scanner,
  events,
  embedder,
  batchJobs,
  refreshGraceCache: new Map(),
  isShuttingDown: () => shuttingDown,
  onRequestRestart: () => {
    setTimeout(() => {
      void shutdown('RESTORE').catch((err) => {
        console.error('[server] Shutdown failed after RESTORE:', err);
        process.exit(1);
      });
    }, 300);
  },
};
deps.scheduler = new TaskScheduler(deps);
deps.scheduler.ensureDefaultSchedules();
deps.hardcoverSync = new HardcoverSyncService(config, conn.db, () => deps.fetchFn ?? fetch);
deps.userRemoteSync = new UserRemoteSyncService(deps);
const thumbWarmController = new AbortController();

const warmBookCoversByIds = (bookIds: string[]) => {
  if (bookIds.length === 0) return;
  try {
    const rows = queryInChunks(bookIds, (chunk) =>
      conn.db
        .select({ id: books.id, coverPath: books.coverPath })
        .from(books)
        .where(inArray(books.id, chunk))
        .all()
    ).filter((row): row is { id: string; coverPath: string } => Boolean(row.coverPath));
    if (rows.length === 0) return;
    void warmCoverThumbnails(
      config.coversDir,
      rows.map((row) => ({ bookId: row.id, coverPath: row.coverPath })),
      { signal: thumbWarmController.signal }
    ).catch((err) => {
      console.error('Cover thumbnail pre-warming failed:', err);
    });
  } catch (err) {
    console.error('Failed to queue cover thumbnail pre-warming:', err);
  }
};

scanner.setOnNewBooksScanned((bookIds) => {
  deps.batchJobs.startBatchAnalyzeLoudness(bookIds);
  warmBookCoversByIds(bookIds);
});

const app = createApp(deps);
const recoveredScans = scanner.recoverStaleScanRuns();
if (recoveredScans > 0) {
  console.log(`Marked ${recoveredScans} stale scan run(s) as aborted after restart.`);
}
const apkWatcher = new AndroidApkWatcher(config.ANDROID_APK_PATH, events, {
  fallbackDirs: [DEFAULT_ANDROID_APK_MOUNT_DIR],
});
apkWatcher.start();
deps.scheduler.start();
deps.userRemoteSync.start();

const dailyMaintenanceCatchUpTimer = shouldRunDailyMaintenanceCatchUp(conn.db)
  ? setTimeout(() => {
      if (shuttingDown) return;
      void runDailyMaintenance({
        db: conn.db,
        sqlite: conn.sqlite,
        coversDir: config.coversDir,
      }).catch((err) => {
        console.error('[server] Daily maintenance catch-up failed:', err);
      });
    }, 30_000)
  : null;
dailyMaintenanceCatchUpTimer?.unref?.();
const dailyMaintenanceTimer = setInterval(() => {
  if (shuttingDown) return;
  void runDailyMaintenance({
    db: conn.db,
    sqlite: conn.sqlite,
    coversDir: config.coversDir,
  }).catch((err) => {
    console.error('[server] Daily maintenance failed:', err);
  });
}, DAILY_MAINTENANCE_INTERVAL_MS);
dailyMaintenanceTimer.unref?.();

const server = Bun.serve({
  port: config.PORT,
  idleTimeout: 255,
  maxRequestBodySize: 10 * 1024 * 1024 * 1024, // 10 GiB for large audiobook uploads
  fetch(req, srv) {
    return app.fetch(req, { remoteAddress: srv.requestIP(req)?.address });
  },
});

console.log(`Advanced Audiobook Server API listening on http://0.0.0.0:${server.port}`);
if (config.ENABLE_API_DOCS) {
  console.log(`OpenAPI docs available at http://localhost:${server.port}/api/docs`);
}

const thumbWarmTimer = setTimeout(() => {
  try {
    const libTempSweep = sweepLibraryAndInboxTemps(
      { config, db: conn.db },
      { cutoffMs: processStartedAtMs }
    );
    if (libTempSweep.removedLibraryTemp > 0) {
      console.log(
        `[startup-sweep] Removed ${libTempSweep.removedLibraryTemp} orphaned temp file(s) from library/inbox directories.`
      );
    }
  } catch (err) {
    console.warn('[startup-sweep] Library/inbox temp sweep failed:', err);
  }
  try {
    const rows = conn.db
      .select({ id: books.id, coverPath: books.coverPath })
      .from(books)
      .where(isNotNull(books.coverPath))
      .all()
      .filter((row): row is { id: string; coverPath: string } => Boolean(row.coverPath));
    if (rows.length > 0) {
      void warmCoverThumbnails(
        config.coversDir,
        rows.map((row) => ({ bookId: row.id, coverPath: row.coverPath })),
        { signal: thumbWarmController.signal }
      )
        .then((res) => {
          if (res.generated > 0) {
            console.log(`Pre-warmed ${res.generated} cover thumbnail(s).`);
          }
        })
        .catch((err) => {
          console.error('Startup cover thumbnail pre-warming failed:', err);
        });
    }

    const unpalettedRows = conn.db
      .select({ id: books.id, coverPath: books.coverPath })
      .from(books)
      .where(and(isNotNull(books.coverPath), isNull(books.coverPaletteJson)))
      .all()
      .filter((row): row is { id: string; coverPath: string } => Boolean(row.coverPath));
    if (unpalettedRows.length > 0) {
      void warmCoverPalettes(
        conn.db,
        config.coversDir,
        unpalettedRows.map((row) => ({ bookId: row.id, coverPath: row.coverPath })),
        { signal: thumbWarmController.signal }
      )
        .then((res) => {
          if (res.generated > 0) {
            console.log(`Backfilled ${res.generated} book cover palette(s).`);
          }
        })
        .catch((err) => {
          console.error('Startup cover palette backfill failed:', err);
        });
    }
  } catch (err) {
    console.error('Failed to start cover thumbnail/palette pre-warming:', err);
  }
}, 1500);

const shutdown = async (signal: string) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[server] Received ${signal}; starting graceful shutdown...`);
  clearTimeout(thumbWarmTimer);
  if (dailyMaintenanceCatchUpTimer) clearTimeout(dailyMaintenanceCatchUpTimer);
  clearInterval(dailyMaintenanceTimer);
  thumbWarmController.abort();
  deps.scheduler?.stop();
  deps.userRemoteSync?.stop();
  deps.hardcoverSync?.shutdown();
  apkWatcher?.stop();

  // Immediately stop accepting new HTTP connections while draining in-flight requests
  const serverStopPromise = Promise.resolve()
    .then(() => server.stop())
    .catch(() => {});

  // Cancel any in-flight scans, embeds, and batch jobs (allow up to 15s for file rollbacks)
  try {
    const cancelTasks: Array<Promise<unknown>> = [];
    for (const activeScan of scanner.getActiveScanProgress()) {
      cancelTasks.push(scanner.cancelScan({ runId: activeScan.runId }, 12_000));
    }
    for (const job of embedder.getActiveJobs()) {
      cancelTasks.push(embedder.cancelEmbed(job.bookId, 12_000));
    }
    for (const job of deps.batchJobs.getActiveJobs()) {
      cancelTasks.push(deps.batchJobs.cancelJob(job.jobId, 12_000));
    }
    if (cancelTasks.length > 0) {
      await Promise.race([
        Promise.allSettled(cancelTasks),
        new Promise((resolve) => setTimeout(resolve, 15_000)),
      ]);
    }
  } catch {
    // ignore job cancellation errors during shutdown
  }

  // Ensure any still-active batch jobs flush their latest completed item progress before DB close
  deps.batchJobs.persistActiveSnapshots();
  deps.batchJobs.dispose();

  events.emitShutdown();

  try {
    await Promise.race([serverStopPromise, new Promise((resolve) => setTimeout(resolve, 5000))]);
  } catch {
    // ignore stop errors during shutdown
  }
  conn.close();
  process.exit(0);
};

process.on('SIGINT', () => {
  void shutdown('SIGINT').catch((err) => {
    console.error('[server] Shutdown failed on SIGINT:', err);
    process.exit(1);
  });
});
process.on('SIGTERM', () => {
  void shutdown('SIGTERM').catch((err) => {
    console.error('[server] Shutdown failed on SIGTERM:', err);
    process.exit(1);
  });
});

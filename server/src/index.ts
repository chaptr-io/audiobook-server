import { mkdirSync } from 'node:fs';
import { and, inArray, isNotNull, isNull } from 'drizzle-orm';
import { createApp } from './app';
import { syncBookSidecars } from './services/sidecar-sync';
import { createConfig } from './config';
import { createDatabase, runMigrations } from './db';
import { books } from './db/schema';
import { DEFAULT_ANDROID_APK_MOUNT_DIR } from './lib/android-apk';
import { warmCoverPalettes } from './lib/cover-palette';
import { warmCoverThumbnails } from './lib/cover-thumbs';
import { queryInChunks } from './lib/sql-chunks';
import { setBlockedInternalOrigins } from './lib/url-safety';
import { AndroidApkWatcher } from './services/android-apk-watcher';
import { applyPendingRestoreIfPresent } from './services/backup';
import { BatchJobManager } from './services/batch-jobs';
import { MetadataEmbedder } from './services/embedder';
import { EventBus } from './services/events';
import { HardcoverSyncService } from './services/hardcover-sync';
import { flushPersistedInboxScanCache } from './services/inbox';
import { ensureDefaultLibrary } from './services/libraries';
import {
  DAILY_MAINTENANCE_INTERVAL_MS,
  runDailyMaintenance,
  shouldRunDailyMaintenanceCatchUp,
} from './services/maintenance';
import {
  backfillBookRelations,
  dedupeTypographicEntities,
  migrateDramatizedSeriesAndBooks,
} from './services/relations';
import { LibraryScanner } from './services/scanner';
import { TaskScheduler } from './services/scheduler';
import { installConsoleLogCapture } from './services/server-logs';
import {
  sweepLibraryAndInboxTempsAsync,
  sweepStartupOsAndBackupTemps,
} from './services/startup-temp-sweep';
import { UserRemoteSyncService } from './services/user-remote-sync';
import type { AppDependencies } from './types';

const config = createConfig();
setBlockedInternalOrigins([config.DOCKER_PROXY_URL]);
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
runMigrations(conn.db, undefined, { backupsDir: config.backupsDir });
ensureDefaultLibrary(conn.db, conn.sqlite, config.AUDIOBOOKS_DIR);
backfillBookRelations(conn.db, conn.sqlite);
const deduped = dedupeTypographicEntities(conn.db, conn.sqlite);
if (deduped.mergedSeries > 0 || deduped.mergedAuthors > 0 || deduped.mergedNarrators > 0) {
  console.log(
    `[startup] Merged typographic duplicates: ${deduped.mergedSeries} series, ${deduped.mergedAuthors} authors, ${deduped.mergedNarrators} narrators`
  );
  if (deduped.affectedBookIds.length > 0) {
    await syncBookSidecars({ db: conn.db, config }, deduped.affectedBookIds);
  }
}

const dramatizedMigrated = migrateDramatizedSeriesAndBooks(conn.db, conn.sqlite);
if (
  dramatizedMigrated.mergedSeries > 0 ||
  dramatizedMigrated.renamedSeries > 0 ||
  dramatizedMigrated.updatedBooks > 0
) {
  console.log(
    `[startup] Migrated dramatized editions: ${dramatizedMigrated.mergedSeries} merged series, ${dramatizedMigrated.renamedSeries} renamed series, ${dramatizedMigrated.updatedBooks} books`
  );
  if (dramatizedMigrated.affectedBookIds.length > 0) {
    await syncBookSidecars({ db: conn.db, config }, dramatizedMigrated.affectedBookIds);
  }
}

const events = new EventBus();
const scanner = new LibraryScanner(config, conn.db, conn.sqlite, events);
const embedder = new MetadataEmbedder(config, conn.db, events);
let shuttingDown = false;
const shutdownController = new AbortController();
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
  shutdownSignal: shutdownController.signal,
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
  if (shuttingDown) return;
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

let activeDailyMaintenancePromise: Promise<unknown> | null = null;
const triggerDailyMaintenance = (label: string) => {
  if (shuttingDown || activeDailyMaintenancePromise) return;
  const run = runDailyMaintenance({
    db: conn.db,
    sqlite: conn.sqlite,
    coversDir: config.coversDir,
  })
    .catch((err) => {
      console.error(`[server] ${label} failed:`, err);
    })
    .finally(() => {
      if (activeDailyMaintenancePromise === run) {
        activeDailyMaintenancePromise = null;
      }
    });
  activeDailyMaintenancePromise = run;
};

const dailyMaintenanceCatchUpTimer = shouldRunDailyMaintenanceCatchUp(conn.db)
  ? setTimeout(() => {
      triggerDailyMaintenance('Daily maintenance catch-up');
    }, 30_000)
  : null;
dailyMaintenanceCatchUpTimer?.unref?.();
const dailyMaintenanceTimer = setInterval(() => {
  triggerDailyMaintenance('Daily maintenance');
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
  void sweepLibraryAndInboxTempsAsync(
    { config, db: conn.db },
    { cutoffMs: processStartedAtMs, signal: shutdownController.signal }
  )
    .then((libTempSweep) => {
      if (libTempSweep.removedLibraryTemp > 0) {
        console.log(
          `[startup-sweep] Removed ${libTempSweep.removedLibraryTemp} orphaned temp file(s) from library/inbox directories.`
        );
      }
    })
    .catch((err) => {
      console.warn('[startup-sweep] Library/inbox temp sweep failed:', err);
    });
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
  shutdownController.abort();
  deps.scheduler?.stop();
  apkWatcher?.stop();
  // Prevent any queued batch jobs from starting while draining
  deps.batchJobs.dispose();
  // Immediately close SSE streams so graceful server.stop() can drain promptly
  events.emitShutdown();

  // Immediately stop accepting new HTTP connections while draining in-flight requests
  let serverStopped = false;
  const serverStopPromise = Promise.resolve()
    .then(() => server.stop())
    .then(() => {
      serverStopped = true;
    })
    .catch(() => {
      serverStopped = true;
    });

  // Cancel any in-flight scans, embeds, batch jobs, and sync services inside a bounded
  // 10s budget (well within Docker's stop_grace_period so SQLite always checkpoints cleanly)
  try {
    const cancelTasks: Array<Promise<unknown>> = [];
    for (const activeScan of scanner.getActiveScanProgress()) {
      cancelTasks.push(scanner.cancelScan({ runId: activeScan.runId }, 8_000));
    }
    for (const job of embedder.getActiveJobs()) {
      cancelTasks.push(embedder.cancelEmbed(job.bookId, 8_000));
    }
    for (const job of deps.batchJobs.getActiveJobs()) {
      cancelTasks.push(deps.batchJobs.cancelJob(job.jobId, 8_000));
    }
    if (deps.userRemoteSync) {
      cancelTasks.push(deps.userRemoteSync.stop(8_000));
    }
    if (deps.hardcoverSync) {
      cancelTasks.push(deps.hardcoverSync.shutdown(8_000));
    }
    if (activeDailyMaintenancePromise) {
      cancelTasks.push(activeDailyMaintenancePromise);
    }
    if (cancelTasks.length > 0) {
      await Promise.race([
        Promise.allSettled(cancelTasks),
        new Promise((resolve) => setTimeout(resolve, 10_000)),
      ]);
    }
  } catch {
    // ignore job cancellation errors during shutdown
  }

  // Ensure any still-active batch jobs flush their latest completed item progress before DB close
  deps.batchJobs.persistActiveSnapshots();
  flushPersistedInboxScanCache(conn.db);

  // Allow up to 3s for remaining HTTP responses to finish; force-close lingering sockets
  // before closing SQLite so active requests cannot hold read locks or hit SQLITE_MISUSE.
  try {
    await Promise.race([serverStopPromise, new Promise((resolve) => setTimeout(resolve, 3_000))]);
    if (!serverStopped) {
      await Promise.resolve()
        .then(() => server.stop(true))
        .catch(() => {});
    }
  } catch {
    // ignore stop errors during shutdown
  }
  conn.close();
  process.exit(0);
};

const emergencyCrashShutdown = (kind: string, err: unknown) => {
  console.error(`[server] Fatal ${kind}:`, err);
  if (!shuttingDown) {
    shuttingDown = true;
    try {
      deps.batchJobs.persistActiveSnapshots();
      flushPersistedInboxScanCache(conn.db);
    } catch {
      // ignore during crash exit
    }
    try {
      conn.close();
    } catch {
      // ignore during crash exit
    }
  }
  process.exit(1);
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
process.on('uncaughtException', (err) => {
  emergencyCrashShutdown('uncaughtException', err);
});
process.on('unhandledRejection', (reason) => {
  emergencyCrashShutdown('unhandledRejection', reason);
});

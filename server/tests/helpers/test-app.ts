import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../../src/app';
import { type AppConfig, createConfig } from '../../src/config';
import { createDatabase, runMigrations } from '../../src/db';
import { resetRestoreStateForTests } from '../../src/services/backup';
import { BatchJobManager } from '../../src/services/batch-jobs';
import { MetadataEmbedder } from '../../src/services/embedder';
import { EventBus } from '../../src/services/events';
import { HardcoverSyncService } from '../../src/services/hardcover-sync';
import { ensureDefaultLibrary } from '../../src/services/libraries';
import { backfillBookRelations } from '../../src/services/relations';
import { LibraryScanner } from '../../src/services/scanner';
import { UserRemoteSyncService } from '../../src/services/user-remote-sync';
import type { AppDependencies } from '../../src/types';

export interface TestContext {
  rootDir: string;
  dataDir: string;
  audiobooksDir: string;
  config: AppConfig;
  deps: AppDependencies;
  app: ReturnType<typeof createApp>;
  cleanup: () => void;
}

export function createTestContext(envOverrides: Record<string, string> = {}): TestContext {
  resetRestoreStateForTests();
  const rootDir = mkdtempSync(join(tmpdir(), 'audiobook-test-'));
  const dataDir = join(rootDir, 'data');
  const audiobooksDir = join(rootDir, 'audiobooks');
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(join(dataDir, 'covers'), { recursive: true });
  mkdirSync(audiobooksDir, { recursive: true });

  const config = createConfig({
    NODE_ENV: 'test',
    JWT_SECRET: 'test-jwt-secret-that-is-plenty-long-123456',
    ALLOW_REGISTRATION: 'true',
    COOKIE_SECURE: 'false',
    ACCESS_TOKEN_TTL_SEC: '900',
    REFRESH_TOKEN_TTL_DAYS: '30',
    REFRESH_GRACE_SEC: '20',
    DATA_DIR: dataDir,
    AUDIOBOOKS_DIR: audiobooksDir,
    SCAN_CONCURRENCY: '2',
    ...envOverrides,
  });

  const conn = createDatabase(config.databasePath);
  runMigrations(conn.db);
  ensureDefaultLibrary(conn.db, conn.sqlite, config.AUDIOBOOKS_DIR);
  backfillBookRelations(conn.db, conn.sqlite);

  const events = new EventBus();
  const scanner = new LibraryScanner(config, conn.db, conn.sqlite, events);
  const embedder = new MetadataEmbedder(config, conn.db, events);
  const deps: AppDependencies = {
    config,
    db: conn.db,
    sqlite: conn.sqlite,
    scanner,
    events,
    embedder,
    batchJobs: null as unknown as BatchJobManager,
    refreshGraceCache: new Map(),
  };
  deps.batchJobs = new BatchJobManager(
    config,
    conn.db,
    conn.sqlite,
    scanner,
    embedder,
    events,
    () => deps.fetchFn ?? fetch
  );
  deps.hardcoverSync = new HardcoverSyncService(config, conn.db, () => deps.fetchFn ?? fetch);
  deps.userRemoteSync = new UserRemoteSyncService(deps);

  const app = createApp(deps);

  return {
    rootDir,
    dataDir,
    audiobooksDir,
    config,
    deps,
    app,
    cleanup: () => {
      resetRestoreStateForTests();
      void deps.userRemoteSync?.stop(0);
      void deps.hardcoverSync?.shutdown(0);
      conn.close();
      rmSync(rootDir, { recursive: true, force: true });
    },
  };
}

export function extractCookieHeader(res: Response): string {
  const setCookies = res.headers.getSetCookie?.() ?? [];
  return setCookies
    .map((sc) => sc.split(';')[0]!)
    .filter(Boolean)
    .join('; ');
}

export async function registerUser(
  app: ReturnType<typeof createApp>,
  username: string,
  password = 'password1234',
  deviceName = 'Test Device'
) {
  const res = await app.request('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password, deviceName, setCookies: true, includeTokens: true }),
  });
  const body = (await res.json()) as {
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
    sessionId: string;
    user: { id: string; username: string; role: 'admin' | 'user' };
    error?: string;
  };
  return { res, body, cookieHeader: extractCookieHeader(res) };
}

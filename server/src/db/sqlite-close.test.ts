import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHealthRoutes } from '../routes/health';
import type { AppDependencies } from '../types';
import { createDatabase } from './index';

describe('SQLite graceful close & health draining', () => {
  test('createDatabase().close() checkpoints and truncates WAL on file DB', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sqlite-close-'));
    const dbFile = join(dir, 'test.sqlite');
    try {
      const conn = createDatabase(dbFile);
      conn.sqlite.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, val TEXT);');
      conn.sqlite.exec("INSERT INTO t (val) VALUES ('hello');");
      conn.close();

      const walPath = `${dbFile}-wal`;
      if (existsSync(walPath)) {
        expect(statSync(walPath).size).toBe(0);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('createDatabase(":memory:").close() succeeds cleanly', () => {
    const conn = createDatabase(':memory:');
    conn.sqlite.exec('SELECT 1;');
    expect(() => conn.close()).not.toThrow();
  });

  test('GET /health returns 200 normally and 503 when shutting down', async () => {
    const conn = createDatabase(':memory:');
    let draining = false;
    try {
      const router = createHealthRoutes({
        sqlite: conn.sqlite,
        isShuttingDown: () => draining,
      } as unknown as AppDependencies);

      const okRes = await router.request('/health');
      expect(okRes.status).toBe(200);

      draining = true;
      const drainRes = await router.request('/health');
      expect(drainRes.status).toBe(503);
    } finally {
      conn.close();
    }
  });
});

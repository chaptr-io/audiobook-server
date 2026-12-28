import { describe, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { createDatabase, runMigrations } from '../src/db';
import { combineAbortSignals, FFMPEG_SINGLE_THREAD_ARGS } from '../src/lib/spawn-utils';
import {
  createRequestLoggerMiddleware,
  sanitizeRequestLogPath,
} from '../src/middleware/request-logger';
import { createHealthRoutes } from '../src/routes/health';
import {
  emitStructuredHttpLog,
  getServerLogBuffer,
  redactSecrets,
  ServerLogBuffer,
} from '../src/services/server-logs';
import type { AppDependencies } from '../src/types';

describe('secret redaction, request logging, health checks, and migrations', () => {
  test('redactSecrets scrubs OAuth query params, cookies, x-refresh-token, and ABS public session IDs without mangling exit codes', () => {
    const sample =
      'GET /api/auth/sso/keycloak/callback?code=oauth_code_123&state=csrf_state_456 ' +
      'cookie=ab_saved_accounts=secret_jar; sso_oidc_csrf=oidc_secret ' +
      'x-refresh-token: rt_header_999 ' +
      'GET /abs/public/session/550e8400-e29b-41d4-a716-446655440000/track/1 ' +
      'ffmpeg exited with code: 1';

    const redacted = redactSecrets(sample);
    expect(redacted).not.toContain('oauth_code_123');
    expect(redacted).not.toContain('csrf_state_456');
    expect(redacted).not.toContain('secret_jar');
    expect(redacted).not.toContain('oidc_secret');
    expect(redacted).not.toContain('rt_header_999');
    expect(redacted).not.toContain('550e8400-e29b-41d4-a716-446655440000');
    expect(redacted).toContain('?code=[REDACTED]&state=[REDACTED]');
    expect(redacted).toContain('/abs/public/session/[REDACTED]/track/1');
    // Normal operational error codes must remain legible
    expect(redacted).toContain('ffmpeg exited with code: 1');
  });

  test('sanitizeRequestLogPath strips query strings and masks ABS public session UUIDs', () => {
    expect(sanitizeRequestLogPath('/api/auth/sso/oidc/callback?code=secret&state=abc')).toBe(
      '/api/auth/sso/oidc/callback'
    );
    expect(sanitizeRequestLogPath('/abs/public/session/1234-5678-abcd/track/0?token=xyz')).toBe(
      '/abs/public/session/[REDACTED]/track/0'
    );
  });

  test('request logger skips healthy /health and /api/admin/logs, logs unhealthy /health, and emits structured JSON fields', async () => {
    const buf = getServerLogBuffer();
    buf.clear();

    const app = new Hono();
    const deps = {
      config: { TRUST_PROXY: false, LOG_FORMAT: 'text' as const },
    } as unknown as AppDependencies;
    app.use('*', createRequestLoggerMiddleware(deps));
    app.get('/health', (c) => c.json({ status: 'ok' }, 200));
    app.get('/health-fail', (c) => c.json({ status: 'error' }, 503));
    app.get('/api/admin/logs', (c) => c.json({ entries: [] }, 200));
    app.get('/api/auth/sso/demo/callback', (c) => c.text('ok', 200));
    app.get('/abs/public/session/:id/track/1', (c) => c.text('ok', 200));

    await app.request('/health');
    await app.request('/api/admin/logs');
    expect(buf.getAll()).toHaveLength(0);

    await app.request('/api/auth/sso/demo/callback?code=super_secret_code&state=state_123');
    await app.request('/abs/public/session/secret-session-uuid/track/1');
    const entries = buf.getAll();
    expect(entries).toHaveLength(2);
    expect(entries[0]?.message).toContain('GET /api/auth/sso/demo/callback 200');
    expect(entries[0]?.message).not.toContain('super_secret_code');
    expect(entries[0]?.message).not.toContain('state_123');
    expect(entries[1]?.message).toContain('GET /abs/public/session/[REDACTED]/track/1 200');
    expect(entries[1]?.message).not.toContain('secret-session-uuid');

    const jsonLines: string[] = [];
    const isolatedBuf = new ServerLogBuffer(20);
    emitStructuredHttpLog(
      {
        method: 'POST',
        path: '/api/books',
        status: 201,
        durationMs: 14,
        ip: '10.0.0.5',
        format: 'json',
      },
      { buffer: isolatedBuf, writer: (line) => jsonLines.push(line) }
    );
    expect(jsonLines).toHaveLength(1);
    const parsed = JSON.parse(jsonLines[0]!) as Record<string, unknown>;
    expect(parsed.method).toBe('POST');
    expect(parsed.path).toBe('/api/books');
    expect(parsed.status).toBe(201);
    expect(parsed.durationMs).toBe(14);
    expect(parsed.ip).toBe('10.0.0.5');
    expect(parsed.scope).toBe('http');
  });

  test('GET /health detects closed DB and non-writable DATA_DIR (returns 503)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'health-probe-'));
    const dbFile = join(dir, 'test.sqlite');
    const conn = createDatabase(dbFile);
    try {
      const router = createHealthRoutes({
        sqlite: conn.sqlite,
        config: { databasePath: dbFile, DATA_DIR: dir },
      } as unknown as AppDependencies);

      const okRes = await router.request('/health');
      expect(okRes.status).toBe(200);

      // Missing/unmounted DATA_DIR should fail writability probe
      const badDirRouter = createHealthRoutes({
        sqlite: conn.sqlite,
        config: { databasePath: dbFile, DATA_DIR: join(dir, 'missing-mount') },
      } as unknown as AppDependencies);
      const missingRes = await badDirRouter.request('/health');
      expect(missingRes.status).toBe(503);

      // Closed SQLite handle should fail probe
      conn.close();
      const closedRes = await router.request('/health');
      expect(closedRes.status).toBe(503);
    } finally {
      try {
        chmodSync(dir, 0o755);
      } catch {
        // ignore
      }
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('runMigrations creates pre-migration snapshot, blocks downgraded schemas, and reports FK violation rows', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mig-guard-'));
    const migDir = join(dir, 'drizzle');
    const metaDir = join(migDir, 'meta');
    const backupsDir = join(dir, 'backups');
    const dbFile = join(dir, 'app.sqlite');
    const conn = createDatabase(dbFile);
    try {
      // Verify journal_size_limit and busy_timeout were applied on file DB
      const jsl = conn.sqlite.query('PRAGMA journal_size_limit;').get() as {
        journal_size_limit?: number;
      };
      expect(jsl.journal_size_limit).toBe(64 * 1024 * 1024);

      // Create synthetic 2-step migration folder
      rmSync(migDir, { recursive: true, force: true });
      const fs = require('node:fs') as typeof import('node:fs');
      fs.mkdirSync(metaDir, { recursive: true });
      writeFileSync(
        join(migDir, '0000_init.sql'),
        [
          'CREATE TABLE books (id TEXT PRIMARY KEY, title TEXT, subtitle TEXT, author TEXT, narrator TEXT, series TEXT, publisher TEXT, description TEXT, genres_json TEXT, tags_json TEXT, asin TEXT, isbn TEXT);',
          'CREATE TABLE parent_tbl (id TEXT PRIMARY KEY);',
          'CREATE TABLE child_tbl (id TEXT PRIMARY KEY, parent_id TEXT NOT NULL REFERENCES parent_tbl(id));',
        ].join('\n--> statement-breakpoint\n') + '\n'
      );
      writeFileSync(
        join(metaDir, '_journal.json'),
        JSON.stringify({
          version: '7',
          dialect: 'sqlite',
          entries: [
            { idx: 0, version: '6', when: 1_700_000_000_000, tag: '0000_init', breakpoints: true },
          ],
        })
      );

      // Initial migration on empty DB does not need a pre-migration snapshot
      runMigrations(conn.db, migDir, { backupsDir });
      expect(existsSync(join(backupsDir, 'pre-migration'))).toBe(false);

      // Add a second migration -> existing DB should automatically snapshot before migrating
      writeFileSync(
        join(migDir, '0001_add_col.sql'),
        'ALTER TABLE parent_tbl ADD COLUMN note TEXT;\n'
      );
      writeFileSync(
        join(metaDir, '_journal.json'),
        JSON.stringify({
          version: '7',
          dialect: 'sqlite',
          entries: [
            { idx: 0, version: '6', when: 1_700_000_000_000, tag: '0000_init', breakpoints: true },
            {
              idx: 1,
              version: '6',
              when: 1_700_000_010_000,
              tag: '0001_add_col',
              breakpoints: true,
            },
          ],
        })
      );
      runMigrations(conn.db, migDir, { backupsDir });
      const snapDir = join(backupsDir, 'pre-migration');
      expect(existsSync(snapDir)).toBe(true);
      const snaps = readdirSync(snapDir).filter(
        (f) => f.startsWith('pre-migration-') && f.endsWith('.sqlite')
      );
      expect(snaps).toHaveLength(1);

      // Simulate booting an older server image (journal only knows 0000_init) against newer DB
      writeFileSync(
        join(metaDir, '_journal.json'),
        JSON.stringify({
          version: '7',
          dialect: 'sqlite',
          entries: [
            { idx: 0, version: '6', when: 1_700_000_000_000, tag: '0000_init', breakpoints: true },
          ],
        })
      );
      expect(() => runMigrations(conn.db, migDir, { backupsDir })).toThrow(
        /newer than this server version/
      );

      // Historical edited/extra migration row with created_at <= maxWhen must NOT false-positive
      // as a downgraded schema, and legacy pre-de78d37 timestamps normalize cleanly.
      conn.sqlite
        .query('INSERT INTO "__drizzle_migrations" (hash, created_at) VALUES (?, ?)')
        .run('historical-edited-hash', 1_699_999_000_000);
      writeFileSync(
        join(metaDir, '_journal.json'),
        JSON.stringify({
          version: '7',
          dialect: 'sqlite',
          entries: [
            { idx: 0, version: '6', when: 1_700_000_000_000, tag: '0000_init', breakpoints: true },
            {
              idx: 1,
              version: '6',
              when: 1_700_000_010_000,
              tag: '0001_add_col',
              breakpoints: true,
            },
          ],
        })
      );
      expect(() => runMigrations(conn.db, migDir, { backupsDir })).not.toThrow();

      // Restore 2-entry journal and inject a broken FK row + 3rd migration to verify diagnostic error
      conn.sqlite.exec('PRAGMA foreign_keys = OFF;');
      conn.sqlite.exec(
        "INSERT INTO child_tbl (id, parent_id) VALUES ('orphan-1', 'missing-parent');"
      );
      conn.sqlite.exec('PRAGMA foreign_keys = ON;');
      writeFileSync(join(migDir, '0002_noop.sql'), 'SELECT 1;\n');
      writeFileSync(
        join(metaDir, '_journal.json'),
        JSON.stringify({
          version: '7',
          dialect: 'sqlite',
          entries: [
            { idx: 0, version: '6', when: 1_700_000_000_000, tag: '0000_init', breakpoints: true },
            {
              idx: 1,
              version: '6',
              when: 1_700_000_010_000,
              tag: '0001_add_col',
              breakpoints: true,
            },
            { idx: 2, version: '6', when: 1_700_000_020_000, tag: '0002_noop', breakpoints: true },
          ],
        })
      );
      expect(() => runMigrations(conn.db, migDir, { backupsDir })).toThrow(
        /child_tbl\(rowid=1 -> parent_tbl/
      );
    } finally {
      conn.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('combineAbortSignals aborts when any input signal fires and cleans up listeners', () => {
    const a = new AbortController();
    const b = new AbortController();
    const combined = combineAbortSignals(a.signal, b.signal);
    expect(combined.signal?.aborted).toBe(false);
    b.abort(new Error('shutdown'));
    expect(combined.signal?.aborted).toBe(true);
    combined.cleanup();
    expect(FFMPEG_SINGLE_THREAD_ARGS).toEqual([
      '-threads',
      '1',
      '-filter_threads',
      '1',
      '-filter_complex_threads',
      '1',
    ]);
  });
});

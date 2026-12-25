import { afterEach, describe, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { is } from 'drizzle-orm';
import { getTableConfig, SQLiteTable } from 'drizzle-orm/sqlite-core';
import { createDatabase, runMigrations } from '../src/db';
import * as schema from '../src/db/schema';

interface DrizzleJournal {
  version: string;
  dialect: string;
  entries: Array<{
    idx: number;
    version: string;
    when: number;
    tag: string;
    breakpoints: boolean;
  }>;
}

describe('SQLite migrations foreign-key safety', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('preserves child rows referencing users across table-rebuild migration 0059_oidc_sso', () => {
    const rootDir = mkdtempSync(join(tmpdir(), 'audiobook-mig-test-'));
    tempDirs.push(rootDir);

    const drizzleSrc = resolve(import.meta.dir, '../drizzle');
    const drizzlePre59 = join(rootDir, 'drizzle-pre-59');
    mkdirSync(drizzlePre59, { recursive: true });
    cpSync(drizzleSrc, drizzlePre59, { recursive: true });

    const journalPath = join(drizzlePre59, 'meta/_journal.json');
    const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as DrizzleJournal;
    const targetIdx = journal.entries.find((e) => e.tag === '0059_oidc_sso')?.idx ?? 59;
    journal.entries = journal.entries.filter((e) => e.idx < targetIdx);
    writeFileSync(journalPath, JSON.stringify(journal, null, 2));

    const dbPath = join(rootDir, 'test.sqlite');
    const conn = createDatabase(dbPath);
    try {
      // 1. Apply migrations 0000..0058 while PRAGMA foreign_keys = ON
      runMigrations(conn.db, drizzlePre59);
      const fkBefore = conn.sqlite.query('PRAGMA foreign_keys;').get() as { foreign_keys: number };
      expect(fkBefore.foreign_keys).toBe(1);

      // 2. Seed a user, library, book, and rows in every user-referencing child table
      const now = '2026-12-06T12:00:00.000Z';
      const userId = '11111111-1111-4111-8111-111111111111';
      const libId = '22222222-2222-4222-8222-222222222222';
      const folderId = '33333333-3333-4333-8333-333333333333';
      const bookId = '44444444-4444-4444-8444-444444444444';
      const collId = '55555555-5555-4555-8555-555555555555';

      conn.sqlite
        .query(
          'INSERT INTO users (id, username, username_lower, password_hash, role, is_active, can_access_all_libraries, can_download, can_access_explicit, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, 1, 1, 1, ?, ?)'
        )
        .run(userId, 'alice', 'alice', 'hash', 'admin', now, now);

      conn.sqlite
        .query('INSERT INTO libraries (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)')
        .run(libId, 'Main', now, now);

      conn.sqlite
        .query(
          'INSERT INTO library_folders (id, library_id, full_path, created_at) VALUES (?, ?, ?, ?)'
        )
        .run(folderId, libId, '/tmp/books', now);

      conn.sqlite
        .query(
          'INSERT INTO books (id, library_id, folder_id, title, relative_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
        )
        .run(bookId, libId, folderId, 'Test Book', 'Author/Test Book', now, now);

      conn.sqlite
        .query(
          'INSERT INTO collections (id, user_id, name, is_shared, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)'
        )
        .run(collId, userId, 'Want to read', now, now);

      conn.sqlite
        .query(
          'INSERT INTO collection_books (collection_id, book_id, sort_order, added_at) VALUES (?, ?, 0, ?)'
        )
        .run(collId, bookId, now);

      conn.sqlite
        .query(
          'INSERT INTO progress (user_id, book_id, position_sec, is_finished, client_updated_at, server_updated_at) VALUES (?, ?, 123.4, 0, ?, ?)'
        )
        .run(userId, bookId, now, now);

      conn.sqlite
        .query(
          'INSERT INTO bookmarks (id, user_id, book_id, position_sec, time_sec, title, created_at, updated_at) VALUES (?, ?, ?, 50, 50, ?, ?, ?)'
        )
        .run('66666666-6666-4666-8666-666666666666', userId, bookId, 'Scene 1', now, now);

      conn.sqlite
        .query(
          'INSERT INTO listening_sessions (id, user_id, book_id, library_id, book_title, started_at, ended_at, time_listening_sec, start_position_sec, end_position_sec, playback_rate, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 60, 0, 60, 1, ?, ?)'
        )
        .run(
          '77777777-7777-4777-8777-777777777777',
          userId,
          bookId,
          libId,
          'Test Book',
          now,
          now,
          now,
          now
        );

      conn.sqlite
        .query('INSERT INTO user_preferences (user_id, updated_at, theme) VALUES (?, ?, ?)')
        .run(userId, now, 'ash-amber');

      conn.sqlite
        .query('INSERT INTO user_notes (user_id, content, updated_at) VALUES (?, ?, ?)')
        .run(userId, 'Important note', now);

      conn.sqlite
        .query(
          'INSERT INTO user_hardcover_settings (user_id, hardcover_username, enabled, auto_sync, min_progress_percent, created_at, updated_at) VALUES (?, ?, 1, 1, 1, ?, ?)'
        )
        .run(userId, 'hc_user', now, now);

      conn.sqlite
        .query(
          'INSERT INTO user_hardcover_books (id, user_id, book_id, hardcover_book_id, match_method, created_at, updated_at) VALUES (?, ?, ?, 999, ?, ?, ?)'
        )
        .run('88888888-8888-4888-8888-888888888888', userId, bookId, 'asin', now, now);

      // 3. Apply 0059_oidc_sso (which drops and recreates users) using real runMigrations
      runMigrations(conn.db, drizzleSrc);

      // 4. Verify PRAGMA foreign_keys is restored to ON and every single child row survived
      const fkAfter = conn.sqlite.query('PRAGMA foreign_keys;').get() as { foreign_keys: number };
      expect(fkAfter.foreign_keys).toBe(1);

      for (const table of [
        'users',
        'collections',
        'collection_books',
        'progress',
        'bookmarks',
        'listening_sessions',
        'user_preferences',
        'user_notes',
        'user_hardcover_settings',
        'user_hardcover_books',
      ]) {
        const row = conn.sqlite.query(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number };
        expect(row.n).toBe(1);
      }

      // 5. Verify nullable password_hash + email work on rebuilt users table
      conn.sqlite
        .query(
          'INSERT INTO users (id, username, username_lower, email, email_lower, password_hash, role, is_active, can_access_all_libraries, can_download, can_access_explicit, created_at, updated_at) VALUES (?, ?, ?, ?, ?, NULL, ?, 1, 1, 1, 1, ?, ?)'
        )
        .run(
          '99999999-9999-4999-8999-999999999999',
          'sso_user',
          'sso_user',
          'sso@example.com',
          'sso@example.com',
          'user',
          now,
          now
        );
      const ssoUser = conn.sqlite
        .query('SELECT email, password_hash FROM users WHERE username = ?')
        .get('sso_user') as { email: string; password_hash: string | null };
      expect(ssoUser.email).toBe('sso@example.com');
      expect(ssoUser.password_hash).toBeNull();
    } finally {
      conn.close();
    }
  });

  it('maintains 1:1 parity between schema.ts, SQL migrations, and _journal.json timestamps', () => {
    const drizzleDir = resolve(import.meta.dir, '../drizzle');
    const journal = JSON.parse(
      readFileSync(join(drizzleDir, 'meta/_journal.json'), 'utf8')
    ) as DrizzleJournal;
    const sqlFiles = readdirSync(drizzleDir)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    const journalTags = journal.entries.map((e) => `${e.tag}.sql`);

    expect(sqlFiles.filter((f) => !journalTags.includes(f))).toEqual([]);
    expect(journalTags.filter((f) => !sqlFiles.includes(f))).toEqual([]);

    // Strictly monotonic timestamps, all <= now (no future timestamps that skip drizzle-kit migrations)
    const nowMs = Date.now() + 60_000;
    for (let i = 0; i < journal.entries.length; i++) {
      const entry = journal.entries[i]!;
      expect(entry.when).toBeLessThanOrEqual(nowMs);
      if (i > 0) {
        expect(entry.when).toBeGreaterThan(journal.entries[i - 1]!.when);
      }
    }

    const conn = createDatabase(':memory:');
    try {
      runMigrations(conn.db, drizzleDir);
      const sqlite = conn.sqlite;

      const dbTables = (
        sqlite
          .query(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%' AND name NOT LIKE 'books_fts%' ORDER BY name"
          )
          .all() as Array<{ name: string }>
      ).map((r) => r.name);

      const schemaTables = new Map<string, ReturnType<typeof getTableConfig>>();
      for (const val of Object.values(schema)) {
        if (val && typeof val === 'object' && is(val as SQLiteTable, SQLiteTable)) {
          const cfg = getTableConfig(val as SQLiteTable);
          schemaTables.set(cfg.name, cfg);
        }
      }

      const schemaTableNames = Array.from(schemaTables.keys()).sort();
      expect(dbTables).toEqual(schemaTableNames);

      for (const tableName of schemaTableNames) {
        const cfg = schemaTables.get(tableName)!;
        const dbCols = sqlite.query(`PRAGMA table_info("${tableName}")`).all() as Array<{
          name: string;
          type: string;
          notnull: number;
          dflt_value: string | null;
          pk: number;
        }>;
        const dbColMap = new Map(dbCols.map((c) => [c.name, c]));
        const schemaColNames = cfg.columns.map((c) => c.name).sort();
        expect(Array.from(dbColMap.keys()).sort()).toEqual(schemaColNames);

        for (const sCol of cfg.columns) {
          const dCol = dbColMap.get(sCol.name)!;
          expect(dCol.notnull === 1 || dCol.pk > 0).toBe(Boolean(sCol.notNull || sCol.primary));
          expect((dCol.type || '').toLowerCase()).toBe(sCol.getSQLType().toLowerCase());
          expect(dCol.dflt_value !== null).toBe(sCol.hasDefault);
        }

        const dbIdxList = (
          sqlite.query(`PRAGMA index_list("${tableName}")`).all() as Array<{
            name: string;
            unique: number;
          }>
        ).filter((i) => !i.name.startsWith('sqlite_autoindex_'));
        const inlineUniqueNames = new Set(
          cfg.columns.filter((c) => c.isUnique).map((c) => `${tableName}_${c.name}_unique`)
        );
        const dbIdxNames = dbIdxList
          .map((i) => i.name)
          .filter((name) => !inlineUniqueNames.has(name))
          .sort();
        const schemaIdxNames = cfg.indexes.map((i) => i.config.name).sort();
        expect(dbIdxNames).toEqual(schemaIdxNames);
      }
    } finally {
      conn.close();
    }
  });

  it('normalizes legacy future __drizzle_migrations timestamps so 0099 applies on existing DBs and repairs multi-dot formats', () => {
    const rootDir = mkdtempSync(join(tmpdir(), 'audiobook-mig-future-'));
    tempDirs.push(rootDir);

    const drizzleSrc = resolve(import.meta.dir, '../drizzle');
    const drizzlePre99 = join(rootDir, 'drizzle-pre-99');
    mkdirSync(drizzlePre99, { recursive: true });
    cpSync(drizzleSrc, drizzlePre99, { recursive: true });

    const journalPath = join(drizzlePre99, 'meta/_journal.json');
    const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as DrizzleJournal;
    journal.entries = journal.entries.filter((e) => e.tag !== '0099_data_integrity_hardening');
    writeFileSync(journalPath, JSON.stringify(journal, null, 2));

    const dbPath = join(rootDir, 'legacy.sqlite');
    const conn = createDatabase(dbPath);
    try {
      // 1. Apply 0000..0098
      runMigrations(conn.db, drizzlePre99);

      // 2. Simulate legacy future timestamp (2027-01-06) recorded on 0098 in existing prod DBs
      const sql98 = readFileSync(join(drizzleSrc, '0098_book_audio_transcript.sql'), 'utf8');
      const hash98 = createHash('sha256').update(sql98).digest('hex');
      conn.sqlite
        .query('UPDATE "__drizzle_migrations" SET created_at = ? WHERE hash = ?')
        .run(1799213600000, hash98);

      // Seed a multi-dot corrupted book_versions.format row & dangling source_version_id
      const now = '2026-12-25T10:00:00.000Z';
      conn.sqlite
        .query('INSERT INTO libraries (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)')
        .run('lib1', 'Main', now, now);
      conn.sqlite
        .query(
          'INSERT INTO library_folders (id, library_id, full_path, created_at) VALUES (?, ?, ?, ?)'
        )
        .run('f1', 'lib1', '/tmp/lib', now);
      conn.sqlite
        .query(
          'INSERT INTO books (id, library_id, folder_id, title, relative_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
        )
        .run('b1', 'lib1', 'f1', 'Multi Dot', 'Multi Dot', now, now);
      conn.sqlite
        .query(
          'INSERT INTO book_versions (id, book_id, label, format, is_primary, source_version_id, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?)'
        )
        .run('v1', 'b1', 'Original', '01mp3', 'nonexistent-ver', now, now);
      conn.sqlite
        .query(
          'INSERT INTO tracks (id, book_id, version_id, folder_id, relative_path, filename, track_index, duration_sec, size_bytes, mtime_ms, fingerprint, mime_type, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, 100, 1000, 1000, ?, ?, ?, ?)'
        )
        .run(
          't1',
          'b1',
          'v1',
          'f1',
          'Multi Dot/Part.01.mp3',
          'Part.01.mp3',
          'fp1',
          'audio/mpeg',
          now,
          now
        );

      // 3. Upgrade with full drizzleSrc (including 0099)
      runMigrations(conn.db, drizzleSrc);

      // Verify 0099 actually ran despite the legacy future timestamp on 0098
      const hasServerSettings = conn.sqlite
        .query("SELECT name FROM sqlite_master WHERE type='table' AND name='server_settings'")
        .get();
      expect(hasServerSettings).toBeNull();
      expect(existsSync(join(drizzleSrc, 'meta/0099_snapshot.json'))).toBe(true);

      const repairedVersion = conn.sqlite
        .query('SELECT format, source_version_id FROM book_versions WHERE id = ?')
        .get('v1') as { format: string; source_version_id: string | null };
      expect(repairedVersion.format).toBe('mp3');
      expect(repairedVersion.source_version_id).toBeNull();
    } finally {
      conn.close();
    }
  });
});

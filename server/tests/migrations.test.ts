import { afterEach, describe, expect, it } from 'bun:test';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createDatabase, runMigrations } from '../src/db';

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
});

import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { type BunSQLiteDatabase, drizzle } from 'drizzle-orm/bun-sqlite';
import { migrate } from 'drizzle-orm/bun-sqlite/migrator';
import { ensureBooksFts } from './fts';
import * as schema from './schema';

export type AppDatabase = BunSQLiteDatabase<typeof schema>;

export interface DatabaseConnection {
  sqlite: Database;
  db: AppDatabase;
  close: () => void;
}

export function createDatabase(databasePath: string): DatabaseConnection {
  if (databasePath !== ':memory:') {
    mkdirSync(dirname(databasePath), { recursive: true });
  }

  const sqlite = new Database(databasePath, { create: true });

  // Critical SQLite pragmas (foreign_keys defaults to OFF in SQLite)
  sqlite.exec('PRAGMA journal_mode = WAL;');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  sqlite.exec('PRAGMA busy_timeout = 5000;');
  sqlite.exec('PRAGMA synchronous = NORMAL;');
  sqlite.exec('PRAGMA temp_store = MEMORY;');
  sqlite.exec('PRAGMA cache_size = -32000;');
  if (databasePath !== ':memory:') {
    sqlite.exec('PRAGMA mmap_size = 268435456;');
  }

  const db = drizzle(sqlite, { schema });

  return {
    sqlite,
    db,
    close: () => {
      try {
        sqlite.exec('PRAGMA optimize;');
        if (databasePath !== ':memory:') {
          sqlite.exec('PRAGMA wal_checkpoint(TRUNCATE);');
        }
      } catch {
        // Ignore checkpoint/optimize errors on already-closed or read-only DBs
      }
      sqlite.close();
    },
  };
}

export function runMigrations(
  db: AppDatabase,
  migrationsFolder = resolve(import.meta.dir, '../../drizzle')
): void {
  const sqlite = (db as unknown as { $client?: Database }).$client;
  const fkPreviouslyOn = sqlite
    ? (sqlite.query('PRAGMA foreign_keys;').get() as { foreign_keys?: number } | null)
        ?.foreign_keys === 1
    : false;

  const readAppliedMigrationCount = (): number => {
    if (!sqlite) return -1;
    try {
      const row = sqlite.query('SELECT COUNT(*) AS count FROM "__drizzle_migrations";').get() as {
        count?: number;
      } | null;
      return typeof row?.count === 'number' ? row.count : 0;
    } catch {
      return 0;
    }
  };

  const beforeMigrationCount = readAppliedMigrationCount();

  if (sqlite && fkPreviouslyOn) {
    // SQLite ignores PRAGMA foreign_keys = OFF inside a transaction, and Drizzle wraps each migration
    // in a transaction. Disable foreign keys outside migrate() so table-rebuild migrations cannot
    // trigger ON DELETE CASCADE across child tables.
    sqlite.exec('PRAGMA foreign_keys = OFF;');
  }

  try {
    migrate(db, { migrationsFolder });
  } finally {
    if (sqlite && fkPreviouslyOn) {
      sqlite.exec('PRAGMA foreign_keys = ON;');
    }
  }

  if (sqlite) {
    const afterMigrationCount = readAppliedMigrationCount();
    if (afterMigrationCount !== beforeMigrationCount) {
      const violations = sqlite.query('PRAGMA foreign_key_check;').all();
      if (violations.length > 0) {
        throw new Error(
          `Database foreign key integrity check failed after migrations (${violations.length} violation(s))`
        );
      }
    }
    sqlite.exec(`
      CREATE INDEX IF NOT EXISTS idx_books_library_missing_trashed ON books (library_id, missing_at, trashed_at);
      CREATE INDEX IF NOT EXISTS idx_books_library_created ON books (library_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_progress_book_id ON progress (book_id);
      CREATE INDEX IF NOT EXISTS idx_progress_user_updated ON progress (user_id, server_updated_at);
      CREATE INDEX IF NOT EXISTS idx_listening_sessions_book_id ON listening_sessions (book_id);
      CREATE INDEX IF NOT EXISTS idx_listening_sessions_device_session_id ON listening_sessions (device_session_id);
      CREATE INDEX IF NOT EXISTS idx_listening_sessions_user_started ON listening_sessions (user_id, started_at);
      CREATE INDEX IF NOT EXISTS idx_scan_runs_started_at ON scan_runs (started_at);
      CREATE INDEX IF NOT EXISTS idx_scan_runs_library_started_at ON scan_runs (library_id, started_at);
    `);
    ensureBooksFts(sqlite);
    sqlite.exec('PRAGMA optimize;');
  }
}

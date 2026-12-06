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
  migrate(db, { migrationsFolder });
  const sqlite = (db as unknown as { $client?: Database }).$client;
  if (sqlite) {
    sqlite.exec(`
      CREATE INDEX IF NOT EXISTS idx_books_library_missing_trashed ON books (library_id, missing_at, trashed_at);
      CREATE INDEX IF NOT EXISTS idx_books_library_created ON books (library_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_progress_book_id ON progress (book_id);
      CREATE INDEX IF NOT EXISTS idx_progress_user_updated ON progress (user_id, updated_at);
      CREATE INDEX IF NOT EXISTS idx_listening_sessions_book_id ON listening_sessions (book_id);
      CREATE INDEX IF NOT EXISTS idx_listening_sessions_device_session_id ON listening_sessions (device_session_id);
      CREATE INDEX IF NOT EXISTS idx_listening_sessions_user_started ON listening_sessions (user_id, started_at);
    `);
    ensureBooksFts(sqlite);
  }
}

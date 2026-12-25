import { Database } from 'bun:sqlite';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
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

const FK_CHECK_VERIFIED_COUNT_KEY = 'fk_check_verified_migration_count';

/**
 * Rewrites legacy future-dated `__drizzle_migrations.created_at` rows (from hand-written
 * migrations 0087..0098 that previously carried +1 day timestamps into 2027) so their
 * `created_at` matches the corrected monotonic `when` in `meta/_journal.json` by SHA-256 hash.
 * Without this, Drizzle's `ORDER BY created_at DESC LIMIT 1` would silently skip newer migrations
 * stamped with `Date.now()`.
 */
function normalizeAppliedMigrationTimestamps(sqlite: Database, migrationsFolder: string): void {
  const journalPath = join(migrationsFolder, 'meta', '_journal.json');
  if (!existsSync(journalPath)) return;

  const hasMigTable = sqlite
    .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'")
    .get() as { name?: string } | null;
  if (!hasMigTable?.name) return;

  let journal: { entries?: Array<{ tag?: string; when?: number }> };
  try {
    journal = JSON.parse(readFileSync(journalPath, 'utf8')) as {
      entries?: Array<{ tag?: string; when?: number }>;
    };
  } catch {
    return;
  }
  if (!Array.isArray(journal.entries) || journal.entries.length === 0) return;

  const whenByHash = new Map<string, number>();
  for (const entry of journal.entries) {
    if (typeof entry.tag !== 'string' || typeof entry.when !== 'number') continue;
    const sqlPath = join(migrationsFolder, `${entry.tag}.sql`);
    if (!existsSync(sqlPath)) continue;
    try {
      const hash = createHash('sha256').update(readFileSync(sqlPath, 'utf8')).digest('hex');
      whenByHash.set(hash, entry.when);
    } catch {
      // ignore unreadable entry
    }
  }
  if (whenByHash.size === 0) return;

  const rows = sqlite
    .query('SELECT rowid, hash, created_at FROM "__drizzle_migrations"')
    .all() as Array<{ rowid: number; hash: string; created_at: number | string }>;

  const updateStmt = sqlite.query(
    'UPDATE "__drizzle_migrations" SET created_at = ? WHERE rowid = ?'
  );
  for (const row of rows) {
    const expectedWhen = whenByHash.get(row.hash);
    if (expectedWhen !== undefined && Number(row.created_at) > expectedWhen) {
      updateStmt.run(expectedWhen, row.rowid);
    }
  }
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

  const readLastVerifiedFkCount = (): number | null => {
    if (!sqlite) return null;
    try {
      const row = sqlite
        .query('SELECT value_json FROM app_settings WHERE key = ?')
        .get(FK_CHECK_VERIFIED_COUNT_KEY) as { value_json?: string } | null;
      if (!row?.value_json) return null;
      const parsed = JSON.parse(row.value_json);
      return typeof parsed === 'number' ? parsed : null;
    } catch {
      return null;
    }
  };

  const beforeMigrationCount = readAppliedMigrationCount();

  if (sqlite) {
    normalizeAppliedMigrationTimestamps(sqlite, migrationsFolder);
  }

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
    const lastVerifiedFkCount = readLastVerifiedFkCount();
    if (
      afterMigrationCount !== beforeMigrationCount ||
      lastVerifiedFkCount !== afterMigrationCount
    ) {
      const violations = sqlite.query('PRAGMA foreign_key_check;').all();
      if (violations.length > 0) {
        throw new Error(
          `Database foreign key integrity check failed after migrations (${violations.length} violation(s))`
        );
      }
      try {
        sqlite
          .query(
            'INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at'
          )
          .run(
            FK_CHECK_VERIFIED_COUNT_KEY,
            JSON.stringify(afterMigrationCount),
            new Date().toISOString()
          );
      } catch {
        // Ignore on pre-0016 synthetic test DBs that don't yet have app_settings
      }
    }
    ensureBooksFts(sqlite);
    sqlite.exec('PRAGMA optimize;');
  }
}

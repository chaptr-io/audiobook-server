import { Database } from 'bun:sqlite';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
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

export interface RunMigrationsOptions {
  backupsDir?: string;
  maxPreMigrationSnapshots?: number;
}

const FK_CHECK_VERIFIED_COUNT_KEY = 'fk_check_verified_migration_count';
const PRE_MIGRATION_PREFIX = 'pre-migration-';
const PRE_MIGRATION_SUFFIX = '.sqlite';
const DEFAULT_MAX_PRE_MIGRATION_SNAPSHOTS = 5;
const SQLITE_JOURNAL_SIZE_LIMIT_BYTES = 64 * 1024 * 1024; // 64 MiB

interface JournalMigrationInfo {
  entries: Array<{ tag: string; when: number; hash: string }>;
  whenByHash: Map<string, number>;
  knownHashes: Set<string>;
  maxWhen: number;
}

function readJournalMigrations(migrationsFolder: string): JournalMigrationInfo | null {
  const journalPath = join(migrationsFolder, 'meta', '_journal.json');
  if (!existsSync(journalPath)) return null;

  let journal: { entries?: Array<{ tag?: string; when?: number }> };
  try {
    journal = JSON.parse(readFileSync(journalPath, 'utf8')) as {
      entries?: Array<{ tag?: string; when?: number }>;
    };
  } catch {
    return null;
  }
  if (!Array.isArray(journal.entries) || journal.entries.length === 0) return null;

  const entries: Array<{ tag: string; when: number; hash: string }> = [];
  const whenByHash = new Map<string, number>();
  const knownHashes = new Set<string>();
  let maxWhen = 0;

  for (const entry of journal.entries) {
    if (typeof entry.tag !== 'string' || typeof entry.when !== 'number') continue;
    const sqlPath = join(migrationsFolder, `${entry.tag}.sql`);
    if (!existsSync(sqlPath)) continue;
    try {
      const hash = createHash('sha256').update(readFileSync(sqlPath, 'utf8')).digest('hex');
      entries.push({ tag: entry.tag, when: entry.when, hash });
      whenByHash.set(hash, entry.when);
      knownHashes.add(hash);
      if (entry.when > maxWhen) maxWhen = entry.when;
    } catch {
      // ignore unreadable entry
    }
  }
  if (entries.length === 0) return null;
  return { entries, whenByHash, knownHashes, maxWhen };
}

/**
 * Rewrites legacy future-dated `__drizzle_migrations.created_at` rows (from hand-written
 * migrations 0087..0098 that previously carried +1 day timestamps into 2027) so their
 * `created_at` matches the corrected monotonic `when` in `meta/_journal.json` by SHA-256 hash.
 * Without this, Drizzle's `ORDER BY created_at DESC LIMIT 1` would silently skip newer migrations
 * stamped with `Date.now()`.
 */
function normalizeAppliedMigrationTimestamps(
  sqlite: Database,
  journalInfo: JournalMigrationInfo | null
): void {
  if (!journalInfo) return;

  const hasMigTable = sqlite
    .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'")
    .get() as { name?: string } | null;
  if (!hasMigTable?.name) return;

  const rows = sqlite
    .query('SELECT rowid, hash, created_at FROM "__drizzle_migrations"')
    .all() as Array<{ rowid: number; hash: string; created_at: number | string }>;

  const updateStmt = sqlite.query(
    'UPDATE "__drizzle_migrations" SET created_at = ? WHERE rowid = ?'
  );
  for (const row of rows) {
    const expectedWhen = journalInfo.whenByHash.get(row.hash);
    if (expectedWhen !== undefined && Number(row.created_at) > expectedWhen) {
      updateStmt.run(expectedWhen, row.rowid);
    }
  }
}

/**
 * Fails fast when booting an older server image against a database that already has
 * unknown/future migrations applied, preventing silent runtime `no such column` errors.
 */
function assertNotDowngradedSchema(
  sqlite: Database,
  journalInfo: JournalMigrationInfo | null
): void {
  if (!journalInfo) return;

  const hasMigTable = sqlite
    .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'")
    .get() as { name?: string } | null;
  if (!hasMigTable?.name) return;

  const appliedRows = sqlite
    .query('SELECT hash, created_at FROM "__drizzle_migrations" ORDER BY created_at ASC')
    .all() as Array<{ hash: string; created_at: number | string }>;

  const futureUnknown = appliedRows.filter(
    (row) => !journalInfo.knownHashes.has(row.hash) && Number(row.created_at) > journalInfo.maxWhen
  );
  const unknownCount = appliedRows.filter((row) => !journalInfo.knownHashes.has(row.hash)).length;

  if (
    futureUnknown.length > 0 ||
    (unknownCount > 0 && appliedRows.length > journalInfo.entries.length)
  ) {
    const count = futureUnknown.length > 0 ? futureUnknown.length : unknownCount;
    throw new Error(
      `Database schema is newer than this server version (${count} unknown/future migration(s) already applied). Upgrade to a newer server image or restore a matching pre-upgrade backup.`
    );
  }
}

function getMainDatabaseFilePath(sqlite: Database): string | null {
  try {
    const rows = sqlite.query('PRAGMA database_list;').all() as Array<{
      name?: string;
      file?: string;
    }>;
    const main = rows.find((r) => r.name === 'main');
    const file = main?.file?.trim();
    if (!file || file === ':memory:') return null;
    return file;
  } catch {
    return null;
  }
}

function hasPendingMigrations(sqlite: Database, journalInfo: JournalMigrationInfo | null): boolean {
  if (!journalInfo) return false;
  const hasMigTable = sqlite
    .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'")
    .get() as { name?: string } | null;
  if (!hasMigTable?.name) return true;

  const lastRow = sqlite
    .query('SELECT created_at FROM "__drizzle_migrations" ORDER BY created_at DESC LIMIT 1')
    .get() as { created_at?: number | string } | null;
  const lastWhen = lastRow?.created_at !== undefined ? Number(lastRow.created_at) : -1;
  return journalInfo.entries.some((entry) => entry.when > lastWhen);
}

function hasExistingUserTables(sqlite: Database): boolean {
  const row = sqlite
    .query(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != '__drizzle_migrations' LIMIT 1"
    )
    .get() as { name?: string } | null;
  return Boolean(row?.name);
}

function createPreMigrationSnapshotIfNeeded(
  sqlite: Database,
  journalInfo: JournalMigrationInfo | null,
  options?: RunMigrationsOptions
): string | null {
  const dbFile = getMainDatabaseFilePath(sqlite);
  if (!dbFile) return null;
  if (!hasPendingMigrations(sqlite, journalInfo)) return null;
  if (!hasExistingUserTables(sqlite)) return null;

  const snapshotDir = options?.backupsDir
    ? join(options.backupsDir, 'pre-migration')
    : join(dirname(dbFile), 'backups', 'pre-migration');
  mkdirSync(snapshotDir, { recursive: true });

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const snapshotPath = join(snapshotDir, `${PRE_MIGRATION_PREFIX}${stamp}${PRE_MIGRATION_SUFFIX}`);
  const escaped = snapshotPath.replace(/'/g, "''");
  sqlite.exec(`VACUUM INTO '${escaped}';`);

  // Prune older pre-migration snapshots, keeping only the latest N
  const maxKeep = Math.max(
    1,
    options?.maxPreMigrationSnapshots ?? DEFAULT_MAX_PRE_MIGRATION_SNAPSHOTS
  );
  try {
    const files = readdirSync(snapshotDir)
      .filter(
        (name) => name.startsWith(PRE_MIGRATION_PREFIX) && name.endsWith(PRE_MIGRATION_SUFFIX)
      )
      .sort()
      .reverse();
    for (const stale of files.slice(maxKeep)) {
      rmSync(join(snapshotDir, stale), { force: true });
    }
  } catch {
    // Non-fatal snapshot pruning error
  }

  return snapshotPath;
}

export function createDatabase(databasePath: string): DatabaseConnection {
  if (databasePath !== ':memory:') {
    mkdirSync(dirname(databasePath), { recursive: true });
  }

  const sqlite = new Database(databasePath, { create: true });

  // Set busy_timeout FIRST so journal_mode = WAL waits cleanly if another process holds a transient lock
  sqlite.exec('PRAGMA busy_timeout = 5000;');
  sqlite.exec('PRAGMA journal_mode = WAL;');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  sqlite.exec('PRAGMA synchronous = NORMAL;');
  sqlite.exec('PRAGMA temp_store = MEMORY;');
  sqlite.exec('PRAGMA cache_size = -32000;');
  if (databasePath !== ':memory:') {
    sqlite.exec(`PRAGMA journal_size_limit = ${SQLITE_JOURNAL_SIZE_LIMIT_BYTES};`);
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
  migrationsFolder = resolve(import.meta.dir, '../../drizzle'),
  options?: RunMigrationsOptions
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
  const journalInfo = sqlite ? readJournalMigrations(migrationsFolder) : null;

  if (sqlite) {
    normalizeAppliedMigrationTimestamps(sqlite, journalInfo);
    assertNotDowngradedSchema(sqlite, journalInfo);
    const snapshotPath = createPreMigrationSnapshotIfNeeded(sqlite, journalInfo, options);
    if (snapshotPath) {
      console.info(`[db] Saved pre-migration snapshot to ${snapshotPath}`);
    }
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
      const violations = sqlite.query('PRAGMA foreign_key_check;').all() as Array<{
        table?: string;
        rowid?: number;
        parent?: string;
        fkid?: number;
      }>;
      if (violations.length > 0) {
        const sample = violations
          .slice(0, 20)
          .map(
            (v) =>
              `${v.table ?? '?'}(rowid=${v.rowid ?? '?'} -> ${v.parent ?? '?'}, fkid=${v.fkid ?? '?'})`
          );
        console.error(
          `[db] Foreign key integrity check failed after migrations (${violations.length} violation(s)). Sample: ${sample.join('; ')}`
        );
        throw new Error(
          `Database foreign key integrity check failed after migrations (${violations.length} violation(s); first: ${sample[0] ?? 'unknown'})`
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

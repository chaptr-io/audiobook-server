import type { Database } from 'bun:sqlite';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { AppDependencies } from '../../types';
import type {
  BackupDbCategoryBreakdown,
  BackupDbCategoryId,
  BackupDbTableBreakdown,
  LiveBackupBreakdown,
} from './types';

const DB_CATEGORY_META: ReadonlyArray<{
  id: BackupDbCategoryId;
  label: string;
  description: string;
  tables: readonly string[];
}> = [
  {
    id: 'catalog',
    label: 'Library & Catalog',
    description:
      'Books, versions, tracks, chapters, libraries, authors, narrators, series, FTS index',
    tables: [
      'books',
      'book_versions',
      'book_ebooks',
      'book_ebook_alignments',
      'ebook_align_benchmarks',
      'tracks',
      'chapters',
      'libraries',
      'library_folders',
      'authors',
      'book_authors',
      'narrators',
      'book_narrators',
      'series',
      'book_series',
      'unmonitored_missing_books',
      'tracked_books',
      'books_fts',
      'books_fts_data',
      'books_fts_idx',
      'books_fts_docsize',
      'books_fts_config',
    ],
  },
  {
    id: 'listening',
    label: 'Progress, Stats & Bookmarks',
    description: 'Playback progress, ratings, collections, Hardcover, sessions, bookmarks, notes',
    tables: [
      'progress',
      'reading_progress',
      'listening_sessions',
      'playback_position_history',
      'bookmarks',
      'user_book_ratings',
      'user_notes',
      'collections',
      'collection_books',
      'user_hardcover_books',
      'archived_book_progress',
      'archived_reading_progress',
      'archived_book_bookmarks',
      'archived_user_book_ratings',
      'archived_book_collections',
      'archived_user_hardcover_books',
    ],
  },
  {
    id: 'history',
    label: 'Logs & History',
    description: 'Scan runs, activity log, batch jobs, book/path history, inbox & task history',
    tables: [
      'scan_runs',
      'scan_run_items',
      'book_history',
      'book_path_history',
      'inbox_history',
      'activity_log',
      'scheduled_task_runs',
      'batch_jobs',
      'user_dismissed_batch_jobs',
    ],
  },
  {
    id: 'users_settings',
    label: 'Users, Settings & Schedules',
    description: 'User accounts, SSO, sessions, preferences, sync, schedules, app settings',
    tables: [
      'users',
      'sso_providers',
      'user_identities',
      'sessions',
      'user_preferences',
      'user_libraries',
      'user_hardcover_settings',
      'user_remote_sync_settings',
      'app_settings',
      'scheduled_tasks',
      'recycled_inbox_items',
    ],
  },
  {
    id: 'other',
    label: 'Schema & Other',
    description: 'SQLite schema metadata and migration records',
    tables: [],
  },
];

const TABLE_TO_CATEGORY = new Map<string, BackupDbCategoryId>();
for (const cat of DB_CATEGORY_META) {
  for (const tbl of cat.tables) {
    TABLE_TO_CATEGORY.set(tbl, cat.id);
  }
}

function scanRegularDirFiles(dir: string): { count: number; sizeBytes: number } {
  if (!existsSync(dir)) return { count: 0, sizeBytes: 0 };
  let count = 0;
  let sizeBytes = 0;
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || entry.name.startsWith('.')) continue;
      try {
        sizeBytes += statSync(join(dir, entry.name)).size;
        count += 1;
      } catch {
        // skip unreadable or vanishing file
      }
    }
  } catch {
    return { count: 0, sizeBytes: 0 };
  }
  return { count, sizeBytes };
}

export function readTableCount(sqlite: Database, table: string): number {
  try {
    const escaped = table.replace(/"/g, '""');
    const row = sqlite.query(`SELECT COUNT(*) AS cnt FROM "${escaped}"`).get() as {
      cnt?: number;
    } | null;
    return Number(row?.cnt ?? 0);
  } catch {
    return 0;
  }
}

export function computeDatabaseBreakdown(sqlite: Database): {
  sizeBytes: number;
  freelistBytes: number;
  categories: BackupDbCategoryBreakdown[];
} {
  const pageSizeRow = sqlite.query('PRAGMA page_size;').get() as { page_size?: number } | null;
  const freelistRow = sqlite.query('PRAGMA freelist_count;').get() as {
    freelist_count?: number;
  } | null;
  const pageSize = Number(pageSizeRow?.page_size ?? 4096);
  const freelistBytes = pageSize * Number(freelistRow?.freelist_count ?? 0);

  const userTableRows = sqlite
    .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all() as Array<{ name: string }>;
  const userTables = new Set(userTableRows.map((row) => row.name));

  const categoryBuckets = new Map<BackupDbCategoryId, BackupDbTableBreakdown[]>();
  for (const cat of DB_CATEGORY_META) {
    categoryBuckets.set(cat.id, []);
  }

  let totalBytes = 0;
  try {
    const statRows = sqlite
      .query(
        `SELECT COALESCE(m.tbl_name, d.name) AS table_name, SUM(d.pgsize) AS bytes
         FROM dbstat d
         LEFT JOIN sqlite_master m
           ON m.name = d.name AND m.type IN ('table', 'index')
         GROUP BY COALESCE(m.tbl_name, d.name)`
      )
      .all() as Array<{ table_name: string; bytes: number }>;

    for (const row of statRows) {
      const name = String(row.table_name ?? '');
      const bytes = Math.max(0, Number(row.bytes ?? 0));
      if (!name || bytes === 0) continue;
      totalBytes += bytes;
      const catId = TABLE_TO_CATEGORY.get(name) ?? 'other';
      const rowCount = userTables.has(name) ? readTableCount(sqlite, name) : 0;
      categoryBuckets.get(catId)?.push({ name, sizeBytes: bytes, rowCount });
    }
  } catch {
    // Fallback if dbstat is ever unavailable
    const pageCountRow = sqlite.query('PRAGMA page_count;').get() as { page_count?: number } | null;
    totalBytes = Math.max(0, pageSize * Number(pageCountRow?.page_count ?? 0) - freelistBytes);
    categoryBuckets.get('other')?.push({
      name: 'audiobooks.sqlite',
      sizeBytes: totalBytes,
      rowCount: 0,
    });
  }

  const categories: BackupDbCategoryBreakdown[] = [];
  for (const meta of DB_CATEGORY_META) {
    const tables = (categoryBuckets.get(meta.id) ?? []).sort((a, b) => b.sizeBytes - a.sizeBytes);
    const sizeBytes = tables.reduce((sum, t) => sum + t.sizeBytes, 0);
    const rowCount = tables.reduce((sum, t) => sum + t.rowCount, 0);
    if (sizeBytes === 0 && meta.id === 'other') continue;
    categories.push({
      id: meta.id,
      label: meta.label,
      description: meta.description,
      sizeBytes,
      rowCount,
      tables,
    });
  }

  categories.sort((a, b) => b.sizeBytes - a.sizeBytes);
  return { sizeBytes: totalBytes, freelistBytes, categories };
}

export function getLiveBackupBreakdown(
  deps: Pick<AppDependencies, 'config' | 'sqlite'>
): LiveBackupBreakdown {
  const { config, sqlite } = deps;
  const db = computeDatabaseBreakdown(sqlite);

  let walBytes = 0;
  const walPath = `${config.databasePath}-wal`;
  if (existsSync(walPath)) {
    try {
      walBytes = statSync(walPath).size;
    } catch {
      walBytes = 0;
    }
  }

  const topCovers = scanRegularDirFiles(config.coversDir);
  const authorCovers = scanRegularDirFiles(join(config.coversDir, 'authors'));
  let historyCount = 0;
  let historySizeBytes = 0;
  const historyDir = join(config.coversDir, 'history');
  if (existsSync(historyDir)) {
    try {
      for (const entry of readdirSync(historyDir, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
        const sub = scanRegularDirFiles(join(historyDir, entry.name));
        historyCount += sub.count;
        historySizeBytes += sub.sizeBytes;
      }
    } catch {
      // ignore unreadable history dir
    }
  }
  const covers = {
    count: topCovers.count + authorCovers.count + historyCount,
    sizeBytes: topCovers.sizeBytes + authorCovers.sizeBytes + historySizeBytes,
  };
  const thumbs = scanRegularDirFiles(config.coverThumbsDir);

  return {
    database: {
      sizeBytes: db.sizeBytes,
      walBytes,
      freelistBytes: db.freelistBytes,
      categories: db.categories,
    },
    covers,
    excluded: {
      coverThumbsCount: thumbs.count,
      coverThumbsSizeBytes: thumbs.sizeBytes,
    },
    estimatedUncompressedWithCoversBytes: db.sizeBytes + covers.sizeBytes,
    estimatedUncompressedDbOnlyBytes: db.sizeBytes,
  };
}

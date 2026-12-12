import { Database } from 'bun:sqlite';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { copyFile, readdir, stat } from 'node:fs/promises';
import { basename, dirname, join, posix } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import type { AppConfig } from '../config';
import { createAbortError, isAbortError } from '../lib/ffprobe';
import { isInsideRoot } from '../lib/path-safety';
import { BodyTooLargeError, readStreamWithLimit } from '../lib/read-body';
import type { AppDependencies } from '../types';
import { recordActivity } from './activity-log';

export type BackupTrigger = 'manual' | 'scheduled' | 'pre-restore';

export type BackupDbCategoryId = 'catalog' | 'listening' | 'history' | 'users_settings' | 'other';

export interface BackupDbTableBreakdown {
  name: string;
  sizeBytes: number;
  rowCount: number;
}

export interface BackupDbCategorySummary {
  id: BackupDbCategoryId;
  label: string;
  sizeBytes: number;
  rowCount: number;
}

export interface BackupDbCategoryBreakdown extends BackupDbCategorySummary {
  description: string;
  tables: BackupDbTableBreakdown[];
}

export interface BackupArchiveBreakdown {
  dbSizeBytes: number;
  coversSizeBytes: number;
  coverCount: number;
  manifestSizeBytes: number;
  uncompressedTotalBytes: number;
  compressedTotalBytes: number;
  dbCategories?: BackupDbCategorySummary[];
}

export interface LiveBackupBreakdown {
  database: {
    sizeBytes: number;
    walBytes: number;
    freelistBytes: number;
    categories: BackupDbCategoryBreakdown[];
  };
  covers: {
    count: number;
    sizeBytes: number;
  };
  excluded: {
    coverThumbsCount: number;
    coverThumbsSizeBytes: number;
  };
  estimatedUncompressedWithCoversBytes: number;
  estimatedUncompressedDbOnlyBytes: number;
}

export interface BackupManifest {
  version: 1;
  createdAt: string;
  trigger: BackupTrigger;
  includeCovers: boolean;
  dbSizeBytes: number;
  coverCount: number;
  coversSizeBytes?: number;
  dbBreakdown?: BackupDbCategorySummary[];
  stats: {
    users: number;
    libraries: number;
    books: number;
    tracks: number;
  };
}

export interface BackupItem {
  filename: string;
  sizeBytes: number;
  createdAt: string;
  trigger: BackupTrigger;
  includeCovers: boolean | null;
  manifest: BackupManifest | null;
  breakdown: BackupArchiveBreakdown;
}

export interface BackupProgressUpdate {
  stage: string;
  percent: number;
  currentFile?: string | null;
  transferredBytes?: number | null;
  totalBytes?: number | null;
  transferBytesPerSec?: number | null;
}

export class BackupAlreadyRunningError extends Error {
  readonly statusCode = 409;
  constructor(message = 'A backup is already running') {
    super(message);
    this.name = 'BackupAlreadyRunningError';
  }
}

export interface CreateBackupOptions {
  trigger: BackupTrigger;
  includeCovers?: boolean;
  keepCount?: number;
  actorUserId?: string | null;
  actorUsername?: string | null;
  signal?: AbortSignal;
  onProgress?: (update: BackupProgressUpdate) => void;
}

export interface CreateBackupResult {
  backup: BackupItem;
  prunedCount: number;
}

export interface StageRestoreOptions {
  clearSessions?: boolean;
  actorUserId?: string | null;
  actorUsername?: string | null;
  signal?: AbortSignal;
  onProgress?: (update: BackupProgressUpdate) => void;
  /** When true, caller triggers `deps.onRequestRestart?.()` after emitting final SSE state. */
  deferRestart?: boolean;
}

export interface StageRestoreResult {
  stagedManifest: BackupManifest | null;
  safetyBackupFilename: string;
  clearSessions: boolean;
  coverCount: number;
  restarting: boolean;
}

const BACKUP_FILENAME_RE = /^[a-zA-Z0-9._-]+\.tar\.gz$/;
const PENDING_RESTORE_DIR_NAME = '.pending-restore';
const REQUIRED_SCHEMA_TABLES = ['users', 'libraries', 'books', 'tracks'];

const DB_CATEGORY_META: ReadonlyArray<{
  id: BackupDbCategoryId;
  label: string;
  description: string;
  tables: readonly string[];
}> = [
  {
    id: 'catalog',
    label: 'Library & Catalog',
    description: 'Books, tracks, chapters, libraries, authors, narrators, series',
    tables: [
      'books',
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
    ],
  },
  {
    id: 'listening',
    label: 'Progress, Stats & Bookmarks',
    description: 'Playback progress, listening sessions, position history, bookmarks, notes',
    tables: [
      'progress',
      'listening_sessions',
      'playback_position_history',
      'bookmarks',
      'user_notes',
    ],
  },
  {
    id: 'history',
    label: 'Logs & History',
    description: 'Scan runs, activity log, book/path history, inbox & task history',
    tables: [
      'scan_runs',
      'scan_run_items',
      'book_history',
      'book_path_history',
      'inbox_history',
      'activity_log',
      'scheduled_task_runs',
    ],
  },
  {
    id: 'users_settings',
    label: 'Users, Settings & Schedules',
    description: 'User accounts, sessions, preferences, schedules, app settings',
    tables: [
      'users',
      'sessions',
      'user_preferences',
      'user_libraries',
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

  const covers = scanRegularDirFiles(config.coversDir);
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

function formatBackupTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return [
    date.getUTCFullYear(),
    pad(date.getUTCMonth() + 1),
    pad(date.getUTCDate()),
    '-',
    pad(date.getUTCHours()),
    pad(date.getUTCMinutes()),
    pad(date.getUTCSeconds()),
  ].join('');
}

function inferTriggerFromFilename(filename: string): BackupTrigger {
  if (filename.includes('-pre-restore')) return 'pre-restore';
  if (filename.includes('-scheduled')) return 'scheduled';
  return 'manual';
}

function uniqueTempDir(backupsDir: string, prefix: string): string {
  mkdirSync(backupsDir, { recursive: true });
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const dir = join(backupsDir, `.${prefix}-${suffix}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

export const MAX_RESTORE_ARCHIVE_ENTRIES = 100_000;
export const MAX_RESTORE_UNCOMPRESSED_BYTES = 10 * 1024 * 1024 * 1024; // 10 GiB
const DEFAULT_TAR_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_TAR_STDOUT_BYTES = 32 * 1024 * 1024; // 32 MiB
const MAX_TAR_STDERR_BYTES = 256 * 1024; // 256 KiB

interface RunTarOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  maxStdoutBytes?: number;
  maxStderrBytes?: number;
}

async function readBoundedTextStream(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  signal: AbortSignal
): Promise<string> {
  const bytes = await readStreamWithLimit(stream, maxBytes, signal);
  return new TextDecoder().decode(bytes);
}

async function runTar(
  args: string[],
  signalOrOptions?: AbortSignal | RunTarOptions
): Promise<{ stdout: string; stderr: string }> {
  const opts: RunTarOptions =
    signalOrOptions && 'aborted' in signalOrOptions
      ? { signal: signalOrOptions }
      : (signalOrOptions ?? {});
  const externalSignal = opts.signal;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TAR_TIMEOUT_MS;
  const maxStdoutBytes = opts.maxStdoutBytes ?? MAX_TAR_STDOUT_BYTES;
  const maxStderrBytes = opts.maxStderrBytes ?? MAX_TAR_STDERR_BYTES;

  if (externalSignal?.aborted) {
    throw createAbortError('Backup cancelled');
  }
  const proc = Bun.spawn(['tar', ...args], {
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const controller = new AbortController();
  let killTimer: ReturnType<typeof setTimeout> | null = null;
  let timedOut = false;

  const terminateProc = () => {
    controller.abort();
    try {
      proc.kill('SIGTERM');
    } catch {
      // ignore if already exited
    }
    if (!killTimer) {
      killTimer = setTimeout(() => {
        try {
          proc.kill('SIGKILL');
        } catch {
          // ignore if already exited
        }
      }, 3000);
    }
  };

  const onExternalAbort = () => terminateProc();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  const timeoutTimer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          terminateProc();
        }, timeoutMs)
      : null;

  try {
    const [stdout, stderr, exitCode] = await Promise.all([
      readBoundedTextStream(proc.stdout, maxStdoutBytes, controller.signal).catch((err) => {
        if (err instanceof BodyTooLargeError) {
          terminateProc();
          throw new Error(`tar ${args[0] ?? ''} output exceeded ${maxStdoutBytes} bytes`);
        }
        if (controller.signal.aborted) return '';
        throw err;
      }),
      readBoundedTextStream(proc.stderr, maxStderrBytes, controller.signal).catch((err) => {
        if (err instanceof BodyTooLargeError) {
          return '[stderr truncated]';
        }
        if (controller.signal.aborted) return '';
        throw err;
      }),
      proc.exited,
    ]);
    if (externalSignal?.aborted) {
      throw createAbortError('Backup cancelled');
    }
    if (timedOut) {
      throw new Error(`tar ${args[0] ?? ''} timed out after ${timeoutMs}ms`);
    }
    if (exitCode !== 0) {
      throw new Error(
        `tar ${args[0] ?? ''} failed (exit ${exitCode}): ${stderr.trim() || stdout.trim()}`
      );
    }
    return { stdout, stderr };
  } finally {
    if (timeoutTimer) clearTimeout(timeoutTimer);
    if (killTimer) clearTimeout(killTimer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

const TAR_BLOCK_BYTES = 512;
const TAR_EOF_BYTES = TAR_BLOCK_BYTES * 2;

export function estimateTarStreamBytes(fileSizes: readonly number[], dirCount = 0): number {
  let total = Math.max(0, dirCount) * TAR_BLOCK_BYTES + TAR_EOF_BYTES;
  for (const rawSize of fileSizes) {
    const size = Math.max(0, Number.isFinite(rawSize) ? rawSize : 0);
    const paddedPayload = Math.ceil(size / TAR_BLOCK_BYTES) * TAR_BLOCK_BYTES;
    total += TAR_BLOCK_BYTES + paddedPayload;
  }
  return total;
}

function formatCompactArchiveBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

async function createTarGzArchiveWithProgress(params: {
  stageDir: string;
  entries: string[];
  outputPath: string;
  expectedUncompressedBytes: number;
  percentStart: number;
  percentEnd: number;
  signal?: AbortSignal;
  onProgress?: (update: BackupProgressUpdate) => void;
}): Promise<void> {
  const {
    stageDir,
    entries,
    outputPath,
    expectedUncompressedBytes,
    percentStart,
    percentEnd,
    signal,
    onProgress,
  } = params;

  if (signal?.aborted) {
    throw createAbortError('Backup cancelled');
  }

  const proc = Bun.spawn(['tar', '-cf', '-', '-C', stageDir, ...entries], {
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const stderrPromise = new Response(proc.stderr).text();

  const onAbort = () => {
    try {
      proc.kill();
    } catch {
      // ignore if already exited
    }
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  const startedAtMs = Date.now();
  let uncompressedBytes = 0;
  let compressedBytes = 0;
  let lastEmitMs = 0;

  const emitProgress = (force = false) => {
    if (!onProgress) return;
    const nowMs = Date.now();
    if (!force && nowMs - lastEmitMs < 150) return;
    lastEmitMs = nowMs;

    const totalBytes = Math.max(expectedUncompressedBytes, uncompressedBytes, 1);
    const ratio = Math.min(1, uncompressedBytes / totalBytes);
    const percent = Math.min(
      percentEnd,
      Math.max(percentStart, Math.round(percentStart + ratio * (percentEnd - percentStart)))
    );
    const elapsedMs = nowMs - startedAtMs;
    const transferBytesPerSec =
      elapsedMs >= 150 && uncompressedBytes > 0
        ? Math.round((uncompressedBytes * 1000) / elapsedMs)
        : null;

    onProgress({
      stage: 'Compressing archive…',
      percent,
      transferredBytes: uncompressedBytes,
      totalBytes,
      transferBytesPerSec,
      currentFile:
        compressedBytes > 0 ? `${formatCompactArchiveBytes(compressedBytes)} archive` : null,
    });
  };

  emitProgress(true);

  const inputCounter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      uncompressedBytes += chunk.length;
      emitProgress(false);
      callback(null, chunk);
    },
  });

  const outputCounter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      compressedBytes += chunk.length;
      callback(null, chunk);
    },
  });

  try {
    const sourceStream = Readable.from(proc.stdout);
    await pipeline(
      sourceStream,
      inputCounter,
      createGzip(),
      outputCounter,
      createWriteStream(outputPath),
      ...(signal ? [{ signal }] : [])
    );

    const [stderr, exitCode] = await Promise.all([stderrPromise, proc.exited]);
    if (signal?.aborted) {
      throw createAbortError('Backup cancelled');
    }
    if (exitCode !== 0) {
      throw new Error(`tar -cf failed (exit ${exitCode}): ${stderr.trim()}`);
    }
    emitProgress(true);
  } catch (err) {
    onAbort();
    await Promise.allSettled([stderrPromise, proc.exited]);
    if (signal?.aborted || isAbortError(err)) {
      throw createAbortError('Backup cancelled');
    }
    throw err;
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}

function readTableCount(sqlite: Database, table: string): number {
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

export function resolveBackupFilePath(backupsDir: string, filename: string): string {
  const trimmed = filename.trim();
  if (!trimmed || !BACKUP_FILENAME_RE.test(trimmed) || trimmed.startsWith('.')) {
    throw new Error('Invalid backup filename');
  }
  const fullPath = join(backupsDir, trimmed);
  if (!isInsideRoot(backupsDir, fullPath)) {
    throw new Error('Invalid backup filename');
  }
  return fullPath;
}

interface CachedBackupMeta {
  version: 1;
  archiveSizeBytes: number;
  archiveMtimeMs: number;
  manifest: BackupManifest | null;
  breakdown: BackupArchiveBreakdown;
}

const backupMetaCache = new Map<string, CachedBackupMeta>();

export function getBackupMetaSidecarPath(archivePath: string): string {
  return join(dirname(archivePath), `.${basename(archivePath)}.meta.json`);
}

export function clearBackupMetaMemoryCache(): void {
  backupMetaCache.clear();
}

function isMatchingCachedMeta(
  value: unknown,
  sizeBytes: number,
  mtimeMs: number
): value is CachedBackupMeta {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<CachedBackupMeta>;
  return (
    candidate.version === 1 &&
    candidate.archiveSizeBytes === sizeBytes &&
    typeof candidate.archiveMtimeMs === 'number' &&
    Math.abs(candidate.archiveMtimeMs - mtimeMs) < 1 &&
    Boolean(candidate.breakdown && typeof candidate.breakdown === 'object')
  );
}

function readBackupMetaCache(
  archivePath: string,
  sizeBytes: number,
  mtimeMs: number
): CachedBackupMeta | null {
  const mem = backupMetaCache.get(archivePath);
  if (isMatchingCachedMeta(mem, sizeBytes, mtimeMs)) {
    return mem;
  }
  const sidecarPath = getBackupMetaSidecarPath(archivePath);
  if (!existsSync(sidecarPath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(sidecarPath, 'utf8')) as unknown;
    if (isMatchingCachedMeta(parsed, sizeBytes, mtimeMs)) {
      backupMetaCache.set(archivePath, parsed);
      return parsed;
    }
  } catch {
    // Ignore corrupt or unreadable sidecar; will regenerate from archive
  }
  return null;
}

function writeBackupMetaCache(archivePath: string, meta: CachedBackupMeta): void {
  backupMetaCache.set(archivePath, meta);
  try {
    writeFileSync(getBackupMetaSidecarPath(archivePath), JSON.stringify(meta), 'utf8');
  } catch {
    // Best-effort persistent cache
  }
}

function removeBackupMetaCache(archivePath: string): void {
  backupMetaCache.delete(archivePath);
  try {
    rmSync(getBackupMetaSidecarPath(archivePath), { force: true });
  } catch {
    // Best-effort cleanup
  }
}

async function tryExtractManifest(
  archivePath: string,
  memberName: string
): Promise<BackupManifest | null> {
  try {
    const { stdout } = await runTar(['--occurrence=1', '-xOzf', archivePath, memberName]);
    const parsed = JSON.parse(stdout) as BackupManifest;
    return parsed && parsed.version === 1 ? parsed : null;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/unrecognized option|unknown option|illegal option/i.test(msg)) {
      const { stdout } = await runTar(['-xOzf', archivePath, memberName]);
      const parsed = JSON.parse(stdout) as BackupManifest;
      return parsed && parsed.version === 1 ? parsed : null;
    }
    throw err;
  }
}

async function readManifestFromArchive(archivePath: string): Promise<BackupManifest | null> {
  // New archives pack manifest.json as the very first member without a leading ./
  try {
    const manifest = await tryExtractManifest(archivePath, 'manifest.json');
    if (manifest) return manifest;
  } catch {
    // Fallback for legacy archives created with `tar -czf ... -C stageDir .`
    try {
      const manifest = await tryExtractManifest(archivePath, './manifest.json');
      if (manifest) return manifest;
    } catch {
      return null;
    }
  }
  return null;
}

function parseTarVerboseLine(
  rawLine: string
): { typeChar: string; size: number; rawPath: string } | null {
  const line = rawLine.trim();
  if (!line) return null;
  const typeChar = line[0] ?? '';
  const parts = line.split(/\s+/);
  if (parts.length < 6) return null;
  const isGnuFormat = parts[1]?.includes('/') ?? false;
  if (!isGnuFormat && parts.length < 9) return null;
  const size = Number(isGnuFormat ? parts[2] : parts[4]);
  const rawPath = (isGnuFormat ? parts.slice(5) : parts.slice(8)).join(' ');
  if (!Number.isFinite(size) || size < 0 || !rawPath) return null;
  return { typeChar, size, rawPath };
}

async function inspectArchiveSizes(archivePath: string): Promise<{
  dbSizeBytes: number;
  coversSizeBytes: number;
  coverCount: number;
  manifestSizeBytes: number;
}> {
  let dbSizeBytes = 0;
  let coversSizeBytes = 0;
  let coverCount = 0;
  let manifestSizeBytes = 0;
  try {
    const { stdout } = await runTar(['-tvzf', archivePath]);
    for (const rawLine of stdout.split('\n')) {
      const parsed = parseTarVerboseLine(rawLine);
      if (parsed?.typeChar !== '-') continue;
      const normalized = normalizeArchiveEntry(parsed.rawPath);
      if (normalized === 'audiobooks.sqlite') {
        dbSizeBytes += parsed.size;
      } else if (normalized === 'manifest.json') {
        manifestSizeBytes += parsed.size;
      } else if (normalized.startsWith('covers/') && !normalized.endsWith('/')) {
        coversSizeBytes += parsed.size;
        coverCount += 1;
      }
    }
  } catch {
    // Best-effort inspection for legacy/partial archives
  }
  return { dbSizeBytes, coversSizeBytes, coverCount, manifestSizeBytes };
}

export async function listBackups(backupsDir: string): Promise<{
  backups: BackupItem[];
  totalSizeBytes: number;
}> {
  if (!existsSync(backupsDir)) {
    return { backups: [], totalSizeBytes: 0 };
  }

  const entries = readdirSync(backupsDir, { withFileTypes: true }).filter(
    (entry) => entry.isFile() && BACKUP_FILENAME_RE.test(entry.name) && !entry.name.startsWith('.')
  );

  const resolved = await Promise.all(
    entries.map(async (entry): Promise<BackupItem | null> => {
      const absPath = join(backupsDir, entry.name);
      let st: ReturnType<typeof statSync>;
      try {
        st = statSync(absPath);
      } catch {
        return null;
      }

      const cached = readBackupMetaCache(absPath, st.size, st.mtimeMs);
      let manifest: BackupManifest | null;
      let breakdown: BackupArchiveBreakdown;

      if (cached) {
        manifest = cached.manifest;
        breakdown = cached.breakdown;
      } else {
        manifest = await readManifestFromArchive(absPath);

        if (manifest && typeof manifest.coversSizeBytes === 'number') {
          const manifestSizeBytes = Buffer.byteLength(JSON.stringify(manifest, null, 2), 'utf8');
          breakdown = {
            dbSizeBytes: manifest.dbSizeBytes,
            coversSizeBytes: manifest.coversSizeBytes,
            coverCount: manifest.coverCount,
            manifestSizeBytes,
            uncompressedTotalBytes:
              manifest.dbSizeBytes + manifest.coversSizeBytes + manifestSizeBytes,
            compressedTotalBytes: st.size,
            ...(manifest.dbBreakdown ? { dbCategories: manifest.dbBreakdown } : {}),
          };
        } else {
          const inspected = await inspectArchiveSizes(absPath);
          const dbSizeBytes = manifest?.dbSizeBytes ?? inspected.dbSizeBytes;
          const coversSizeBytes =
            manifest && !manifest.includeCovers ? 0 : inspected.coversSizeBytes;
          const coverCount = manifest?.coverCount ?? inspected.coverCount;
          const manifestSizeBytes = inspected.manifestSizeBytes;
          breakdown = {
            dbSizeBytes,
            coversSizeBytes,
            coverCount,
            manifestSizeBytes,
            uncompressedTotalBytes: dbSizeBytes + coversSizeBytes + manifestSizeBytes,
            compressedTotalBytes: st.size,
            ...(manifest?.dbBreakdown ? { dbCategories: manifest.dbBreakdown } : {}),
          };
        }

        writeBackupMetaCache(absPath, {
          version: 1,
          archiveSizeBytes: st.size,
          archiveMtimeMs: st.mtimeMs,
          manifest,
          breakdown,
        });
      }

      return {
        filename: entry.name,
        sizeBytes: st.size,
        createdAt: manifest?.createdAt ?? st.mtime.toISOString(),
        trigger: manifest?.trigger ?? inferTriggerFromFilename(entry.name),
        includeCovers: manifest ? manifest.includeCovers : breakdown.coverCount > 0,
        manifest,
        breakdown,
      };
    })
  );

  const items: BackupItem[] = [];
  let totalSizeBytes = 0;
  for (const item of resolved) {
    if (!item) continue;
    items.push(item);
    totalSizeBytes += item.sizeBytes;
  }

  items.sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt) || b.filename.localeCompare(a.filename)
  );
  return { backups: items, totalSizeBytes };
}

export function deleteBackup(backupsDir: string, filename: string): boolean {
  const absPath = resolveBackupFilePath(backupsDir, filename);
  if (!existsSync(absPath)) return false;
  rmSync(absPath, { force: true });
  removeBackupMetaCache(absPath);
  return true;
}

export function pruneScheduledBackups(backupsDir: string, keepCount: number): number {
  if (!Number.isFinite(keepCount) || keepCount < 1 || !existsSync(backupsDir)) {
    return 0;
  }
  const scheduled = readdirSync(backupsDir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        BACKUP_FILENAME_RE.test(entry.name) &&
        !entry.name.startsWith('.') &&
        entry.name.includes('-scheduled')
    )
    .map((entry) => {
      const absPath = join(backupsDir, entry.name);
      const st = statSync(absPath);
      return { name: entry.name, absPath, mtimeMs: st.mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name));

  let pruned = 0;
  for (const item of scheduled.slice(keepCount)) {
    try {
      rmSync(item.absPath, { force: true });
      removeBackupMetaCache(item.absPath);
      pruned += 1;
    } catch {
      // ignore individual delete errors
    }
  }
  return pruned;
}

export async function createBackup(
  deps: Pick<AppDependencies, 'config' | 'sqlite' | 'db'>,
  options: CreateBackupOptions
): Promise<CreateBackupResult> {
  const { config, sqlite, db } = deps;
  const includeCovers = options.includeCovers ?? true;
  const signal = options.signal;
  const onProgress = options.onProgress;
  const now = new Date();
  const backupStartMs = now.getTime();
  const createdAt = now.toISOString();

  const checkAborted = () => {
    if (signal?.aborted) {
      throw createAbortError('Backup cancelled');
    }
  };

  mkdirSync(config.backupsDir, { recursive: true });
  const stageDir = uniqueTempDir(config.backupsDir, 'backup-stage');
  const baseFilename = `audiobook-backup-${formatBackupTimestamp(now)}-${options.trigger}.tar.gz`;
  let finalFilename = baseFilename;
  let finalPath = join(config.backupsDir, finalFilename);
  let counter = 1;
  while (existsSync(finalPath)) {
    finalFilename = `audiobook-backup-${formatBackupTimestamp(now)}-${options.trigger}-${counter}.tar.gz`;
    finalPath = join(config.backupsDir, finalFilename);
    counter += 1;
  }
  const tmpArchivePath = join(config.backupsDir, `.${finalFilename}.tmp-${Date.now()}`);

  try {
    checkAborted();
    onProgress?.({ stage: 'Snapshotting database…', percent: 5 });
    // Yield once so HTTP 202 and initial SSE toast flush before synchronous VACUUM INTO
    if (onProgress) {
      await new Promise<void>((r) => setTimeout(r, 0));
    }
    checkAborted();

    const dbSnapPath = join(stageDir, 'audiobooks.sqlite');
    // Atomic, consistent online SQLite snapshot (works cleanly under WAL mode)
    const escapedPath = dbSnapPath.replace(/'/g, "''");
    sqlite.exec(`VACUUM INTO '${escapedPath}';`);
    const dbSizeBytes = statSync(dbSnapPath).size;
    checkAborted();

    let dbBreakdown: BackupDbCategorySummary[] | undefined;
    const snapDb = new Database(dbSnapPath, { readonly: true });
    try {
      dbBreakdown = computeDatabaseBreakdown(snapDb).categories.map((cat) => ({
        id: cat.id,
        label: cat.label,
        sizeBytes: cat.sizeBytes,
        rowCount: cat.rowCount,
      }));
    } catch {
      dbBreakdown = undefined;
    } finally {
      snapDb.close();
    }

    const coverFileSizes: number[] = [];
    let coverCount = 0;
    let coversSizeBytes = 0;
    if (includeCovers && existsSync(config.coversDir)) {
      const stageCoversDir = join(stageDir, 'covers');
      mkdirSync(stageCoversDir, { recursive: true });
      const coverEntries = (await readdir(config.coversDir, { withFileTypes: true })).filter(
        (entry) => entry.isFile() && !entry.name.startsWith('.')
      );
      const coverFiles: Array<{ name: string; srcPath: string; size: number }> = [];
      let totalCoversBytes = 0;
      const COVER_CONCURRENCY = 6;

      let statIdx = 0;
      const statWorkers = Array.from(
        { length: Math.min(COVER_CONCURRENCY, coverEntries.length) },
        async () => {
          while (statIdx < coverEntries.length) {
            checkAborted();
            const entry = coverEntries[statIdx++]!;
            const srcPath = join(config.coversDir, entry.name);
            try {
              const st = await stat(srcPath);
              coverFiles.push({ name: entry.name, srcPath, size: st.size });
              totalCoversBytes += st.size;
            } catch {
              // Skip unreadable/vanished cover file
            }
          }
        }
      );
      await Promise.all(statWorkers);
      checkAborted();

      const totalCovers = coverFiles.length;
      if (totalCovers > 0) {
        const copyStartMs = Date.now();
        let lastCoverEmitMs = 0;
        onProgress?.({
          stage: `Copying cover art (0/${totalCovers})…`,
          percent: 15,
          transferredBytes: 0,
          totalBytes: totalCoversBytes,
          transferBytesPerSec: null,
          currentFile: null,
        });

        let copyIdx = 0;
        const copyWorkers = Array.from(
          { length: Math.min(COVER_CONCURRENCY, totalCovers) },
          async () => {
            while (copyIdx < totalCovers) {
              checkAborted();
              const item = coverFiles[copyIdx++]!;
              await copyFile(item.srcPath, join(stageCoversDir, item.name));
              coversSizeBytes += item.size;
              coverFileSizes.push(item.size);
              coverCount += 1;
              const nowMs = Date.now();
              if (
                onProgress &&
                (coverCount === totalCovers ||
                  coverCount % 25 === 0 ||
                  nowMs - lastCoverEmitMs >= 150)
              ) {
                lastCoverEmitMs = nowMs;
                const ratio =
                  totalCoversBytes > 0
                    ? coversSizeBytes / totalCoversBytes
                    : coverCount / totalCovers;
                const pct = 15 + Math.round(Math.min(1, ratio) * 25);
                const elapsedMs = nowMs - copyStartMs;
                const transferBytesPerSec =
                  elapsedMs >= 150 && coversSizeBytes > 0
                    ? Math.round((coversSizeBytes * 1000) / elapsedMs)
                    : null;
                onProgress({
                  stage: `Copying cover art (${coverCount}/${totalCovers})…`,
                  percent: pct,
                  transferredBytes: coversSizeBytes,
                  totalBytes: totalCoversBytes,
                  transferBytesPerSec,
                  currentFile: null,
                });
              }
            }
          }
        );
        await Promise.all(copyWorkers);
      }
    }

    const hasCovers = includeCovers && coverCount > 0;
    checkAborted();
    onProgress?.({
      stage: 'Writing manifest…',
      percent: hasCovers ? 42 : 25,
      transferredBytes: null,
      totalBytes: null,
      transferBytesPerSec: null,
      currentFile: null,
    });

    const manifest: BackupManifest = {
      version: 1,
      createdAt,
      trigger: options.trigger,
      includeCovers,
      dbSizeBytes,
      coverCount,
      coversSizeBytes,
      ...(dbBreakdown ? { dbBreakdown } : {}),
      stats: {
        users: readTableCount(sqlite, 'users'),
        libraries: readTableCount(sqlite, 'libraries'),
        books: readTableCount(sqlite, 'books'),
        tracks: readTableCount(sqlite, 'tracks'),
      },
    };
    const manifestJson = JSON.stringify(manifest, null, 2);
    const manifestSizeBytes = Buffer.byteLength(manifestJson, 'utf8');
    writeFileSync(join(stageDir, 'manifest.json'), manifestJson, 'utf8');

    checkAborted();
    // Pack manifest.json first so `tar --occurrence=1` can read it without scanning the entire archive
    const tarEntries = ['manifest.json', 'audiobooks.sqlite'];
    const hasStagedCoversDir = includeCovers && existsSync(join(stageDir, 'covers'));
    if (hasStagedCoversDir) {
      tarEntries.push('covers');
    }
    const expectedTarBytes = estimateTarStreamBytes(
      [manifestSizeBytes, dbSizeBytes, ...coverFileSizes],
      hasStagedCoversDir ? 1 : 0
    );
    await createTarGzArchiveWithProgress({
      stageDir,
      entries: tarEntries,
      outputPath: tmpArchivePath,
      expectedUncompressedBytes: expectedTarBytes,
      percentStart: hasCovers ? 45 : 30,
      percentEnd: 95,
      signal,
      onProgress,
    });
    checkAborted();

    onProgress?.({
      stage: 'Finalizing backup…',
      percent: 95,
      transferredBytes: null,
      totalBytes: null,
      transferBytesPerSec: null,
      currentFile: null,
    });
    renameSync(tmpArchivePath, finalPath);

    const finalStat = statSync(finalPath);
    const sizeBytes = finalStat.size;
    let prunedCount = 0;
    if (options.trigger === 'scheduled' && options.keepCount && options.keepCount > 0) {
      prunedCount = pruneScheduledBackups(config.backupsDir, options.keepCount);
    }

    const breakdown: BackupArchiveBreakdown = {
      dbSizeBytes,
      coversSizeBytes,
      coverCount,
      manifestSizeBytes,
      uncompressedTotalBytes: dbSizeBytes + coversSizeBytes + manifestSizeBytes,
      compressedTotalBytes: sizeBytes,
      ...(dbBreakdown ? { dbCategories: dbBreakdown } : {}),
    };

    writeBackupMetaCache(finalPath, {
      version: 1,
      archiveSizeBytes: sizeBytes,
      archiveMtimeMs: finalStat.mtimeMs,
      manifest,
      breakdown,
    });

    const backup: BackupItem = {
      filename: finalFilename,
      sizeBytes,
      createdAt,
      trigger: options.trigger,
      includeCovers,
      manifest,
      breakdown,
    };

    if (options.trigger !== 'pre-restore') {
      recordActivity(db, {
        category: 'admin',
        action: 'backup.create',
        status: 'completed',
        summary: `Created ${options.trigger} backup ${finalFilename} (${(sizeBytes / (1024 * 1024)).toFixed(2)} MB${includeCovers ? `, ${coverCount} covers` : ', DB only'})`,
        actorUserId: options.actorUserId ?? null,
        actorUsername:
          options.actorUsername ?? (options.trigger === 'scheduled' ? 'Scheduler' : null),
        targetType: 'backup',
        targetId: finalFilename,
        targetLabel: finalFilename,
        details: {
          filename: finalFilename,
          trigger: options.trigger,
          includeCovers,
          sizeBytes,
          totalBytes: sizeBytes,
          dbSizeBytes: breakdown.dbSizeBytes,
          coversSizeBytes: breakdown.coversSizeBytes,
          coverCount,
          prunedCount,
          durationMs: Math.max(0, Date.now() - backupStartMs),
        },
      });
    }

    return { backup, prunedCount };
  } catch (err) {
    rmSync(tmpArchivePath, { force: true });
    if (options.trigger !== 'pre-restore') {
      const wasCancelled = isAbortError(err) || Boolean(signal?.aborted);
      recordActivity(db, {
        category: 'admin',
        action: 'backup.create',
        status: wasCancelled ? 'cancelled' : 'failed',
        summary: wasCancelled
          ? `Cancelled ${options.trigger} backup`
          : `Failed to create ${options.trigger} backup: ${err instanceof Error ? err.message : String(err)}`,
        actorUserId: options.actorUserId ?? null,
        actorUsername:
          options.actorUsername ?? (options.trigger === 'scheduled' ? 'Scheduler' : null),
        targetType: 'backup',
        details: {
          trigger: options.trigger,
          includeCovers,
          durationMs: Math.max(0, Date.now() - backupStartMs),
          error: err instanceof Error ? err.message : String(err),
        },
      });
    }
    throw err;
  } finally {
    rmSync(stageDir, { recursive: true, force: true });
  }
}

function normalizeArchiveEntry(raw: string): string {
  return raw.trim().replace(/^\.\//, '');
}

export async function validateBackupArchiveEntries(
  archivePath: string,
  options?: {
    signal?: AbortSignal;
    maxEntries?: number;
    maxUncompressedBytes?: number;
  }
): Promise<void> {
  const maxEntries = options?.maxEntries ?? MAX_RESTORE_ARCHIVE_ENTRIES;
  const maxUncompressedBytes = options?.maxUncompressedBytes ?? MAX_RESTORE_UNCOMPRESSED_BYTES;
  // Use verbose listing (-tvzf) to reject symlinks/hardlinks/devices and tar bombs before extraction
  const { stdout } = await runTar(['-tvzf', archivePath], { signal: options?.signal });
  const lines = stdout
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    throw new Error('Backup archive is empty');
  }

  let hasDatabase = false;
  let entryCount = 0;
  let totalUncompressedBytes = 0;
  for (const line of lines) {
    entryCount += 1;
    if (entryCount > maxEntries) {
      throw new Error(`Backup archive exceeds maximum allowed entry count (${maxEntries})`);
    }
    const typeChar = line[0];
    if (typeChar !== '-' && typeChar !== 'd') {
      throw new Error(
        'Backup archive contains unsupported entry type (symlinks/special files are not allowed)'
      );
    }
    const parsed = parseTarVerboseLine(line);
    if (!parsed) {
      throw new Error('Unable to parse backup archive listing');
    }
    const { rawPath, size } = parsed;
    if (typeChar === '-') {
      totalUncompressedBytes += size;
      if (totalUncompressedBytes > maxUncompressedBytes) {
        throw new Error(
          `Backup archive exceeds maximum allowed uncompressed size (${maxUncompressedBytes} bytes)`
        );
      }
    }
    if (rawPath.startsWith('/') || rawPath.includes('\\')) {
      throw new Error(`Unsafe path in backup archive: ${rawPath}`);
    }
    const normalized = normalizeArchiveEntry(rawPath).replace(/\/+$/, '');
    if (!normalized || normalized === '.') continue;
    const segments = normalized.split('/');
    if (segments.some((seg) => seg === '..' || seg === '')) {
      throw new Error(`Unsafe path traversal in backup archive: ${rawPath}`);
    }
    if (normalized === 'audiobooks.sqlite') {
      if (typeChar !== '-') throw new Error('audiobooks.sqlite must be a regular file');
      hasDatabase = true;
      continue;
    }
    if (normalized === 'manifest.json') {
      if (typeChar !== '-') throw new Error('manifest.json must be a regular file');
      continue;
    }
    if (normalized === 'covers') {
      continue;
    }
    if (normalized.startsWith('covers/')) {
      const relCover = posix.relative('covers', normalized);
      if (relCover.includes('/') || relCover.startsWith('.')) {
        throw new Error(`Unexpected nested cover path in backup archive: ${rawPath}`);
      }
      continue;
    }
    throw new Error(`Unexpected file in backup archive: ${rawPath}`);
  }

  if (!hasDatabase) {
    throw new Error('Backup archive is missing audiobooks.sqlite');
  }
}

function validateAndPrepareStagedDatabase(dbPath: string, clearSessions: boolean): void {
  const stagedDb = new Database(dbPath);
  try {
    const checkRow = stagedDb.query('PRAGMA integrity_check;').get() as {
      integrity_check?: string;
    } | null;
    if (checkRow?.integrity_check !== 'ok') {
      throw new Error(`SQLite integrity check failed: ${checkRow?.integrity_check ?? 'unknown'}`);
    }

    const tableRows = stagedDb
      .query("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as Array<{ name: string }>;
    const tableNames = new Set(tableRows.map((row) => row.name));
    for (const required of REQUIRED_SCHEMA_TABLES) {
      if (!tableNames.has(required)) {
        throw new Error(`Backup database is missing required table "${required}"`);
      }
    }

    if (clearSessions && tableNames.has('sessions')) {
      stagedDb.exec('DELETE FROM sessions;');
    }

    // Checkpoint and switch out of WAL so the staged file is completely self-contained
    stagedDb.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    stagedDb.exec('PRAGMA journal_mode = DELETE;');
  } finally {
    stagedDb.close();
  }
}

export async function stageRestoreFromArchive(
  deps: AppDependencies,
  archivePath: string,
  options: StageRestoreOptions = {}
): Promise<StageRestoreResult> {
  const { config, db } = deps;
  const restoreStartMs = Date.now();
  const clearSessions = options.clearSessions ?? true;

  if (!existsSync(archivePath)) {
    throw new Error('Backup archive not found');
  }

  // 1. Validate tar entries before extracting anything
  options.onProgress?.({
    stage: 'Validating backup archive',
    percent: 10,
    currentFile: basename(archivePath),
  });
  await validateBackupArchiveEntries(archivePath, { signal: options.signal });

  // 2. Extract into a temporary staging directory and validate SQLite integrity
  const stageDir = uniqueTempDir(config.backupsDir, 'restore-stage');
  try {
    options.onProgress?.({
      stage: 'Extracting backup archive',
      percent: 22,
      currentFile: basename(archivePath),
    });
    await runTar(['-xzf', archivePath, '-C', stageDir], { signal: options.signal });

    const stagedDbPath = join(stageDir, 'audiobooks.sqlite');
    if (!existsSync(stagedDbPath)) {
      throw new Error('Backup archive did not contain audiobooks.sqlite');
    }

    options.onProgress?.({
      stage: 'Verifying database integrity',
      percent: 32,
      currentFile: 'audiobooks.sqlite',
    });
    validateAndPrepareStagedDatabase(stagedDbPath, clearSessions);

    let stagedManifest: BackupManifest | null = null;
    const manifestPath = join(stageDir, 'manifest.json');
    if (existsSync(manifestPath)) {
      try {
        const parsed = JSON.parse(readFileSync(manifestPath, 'utf8')) as BackupManifest;
        if (parsed && parsed.version === 1) stagedManifest = parsed;
      } catch {
        // manifest is optional metadata
      }
    }

    let coverCount = 0;
    const stagedCoversDir = join(stageDir, 'covers');
    if (existsSync(stagedCoversDir)) {
      coverCount = readdirSync(stagedCoversDir, { withFileTypes: true }).filter((e) =>
        e.isFile()
      ).length;
    }

    // 3. Create an automatic pre-restore safety backup of the current live database & covers
    options.onProgress?.({
      stage: 'Creating pre-restore safety backup',
      percent: 38,
      currentFile: null,
    });
    const { backup: safetyBackup } = await createBackup(deps, {
      trigger: 'pre-restore',
      includeCovers: true,
      actorUserId: options.actorUserId ?? null,
      actorUsername: options.actorUsername ?? null,
      signal: options.signal,
      onProgress: (sub) => {
        const scaledPercent = Math.min(90, Math.round(38 + (sub.percent / 100) * 52));
        options.onProgress?.({
          stage: `Safety backup: ${sub.stage}`,
          percent: scaledPercent,
          currentFile: sub.currentFile,
          transferredBytes: sub.transferredBytes,
          totalBytes: sub.totalBytes,
          transferBytesPerSec: sub.transferBytesPerSec,
        });
      },
    });

    // 4. Atomically place the validated staging directory at .pending-restore
    options.onProgress?.({
      stage: 'Staging restore for restart',
      percent: 94,
      currentFile: null,
      transferredBytes: null,
      totalBytes: null,
      transferBytesPerSec: null,
    });
    const pendingDir = join(config.backupsDir, PENDING_RESTORE_DIR_NAME);
    rmSync(pendingDir, { recursive: true, force: true });
    renameSync(stageDir, pendingDir);

    recordActivity(db, {
      category: 'admin',
      action: 'backup.restore',
      status: 'completed',
      summary: `Staged restore from ${basename(archivePath)} (safety backup: ${safetyBackup.filename})`,
      actorUserId: options.actorUserId ?? null,
      actorUsername: options.actorUsername ?? null,
      targetType: 'backup',
      targetId: basename(archivePath),
      targetLabel: basename(archivePath),
      details: {
        archiveFilename: basename(archivePath),
        safetyBackupFilename: safetyBackup.filename,
        clearSessions,
        coverCount,
        restoredCreatedAt: stagedManifest?.createdAt ?? undefined,
        restarting: Boolean(deps.onRequestRestart) && !options.deferRestart,
        durationMs: Math.max(0, Date.now() - restoreStartMs),
      },
    });

    const restarting = Boolean(deps.onRequestRestart);
    if (!options.deferRestart) {
      deps.onRequestRestart?.();
    }

    return {
      stagedManifest,
      safetyBackupFilename: safetyBackup.filename,
      clearSessions,
      coverCount,
      restarting,
    };
  } catch (err) {
    rmSync(stageDir, { recursive: true, force: true });
    const message = err instanceof Error ? err.message : String(err);
    recordActivity(db, {
      category: 'admin',
      action: 'backup.restore',
      status: 'failed',
      summary: `Failed to stage restore from ${basename(archivePath)}: ${message}`,
      actorUserId: options.actorUserId ?? null,
      actorUsername: options.actorUsername ?? null,
      targetType: 'backup',
      targetId: basename(archivePath),
      targetLabel: basename(archivePath),
      details: {
        archiveFilename: basename(archivePath),
        durationMs: Math.max(0, Date.now() - restoreStartMs),
        error: message,
      },
    });
    throw err;
  }
}

/**
 * Runs on server startup *before* opening SQLite. If a validated restore was staged in
 * `${backupsDir}/.pending-restore`, atomically swaps the database and covers into place.
 */
export function applyPendingRestoreIfPresent(config: AppConfig): boolean {
  const pendingDir = join(config.backupsDir, PENDING_RESTORE_DIR_NAME);
  const pendingDbPath = join(pendingDir, 'audiobooks.sqlite');
  if (!existsSync(pendingDbPath)) {
    return false;
  }

  console.log('[backup] Pending restore detected; applying database and covers...');
  mkdirSync(dirname(config.databasePath), { recursive: true });

  // Remove stale WAL/SHM files before replacing the main SQLite file
  rmSync(`${config.databasePath}-wal`, { force: true });
  rmSync(`${config.databasePath}-shm`, { force: true });
  rmSync(config.databasePath, { force: true });
  renameSync(pendingDbPath, config.databasePath);

  // Swap covers if the backup included them
  const pendingCoversDir = join(pendingDir, 'covers');
  if (existsSync(pendingCoversDir)) {
    mkdirSync(config.coversDir, { recursive: true });
    // Clear existing cover files and thumbs so restored covers match the DB cleanly
    for (const entry of readdirSync(config.coversDir, { withFileTypes: true })) {
      rmSync(join(config.coversDir, entry.name), { recursive: true, force: true });
    }
    for (const entry of readdirSync(pendingCoversDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      renameSync(join(pendingCoversDir, entry.name), join(config.coversDir, entry.name));
    }
    mkdirSync(config.coverThumbsDir, { recursive: true });
  } else {
    // Even on DB-only restore, clear stale thumbnails so they regenerate on demand
    rmSync(config.coverThumbsDir, { recursive: true, force: true });
    mkdirSync(config.coverThumbsDir, { recursive: true });
  }

  rmSync(pendingDir, { recursive: true, force: true });
  console.log('[backup] Restore applied successfully.');
  return true;
}

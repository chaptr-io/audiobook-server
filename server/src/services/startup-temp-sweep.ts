import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isNull } from 'drizzle-orm';
import type { AppConfig } from '../config';
import type { AppDatabase } from '../db';
import { books, libraryFolders } from '../db/schema';
import { isRealPathInsideAnyRoot } from '../lib/path-safety';
import {
  CONVERT_TMP_PREFIX,
  CUE_TMP_PREFIX,
  EMBED_TMP_PREFIX,
  INBOX_UPLOAD_TMP_PREFIX,
  MOVE_TMP_PREFIX,
  ORG_DIR_TMP_PREFIX,
  SIDECAR_TMP_PREFIX,
} from '../lib/temp-names';

const OS_TMP_PREFIXES = [
  'audiobook-convert-',
  'audiobook-preview-',
  'audiobook-identify-',
  'author-portrait-',
  'match-cover-',
  'embed-',
  'cover-',
  'batch-',
];

const BACKUP_TMP_PREFIXES = [
  '.restore-upload-',
  '.backup-stage-',
  '.restore-stage-',
  '.audiobook-backup-',
];

const FAILED_RESTORE_PREFIX = '.pending-restore-failed-';
const FAILED_RESTORE_RETENTION_MS = 24 * 60 * 60 * 1000;

const LIBRARY_FILE_TMP_PREFIXES = [
  CONVERT_TMP_PREFIX,
  EMBED_TMP_PREFIX,
  INBOX_UPLOAD_TMP_PREFIX,
  MOVE_TMP_PREFIX,
  SIDECAR_TMP_PREFIX,
  CUE_TMP_PREFIX,
  '.abs-move-',
];

function isOlderThanCutoff(fullPath: string, cutoffMs: number): boolean {
  try {
    const st = statSync(fullPath);
    return st.mtimeMs < cutoffMs;
  } catch {
    return false;
  }
}

async function isOlderThanCutoffAsync(fullPath: string, cutoffMs: number): Promise<boolean> {
  try {
    const st = await stat(fullPath);
    return st.mtimeMs < cutoffMs;
  } catch {
    return false;
  }
}

function isTempFilename(name: string): boolean {
  for (const prefix of LIBRARY_FILE_TMP_PREFIXES) {
    if (name.startsWith(prefix)) {
      if (prefix === INBOX_UPLOAD_TMP_PREFIX || prefix === '.abs-move-') {
        return name.endsWith('.tmp');
      }
      return true;
    }
  }
  return false;
}

function isCoverTempFilename(name: string): boolean {
  return (
    name.includes('.cover-tmp-') ||
    name.includes('.sync-tmp-') ||
    name.includes('.cover-check.') ||
    name.includes('.import.') ||
    name.includes('.tmp.') ||
    (name.startsWith('.') && (name.endsWith('.webp') || name.endsWith('.jpg')))
  );
}

function sweepCoverTempDir(dirPath: string, cutoffMs: number): number {
  if (!existsSync(dirPath)) return 0;
  let removed = 0;
  try {
    for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
      if (!entry.isFile() || !isCoverTempFilename(entry.name)) continue;
      const absPath = join(dirPath, entry.name);
      if (!isOlderThanCutoff(absPath, cutoffMs)) continue;
      try {
        rmSync(absPath, { force: true });
        removed++;
      } catch {
        // Best-effort cleanup
      }
    }
  } catch {
    // Best-effort cleanup
  }
  return removed;
}

/**
 * Sweep orphaned OS temp files, backup staging directories, failed restore quarantines (>24h),
 * and orphaned cover temp files synchronously at startup.
 */
export function sweepStartupOsAndBackupTemps(
  config: AppConfig,
  options?: { cutoffMs?: number; osTempDir?: string; failedRestoreRetentionMs?: number }
): { removedOsTemp: number; removedBackupTemp: number } {
  const cutoffMs = options?.cutoffMs ?? Date.now();
  const osTempDir = options?.osTempDir ?? tmpdir();
  const failedRestoreCutoffMs =
    cutoffMs - (options?.failedRestoreRetentionMs ?? FAILED_RESTORE_RETENTION_MS);
  let removedOsTemp = 0;
  let removedBackupTemp = 0;

  try {
    if (existsSync(osTempDir)) {
      for (const entry of readdirSync(osTempDir)) {
        if (!OS_TMP_PREFIXES.some((prefix) => entry.startsWith(prefix))) continue;
        const absPath = join(osTempDir, entry);
        if (!isOlderThanCutoff(absPath, cutoffMs)) continue;
        try {
          rmSync(absPath, { recursive: true, force: true });
          removedOsTemp++;
        } catch {
          // Best-effort cleanup
        }
      }
    }
  } catch {
    // Best-effort cleanup
  }

  try {
    if (existsSync(config.backupsDir)) {
      for (const entry of readdirSync(config.backupsDir)) {
        const isFailedRestore = entry.startsWith(FAILED_RESTORE_PREFIX);
        const matches =
          isFailedRestore || BACKUP_TMP_PREFIXES.some((prefix) => entry.startsWith(prefix));
        if (!matches) continue;
        // Don't touch completed backup archives (only .tmp-* or staging dirs/uploads)
        if (entry.startsWith('.audiobook-backup-') && !entry.includes('.tmp-')) continue;
        const absPath = join(config.backupsDir, entry);
        const targetCutoff = isFailedRestore ? failedRestoreCutoffMs : cutoffMs;
        if (!isOlderThanCutoff(absPath, targetCutoff)) continue;
        try {
          rmSync(absPath, { recursive: true, force: true });
          removedBackupTemp++;
        } catch {
          // Best-effort cleanup
        }
      }
    }
  } catch {
    // Best-effort cleanup
  }

  // Clean up any orphaned *.restore-tmp staging paths in DATA_DIR
  try {
    if (existsSync(config.DATA_DIR)) {
      for (const entry of readdirSync(config.DATA_DIR)) {
        if (!entry.endsWith('.restore-tmp')) continue;
        const absPath = join(config.DATA_DIR, entry);
        if (!isOlderThanCutoff(absPath, cutoffMs)) continue;
        try {
          rmSync(absPath, { recursive: true, force: true });
          removedBackupTemp++;
        } catch {
          // Best-effort cleanup
        }
      }
    }
  } catch {
    // Best-effort cleanup
  }

  // Sweep orphaned cover staging temp files inside covers/, covers/authors/, covers/thumbs/
  removedBackupTemp += sweepCoverTempDir(config.coversDir, cutoffMs);
  removedBackupTemp += sweepCoverTempDir(join(config.coversDir, 'authors'), cutoffMs);
  removedBackupTemp += sweepCoverTempDir(config.coverThumbsDir, cutoffMs);

  return { removedOsTemp, removedBackupTemp };
}

function collectLibrarySweepContext(params: { config: AppConfig; db: AppDatabase }): {
  referencedBookPaths: Set<string>;
  roots: Set<string>;
} {
  const referencedBookPaths = new Set<string>();
  try {
    const rows = params.db
      .select({ relativePath: books.relativePath })
      .from(books)
      .where(isNull(books.trashedAt))
      .all();
    for (const r of rows) {
      if (r.relativePath) referencedBookPaths.add(r.relativePath.replace(/\\/g, '/'));
    }
  } catch {
    // Ignore DB read issues during sweep
  }

  const roots = new Set<string>();
  try {
    const folders = params.db
      .select({ fullPath: libraryFolders.fullPath })
      .from(libraryFolders)
      .all();
    for (const f of folders) {
      if (f.fullPath) roots.add(f.fullPath);
    }
  } catch {
    // Fallback to default AUDIOBOOKS_DIR
  }
  if (params.config.AUDIOBOOKS_DIR) {
    roots.add(params.config.AUDIOBOOKS_DIR);
  }
  if (params.config.INBOX_DIR) {
    roots.add(params.config.INBOX_DIR);
  }
  return { referencedBookPaths, roots };
}

/**
 * Synchronous library/inbox temp sweep (retained for unit tests).
 */
export function sweepLibraryAndInboxTemps(
  params: { config: AppConfig; db: AppDatabase },
  options?: { cutoffMs?: number; maxDepth?: number }
): { removedLibraryTemp: number; preservedOrgTempDirs: string[] } {
  const cutoffMs = options?.cutoffMs ?? Date.now();
  const maxDepth = options?.maxDepth ?? 6;
  let removedLibraryTemp = 0;
  const preservedOrgTempDirs: string[] = [];
  const { referencedBookPaths, roots } = collectLibrarySweepContext(params);

  const walk = (root: string, currentDir: string, relPrefix: string, depth: number) => {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const name = entry.name;
      if (name === '.recycle-bin' || name === '.git' || name === 'node_modules') continue;
      const absPath = join(currentDir, name);
      const relPath = relPrefix ? `${relPrefix}/${name}` : name;

      if (name.startsWith(ORG_DIR_TMP_PREFIX)) {
        if (!isRealPathInsideAnyRoot([root], absPath)) continue;
        if (!isOlderThanCutoff(absPath, cutoffMs)) continue;
        if (entry.isDirectory()) {
          let inner: string[] = [];
          try {
            inner = readdirSync(absPath);
          } catch {
            continue;
          }
          if (inner.length === 0 && !referencedBookPaths.has(relPath)) {
            try {
              rmSync(absPath, { recursive: true, force: true });
              removedLibraryTemp++;
            } catch {
              // Best-effort
            }
          } else {
            preservedOrgTempDirs.push(absPath);
            console.warn(
              `[startup-sweep] Preserved non-empty organize temp directory for inspection: ${absPath}`
            );
          }
        }
        continue;
      }

      if (isTempFilename(name)) {
        if (!isRealPathInsideAnyRoot([root], absPath)) continue;
        if (!isOlderThanCutoff(absPath, cutoffMs)) continue;
        try {
          rmSync(absPath, { recursive: true, force: true });
          removedLibraryTemp++;
        } catch {
          // Best-effort
        }
        continue;
      }

      if (entry.isDirectory()) {
        walk(root, absPath, relPath, depth + 1);
      }
    }
  };

  for (const root of roots) {
    if (!existsSync(root)) continue;
    walk(root, root, '', 0);
  }

  return { removedLibraryTemp, preservedOrgTempDirs };
}

/**
 * Non-blocking async library/inbox temp sweep used at server startup so walking large
 * NAS/SMB shares never stalls HTTP requests or Docker healthchecks.
 */
export async function sweepLibraryAndInboxTempsAsync(
  params: { config: AppConfig; db: AppDatabase },
  options?: { cutoffMs?: number; maxDepth?: number; signal?: AbortSignal }
): Promise<{ removedLibraryTemp: number; preservedOrgTempDirs: string[] }> {
  const cutoffMs = options?.cutoffMs ?? Date.now();
  const maxDepth = options?.maxDepth ?? 6;
  const signal = options?.signal;
  let removedLibraryTemp = 0;
  const preservedOrgTempDirs: string[] = [];
  const { referencedBookPaths, roots } = collectLibrarySweepContext(params);

  const walk = async (
    root: string,
    currentDir: string,
    relPrefix: string,
    depth: number
  ): Promise<void> => {
    if (signal?.aborted || depth > maxDepth) return;
    let entries;
    try {
      entries = await readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (signal?.aborted) return;
      if (entry.isSymbolicLink()) continue;
      const name = entry.name;
      if (name === '.recycle-bin' || name === '.git' || name === 'node_modules') continue;
      const absPath = join(currentDir, name);
      const relPath = relPrefix ? `${relPrefix}/${name}` : name;

      if (name.startsWith(ORG_DIR_TMP_PREFIX)) {
        if (!isRealPathInsideAnyRoot([root], absPath)) continue;
        if (!(await isOlderThanCutoffAsync(absPath, cutoffMs))) continue;
        if (entry.isDirectory()) {
          let inner: string[] = [];
          try {
            inner = await readdir(absPath);
          } catch {
            continue;
          }
          if (inner.length === 0 && !referencedBookPaths.has(relPath)) {
            try {
              await rm(absPath, { recursive: true, force: true });
              removedLibraryTemp++;
            } catch {
              // Best-effort
            }
          } else {
            preservedOrgTempDirs.push(absPath);
            console.warn(
              `[startup-sweep] Preserved non-empty organize temp directory for inspection: ${absPath}`
            );
          }
        }
        continue;
      }

      if (isTempFilename(name)) {
        if (!isRealPathInsideAnyRoot([root], absPath)) continue;
        if (!(await isOlderThanCutoffAsync(absPath, cutoffMs))) continue;
        try {
          await rm(absPath, { recursive: true, force: true });
          removedLibraryTemp++;
        } catch {
          // Best-effort
        }
        continue;
      }

      if (entry.isDirectory()) {
        await walk(root, absPath, relPath, depth + 1);
      }
    }
  };

  for (const root of roots) {
    if (signal?.aborted) break;
    if (!existsSync(root)) continue;
    await walk(root, root, '', 0);
  }

  return { removedLibraryTemp, preservedOrgTempDirs };
}

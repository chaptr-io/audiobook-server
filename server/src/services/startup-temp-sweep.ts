import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isNull } from 'drizzle-orm';
import type { AppConfig } from '../config';
import type { AppDatabase } from '../db';
import { books, libraryFolders } from '../db/schema';
import {
  CONVERT_TMP_PREFIX,
  CUE_TMP_PREFIX,
  EMBED_TMP_PREFIX,
  INBOX_UPLOAD_TMP_PREFIX,
  MOVE_TMP_PREFIX,
  ORG_DIR_TMP_PREFIX,
  SIDECAR_TMP_PREFIX,
} from '../lib/temp-names';

const OS_TMP_PREFIXES = ['audiobook-convert-', 'audiobook-preview-', 'embed-', 'cover-', 'batch-'];

const BACKUP_TMP_PREFIXES = [
  '.restore-upload-',
  '.backup-stage-',
  '.restore-stage-',
  '.audiobook-backup-',
];

const LIBRARY_FILE_TMP_PREFIXES = [
  CONVERT_TMP_PREFIX,
  EMBED_TMP_PREFIX,
  INBOX_UPLOAD_TMP_PREFIX,
  MOVE_TMP_PREFIX,
  SIDECAR_TMP_PREFIX,
  CUE_TMP_PREFIX,
  '.abs-move-',
];

export interface TempSweepResult {
  removedOsTemp: number;
  removedBackupTemp: number;
  removedLibraryTemp: number;
  preservedOrgTempDirs: string[];
}

function isOlderThanCutoff(fullPath: string, cutoffMs: number): boolean {
  try {
    const st = statSync(fullPath);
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

/**
 * Sweep orphaned OS temp files and backup staging directories synchronously at startup.
 */
export function sweepStartupOsAndBackupTemps(
  config: AppConfig,
  options?: { cutoffMs?: number; osTempDir?: string }
): { removedOsTemp: number; removedBackupTemp: number } {
  const cutoffMs = options?.cutoffMs ?? Date.now();
  const osTempDir = options?.osTempDir ?? tmpdir();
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
        const matches = BACKUP_TMP_PREFIXES.some((prefix) => entry.startsWith(prefix));
        if (!matches) continue;
        // Don't touch completed backup archives (only .tmp-* or staging dirs/uploads)
        if (entry.startsWith('.audiobook-backup-') && !entry.includes('.tmp-')) continue;
        const absPath = join(config.backupsDir, entry);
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

  return { removedOsTemp, removedBackupTemp };
}

/**
 * Sweep orphaned temp files inside library roots and the inbox directory.
 * Uses `cutoffMs` (set to process startup time) so temp files created by newly started
 * jobs after boot are never touched.
 *
 * SAFETY: Never blindly deletes non-empty `__org-tmp-*` directories, because a crash
 * mid-organize may have moved a book's files into `__org-tmp-*`; only empty `__org-tmp-*`
 * directories are removed, and non-empty ones are logged for manual inspection.
 */
export function sweepLibraryAndInboxTemps(
  params: { config: AppConfig; db: AppDatabase },
  options?: { cutoffMs?: number; maxDepth?: number }
): { removedLibraryTemp: number; preservedOrgTempDirs: string[] } {
  const cutoffMs = options?.cutoffMs ?? Date.now();
  const maxDepth = options?.maxDepth ?? 6;
  let removedLibraryTemp = 0;
  const preservedOrgTempDirs: string[] = [];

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

  const walk = (currentDir: string, relPrefix: string, depth: number) => {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const name = entry.name;
      if (name === '.recycle-bin' || name === '.git' || name === 'node_modules') continue;
      const absPath = join(currentDir, name);
      const relPath = relPrefix ? `${relPrefix}/${name}` : name;

      if (name.startsWith(ORG_DIR_TMP_PREFIX)) {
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
        walk(absPath, relPath, depth + 1);
      }
    }
  };

  for (const root of roots) {
    if (!existsSync(root)) continue;
    walk(root, '', 0);
  }

  return { removedLibraryTemp, preservedOrgTempDirs };
}

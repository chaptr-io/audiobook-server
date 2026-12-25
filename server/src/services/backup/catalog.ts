import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { createConcurrencyLimiter } from '../../lib/concurrency';
import { inspectArchiveSizes, readManifestFromArchive } from './archive-inspect';
import { inferTriggerFromFilename, resolveBackupFilePath } from './tar';
import {
  BACKUP_FILENAME_RE,
  type BackupArchiveBreakdown,
  type BackupItem,
  type BackupManifest,
} from './types';

export interface CachedBackupMeta {
  version: 1;
  archiveSizeBytes: number;
  archiveMtimeMs: number;
  manifest: BackupManifest | null;
  breakdown: BackupArchiveBreakdown;
}

const backupInspectLimiter = createConcurrencyLimiter(3);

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

export function writeBackupMetaCache(archivePath: string, meta: CachedBackupMeta): void {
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
        const inspectedArchive = await backupInspectLimiter.run(async () => {
          const readManifest = await readManifestFromArchive(absPath);

          let computedBreakdown: BackupArchiveBreakdown;
          if (readManifest && typeof readManifest.coversSizeBytes === 'number') {
            const manifestSizeBytes = Buffer.byteLength(
              JSON.stringify(readManifest, null, 2),
              'utf8'
            );
            computedBreakdown = {
              dbSizeBytes: readManifest.dbSizeBytes,
              coversSizeBytes: readManifest.coversSizeBytes,
              coverCount: readManifest.coverCount,
              manifestSizeBytes,
              uncompressedTotalBytes:
                readManifest.dbSizeBytes + readManifest.coversSizeBytes + manifestSizeBytes,
              compressedTotalBytes: st.size,
              ...(readManifest.dbBreakdown ? { dbCategories: readManifest.dbBreakdown } : {}),
            };
          } else {
            const inspected = await inspectArchiveSizes(absPath);
            const dbSizeBytes = readManifest?.dbSizeBytes ?? inspected.dbSizeBytes;
            const coversSizeBytes =
              readManifest && !readManifest.includeCovers ? 0 : inspected.coversSizeBytes;
            const coverCount = readManifest?.coverCount ?? inspected.coverCount;
            const manifestSizeBytes = inspected.manifestSizeBytes;
            computedBreakdown = {
              dbSizeBytes,
              coversSizeBytes,
              coverCount,
              manifestSizeBytes,
              uncompressedTotalBytes: dbSizeBytes + coversSizeBytes + manifestSizeBytes,
              compressedTotalBytes: st.size,
              ...(readManifest?.dbBreakdown ? { dbCategories: readManifest.dbBreakdown } : {}),
            };
          }

          return { manifest: readManifest, breakdown: computedBreakdown };
        });

        manifest = inspectedArchive.manifest;
        breakdown = inspectedArchive.breakdown;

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

function pruneBackupsByMarker(
  backupsDir: string,
  marker: '-scheduled' | '-pre-restore',
  keepCount: number
): number {
  if (!Number.isFinite(keepCount) || keepCount < 1 || !existsSync(backupsDir)) {
    return 0;
  }
  const matching = readdirSync(backupsDir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        BACKUP_FILENAME_RE.test(entry.name) &&
        !entry.name.startsWith('.') &&
        entry.name.includes(marker)
    )
    .map((entry) => {
      const absPath = join(backupsDir, entry.name);
      const st = statSync(absPath);
      return { name: entry.name, absPath, mtimeMs: st.mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name));

  let pruned = 0;
  for (const item of matching.slice(keepCount)) {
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

export function pruneScheduledBackups(backupsDir: string, keepCount: number): number {
  return pruneBackupsByMarker(backupsDir, '-scheduled', keepCount);
}

export function prunePreRestoreBackups(backupsDir: string, keepCount = 5): number {
  return pruneBackupsByMarker(backupsDir, '-pre-restore', keepCount);
}

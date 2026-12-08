import { existsSync, readdirSync, readFileSync, type Stats, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

export const DEFAULT_ANDROID_APK_MOUNT_DIR = '/android-apk';

export interface AndroidApkInfo {
  available: boolean;
  filename: string | null;
  version: string | null;
  sizeBytes: number | null;
  updatedAt: string | null;
}

function findNewestApkInDir(dirPath: string): { apkPath: string; stat: Stats } | null {
  if (!dirPath || !existsSync(dirPath)) return null;
  try {
    const dirStat = statSync(dirPath);
    if (!dirStat.isDirectory()) return null;
    const entries = readdirSync(dirPath, { withFileTypes: true });
    let best: { apkPath: string; stat: Stats } | null = null;
    for (const entry of entries) {
      if (!entry.isFile() && !entry.isSymbolicLink()) continue;
      if (!entry.name.toLowerCase().endsWith('.apk')) continue;
      const candidatePath = join(dirPath, entry.name);
      try {
        const stat = statSync(candidatePath);
        if (!stat.isFile()) continue;
        if (
          !best ||
          stat.mtimeMs > best.stat.mtimeMs ||
          (stat.mtimeMs === best.stat.mtimeMs && entry.name > basename(best.apkPath))
        ) {
          best = { apkPath: candidatePath, stat };
        }
      } catch {
        // Ignore unreadable or vanishing entries
      }
    }
    return best;
  } catch {
    return null;
  }
}

export function resolveApkStat(
  apkPath: string | undefined,
  fallbackDirs?: readonly string[]
): { apkPath: string; stat: Stats } | null {
  const trimmed = apkPath?.trim();
  if (trimmed && existsSync(trimmed)) {
    try {
      const stat = statSync(trimmed);
      if (stat.isFile()) return { apkPath: trimmed, stat };
      if (stat.isDirectory()) {
        const found = findNewestApkInDir(trimmed);
        if (found) return found;
      }
    } catch {
      // Fall through to fallback directories
    }
  }

  if (fallbackDirs) {
    for (const dir of fallbackDirs) {
      const found = findNewestApkInDir(dir);
      if (found) return found;
    }
  }

  return null;
}

export function resolveApkVersion(apkPath: string): string | null {
  const apkFilename = basename(apkPath);
  const metadataPath = join(dirname(apkPath), 'output-metadata.json');
  if (existsSync(metadataPath)) {
    try {
      const parsed = JSON.parse(readFileSync(metadataPath, 'utf8')) as {
        elements?: Array<{ outputFile?: unknown; versionName?: unknown }>;
      };
      if (Array.isArray(parsed?.elements) && parsed.elements.length > 0) {
        const matching =
          parsed.elements.find((el) => el?.outputFile === apkFilename) ?? parsed.elements[0];
        if (typeof matching?.versionName === 'string') {
          const trimmed = matching.versionName.trim();
          if (trimmed.length > 0) return trimmed;
        }
      }
    } catch {
      // Fall through to filename version parsing
    }
  }

  const filenameMatch = /(?:^|[-_v])(\d+\.\d+(?:\.\d+)?)(?:[-_.]|$)/i.exec(
    apkFilename.replace(/\.apk$/i, '')
  );
  return filenameMatch?.[1] ?? null;
}

export function resolveAndroidApkInfo(
  apkPath: string | undefined,
  fallbackDirs?: readonly string[]
): AndroidApkInfo {
  const found = resolveApkStat(apkPath, fallbackDirs);
  if (!found) {
    return {
      available: false,
      filename: null,
      version: null,
      sizeBytes: null,
      updatedAt: null,
    };
  }

  return {
    available: true,
    filename: basename(found.apkPath),
    version: resolveApkVersion(found.apkPath),
    sizeBytes: found.stat.size,
    updatedAt: found.stat.mtime.toISOString(),
  };
}

export function buildApkDownloadFilename(version: string | null): string {
  if (!version) return 'audiobook-server.apk';
  const safe = version.replace(/[^0-9A-Za-z._-]/g, '');
  return safe.length > 0 ? `audiobook-server-v${safe}.apk` : 'audiobook-server.apk';
}

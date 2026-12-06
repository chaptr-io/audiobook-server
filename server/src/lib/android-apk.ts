import { existsSync, readFileSync, type Stats, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

export interface AndroidApkInfo {
  available: boolean;
  filename: string | null;
  version: string | null;
  sizeBytes: number | null;
  updatedAt: string | null;
}

export function resolveApkStat(
  apkPath: string | undefined
): { apkPath: string; stat: Stats } | null {
  if (!apkPath || !existsSync(apkPath)) return null;
  try {
    const stat = statSync(apkPath);
    if (!stat.isFile()) return null;
    return { apkPath, stat };
  } catch {
    return null;
  }
}

export function resolveApkVersion(apkPath: string): string | null {
  const metadataPath = join(dirname(apkPath), 'output-metadata.json');
  if (!existsSync(metadataPath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(metadataPath, 'utf8')) as {
      elements?: Array<{ outputFile?: unknown; versionName?: unknown }>;
    };
    if (!Array.isArray(parsed?.elements) || parsed.elements.length === 0) return null;
    const apkFilename = basename(apkPath);
    const matching =
      parsed.elements.find((el) => el?.outputFile === apkFilename) ?? parsed.elements[0];
    if (typeof matching?.versionName !== 'string') return null;
    const trimmed = matching.versionName.trim();
    return trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

export function resolveAndroidApkInfo(apkPath: string | undefined): AndroidApkInfo {
  const found = resolveApkStat(apkPath);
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

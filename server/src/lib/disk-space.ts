import { statfs } from 'node:fs/promises';

const DEFAULT_HEADROOM_BYTES = 128 * 1024 * 1024; // 128 MiB safety buffer

function formatGiB(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GiB`;
  }
  return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MiB`;
}

/**
 * Checks that `dirPath` has at least `requiredBytes + headroomBytes` of available disk space
 * before staging multi-GB temporary or destination files. Fails gracefully if `statfs` is
 * unsupported on the underlying filesystem.
 */
export async function assertSufficientDiskSpace(
  dirPath: string,
  requiredBytes: number,
  label: string,
  headroomBytes = DEFAULT_HEADROOM_BYTES
): Promise<void> {
  if (!Number.isFinite(requiredBytes) || requiredBytes <= 0) return;
  let availableBytes: number;
  try {
    const info = await statfs(dirPath);
    const bavail = Number(info.bavail);
    const bsize = Number(info.bsize);
    if (!Number.isFinite(bavail) || !Number.isFinite(bsize) || bsize <= 0) return;
    availableBytes = bavail * bsize;
  } catch {
    // Ignore ENOSYS / virtual filesystems where statfs is unavailable
    return;
  }

  const needed = Math.ceil(requiredBytes) + Math.max(0, headroomBytes);
  if (availableBytes < needed) {
    throw new Error(
      `Insufficient disk space on ${label} (${formatGiB(availableBytes)} free, need at least ${formatGiB(needed)}). Free up space and retry.`
    );
  }
}

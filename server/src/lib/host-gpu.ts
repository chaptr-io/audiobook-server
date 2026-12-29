import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface HostGpuMemoryInfo {
  name: string;
  vramTotalBytes: number;
  vramUsedBytes: number;
  vramFreeBytes: number;
  gttTotalBytes: number | null;
  gttFreeBytes: number | null;
}

const VENDOR_NAMES: Record<string, string> = {
  '0x1002': 'AMD GPU',
  '0x8086': 'Intel GPU',
  '0x10de': 'NVIDIA GPU',
};

function readNonNegativeIntFile(path: string): number | null {
  try {
    const raw = readFileSync(path, 'utf8').trim();
    if (!/^\d+$/.test(raw)) return null;
    const parsed = Number(raw);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
  } catch {
    return null;
  }
}

function readVendorLabel(deviceDir: string): string {
  try {
    const raw = readFileSync(join(deviceDir, 'vendor'), 'utf8').trim().toLowerCase();
    return VENDOR_NAMES[raw] ?? 'GPU';
  } catch {
    return 'GPU';
  }
}

/**
 * Reads GPU VRAM (and optional shared GTT) telemetry from Linux DRM sysfs
 * (`/sys/class/drm/cardN/device/mem_info_vram_*`). Picks the card with the
 * largest dedicated VRAM when multiple cards exist.
 */
export function readDrmSysfsGpuMemory(drmRoot = '/sys/class/drm'): HostGpuMemoryInfo | null {
  let entries: string[];
  try {
    entries = readdirSync(drmRoot);
  } catch {
    return null;
  }

  let best: HostGpuMemoryInfo | null = null;
  for (const entry of entries) {
    if (!/^card\d+$/.test(entry)) continue;
    const deviceDir = join(drmRoot, entry, 'device');
    const vramTotal = readNonNegativeIntFile(join(deviceDir, 'mem_info_vram_total'));
    if (vramTotal === null || vramTotal <= 0) continue;

    const vramUsed = Math.min(
      vramTotal,
      readNonNegativeIntFile(join(deviceDir, 'mem_info_vram_used')) ?? 0
    );
    const vramFree = Math.max(0, vramTotal - vramUsed);

    const gttTotal = readNonNegativeIntFile(join(deviceDir, 'mem_info_gtt_total'));
    const gttUsed = readNonNegativeIntFile(join(deviceDir, 'mem_info_gtt_used'));
    const gttFree =
      gttTotal !== null && gttTotal > 0 ? Math.max(0, gttTotal - (gttUsed ?? 0)) : null;

    const info: HostGpuMemoryInfo = {
      name: readVendorLabel(deviceDir),
      vramTotalBytes: vramTotal,
      vramUsedBytes: vramUsed,
      vramFreeBytes: vramFree,
      gttTotalBytes: gttTotal !== null && gttTotal > 0 ? gttTotal : null,
      gttFreeBytes: gttFree,
    };

    if (!best || info.vramTotalBytes > best.vramTotalBytes) {
      best = info;
    }
  }

  return best;
}

/**
 * Parses `nvidia-smi --query-gpu=name,memory.total,memory.used,memory.free --format=csv,noheader,nounits`
 * output (values in MiB) into `HostGpuMemoryInfo`.
 */
export function parseNvidiaSmiCsv(output: string): HostGpuMemoryInfo | null {
  const MIB = 1024 * 1024;
  let best: HostGpuMemoryInfo | null = null;

  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split(',').map((p) => p.trim());
    if (parts.length < 4) continue;

    const name = parts[0] || 'NVIDIA GPU';
    const totalMiB = Number(parts[1]);
    const usedMiB = Number(parts[2]);
    const freeMiB = Number(parts[3]);
    if (
      !Number.isFinite(totalMiB) ||
      totalMiB <= 0 ||
      !Number.isFinite(usedMiB) ||
      !Number.isFinite(freeMiB)
    ) {
      continue;
    }

    const totalBytes = Math.round(totalMiB * MIB);
    const usedBytes = Math.max(0, Math.min(totalBytes, Math.round(usedMiB * MIB)));
    const freeBytes = Math.max(0, Math.min(totalBytes, Math.round(freeMiB * MIB)));

    const info: HostGpuMemoryInfo = {
      name,
      vramTotalBytes: totalBytes,
      vramUsedBytes: usedBytes,
      vramFreeBytes: freeBytes,
      gttTotalBytes: null,
      gttFreeBytes: null,
    };
    if (!best || info.vramTotalBytes > best.vramTotalBytes) {
      best = info;
    }
  }

  return best;
}

function readNvidiaSmiGpuMemory(): HostGpuMemoryInfo | null {
  try {
    const stdout = execFileSync(
      'nvidia-smi',
      ['--query-gpu=name,memory.total,memory.used,memory.free', '--format=csv,noheader,nounits'],
      {
        encoding: 'utf8',
        timeout: 1500,
        stdio: ['ignore', 'pipe', 'ignore'],
      }
    );
    return parseNvidiaSmiCsv(stdout);
  } catch {
    return null;
  }
}

/**
 * Best-effort detection of host GPU VRAM availability (NVIDIA via `nvidia-smi`,
 * AMD/Intel via Linux DRM sysfs). Returns `null` when no GPU telemetry is exposed.
 */
export function detectHostGpuMemory(drmRoot = '/sys/class/drm'): HostGpuMemoryInfo | null {
  return readNvidiaSmiGpuMemory() ?? readDrmSysfsGpuMemory(drmRoot);
}

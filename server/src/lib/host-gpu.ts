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

export type SupportedWhisperBackend = 'cpu' | 'nvidia' | 'vulkan';

const VULKAN_VENDOR_IDS = new Set(['0x1002', '0x8086']); // AMD, Intel
const NVIDIA_VENDOR_ID = '0x10de';

/**
 * Best-effort detection of which local Whisper compute backends the host supports,
 * based on Linux DRM PCI vendor IDs (`/sys/class/drm/cardN/device/vendor`) and
 * `nvidia-smi`.
 *
 * Returns `null` when hardware cannot be inspected (e.g. non-Linux hosts or containers
 * without `/sys/class/drm` entries), so the UI falls back to showing all backends.
 */
export function detectSupportedWhisperBackends(
  drmRoot = '/sys/class/drm',
  options?: { hasNvidiaSmi?: boolean }
): SupportedWhisperBackend[] | null {
  const vendors = new Set<string>();
  let sawAnyDrmCard = false;

  try {
    const entries = readdirSync(drmRoot);
    for (const entry of entries) {
      if (!/^card\d+$/.test(entry)) continue;
      sawAnyDrmCard = true;
      try {
        const vendor = readFileSync(join(drmRoot, entry, 'device', 'vendor'), 'utf8')
          .trim()
          .toLowerCase();
        if (vendor) vendors.add(vendor);
      } catch {
        // Virtual/platform DRM card without a PCI vendor file
      }
    }
  } catch {
    // DRM sysfs unavailable (non-Linux or restricted container)
  }

  const hasNvidia =
    vendors.has(NVIDIA_VENDOR_ID) || (options?.hasNvidiaSmi ?? readNvidiaSmiGpuMemory() !== null);
  const hasVulkan = Array.from(vendors).some((v) => VULKAN_VENDOR_IDS.has(v));

  if (!sawAnyDrmCard && !hasNvidia) {
    return null;
  }

  const supported: SupportedWhisperBackend[] = ['cpu'];
  if (hasNvidia) supported.push('nvidia');
  if (hasVulkan) supported.push('vulkan');
  return supported;
}

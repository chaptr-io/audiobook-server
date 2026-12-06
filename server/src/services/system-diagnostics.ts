import { readFileSync } from 'node:fs';
import { freemem, totalmem } from 'node:os';
import { join } from 'node:path';

export interface MemorySample {
  timestamp: string;
  rssBytes: number;
  heapUsedBytes: number;
  containerCurrentBytes: number | null;
}

export interface CgroupMemoryStats {
  currentBytes: number | null;
  limitBytes: number | null;
  peakBytes: number | null;
}

export interface SystemDiagnosticsSnapshot {
  timestamp: string;
  uptimeSec: number;
  runtime: {
    bunVersion: string;
    platform: string;
    arch: string;
  };
  process: {
    rssBytes: number;
    peakRssBytes: number;
    heapUsedBytes: number;
    heapTotalBytes: number;
    externalBytes: number;
    arrayBuffersBytes: number;
  };
  container: CgroupMemoryStats;
  host: {
    totalBytes: number;
    freeBytes: number;
  };
  history: MemorySample[];
}

export const DEFAULT_MAX_MEMORY_SAMPLES = 60;
export const DEFAULT_SAMPLE_INTERVAL_MS = 60_000;

/**
 * Parses a Linux cgroup v2 memory value (e.g. "4294967296\n" or "max\n").
 * Returns null for "max", empty strings, or non-finite/negative values.
 */
export function parseCgroupByteValue(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'max') return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.floor(parsed);
}

function readTextFileOrNull(filePath: string): string | null {
  try {
    return readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

export function readCgroupMemoryStats(cgroupBasePath = '/sys/fs/cgroup'): CgroupMemoryStats {
  return {
    currentBytes: parseCgroupByteValue(readTextFileOrNull(join(cgroupBasePath, 'memory.current'))),
    limitBytes: parseCgroupByteValue(readTextFileOrNull(join(cgroupBasePath, 'memory.max'))),
    peakBytes: parseCgroupByteValue(readTextFileOrNull(join(cgroupBasePath, 'memory.peak'))),
  };
}

export interface SystemDiagnosticsDeps {
  getMemoryUsage?: () => NodeJS.MemoryUsage;
  getUptimeSec?: () => number;
  getCgroupStats?: () => CgroupMemoryStats;
  getHostMemory?: () => { totalBytes: number; freeBytes: number };
  getRuntimeInfo?: () => { bunVersion: string; platform: string; arch: string };
}

export class SystemDiagnosticsTracker {
  private readonly maxSamples: number;
  private readonly deps: Required<SystemDiagnosticsDeps>;
  private readonly history: MemorySample[] = [];
  private peakRssBytes = 0;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(maxSamples = DEFAULT_MAX_MEMORY_SAMPLES, deps: SystemDiagnosticsDeps = {}) {
    this.maxSamples = Math.max(1, maxSamples);
    this.deps = {
      getMemoryUsage: deps.getMemoryUsage ?? (() => process.memoryUsage()),
      getUptimeSec: deps.getUptimeSec ?? (() => Math.floor(process.uptime())),
      getCgroupStats: deps.getCgroupStats ?? (() => readCgroupMemoryStats()),
      getHostMemory:
        deps.getHostMemory ??
        (() => ({
          totalBytes: totalmem(),
          freeBytes: freemem(),
        })),
      getRuntimeInfo:
        deps.getRuntimeInfo ??
        (() => ({
          bunVersion: typeof Bun !== 'undefined' ? Bun.version : process.version,
          platform: process.platform,
          arch: process.arch,
        })),
    };
  }

  recordSample(now = new Date()): MemorySample {
    const mem = this.deps.getMemoryUsage();
    const container = this.deps.getCgroupStats();
    if (mem.rss > this.peakRssBytes) {
      this.peakRssBytes = mem.rss;
    }
    const sample: MemorySample = {
      timestamp: now.toISOString(),
      rssBytes: mem.rss,
      heapUsedBytes: mem.heapUsed,
      containerCurrentBytes: container.currentBytes,
    };
    this.history.push(sample);
    if (this.history.length > this.maxSamples) {
      this.history.splice(0, this.history.length - this.maxSamples);
    }
    return sample;
  }

  startSampling(intervalMs = DEFAULT_SAMPLE_INTERVAL_MS): void {
    if (this.timer) return;
    if (this.history.length === 0) {
      this.recordSample();
    }
    this.timer = setInterval(() => {
      this.recordSample();
    }, intervalMs);
    if (typeof this.timer.unref === 'function') {
      this.timer.unref();
    }
  }

  stopSampling(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
  }

  getSnapshot(now = new Date()): SystemDiagnosticsSnapshot {
    const mem = this.deps.getMemoryUsage();
    const container = this.deps.getCgroupStats();
    const host = this.deps.getHostMemory();
    if (mem.rss > this.peakRssBytes) {
      this.peakRssBytes = mem.rss;
    }
    if (this.history.length === 0) {
      this.history.push({
        timestamp: now.toISOString(),
        rssBytes: mem.rss,
        heapUsedBytes: mem.heapUsed,
        containerCurrentBytes: container.currentBytes,
      });
    }
    return {
      timestamp: now.toISOString(),
      uptimeSec: this.deps.getUptimeSec(),
      runtime: this.deps.getRuntimeInfo(),
      process: {
        rssBytes: mem.rss,
        peakRssBytes: this.peakRssBytes,
        heapUsedBytes: mem.heapUsed,
        heapTotalBytes: mem.heapTotal,
        externalBytes: mem.external,
        arrayBuffersBytes: mem.arrayBuffers ?? 0,
      },
      container,
      host,
      history: [...this.history],
    };
  }
}

let globalTracker: SystemDiagnosticsTracker | null = null;

export function getSystemDiagnosticsTracker(): SystemDiagnosticsTracker {
  if (!globalTracker) {
    globalTracker = new SystemDiagnosticsTracker();
    globalTracker.startSampling();
  }
  return globalTracker;
}

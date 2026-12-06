const WINDOW_MS = 3000;
const MIN_ELAPSED_MS = 250;
const STALE_MS = 3000;

interface SpeedSample {
  ts: number;
  bytes: number;
}

/**
 * Tracks rolling transfer rates (bytes/sec) per book download over a 3-second sliding window.
 */
export class DownloadSpeedTracker {
  private samplesByBookId = new Map<string, SpeedSample[]>();

  record(bookId: string, bytesDownloaded: number, nowMs = Date.now()): number | null {
    const bytes = Number.isFinite(bytesDownloaded) ? Math.max(0, bytesDownloaded) : 0;
    let samples = this.samplesByBookId.get(bookId);

    if (!samples) {
      samples = [{ ts: nowMs, bytes }];
      this.samplesByBookId.set(bookId, samples);
      return null;
    }

    const last = samples[samples.length - 1];
    if (last && bytes < last.bytes) {
      // Restarted or retried download
      samples = [{ ts: nowMs, bytes }];
      this.samplesByBookId.set(bookId, samples);
      return null;
    }

    if (last && nowMs <= last.ts) {
      last.bytes = bytes;
    } else {
      samples.push({ ts: nowMs, bytes });
    }

    const cutoff = nowMs - WINDOW_MS;
    const pruned = samples.filter((s) => s.ts >= cutoff);
    if (pruned.length === 0 && samples.length > 0) {
      pruned.push(samples[samples.length - 1]!);
    }
    this.samplesByBookId.set(bookId, pruned);

    return this.getSpeed(bookId, nowMs);
  }

  getSpeed(bookId: string, nowMs = Date.now()): number | null {
    const samples = this.samplesByBookId.get(bookId);
    if (!samples || samples.length < 2) {
      return null;
    }

    const oldest = samples[0]!;
    const newest = samples[samples.length - 1]!;
    if (nowMs - newest.ts > STALE_MS) {
      return null;
    }

    const elapsedMs = newest.ts - oldest.ts;
    const deltaBytes = newest.bytes - oldest.bytes;
    if (elapsedMs < MIN_ELAPSED_MS || deltaBytes <= 0) {
      return null;
    }

    return (deltaBytes / elapsedMs) * 1000;
  }

  clear(bookId: string): void {
    this.samplesByBookId.delete(bookId);
  }

  clearAll(): void {
    this.samplesByBookId.clear();
  }
}

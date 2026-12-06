import { describe, expect, test } from 'bun:test';
import {
  parseCgroupByteValue,
  SystemDiagnosticsTracker,
} from './system-diagnostics';

describe('parseCgroupByteValue', () => {
  test('parses numeric byte strings with whitespace', () => {
    expect(parseCgroupByteValue('4294967296\n')).toBe(4294967296);
    expect(parseCgroupByteValue(' 0 ')).toBe(0);
  });

  test('returns null for max, empty, or invalid strings', () => {
    expect(parseCgroupByteValue('max\n')).toBeNull();
    expect(parseCgroupByteValue('')).toBeNull();
    expect(parseCgroupByteValue(null)).toBeNull();
    expect(parseCgroupByteValue(undefined)).toBeNull();
    expect(parseCgroupByteValue('-10')).toBeNull();
    expect(parseCgroupByteValue('not-a-number')).toBeNull();
  });
});

describe('SystemDiagnosticsTracker', () => {
  test('tracks peak RSS and caps history ring buffer', () => {
    let rss = 50_000_000;
    let heapUsed = 20_000_000;

    const tracker = new SystemDiagnosticsTracker(3, {
      getMemoryUsage: () => ({
        rss,
        heapUsed,
        heapTotal: 40_000_000,
        external: 5_000_000,
        arrayBuffers: 1_000_000,
      }),
      getUptimeSec: () => 123,
      getCgroupStats: () => ({
        currentBytes: rss + 2_000_000,
        limitBytes: 512 * 1024 * 1024,
        peakBytes: 120_000_000,
      }),
      getHostMemory: () => ({
        totalBytes: 8 * 1024 * 1024 * 1024,
        freeBytes: 4 * 1024 * 1024 * 1024,
      }),
      getRuntimeInfo: () => ({
        bunVersion: '1.2.0',
        platform: 'linux',
        arch: 'x64',
      }),
    });

    tracker.recordSample(new Date('2026-01-01T00:00:00Z'));
    rss = 100_000_000;
    tracker.recordSample(new Date('2026-01-01T00:01:00Z'));
    rss = 75_000_000;
    tracker.recordSample(new Date('2026-01-01T00:02:00Z'));
    rss = 60_000_000;
    tracker.recordSample(new Date('2026-01-01T00:03:00Z'));

    const snap = tracker.getSnapshot(new Date('2026-01-01T00:04:00Z'));
    expect(snap.process.rssBytes).toBe(60_000_000);
    expect(snap.process.peakRssBytes).toBe(100_000_000);
    expect(snap.container.limitBytes).toBe(512 * 1024 * 1024);
    expect(snap.history).toHaveLength(3);
    expect(snap.history[0]?.timestamp).toBe('2026-01-01T00:01:00.000Z');
    expect(snap.history[2]?.timestamp).toBe('2026-01-01T00:03:00.000Z');
  });
});

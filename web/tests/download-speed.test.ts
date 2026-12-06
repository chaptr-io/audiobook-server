import { describe, expect, test } from 'bun:test';
import { DownloadSpeedTracker } from '../src/lib/download-speed';

describe('DownloadSpeedTracker', () => {
  test('waits for minimum elapsed window before reporting speed', () => {
    const tracker = new DownloadSpeedTracker();
    expect(tracker.record('b1', 0, 1000)).toBeNull();
    expect(tracker.record('b1', 500_000, 1100)).toBeNull();
    // After 250ms+ with byte progress, returns bytes/sec
    const speed = tracker.record('b1', 1_000_000, 1500);
    expect(speed).toBe(2_000_000);
  });

  test('computes rolling speed over a 3-second sliding window', () => {
    const tracker = new DownloadSpeedTracker();
    tracker.record('b1', 0, 0);
    tracker.record('b1', 1_000_000, 1000);
    tracker.record('b1', 2_000_000, 2000);
    tracker.record('b1', 5_000_000, 3000);
    // Window [0, 3000] -> 5MB / 3s
    expect(tracker.getSpeed('b1', 3000)).toBeCloseTo(5_000_000 / 3, 1);

    // At 4000ms, sample at 0ms falls outside [1000, 4000]
    const next = tracker.record('b1', 7_000_000, 4000);
    // Window [1000, 4000] -> 6MB / 3s = 2_000_000
    expect(next).toBe(2_000_000);
  });

  test('decays speed to null after 3 seconds without progress updates', () => {
    const tracker = new DownloadSpeedTracker();
    tracker.record('b1', 0, 1000);
    tracker.record('b1', 1_000_000, 2000);
    expect(tracker.getSpeed('b1', 4900)).toBe(1_000_000);
    expect(tracker.getSpeed('b1', 5001)).toBeNull();
  });

  test('resets samples if bytesDownloaded decreases on retry and supports clear', () => {
    const tracker = new DownloadSpeedTracker();
    tracker.record('b1', 0, 1000);
    tracker.record('b1', 1_000_000, 2000);
    expect(tracker.getSpeed('b1', 2000)).toBe(1_000_000);

    // Retry restarts at 0
    expect(tracker.record('b1', 0, 2500)).toBeNull();
    expect(tracker.record('b1', 500_000, 3000)).toBe(1_000_000);

    tracker.clear('b1');
    expect(tracker.getSpeed('b1', 3000)).toBeNull();
  });
});

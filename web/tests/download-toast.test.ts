import { describe, expect, test } from 'bun:test';
import type { DownloadEntry } from '../src/context/DownloadsContext';
import {
  applyDownloadProgressMap,
  buildDownloadToastSummary,
  syncTrackedDownloadIds,
} from '../src/lib/download-toast';

function makeEntry(
  bookId: string,
  status: DownloadEntry['status'],
  bytesDownloaded = 0,
  totalBytes = 1000,
  error: string | null = null,
  bytesPerSec: number | null = null
): DownloadEntry {
  return {
    bookId,
    title: `Book ${bookId}`,
    author: 'Author',
    coverUrl: null,
    durationSec: 600,
    status,
    bytesDownloaded,
    totalBytes,
    bytesPerSec,
    error,
    downloadedAt: status === 'downloaded' ? '2026-01-01T00:00:00.000Z' : null,
    progress: null,
  };
}

describe('syncTrackedDownloadIds', () => {
  test('ignores pre-existing downloaded books and tracks active downloads through completion', () => {
    const initial = [makeEntry('old', 'downloaded', 1000, 1000)];
    expect(syncTrackedDownloadIds([], initial)).toEqual([]);

    const started = [
      ...initial,
      makeEntry('b1', 'downloading', 250, 1000),
      makeEntry('b2', 'queued', 0, 2000),
    ];
    const tracked = syncTrackedDownloadIds([], started);
    expect(tracked).toEqual(['b1', 'b2']);

    // Same state returns same array reference
    expect(syncTrackedDownloadIds(tracked, started)).toBe(tracked);

    // Retains finished & failed items, prunes cancelled items removed from list
    const updated = [...initial, makeEntry('b1', 'downloaded', 1000, 1000)];
    expect(syncTrackedDownloadIds(tracked, updated)).toEqual(['b1']);
  });
});

describe('buildDownloadToastSummary', () => {
  test('returns null when no tracked entries exist', () => {
    expect(buildDownloadToastSummary([], {})).toBeNull();
    expect(buildDownloadToastSummary(['missing'], {})).toBeNull();
  });

  test('aggregates single and multi-book progress, active item, speed, and failures', () => {
    const itemsById: Record<string, DownloadEntry> = {
      b1: makeEntry('b1', 'downloaded', 1000, 1000),
      b2: makeEntry('b2', 'downloading', 500, 1000, null, 2_500_000),
      b3: makeEntry('b3', 'queued', 0, 2000),
      b4: makeEntry('b4', 'failed', 100, 1000, 'Network error'),
    };

    const summary = buildDownloadToastSummary(['b1', 'b2', 'b3', 'b4'], itemsById);
    expect(summary).not.toBeNull();
    expect(summary!.totalCount).toBe(4);
    expect(summary!.completedCount).toBe(1);
    expect(summary!.activeCount).toBe(2);
    expect(summary!.failedCount).toBe(1);
    expect(summary!.isRunning).toBe(true);
    expect(summary!.hasFailures).toBe(true);
    expect(summary!.currentItem?.bookId).toBe('b2');
    // bytesDownloaded: 1000 (completed) + 500 (downloading) + 0 (queued) = 1500
    // totalBytes: 1000 + 1000 + 2000 + 1000 = 5000 -> 30%
    expect(summary!.bytesDownloaded).toBe(1500);
    expect(summary!.totalBytes).toBe(5000);
    expect(summary!.percent).toBe(30);
    expect(summary!.bytesPerSec).toBe(2_500_000);
  });

  test('returns null speed when saving or finished', () => {
    const savingItems: Record<string, DownloadEntry> = {
      b1: makeEntry('b1', 'saving', 1000, 1000, null, 1_000_000),
    };
    expect(buildDownloadToastSummary(['b1'], savingItems)!.bytesPerSec).toBeNull();

    const doneItems: Record<string, DownloadEntry> = {
      b1: makeEntry('b1', 'downloaded', 500, 500),
    };
    const summary = buildDownloadToastSummary(['b1'], doneItems);
    expect(summary).not.toBeNull();
    expect(summary!.isRunning).toBe(false);
    expect(summary!.hasFailures).toBe(false);
    expect(summary!.percent).toBe(100);
    expect(summary!.currentItem).toBeNull();
    expect(summary!.bytesPerSec).toBeNull();
    expect(summary!.startedAtMs).toBe(Date.parse('2026-01-01T00:00:00.000Z'));
  });

  test('prefers explicit startedAtMs and falls back to earliest downloadedAt', () => {
    const earlier = makeEntry('b1', 'downloaded', 500, 500);
    earlier.downloadedAt = '2026-02-01T10:00:00.000Z';
    const later = makeEntry('b2', 'downloaded', 500, 500);
    later.downloadedAt = '2026-02-01T12:00:00.000Z';

    const withExplicit = buildDownloadToastSummary(
      ['b1', 'b2'],
      { b1: earlier, b2: later },
      1_700_000_000_000
    );
    expect(withExplicit!.startedAtMs).toBe(1_700_000_000_000);

    const withFallback = buildDownloadToastSummary(['b1', 'b2'], { b1: earlier, b2: later });
    expect(withFallback!.startedAtMs).toBe(Date.parse('2026-02-01T10:00:00.000Z'));
  });
});

describe('applyDownloadProgressMap', () => {
  test('overlays live byte progress, totalBytes, speed, and percent onto active download summaries', () => {
    // Mirrors DownloadsContext where structural itemsMap stays at 0 bytes during active transfer
    const base = buildDownloadToastSummary(['b1'], {
      b1: makeEntry('b1', 'downloading', 0, 10_000, null, null),
    });
    expect(base!.percent).toBe(0);
    expect(base!.bytesPerSec).toBeNull();

    const live = applyDownloadProgressMap(base, {
      b1: { bytesDownloaded: 4_500, totalBytes: 10_000, bytesPerSec: 1_500_000 },
    });
    expect(live).not.toBe(base);
    expect(live!.bytesDownloaded).toBe(4_500);
    expect(live!.totalBytes).toBe(10_000);
    expect(live!.percent).toBe(45);
    expect(live!.bytesPerSec).toBe(1_500_000);
    expect(live!.currentItem?.bytesDownloaded).toBe(4_500);
    expect(live!.currentItem?.bytesPerSec).toBe(1_500_000);
  });

  test('aggregates live progress across multi-book queues with completed and failed items', () => {
    const base = buildDownloadToastSummary(['b1', 'b2', 'b3'], {
      b1: makeEntry('b1', 'downloaded', 1000, 1000),
      b2: makeEntry('b2', 'downloading', 0, 2000),
      b3: makeEntry('b3', 'queued', 0, 1000),
    });
    const live = applyDownloadProgressMap(base, {
      b2: { bytesDownloaded: 1000, totalBytes: 2000, bytesPerSec: 500_000 },
    });
    // 1000 (completed) + 1000 (live) out of 4000 = 50%
    expect(live!.bytesDownloaded).toBe(2000);
    expect(live!.totalBytes).toBe(4000);
    expect(live!.percent).toBe(50);
    expect(live!.bytesPerSec).toBe(500_000);
  });

  test('returns the same reference when summary is null, finished, or progressMap has no changes', () => {
    expect(applyDownloadProgressMap(null, {})).toBeNull();

    const finished = buildDownloadToastSummary(['b1'], {
      b1: makeEntry('b1', 'downloaded', 1000, 1000),
    });
    expect(
      applyDownloadProgressMap(finished, {
        b1: { bytesDownloaded: 500, totalBytes: 1000, bytesPerSec: 100 },
      })
    ).toBe(finished);

    const active = buildDownloadToastSummary(['b1'], {
      b1: makeEntry('b1', 'downloading', 250, 1000, null, 50_000),
    });
    expect(applyDownloadProgressMap(active, {})).toBe(active);
    expect(
      applyDownloadProgressMap(active, {
        b1: { bytesDownloaded: 250, totalBytes: 1000, bytesPerSec: 50_000 },
      })
    ).toBe(active);
  });
});

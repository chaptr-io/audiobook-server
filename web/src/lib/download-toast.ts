import type { DownloadEntry, DownloadProgressMap } from '../context/DownloadsContext';
import { isActiveDownloadStatus } from './series-downloads';

export interface DownloadToastSummary {
  items: DownloadEntry[];
  activeItems: DownloadEntry[];
  completedItems: DownloadEntry[];
  failedItems: DownloadEntry[];
  currentItem: DownloadEntry | null;
  totalCount: number;
  completedCount: number;
  failedCount: number;
  activeCount: number;
  bytesDownloaded: number;
  totalBytes: number;
  bytesPerSec: number | null;
  percent: number;
  isRunning: boolean;
  hasFailures: boolean;
  startedAtMs: number | null;
}

export function syncTrackedDownloadIds(prevIds: string[], items: DownloadEntry[]): string[] {
  const byId = new Map<string, DownloadEntry>();
  for (const item of items) {
    byId.set(item.bookId, item);
  }

  const next: string[] = [];
  const seen = new Set<string>();

  for (const id of prevIds) {
    if (byId.has(id) && !seen.has(id)) {
      seen.add(id);
      next.push(id);
    }
  }

  for (const item of items) {
    if (isActiveDownloadStatus(item.status) && !seen.has(item.bookId)) {
      seen.add(item.bookId);
      next.push(item.bookId);
    }
  }

  if (next.length === prevIds.length && next.every((id, idx) => id === prevIds[idx])) {
    return prevIds;
  }
  return next;
}

function computeDownloadMetrics(
  items: DownloadEntry[],
  activeItems: DownloadEntry[],
  completedItems: DownloadEntry[],
  failedItems: DownloadEntry[]
): {
  currentItem: DownloadEntry | null;
  bytesDownloaded: number;
  totalBytes: number;
  bytesPerSec: number | null;
  percent: number;
} {
  const currentItem =
    activeItems.find((i) => i.status === 'downloading' || i.status === 'saving') ??
    activeItems[0] ??
    null;

  let bytesDownloaded = 0;
  let totalBytes = 0;
  let totalBytesPerSec = 0;

  for (const item of completedItems) {
    const size = Math.max(0, item.totalBytes);
    bytesDownloaded += size;
    totalBytes += size;
  }

  for (const item of activeItems) {
    const size = Math.max(0, item.totalBytes);
    const done =
      size > 0
        ? Math.min(size, Math.max(0, item.bytesDownloaded))
        : Math.max(0, item.bytesDownloaded);
    bytesDownloaded += done;
    totalBytes += size;
    if (
      item.status === 'downloading' &&
      typeof item.bytesPerSec === 'number' &&
      Number.isFinite(item.bytesPerSec) &&
      item.bytesPerSec > 0
    ) {
      totalBytesPerSec += item.bytesPerSec;
    }
  }

  for (const item of failedItems) {
    totalBytes += Math.max(0, item.totalBytes);
  }

  const percent =
    totalBytes > 0
      ? Math.min(100, Math.round((bytesDownloaded / totalBytes) * 100))
      : items.length > 0
        ? Math.round(((completedItems.length + failedItems.length) / items.length) * 100)
        : 0;

  return {
    currentItem,
    bytesDownloaded,
    totalBytes,
    bytesPerSec: totalBytesPerSec > 0 ? totalBytesPerSec : null,
    percent,
  };
}

export function buildDownloadToastSummary(
  trackedIds: string[],
  itemsById: Record<string, DownloadEntry>,
  startedAtMs?: number | null
): DownloadToastSummary | null {
  const items: DownloadEntry[] = [];
  const seen = new Set<string>();
  for (const id of trackedIds) {
    if (seen.has(id)) continue;
    const entry = itemsById[id];
    if (!entry) continue;
    seen.add(id);
    items.push(entry);
  }

  if (items.length === 0) return null;

  const activeItems: DownloadEntry[] = [];
  const completedItems: DownloadEntry[] = [];
  const failedItems: DownloadEntry[] = [];

  for (const item of items) {
    if (isActiveDownloadStatus(item.status)) {
      activeItems.push(item);
    } else if (item.status === 'downloaded') {
      completedItems.push(item);
    } else if (item.status === 'failed') {
      failedItems.push(item);
    }
  }

  const metrics = computeDownloadMetrics(items, activeItems, completedItems, failedItems);

  let resolvedStartedAtMs: number | null =
    typeof startedAtMs === 'number' && Number.isFinite(startedAtMs) && startedAtMs > 0
      ? startedAtMs
      : null;
  if (resolvedStartedAtMs === null) {
    let earliestDownloadedMs = Number.POSITIVE_INFINITY;
    for (const item of items) {
      if (!item.downloadedAt) continue;
      const parsed = Date.parse(item.downloadedAt);
      if (Number.isFinite(parsed) && parsed > 0 && parsed < earliestDownloadedMs) {
        earliestDownloadedMs = parsed;
      }
    }
    if (Number.isFinite(earliestDownloadedMs)) {
      resolvedStartedAtMs = earliestDownloadedMs;
    }
  }

  return {
    items,
    activeItems,
    completedItems,
    failedItems,
    currentItem: metrics.currentItem,
    totalCount: items.length,
    completedCount: completedItems.length,
    failedCount: failedItems.length,
    activeCount: activeItems.length,
    bytesDownloaded: metrics.bytesDownloaded,
    totalBytes: metrics.totalBytes,
    bytesPerSec: metrics.bytesPerSec,
    percent: metrics.percent,
    isRunning: activeItems.length > 0,
    hasFailures: failedItems.length > 0,
    startedAtMs: resolvedStartedAtMs,
  };
}

/**
 * Overlays high-frequency live byte/speed progress from `DownloadProgressContext`
 * onto a structurally-memoized `DownloadToastSummary` without forcing app-wide re-renders.
 */
export function applyDownloadProgressMap(
  summary: DownloadToastSummary | null,
  progressMap: DownloadProgressMap
): DownloadToastSummary | null {
  if (!summary?.isRunning) return summary;

  let changed = false;
  for (const item of summary.activeItems) {
    const live = progressMap[item.bookId];
    if (!live) continue;
    const nextTotal = live.totalBytes > 0 ? live.totalBytes : item.totalBytes;
    const nextBytes = live.bytesDownloaded;
    const nextRate = live.bytesPerSec;
    if (
      nextBytes !== item.bytesDownloaded ||
      nextTotal !== item.totalBytes ||
      (nextRate ?? null) !== (item.bytesPerSec ?? null)
    ) {
      changed = true;
      break;
    }
  }

  if (!changed) return summary;

  const nextItems = summary.items.map((item) => {
    if (!isActiveDownloadStatus(item.status)) return item;
    const live = progressMap[item.bookId];
    if (!live) return item;
    const nextTotal = live.totalBytes > 0 ? live.totalBytes : item.totalBytes;
    if (
      live.bytesDownloaded === item.bytesDownloaded &&
      nextTotal === item.totalBytes &&
      (live.bytesPerSec ?? null) === (item.bytesPerSec ?? null)
    ) {
      return item;
    }
    return {
      ...item,
      bytesDownloaded: live.bytesDownloaded,
      totalBytes: nextTotal,
      bytesPerSec: live.bytesPerSec,
    };
  });

  const nextActiveItems = nextItems.filter((item) => isActiveDownloadStatus(item.status));
  const metrics = computeDownloadMetrics(
    nextItems,
    nextActiveItems,
    summary.completedItems,
    summary.failedItems
  );

  return {
    ...summary,
    items: nextItems,
    activeItems: nextActiveItems,
    currentItem: metrics.currentItem,
    bytesDownloaded: metrics.bytesDownloaded,
    totalBytes: metrics.totalBytes,
    bytesPerSec: metrics.bytesPerSec,
    percent: metrics.percent,
  };
}

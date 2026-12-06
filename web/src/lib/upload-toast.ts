export type InboxUploadFileStatus =
  | 'queued'
  | 'uploading'
  | 'uploaded'
  | 'failed'
  | 'cancelled';

export interface InboxUploadFileEntry {
  id: string;
  filename: string;
  relativePath: string;
  totalBytes: number;
  bytesUploaded: number;
  bytesPerSec: number | null;
  status: InboxUploadFileStatus;
  error?: string | null;
}

export interface InboxUploadToastSummary {
  items: InboxUploadFileEntry[];
  activeItems: InboxUploadFileEntry[];
  completedItems: InboxUploadFileEntry[];
  failedItems: InboxUploadFileEntry[];
  cancelledItems: InboxUploadFileEntry[];
  currentItem: InboxUploadFileEntry | null;
  totalCount: number;
  completedCount: number;
  failedCount: number;
  cancelledCount: number;
  activeCount: number;
  bytesUploaded: number;
  totalBytes: number;
  bytesPerSec: number | null;
  percent: number;
  isRunning: boolean;
  hasFailures: boolean;
  isCancelled: boolean;
  startedAtMs: number;
}

export function isActiveUploadStatus(status: InboxUploadFileStatus): boolean {
  return status === 'queued' || status === 'uploading';
}

export function buildUploadToastSummary(
  items: InboxUploadFileEntry[],
  startedAtMs: number
): InboxUploadToastSummary | null {
  if (items.length === 0) return null;

  const activeItems: InboxUploadFileEntry[] = [];
  const completedItems: InboxUploadFileEntry[] = [];
  const failedItems: InboxUploadFileEntry[] = [];
  const cancelledItems: InboxUploadFileEntry[] = [];

  for (const item of items) {
    if (isActiveUploadStatus(item.status)) {
      activeItems.push(item);
    } else if (item.status === 'uploaded') {
      completedItems.push(item);
    } else if (item.status === 'failed') {
      failedItems.push(item);
    } else if (item.status === 'cancelled') {
      cancelledItems.push(item);
    }
  }

  const currentItem =
    activeItems.find((i) => i.status === 'uploading') ?? activeItems[0] ?? null;

  let bytesUploaded = 0;
  let totalBytes = 0;
  let totalBytesPerSec = 0;

  for (const item of completedItems) {
    const size = Math.max(0, item.totalBytes);
    bytesUploaded += size;
    totalBytes += size;
  }

  for (const item of activeItems) {
    const size = Math.max(0, item.totalBytes);
    const done =
      size > 0
        ? Math.min(size, Math.max(0, item.bytesUploaded))
        : Math.max(0, item.bytesUploaded);
    bytesUploaded += done;
    totalBytes += size;
    if (
      item.status === 'uploading' &&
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

  for (const item of cancelledItems) {
    totalBytes += Math.max(0, item.totalBytes);
  }

  const percent =
    totalBytes > 0
      ? Math.min(100, Math.round((bytesUploaded / totalBytes) * 100))
      : items.length > 0
        ? Math.round(
            ((completedItems.length + failedItems.length + cancelledItems.length) /
              items.length) *
              100
          )
        : 0;

  return {
    items,
    activeItems,
    completedItems,
    failedItems,
    cancelledItems,
    currentItem,
    totalCount: items.length,
    completedCount: completedItems.length,
    failedCount: failedItems.length,
    cancelledCount: cancelledItems.length,
    activeCount: activeItems.length,
    bytesUploaded,
    totalBytes,
    bytesPerSec: totalBytesPerSec > 0 ? totalBytesPerSec : null,
    percent,
    isRunning: activeItems.length > 0,
    hasFailures: failedItems.length > 0,
    isCancelled: activeItems.length === 0 && cancelledItems.length > 0,
    startedAtMs,
  };
}

import { formatScanCompletedSummary, JOB_LABELS } from '../components/batch/batch-toast-utils';
import type { BatchJob, EmbedJob, ScanProgress } from '../types/api';
import type { DownloadToastSummary } from './download-toast';
import { isBatchJobPaused, isBatchJobRunning, isEmbedRunning, isScanRunning } from './toast-stack';
import type { InboxUploadToastSummary } from './upload-toast';

export type TaskNotificationTone = 'running' | 'success' | 'error' | 'cancelled';

export interface TaskNotificationEvent {
  /** Exact key used by BatchJobToast to expand/focus the corresponding task card. */
  taskKey: string;
  phase: 'started' | 'finished';
  tone: TaskNotificationTone;
  title: string;
  description?: string;
  /** Recycle Bin batch ID for undoable delete completion notifications. */
  undoRecycleBatchId?: string;
}

export interface TaskNotificationInput {
  jobs: readonly BatchJob[];
  scans: readonly ScanProgress[];
  embeds: readonly EmbedJob[];
  downloadSummary: DownloadToastSummary | null;
  uploadSummary: InboxUploadToastSummary | null;
}

type JobLifecycle = 'active' | 'paused' | 'terminal';
type SimpleLifecycle = 'active' | 'terminal';
type QueueLifecycle = 'none' | 'active' | 'terminal';

export interface TaskNotificationSnapshot {
  jobs: Map<string, JobLifecycle>;
  scans: Map<string, SimpleLifecycle>;
  embeds: Map<string, SimpleLifecycle>;
  downloads: QueueLifecycle;
  uploads: QueueLifecycle;
}

function getJobLifecycle(status: BatchJob['status']): JobLifecycle {
  if (isBatchJobRunning(status)) return 'active';
  if (isBatchJobPaused(status)) return 'paused';
  return 'terminal';
}

function getScanLifecycle(phase: ScanProgress['phase']): SimpleLifecycle {
  return isScanRunning(phase) ? 'active' : 'terminal';
}

function getEmbedLifecycle(status: EmbedJob['status']): SimpleLifecycle {
  return isEmbedRunning(status) ? 'active' : 'terminal';
}

function getQueueLifecycle(
  summary: { isRunning: boolean; totalCount: number } | null
): QueueLifecycle {
  if (!summary || summary.totalCount === 0) return 'none';
  return summary.isRunning ? 'active' : 'terminal';
}

export function createTaskNotificationSnapshot(
  input: TaskNotificationInput
): TaskNotificationSnapshot {
  const jobs = new Map<string, JobLifecycle>();
  for (const job of input.jobs) {
    jobs.set(job.jobId, getJobLifecycle(job.status));
  }

  const scans = new Map<string, SimpleLifecycle>();
  for (const scan of input.scans) {
    scans.set(scan.runId, getScanLifecycle(scan.phase));
  }

  const embeds = new Map<string, SimpleLifecycle>();
  for (const embed of input.embeds) {
    embeds.set(embed.jobId, getEmbedLifecycle(embed.status));
  }

  return {
    jobs,
    scans,
    embeds,
    downloads: getQueueLifecycle(input.downloadSummary),
    uploads: getQueueLifecycle(input.uploadSummary),
  };
}

function formatBatchJobCounts(job: BatchJob): string | undefined {
  const parts: string[] = [];
  if (job.succeededCount > 0) parts.push(`${job.succeededCount} succeeded`);
  if (job.skippedCount > 0) parts.push(`${job.skippedCount} skipped`);
  if (job.failedCount > 0) parts.push(`${job.failedCount} failed`);
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

function buildBatchJobStartNotification(job: BatchJob): TaskNotificationEvent {
  const label = JOB_LABELS[job.kind] ?? 'Background task';
  const title = job.status === 'queued' ? `${label} queued` : `${label} started`;
  let description: string | undefined;
  if (job.totalBooks === 1 && job.currentBookTitle) {
    description = job.currentBookTitle;
  } else if (job.totalBooks > 0) {
    description = `${job.totalBooks} ${job.totalBooks === 1 ? 'item' : 'items'}`;
  } else if (job.stage) {
    description = job.stage;
  }
  return {
    taskKey: `job:${job.jobId}`,
    phase: 'started',
    tone: 'running',
    title,
    description,
  };
}

function buildBatchJobFinishNotification(job: BatchJob): TaskNotificationEvent {
  const label = JOB_LABELS[job.kind] ?? 'Background task';
  const counts = formatBatchJobCounts(job);
  const undoRecycleBatchId =
    (job.kind === 'batch_delete' || job.kind === 'inbox_delete') &&
    job.succeededCount > 0 &&
    job.recycleBatchId
      ? job.recycleBatchId
      : undefined;

  if (job.status === 'cancelled') {
    return {
      taskKey: `job:${job.jobId}`,
      phase: 'finished',
      tone: 'cancelled',
      title: `${label} cancelled`,
      description: counts,
      ...(undoRecycleBatchId ? { undoRecycleBatchId } : {}),
    };
  }

  if (job.status === 'failed' || (job.failedCount > 0 && job.succeededCount === 0)) {
    return {
      taskKey: `job:${job.jobId}`,
      phase: 'finished',
      tone: 'error',
      title: `${label} failed`,
      description: job.error || counts,
    };
  }

  if (job.failedCount > 0) {
    return {
      taskKey: `job:${job.jobId}`,
      phase: 'finished',
      tone: 'error',
      title: `${label} finished with errors`,
      description: counts,
      ...(undoRecycleBatchId ? { undoRecycleBatchId } : {}),
    };
  }

  return {
    taskKey: `job:${job.jobId}`,
    phase: 'finished',
    tone: 'success',
    title: `${label} finished`,
    description:
      counts ?? (job.totalBooks === 1 && job.currentBookTitle ? job.currentBookTitle : undefined),
    ...(undoRecycleBatchId ? { undoRecycleBatchId } : {}),
  };
}

function buildScanStartNotification(scan: ScanProgress): TaskNotificationEvent {
  const scope = scan.libraryName ? `“${scan.libraryName}”` : 'library';
  return {
    taskKey: `scan:${scan.runId}`,
    phase: 'started',
    tone: 'running',
    title: `Scanning ${scope}`,
    description: scan.totalBooks > 0 ? `${scan.totalBooks} books` : undefined,
  };
}

function buildScanFinishNotification(scan: ScanProgress): TaskNotificationEvent {
  const scope = scan.libraryName ? `“${scan.libraryName}”` : 'Library';
  if (scan.phase === 'cancelled') {
    return {
      taskKey: `scan:${scan.runId}`,
      phase: 'finished',
      tone: 'cancelled',
      title: `${scope} scan cancelled`,
    };
  }
  if (scan.phase === 'failed' || scan.phase === 'aborted') {
    return {
      taskKey: `scan:${scan.runId}`,
      phase: 'finished',
      tone: 'error',
      title: `${scope} scan failed`,
      description: scan.error || 'Scan did not complete',
    };
  }
  return {
    taskKey: `scan:${scan.runId}`,
    phase: 'finished',
    tone: 'success',
    title: `${scope} scan finished`,
    description: formatScanCompletedSummary(scan),
  };
}

function buildEmbedStartNotification(embed: EmbedJob): TaskNotificationEvent {
  return {
    taskKey: `embed:${embed.jobId}`,
    phase: 'started',
    tone: 'running',
    title: 'Embedding metadata',
    description: embed.bookTitle || undefined,
  };
}

function buildEmbedFinishNotification(embed: EmbedJob): TaskNotificationEvent {
  if (embed.status === 'cancelled') {
    return {
      taskKey: `embed:${embed.jobId}`,
      phase: 'finished',
      tone: 'cancelled',
      title: 'Metadata embed cancelled',
      description: embed.bookTitle || undefined,
    };
  }
  if (embed.status === 'failed') {
    return {
      taskKey: `embed:${embed.jobId}`,
      phase: 'finished',
      tone: 'error',
      title: 'Metadata embed failed',
      description: embed.error || embed.bookTitle || undefined,
    };
  }
  return {
    taskKey: `embed:${embed.jobId}`,
    phase: 'finished',
    tone: 'success',
    title: 'Metadata embedded',
    description: embed.bookTitle || undefined,
  };
}

function buildDownloadStartNotification(summary: DownloadToastSummary): TaskNotificationEvent {
  const title =
    summary.totalCount === 1 ? 'Downloading book' : `Downloading ${summary.totalCount} books`;
  return {
    taskKey: 'downloads',
    phase: 'started',
    tone: 'running',
    title,
    description: summary.currentItem?.title,
  };
}

function buildDownloadFinishNotification(summary: DownloadToastSummary): TaskNotificationEvent {
  if (summary.hasFailures) {
    const parts: string[] = [];
    if (summary.completedCount > 0) parts.push(`${summary.completedCount} completed`);
    parts.push(`${summary.failedCount} failed`);
    return {
      taskKey: 'downloads',
      phase: 'finished',
      tone: 'error',
      title: summary.completedCount > 0 ? 'Downloads finished with errors' : 'Download failed',
      description: parts.join(' · '),
    };
  }
  return {
    taskKey: 'downloads',
    phase: 'finished',
    tone: 'success',
    title:
      summary.completedCount === 1
        ? 'Download complete'
        : `${summary.completedCount} downloads complete`,
    description: summary.completedCount === 1 ? summary.completedItems[0]?.title : undefined,
  };
}

function buildUploadStartNotification(summary: InboxUploadToastSummary): TaskNotificationEvent {
  const title =
    summary.totalCount === 1 ? 'Uploading file' : `Uploading ${summary.totalCount} files`;
  return {
    taskKey: 'uploads',
    phase: 'started',
    tone: 'running',
    title,
    description: summary.currentItem?.filename,
  };
}

function buildUploadFinishNotification(summary: InboxUploadToastSummary): TaskNotificationEvent {
  if (summary.isCancelled) {
    return {
      taskKey: 'uploads',
      phase: 'finished',
      tone: 'cancelled',
      title: 'Upload cancelled',
    };
  }
  if (summary.hasFailures) {
    const parts: string[] = [];
    if (summary.completedCount > 0) parts.push(`${summary.completedCount} uploaded`);
    parts.push(`${summary.failedCount} failed`);
    return {
      taskKey: 'uploads',
      phase: 'finished',
      tone: 'error',
      title: summary.completedCount > 0 ? 'Uploads finished with errors' : 'Upload failed',
      description: parts.join(' · '),
    };
  }
  return {
    taskKey: 'uploads',
    phase: 'finished',
    tone: 'success',
    title:
      summary.completedCount === 1 ? 'Upload complete' : `${summary.completedCount} files uploaded`,
    description: summary.completedCount === 1 ? summary.completedItems[0]?.filename : undefined,
  };
}

/**
 * Compares the previous and current task snapshots and returns transient notification events
 * for newly started tasks and tasks that transitioned from active/paused to a terminal state.
 */
export function diffTaskNotificationSnapshots(
  prev: TaskNotificationSnapshot,
  nextInput: TaskNotificationInput
): {
  nextSnapshot: TaskNotificationSnapshot;
  events: TaskNotificationEvent[];
  dismissIds: string[];
} {
  const nextSnapshot = createTaskNotificationSnapshot(nextInput);
  const events: TaskNotificationEvent[] = [];
  const dismissIds: string[] = [];

  for (const job of nextInput.jobs) {
    const prevState = prev.jobs.get(job.jobId);
    const nextState = nextSnapshot.jobs.get(job.jobId)!;
    if (!prevState && nextState === 'active') {
      events.push(buildBatchJobStartNotification(job));
    } else if ((prevState === 'active' || prevState === 'paused') && nextState === 'terminal') {
      events.push(buildBatchJobFinishNotification(job));
    }
  }

  for (const scan of nextInput.scans) {
    const prevState = prev.scans.get(scan.runId);
    const nextState = nextSnapshot.scans.get(scan.runId)!;
    if (!prevState && nextState === 'active') {
      events.push(buildScanStartNotification(scan));
    } else if (prevState === 'active' && nextState === 'terminal') {
      events.push(buildScanFinishNotification(scan));
    }
  }

  for (const embed of nextInput.embeds) {
    const prevState = prev.embeds.get(embed.jobId);
    const nextState = nextSnapshot.embeds.get(embed.jobId)!;
    if (!prevState && nextState === 'active') {
      events.push(buildEmbedStartNotification(embed));
    } else if (prevState === 'active' && nextState === 'terminal') {
      events.push(buildEmbedFinishNotification(embed));
    }
  }

  if (nextInput.downloadSummary) {
    if (prev.downloads !== 'active' && nextSnapshot.downloads === 'active') {
      events.push(buildDownloadStartNotification(nextInput.downloadSummary));
    } else if (prev.downloads === 'active' && nextSnapshot.downloads === 'terminal') {
      events.push(buildDownloadFinishNotification(nextInput.downloadSummary));
    }
  } else if (prev.downloads === 'active' && nextSnapshot.downloads === 'none') {
    dismissIds.push('downloads');
  }

  if (nextInput.uploadSummary) {
    if (prev.uploads !== 'active' && nextSnapshot.uploads === 'active') {
      events.push(buildUploadStartNotification(nextInput.uploadSummary));
    } else if (prev.uploads === 'active' && nextSnapshot.uploads === 'terminal') {
      events.push(buildUploadFinishNotification(nextInput.uploadSummary));
    }
  }

  return { nextSnapshot, events, dismissIds };
}

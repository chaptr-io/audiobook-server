import type {
  BatchConvertTelemetry,
  BatchJob,
  BatchJobItemResult,
  BatchJobKind,
  EmbedJob,
  ScanProgress,
} from '../types/api';
import { libraryPaths } from './library-routes';

export function isBatchJobRunning(status: BatchJob['status']): boolean {
  return status === 'running' || status === 'cancelling';
}

export function isScanRunning(phase: ScanProgress['phase']): boolean {
  return (
    phase === 'discovering' ||
    phase === 'scanning' ||
    phase === 'finalizing' ||
    phase === 'cancelling'
  );
}

export function isEmbedRunning(status: EmbedJob['status']): boolean {
  return status === 'running';
}

const CLIENT_ONLY_BATCH_JOB_KINDS: ReadonlySet<BatchJobKind> = new Set([
  'merge_authors',
  'merge_narrators',
]);

export function isServerBackedBatchJob(kind: BatchJobKind, jobId?: string): boolean {
  if (jobId?.startsWith('client-')) return false;
  return !CLIENT_ONLY_BATCH_JOB_KINDS.has(kind);
}

function isConvertTelemetryEqual(
  a: BatchConvertTelemetry | null | undefined,
  b: BatchConvertTelemetry | null | undefined
): boolean {
  if (a === b) return true;
  if (!a || !b) return !a && !b;
  return (
    a.format === b.format &&
    a.bitrate === b.bitrate &&
    a.mono === b.mono &&
    a.isStreamCopy === b.isStreamCopy &&
    a.originalHandling === b.originalHandling &&
    a.sourceTrackCount === b.sourceTrackCount &&
    a.chapterCount === b.chapterCount &&
    a.sourceBytes === b.sourceBytes &&
    a.totalDurationSec === b.totalDurationSec &&
    a.encodedDurationSec === b.encodedDurationSec &&
    a.encodingSpeedX === b.encodingSpeedX &&
    a.outputBytes === b.outputBytes &&
    a.phase === b.phase &&
    (a.parallelWorkers ?? null) === (b.parallelWorkers ?? null) &&
    (a.totalChunks ?? null) === (b.totalChunks ?? null) &&
    (a.completedChunks ?? null) === (b.completedChunks ?? null) &&
    (a.activeWorkers ?? null) === (b.activeWorkers ?? null)
  );
}

function isBatchJobSnapshotEqual(a: BatchJob, b: BatchJob): boolean {
  if (a === b) return true;
  if (
    a.jobId !== b.jobId ||
    a.kind !== b.kind ||
    (a.ownerUserId ?? null) !== (b.ownerUserId ?? null) ||
    a.status !== b.status ||
    a.totalBooks !== b.totalBooks ||
    a.completedBooks !== b.completedBooks ||
    a.succeededCount !== b.succeededCount ||
    a.skippedCount !== b.skippedCount ||
    a.failedCount !== b.failedCount ||
    a.currentBookId !== b.currentBookId ||
    a.currentBookTitle !== b.currentBookTitle ||
    a.percent !== b.percent ||
    (a.stage ?? null) !== (b.stage ?? null) ||
    (a.currentFile ?? null) !== (b.currentFile ?? null) ||
    (a.transferredBytes ?? null) !== (b.transferredBytes ?? null) ||
    (a.totalBytes ?? null) !== (b.totalBytes ?? null) ||
    (a.transferBytesPerSec ?? null) !== (b.transferBytesPerSec ?? null) ||
    !isConvertTelemetryEqual(a.convertTelemetry, b.convertTelemetry) ||
    a.startedAt !== b.startedAt ||
    a.finishedAt !== b.finishedAt ||
    a.error !== b.error ||
    a.results.length !== b.results.length
  ) {
    return false;
  }
  for (let i = a.results.length - 1; i >= 0; i--) {
    const ar = a.results[i]!;
    const br = b.results[i]!;
    if (
      ar.bookId !== br.bookId ||
      ar.importedBookId !== br.importedBookId ||
      ar.title !== br.title ||
      ar.status !== br.status ||
      ar.message !== br.message
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Merges an incoming batch job snapshot into an existing tracked job while preventing
 * stale initial HTTP responses (e.g. `currentBookId: null`) or out-of-order polls from
 * regressing live SSE progress.
 */
export function mergeBatchJobUpdate(existing: BatchJob, incoming: BatchJob): BatchJob {
  const existingActive = isBatchJobRunning(existing.status);
  const incomingActive = isBatchJobRunning(incoming.status);

  if (!existingActive && incomingActive) {
    return existing;
  }

  if (existingActive && incomingActive) {
    const nextStatus: BatchJob['status'] =
      existing.status === 'cancelling' || incoming.status === 'cancelling'
        ? 'cancelling'
        : 'running';

    const queueExpanded = incoming.totalBooks > existing.totalBooks;
    const stageAdvanced =
      Boolean(incoming.stage) &&
      incoming.stage !== existing.stage &&
      incoming.percent > existing.percent;
    const isWindowedResults =
      incoming.completedBooks > incoming.results.length && incoming.results.length >= 25;
    const hasStaleResultsRegression =
      incoming.completedBooks === existing.completedBooks &&
      !isWindowedResults &&
      incoming.results.length < existing.results.length;
    const isStaleRegression =
      incoming.totalBooks < existing.totalBooks ||
      (!stageAdvanced && incoming.completedBooks < existing.completedBooks) ||
      hasStaleResultsRegression ||
      (!queueExpanded &&
        (incoming.percent < existing.percent ||
          (incoming.completedBooks === existing.completedBooks &&
            incoming.percent <= existing.percent &&
            !incoming.stage &&
            ((incoming.currentBookId === null &&
              incoming.currentBookTitle === null &&
              (existing.currentBookId !== null || existing.currentBookTitle !== null)) ||
              (Boolean(existing.stage) && incoming.currentBookId === existing.currentBookId)))));

    if (isStaleRegression) {
      return nextStatus !== existing.status ? { ...existing, status: nextStatus } : existing;
    }

    const candidate =
      nextStatus !== incoming.status ? { ...incoming, status: nextStatus } : incoming;
    return isBatchJobSnapshotEqual(existing, candidate) ? existing : candidate;
  }

  return isBatchJobSnapshotEqual(existing, incoming) ? existing : incoming;
}

export interface DismissibleToastSummary {
  dismissibleJobIds: string[];
  dismissibleScanRunIds: string[];
  dismissibleEmbedJobIds: string[];
  canDismissDownloadToast: boolean;
  canDismissUploadToast: boolean;
  dismissibleCount: number;
  hasRunning: boolean;
}

export function getDismissibleToastSummary(params: {
  jobs: BatchJob[];
  scans: ScanProgress[];
  embeds: EmbedJob[];
  canDismissScan: boolean;
  canDismissEmbed: boolean;
  hasDownloadToast?: boolean;
  isDownloadRunning?: boolean;
  canDismissDownload?: boolean;
  hasUploadToast?: boolean;
  isUploadRunning?: boolean;
  canDismissUpload?: boolean;
}): DismissibleToastSummary {
  const {
    jobs,
    scans,
    embeds,
    canDismissScan,
    canDismissEmbed,
    hasDownloadToast = false,
    isDownloadRunning = false,
    canDismissDownload = false,
    hasUploadToast = false,
    isUploadRunning = false,
    canDismissUpload = false,
  } = params;

  const dismissibleJobIds: string[] = [];
  const dismissibleScanRunIds: string[] = [];
  const dismissibleEmbedJobIds: string[] = [];
  let canDismissDownloadToast = false;
  let canDismissUploadToast = false;
  let hasRunning = false;

  if (hasDownloadToast) {
    if (isDownloadRunning) {
      hasRunning = true;
    } else if (canDismissDownload) {
      canDismissDownloadToast = true;
    }
  }

  if (hasUploadToast) {
    if (isUploadRunning) {
      hasRunning = true;
    } else if (canDismissUpload) {
      canDismissUploadToast = true;
    }
  }

  for (const embed of embeds) {
    if (isEmbedRunning(embed.status)) {
      hasRunning = true;
    } else if (canDismissEmbed) {
      dismissibleEmbedJobIds.push(embed.jobId);
    }
  }

  for (const scan of scans) {
    if (isScanRunning(scan.phase)) {
      hasRunning = true;
    } else if (canDismissScan) {
      dismissibleScanRunIds.push(scan.runId);
    }
  }

  for (const job of jobs) {
    if (isBatchJobRunning(job.status)) {
      hasRunning = true;
    } else {
      dismissibleJobIds.push(job.jobId);
    }
  }

  const dismissibleCount =
    dismissibleJobIds.length +
    dismissibleScanRunIds.length +
    dismissibleEmbedJobIds.length +
    (canDismissDownloadToast ? 1 : 0) +
    (canDismissUploadToast ? 1 : 0);

  return {
    dismissibleJobIds,
    dismissibleScanRunIds,
    dismissibleEmbedJobIds,
    canDismissDownloadToast,
    canDismissUploadToast,
    dismissibleCount,
    hasRunning,
  };
}

export interface ToastTraySummary {
  totalCount: number;
  runningCount: number;
  finishedCount: number;
  errorCount: number;
  aggregatePercent: number | null;
  hasAny: boolean;
}

export function getToastTraySummary(params: {
  jobs: BatchJob[];
  scans: ScanProgress[];
  embeds: EmbedJob[];
  downloadSummary?: {
    isRunning: boolean;
    percent: number;
    hasFailures: boolean;
  } | null;
  uploadSummary?: {
    isRunning: boolean;
    percent: number;
    hasFailures: boolean;
  } | null;
}): ToastTraySummary {
  const { jobs, scans, embeds, downloadSummary = null, uploadSummary = null } = params;

  let totalCount = 0;
  let runningCount = 0;
  let errorCount = 0;
  let percentSum = 0;
  let percentCount = 0;

  const recordPercent = (value: number | null | undefined) => {
    if (typeof value === 'number' && Number.isFinite(value)) {
      percentSum += Math.max(0, Math.min(100, value));
      percentCount += 1;
    }
  };

  if (uploadSummary) {
    totalCount += 1;
    if (uploadSummary.isRunning) {
      runningCount += 1;
      recordPercent(uploadSummary.percent);
    }
    if (uploadSummary.hasFailures) {
      errorCount += 1;
    }
  }

  if (downloadSummary) {
    totalCount += 1;
    if (downloadSummary.isRunning) {
      runningCount += 1;
      recordPercent(downloadSummary.percent);
    }
    if (downloadSummary.hasFailures) {
      errorCount += 1;
    }
  }

  for (const embed of embeds) {
    totalCount += 1;
    if (isEmbedRunning(embed.status)) {
      runningCount += 1;
      recordPercent(embed.percent);
    }
    if (embed.status === 'failed' || embed.error) {
      errorCount += 1;
    }
  }

  for (const scan of scans) {
    totalCount += 1;
    if (isScanRunning(scan.phase)) {
      runningCount += 1;
      recordPercent(scan.percent);
    }
    if (scan.phase === 'failed' || scan.error) {
      errorCount += 1;
    }
  }

  for (const job of jobs) {
    totalCount += 1;
    if (isBatchJobRunning(job.status)) {
      runningCount += 1;
      recordPercent(job.percent);
    }
    if (job.status === 'failed' || job.failedCount > 0 || job.error) {
      errorCount += 1;
    }
  }

  const finishedCount = totalCount - runningCount;
  const aggregatePercent =
    runningCount > 0 && percentCount > 0 ? Math.round(percentSum / percentCount) : null;

  return {
    totalCount,
    runningCount,
    finishedCount,
    errorCount,
    aggregatePercent,
    hasAny: totalCount > 0,
  };
}

const NON_NAVIGABLE_BATCH_JOB_KINDS: ReadonlySet<BatchJobKind> = new Set([
  'import',
  'inbox_scan',
  'inbox_delete',
  'backup',
  'recycle_delete',
  'batch_delete',
  'prune_missing',
  'scheduled_task',
]);

export function getBatchJobEntityLabel(kind: BatchJobKind): string | null {
  if (kind === 'check_series_audible') return 'Series';
  if (kind === 'match_authors' || kind === 'check_authors_audible' || kind === 'merge_authors') {
    return 'Author';
  }
  if (kind === 'merge_narrators') return 'Narrator';
  if (kind === 'inbox_scan' || kind === 'backup' || kind === 'scheduled_task') return null;
  return 'Book';
}

export function getBatchJobItemHref(
  kind: BatchJobKind,
  itemId: string | null | undefined,
  libraryId?: string | null
): string | null {
  if (!itemId) return null;
  if (NON_NAVIGABLE_BATCH_JOB_KINDS.has(kind)) {
    return null;
  }
  const encodedId = encodeURIComponent(itemId);
  const paths = libraryPaths(libraryId);
  if (kind === 'match_authors' || kind === 'check_authors_audible' || kind === 'merge_authors') {
    return paths.authorDetail(encodedId);
  }
  if (kind === 'merge_narrators') {
    return paths.narratorDetail(encodedId);
  }
  if (kind === 'check_series_audible') {
    return paths.seriesDetail(encodedId);
  }
  return `/books/${encodedId}`;
}

export function getBatchJobResultHref(
  kind: BatchJobKind,
  item: Pick<BatchJobItemResult, 'bookId' | 'importedBookId' | 'status'>,
  libraryId?: string | null
): string | null {
  if (kind === 'import') {
    if (item.status !== 'succeeded' || !item.importedBookId) return null;
    return `/books/${encodeURIComponent(item.importedBookId)}`;
  }
  return getBatchJobItemHref(kind, item.bookId, libraryId);
}

export interface BatchJobPrimaryTarget {
  href: string;
  title: string;
}

export function getBatchJobPrimaryTarget(
  job: BatchJob,
  libraryId?: string | null
): BatchJobPrimaryTarget | null {
  if (
    job.status !== 'completed' ||
    job.failedCount > 0 ||
    job.skippedCount > 0 ||
    job.succeededCount !== 1
  ) {
    return null;
  }
  if (job.kind !== 'import' && job.kind !== 'organize' && job.kind !== 'move_library') {
    return null;
  }
  const succeeded = job.results.filter((item) => item.status === 'succeeded');
  if (succeeded.length !== 1) return null;
  const target = succeeded[0]!;
  const href = getBatchJobResultHref(job.kind, target, libraryId);
  if (!href) return null;
  return { href, title: target.title };
}

export function formatItemRate(
  itemsPerSec: number | null | undefined,
  singular = 'book',
  plural = 'books'
): string | null {
  if (
    itemsPerSec === null ||
    itemsPerSec === undefined ||
    !Number.isFinite(itemsPerSec) ||
    itemsPerSec <= 0
  ) {
    return null;
  }
  if (itemsPerSec >= 10) {
    return `${Math.round(itemsPerSec)} ${plural}/s`;
  }
  if (itemsPerSec >= 1) {
    return `${itemsPerSec.toFixed(1)} ${plural}/s`;
  }
  const perMin = itemsPerSec * 60;
  if (perMin >= 1) {
    const rounded = Math.round(perMin);
    return `${rounded} ${rounded === 1 ? singular : plural}/min`;
  }
  return `<1 ${singular}/min`;
}

export function getBatchJobToastKey(jobId: string): string {
  return `job:${jobId}`;
}

export function getScanToastKey(runId: string): string {
  return `scan:${runId}`;
}

export function getEmbedToastKey(jobId: string): string {
  return `embed:${jobId}`;
}

export function getDownloadToastKey(startedAtMs: number | null | undefined): string {
  return `downloads:${startedAtMs ?? 0}`;
}

export function getUploadToastKey(startedAtMs: number): string {
  return `uploads:${startedAtMs}`;
}

export interface ToastCollectionInput<
  TDownload extends { startedAtMs: number | null } = { startedAtMs: number | null },
  TUpload extends { startedAtMs: number } = { startedAtMs: number },
> {
  jobs: BatchJob[];
  scans: ScanProgress[];
  embeds: EmbedJob[];
  downloadSummary: TDownload | null;
  uploadSummary: TUpload | null;
}

export function getToastKeys<
  TDownload extends { startedAtMs: number | null },
  TUpload extends { startedAtMs: number },
>(input: ToastCollectionInput<TDownload, TUpload>): string[] {
  const keys: string[] = [];
  if (input.uploadSummary) {
    keys.push(getUploadToastKey(input.uploadSummary.startedAtMs));
  }
  if (input.downloadSummary) {
    keys.push(getDownloadToastKey(input.downloadSummary.startedAtMs));
  }
  for (const embed of input.embeds) {
    keys.push(getEmbedToastKey(embed.jobId));
  }
  for (const scan of input.scans) {
    keys.push(getScanToastKey(scan.runId));
  }
  for (const job of input.jobs) {
    keys.push(getBatchJobToastKey(job.jobId));
  }
  return keys;
}

export interface FloatingToastsResult<
  TDownload extends { startedAtMs: number | null },
  TUpload extends { startedAtMs: number },
> {
  jobs: BatchJob[];
  scans: ScanProgress[];
  embeds: EmbedJob[];
  downloadSummary: TDownload | null;
  uploadSummary: TUpload | null;
  floatingKeys: string[];
  hasFloating: boolean;
  hasDocked: boolean;
}

export function filterFloatingToasts<
  TDownload extends { startedAtMs: number | null },
  TUpload extends { startedAtMs: number },
>(
  input: ToastCollectionInput<TDownload, TUpload>,
  floatingIds: ReadonlySet<string>
): FloatingToastsResult<TDownload, TUpload> {
  const uploadKey = input.uploadSummary ? getUploadToastKey(input.uploadSummary.startedAtMs) : null;
  const downloadKey = input.downloadSummary
    ? getDownloadToastKey(input.downloadSummary.startedAtMs)
    : null;

  const uploadSummary =
    input.uploadSummary && uploadKey && floatingIds.has(uploadKey) ? input.uploadSummary : null;
  const downloadSummary =
    input.downloadSummary && downloadKey && floatingIds.has(downloadKey)
      ? input.downloadSummary
      : null;
  const embeds = input.embeds.filter((embed) => floatingIds.has(getEmbedToastKey(embed.jobId)));
  const scans = input.scans.filter((scan) => floatingIds.has(getScanToastKey(scan.runId)));
  const jobs = input.jobs.filter((job) => floatingIds.has(getBatchJobToastKey(job.jobId)));

  const floatingKeys = getToastKeys({
    jobs,
    scans,
    embeds,
    downloadSummary,
    uploadSummary,
  });

  const totalCount =
    input.jobs.length +
    input.scans.length +
    input.embeds.length +
    (input.downloadSummary ? 1 : 0) +
    (input.uploadSummary ? 1 : 0);

  return {
    jobs,
    scans,
    embeds,
    downloadSummary,
    uploadSummary,
    floatingKeys,
    hasFloating: floatingKeys.length > 0,
    hasDocked: totalCount > floatingKeys.length,
  };
}

export function pruneFloatingToastIds(
  floatingIds: ReadonlySet<string>,
  activeKeys: readonly string[]
): Set<string> | null {
  if (floatingIds.size === 0) return null;
  const activeSet = new Set(activeKeys);
  let changed = false;
  const next = new Set<string>();
  for (const id of floatingIds) {
    if (activeSet.has(id)) {
      next.add(id);
    } else {
      changed = true;
    }
  }
  return changed ? next : null;
}

export type SortedToastItem<
  TDownload extends { startedAtMs: number | null } = { startedAtMs: number | null },
  TUpload extends { startedAtMs: number } = { startedAtMs: number },
> =
  | { kind: 'upload'; uploadSummary: TUpload }
  | { kind: 'download'; downloadSummary: TDownload }
  | { kind: 'embed'; embed: EmbedJob }
  | { kind: 'scan'; scan: ScanProgress }
  | { kind: 'job'; job: BatchJob };

function parseToastStartedAtMs(startedAt: string | number | null | undefined): number {
  if (typeof startedAt === 'number') {
    return Number.isFinite(startedAt) && startedAt > 0 ? startedAt : 0;
  }
  if (typeof startedAt === 'string') {
    const ms = Date.parse(startedAt);
    return Number.isFinite(ms) && ms > 0 ? ms : 0;
  }
  return 0;
}

/**
 * Returns all active toast items in a single list sorted by startedAt descending
 * (newest first), with stable tie-breaking.
 */
export function getSortedToastItems<
  TDownload extends { startedAtMs: number | null },
  TUpload extends { startedAtMs: number },
>(input: ToastCollectionInput<TDownload, TUpload>): SortedToastItem<TDownload, TUpload>[] {
  const entries: Array<{
    item: SortedToastItem<TDownload, TUpload>;
    startedAtMs: number;
    order: number;
  }> = [];
  let order = 0;

  if (input.uploadSummary) {
    entries.push({
      item: { kind: 'upload', uploadSummary: input.uploadSummary },
      startedAtMs: parseToastStartedAtMs(input.uploadSummary.startedAtMs),
      order: order++,
    });
  }
  if (input.downloadSummary) {
    entries.push({
      item: { kind: 'download', downloadSummary: input.downloadSummary },
      startedAtMs: parseToastStartedAtMs(input.downloadSummary.startedAtMs),
      order: order++,
    });
  }
  for (const embed of input.embeds) {
    entries.push({
      item: { kind: 'embed', embed },
      startedAtMs: parseToastStartedAtMs(embed.startedAt),
      order: order++,
    });
  }
  for (const scan of input.scans) {
    entries.push({
      item: { kind: 'scan', scan },
      startedAtMs: parseToastStartedAtMs(scan.startedAt),
      order: order++,
    });
  }
  for (const job of input.jobs) {
    entries.push({
      item: { kind: 'job', job },
      startedAtMs: parseToastStartedAtMs(job.startedAt),
      order: order++,
    });
  }

  entries.sort((a, b) => b.startedAtMs - a.startedAtMs || a.order - b.order);
  return entries.map((entry) => entry.item);
}

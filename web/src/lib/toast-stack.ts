import type {
  BatchConvertTelemetry,
  BatchJob,
  BatchJobItemDetail,
  BatchJobItemResult,
  BatchJobKind,
  EmbedJob,
  ScanProgress,
} from '../types/api';
import { libraryPaths } from './library-routes';

export function isBatchJobQueued(status: BatchJob['status']): boolean {
  return status === 'queued';
}

export function isBatchJobPaused(status: BatchJob['status']): boolean {
  return status === 'paused';
}

export function isBatchJobPausing(status: BatchJob['status']): boolean {
  return status === 'pausing';
}

export function isBatchJobExecuting(status: BatchJob['status']): boolean {
  return status === 'running' || status === 'cancelling' || status === 'pausing';
}

export function isBatchJobRunning(status: BatchJob['status']): boolean {
  return (
    status === 'queued' || status === 'running' || status === 'cancelling' || status === 'pausing'
  );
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

export function isServerBackedBatchJob(_kind: BatchJobKind, jobId?: string): boolean {
  if (
    jobId?.startsWith('client-') ||
    jobId?.startsWith('merge-authors-') ||
    jobId?.startsWith('merge-narrators-')
  ) {
    return false;
  }
  return true;
}

export interface BatchJobSyncTransitions {
  shouldRefreshLibrary: boolean;
  inboxJobFinished: boolean;
  inactiveJobIds: string[];
  nonPausedJobIds: string[];
}

/**
 * Inspects a batch of incoming job snapshots against previously tracked jobs to detect
 * active-to-finished transitions (including jobs that completed while SSE was quiet or
 * disconnected) and transient UI button states that should be cleared.
 */
export function detectBatchJobSyncTransitions(
  prevJobs: readonly BatchJob[],
  incomingJobs: readonly BatchJob[]
): BatchJobSyncTransitions {
  const prevById = new Map<string, BatchJob>();
  for (const job of prevJobs) {
    prevById.set(job.jobId, job);
  }

  let shouldRefreshLibrary = false;
  let inboxJobFinished = false;
  const inactiveJobIds: string[] = [];
  const nonPausedJobIds: string[] = [];

  for (const incoming of incomingJobs) {
    const incomingActive = isBatchJobRunning(incoming.status);
    const incomingPaused = isBatchJobPaused(incoming.status);

    if (!incomingActive) {
      inactiveJobIds.push(incoming.jobId);
    }
    if (!incomingPaused) {
      nonPausedJobIds.push(incoming.jobId);
    }

    const prevJob = prevById.get(incoming.jobId);
    if (!prevJob || !isBatchJobRunning(prevJob.status) || incomingActive || incomingPaused) {
      continue;
    }

    if (incoming.succeededCount > 0 && incoming.kind !== 'backup') {
      shouldRefreshLibrary = true;
    }
    if (incoming.kind === 'import' || incoming.kind === 'inbox_scan') {
      inboxJobFinished = true;
    }
  }

  return {
    shouldRefreshLibrary,
    inboxJobFinished,
    inactiveJobIds,
    nonPausedJobIds,
  };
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

function areBatchJobItemDetailsEqual(
  a?: readonly BatchJobItemDetail[],
  b?: readonly BatchJobItemDetail[]
): boolean {
  if (a === b) return true;
  const aLen = a?.length ?? 0;
  const bLen = b?.length ?? 0;
  if (aLen !== bLen) return false;
  for (let i = 0; i < aLen; i++) {
    const ad = a![i]!;
    const bd = b![i]!;
    if (
      ad.label !== bd.label ||
      ad.value !== bd.value ||
      Boolean(ad.mono) !== Boolean(bd.mono) ||
      (ad.tone ?? 'default') !== (bd.tone ?? 'default') ||
      Boolean(ad.fullWidth) !== Boolean(bd.fullWidth)
    ) {
      return false;
    }
  }
  return true;
}

function isBatchJobSnapshotEqual(a: BatchJob, b: BatchJob): boolean {
  if (a === b) return true;
  if (
    a.jobId !== b.jobId ||
    a.kind !== b.kind ||
    (a.ownerUserId ?? null) !== (b.ownerUserId ?? null) ||
    a.status !== b.status ||
    (a.queuePosition ?? null) !== (b.queuePosition ?? null) ||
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
    Boolean(a.canRetry) !== Boolean(b.canRetry) ||
    Boolean(a.canPause) !== Boolean(b.canPause) ||
    Boolean(a.canResume) !== Boolean(b.canResume) ||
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
      ar.message !== br.message ||
      !areBatchJobItemDetailsEqual(ar.details, br.details)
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
  const existingPaused = isBatchJobPaused(existing.status);
  const incomingActive = isBatchJobRunning(incoming.status);

  if (!existingActive && !existingPaused && incomingActive) {
    return existing;
  }

  if (existingPaused && incomingActive) {
    // Reject stale pre-pause snapshots (pausing status or regressed completedBooks)
    if (incoming.status === 'pausing' || incoming.completedBooks < existing.completedBooks) {
      return existing;
    }
    return isBatchJobSnapshotEqual(existing, incoming) ? existing : incoming;
  }

  if (existingActive && incomingActive) {
    // Handle transitions involving `queued`:
    // - `running`/`cancelling`/`pausing` never regresses back to `queued`
    // - `queued` -> `running`/`cancelling`/`pausing` transitions immediately
    // - `queued` -> `queued` accepts queuePosition/stage/totalBooks updates
    if (existing.status !== 'queued' && incoming.status === 'queued') {
      return existing;
    }
    if (existing.status === 'queued' && incoming.status !== 'queued') {
      return incoming;
    }
    if (existing.status === 'queued' && incoming.status === 'queued') {
      if (incoming.totalBooks < existing.totalBooks) {
        return existing;
      }
      return isBatchJobSnapshotEqual(existing, incoming) ? existing : incoming;
    }

    const nextStatus: BatchJob['status'] =
      existing.status === 'cancelling' || incoming.status === 'cancelling'
        ? 'cancelling'
        : existing.status === 'pausing' || incoming.status === 'pausing'
          ? 'pausing'
          : 'running';

    const queueExpanded = incoming.totalBooks > existing.totalBooks;
    const stageAdvanced =
      Boolean(incoming.stage) &&
      incoming.stage !== existing.stage &&
      incoming.percent > existing.percent;
    const isWindowedResults =
      Math.max(incoming.completedBooks, incoming.succeededCount) > incoming.results.length &&
      incoming.results.length >= 25;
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

  // Both snapshots are finished: don't overwrite a richer local result list with a shorter windowed poll
  if (
    !existingActive &&
    !incomingActive &&
    existing.status === incoming.status &&
    existing.completedBooks === incoming.completedBooks &&
    existing.results.length > incoming.results.length
  ) {
    return existing;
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
    if (isBatchJobRunning(job.status) || isBatchJobPaused(job.status)) {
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
  activeCount: number;
  runningCount: number;
  queuedCount: number;
  pausedCount: number;
  finishedCount: number;
  unreadFinishedCount: number;
  badgeCount: number;
  errorCount: number;
  aggregatePercent: number | null;
  hasAny: boolean;
}

export interface ToastTrayDownloadSummaryInput {
  isRunning: boolean;
  percent: number;
  hasFailures: boolean;
  totalCount?: number;
  completedCount?: number;
  failedCount?: number;
  startedAtMs?: number | null;
}

export interface ToastTrayUploadSummaryInput {
  isRunning: boolean;
  percent: number;
  hasFailures: boolean;
  totalCount?: number;
  completedCount?: number;
  failedCount?: number;
  cancelledCount?: number;
  startedAtMs?: number | null;
}

export interface ToastTraySummaryParams {
  jobs: BatchJob[];
  scans: ScanProgress[];
  embeds: EmbedJob[];
  downloadSummary?: ToastTrayDownloadSummaryInput | null;
  uploadSummary?: ToastTrayUploadSummaryInput | null;
  readFinishedKeys?: ReadonlySet<string> | null;
}

function getDownloadFinishedKey(downloadSummary: ToastTrayDownloadSummaryInput): string {
  return `downloads:${downloadSummary.totalCount ?? ''}:${downloadSummary.completedCount ?? ''}:${downloadSummary.failedCount ?? ''}:${downloadSummary.startedAtMs ?? ''}`;
}

function getUploadFinishedKey(uploadSummary: ToastTrayUploadSummaryInput): string {
  return `uploads:${uploadSummary.totalCount ?? ''}:${uploadSummary.completedCount ?? ''}:${uploadSummary.failedCount ?? ''}:${uploadSummary.cancelledCount ?? ''}:${uploadSummary.startedAtMs ?? ''}`;
}

function getEmbedFinishedKey(embed: EmbedJob): string {
  return `embed:${embed.jobId}:${embed.status}:${embed.finishedAt ?? ''}`;
}

function getScanFinishedKey(scan: ScanProgress): string {
  return `scan:${scan.runId}:${scan.phase}`;
}

function getBatchJobFinishedKey(job: BatchJob): string {
  return `batch:${job.jobId}:${job.status}:${job.finishedAt ?? ''}`;
}

export function getFinishedToastKeys(
  params: Omit<ToastTraySummaryParams, 'readFinishedKeys'>
): string[] {
  const { jobs, scans, embeds, downloadSummary = null, uploadSummary = null } = params;
  const keys: string[] = [];

  if (uploadSummary && !uploadSummary.isRunning) {
    keys.push(getUploadFinishedKey(uploadSummary));
  }

  if (downloadSummary && !downloadSummary.isRunning) {
    keys.push(getDownloadFinishedKey(downloadSummary));
  }

  for (const embed of embeds) {
    if (!isEmbedRunning(embed.status)) {
      keys.push(getEmbedFinishedKey(embed));
    }
  }

  for (const scan of scans) {
    if (!isScanRunning(scan.phase)) {
      keys.push(getScanFinishedKey(scan));
    }
  }

  for (const job of jobs) {
    if (
      !isBatchJobQueued(job.status) &&
      !isBatchJobPaused(job.status) &&
      !isBatchJobRunning(job.status)
    ) {
      keys.push(getBatchJobFinishedKey(job));
    }
  }

  return keys;
}

export function getToastTraySummary(params: ToastTraySummaryParams): ToastTraySummary {
  const {
    jobs,
    scans,
    embeds,
    downloadSummary = null,
    uploadSummary = null,
    readFinishedKeys = null,
  } = params;

  let totalCount = 0;
  let runningCount = 0;
  let queuedCount = 0;
  let pausedCount = 0;
  let unreadFinishedCount = 0;
  let errorCount = 0;
  let percentSum = 0;
  let percentCount = 0;

  const isUnread = (finishedKey: string) => !readFinishedKeys || !readFinishedKeys.has(finishedKey);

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
    } else if (isUnread(getUploadFinishedKey(uploadSummary))) {
      unreadFinishedCount += 1;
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
    } else if (isUnread(getDownloadFinishedKey(downloadSummary))) {
      unreadFinishedCount += 1;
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
    } else if (isUnread(getEmbedFinishedKey(embed))) {
      unreadFinishedCount += 1;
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
    } else if (isUnread(getScanFinishedKey(scan))) {
      unreadFinishedCount += 1;
    }
    if (scan.phase === 'failed' || scan.error) {
      errorCount += 1;
    }
  }

  for (const job of jobs) {
    totalCount += 1;
    if (isBatchJobQueued(job.status)) {
      queuedCount += 1;
    } else if (isBatchJobPaused(job.status)) {
      pausedCount += 1;
    } else if (isBatchJobRunning(job.status)) {
      runningCount += 1;
      recordPercent(job.percent);
    } else if (isUnread(getBatchJobFinishedKey(job))) {
      unreadFinishedCount += 1;
    }
    if (job.status === 'failed' || job.failedCount > 0 || job.error) {
      errorCount += 1;
    }
  }

  const activeCount = runningCount + queuedCount + pausedCount;
  const finishedCount = totalCount - activeCount;
  const badgeCount = activeCount + unreadFinishedCount;
  const aggregatePercent =
    runningCount > 0 && percentCount > 0 ? Math.round(percentSum / percentCount) : null;

  return {
    totalCount,
    activeCount,
    runningCount,
    queuedCount,
    pausedCount,
    finishedCount,
    unreadFinishedCount,
    badgeCount,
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
  'backup_restore',
  'server_sync',
  'recycle_restore',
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
  if (kind === 'merge_narrators' || kind === 'check_narrators_audible') return 'Narrator';
  if (
    kind === 'inbox_scan' ||
    kind === 'backup' ||
    kind === 'backup_restore' ||
    kind === 'server_sync' ||
    kind === 'scheduled_task'
  ) {
    return null;
  }
  return 'Book';
}

export function getBatchJobDetailLinkLabel(kind: BatchJobKind): string {
  const entity = getBatchJobEntityLabel(kind);
  return entity ? `View ${entity}` : 'View Detail';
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
  if (kind === 'identify_audio' && itemId.startsWith('inbox:')) {
    return null;
  }
  const encodedId = encodeURIComponent(itemId);
  const paths = libraryPaths(libraryId);
  if (kind === 'match_authors' || kind === 'check_authors_audible' || kind === 'merge_authors') {
    return paths.authorDetail(encodedId);
  }
  if (kind === 'merge_narrators' || kind === 'check_narrators_audible') {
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
  if (kind === 'import' || kind === 'recycle_restore') {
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

export type UndoRecycleBatchStatus = 'undoing' | 'undone' | 'unavailable';

/**
 * Returns true when every succeeded book in a completed `batch_delete` job has
 * already been restored or permanently deleted by a subsequent Recycle Bin job.
 */
export function isRecycleBatchConsumedByJobs(
  deleteJob: BatchJob,
  allJobs: readonly BatchJob[]
): boolean {
  if (
    deleteJob.kind !== 'batch_delete' ||
    !deleteJob.recycleBatchId ||
    deleteJob.succeededCount <= 0 ||
    isBatchJobRunning(deleteJob.status) ||
    isBatchJobPaused(deleteJob.status)
  ) {
    return false;
  }

  const deletedBookIds = deleteJob.results
    .filter((item) => item.status === 'succeeded' && item.bookId)
    .map((item) => item.bookId);
  if (deletedBookIds.length === 0) return false;

  const deleteTimeMs = parseToastStartedAtMs(deleteJob.finishedAt ?? deleteJob.startedAt);
  const consumedIds = new Set<string>();

  for (const job of allJobs) {
    if (
      (job.kind !== 'recycle_delete' && job.kind !== 'recycle_restore') ||
      job.succeededCount <= 0 ||
      isBatchJobRunning(job.status) ||
      isBatchJobPaused(job.status)
    ) {
      continue;
    }
    const jobTimeMs = parseToastStartedAtMs(job.finishedAt ?? job.startedAt);
    if (deleteTimeMs > 0 && jobTimeMs > 0 && jobTimeMs < deleteTimeMs) {
      continue;
    }
    for (const result of job.results) {
      if (result.status === 'succeeded' && result.bookId) {
        consumedIds.add(result.bookId);
      }
    }
  }

  return deletedBookIds.every((bookId) => consumedIds.has(bookId));
}

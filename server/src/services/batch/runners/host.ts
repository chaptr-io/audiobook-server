import type { Database } from 'bun:sqlite';
import type { AppConfig } from '../../../config';
import type { AppDatabase } from '../../../db';
import type { Author, Book, Narrator, Series } from '../../../db/schema';
import type { FetchLike } from '../../../lib/audible';
import type { AudioIdentifyResult } from '../../../lib/audio-identify';
import type { SilenceDetectResult } from '../../../lib/chapters';
import type { CreateBackupResult, StageRestoreResult } from '../../backup';
import type { MetadataEmbedder } from '../../embedder';
import type {
  ExecuteRemoteSyncOutput,
  SerializedUserRemoteSyncSettings,
} from '../../user-remote-sync';
import type {
  BatchConvertTelemetry,
  BatchJobItemDetail,
  BatchJobKind,
  BatchJobState,
  EventBus,
} from '../../events';
import type { scanInbox } from '../../inbox';
import type { LibraryScanner } from '../../scanner';
import type { BatchJobPauseState } from '../pause-state';
import type { JobConflictSpec } from '../types';

export type InboxScanResult = Awaited<ReturnType<typeof scanInbox>>;

export interface ServerSyncJobResultEntry {
  ownerUserId: string;
  output: ExecuteRemoteSyncOutput;
  settings?: SerializedUserRemoteSyncSettings;
}

export const MAX_RETAINED_INBOX_SCANS = 5;

export interface BatchQueueItem<TOptions> {
  id: string;
  options: TOptions;
}

export interface BatchWorkerOutcome {
  status: 'succeeded' | 'skipped' | 'failed';
  message?: string;
  details?: BatchJobItemDetail[];
}

export interface BookTelemetryUpdate {
  stage?: string | null;
  currentFile?: string | null;
  transferredBytes?: number | null;
  totalBytes?: number | null;
  transferBytesPerSec?: number | null;
  convertTelemetry?: BatchConvertTelemetry | null;
  bookFraction?: number;
}

export interface BatchJobHost {
  readonly config: AppConfig;
  readonly db: AppDatabase;
  readonly sqlite: Database;
  readonly scanner: LibraryScanner;
  readonly embedder: MetadataEmbedder;
  readonly events: EventBus;
  readonly organizingLibraryIds: Set<string>;
  readonly lastTelemetryEmitMs: Map<string, number>;
  readonly inboxScanResults: Map<string, InboxScanResult>;
  readonly silenceDetectResults: Map<string, { bookId: string; result: SilenceDetectResult }>;
  readonly audioIdentifyResults: Map<string, { targetId: string; result: AudioIdentifyResult }>;
  readonly backupResults: Map<string, CreateBackupResult>;
  readonly backupRestoreResults: Map<string, StageRestoreResult>;
  readonly serverSyncResults: Map<string, ServerSyncJobResultEntry>;
  getFetchFn(): FetchLike;
  setLatestInboxScanJobId(jobId: string | null): void;
  enqueueAnalyzeLoudness?(bookIds: string[]): void;
  getJobRef(jobId: string): BatchJobState | undefined;
  cloneJob(job: BatchJobState): BatchJobState;
  getActiveJobs(): BatchJobState[];
  hasActiveJobKind(kinds: readonly BatchJobKind[]): BatchJobState | null;
  hasRunningJobKind(kinds: readonly BatchJobKind[]): BatchJobState | null;
  cleanupActiveJob(jobId: string): void;
  applyBookTelemetry(job: BatchJobState, update: BookTelemetryUpdate): void;
  clearJobTelemetry(job: BatchJobState): void;
  isPauseRequested(jobId: string): boolean;
  pauseJobAtBoundary(jobId: string, pauseState: BatchJobPauseState): BatchJobState;
  launchJob(
    kind: BatchJobKind,
    totalBooks: number,
    runner: (jobId: string, signal: AbortSignal) => Promise<BatchJobState>,
    enqueue?: (ids: string[], options: unknown) => number,
    ownerUserId?: string | null,
    initialCurrent?: { bookId: string | null; bookTitle: string | null },
    conflictSpec?: JobConflictSpec,
    options?: {
      existingJobId?: string;
      getPauseState?: () => BatchJobPauseState;
      onCancelQueued?: () => void;
    }
  ): BatchJobState;
  launchQueueableJob<TOptions>(
    kind: BatchJobKind,
    ids: string[],
    options: TOptions,
    runner: (
      jobId: string,
      queue: BatchQueueItem<TOptions>[],
      signal: AbortSignal
    ) => Promise<BatchJobState>,
    conflictSpec?: JobConflictSpec,
    resumeOptions?: {
      existingJobId?: string;
      queue?: BatchQueueItem<TOptions>[];
    }
  ): BatchJobState;
  runSequentialJob<TOptions>(
    jobId: string,
    queue: BatchQueueItem<TOptions>[],
    worker: (
      bookId: string,
      book: Book | undefined,
      signal: AbortSignal,
      options: TOptions
    ) => Promise<BatchWorkerOutcome>,
    completionReason: 'book_updated' | 'scan',
    signal: AbortSignal,
    options?: { notifyPerItem?: boolean; concurrency?: number }
  ): Promise<BatchJobState>;
  runSequentialSeriesJob<TOptions>(
    jobId: string,
    queue: BatchQueueItem<TOptions>[],
    worker: (
      seriesId: string,
      seriesRow: Series | undefined,
      signal: AbortSignal,
      options: TOptions
    ) => Promise<BatchWorkerOutcome>,
    signal: AbortSignal
  ): Promise<BatchJobState>;
  runSequentialAuthorJob<TOptions>(
    jobId: string,
    queue: BatchQueueItem<TOptions>[],
    worker: (
      authorId: string,
      author: Author | undefined,
      signal: AbortSignal,
      options: TOptions
    ) => Promise<BatchWorkerOutcome>,
    signal: AbortSignal
  ): Promise<BatchJobState>;
  runSequentialNarratorJob<TOptions>(
    jobId: string,
    queue: BatchQueueItem<TOptions>[],
    worker: (
      narratorId: string,
      narrator: Narrator | undefined,
      signal: AbortSignal,
      options: TOptions
    ) => Promise<BatchWorkerOutcome>,
    signal: AbortSignal
  ): Promise<BatchJobState>;
}

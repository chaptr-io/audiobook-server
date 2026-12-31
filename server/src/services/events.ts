import type { ScanRun } from '../db/schema';
import type { AndroidApkInfo } from '../lib/android-apk';
import type { SerializedBookSummary } from '../lib/serializers';

export type ScanPhase =
  | 'discovering'
  | 'scanning'
  | 'finalizing'
  | 'cancelling'
  | 'completed'
  | 'cancelled'
  | 'failed'
  | 'aborted';

export type ScanBookAction = 'added' | 'updated' | 'missing';

export interface ScanChangedBook {
  bookId: string | null;
  libraryId: string | null;
  title: string;
  author: string | null;
  action: ScanBookAction;
  reasons: string[];
}

export type ScanActiveBookStage = 'probing' | 'chapters' | 'cover' | 'metadata' | 'saving';

export interface ScanActiveBookState {
  path: string;
  stage: ScanActiveBookStage;
  completedTracks: number;
  totalTracks: number;
  startedAt: string;
}

export interface ScanRecentBookState {
  title: string;
  path: string;
  trackCount: number;
  durationMs: number;
  action: 'added' | 'updated' | 'unchanged';
}

export interface ScanLibrarySummary {
  libraryId: string;
  libraryName: string;
  folderPaths: string[];
  totalBooks: number;
  processedBooks: number;
  booksAdded: number;
  booksUpdated: number;
  booksUnchanged: number;
  booksMissing: number;
  booksRestored: number;
  tracksScanned: number;
  tracksSkipped: number;
  tracksMoved: number;
  tracksMissing: number;
  coversRefreshed: number;
  chaptersUpdated: number;
  sidecarsRead: number;
  discoveredDirs: number;
  discoveredFiles: number;
  discoveryMs: number;
  scanningMs: number;
  durationMs: number;
}

export interface ScanProgressState {
  runId: string;
  libraryId: string | null;
  libraryName: string | null;
  phase: ScanPhase;
  triggerSource?: 'manual' | 'scheduled';
  triggeredBy?: string | null;
  force?: boolean;
  processedBooks: number;
  totalBooks: number;
  booksAdded: number;
  booksUpdated: number;
  booksUnchanged?: number;
  booksMissing: number;
  booksRestored?: number;
  tracksScanned: number;
  tracksSkipped: number;
  tracksMoved: number;
  tracksMissing?: number;
  coversRefreshed?: number;
  chaptersUpdated?: number;
  sidecarsRead?: number;
  totalTracks?: number;
  discoveredFiles?: number;
  discoveredDirs?: number;
  currentDir?: string | null;
  concurrency?: number;
  activeBooks?: ScanActiveBookState[];
  recentBooks?: ScanRecentBookState[];
  currentBookTitle: string | null;
  percent: number;
  startedAt: string;
  scanningStartedAt?: string | null;
  finishedAt: string | null;
  discoveryMs?: number;
  scanningMs?: number;
  error: string | null;
  changedBooks?: ScanChangedBook[];
  totalChangedBooks?: number;
  changedBooksTruncated?: boolean;
  reasonCounts?: Record<string, number>;
  librariesScanned?: ScanLibrarySummary[];
}

export interface ScanBooksPayload {
  runId: string;
  libraryId: string;
  books: SerializedBookSummary[];
  coverRefreshedIds: string[];
  booksAddedDelta: number;
  booksUpdatedDelta: number;
}

export interface ProgressEventPayload {
  bookId: string;
  trackId: string | null;
  positionSec: number;
  overallPositionSec?: number;
  isFinished: boolean;
  finishedAt: string | null;
  clientUpdatedAt: string;
  serverUpdatedAt: string;
}

export interface PlayerPreferencesPayload {
  useChapterTrack: boolean;
  showChapterSkipButtons: boolean;
  rewindSec: number;
  forwardSec: number;
  longRewindSec?: number;
  longForwardSec?: number;
  smartRewindEnabled: boolean;
  smartRewindMaxSec: number;
  autoPlayNextInSeries?: boolean;
  autoPlayNextIncludeDecimals?: boolean;
  shakeToResetSleepTimer: boolean;
  shakeToResetIntensity: number;
  pageTransitionMs: number;
  theme: string;
  updatedAt: string | null;
}

export interface EmbedJobState {
  jobId: string;
  bookId: string;
  bookTitle: string;
  batchJobId: string | null;
  status: 'running' | 'completed' | 'cancelled' | 'failed';
  stage: 'preparing' | 'remuxing' | 'verifying' | 'completed' | 'cancelled' | 'failed';
  currentTrack: number;
  totalTracks: number;
  trackFilename: string | null;
  percent: number;
  transferBytesPerSec: number | null;
  transferredBytes: number | null;
  totalBytes: number | null;
  startedAt: string;
  finishedAt: string | null;
  error: string | null;
}

export type BatchJobKind =
  | 'embed'
  | 'quick_match'
  | 'rescan'
  | 'match_authors'
  | 'merge_authors'
  | 'merge_narrators'
  | 'check_series_audible'
  | 'check_authors_audible'
  | 'import_file_metadata'
  | 'check_file_metadata'
  | 'organize'
  | 'move_library'
  | 'import'
  | 'inbox_scan'
  | 'analyze_loudness'
  | 'detect_silence'
  | 'identify_audio'
  | 'align_ebook'
  | 'backup'
  | 'backup_restore'
  | 'hardcover_sync'
  | 'server_sync'
  | 'batch_delete'
  | 'recycle_restore'
  | 'recycle_delete'
  | 'inbox_delete'
  | 'prune_missing'
  | 'convert'
  | 'refresh_ratings'
  | 'scheduled_task';

export interface BatchJobItemDetail {
  label: string;
  value: string;
  mono?: boolean;
  tone?: 'default' | 'positive' | 'warning' | 'danger';
  fullWidth?: boolean;
}

export interface BatchJobItemResult {
  bookId: string;
  /** For inbox import and recycle restore jobs, the library book ID (distinct from staged/recycled ID in `bookId`). */
  importedBookId?: string;
  title: string;
  status: 'succeeded' | 'skipped' | 'failed';
  message?: string;
  details?: BatchJobItemDetail[];
}

export function cloneBatchJobItemResult(r: BatchJobItemResult): BatchJobItemResult {
  return {
    ...r,
    ...(r.details ? { details: r.details.map((d) => ({ ...d })) } : {}),
  };
}

export interface BatchConvertTelemetry {
  format: 'm4b' | 'opus';
  bitrate: string;
  mono: boolean;
  isStreamCopy: boolean;
  originalHandling: 'keep' | 'recycle';
  sourceTrackCount: number;
  chapterCount: number;
  sourceBytes: number;
  totalDurationSec: number;
  encodedDurationSec: number;
  encodingSpeedX: number | null;
  outputBytes: number | null;
  phase: 'preparing' | 'encoding' | 'muxing' | 'copying' | 'finalizing';
  parallelWorkers?: number | null;
  totalChunks?: number | null;
  completedChunks?: number | null;
  activeWorkers?: number | null;
}

export interface BatchJobState {
  jobId: string;
  kind: BatchJobKind;
  /** Optional owner user ID for user-scoped jobs (e.g. hardcover_sync). Null/undefined means global admin job. */
  ownerUserId?: string | null;
  status:
    | 'queued'
    | 'running'
    | 'pausing'
    | 'paused'
    | 'cancelling'
    | 'completed'
    | 'cancelled'
    | 'failed';
  /** 1-based position in the FIFO job queue while `status === 'queued'`, otherwise null/undefined. */
  queuePosition?: number | null;
  totalBooks: number;
  completedBooks: number;
  succeededCount: number;
  skippedCount: number;
  failedCount: number;
  currentBookId: string | null;
  currentBookTitle: string | null;
  percent: number;
  stage?: string | null;
  currentFile?: string | null;
  transferredBytes?: number | null;
  totalBytes?: number | null;
  transferBytesPerSec?: number | null;
  convertTelemetry?: BatchConvertTelemetry | null;
  startedAt: string;
  finishedAt: string | null;
  results: BatchJobItemResult[];
  error: string | null;
  /** True when the job is in a retryable terminal state and has a replayable payload. */
  canRetry?: boolean;
  /** True when the job can be paused (queued or running and supports item-boundary pause). */
  canPause?: boolean;
  /** True when the job is paused and has persisted resume state. */
  canResume?: boolean;
  /** Shared Recycle Bin batch ID for undoable `batch_delete` / `inbox_delete` recycle-bin jobs. */
  recycleBatchId?: string | null;
  /** Optional human-readable label for the Recycle Bin batch (e.g. "Author: Name"). */
  recycleBatchLabel?: string | null;
}

export type LibraryUpdateReason =
  | 'scan'
  | 'prune'
  | 'book_updated'
  | 'cover_updated'
  | 'entity_updated'
  | 'libraries_changed';

export interface ReadingProgressEventPayload {
  bookId: string;
  cfi: string | null;
  fraction: number;
  chapterIndex: number | null;
  chapterTitle: string | null;
  chapterFraction: number | null;
  ebookSha256: string | null;
  clientUpdatedAt: string;
  serverUpdatedAt: string;
}

export type ServerEvent =
  | {
      type: 'progress';
      userId: string;
      originSessionId: string;
      progress: ProgressEventPayload;
    }
  | {
      type: 'reading_progress';
      userId: string;
      originSessionId: string;
      readingProgress: ReadingProgressEventPayload;
    }
  | {
      type: 'bookmarks_updated';
      userId: string;
      originSessionId: string;
      bookId: string;
    }
  | {
      type: 'preferences_updated';
      userId: string;
      originSessionId: string;
      preferences: PlayerPreferencesPayload;
    }
  | {
      type: 'library_updated';
      reason: LibraryUpdateReason;
      bookId?: string;
      libraryId?: string;
      timestamp: string;
    }
  | {
      type: 'scan_status';
      run: ScanRun;
    }
  | {
      type: 'scan_progress';
      progress: ScanProgressState;
    }
  | {
      type: 'scan_books';
      payload: ScanBooksPayload;
    }
  | {
      type: 'embed_progress';
      job: EmbedJobState;
    }
  | {
      type: 'batch_progress';
      job: BatchJobState;
    }
  | {
      type: 'batch_jobs_dismissed';
      userId: string;
      originSessionId: string;
      jobIds: string[];
    }
  | {
      type: 'android_apk_updated';
      apk: AndroidApkInfo;
    }
  | {
      type: 'user_updated';
      userId: string;
      isActive: boolean;
    }
  | {
      type: 'session_revoked';
      userId: string;
      sessionId?: string;
      exceptSessionId?: string;
    }
  | {
      type: 'activity_logged';
      timestamp: string;
    }
  | {
      type: 'scheduled_task_updated';
      taskId: string;
      timestamp: string;
    }
  | {
      type: 'shutdown';
    };

export type EventListener = (event: ServerEvent) => void;

export const MAX_LIVE_BATCH_RESULTS = 25;

let globalLibraryRevision = 0;

export function getGlobalLibraryRevision(): number {
  return globalLibraryRevision;
}

export class EventBus {
  private readonly listeners = new Set<EventListener>();

  subscribe(listener: EventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  subscriberCount(): number {
    return this.listeners.size;
  }

  emit(event: ServerEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // Isolate listener failures
      }
    }
  }

  emitProgress(userId: string, originSessionId: string, progress: ProgressEventPayload): void {
    this.emit({ type: 'progress', userId, originSessionId, progress });
  }

  emitReadingProgress(
    userId: string,
    originSessionId: string,
    readingProgress: ReadingProgressEventPayload
  ): void {
    this.emit({ type: 'reading_progress', userId, originSessionId, readingProgress });
  }

  emitSessionRevoked(
    userId: string,
    options?: { sessionId?: string; exceptSessionId?: string }
  ): void {
    this.emit({
      type: 'session_revoked',
      userId,
      ...(options?.sessionId ? { sessionId: options.sessionId } : {}),
      ...(options?.exceptSessionId ? { exceptSessionId: options.exceptSessionId } : {}),
    });
  }

  emitBookmarksUpdated(userId: string, originSessionId: string, bookId: string): void {
    this.emit({ type: 'bookmarks_updated', userId, originSessionId, bookId });
  }

  emitPreferencesUpdated(
    userId: string,
    originSessionId: string,
    preferences: PlayerPreferencesPayload
  ): void {
    this.emit({
      type: 'preferences_updated',
      userId,
      originSessionId,
      preferences: { ...preferences },
    });
  }

  private libraryRevision = 0;

  getLibraryRevision(): number {
    return this.libraryRevision;
  }

  emitLibraryUpdated(reason: LibraryUpdateReason, bookId?: string, libraryId?: string): void {
    this.libraryRevision += 1;
    globalLibraryRevision += 1;
    this.emit({
      type: 'library_updated',
      reason,
      bookId,
      libraryId,
      timestamp: new Date().toISOString(),
    });
  }

  emitScanStatus(run: ScanRun): void {
    this.emit({ type: 'scan_status', run });
  }

  emitScanProgress(progress: ScanProgressState): void {
    if (this.listeners.size === 0) return;
    this.emit({
      type: 'scan_progress',
      progress: {
        ...progress,
        activeBooks: progress.activeBooks?.map((item) => ({ ...item })),
        recentBooks: progress.recentBooks?.map((item) => ({ ...item })),
        changedBooks: progress.changedBooks?.map((item) => ({
          ...item,
          reasons: [...item.reasons],
        })),
        reasonCounts: progress.reasonCounts ? { ...progress.reasonCounts } : undefined,
        librariesScanned: progress.librariesScanned?.map((lib) => ({
          ...lib,
          folderPaths: [...lib.folderPaths],
        })),
      },
    });
  }

  emitScanBooks(payload: ScanBooksPayload): void {
    if (this.listeners.size === 0) return;
    this.emit({
      type: 'scan_books',
      payload: {
        ...payload,
        books: payload.books.slice(),
        coverRefreshedIds: payload.coverRefreshedIds.slice(),
      },
    });
  }

  emitEmbedProgress(job: EmbedJobState): void {
    if (this.listeners.size === 0) return;
    this.emit({ type: 'embed_progress', job: { ...job } });
  }

  emitBatchProgress(job: BatchJobState): void {
    if (this.listeners.size === 0) return;
    const isLive =
      job.status === 'queued' ||
      job.status === 'running' ||
      job.status === 'pausing' ||
      job.status === 'cancelling';
    const resultsSlice =
      isLive && job.results.length > MAX_LIVE_BATCH_RESULTS
        ? job.results.slice(-MAX_LIVE_BATCH_RESULTS)
        : job.results;
    this.emit({
      type: 'batch_progress',
      job: {
        ...job,
        convertTelemetry: job.convertTelemetry ? { ...job.convertTelemetry } : null,
        results: resultsSlice.map(cloneBatchJobItemResult),
      },
    });
  }

  emitBatchJobsDismissed(userId: string, originSessionId: string, jobIds: string[]): void {
    if (this.listeners.size === 0 || jobIds.length === 0) return;
    this.emit({
      type: 'batch_jobs_dismissed',
      userId,
      originSessionId,
      jobIds: [...jobIds],
    });
  }

  emitAndroidApkUpdated(apk: AndroidApkInfo): void {
    this.emit({ type: 'android_apk_updated', apk: { ...apk } });
  }

  emitUserUpdated(userId: string, isActive: boolean): void {
    this.emit({ type: 'user_updated', userId, isActive });
  }

  emitActivityLogged(): void {
    this.emit({ type: 'activity_logged', timestamp: new Date().toISOString() });
  }

  emitScheduledTaskUpdated(taskId: string): void {
    this.emit({
      type: 'scheduled_task_updated',
      taskId,
      timestamp: new Date().toISOString(),
    });
  }

  emitShutdown(): void {
    this.emit({ type: 'shutdown' });
  }
}

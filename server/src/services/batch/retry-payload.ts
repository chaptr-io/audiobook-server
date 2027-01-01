import { and, asc, eq, isNull } from 'drizzle-orm';
import type { AppConfig } from '../../config';
import type { AppDatabase } from '../../db';
import { books, tracks } from '../../db/schema';
import { getGoogleBooksApiKey } from '../../lib/app-settings';
import type { AudibleRegion } from '../../lib/audible';
import type { SilenceDetectOptions } from '../../lib/chapters';
import { resolvePathInsideRoot } from '../../lib/path-safety';
import type { CreateBackupOptions } from '../backup';
import type { BookHistoryActor } from '../book-history';
import { getNonPrimaryVersionIds } from '../book-versions';
import type { BatchJobItemResult, BatchJobState } from '../events';
import { getUserHardcoverToken, type HardcoverSyncService } from '../hardcover-sync';
import { getTrackRootDir } from '../libraries';
import type { RecycleBinSource } from '../recycle-bin';
import type { BatchDeleteJobOptions } from './runners/cleanup-jobs';
import type { BatchConvertJobOptions } from './runners/convert-jobs';
import type { BatchAlignEbooksOptions } from './runners/ebook-align-jobs';
import type { AuthorMergeGroupInput, NarratorMergeGroupInput } from '../merge-entities';
import type {
  BatchCheckFileMetadataOptions,
  BatchEmbedOptions,
  BatchImportFileMetadataOptions,
  BatchMatchAuthorsOptions,
  BatchQuickMatchOptions,
  BatchRefreshRatingsOptions,
  BatchRescanOptions,
} from './types';

export type PersistedQuickMatchOptions = Omit<BatchQuickMatchOptions, 'hardcoverToken'>;
export type PersistedRefreshRatingsOptions = Omit<
  BatchRefreshRatingsOptions,
  'hardcoverToken' | 'googleBooksApiKey'
>;
export type PersistedBackupOptions = Omit<CreateBackupOptions, 'signal' | 'onProgress'>;

export type BatchJobRetryPayload =
  | { kind: 'embed'; bookIds: string[]; options: BatchEmbedOptions }
  | { kind: 'align_ebook'; bookIds: string[]; options: BatchAlignEbooksOptions }
  | { kind: 'convert'; bookIds: string[]; options: BatchConvertJobOptions }
  | { kind: 'merge_authors'; merges: AuthorMergeGroupInput[]; actor?: BookHistoryActor | null }
  | { kind: 'merge_narrators'; merges: NarratorMergeGroupInput[]; actor?: BookHistoryActor | null }
  | { kind: 'rescan'; bookIds: string[]; options: BatchRescanOptions }
  | {
      kind: 'import_file_metadata';
      bookIds: string[];
      options: BatchImportFileMetadataOptions;
    }
  | { kind: 'analyze_loudness'; bookIds: string[]; options: { force?: boolean } }
  | {
      kind: 'check_file_metadata';
      bookIds: string[];
      options: BatchCheckFileMetadataOptions;
    }
  | { kind: 'quick_match'; bookIds: string[]; options: PersistedQuickMatchOptions }
  | { kind: 'refresh_ratings'; bookIds: string[]; options: PersistedRefreshRatingsOptions }
  | {
      kind: 'check_series_audible';
      seriesIds: string[];
      options: {
        region?: AudibleRegion;
        onlyUnchecked?: boolean;
        updateOwnedRatings?: boolean;
        onlyMissingRatings?: boolean;
      };
    }
  | {
      kind: 'check_authors_audible';
      authorIds: string[];
      options: { region?: AudibleRegion; onlyUnchecked?: boolean };
    }
  | {
      kind: 'check_narrators_audible';
      narratorIds: string[];
      options: { region?: AudibleRegion; onlyUnchecked?: boolean };
    }
  | { kind: 'match_authors'; authorIds: string[]; options: BatchMatchAuthorsOptions }
  | {
      kind: 'inbox_scan';
      options: {
        region?: AudibleRegion;
        autoQuickMatch?: boolean;
        force?: boolean;
        skipMatched?: boolean;
      };
    }
  | { kind: 'hardcover_sync'; userId: string; options?: { force?: boolean } }
  | { kind: 'backup'; options: PersistedBackupOptions }
  | { kind: 'batch_delete'; bookIds: string[]; options: BatchDeleteJobOptions }
  | {
      kind: 'recycle_restore';
      bookIds: string[];
      actor?: { userId?: string | null; username?: string | null } | null;
    }
  | {
      kind: 'recycle_delete';
      options: { bookIds?: string[]; libraryId?: string; source?: RecycleBinSource };
    }
  | { kind: 'prune_missing'; libraryId?: string }
  | { kind: 'detect_silence'; bookId: string; options: SilenceDetectOptions };

export interface RetryDispatchContext {
  db: AppDatabase;
  config: AppConfig;
  actorUserId?: string | null;
  actorUsername?: string | null;
  hardcoverSync?: HardcoverSyncService | null;
}

export interface RetryableJobLauncher {
  startBatchEmbed(bookIds: string[], options?: BatchEmbedOptions): BatchJobState;
  startBatchAlignEbooks(bookIds: string[], options?: BatchAlignEbooksOptions): BatchJobState;
  startBatchConvert(bookIds: string[], options: BatchConvertJobOptions): BatchJobState;
  startBatchMergeAuthors(
    merges: AuthorMergeGroupInput[],
    actor?: BookHistoryActor | null
  ): BatchJobState;
  startBatchMergeNarrators(
    merges: NarratorMergeGroupInput[],
    actor?: BookHistoryActor | null
  ): BatchJobState;
  startBatchRescan(bookIds: string[], options?: BatchRescanOptions): BatchJobState;
  startBatchImportFileMetadata(
    bookIds: string[],
    options?: BatchImportFileMetadataOptions
  ): BatchJobState;
  startBatchAnalyzeLoudness(bookIds: string[], options?: { force?: boolean }): BatchJobState;
  startBatchCheckFileMetadata(
    bookIds: string[],
    options?: BatchCheckFileMetadataOptions
  ): BatchJobState;
  startBatchQuickMatch(bookIds: string[], options?: BatchQuickMatchOptions): BatchJobState;
  startBatchRefreshRatings(bookIds: string[], options?: BatchRefreshRatingsOptions): BatchJobState;
  startBatchCheckSeriesAudible(
    seriesIds: string[],
    options?: {
      region?: AudibleRegion;
      onlyUnchecked?: boolean;
      updateOwnedRatings?: boolean;
      onlyMissingRatings?: boolean;
    }
  ): BatchJobState;
  startBatchCheckAuthorsAudible(
    authorIds: string[],
    options?: { region?: AudibleRegion; onlyUnchecked?: boolean }
  ): BatchJobState;
  startBatchCheckNarratorsAudible(
    narratorIds: string[],
    options?: { region?: AudibleRegion; onlyUnchecked?: boolean }
  ): BatchJobState;
  startBatchMatchAuthors(authorIds: string[], options?: BatchMatchAuthorsOptions): BatchJobState;
  startInboxScanJob(options?: {
    region?: AudibleRegion;
    autoQuickMatch?: boolean;
    force?: boolean;
    skipMatched?: boolean;
    hardcoverToken?: string;
  }): BatchJobState;
  startHardcoverSync(
    userId: string,
    hardcoverSync: HardcoverSyncService,
    options?: { force?: boolean }
  ): BatchJobState;
  startBackupJob(options: PersistedBackupOptions): BatchJobState;
  startBatchDeleteJob(bookIds: string[], options: BatchDeleteJobOptions): BatchJobState;
  startRecycleRestoreJob(
    bookIds: string[],
    actor?: { userId?: string | null; username?: string | null } | null
  ): BatchJobState;
  startRecycleDeleteJob(options: {
    bookIds?: string[];
    libraryId?: string;
    source?: RecycleBinSource;
  }): BatchJobState;
  startPruneMissingJob(libraryId?: string): BatchJobState;
  startDetectSilenceJob(
    bookId: string,
    bookTitle: string,
    trackInputs: Array<{ absPath: string; durationSec: number }>,
    options?: SilenceDetectOptions
  ): BatchJobState;
}

export function isBatchJobStatusRetryable(
  job: Pick<BatchJobState, 'status' | 'failedCount'>
): boolean {
  if (job.status === 'failed' || job.status === 'cancelled') return true;
  if (job.status === 'completed' && job.failedCount > 0) return true;
  return false;
}

/**
 * Filter original item IDs for retry:
 * - For `completed` jobs (with partial failures): retry only the `failed` item IDs.
 * - For `cancelled` or `failed` jobs: exclude already `succeeded` item IDs so both
 *   failed and unstarted items are retried.
 * Falls back to `originalIds` if filtering yields an empty list (e.g., results were truncated).
 */
export function filterIdsForRetry(
  originalIds: readonly string[],
  previousJob: Pick<BatchJobState, 'status' | 'results'> & { failedCount?: number }
): string[] {
  const uniqueOriginal = Array.from(new Set(originalIds));
  if (uniqueOriginal.length === 0) return [];

  if (previousJob.status === 'completed') {
    const failedIds = new Set(
      previousJob.results
        .filter((r: BatchJobItemResult) => r.status === 'failed')
        .map((r: BatchJobItemResult) => r.bookId)
    );
    const filtered = uniqueOriginal.filter((id) => failedIds.has(id));
    if (filtered.length > 0) return filtered;
    // If results were truncated past MAX_PERSISTED_JOB_RESULTS and all failed items
    // fell off the tail, uniqueOriginal was already pruned of succeeded/skipped IDs.
    if ((previousJob.failedCount ?? 0) > 0 && previousJob.results.length > 0) {
      return uniqueOriginal;
    }
    return [];
  }

  const succeededIds = new Set(
    previousJob.results
      .filter((r: BatchJobItemResult) => r.status === 'succeeded')
      .map((r: BatchJobItemResult) => r.bookId)
  );
  if (succeededIds.size === 0) return uniqueOriginal;
  const remaining = uniqueOriginal.filter((id) => !succeededIds.has(id));
  return remaining.length > 0 ? remaining : uniqueOriginal;
}

function pruneIdList(ids: readonly string[], succeededIds: ReadonlySet<string>): string[] {
  const remaining = ids.filter((id) => !succeededIds.has(id));
  return remaining.length > 0 ? remaining : [...ids];
}

/**
 * Return a copy of `payload` with already-succeeded item IDs pruned out so persisted
 * `retry_payload_json` stays accurate even when a batch exceeds `MAX_PERSISTED_JOB_RESULTS`.
 * Falls back to keeping the original list if pruning would leave it empty.
 */
export function pruneSucceededFromRetryPayload(
  payload: BatchJobRetryPayload,
  succeededIds: ReadonlySet<string>
): BatchJobRetryPayload {
  if (succeededIds.size === 0) return payload;
  switch (payload.kind) {
    case 'embed':
    case 'align_ebook':
    case 'convert':
    case 'rescan':
    case 'import_file_metadata':
    case 'analyze_loudness':
    case 'check_file_metadata':
    case 'quick_match':
    case 'refresh_ratings':
    case 'batch_delete':
    case 'recycle_restore':
      return {
        ...payload,
        bookIds: pruneIdList(payload.bookIds, succeededIds),
      };
    case 'recycle_delete': {
      if (!payload.options.bookIds || payload.options.bookIds.length === 0) return payload;
      return {
        ...payload,
        options: {
          ...payload.options,
          bookIds: pruneIdList(payload.options.bookIds, succeededIds),
        },
      };
    }
    case 'check_series_audible':
      return {
        ...payload,
        seriesIds: pruneIdList(payload.seriesIds, succeededIds),
      };
    case 'check_authors_audible':
    case 'match_authors':
      return {
        ...payload,
        authorIds: pruneIdList(payload.authorIds, succeededIds),
      };
    case 'check_narrators_audible':
      return {
        ...payload,
        narratorIds: pruneIdList(payload.narratorIds, succeededIds),
      };
    case 'merge_authors': {
      const remaining = payload.merges.filter((m) => !succeededIds.has(m.targetAuthorId));
      return remaining.length > 0 ? { ...payload, merges: remaining } : payload;
    }
    case 'merge_narrators': {
      const remaining = payload.merges.filter((m) => !succeededIds.has(m.targetNarratorId));
      return remaining.length > 0 ? { ...payload, merges: remaining } : payload;
    }
    case 'inbox_scan':
    case 'hardcover_sync':
    case 'backup':
    case 'prune_missing':
    case 'detect_silence':
      return payload;
  }
}

function mergeUniqueIds(existing: readonly string[], incoming: readonly string[]): string[] {
  return Array.from(new Set([...existing, ...incoming]));
}

/**
 * Merge newly enqueued IDs into an existing retry payload when `launchQueueableJob`
 * coalesces a new request into an already-running or queued job.
 */
export function mergeRetryPayloads(
  existing: BatchJobRetryPayload,
  incoming: BatchJobRetryPayload
): BatchJobRetryPayload {
  if (existing.kind !== incoming.kind) return incoming;
  switch (existing.kind) {
    case 'embed':
      return {
        ...existing,
        bookIds: mergeUniqueIds(
          existing.bookIds,
          (incoming as Extract<BatchJobRetryPayload, { kind: 'embed' }>).bookIds
        ),
      };
    case 'align_ebook':
      return {
        ...existing,
        bookIds: mergeUniqueIds(
          existing.bookIds,
          (incoming as Extract<BatchJobRetryPayload, { kind: 'align_ebook' }>).bookIds
        ),
      };
    case 'rescan':
      return {
        ...existing,
        bookIds: mergeUniqueIds(
          existing.bookIds,
          (incoming as Extract<BatchJobRetryPayload, { kind: 'rescan' }>).bookIds
        ),
      };
    case 'import_file_metadata':
      return {
        ...existing,
        bookIds: mergeUniqueIds(
          existing.bookIds,
          (incoming as Extract<BatchJobRetryPayload, { kind: 'import_file_metadata' }>).bookIds
        ),
      };
    case 'analyze_loudness':
      return {
        ...existing,
        bookIds: mergeUniqueIds(
          existing.bookIds,
          (incoming as Extract<BatchJobRetryPayload, { kind: 'analyze_loudness' }>).bookIds
        ),
      };
    case 'check_file_metadata':
      return {
        ...existing,
        bookIds: mergeUniqueIds(
          existing.bookIds,
          (incoming as Extract<BatchJobRetryPayload, { kind: 'check_file_metadata' }>).bookIds
        ),
      };
    case 'quick_match':
      return {
        ...existing,
        bookIds: mergeUniqueIds(
          existing.bookIds,
          (incoming as Extract<BatchJobRetryPayload, { kind: 'quick_match' }>).bookIds
        ),
      };
    case 'refresh_ratings':
      return {
        ...existing,
        bookIds: mergeUniqueIds(
          existing.bookIds,
          (incoming as Extract<BatchJobRetryPayload, { kind: 'refresh_ratings' }>).bookIds
        ),
      };
    case 'check_series_audible':
      return {
        ...existing,
        seriesIds: mergeUniqueIds(
          existing.seriesIds,
          (incoming as Extract<BatchJobRetryPayload, { kind: 'check_series_audible' }>).seriesIds
        ),
      };
    case 'check_authors_audible':
      return {
        ...existing,
        authorIds: mergeUniqueIds(
          existing.authorIds,
          (incoming as Extract<BatchJobRetryPayload, { kind: 'check_authors_audible' }>).authorIds
        ),
      };
    case 'check_narrators_audible':
      return {
        ...existing,
        narratorIds: mergeUniqueIds(
          existing.narratorIds,
          (incoming as Extract<BatchJobRetryPayload, { kind: 'check_narrators_audible' }>)
            .narratorIds
        ),
      };
    case 'match_authors':
      return {
        ...existing,
        authorIds: mergeUniqueIds(
          existing.authorIds,
          (incoming as Extract<BatchJobRetryPayload, { kind: 'match_authors' }>).authorIds
        ),
      };
    default:
      return incoming;
  }
}

export function stripQuickMatchSecrets(
  options: BatchQuickMatchOptions
): PersistedQuickMatchOptions {
  const { hardcoverToken: _hc, ...rest } = options;
  return rest;
}

export function stripRefreshRatingsSecrets(
  options: BatchRefreshRatingsOptions
): PersistedRefreshRatingsOptions {
  const { hardcoverToken: _hc, googleBooksApiKey: _gb, ...rest } = options;
  return rest;
}

export function parseRetryPayloadJson(raw: string | null | undefined): BatchJobRetryPayload | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof (parsed as { kind?: unknown }).kind !== 'string'
    ) {
      return null;
    }
    return parsed as BatchJobRetryPayload;
  } catch {
    return null;
  }
}

export function dispatchRetryPayload(
  launcher: RetryableJobLauncher,
  payload: BatchJobRetryPayload,
  previousJob: Pick<BatchJobState, 'status' | 'results'>,
  ctx: RetryDispatchContext
): BatchJobState {
  const resolveHardcoverToken = (): string | undefined => {
    if (!ctx.actorUserId) return undefined;
    return getUserHardcoverToken(ctx.db, ctx.config, ctx.actorUserId) ?? undefined;
  };

  switch (payload.kind) {
    case 'embed':
      return launcher.startBatchEmbed(
        filterIdsForRetry(payload.bookIds, previousJob),
        payload.options
      );
    case 'align_ebook':
      return launcher.startBatchAlignEbooks(
        filterIdsForRetry(payload.bookIds, previousJob),
        payload.options
      );
    case 'convert': {
      const targetIds = filterIdsForRetry(payload.bookIds, previousJob);
      const actor: BookHistoryActor | undefined =
        ctx.actorUserId || ctx.actorUsername
          ? { userId: ctx.actorUserId ?? null, username: ctx.actorUsername ?? null }
          : payload.options.actor;
      return launcher.startBatchConvert(targetIds, {
        ...payload.options,
        actor,
      });
    }
    case 'merge_authors': {
      const targetIds = new Set(
        filterIdsForRetry(
          payload.merges.map((m) => m.targetAuthorId),
          previousJob
        )
      );
      const merges = payload.merges.filter((m) => targetIds.has(m.targetAuthorId));
      return launcher.startBatchMergeAuthors(
        merges.length > 0 ? merges : payload.merges,
        payload.actor
      );
    }
    case 'merge_narrators': {
      const targetIds = new Set(
        filterIdsForRetry(
          payload.merges.map((m) => m.targetNarratorId),
          previousJob
        )
      );
      const merges = payload.merges.filter((m) => targetIds.has(m.targetNarratorId));
      return launcher.startBatchMergeNarrators(
        merges.length > 0 ? merges : payload.merges,
        payload.actor
      );
    }
    case 'rescan':
      return launcher.startBatchRescan(
        filterIdsForRetry(payload.bookIds, previousJob),
        payload.options
      );
    case 'import_file_metadata':
      return launcher.startBatchImportFileMetadata(
        filterIdsForRetry(payload.bookIds, previousJob),
        payload.options
      );
    case 'analyze_loudness':
      return launcher.startBatchAnalyzeLoudness(
        filterIdsForRetry(payload.bookIds, previousJob),
        payload.options
      );
    case 'check_file_metadata':
      return launcher.startBatchCheckFileMetadata(
        filterIdsForRetry(payload.bookIds, previousJob),
        payload.options
      );
    case 'quick_match':
      return launcher.startBatchQuickMatch(filterIdsForRetry(payload.bookIds, previousJob), {
        ...payload.options,
        hardcoverToken: resolveHardcoverToken(),
      });
    case 'refresh_ratings':
      return launcher.startBatchRefreshRatings(filterIdsForRetry(payload.bookIds, previousJob), {
        ...payload.options,
        hardcoverToken: resolveHardcoverToken(),
        googleBooksApiKey: getGoogleBooksApiKey(ctx.db, ctx.config).apiKey ?? undefined,
      });
    case 'check_series_audible':
      return launcher.startBatchCheckSeriesAudible(
        filterIdsForRetry(payload.seriesIds, previousJob),
        payload.options
      );
    case 'check_authors_audible':
      return launcher.startBatchCheckAuthorsAudible(
        filterIdsForRetry(payload.authorIds, previousJob),
        payload.options
      );
    case 'check_narrators_audible':
      return launcher.startBatchCheckNarratorsAudible(
        filterIdsForRetry(payload.narratorIds, previousJob),
        payload.options
      );
    case 'match_authors':
      return launcher.startBatchMatchAuthors(
        filterIdsForRetry(payload.authorIds, previousJob),
        payload.options
      );
    case 'inbox_scan':
      return launcher.startInboxScanJob({
        ...payload.options,
        hardcoverToken: resolveHardcoverToken(),
      });
    case 'hardcover_sync': {
      if (!ctx.hardcoverSync) {
        throw new Error('Hardcover sync service is unavailable');
      }
      return launcher.startHardcoverSync(payload.userId, ctx.hardcoverSync, payload.options);
    }
    case 'backup':
      return launcher.startBackupJob(payload.options);
    case 'batch_delete':
      return launcher.startBatchDeleteJob(filterIdsForRetry(payload.bookIds, previousJob), {
        ...payload.options,
        actorUserId: ctx.actorUserId ?? payload.options.actorUserId ?? null,
        actorUsername: ctx.actorUsername ?? payload.options.actorUsername ?? null,
      });
    case 'recycle_restore':
      return launcher.startRecycleRestoreJob(
        filterIdsForRetry(payload.bookIds, previousJob),
        ctx.actorUserId || ctx.actorUsername
          ? { userId: ctx.actorUserId ?? null, username: ctx.actorUsername ?? null }
          : payload.actor
      );
    case 'recycle_delete': {
      const bookIds = payload.options.bookIds
        ? filterIdsForRetry(payload.options.bookIds, previousJob)
        : undefined;
      return launcher.startRecycleDeleteJob({
        ...payload.options,
        bookIds,
      });
    }
    case 'prune_missing':
      return launcher.startPruneMissingJob(payload.libraryId);
    case 'detect_silence': {
      const book = ctx.db.select().from(books).where(eq(books.id, payload.bookId)).get();
      if (!book) {
        throw new Error('Book no longer exists');
      }
      const nonPrimaryVersionIds = getNonPrimaryVersionIds(ctx.db, payload.bookId);
      const bookTracks = ctx.db
        .select()
        .from(tracks)
        .where(and(eq(tracks.bookId, payload.bookId), isNull(tracks.missingAt)))
        .orderBy(asc(tracks.trackIndex))
        .all()
        .filter((t) => !t.versionId || !nonPrimaryVersionIds.has(t.versionId));
      const trackInputs: Array<{ absPath: string; durationSec: number }> = [];
      for (const t of bookTracks) {
        const rootDir = getTrackRootDir(ctx.db, ctx.config, t);
        const safePath = resolvePathInsideRoot(rootDir, t.relativePath, { strict: true });
        if (!safePath) {
          throw new Error('Track path is outside the library root');
        }
        trackInputs.push({ absPath: safePath, durationSec: t.durationSec });
      }
      if (trackInputs.length === 0) {
        throw new Error('Book has no audio tracks');
      }
      return launcher.startDetectSilenceJob(book.id, book.title, trackInputs, payload.options);
    }
  }
}

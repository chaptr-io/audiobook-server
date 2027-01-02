import { isRestoreStagingInFlight } from '../backup';
import type { MetadataEmbedder } from '../embedder';
import type { BatchJobKind, BatchJobState } from '../events';
import type { LibraryScanner } from '../scanner';
import type { BatchJobPauseState } from './pause-state';
import { JOB_KIND_WAITING_LABELS, type SyncMutationLockRegistry } from './sync-mutation-locks';
import { isBatchJobExecuting, type JobConflictSpec } from './types';

/**
 * Job kinds that should not run two separate instances concurrently (e.g., when
 * resuming a paused job while a fresh job of the same kind is active).
 */
export const SINGLETON_OR_PAUSABLE_KINDS = new Set<BatchJobKind>([
  'embed',
  'align_ebook',
  'rescan',
  'import_file_metadata',
  'quick_match',
  'refresh_ratings',
  'analyze_loudness',
  'detect_silence',
  'check_file_metadata',
  'check_series_audible',
  'check_authors_audible',
  'check_narrators_audible',
  'match_authors',
  'convert',
  'organize',
  'move_library',
  'import',
  'inbox_scan',
  'inbox_split',
  'inbox_delete',
  'batch_delete',
  'recycle_restore',
  'recycle_delete',
  'prune_missing',
  'merge_authors',
  'merge_narrators',
  'server_sync',
  'backup',
  'backup_restore',
]);

export const FILE_OR_CATALOG_MUTATING_JOB_KINDS = new Set<BatchJobKind>([
  'embed',
  'align_ebook',
  'rescan',
  'import_file_metadata',
  'quick_match',
  'refresh_ratings',
  'analyze_loudness',
  'check_file_metadata',
  'detect_silence',
  'convert',
  'organize',
  'move_library',
  'import',
  'batch_delete',
  'recycle_restore',
  'recycle_delete',
  'prune_missing',
  'merge_authors',
  'merge_narrators',
  'server_sync',
  'backup',
  'backup_restore',
]);

export const INBOX_JOB_KINDS = new Set<BatchJobKind>([
  'import',
  'inbox_scan',
  'inbox_split',
  'inbox_delete',
]);

export interface ActiveBatchJobEntry {
  kind: BatchJobKind;
  promise: Promise<BatchJobState>;
  abortController: AbortController;
  cancelRequested: boolean;
  pauseRequested: boolean;
  enqueue?: (ids: string[], options: unknown) => number;
  conflictSpec?: JobConflictSpec;
  lockOrganizingLibraryIds?: readonly string[];
}

export interface QueuedBatchJobEntry {
  jobId: string;
  kind: BatchJobKind;
  conflictSpec: JobConflictSpec;
  abortController: AbortController;
  runner: (jobId: string, signal: AbortSignal) => Promise<BatchJobState>;
  resolvePromise: (job: BatchJobState) => void;
  enqueue?: (ids: string[], options: unknown) => number;
  getPauseState?: () => BatchJobPauseState;
  onCancelQueued?: () => void;
}

export interface BlockingReasonContext {
  jobs: ReadonlyMap<string, BatchJobState>;
  activeJobs: ReadonlyMap<string, ActiveBatchJobEntry>;
  organizingLibraryIds: ReadonlySet<string>;
  scanner: LibraryScanner | undefined;
  embedder: MetadataEmbedder | undefined;
  syncLocks: SyncMutationLockRegistry;
  hasActiveInboxUpload: () => boolean;
}

export function hasConflictBetweenSpecs(
  kindA: BatchJobKind,
  specA: JobConflictSpec | undefined,
  kindB: BatchJobKind,
  specB: JobConflictSpec | undefined
): boolean {
  if (kindA === kindB && SINGLETON_OR_PAUSABLE_KINDS.has(kindA)) return true;
  if (specA?.conflictingKinds?.includes(kindB)) return true;
  if (specB?.conflictingKinds?.includes(kindA)) return true;
  const locksA = specA?.lockOrganizingLibraryIds ?? [];
  const locksB = specB?.lockOrganizingLibraryIds ?? [];
  if (specA?.requiresNoAnyOrganize && locksB.length > 0) return true;
  if (specB?.requiresNoAnyOrganize && locksA.length > 0) return true;
  if (locksB.length > 0 && specA?.libraryIds?.some((id) => locksB.includes(id))) return true;
  if (locksA.length > 0 && specB?.libraryIds?.some((id) => locksA.includes(id))) return true;
  if (locksA.length > 0 && locksB.some((id) => locksA.includes(id))) return true;
  return false;
}

export function getBlockingReason(
  kind: BatchJobKind,
  spec: JobConflictSpec | undefined,
  earlierQueued: readonly QueuedBatchJobEntry[],
  ctx: BlockingReasonContext
): string | null {
  if (isRestoreStagingInFlight()) {
    return 'Waiting for Restore Backup';
  }

  // 0. Check direct MetadataEmbedder single-book jobs and active synchronous route mutations
  const activeDirectEmbeds = ctx.embedder?.getActiveJobs?.() ?? [];
  if (
    activeDirectEmbeds.length > 0 &&
    (FILE_OR_CATALOG_MUTATING_JOB_KINDS.has(kind) ||
      spec?.conflictingKinds?.includes('embed') ||
      spec?.requiresNoAnyScan ||
      spec?.requiresNoAnyOrganize)
  ) {
    return 'Waiting for Quick Embed Metadata';
  }
  if (INBOX_JOB_KINDS.has(kind) && ctx.hasActiveInboxUpload()) {
    return 'Waiting for Inbox upload';
  }
  if (FILE_OR_CATALOG_MUTATING_JOB_KINDS.has(kind)) {
    const checkLibIdsForSync = new Set<string>([
      ...(spec?.libraryIds ?? []),
      ...(spec?.lockOrganizingLibraryIds ?? []),
    ]);
    if (ctx.syncLocks.hasBlockingNonInboxMutation(checkLibIdsForSync)) {
      return 'Waiting for active file operation';
    }
  }

  // 1. Check currently executing (running/cancelling) jobs symmetrically
  for (const [activeId, activeEntry] of ctx.activeJobs.entries()) {
    const activeJob = ctx.jobs.get(activeId);
    if (!activeJob || !isBatchJobExecuting(activeJob.status)) continue;
    if (hasConflictBetweenSpecs(kind, spec, activeEntry.kind, activeEntry.conflictSpec)) {
      return `Waiting for ${JOB_KIND_WAITING_LABELS[activeEntry.kind]}`;
    }
  }

  // 2. Check active library scans and organizingLibraryIds locks
  if (spec?.requiresNoAnyScan && ctx.scanner?.isRunning?.()) {
    return 'Waiting for Library Scan';
  }
  if (spec?.requiresNoAnyOrganize && ctx.organizingLibraryIds.size > 0) {
    return 'Waiting for Organize Files';
  }
  const checkLibIds = new Set<string>([
    ...(spec?.libraryIds ?? []),
    ...(spec?.lockOrganizingLibraryIds ?? []),
  ]);
  for (const libId of checkLibIds) {
    if (ctx.scanner?.isRunning?.(libId)) {
      return 'Waiting for Library Scan';
    }
    if (ctx.organizingLibraryIds.has(libId)) {
      return 'Waiting for Organize Files';
    }
  }

  // 3. Check earlier queued jobs for FIFO fairness (do not jump ahead of conflicting queued jobs)
  for (const prev of earlierQueued) {
    if (hasConflictBetweenSpecs(kind, spec, prev.kind, prev.conflictSpec)) {
      return `Waiting for ${JOB_KIND_WAITING_LABELS[prev.kind]}`;
    }
  }

  return null;
}

import { generateId } from '../../lib/crypto';
import { isRestoreStagingInFlight } from '../backup';
import type { MetadataEmbedder } from '../embedder';
import type { BatchJobKind, BatchJobState } from '../events';
import type { LibraryScanner } from '../scanner';

export interface SyncMutationScope {
  kind: string;
  bookId?: string | null;
  libraryId?: string | null;
  inbox?: boolean;
}

interface ActiveSyncMutationEntry {
  id: string;
  kind: string;
  bookId: string | null;
  libraryId: string | null;
  inbox: boolean;
}

export const JOB_KIND_WAITING_LABELS: Record<BatchJobKind, string> = {
  embed: 'Quick Embed Metadata',
  quick_match: 'Quick Match',
  rescan: 'Re-Scan',
  match_authors: 'Match Authors',
  merge_authors: 'Merge Duplicate Authors',
  merge_narrators: 'Merge Duplicate Narrators',
  check_series_audible: 'Check Series on Audible',
  check_authors_audible: 'Check Authors on Audible',
  check_narrators_audible: 'Check Narrators on Audible',
  import_file_metadata: 'Import File Metadata',
  check_file_metadata: 'Check File Metadata',
  analyze_loudness: 'Analyze Loudness',
  detect_silence: 'Detect Silence Chapters',
  identify_audio: 'Identify from Audio',
  align_ebook: 'Align Ebook & Audio',
  organize: 'Organize Files',
  move_library: 'Move to Library',
  import: 'Import from Inbox',
  inbox_scan: 'Scan Inbox',
  inbox_split: 'Split Inbox Folder',
  backup: 'Database Backup',
  backup_restore: 'Restore Backup',
  hardcover_sync: 'Sync to Hardcover',
  server_sync: 'Server Sync',
  batch_delete: 'Delete Audiobooks',
  recycle_restore: 'Restore from Recycle Bin',
  recycle_delete: 'Delete from Recycle Bin',
  inbox_delete: 'Delete Inbox Items',
  prune_missing: 'Purge Missing Items',
  convert: 'Merge / Convert Audio',
  refresh_ratings: 'Refresh Ratings',
  scheduled_task: 'Scheduled Task',
};

export interface SyncMutationLockDeps {
  scanner: LibraryScanner;
  embedder: MetadataEmbedder;
  isOrganizingLibrary: (libraryId?: string) => boolean;
  hasRunningJobKind: (kinds: readonly BatchJobKind[]) => BatchJobState | null;
  hasActiveJobKind: (kinds: readonly BatchJobKind[]) => BatchJobState | null;
  onMutationReleased: () => void;
  /** Optional override for backup restore staging state (defaults to backup module check). */
  isRestoreStagingInFlight?: () => boolean;
}

export class SyncMutationLockRegistry {
  private readonly activeSyncMutations = new Map<string, ActiveSyncMutationEntry>();

  constructor(private readonly deps: SyncMutationLockDeps) {}

  hasActiveSyncMutation(libraryId?: string): boolean {
    for (const entry of this.activeSyncMutations.values()) {
      if (entry.inbox) continue;
      if (!libraryId || !entry.libraryId || entry.libraryId === libraryId) {
        return true;
      }
    }
    return false;
  }

  hasActiveBookMutation(bookId: string): boolean {
    for (const entry of this.activeSyncMutations.values()) {
      if (entry.bookId === bookId) return true;
    }
    return false;
  }

  hasActiveInboxUpload(): boolean {
    for (const entry of this.activeSyncMutations.values()) {
      if (entry.inbox) return true;
    }
    return false;
  }

  hasBlockingNonInboxMutation(libraryIds: ReadonlySet<string>): boolean {
    if (this.activeSyncMutations.size === 0) return false;
    for (const entry of this.activeSyncMutations.values()) {
      if (entry.inbox) continue;
      if (libraryIds.size === 0 || !entry.libraryId || libraryIds.has(entry.libraryId)) {
        return true;
      }
    }
    return false;
  }

  tryAcquireSyncMutation(
    scope: SyncMutationScope
  ): { ok: true; release: () => void } | { ok: false; reason: string } {
    const restoreStagingInFlight = this.deps.isRestoreStagingInFlight ?? isRestoreStagingInFlight;
    if (restoreStagingInFlight()) {
      return {
        ok: false,
        reason: 'A backup restore is in progress. Please wait until it finishes.',
      };
    }

    if (scope.inbox) {
      const activeInboxJob = this.deps.hasRunningJobKind([
        'import',
        'inbox_scan',
        'inbox_split',
        'inbox_delete',
      ]);
      if (activeInboxJob) {
        return {
          ok: false,
          reason: `Cannot modify inbox while "${JOB_KIND_WAITING_LABELS[activeInboxJob.kind]}" is running.`,
        };
      }
      for (const existing of this.activeSyncMutations.values()) {
        if (!existing.inbox) continue;
        if (scope.kind === 'inbox_upload' && existing.kind === 'inbox_upload') continue;
        return {
          ok: false,
          reason: `Cannot modify inbox while another inbox operation (${existing.kind}) is running.`,
        };
      }
    } else {
      const libId = scope.libraryId ?? undefined;
      if (this.deps.scanner?.isRunning?.(libId)) {
        return {
          ok: false,
          reason: 'Cannot modify book files while a library scan is running.',
        };
      }
      if (this.deps.isOrganizingLibrary(libId)) {
        return {
          ok: false,
          reason: 'Cannot modify book files while an organize/move job is running.',
        };
      }
      const runningConflict = this.deps.hasRunningJobKind([
        'backup',
        'backup_restore',
        'organize',
        'move_library',
        'convert',
        'batch_delete',
        'recycle_restore',
        'recycle_delete',
        'prune_missing',
        'embed',
        'align_ebook',
        'server_sync',
        'rescan',
      ]);
      if (runningConflict) {
        return {
          ok: false,
          reason: `Cannot modify book files while "${JOB_KIND_WAITING_LABELS[runningConflict.kind]}" is running.`,
        };
      }
      const activeEmbeds = this.deps.embedder?.getActiveJobs?.() ?? [];
      if (
        activeEmbeds.length > 0 &&
        (!scope.bookId || activeEmbeds.some((j) => j.bookId === scope.bookId))
      ) {
        return {
          ok: false,
          reason: 'Cannot modify book files while metadata embedding is running.',
        };
      }

      for (const existing of this.activeSyncMutations.values()) {
        if (existing.inbox) continue;
        if (scope.bookId && existing.bookId && existing.bookId === scope.bookId) {
          return {
            ok: false,
            reason: `Another operation (${existing.kind}) is already running on this book.`,
          };
        }
        if (
          !scope.bookId &&
          (!scope.libraryId || !existing.libraryId || existing.libraryId === scope.libraryId)
        ) {
          return {
            ok: false,
            reason: `Another file operation (${existing.kind}) is currently running.`,
          };
        }
        if (
          scope.bookId &&
          !existing.bookId &&
          (!existing.libraryId || !scope.libraryId || existing.libraryId === scope.libraryId)
        ) {
          return {
            ok: false,
            reason: `Another library file operation (${existing.kind}) is currently running.`,
          };
        }
      }
    }

    const id = generateId();
    this.activeSyncMutations.set(id, {
      id,
      kind: scope.kind,
      bookId: scope.bookId ?? null,
      libraryId: scope.libraryId ?? null,
      inbox: Boolean(scope.inbox),
    });

    let released = false;
    return {
      ok: true,
      release: () => {
        if (released) return;
        released = true;
        this.activeSyncMutations.delete(id);
        this.deps.onMutationReleased();
      },
    };
  }

  hasScanConflictingJob(libraryId?: string): boolean {
    const activeEmbeds = this.deps.embedder?.getActiveJobs?.() ?? [];
    const restoreStagingInFlight = this.deps.isRestoreStagingInFlight ?? isRestoreStagingInFlight;
    return (
      this.deps.isOrganizingLibrary(libraryId) ||
      restoreStagingInFlight() ||
      activeEmbeds.length > 0 ||
      this.hasActiveSyncMutation(libraryId) ||
      Boolean(
        this.deps.hasActiveJobKind([
          'backup',
          'backup_restore',
          'embed',
          'rescan',
          'recycle_restore',
          'recycle_delete',
          'prune_missing',
          'batch_delete',
          'convert',
          'organize',
          'move_library',
          'quick_match',
          'import_file_metadata',
          'analyze_loudness',
          'check_file_metadata',
          'detect_silence',
          'merge_authors',
          'merge_narrators',
          'align_ebook',
          'server_sync',
        ])
      )
    );
  }
}

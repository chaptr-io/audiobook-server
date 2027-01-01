import { describe, expect, test } from 'bun:test';
import type { MetadataEmbedder } from '../src/services/embedder';
import type { BatchJobKind, BatchJobState } from '../src/services/events';
import {
  SyncMutationLockRegistry,
  type SyncMutationScope,
} from '../src/services/batch/sync-mutation-locks';
import type { LibraryScanner } from '../src/services/scanner';
import { assertModelHolds } from './helpers/property-checker';

/**
 * Exhaustive state-machine verification of `SyncMutationLockRegistry`
 * (server/src/services/batch/sync-mutation-locks.ts).
 *
 * Explores every reachable combination of held lock scopes (concurrent inbox
 * uploads, exclusive inbox mutations, per-book locks, library-wide locks,
 * global locks) and external blockers (restore staging, scan, organize,
 * running batch jobs, active embedder) against the real production class.
 */
describe('SyncMutationLockRegistry property model', () => {
  type LockSlot =
    | 'inbox_upload'
    | 'inbox_mut'
    | 'book1_lib1'
    | 'book2_lib1'
    | 'lib1_wide'
    | 'global_wide';

  type ExternalBlocker =
    | 'none'
    | 'restore_staging'
    | 'scan_lib1'
    | 'organize_lib1'
    | 'job_inbox_scan'
    | 'job_backup'
    | 'embed_book1';

  const MAX_CONCURRENT_UPLOADS = 2;

  const SCOPES: Record<LockSlot, SyncMutationScope> = {
    inbox_upload: { kind: 'inbox_upload', inbox: true },
    inbox_mut: { kind: 'inbox_rename', inbox: true },
    book1_lib1: { kind: 'edit_book', bookId: 'book1', libraryId: 'lib1' },
    book2_lib1: { kind: 'edit_book', bookId: 'book2', libraryId: 'lib1' },
    lib1_wide: { kind: 'lib_maint', libraryId: 'lib1' },
    global_wide: { kind: 'global_maint' },
  };

  interface QuerySnapshot {
    activeLib1: boolean;
    activeLib2: boolean;
    activeBook1: boolean;
    activeBook2: boolean;
    activeInboxUpload: boolean;
    blockingNonInboxLib1: boolean;
    blockingNonInboxLib2: boolean;
    scanConflictLib1: boolean;
  }

  interface LockModelState extends Record<string, unknown> {
    blocker: ExternalBlocker;
    inboxUploadCount: number;
    inboxMut: boolean;
    book1: boolean;
    book2: boolean;
    lib1Wide: boolean;
    globalWide: boolean;
    queries: QuerySnapshot;
  }

  function makeFakeJob(kind: BatchJobKind): BatchJobState {
    return {
      jobId: `job-${kind}`,
      kind,
      status: 'running',
    } as unknown as BatchJobState;
  }

  function buildRegistry(blocker: ExternalBlocker, onMutationReleased: () => void) {
    const runningJobKind: BatchJobKind | null =
      blocker === 'job_inbox_scan' ? 'inbox_scan' : blocker === 'job_backup' ? 'backup' : null;

    const scanner = {
      isRunning: (libId?: string) => blocker === 'scan_lib1' && (!libId || libId === 'lib1'),
    } as unknown as LibraryScanner;

    const embedder = {
      getActiveJobs: () => (blocker === 'embed_book1' ? [{ bookId: 'book1' }] : []),
    } as unknown as MetadataEmbedder;

    return new SyncMutationLockRegistry({
      scanner,
      embedder,
      isOrganizingLibrary: (libId?: string) =>
        blocker === 'organize_lib1' && (!libId || libId === 'lib1'),
      hasRunningJobKind: (kinds) =>
        runningJobKind && kinds.includes(runningJobKind) ? makeFakeJob(runningJobKind) : null,
      hasActiveJobKind: (kinds) =>
        runningJobKind && kinds.includes(runningJobKind) ? makeFakeJob(runningJobKind) : null,
      onMutationReleased,
      isRestoreStagingInFlight: () => blocker === 'restore_staging',
    });
  }

  function readQueries(registry: SyncMutationLockRegistry): QuerySnapshot {
    return {
      activeLib1: registry.hasActiveSyncMutation('lib1'),
      activeLib2: registry.hasActiveSyncMutation('lib2'),
      activeBook1: registry.hasActiveBookMutation('book1'),
      activeBook2: registry.hasActiveBookMutation('book2'),
      activeInboxUpload: registry.hasActiveInboxUpload(),
      blockingNonInboxLib1: registry.hasBlockingNonInboxMutation(new Set(['lib1'])),
      blockingNonInboxLib2: registry.hasBlockingNonInboxMutation(new Set(['lib2'])),
      scanConflictLib1: registry.hasScanConflictingJob('lib1'),
    };
  }

  /**
   * Reconstructs a real `SyncMutationLockRegistry` holding the exact locks in `state`,
   * temporarily bypassing external blockers during replay so states where an external
   * blocker starts after a lock is held can also be faithfully represented.
   */
  function replayRegistry(state: LockModelState) {
    let activeBlocker: ExternalBlocker = 'none';
    let releaseNotifications = 0;

    const registry = new SyncMutationLockRegistry({
      scanner: {
        isRunning: (libId?: string) =>
          activeBlocker === 'scan_lib1' && (!libId || libId === 'lib1'),
      } as unknown as LibraryScanner,
      embedder: {
        getActiveJobs: () => (activeBlocker === 'embed_book1' ? [{ bookId: 'book1' }] : []),
      } as unknown as MetadataEmbedder,
      isOrganizingLibrary: (libId?: string) =>
        activeBlocker === 'organize_lib1' && (!libId || libId === 'lib1'),
      hasRunningJobKind: (kinds) => {
        const k: BatchJobKind | null =
          activeBlocker === 'job_inbox_scan'
            ? 'inbox_scan'
            : activeBlocker === 'job_backup'
              ? 'backup'
              : null;
        return k && kinds.includes(k) ? makeFakeJob(k) : null;
      },
      hasActiveJobKind: (kinds) => {
        const k: BatchJobKind | null =
          activeBlocker === 'job_inbox_scan'
            ? 'inbox_scan'
            : activeBlocker === 'job_backup'
              ? 'backup'
              : null;
        return k && kinds.includes(k) ? makeFakeJob(k) : null;
      },
      onMutationReleased: () => {
        releaseNotifications++;
      },
      isRestoreStagingInFlight: () => activeBlocker === 'restore_staging',
    });

    const handles: Record<LockSlot, Array<() => void>> = {
      inbox_upload: [],
      inbox_mut: [],
      book1_lib1: [],
      book2_lib1: [],
      lib1_wide: [],
      global_wide: [],
    };

    const mustAcquire = (slot: LockSlot) => {
      const res = registry.tryAcquireSyncMutation(SCOPES[slot]);
      if (!res.ok) {
        throw new Error(`Replay failed to acquire ${slot}: ${res.reason}`);
      }
      handles[slot].push(res.release);
    };

    for (let i = 0; i < state.inboxUploadCount; i++) mustAcquire('inbox_upload');
    if (state.inboxMut) mustAcquire('inbox_mut');
    if (state.book1) mustAcquire('book1_lib1');
    if (state.book2) mustAcquire('book2_lib1');
    if (state.lib1Wide) mustAcquire('lib1_wide');
    if (state.globalWide) mustAcquire('global_wide');

    activeBlocker = state.blocker;
    return {
      registry,
      handles,
      getReleaseNotifications: () => releaseNotifications,
    };
  }

  /** Specification predicate: should `tryAcquireSyncMutation(SCOPES[slot])` succeed? */
  function canAcquire(state: LockModelState, slot: LockSlot): boolean {
    if (state.blocker === 'restore_staging') return false;

    if (slot === 'inbox_upload') {
      if (state.inboxUploadCount >= MAX_CONCURRENT_UPLOADS) return false;
      if (state.blocker === 'job_inbox_scan') return false;
      if (state.inboxMut) return false;
      return true;
    }

    if (slot === 'inbox_mut') {
      if (state.blocker === 'job_inbox_scan') return false;
      if (state.inboxMut || state.inboxUploadCount > 0) return false;
      return true;
    }

    // Non-inbox slots
    if (state.blocker === 'job_backup') return false;
    const isLib1OrGlobal =
      slot === 'book1_lib1' ||
      slot === 'book2_lib1' ||
      slot === 'lib1_wide' ||
      slot === 'global_wide';
    if (isLib1OrGlobal && (state.blocker === 'scan_lib1' || state.blocker === 'organize_lib1')) {
      return false;
    }

    if (state.blocker === 'embed_book1') {
      if (slot === 'book1_lib1' || slot === 'lib1_wide' || slot === 'global_wide') return false;
    }

    if (slot === 'book1_lib1') {
      return !state.book1 && !state.lib1Wide && !state.globalWide;
    }
    if (slot === 'book2_lib1') {
      return !state.book2 && !state.lib1Wide && !state.globalWide;
    }
    if (slot === 'lib1_wide') {
      return !state.book1 && !state.book2 && !state.lib1Wide && !state.globalWide;
    }
    // global_wide
    return !state.book1 && !state.book2 && !state.lib1Wide && !state.globalWide;
  }

  function hasSlot(state: LockModelState, slot: LockSlot): boolean {
    switch (slot) {
      case 'inbox_upload':
        return state.inboxUploadCount > 0;
      case 'inbox_mut':
        return state.inboxMut;
      case 'book1_lib1':
        return state.book1;
      case 'book2_lib1':
        return state.book2;
      case 'lib1_wide':
        return state.lib1Wide;
      case 'global_wide':
        return state.globalWide;
    }
  }

  const ALL_SLOTS: readonly LockSlot[] = [
    'inbox_upload',
    'inbox_mut',
    'book1_lib1',
    'book2_lib1',
    'lib1_wide',
    'global_wide',
  ];

  const ALL_BLOCKERS: readonly ExternalBlocker[] = [
    'none',
    'restore_staging',
    'scan_lib1',
    'organize_lib1',
    'job_inbox_scan',
    'job_backup',
    'embed_book1',
  ];

  test('mutual exclusion, idempotent release, query agreement, and liveness hold exhaustively', () => {
    const initRegistry = buildRegistry('none', () => {});
    const report = assertModelHolds<LockModelState>({
      name: 'SyncMutationLockRegistry (6 scopes × 7 external blockers)',
      init: () => ({
        blocker: 'none',
        inboxUploadCount: 0,
        inboxMut: false,
        book1: false,
        book2: false,
        lib1Wide: false,
        globalWide: false,
        queries: readQueries(initRegistry),
      }),
      refuses: 'unchanged',
      assumptions: [
        'Concurrent inbox_upload locks capped at 2 for finite state-space exploration',
        'Single active external blocker enum covers restore_staging, scan_lib1, organize_lib1, job_inbox_scan, job_backup, and embed_book1',
      ],
      actions: [
        {
          name: 'acquire',
          params: ALL_SLOTS,
          pre: (s, slot: LockSlot) => canAcquire(s, slot),
          apply: (s, slot: LockSlot) => {
            if (slot === 'inbox_upload' && s.inboxUploadCount >= MAX_CONCURRENT_UPLOADS) {
              return s;
            }
            const { registry } = replayRegistry(s);
            const result = registry.tryAcquireSyncMutation(SCOPES[slot]);
            if (!result.ok) {
              return s;
            }
            return {
              ...s,
              inboxUploadCount:
                slot === 'inbox_upload' ? s.inboxUploadCount + 1 : s.inboxUploadCount,
              inboxMut: slot === 'inbox_mut' ? true : s.inboxMut,
              book1: slot === 'book1_lib1' ? true : s.book1,
              book2: slot === 'book2_lib1' ? true : s.book2,
              lib1Wide: slot === 'lib1_wide' ? true : s.lib1Wide,
              globalWide: slot === 'global_wide' ? true : s.globalWide,
              queries: readQueries(registry),
            };
          },
          pinnedWaiver: 'composite lock + query snapshot verified by invariants and postconditions',
          post: [
            {
              name: 'acquiring a lock marks that slot held',
              check: (before, after, slot: LockSlot) => {
                if (slot === 'inbox_upload') {
                  return after.inboxUploadCount === before.inboxUploadCount + 1;
                }
                return hasSlot(after, slot);
              },
            },
          ],
        },
        {
          name: 'release',
          params: ALL_SLOTS,
          pre: (s, slot: LockSlot) => hasSlot(s, slot),
          apply: (s, slot: LockSlot) => {
            if (!hasSlot(s, slot)) return s;
            const { registry, handles, getReleaseNotifications } = replayRegistry(s);
            const releaseFn = handles[slot][0]!;
            // Exercise idempotent double-release: second call must be a no-op
            releaseFn();
            releaseFn();
            if (getReleaseNotifications() !== 1) {
              throw new Error(
                `Expected onMutationReleased to fire once on double-release, got ${getReleaseNotifications()}`
              );
            }
            return {
              ...s,
              inboxUploadCount:
                slot === 'inbox_upload' ? s.inboxUploadCount - 1 : s.inboxUploadCount,
              inboxMut: slot === 'inbox_mut' ? false : s.inboxMut,
              book1: slot === 'book1_lib1' ? false : s.book1,
              book2: slot === 'book2_lib1' ? false : s.book2,
              lib1Wide: slot === 'lib1_wide' ? false : s.lib1Wide,
              globalWide: slot === 'global_wide' ? false : s.globalWide,
              queries: readQueries(registry),
            };
          },
          pinnedWaiver: 'composite lock + query snapshot verified by invariants and postconditions',
          post: [
            {
              name: 'releasing a lock clears only that slot',
              check: (before, after, slot: LockSlot) => {
                if (slot === 'inbox_upload') {
                  return after.inboxUploadCount === before.inboxUploadCount - 1;
                }
                return !hasSlot(after, slot);
              },
            },
          ],
        },
        {
          name: 'setBlocker',
          params: ALL_BLOCKERS,
          pre: (s, next: ExternalBlocker) => s.blocker !== next,
          apply: (s, next: ExternalBlocker) => {
            if (s.blocker === next) return s;
            const nextState: LockModelState = { ...s, blocker: next };
            const { registry } = replayRegistry(nextState);
            return { ...nextState, queries: readQueries(registry) };
          },
          pinnedWaiver: 'composite lock + query snapshot verified by invariants and postconditions',
          post: [
            {
              name: 'switching external blocker updates blocker without dropping held locks',
              check: (before, after, next: ExternalBlocker) =>
                after.blocker === next &&
                after.inboxUploadCount === before.inboxUploadCount &&
                after.inboxMut === before.inboxMut &&
                after.book1 === before.book1 &&
                after.book2 === before.book2 &&
                after.lib1Wide === before.lib1Wide &&
                after.globalWide === before.globalWide,
            },
          ],
        },
      ],
      invariants: [
        {
          name: 'exclusive inbox mutation never coexists with inbox uploads',
          check: (s) => !(s.inboxMut && s.inboxUploadCount > 0),
        },
        {
          name: 'library-wide or global lock never coexists with conflicting non-inbox locks',
          check: (s) => {
            if (s.globalWide && (s.lib1Wide || s.book1 || s.book2)) return false;
            if (s.lib1Wide && (s.book1 || s.book2)) return false;
            return true;
          },
        },
        {
          name: 'hasActiveSyncMutation agrees with non-inbox held locks per library',
          check: (s) => {
            const expectedLib1 = s.book1 || s.book2 || s.lib1Wide || s.globalWide;
            const expectedLib2 = s.globalWide;
            return s.queries.activeLib1 === expectedLib1 && s.queries.activeLib2 === expectedLib2;
          },
        },
        {
          name: 'hasActiveBookMutation agrees with per-book held locks',
          check: (s) => s.queries.activeBook1 === s.book1 && s.queries.activeBook2 === s.book2,
        },
        {
          name: 'hasActiveInboxUpload agrees with any inbox lock',
          check: (s) => s.queries.activeInboxUpload === (s.inboxUploadCount > 0 || s.inboxMut),
        },
        {
          name: 'hasBlockingNonInboxMutation agrees with non-inbox locks for target libraries',
          check: (s) => {
            const expectedLib1 = s.book1 || s.book2 || s.lib1Wide || s.globalWide;
            const expectedLib2 = s.globalWide;
            return (
              s.queries.blockingNonInboxLib1 === expectedLib1 &&
              s.queries.blockingNonInboxLib2 === expectedLib2
            );
          },
        },
        {
          name: 'hasScanConflictingJob agrees with blockers and non-inbox locks',
          check: (s) => {
            const expected =
              s.blocker === 'organize_lib1' ||
              s.blocker === 'restore_staging' ||
              s.blocker === 'embed_book1' ||
              s.blocker === 'job_backup' ||
              s.book1 ||
              s.book2 ||
              s.lib1Wide ||
              s.globalWide;
            return s.queries.scanConflictLib1 === expected;
          },
        },
      ],
      liveness: [
        {
          name: 'any locked or blocked state can eventually return to completely idle',
          from: (s) =>
            s.blocker !== 'none' ||
            s.inboxUploadCount > 0 ||
            s.inboxMut ||
            s.book1 ||
            s.book2 ||
            s.lib1Wide ||
            s.globalWide,
          to: (s) =>
            s.blocker === 'none' &&
            s.inboxUploadCount === 0 &&
            !s.inboxMut &&
            !s.book1 &&
            !s.book2 &&
            !s.lib1Wide &&
            !s.globalWide,
          fairness: 'strong',
        },
      ],
    });

    expect(report.level).toBe('exhaustive');
    expect(report.statesVisited).toBeGreaterThan(50);
  });
});

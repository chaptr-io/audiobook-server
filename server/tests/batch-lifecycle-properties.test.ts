import { describe, expect, test } from 'bun:test';
import {
  type BatchJobStatus,
  type CancelJobDecision,
  evaluateCancelJob,
  evaluatePauseJob,
  evaluateResumeJob,
  isEffectivePauseRequested,
  type PauseJobDecision,
  type ResumeJobDecision,
} from '../src/services/batch/lifecycle';
import { assertModelHolds } from './helpers/property-checker';

/**
 * Exhaustive state-machine verification of batch job lifecycle transitions
 * (server/src/services/batch/lifecycle.ts & batch-jobs.ts).
 *
 * Verifies every reachable interleaving of queued -> running -> pausing/paused ->
 * resumed / cancelling -> terminal states for both pausable and non-pausable
 * batch jobs, including cancel-over-pause precedence, corrupted/empty pause
 * state recovery, terminal permanence, and liveness (no stuck transitional states).
 */
describe('BatchJob lifecycle property model', () => {
  type PauseStateKind = 'none' | 'non_empty' | 'empty';

  interface LifecycleModelState extends Record<string, unknown> {
    status: BatchJobStatus;
    inQueue: boolean;
    hasActiveEntry: boolean;
    cancelRequested: boolean;
    pauseRequested: boolean;
    pauseState: PauseStateKind;
  }

  const TERMINAL_STATUSES: ReadonlySet<BatchJobStatus> = new Set([
    'completed',
    'failed',
    'cancelled',
  ]);

  function isTerminal(status: BatchJobStatus): boolean {
    return TERMINAL_STATUSES.has(status);
  }

  function runLifecycleModel(pausable: boolean) {
    const sawCancel = new Set<CancelJobDecision>();
    const sawPause = new Set<PauseJobDecision>();
    const sawResume = new Set<ResumeJobDecision>();

    const report = assertModelHolds<LifecycleModelState>({
      name: `BatchJob lifecycle (pausable=${pausable})`,
      init: () => ({
        status: 'queued',
        inQueue: true,
        hasActiveEntry: false,
        cancelRequested: false,
        pauseRequested: false,
        pauseState: 'none',
      }),
      refuses: 'unchanged',
      assumptions: [
        `Single batch job starting queued (pausable=${pausable})`,
        'Models pause/cancel/resume races, worker boundaries, completion/failure, and corrupted/empty pause snapshots',
      ],
      actions: [
        {
          name: 'startRunning',
          pre: (s) => s.status === 'queued' && s.inQueue,
          apply: (s) => {
            if (s.status !== 'queued' || !s.inQueue) return s;
            return {
              status: 'running',
              inQueue: false,
              hasActiveEntry: true,
              cancelRequested: false,
              pauseRequested: false,
              pauseState: 'none',
            };
          },
          pinnedWaiver: 'composite lifecycle state verified by invariants and postconditions',
          post: [
            {
              name: 'dequeuing transitions queued job to running with active entry',
              check: (_before, after) =>
                after.status === 'running' && !after.inQueue && after.hasActiveEntry,
            },
          ],
        },
        {
          name: 'cancel',
          pre: () => true,
          apply: (s) => {
            const decision = evaluateCancelJob({
              status: s.status,
              inQueue: s.inQueue,
              hasActiveEntry: s.hasActiveEntry,
              cancelRequested: s.cancelRequested,
            });
            sawCancel.add(decision);

            if (decision === 'cancel_queued' || decision === 'cancel_paused') {
              return {
                status: 'cancelled',
                inQueue: false,
                hasActiveEntry: false,
                cancelRequested: false,
                pauseRequested: false,
                pauseState: 'none',
              };
            }
            if (decision === 'request_cancel') {
              return {
                ...s,
                status: s.status === 'running' || s.status === 'pausing' ? 'cancelling' : s.status,
                cancelRequested: true,
                pauseRequested: false,
              };
            }
            return s;
          },
          pinnedWaiver: 'composite lifecycle state verified by invariants and postconditions',
          post: [
            {
              name: 'cancel on terminal state never changes status',
              check: (before, after) =>
                !isTerminal(before.status) || after.status === before.status,
            },
            {
              name: 'cancel clears pauseRequested and supersedes pausing',
              check: (before, after) => {
                if (before.status === 'pausing') {
                  return (
                    after.status === 'cancelling' && after.cancelRequested && !after.pauseRequested
                  );
                }
                return true;
              },
            },
          ],
        },
        {
          name: 'pause',
          pre: () => true,
          apply: (s) => {
            const decision = evaluatePauseJob({
              status: s.status,
              pausable,
              inQueue: s.inQueue,
              hasQueuedPauseState: pausable,
              hasActiveEntry: s.hasActiveEntry,
              cancelRequested: s.cancelRequested,
              pauseRequested: s.pauseRequested,
            });
            sawPause.add(decision);

            if (decision === 'pause_queued') {
              return {
                status: 'paused',
                inQueue: false,
                hasActiveEntry: false,
                cancelRequested: false,
                pauseRequested: false,
                pauseState: 'non_empty',
              };
            }
            if (decision === 'request_pause') {
              return {
                ...s,
                status: s.status === 'running' ? 'pausing' : s.status,
                pauseRequested: true,
              };
            }
            return s;
          },
          pinnedWaiver: 'composite lifecycle state verified by invariants and postconditions',
          post: [
            {
              name: 'pause never succeeds on non-pausable, cancelling, or terminal jobs',
              check: (before, after) => {
                if (
                  !pausable ||
                  before.cancelRequested ||
                  before.status === 'cancelling' ||
                  isTerminal(before.status)
                ) {
                  return after.status === before.status && !after.pauseRequested;
                }
                return true;
              },
            },
          ],
        },
        {
          name: 'hitBoundary',
          params: ['non_empty', 'empty'] as const,
          pre: (s) => s.hasActiveEntry && (s.cancelRequested || s.pauseRequested),
          apply: (s, remaining: 'non_empty' | 'empty') => {
            if (!s.hasActiveEntry || (!s.cancelRequested && !s.pauseRequested)) return s;
            if (s.cancelRequested) {
              return {
                status: 'cancelled',
                inQueue: false,
                hasActiveEntry: false,
                cancelRequested: false,
                pauseRequested: false,
                pauseState: 'none',
              };
            }
            if (isEffectivePauseRequested(s)) {
              return {
                status: 'paused',
                inQueue: false,
                hasActiveEntry: false,
                cancelRequested: false,
                pauseRequested: false,
                pauseState: remaining,
              };
            }
            return s;
          },
          pinnedWaiver: 'composite lifecycle state verified by invariants and postconditions',
          post: [
            {
              name: 'cancelRequested always settles to cancelled at boundary (never paused)',
              check: (before, after) =>
                !before.cancelRequested || (after.status === 'cancelled' && !after.hasActiveEntry),
            },
            {
              name: 'effective pause settles to paused with persisted pauseState',
              check: (before, after, remaining: 'non_empty' | 'empty') =>
                before.cancelRequested ||
                (after.status === 'paused' &&
                  !after.hasActiveEntry &&
                  after.pauseState === remaining),
            },
          ],
        },
        ...(pausable
          ? [
              {
                name: 'corruptPauseState',
                pre: (s: LifecycleModelState) => s.status === 'paused' && s.pauseState !== 'none',
                apply: (s: LifecycleModelState) => {
                  if (s.status !== 'paused' || s.pauseState === 'none') return s;
                  return { ...s, pauseState: 'none' as PauseStateKind };
                },
                pinnedWaiver: 'models missing/corrupted persisted pause state for resume recovery',
                post: [
                  {
                    name: 'corrupting pause state clears only pauseState while staying paused',
                    check: (_before: LifecycleModelState, after: LifecycleModelState) =>
                      after.status === 'paused' && after.pauseState === 'none',
                  },
                ],
              },
            ]
          : []),
        {
          name: 'resume',
          pre: () => true,
          apply: (s) => {
            const decision = evaluateResumeJob({
              status: s.status,
              hasPauseState: s.pauseState !== 'none',
              pauseStateRemainingCount: s.pauseState === 'non_empty' ? 1 : 0,
            });
            sawResume.add(decision);

            if (decision === 'fail_missing_pause_state') {
              return {
                status: 'failed',
                inQueue: false,
                hasActiveEntry: false,
                cancelRequested: false,
                pauseRequested: false,
                pauseState: 'none',
              };
            }
            if (decision === 'complete_empty_pause_state') {
              return {
                status: 'completed',
                inQueue: false,
                hasActiveEntry: false,
                cancelRequested: false,
                pauseRequested: false,
                pauseState: 'none',
              };
            }
            if (decision === 'dispatch_resume') {
              return {
                status: 'queued',
                inQueue: true,
                hasActiveEntry: false,
                cancelRequested: false,
                pauseRequested: false,
                pauseState: 'none',
              };
            }
            return s;
          },
          pinnedWaiver: 'composite lifecycle state verified by invariants and postconditions',
          post: [
            {
              name: 'resume never mutates non-paused jobs',
              check: (before, after) =>
                before.status === 'paused' || after.status === before.status,
            },
          ],
        },
        {
          name: 'finishWork',
          pre: (s) => s.hasActiveEntry,
          apply: (s) => {
            if (!s.hasActiveEntry) return s;
            return {
              status: s.cancelRequested ? 'cancelled' : 'completed',
              inQueue: false,
              hasActiveEntry: false,
              cancelRequested: false,
              pauseRequested: false,
              pauseState: 'none',
            };
          },
          pinnedWaiver: 'worker completion clears active entry and settles to terminal status',
          post: [
            {
              name: 'finishing work settles cleanly to completed or cancelled',
              check: (before, after) =>
                !after.hasActiveEntry &&
                after.status === (before.cancelRequested ? 'cancelled' : 'completed'),
            },
          ],
        },
        {
          name: 'failWork',
          pre: (s) => s.hasActiveEntry,
          apply: (s) => {
            if (!s.hasActiveEntry) return s;
            return {
              status: 'failed',
              inQueue: false,
              hasActiveEntry: false,
              cancelRequested: false,
              pauseRequested: false,
              pauseState: 'none',
            };
          },
          pinnedWaiver: 'worker failure clears active entry and settles to failed',
          post: [
            {
              name: 'failing work clears active entry and marks status failed',
              check: (_before, after) => !after.hasActiveEntry && after.status === 'failed',
            },
          ],
        },
      ],
      invariants: [
        {
          name: 'non-pausable job never enters pausing or paused',
          check: (s) => pausable || (s.status !== 'pausing' && s.status !== 'paused'),
        },
        {
          name: 'cancel always takes precedence over pause',
          check: (s) => !s.cancelRequested || !isEffectivePauseRequested(s),
        },
        {
          name: 'inQueue holds iff status is queued',
          check: (s) => s.inQueue === (s.status === 'queued'),
        },
        {
          name: 'hasActiveEntry holds iff status is executing (running/pausing/cancelling)',
          check: (s) =>
            s.hasActiveEntry ===
            (s.status === 'running' || s.status === 'pausing' || s.status === 'cancelling'),
        },
        {
          name: 'pauseState is only retained while paused',
          check: (s) => s.status === 'paused' || s.pauseState === 'none',
        },
        {
          name: 'terminal states never retain control flags, queue membership, or active entries',
          check: (s) =>
            !isTerminal(s.status) ||
            (!s.inQueue &&
              !s.hasActiveEntry &&
              !s.cancelRequested &&
              !s.pauseRequested &&
              s.pauseState === 'none'),
        },
      ],
      liveness: [
        {
          name: 'every non-terminal state can always reach a terminal state (no stuck states)',
          from: (s) => !isTerminal(s.status),
          to: (s) => isTerminal(s.status),
          fairness: 'strong',
        },
      ],
    });

    expect(report.level).toBe('exhaustive');
    return { report, sawCancel, sawPause, sawResume };
  }

  test('pausable job lifecycle verifies all cancel/pause/resume decisions exhaustively', () => {
    const { report, sawCancel, sawPause, sawResume } = runLifecycleModel(true);
    expect(report.statesVisited).toBeGreaterThan(8);
    expect(sawCancel).toEqual(
      new Set([
        'cancel_queued',
        'cancel_paused',
        'request_cancel',
        'await_existing_cancel',
        'not_running',
      ])
    );
    expect(sawPause).toEqual(
      new Set([
        'pause_queued',
        'already_paused',
        'request_pause',
        'await_existing_pause',
        'not_running',
      ])
    );
    expect(sawResume).toEqual(
      new Set([
        'not_paused',
        'fail_missing_pause_state',
        'complete_empty_pause_state',
        'dispatch_resume',
      ])
    );
  });

  test('non-pausable job lifecycle rejects pause in every state and settles cleanly', () => {
    const { report, sawPause } = runLifecycleModel(false);
    expect(report.statesVisited).toBeGreaterThan(4);
    expect(sawPause).toEqual(new Set(['not_pausable']));
  });
});

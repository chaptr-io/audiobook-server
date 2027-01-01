import type { BatchJobState } from '../events';

export type BatchJobStatus = BatchJobState['status'];

export interface CancelJobDecisionInput {
  status: BatchJobStatus;
  inQueue: boolean;
  hasActiveEntry: boolean;
  cancelRequested: boolean;
}

export type CancelJobDecision =
  | 'cancel_queued'
  | 'cancel_paused'
  | 'request_cancel'
  | 'await_existing_cancel'
  | 'not_running';

export interface PauseJobDecisionInput {
  status: BatchJobStatus;
  pausable: boolean;
  inQueue: boolean;
  hasQueuedPauseState: boolean;
  hasActiveEntry: boolean;
  cancelRequested: boolean;
  pauseRequested: boolean;
}

export type PauseJobDecision =
  | 'not_pausable'
  | 'pause_queued'
  | 'already_paused'
  | 'request_pause'
  | 'await_existing_pause'
  | 'not_running';

export interface ResumeJobDecisionInput {
  status: BatchJobStatus;
  hasPauseState: boolean;
  pauseStateRemainingCount: number;
}

export type ResumeJobDecision =
  | 'not_paused'
  | 'fail_missing_pause_state'
  | 'complete_empty_pause_state'
  | 'dispatch_resume';

/**
 * Pure decision function for `BatchJobManager.cancelJob`.
 * Enforces queued/paused immediate cancellation and active-job cancellation idempotency.
 */
export function evaluateCancelJob(input: CancelJobDecisionInput): CancelJobDecision {
  if (input.inQueue) {
    return 'cancel_queued';
  }
  if (!input.hasActiveEntry) {
    return input.status === 'paused' ? 'cancel_paused' : 'not_running';
  }
  return input.cancelRequested ? 'await_existing_cancel' : 'request_cancel';
}

/**
 * Pure decision function for `BatchJobManager.pauseJob`.
 * Enforces pausability, queued-pause eligibility, cancel-over-pause precedence,
 * and active-job pause idempotency.
 */
export function evaluatePauseJob(input: PauseJobDecisionInput): PauseJobDecision {
  if (!input.pausable) {
    return 'not_pausable';
  }
  if (input.inQueue) {
    return input.hasQueuedPauseState ? 'pause_queued' : 'not_pausable';
  }
  if (!input.hasActiveEntry) {
    return input.status === 'paused' ? 'already_paused' : 'not_running';
  }
  if (input.cancelRequested || input.status === 'cancelling') {
    return 'not_running';
  }
  return input.pauseRequested ? 'await_existing_pause' : 'request_pause';
}

/**
 * Pure decision function for `BatchJobManager.resumeJob`.
 * Distinguishes non-paused jobs, missing/corrupted pause snapshots, empty remaining
 * queues (immediate completion), and normal resume dispatch.
 */
export function evaluateResumeJob(input: ResumeJobDecisionInput): ResumeJobDecision {
  if (input.status !== 'paused') {
    return 'not_paused';
  }
  if (!input.hasPauseState) {
    return 'fail_missing_pause_state';
  }
  if (input.pauseStateRemainingCount === 0) {
    return 'complete_empty_pause_state';
  }
  return 'dispatch_resume';
}

/**
 * Returns true only when a pause has been requested and cancellation has NOT
 * superseded it (cancel always takes precedence over pause).
 */
export function isEffectivePauseRequested(
  entry: { pauseRequested: boolean; cancelRequested: boolean } | null | undefined
): boolean {
  return Boolean(entry?.pauseRequested && !entry.cancelRequested);
}

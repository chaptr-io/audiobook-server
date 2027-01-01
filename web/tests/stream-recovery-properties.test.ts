import { describe, expect, test } from 'bun:test';
import { WebStreamRecoveryManager, type WebStreamRecoveryTarget } from '../src/lib/stream-recovery';
import { assertModelHolds } from './helpers/property-checker';

/**
 * Exhaustive state-machine verification of `WebStreamRecoveryManager`
 * (web/src/lib/stream-recovery.ts).
 *
 * Explores every reachable sequence of recoverable stream errors across two
 * books (with zero vs. positive positions and shouldPlay true/false),
 * reconnect target consumption, and resets against the real production class.
 */
describe('WebStreamRecoveryManager property model', () => {
  const BACKOFF_MS = [1500, 3000] as const;

  type ErrorParam =
    | 'bookA:0:play'
    | 'bookA:42:play'
    | 'bookA:42:pause'
    | 'bookB:0:pause'
    | 'bookB:15:play';

  const ERROR_TARGETS: Record<ErrorParam, WebStreamRecoveryTarget> = {
    'bookA:0:play': { bookId: 'bookA', trackIndex: 0, positionSec: 0, shouldPlay: true },
    'bookA:42:play': { bookId: 'bookA', trackIndex: 1, positionSec: 42, shouldPlay: true },
    'bookA:42:pause': { bookId: 'bookA', trackIndex: 1, positionSec: 42, shouldPlay: false },
    'bookB:0:pause': { bookId: 'bookB', trackIndex: 0, positionSec: 0, shouldPlay: false },
    'bookB:15:play': { bookId: 'bookB', trackIndex: 2, positionSec: 15, shouldPlay: true },
  };

  const ALL_ERROR_PARAMS: readonly ErrorParam[] = [
    'bookA:0:play',
    'bookA:42:play',
    'bookA:42:pause',
    'bookB:0:pause',
    'bookB:15:play',
  ];

  interface RecoveryModelState extends Record<string, unknown> {
    savedTarget: WebStreamRecoveryTarget | null;
    attemptCount: number;
    waitingForReconnect: boolean;
    lastDelay: number | null;
    lastConsumedBookId: string | null;
  }

  function replayManager(state: RecoveryModelState): WebStreamRecoveryManager {
    const mgr = new WebStreamRecoveryManager(BACKOFF_MS);
    mgr.savedTarget = state.savedTarget ? { ...state.savedTarget } : null;
    mgr.attemptCount = state.attemptCount;
    mgr.waitingForReconnect = state.waitingForReconnect;
    return mgr;
  }

  test('backoff bounds, zero-position preservation, book switching, and reset hold exhaustively', () => {
    const report = assertModelHolds<RecoveryModelState>({
      name: 'WebStreamRecoveryManager (2-step backoff, 2 books)',
      init: () => ({
        savedTarget: null,
        attemptCount: 0,
        waitingForReconnect: false,
        lastDelay: null,
        lastConsumedBookId: null,
      }),
      refuses: 'unchanged',
      assumptions: [
        '2-step backoff [1500, 3000] exercises both retry and exhausted-backoff states',
        '2 books (bookA, bookB) with zero and positive positions and play/pause states',
      ],
      actions: [
        {
          name: 'onRecoverableError',
          params: ALL_ERROR_PARAMS,
          pre: () => true,
          apply: (s, param: ErrorParam) => {
            const mgr = replayManager(s);
            const delay = mgr.onRecoverableError(ERROR_TARGETS[param]);
            return {
              savedTarget: mgr.savedTarget ? { ...mgr.savedTarget } : null,
              attemptCount: mgr.attemptCount,
              waitingForReconnect: mgr.waitingForReconnect,
              lastDelay: delay,
              lastConsumedBookId: null,
            };
          },
          pinnedWaiver: 'composite manager snapshot verified by postconditions and invariants',
          post: [
            {
              name: 'same-book error with positionSec <= 0 preserves prior saved position, trackIndex, and shouldPlay',
              check: (before, after, param: ErrorParam) => {
                const incoming = ERROR_TARGETS[param];
                if (
                  before.savedTarget &&
                  before.savedTarget.bookId === incoming.bookId &&
                  incoming.positionSec <= 0
                ) {
                  return (
                    after.savedTarget !== null &&
                    after.savedTarget.positionSec === before.savedTarget.positionSec &&
                    after.savedTarget.trackIndex === before.savedTarget.trackIndex &&
                    after.savedTarget.shouldPlay === before.savedTarget.shouldPlay
                  );
                }
                return true;
              },
            },
            {
              name: 'switching books replaces savedTarget with the new book',
              check: (before, after, param: ErrorParam) => {
                const incoming = ERROR_TARGETS[param];
                if (!before.savedTarget || before.savedTarget.bookId !== incoming.bookId) {
                  return (
                    after.savedTarget !== null &&
                    after.savedTarget.bookId === incoming.bookId &&
                    after.savedTarget.positionSec === Math.max(0, incoming.positionSec) &&
                    after.savedTarget.shouldPlay === incoming.shouldPlay
                  );
                }
                return true;
              },
            },
            {
              name: 'returns scheduled backoff delay until exhausted, then null',
              check: (before, after) => {
                if (before.attemptCount < BACKOFF_MS.length) {
                  return (
                    after.lastDelay === BACKOFF_MS[before.attemptCount] &&
                    after.attemptCount === before.attemptCount + 1
                  );
                }
                return after.lastDelay === null && after.attemptCount === BACKOFF_MS.length;
              },
            },
          ],
        },
        {
          name: 'consumeReconnectTarget',
          pre: () => true,
          apply: (s) => {
            const mgr = replayManager(s);
            const target = mgr.consumeReconnectTarget();
            return {
              savedTarget: mgr.savedTarget ? { ...mgr.savedTarget } : null,
              attemptCount: mgr.attemptCount,
              waitingForReconnect: mgr.waitingForReconnect,
              lastDelay: null,
              lastConsumedBookId: target ? target.bookId : null,
            };
          },
          pinnedWaiver: 'composite manager snapshot verified by postconditions and invariants',
          post: [
            {
              name: 'consuming reconnect target resets attemptCount to 0 when waiting, returns null when idle',
              check: (before, after) => {
                if (!before.waitingForReconnect || !before.savedTarget) {
                  return after.lastConsumedBookId === null && after.attemptCount === 0;
                }
                return (
                  after.lastConsumedBookId === before.savedTarget.bookId &&
                  after.attemptCount === 0 &&
                  after.waitingForReconnect === true
                );
              },
            },
          ],
        },
        {
          name: 'reset',
          pre: (s) => s.waitingForReconnect || s.savedTarget !== null || s.attemptCount > 0,
          apply: (s) => {
            if (!s.waitingForReconnect && s.savedTarget === null && s.attemptCount === 0) return s;
            const mgr = replayManager(s);
            mgr.reset();
            return {
              savedTarget: mgr.savedTarget,
              attemptCount: mgr.attemptCount,
              waitingForReconnect: mgr.waitingForReconnect,
              lastDelay: null,
              lastConsumedBookId: null,
            };
          },
          pinnedWaiver: 'reset restores idle state completely',
          post: [
            {
              name: 'reset clears savedTarget, attemptCount, and waitingForReconnect',
              check: (_before, after) =>
                after.savedTarget === null &&
                after.attemptCount === 0 &&
                after.waitingForReconnect === false,
            },
          ],
        },
      ],
      invariants: [
        {
          name: 'attemptCount stays within [0, backoffMs.length]',
          check: (s) => s.attemptCount >= 0 && s.attemptCount <= BACKOFF_MS.length,
        },
        {
          name: 'waitingForReconnect agrees with savedTarget presence',
          check: (s) => s.waitingForReconnect === (s.savedTarget !== null),
        },
        {
          name: 'savedTarget never has negative positionSec or trackIndex',
          check: (s) =>
            s.savedTarget === null ||
            (s.savedTarget.positionSec >= 0 && s.savedTarget.trackIndex >= 0),
        },
      ],
      liveness: [
        {
          name: 'any recovering or waiting state can always return to idle via reset',
          from: (s) => s.waitingForReconnect || s.attemptCount > 0,
          to: (s) => !s.waitingForReconnect && s.savedTarget === null && s.attemptCount === 0,
          fairness: 'strong',
        },
      ],
    });

    expect(report.level).toBe('exhaustive');
    expect(report.statesVisited).toBeGreaterThan(20);
  });
});

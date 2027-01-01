import { describe, expect, test } from 'bun:test';
import { createTimeUpdateGate } from '../src/lib/player-time-gate';
import { assertModelHolds } from './helpers/property-checker';

/**
 * Exhaustive state-machine verification of `createTimeUpdateGate`
 * (web/src/lib/player-time-gate.ts).
 *
 * Explores every reachable interleaving of overlapping pause tokens
 * (acquire / double-release), time & sleep-remaining pushes, and partial/full
 * pending clears against the real production gate.
 */
describe('createTimeUpdateGate property model', () => {
  const MAX_PAUSE_TOKENS = 2;

  type TimeVal = 10 | 25;
  type SleepVal = null | 60;
  type StoredSleep = 'unset' | null | 60;

  interface GateModelState extends Record<string, unknown> {
    pauseCount: number;
    pendingTime: TimeVal | null;
    pendingSleep: StoredSleep;
    committedTime: TimeVal | null;
    committedSleep: StoredSleep;
    isPaused: boolean;
    reportedPendingTime: number | null;
  }

  function replayGate(state: GateModelState) {
    let timeCommits = 0;
    let sleepCommits = 0;
    let lastCommittedTime: TimeVal | null = state.committedTime;
    let lastCommittedSleep: StoredSleep = state.committedSleep;

    const gate = createTimeUpdateGate({
      onCommitTime: (t) => {
        timeCommits++;
        lastCommittedTime = t as TimeVal;
      },
      onCommitSleepRemaining: (rem) => {
        sleepCommits++;
        lastCommittedSleep = rem as SleepVal;
      },
    });

    const releases: Array<() => void> = [];
    for (let i = 0; i < state.pauseCount; i++) {
      releases.push(gate.acquire());
    }
    if (state.pendingTime !== null) {
      gate.pushTime(state.pendingTime);
    }
    if (state.pendingSleep !== 'unset') {
      gate.pushSleepRemaining(state.pendingSleep);
    }

    // Reset commit counters so they only measure commits during the active transition
    timeCommits = 0;
    sleepCommits = 0;

    return {
      gate,
      releases,
      getTimeCommits: () => timeCommits,
      getSleepCommits: () => sleepCommits,
      getCommittedTime: () => lastCommittedTime,
      getCommittedSleep: () => lastCommittedSleep,
    };
  }

  test('ref-counted pausing, double-release idempotency, buffering, flushing, and liveness hold exhaustively', () => {
    const report = assertModelHolds<GateModelState>({
      name: 'createTimeUpdateGate (up to 2 overlapping pause tokens)',
      init: () => ({
        pauseCount: 0,
        pendingTime: null,
        pendingSleep: 'unset',
        committedTime: null,
        committedSleep: 'unset',
        isPaused: false,
        reportedPendingTime: null,
      }),
      refuses: 'unchanged',
      assumptions: [
        'Overlapping pause tokens capped at 2 for finite state-space exploration',
        'Representative time values (10, 25) and sleep values (null, 60) exercise overwrite and flush behavior',
      ],
      actions: [
        {
          name: 'acquire',
          pre: (s) => s.pauseCount < MAX_PAUSE_TOKENS,
          apply: (s) => {
            if (s.pauseCount >= MAX_PAUSE_TOKENS) return s;
            const { gate, getTimeCommits, getSleepCommits } = replayGate(s);
            gate.acquire();
            if (getTimeCommits() !== 0 || getSleepCommits() !== 0) {
              throw new Error('acquire must never trigger commits');
            }
            return {
              ...s,
              pauseCount: s.pauseCount + 1,
              isPaused: gate.isPaused(),
              reportedPendingTime: gate.getPendingTime(),
            };
          },
          pinnedWaiver: 'composite gate snapshot verified by invariants and postconditions',
          post: [
            {
              name: 'acquire increments pauseCount and marks gate paused',
              check: (before, after) =>
                after.pauseCount === before.pauseCount + 1 && after.isPaused === true,
            },
          ],
        },
        {
          name: 'release',
          pre: (s) => s.pauseCount > 0,
          apply: (s) => {
            if (s.pauseCount === 0) return s;
            const {
              gate,
              releases,
              getTimeCommits,
              getSleepCommits,
              getCommittedTime,
              getCommittedSleep,
            } = replayGate(s);
            const releaseToken = releases[0]!;
            // Exercise double-release idempotency: second call must be a no-op
            releaseToken();
            releaseToken();

            const nextPauseCount = s.pauseCount - 1;
            const expectedTimeCommits = nextPauseCount === 0 && s.pendingTime !== null ? 1 : 0;
            const expectedSleepCommits = nextPauseCount === 0 && s.pendingSleep !== 'unset' ? 1 : 0;

            if (getTimeCommits() !== expectedTimeCommits) {
              throw new Error(
                `Expected ${expectedTimeCommits} time commits on release, got ${getTimeCommits()}`
              );
            }
            if (getSleepCommits() !== expectedSleepCommits) {
              throw new Error(
                `Expected ${expectedSleepCommits} sleep commits on release, got ${getSleepCommits()}`
              );
            }

            return {
              pauseCount: nextPauseCount,
              pendingTime: nextPauseCount === 0 ? null : s.pendingTime,
              pendingSleep: nextPauseCount === 0 ? 'unset' : s.pendingSleep,
              committedTime: getCommittedTime(),
              committedSleep: getCommittedSleep(),
              isPaused: gate.isPaused(),
              reportedPendingTime: gate.getPendingTime(),
            };
          },
          pinnedWaiver: 'composite gate snapshot verified by invariants and postconditions',
          post: [
            {
              name: 'final release flushes pending values; non-final release stays paused without flushing',
              check: (before, after) => {
                if (before.pauseCount === 1) {
                  const timeOk =
                    before.pendingTime === null || after.committedTime === before.pendingTime;
                  const sleepOk =
                    before.pendingSleep === 'unset' || after.committedSleep === before.pendingSleep;
                  return (
                    !after.isPaused &&
                    after.pendingTime === null &&
                    after.pendingSleep === 'unset' &&
                    timeOk &&
                    sleepOk
                  );
                }
                return (
                  after.isPaused &&
                  after.pauseCount === before.pauseCount - 1 &&
                  after.pendingTime === before.pendingTime &&
                  after.pendingSleep === before.pendingSleep
                );
              },
            },
          ],
        },
        {
          name: 'pushTime',
          params: [10, 25] as const,
          valuesWaiver: 'discrete representative timestamps (10, 25) test buffering and overwrite',
          pre: () => true,
          apply: (s, t: TimeVal) => {
            const { gate, getTimeCommits, getCommittedTime } = replayGate(s);
            gate.pushTime(t);
            const expectedCommits = s.pauseCount === 0 ? 1 : 0;
            if (getTimeCommits() !== expectedCommits) {
              throw new Error(`Expected ${expectedCommits} time commits, got ${getTimeCommits()}`);
            }
            return {
              ...s,
              pendingTime: s.pauseCount > 0 ? t : null,
              committedTime: getCommittedTime(),
              isPaused: gate.isPaused(),
              reportedPendingTime: gate.getPendingTime(),
            };
          },
          pinnedWaiver: 'composite gate snapshot verified by invariants and postconditions',
          post: [
            {
              name: 'pushTime commits immediately when unpaused, buffers when paused',
              check: (before, after, t: TimeVal) =>
                before.pauseCount === 0
                  ? after.committedTime === t && after.pendingTime === null
                  : after.pendingTime === t && after.committedTime === before.committedTime,
            },
          ],
        },
        {
          name: 'pushSleepRemaining',
          params: [null, 60] as const,
          valuesWaiver: 'discrete representative sleep values (null, 60) test buffering and flush',
          pre: () => true,
          apply: (s, rem: SleepVal) => {
            const { gate, getSleepCommits, getCommittedSleep } = replayGate(s);
            gate.pushSleepRemaining(rem);
            const expectedCommits = s.pauseCount === 0 ? 1 : 0;
            if (getSleepCommits() !== expectedCommits) {
              throw new Error(
                `Expected ${expectedCommits} sleep commits, got ${getSleepCommits()}`
              );
            }
            return {
              ...s,
              pendingSleep: s.pauseCount > 0 ? rem : 'unset',
              committedSleep: getCommittedSleep(),
              isPaused: gate.isPaused(),
              reportedPendingTime: gate.getPendingTime(),
            };
          },
          pinnedWaiver: 'composite gate snapshot verified by invariants and postconditions',
          post: [
            {
              name: 'pushSleepRemaining commits immediately when unpaused, buffers when paused',
              check: (before, after, rem: SleepVal) =>
                before.pauseCount === 0
                  ? after.committedSleep === rem && after.pendingSleep === 'unset'
                  : after.pendingSleep === rem && after.committedSleep === before.committedSleep,
            },
          ],
        },
        {
          name: 'clearPendingTime',
          pre: (s) => s.pendingTime !== null,
          apply: (s) => {
            if (s.pendingTime === null) return s;
            const { gate } = replayGate(s);
            gate.clearPendingTime();
            return {
              ...s,
              pendingTime: null,
              isPaused: gate.isPaused(),
              reportedPendingTime: gate.getPendingTime(),
            };
          },
          pinnedWaiver: 'clears only pendingTime',
          post: [
            {
              name: 'clearPendingTime drops only pendingTime without altering pendingSleep',
              check: (before, after) =>
                after.pendingTime === null && after.pendingSleep === before.pendingSleep,
            },
          ],
        },
        {
          name: 'clearPendingSleepRemaining',
          pre: (s) => s.pendingSleep !== 'unset',
          apply: (s) => {
            if (s.pendingSleep === 'unset') return s;
            const { gate } = replayGate(s);
            gate.clearPendingSleepRemaining();
            return {
              ...s,
              pendingSleep: 'unset',
              isPaused: gate.isPaused(),
              reportedPendingTime: gate.getPendingTime(),
            };
          },
          pinnedWaiver: 'clears only pendingSleep',
          post: [
            {
              name: 'clearPendingSleepRemaining drops only pendingSleep without altering pendingTime',
              check: (before, after) =>
                after.pendingSleep === 'unset' && after.pendingTime === before.pendingTime,
            },
          ],
        },
        {
          name: 'clearPending',
          pre: (s) => s.pendingTime !== null || s.pendingSleep !== 'unset',
          apply: (s) => {
            if (s.pendingTime === null && s.pendingSleep === 'unset') return s;
            const { gate } = replayGate(s);
            gate.clearPending();
            return {
              ...s,
              pendingTime: null,
              pendingSleep: 'unset',
              isPaused: gate.isPaused(),
              reportedPendingTime: gate.getPendingTime(),
            };
          },
          pinnedWaiver: 'clears both pendingTime and pendingSleep',
          post: [
            {
              name: 'clearPending drops both pendingTime and pendingSleep',
              check: (_before, after) =>
                after.pendingTime === null && after.pendingSleep === 'unset',
            },
          ],
        },
      ],
      invariants: [
        {
          name: 'isPaused agrees with pauseCount > 0',
          check: (s) => s.isPaused === s.pauseCount > 0,
        },
        {
          name: 'getPendingTime always matches modeled pendingTime',
          check: (s) => s.reportedPendingTime === s.pendingTime,
        },
        {
          name: 'unpaused gate never holds pending values',
          check: (s) => s.pauseCount > 0 || (s.pendingTime === null && s.pendingSleep === 'unset'),
        },
      ],
      liveness: [
        {
          name: 'any paused state can always return to unpaused with no pending values',
          from: (s) => s.pauseCount > 0,
          to: (s) => s.pauseCount === 0 && s.pendingTime === null && s.pendingSleep === 'unset',
          fairness: 'strong',
        },
      ],
    });

    expect(report.level).toBe('exhaustive');
    expect(report.statesVisited).toBeGreaterThan(50);
  });
});

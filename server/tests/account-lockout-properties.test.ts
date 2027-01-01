import { describe, expect, test } from 'bun:test';
import { createAccountLockoutTracker } from '../src/lib/rate-limit';
import { assertModelHolds } from './helpers/property-checker';

/**
 * Exhaustive state-machine verification of `createAccountLockoutTracker`
 * (server/src/lib/rate-limit.ts).
 *
 * Models a compact configuration (maxFailures=2, baseLockout=1s, maxLockout=2s,
 * window=2s, maxKeys=2) across 3 usernames ('alice', 'bob', 'decoy') and explores
 * EVERY reachable sequence of failed logins, decoy floods, clock ticks, and
 * successful logins against the real production tracker.
 */
describe('createAccountLockoutTracker property model', () => {
  const MAX_FAILURES = 2;
  const BASE_LOCKOUT_MS = 1000;
  const MAX_LOCKOUT_MS = 2000;
  const WINDOW_MS = 2000;
  const MAX_KEYS = 2;
  const MAX_TRACKED_FAILURES = 3;
  const BASE_NOW = 10_000;

  type UserKey = 'alice' | 'bob' | 'decoy';

  interface ModeledEntry {
    user: UserKey;
    failures: number;
    /** ms since last failure (0, 1000, or 2000) */
    ageMs: number;
    /** remaining lockout ms (0, 1000, or 2000) */
    lockRemainingMs: number;
  }

  interface UserSnapshot {
    locked: boolean;
    retryAfterSec: number;
    failures: number;
  }

  interface LockoutModelState extends Record<string, unknown> {
    /** Active entries in LRU order (oldest first). */
    entries: ModeledEntry[];
    alice: UserSnapshot;
    bob: UserSnapshot;
    decoy: UserSnapshot;
  }

  const EMPTY_USER: UserSnapshot = { locked: false, retryAfterSec: 0, failures: 0 };

  /**
   * Reconstructs a real `createAccountLockoutTracker` matching `entries` so every
   * transition executes the real production implementation.
   */
  function replayTracker(entries: readonly ModeledEntry[]) {
    const tracker = createAccountLockoutTracker({
      maxFailures: MAX_FAILURES,
      baseLockoutMs: BASE_LOCKOUT_MS,
      maxLockoutMs: MAX_LOCKOUT_MS,
      windowMs: WINDOW_MS,
      maxKeys: MAX_KEYS,
    });
    for (const e of entries) {
      const failAt = BASE_NOW - e.ageMs;
      for (let i = 0; i < e.failures; i++) {
        tracker.recordFailure(e.user, failAt);
      }
    }
    return tracker;
  }

  function readSnapshots(tracker: ReturnType<typeof createAccountLockoutTracker>) {
    return {
      alice: tracker.check('Alice', BASE_NOW),
      bob: tracker.check(' bob ', BASE_NOW),
      decoy: tracker.check('DECOY', BASE_NOW),
    };
  }

  function applyFail(state: LockoutModelState, user: UserKey): LockoutModelState {
    if (state[user].failures >= MAX_TRACKED_FAILURES) return state;

    const tracker = replayTracker(state.entries);
    tracker.recordFailure(user, BASE_NOW);
    const snaps = readSnapshots(tracker);

    // Mirror LRU + anti-eviction ordering for next replay
    const nextEntries = state.entries
      .filter((e) => e.user !== user && (snaps[e.user].failures > 0 || snaps[e.user].locked))
      .map((e) => ({ ...e }));
    const uSnap = snaps[user];
    if (uSnap.failures > 0 || uSnap.locked) {
      nextEntries.push({
        user,
        failures: uSnap.failures,
        ageMs: 0,
        lockRemainingMs: uSnap.retryAfterSec * 1000,
      });
    }

    return { entries: nextEntries, ...snaps };
  }

  function applySuccess(state: LockoutModelState, user: UserKey): LockoutModelState {
    const tracker = replayTracker(state.entries);
    tracker.recordSuccess(user);
    const snaps = readSnapshots(tracker);
    const nextEntries = state.entries.filter((e) => e.user !== user).map((e) => ({ ...e }));
    return { entries: nextEntries, ...snaps };
  }

  function applyTick(state: LockoutModelState): LockoutModelState {
    const nextEntries: ModeledEntry[] = [];
    for (const e of state.entries) {
      const nextAge = e.ageMs + 1000;
      const nextLock = Math.max(0, e.lockRemainingMs - 1000);
      if (nextLock > 0 || nextAge <= WINDOW_MS) {
        nextEntries.push({
          user: e.user,
          failures: e.failures,
          ageMs: nextAge,
          lockRemainingMs: nextLock,
        });
      }
    }
    const tracker = replayTracker(nextEntries);
    const snaps = readSnapshots(tracker);
    const liveEntries = nextEntries.filter(
      (e) => snaps[e.user].failures > 0 || snaps[e.user].locked
    );
    return { entries: liveEntries, ...snaps };
  }

  test('lockout threshold, backoff cap, anti-eviction, and recovery hold exhaustively', () => {
    const report = assertModelHolds<LockoutModelState>({
      name: 'createAccountLockoutTracker (maxFailures=2, maxLockout=2s, maxKeys=2)',
      init: () => ({
        entries: [],
        alice: EMPTY_USER,
        bob: EMPTY_USER,
        decoy: EMPTY_USER,
      }),
      refuses: 'unchanged',
      assumptions: [
        'Discrete 1000ms ticks with maxFailures=2, baseLockout=1s, maxLockout=2s, window=2s, maxKeys=2',
        '3 usernames (alice, bob, decoy) checked via mixed case/whitespace ("Alice", " bob ", "DECOY")',
      ],
      actions: [
        {
          name: 'fail',
          params: ['alice', 'bob', 'decoy'] as const,
          pre: (s, user: UserKey) => s[user].failures < MAX_TRACKED_FAILURES,
          apply: applyFail,
          pinnedWaiver:
            'composite tracker snapshot verified by per-user postconditions and invariants',
          post: [
            {
              name: 'failing increments failures and locks once failures >= maxFailures',
              check: (before, after, user: UserKey) => {
                const next = after[user];
                if (next.failures !== before[user].failures + 1) return false;
                return next.failures >= MAX_FAILURES
                  ? next.locked && next.retryAfterSec >= 1
                  : !next.locked && next.retryAfterSec === 0;
              },
            },
            {
              name: 'flooding an unlocked decoy cannot evict an actively locked alice',
              check: (before, after, user: UserKey) => {
                if (user === 'decoy' && before.alice.locked && !before.bob.locked) {
                  return after.alice.locked;
                }
                return true;
              },
            },
          ],
        },
        {
          name: 'success',
          params: ['alice', 'bob', 'decoy'] as const,
          pre: () => true,
          apply: applySuccess,
          pinnedWaiver:
            'composite tracker snapshot verified by per-user postconditions and invariants',
          post: [
            {
              name: 'successful login clears lockout and failure count for that user',
              check: (_before, after, user: UserKey) => {
                const next = after[user];
                return !next.locked && next.retryAfterSec === 0 && next.failures === 0;
              },
            },
          ],
        },
        {
          name: 'tick',
          pre: () => true,
          apply: applyTick,
          pinnedWaiver:
            'composite tracker snapshot verified by per-user postconditions and invariants',
          post: [
            {
              name: 'advancing clock never increases retryAfterSec for any user',
              check: (before, after) =>
                after.alice.retryAfterSec <= before.alice.retryAfterSec &&
                after.bob.retryAfterSec <= before.bob.retryAfterSec &&
                after.decoy.retryAfterSec <= before.decoy.retryAfterSec,
            },
          ],
        },
      ],
      invariants: [
        {
          name: 'retryAfterSec never exceeds maxLockoutMs',
          check: (s) => {
            const maxSec = Math.ceil(MAX_LOCKOUT_MS / 1000);
            return (
              s.alice.retryAfterSec <= maxSec &&
              s.bob.retryAfterSec <= maxSec &&
              s.decoy.retryAfterSec <= maxSec
            );
          },
        },
        {
          name: 'unlocked user always has retryAfterSec === 0',
          check: (s) =>
            (s.alice.locked || s.alice.retryAfterSec === 0) &&
            (s.bob.locked || s.bob.retryAfterSec === 0) &&
            (s.decoy.locked || s.decoy.retryAfterSec === 0),
        },
        {
          name: 'locked user always has failures >= maxFailures and retryAfterSec >= 1',
          check: (s) => {
            for (const u of [s.alice, s.bob, s.decoy]) {
              if (u.locked && (u.failures < MAX_FAILURES || u.retryAfterSec < 1)) {
                return false;
              }
            }
            return true;
          },
        },
        {
          name: 'at most maxKeys users have active tracked state at once',
          check: (s) => {
            const active = [s.alice, s.bob, s.decoy].filter((u) => u.failures > 0 || u.locked);
            return active.length <= MAX_KEYS;
          },
        },
      ],
      liveness: [
        {
          name: 'locked alice can always recover to unlocked',
          from: (s) => s.alice.locked,
          to: (s) => !s.alice.locked,
        },
      ],
    });

    expect(report.level).toBe('exhaustive');
    expect(report.statesVisited).toBeGreaterThan(50);
  });
});

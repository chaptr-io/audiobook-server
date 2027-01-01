import { describe, expect, test } from 'bun:test';
import { createRateLimiter, type RateLimitResult } from '../src/lib/rate-limit';
import { assertModelHolds, checkModel, type PropertyModel } from './helpers/property-checker';

// ---------------------------------------------------------------------------
// 1. Meta-tests proving property-checker.ts actually catches broken code/specs
// ---------------------------------------------------------------------------

describe('property-checker engine', () => {
  interface OrderState extends Record<string, unknown> {
    status: 'open' | 'paid' | 'shipped';
    paid: number;
    total: number;
  }

  function makeOrderModel(
    payImpl: (s: OrderState, amount: number) => OrderState
  ): PropertyModel<OrderState> {
    return {
      name: 'mini order workflow',
      init: () => ({ status: 'open', paid: 0, total: 2 }),
      terminal: (s) => s.status === 'shipped',
      refuses: 'throw',
      actions: [
        {
          name: 'pay',
          params: [-1, 0, 1.5, 1, 2, 3],
          pre: (s, amount) =>
            s.status === 'open' &&
            Number.isInteger(amount) &&
            amount >= 1 &&
            s.paid + amount <= s.total,
          apply: payImpl,
          post: [
            {
              name: 'paid increases by amount',
              check: (b, a, amount) => a.paid === b.paid + amount,
            },
            {
              name: 'status flips to paid iff full',
              check: (_b, a) => a.status === (a.paid === a.total ? 'paid' : 'open'),
            },
            { name: 'total unchanged', check: (b, a) => a.total === b.total },
          ],
        },
        {
          name: 'ship',
          pre: (s) => s.status === 'paid',
          apply: (s) => {
            if (s.status !== 'paid') throw new Error('must be paid');
            return { ...s, status: 'shipped' };
          },
          post: [
            { name: 'status becomes shipped', check: (_b, a) => a.status === 'shipped' },
            { name: 'paid unchanged', check: (b, a) => a.paid === b.paid },
          ],
        },
      ],
      invariants: [
        { name: 'paid within bounds', check: (s) => s.paid >= 0 && s.paid <= s.total },
        {
          name: 'shipped implies fully paid',
          check: (s) => s.status !== 'shipped' || s.paid === s.total,
        },
      ],
      liveness: [
        {
          name: 'open orders can always reach shipped',
          from: (s) => s.status === 'open',
          to: (s) => s.status === 'shipped',
        },
      ],
    };
  }

  test('passes on a sound implementation', () => {
    const report = assertModelHolds(
      makeOrderModel((s, amount) => {
        if (s.status !== 'open') throw new Error('not open');
        if (!Number.isInteger(amount) || amount < 1) throw new Error('invalid amount');
        if (s.paid + amount > s.total) throw new Error('overpay');
        const paid = s.paid + amount;
        return { ...s, paid, status: paid === s.total ? 'paid' : 'open' };
      })
    );
    expect(report.level).toBe('exhaustive');
    expect(report.statesVisited).toBe(4);
  });

  test('catches missing fraction guard with shortest counterexample', () => {
    const report = checkModel(
      makeOrderModel((s, amount) => {
        if (s.status !== 'open') throw new Error('not open');
        // Bug: forgot Number.isInteger(amount)
        if (amount < 1) throw new Error('invalid amount');
        if (s.paid + amount > s.total) throw new Error('overpay');
        const paid = s.paid + amount;
        return { ...s, paid, status: paid === s.total ? 'paid' : 'open' };
      })
    );
    expect(report.ok).toBe(false);
    const guard = report.checks.find((c) => c.name === 'guard:pay');
    expect(guard?.status).toBe('FAIL');
    expect(guard?.steps).toEqual(['!pay(1.5)']);
  });

  test('catches missing numeric boundary probes via values:<action>', () => {
    const model = makeOrderModel((s, amount) => {
      if (s.status !== 'open') throw new Error('not open');
      if (!Number.isInteger(amount) || amount < 1 || s.paid + amount > s.total) {
        throw new Error('invalid');
      }
      const paid = s.paid + amount;
      return { ...s, paid, status: paid === s.total ? 'paid' : 'open' };
    });
    // Replace params with only positive integers (no 0, negative, or fraction)
    const weakModel: PropertyModel<OrderState> = {
      ...model,
      actions: [{ ...model.actions[0]!, params: [1, 2] }, model.actions[1]!],
    };
    const report = checkModel(weakModel);
    expect(report.ok).toBe(false);
    const valuesCheck = report.checks.find((c) => c.name === 'values:pay');
    expect(valuesCheck?.status).toBe('FAIL');
    expect(valuesCheck?.detail).toContain('fraction');
  });

  test('catches unpinned postcondition field via pinned:<action>', () => {
    interface CounterState extends Record<string, unknown> {
      count: number;
      tag: number;
    }
    const report = checkModel<CounterState>({
      name: 'unpinned field model',
      init: () => ({ count: 0, tag: 0 }),
      actions: [
        {
          name: 'inc',
          pre: (s) => s.count < 2,
          apply: (s) => {
            if (s.count >= 2) throw new Error('max');
            return { count: s.count + 1, tag: s.tag + 1 };
          },
          // Only pins `count`, forgets `tag`
          post: (b, a) => a.count === b.count + 1,
        },
        {
          name: 'reset',
          pre: (s) => s.count > 0,
          apply: () => ({ count: 0, tag: 0 }),
          post: (_b, a) => a.count === 0 && a.tag === 0,
        },
      ],
      invariants: [{ name: 'non-negative', check: (s) => s.count >= 0 && s.count <= 2 }],
    });
    expect(report.ok).toBe(false);
    const pinned = report.checks.find((c) => c.name === 'pinned:inc');
    expect(pinned?.status).toBe('FAIL');
    expect(pinned?.detail).toContain('"tag"');
  });

  test('catches liveness violation when state can get trapped', () => {
    interface TrapState extends Record<string, unknown> {
      phase: 'start' | 'trapped' | 'done';
    }
    const report = checkModel<TrapState>({
      name: 'trap liveness model',
      init: () => ({ phase: 'start' }),
      terminal: (s) => s.phase === 'done',
      actions: [
        {
          name: 'finish',
          pre: (s) => s.phase === 'start',
          apply: () => ({ phase: 'done' }),
          post: (_b, a) => a.phase === 'done',
        },
        {
          name: 'trap',
          pre: (s) => s.phase === 'start' || s.phase === 'trapped',
          apply: () => ({ phase: 'trapped' }),
          post: (_b, a) => a.phase === 'trapped',
        },
      ],
      invariants: [{ name: 'valid phase', check: () => true }],
      liveness: [
        {
          name: 'start always reaches done',
          from: (s) => s.phase === 'start',
          to: (s) => s.phase === 'done',
        },
      ],
    });
    expect(report.ok).toBe(false);
    const live = report.checks.find((c) => c.name === 'liveness:start always reaches done');
    expect(live?.status).toBe('FAIL');
    expect(live?.steps).toEqual(['trap()']);
  });
});

// ---------------------------------------------------------------------------
// 2. Pilot: Explicit-state verification of server/src/lib/rate-limit.ts
// ---------------------------------------------------------------------------

describe('createRateLimiter property model', () => {
  const WINDOW_MS = 2000;
  const MAX_REQ = 2;
  const MAX_KEYS = 2;
  const BASE_NOW = 10_000;

  type KeyName = 'a' | 'b' | 'c';

  interface BucketEntry {
    key: KeyName;
    /** Ages in ms relative to current clock; always in [0, WINDOW_MS). */
    ages: number[];
  }

  interface LimiterModelState extends Record<string, unknown> {
    /** Ordered oldest-to-newest insertion/access order (mirrors Map LRU order). */
    buckets: BucketEntry[];
    lastKey: KeyName | null;
    lastResult: RateLimitResult | null;
  }

  /**
   * Replays the active bucket ages into a fresh real `createRateLimiter` instance
   * so every transition executes the real production implementation.
   */
  function replayLimiter(buckets: readonly BucketEntry[]) {
    const limiter = createRateLimiter({ windowMs: WINDOW_MS, max: MAX_REQ, maxKeys: MAX_KEYS });
    // Replay in bucket LRU order, oldest timestamp first within each bucket.
    for (const entry of buckets) {
      const sortedOldestFirst = [...entry.ages].sort((a, b) => b - a);
      for (const age of sortedOldestFirst) {
        limiter.check(entry.key, BASE_NOW - age);
      }
    }
    return limiter;
  }

  function applyCheck(state: LimiterModelState, key: KeyName): LimiterModelState {
    const limiter = replayLimiter(state.buckets);
    const result = limiter.check(key, BASE_NOW);

    // Update modeled LRU bucket table to reflect what happened at BASE_NOW.
    const existingIdx = state.buckets.findIndex((b) => b.key === key);
    const nextBuckets = state.buckets.map((b) => ({ key: b.key, ages: [...b.ages] }));

    if (result.allowed) {
      if (existingIdx !== -1) {
        const [entry] = nextBuckets.splice(existingIdx, 1);
        entry!.ages.push(0);
        nextBuckets.push(entry!);
      } else {
        while (nextBuckets.length >= MAX_KEYS) {
          nextBuckets.shift();
        }
        nextBuckets.push({ key, ages: [0] });
      }
    } else if (existingIdx !== -1) {
      const [entry] = nextBuckets.splice(existingIdx, 1);
      nextBuckets.push(entry!);
    }

    return { buckets: nextBuckets, lastKey: key, lastResult: result };
  }

  function applyTick(state: LimiterModelState): LimiterModelState {
    const nextBuckets: BucketEntry[] = [];
    for (const b of state.buckets) {
      const kept = b.ages.map((age) => age + 1000).filter((age) => age < WINDOW_MS);
      if (kept.length > 0) {
        nextBuckets.push({ key: b.key, ages: kept });
      }
    }
    return { buckets: nextBuckets, lastKey: null, lastResult: null };
  }

  function applyReset(state: LimiterModelState): LimiterModelState {
    const limiter = replayLimiter(state.buckets);
    limiter.reset();
    // Verify reset truly cleared state by probing a key on a fresh copy after reset
    const probe = limiter.check('a', BASE_NOW);
    if (!probe.allowed || probe.remaining !== MAX_REQ - 1) {
      throw new Error(`reset did not clear limiter state: ${JSON.stringify(probe)}`);
    }
    return { buckets: [], lastKey: null, lastResult: null };
  }

  test('sliding window, LRU maxKeys eviction, and reset hold exhaustively', () => {
    const report = assertModelHolds<LimiterModelState>({
      name: 'createRateLimiter (window=2s, max=2, maxKeys=2)',
      init: () => ({ buckets: [], lastKey: null, lastResult: null }),
      assumptions: [
        'Discrete 1000ms clock ticks with windowMs=2000, max=2, maxKeys=2, and 3 distinct keys (a, b, c)',
        'Single-threaded sequential check/reset calls',
      ],
      actions: [
        {
          name: 'check',
          params: ['a', 'b', 'c'] as const,
          pre: () => true,
          apply: applyCheck,
          pinnedWaiver:
            'lastResult is a composite object fully validated by per-field postconditions below',
          post: [
            {
              name: 'allowed iff key had fewer than max requests in window',
              check: (before, after, key) => {
                const countBefore = before.buckets.find((b) => b.key === key)?.ages.length ?? 0;
                return after.lastResult?.allowed === countBefore < MAX_REQ;
              },
            },
            {
              name: 'remaining matches exact remaining quota',
              check: (before, after, key) => {
                const countBefore = before.buckets.find((b) => b.key === key)?.ages.length ?? 0;
                const expectedRemaining =
                  countBefore < MAX_REQ ? Math.max(0, MAX_REQ - (countBefore + 1)) : 0;
                return after.lastResult?.remaining === expectedRemaining;
              },
            },
            {
              name: 'retryAfterSec matches exact oldest-entry expiry',
              check: (before, after, key) => {
                const r = after.lastResult;
                if (!r) return false;
                if (r.allowed) return r.retryAfterSec === 0;
                const ages = before.buckets.find((b) => b.key === key)?.ages ?? [];
                const oldestAge = Math.max(...ages);
                const oldestTs = BASE_NOW - oldestAge;
                const expectedMs = Math.max(1000, oldestTs + WINDOW_MS - BASE_NOW);
                return r.retryAfterSec === Math.ceil(expectedMs / 1000);
              },
            },
            {
              name: 'resetAtSec matches exact oldest-entry window end',
              check: (_before, after, key) => {
                const r = after.lastResult;
                if (!r) return false;
                const ages = after.buckets.find((b) => b.key === key)?.ages ?? [0];
                const oldestAge = Math.max(...ages);
                const oldestTs = BASE_NOW - oldestAge;
                return r.resetAtSec === Math.ceil((oldestTs + WINDOW_MS) / 1000);
              },
            },
            {
              name: 'limit echoes configured max',
              check: (_before, after) => after.lastResult?.limit === MAX_REQ,
            },
          ],
        },
        {
          name: 'tick',
          pre: (s) => s.buckets.length > 0 || s.lastResult !== null,
          apply: applyTick,
          pinnedWaiver: 'tick advances discrete window ages and clears lastKey/lastResult',
          post: [
            {
              name: 'clears lastResult on clock advance',
              check: (_b, a) => a.lastResult === null && a.lastKey === null,
            },
            {
              name: 'no timestamp survives past windowMs',
              check: (_b, a) => a.buckets.every((b) => b.ages.every((age) => age < WINDOW_MS)),
            },
          ],
        },
        {
          name: 'reset',
          pre: (s) => s.buckets.length > 0 || s.lastResult !== null,
          apply: applyReset,
          post: [
            {
              name: 'clears all buckets and lastResult',
              check: (_b, a) =>
                a.buckets.length === 0 && a.lastKey === null && a.lastResult === null,
            },
          ],
        },
      ],
      invariants: [
        {
          name: 'bucket count never exceeds maxKeys',
          check: (s) => s.buckets.length <= MAX_KEYS,
        },
        {
          name: 'no bucket holds more than max timestamps',
          check: (s) => s.buckets.every((b) => b.ages.length <= MAX_REQ),
        },
        {
          name: 'remaining is always within [0, max]',
          check: (s) =>
            s.lastResult === null ||
            (s.lastResult.remaining >= 0 && s.lastResult.remaining <= MAX_REQ),
        },
        {
          name: 'resetAtSec is within [now, now + window]',
          check: (s) =>
            s.lastResult === null ||
            (s.lastResult.resetAtSec >= Math.ceil(BASE_NOW / 1000) &&
              s.lastResult.resetAtSec <= Math.ceil((BASE_NOW + WINDOW_MS) / 1000)),
        },
      ],
      liveness: [
        {
          name: 'blocked request can always recover to allowed',
          from: (s) => s.lastResult?.allowed === false,
          to: (s) => s.lastResult?.allowed === true,
        },
      ],
    });

    expect(report.level).toBe('exhaustive');
    expect(report.statesVisited).toBeGreaterThan(20);
  });
});

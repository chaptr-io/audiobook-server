import { describe, expect, test } from 'bun:test';
import { createPrioritySemaphoreCore, type PrioritySemaphoreWaiter } from '../src/lib/concurrency';
import { assertModelHolds } from './helpers/property-checker';

/**
 * Exhaustive state-machine verification of `createPrioritySemaphoreCore`
 * (server/src/lib/concurrency.ts).
 *
 * Explores every reachable interleaving of interactive (priority 0) and
 * background (priority 10) acquires, mid-queue aborts, lazy-aborted waiters
 * skipped on release, and slot releases with compaction enabled.
 */
describe('createPrioritySemaphoreCore property model', () => {
  type TaskId = 'a' | 'b' | 'c' | 'd';
  type Priority = 0 | 10;
  type AcquireParam = `${TaskId}:${Priority}`;

  const LIMIT = 2;
  const COMPACT_THRESHOLD = 2;
  const ALL_TASKS: readonly TaskId[] = ['a', 'b', 'c', 'd'];
  const ALL_ACQUIRES: readonly AcquireParam[] = [
    'a:0',
    'a:10',
    'b:0',
    'b:10',
    'c:0',
    'c:10',
    'd:0',
    'd:10',
  ];

  interface SemaphoreModelState extends Record<string, unknown> {
    /** Active task IDs (sorted canonically for state deduplication). */
    active: TaskId[];
    /** Queued waiters in exact scheduler order. */
    queued: Array<{ id: TaskId; priority: Priority }>;
    /** Last transferred task ID on release (or null). */
    lastTransferred: TaskId | null;
  }

  function replayCore(state: SemaphoreModelState) {
    const core = createPrioritySemaphoreCore<TaskId>(LIMIT, COMPACT_THRESHOLD);
    for (const id of state.active) {
      const outcome = core.acquire(id, 0);
      if (outcome !== 'granted') {
        throw new Error(`Replay expected immediate grant for active task ${id}`);
      }
    }
    for (const w of state.queued) {
      const outcome = core.acquire(w.id, w.priority);
      if (outcome !== 'queued') {
        throw new Error(`Replay expected queued outcome for task ${w.id}`);
      }
    }
    return core;
  }

  function isKnown(state: SemaphoreModelState, id: TaskId): boolean {
    return state.active.includes(id) || state.queued.some((w) => w.id === id);
  }

  function toQueuedSnapshot(
    entries: ReadonlyArray<PrioritySemaphoreWaiter<TaskId>>
  ): Array<{ id: TaskId; priority: Priority }> {
    return entries.map((e) => ({ id: e.payload, priority: e.priority as Priority }));
  }

  test('bounded concurrency, priority + FIFO ordering, abort safety, and liveness hold exhaustively', () => {
    const report = assertModelHolds<SemaphoreModelState>({
      name: 'createPrioritySemaphoreCore (limit=2, 4 tasks, priorities 0/10)',
      init: () => ({
        active: [],
        queued: [],
        lastTransferred: null,
      }),
      refuses: 'unchanged',
      assumptions: [
        'limit=2 with 4 distinct tasks (a, b, c, d) across priorities 0 (interactive) and 10 (background)',
        'compactThreshold=2 exercises queue compaction on small queues',
      ],
      actions: [
        {
          name: 'acquire',
          params: ALL_ACQUIRES,
          pre: (s, param: AcquireParam) => {
            const [id] = param.split(':') as [TaskId, string];
            return !isKnown(s, id);
          },
          apply: (s, param: AcquireParam) => {
            const [id, prioStr] = param.split(':') as [TaskId, string];
            if (isKnown(s, id)) return s;
            const priority = Number(prioStr) as Priority;

            const core = replayCore(s);
            const outcome = core.acquire(id, priority);
            const nextActive = outcome === 'granted' ? [...s.active, id].sort() : [...s.active];
            const nextQueued = toQueuedSnapshot(core.queuedEntries());

            if (core.activeCount !== nextActive.length || core.queuedCount !== nextQueued.length) {
              throw new Error('Core counts diverged from modeled state after acquire');
            }

            return {
              active: nextActive,
              queued: nextQueued,
              lastTransferred: null,
            };
          },
          pinnedWaiver: 'composite active + queue state verified by postconditions and invariants',
          post: [
            {
              name: 'grants immediately when below limit, otherwise enqueues',
              check: (before, after, param: AcquireParam) => {
                const [id] = param.split(':') as [TaskId, string];
                if (before.active.length < LIMIT) {
                  return (
                    after.active.includes(id) &&
                    after.active.length === before.active.length + 1 &&
                    after.queued.length === 0
                  );
                }
                return (
                  !after.active.includes(id) &&
                  after.queued.some((w) => w.id === id) &&
                  after.queued.length === before.queued.length + 1
                );
              },
            },
            {
              name: 'preserves FIFO order among equal-priority waiters',
              check: (before, after, param: AcquireParam) => {
                const [id, prioStr] = param.split(':') as [TaskId, string];
                const priority = Number(prioStr) as Priority;
                if (before.active.length < LIMIT) return true;
                const samePrioAfter = after.queued
                  .filter((w) => w.priority === priority)
                  .map((w) => w.id);
                const samePrioBefore = before.queued
                  .filter((w) => w.priority === priority)
                  .map((w) => w.id);
                return (
                  samePrioAfter.length === samePrioBefore.length + 1 &&
                  samePrioAfter[samePrioAfter.length - 1] === id &&
                  samePrioBefore.every((prevId, idx) => samePrioAfter[idx] === prevId)
                );
              },
            },
          ],
        },
        {
          name: 'abortQueued',
          params: ALL_TASKS,
          pre: (s, id: TaskId) => s.queued.some((w) => w.id === id),
          apply: (s, id: TaskId) => {
            if (!s.queued.some((w) => w.id === id)) return s;
            const core = replayCore(s);
            const removed = core.abort(id);
            if (!removed) {
              throw new Error(`Expected abort(${id}) to remove queued task`);
            }
            // Double-abort must be a no-op
            if (core.abort(id)) {
              throw new Error(`Expected second abort(${id}) to return false`);
            }
            const nextQueued = toQueuedSnapshot(core.queuedEntries());
            if (core.activeCount !== s.active.length || core.queuedCount !== nextQueued.length) {
              throw new Error('Core counts diverged from modeled state after abort');
            }
            return {
              active: [...s.active],
              queued: nextQueued,
              lastTransferred: null,
            };
          },
          pinnedWaiver: 'composite active + queue state verified by postconditions and invariants',
          post: [
            {
              name: 'aborting a queued task removes only that task without leaking active slots',
              check: (before, after, id: TaskId) =>
                after.active.length === before.active.length &&
                !after.queued.some((w) => w.id === id) &&
                after.queued.length === before.queued.length - 1,
            },
          ],
        },
        {
          name: 'release',
          params: ALL_TASKS,
          pre: (s, id: TaskId) => s.active.includes(id),
          apply: (s, id: TaskId) => {
            if (!s.active.includes(id)) return s;
            const core = replayCore(s);
            const { transferred, droppedAborted } = core.release();
            if (droppedAborted.length !== 0) {
              throw new Error('Unexpected droppedAborted without lazy abort predicate');
            }
            const remainingActive = s.active.filter((a) => a !== id);
            const nextActive = transferred
              ? [...remainingActive, transferred].sort()
              : remainingActive;
            const nextQueued = toQueuedSnapshot(core.queuedEntries());
            if (core.activeCount !== nextActive.length || core.queuedCount !== nextQueued.length) {
              throw new Error('Core counts diverged from modeled state after release');
            }
            return {
              active: nextActive,
              queued: nextQueued,
              lastTransferred: transferred,
            };
          },
          pinnedWaiver: 'composite active + queue state verified by postconditions and invariants',
          post: [
            {
              name: 'release transfers slot directly to head of priority queue or decrements active',
              check: (before, after) => {
                if (before.queued.length > 0) {
                  const expectedNext = before.queued[0]!.id;
                  return (
                    after.lastTransferred === expectedNext &&
                    after.active.includes(expectedNext) &&
                    after.active.length === before.active.length &&
                    after.queued.length === before.queued.length - 1
                  );
                }
                return (
                  after.lastTransferred === null &&
                  after.active.length === before.active.length - 1 &&
                  after.queued.length === 0
                );
              },
            },
          ],
        },
      ],
      invariants: [
        {
          name: 'active count never exceeds limit',
          check: (s) => s.active.length >= 0 && s.active.length <= LIMIT,
        },
        {
          name: 'work-conserving: queue is always empty when active < limit',
          check: (s) => s.active.length === LIMIT || s.queued.length === 0,
        },
        {
          name: 'no task is both active and queued or duplicated',
          check: (s) => {
            const all = [...s.active, ...s.queued.map((w) => w.id)];
            return new Set(all).size === all.length;
          },
        },
        {
          name: 'queue is strictly sorted by non-decreasing priority',
          check: (s) => {
            for (let i = 1; i < s.queued.length; i++) {
              if (s.queued[i - 1]!.priority > s.queued[i]!.priority) {
                return false;
              }
            }
            return true;
          },
        },
      ],
      liveness: [
        {
          name: 'any active or queued state can drain completely to idle',
          from: (s) => s.active.length > 0 || s.queued.length > 0,
          to: (s) => s.active.length === 0 && s.queued.length === 0,
          fairness: 'strong',
        },
      ],
    });

    expect(report.level).toBe('exhaustive');
    expect(report.statesVisited).toBeGreaterThan(50);
  });

  test('release skips lazy-aborted queued waiters and compacts head cleanly', () => {
    const core = createPrioritySemaphoreCore<string>(1, 2);
    expect(core.acquire('t1', 0)).toBe('granted');
    expect(core.acquire('t2', 0)).toBe('queued');
    expect(core.acquire('t3', 0)).toBe('queued');
    expect(core.acquire('t4', 10)).toBe('queued');

    const { transferred, droppedAborted } = core.release((id) => id === 't2' || id === 't3');
    expect(droppedAborted).toEqual(['t2', 't3']);
    expect(transferred).toBe('t4');
    expect(core.activeCount).toBe(1);
    expect(core.queuedCount).toBe(0);
    expect(core.headIndex).toBe(0);
    expect(core.rawQueueLength).toBe(0);
  });
});

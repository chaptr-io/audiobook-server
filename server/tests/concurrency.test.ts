import { describe, expect, it } from 'bun:test';
import { createConcurrencyLimiter } from '../src/lib/concurrency';

describe('createConcurrencyLimiter', () => {
  it('runs lower priority numbers ahead of higher priority numbers while keeping equal priorities FIFO', async () => {
    const limiter = createConcurrencyLimiter(1);
    const started: string[] = [];

    let releaseFirst!: () => void;
    const firstDone = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const p0 = limiter.run(
      async () => {
        started.push('initial');
        await firstDone;
      },
      undefined,
      0
    );

    // Queue tasks with mixed priorities while slot 1 is occupied
    const pLow = limiter.run(
      async () => {
        started.push('prio-5-a');
      },
      undefined,
      5
    );
    const pMidA = limiter.run(
      async () => {
        started.push('prio-2-a');
      },
      undefined,
      2
    );
    const pHigh = limiter.run(
      async () => {
        started.push('prio-1-a');
      },
      undefined,
      1
    );
    const pMidB = limiter.run(
      async () => {
        started.push('prio-2-b');
      },
      undefined,
      2
    );
    const pLowB = limiter.run(
      async () => {
        started.push('prio-5-b');
      },
      undefined,
      5
    );

    releaseFirst();
    await Promise.all([p0, pLow, pMidA, pHigh, pMidB, pLowB]);

    expect(started).toEqual([
      'initial',
      'prio-1-a',
      'prio-2-a',
      'prio-2-b',
      'prio-5-a',
      'prio-5-b',
    ]);
  });

  it('aborts queued waiters cleanly without blocking other priorities', async () => {
    const limiter = createConcurrencyLimiter(1);
    const started: string[] = [];

    let releaseFirst!: () => void;
    const firstDone = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const p0 = limiter.run(async () => {
      started.push('initial');
      await firstDone;
    });

    const controller = new AbortController();
    const pAborted = limiter.run(
      async () => {
        started.push('should-not-run');
      },
      controller.signal,
      1
    );
    const pNext = limiter.run(
      async () => {
        started.push('after-abort');
      },
      undefined,
      3
    );

    controller.abort();
    await expect(pAborted).rejects.toThrow('Operation aborted');

    releaseFirst();
    await Promise.all([p0, pNext]);

    expect(started).toEqual(['initial', 'after-abort']);
  });
});

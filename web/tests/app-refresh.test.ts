import { describe, expect, it } from 'bun:test';
import { registerAppRefreshHandler, triggerAppRefresh } from '../src/lib/app-refresh';

describe('app-refresh', () => {
  it('returns false when no handlers are registered', async () => {
    expect(await triggerAppRefresh()).toBe(false);
  });

  it('runs multiple sync and async handlers concurrently and unsubscribes cleanly', async () => {
    const calls: string[] = [];
    const offA = registerAppRefreshHandler(() => {
      calls.push('sync');
    });
    const offB = registerAppRefreshHandler(async () => {
      await new Promise((r) => setTimeout(r, 10));
      calls.push('async');
    });

    try {
      expect(await triggerAppRefresh()).toBe(true);
      expect(calls).toEqual(['sync', 'async']);
    } finally {
      offA();
      offB();
    }

    expect(await triggerAppRefresh()).toBe(false);
  });

  it('tolerates rejected handlers without failing the refresh', async () => {
    let secondRan = false;
    const offFail = registerAppRefreshHandler(async () => {
      throw new Error('boom');
    });
    const offOk = registerAppRefreshHandler(() => {
      secondRan = true;
    });

    try {
      expect(await triggerAppRefresh()).toBe(true);
      expect(secondRan).toBe(true);
    } finally {
      offFail();
      offOk();
    }
  });

  it('resolves when a slow handler exceeds timeoutMs', async () => {
    const offSlow = registerAppRefreshHandler(
      () =>
        new Promise<void>(() => {
          // never resolves
        })
    );

    try {
      const start = Date.now();
      expect(await triggerAppRefresh({ timeoutMs: 25 })).toBe(true);
      expect(Date.now() - start).toBeLessThan(500);
    } finally {
      offSlow();
    }
  });
});

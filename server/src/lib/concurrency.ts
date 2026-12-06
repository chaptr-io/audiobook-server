function createLimiterAbortError(): Error {
  const err = new Error('Operation aborted');
  err.name = 'AbortError';
  return err;
}

export interface ConcurrencyLimiter {
  readonly limit: number;
  run<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T>;
}

interface QueueWaiter {
  resolve: () => void;
  reject: (err: Error) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
}

/**
 * Creates an async concurrency limiter (semaphore) with AbortSignal-aware queueing.
 * Ensures at most `limit` operations execute concurrently and immediately cancels
 * queued waiters if their AbortSignal fires.
 */
export function createConcurrencyLimiter(limit: number): ConcurrencyLimiter {
  const maxConcurrent = Math.max(1, Math.floor(limit));
  let active = 0;
  const queue: QueueWaiter[] = [];

  const acquire = (signal?: AbortSignal): Promise<void> => {
    if (signal?.aborted) {
      return Promise.reject(createLimiterAbortError());
    }
    if (active < maxConcurrent) {
      active++;
      return Promise.resolve();
    }

    return new Promise<void>((resolve, reject) => {
      const waiter: QueueWaiter = { resolve, reject, signal };

      if (signal) {
        const onAbort = () => {
          const idx = queue.indexOf(waiter);
          if (idx !== -1) {
            queue.splice(idx, 1);
            reject(createLimiterAbortError());
          }
        };
        waiter.onAbort = onAbort;
        signal.addEventListener('abort', onAbort, { once: true });
      }

      queue.push(waiter);
    });
  };

  const release = () => {
    while (queue.length > 0) {
      const next = queue.shift()!;
      if (next.signal && next.onAbort) {
        next.signal.removeEventListener('abort', next.onAbort);
      }
      if (next.signal?.aborted) {
        next.reject(createLimiterAbortError());
        continue;
      }
      // Transfer the active slot directly to the next queued waiter
      next.resolve();
      return;
    }
    active = Math.max(0, active - 1);
  };

  return {
    limit: maxConcurrent,
    async run<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
      await acquire(signal);
      try {
        if (signal?.aborted) {
          throw createLimiterAbortError();
        }
        return await fn();
      } finally {
        release();
      }
    },
  };
}

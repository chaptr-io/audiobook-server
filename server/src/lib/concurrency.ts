function createLimiterAbortError(): Error {
  const err = new Error('Operation aborted');
  err.name = 'AbortError';
  return err;
}

export interface ConcurrencyLimiter {
  readonly limit: number;
  run<T>(fn: () => Promise<T>, signal?: AbortSignal, priority?: number): Promise<T>;
}

interface QueueWaiter {
  resolve: () => void;
  reject: (err: Error) => void;
  priority: number;
  signal?: AbortSignal;
  onAbort?: () => void;
}

/**
 * Creates an async concurrency limiter (semaphore) with AbortSignal-aware queueing
 * and optional priority ordering (lower priority number runs first; FIFO within equal priority).
 * Ensures at most `limit` operations execute concurrently and immediately cancels
 * queued waiters if their AbortSignal fires.
 */
export function createConcurrencyLimiter(limit: number): ConcurrencyLimiter {
  const maxConcurrent = Math.max(1, Math.floor(limit));
  let active = 0;
  const queue: QueueWaiter[] = [];

  const enqueue = (waiter: QueueWaiter) => {
    if (queue.length === 0 || queue[queue.length - 1]!.priority <= waiter.priority) {
      queue.push(waiter);
      return;
    }
    let insertAt = queue.length;
    while (insertAt > 0 && queue[insertAt - 1]!.priority > waiter.priority) {
      insertAt--;
    }
    queue.splice(insertAt, 0, waiter);
  };

  const acquire = (signal?: AbortSignal, priority = 0): Promise<void> => {
    if (signal?.aborted) {
      return Promise.reject(createLimiterAbortError());
    }
    if (active < maxConcurrent) {
      active++;
      return Promise.resolve();
    }

    return new Promise<void>((resolve, reject) => {
      const waiter: QueueWaiter = { resolve, reject, priority, signal };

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

      enqueue(waiter);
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
    async run<T>(fn: () => Promise<T>, signal?: AbortSignal, priority = 0): Promise<T> {
      await acquire(signal, priority);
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

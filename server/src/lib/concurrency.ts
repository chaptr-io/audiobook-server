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
  let queue: QueueWaiter[] = [];
  let head = 0;

  const compactIfNeeded = () => {
    if (head === queue.length) {
      queue = [];
      head = 0;
    } else if (head >= 64 && head * 2 >= queue.length) {
      queue = queue.slice(head);
      head = 0;
    }
  };

  const enqueue = (waiter: QueueWaiter) => {
    if (head === queue.length || queue[queue.length - 1]!.priority <= waiter.priority) {
      queue.push(waiter);
      return;
    }
    let insertAt = queue.length;
    while (insertAt > head && queue[insertAt - 1]!.priority > waiter.priority) {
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
          const idx = queue.indexOf(waiter, head);
          if (idx !== -1) {
            queue.splice(idx, 1);
            compactIfNeeded();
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
    while (head < queue.length) {
      const next = queue[head++]!;
      compactIfNeeded();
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

/**
 * Runs an async worker over `items` with bounded concurrency.
 */
export async function runWithConcurrency<T>(
  items: ReadonlyArray<T>,
  limit: number,
  worker: (item: T) => Promise<void>,
  signal?: AbortSignal
): Promise<void> {
  if (items.length === 0) return;
  let nextIdx = 0;
  const runners = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    while (!signal?.aborted && nextIdx < items.length) {
      const idx = nextIdx++;
      const item = items[idx];
      if (item !== undefined) {
        await worker(item);
      }
    }
  });
  await Promise.all(runners);
}

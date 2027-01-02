function createLimiterAbortError(message = 'Operation aborted'): Error {
  return new DOMException(message, 'AbortError');
}

/**
 * Sleeps for `ms` milliseconds, rejecting early with an `AbortError` if `signal` aborts.
 */
export function sleepWithSignal(
  ms: number,
  signal?: AbortSignal,
  abortMessage = 'Operation aborted'
): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createLimiterAbortError(abortMessage));
  }
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(createLimiterAbortError(abortMessage));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export interface ReadBoundedStreamTextOptions {
  failOnExceed?: boolean;
  label?: string;
}

/**
 * Reads a `ReadableStream<Uint8Array>` into a UTF-8 string capped at `maxBytes`.
 * By default truncates silently; set `failOnExceed: true` to cancel and throw.
 */
export async function readBoundedStreamText(
  stream: ReadableStream<Uint8Array> | null | undefined,
  maxBytes: number,
  options?: ReadBoundedStreamTextOptions
): Promise<string> {
  if (!stream) return '';
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let keptBytes = 0;
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      totalBytes += value.byteLength;
      if (options?.failOnExceed && totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error(
          `${options.label ?? 'Stream'} exceeded maximum allowed output size (${maxBytes} bytes)`
        );
      }
      if (keptBytes < maxBytes) {
        const remaining = maxBytes - keptBytes;
        const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
        chunks.push(slice);
        keptBytes += slice.byteLength;
      }
    }
  } finally {
    reader.releaseLock();
  }
  if (chunks.length === 0) return '';
  const merged = new Uint8Array(keptBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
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

export interface PrioritySemaphoreWaiter<T> {
  payload: T;
  priority: number;
}

export interface PrioritySemaphoreReleaseResult<T> {
  transferred: T | null;
  droppedAborted: T[];
}

export interface PrioritySemaphoreCore<T> {
  readonly limit: number;
  readonly activeCount: number;
  readonly queuedCount: number;
  readonly headIndex: number;
  readonly rawQueueLength: number;
  queuedEntries(): ReadonlyArray<PrioritySemaphoreWaiter<T>>;
  tryAcquireImmediate(): boolean;
  acquire(payload: T, priority?: number): 'granted' | 'queued';
  abort(payload: T): boolean;
  release(isAborted?: (payload: T) => boolean): PrioritySemaphoreReleaseResult<T>;
}

/**
 * Pure synchronous priority-semaphore scheduler core used by `createConcurrencyLimiter`.
 * Lower priority numbers run first; FIFO is preserved within equal priority.
 */
export function createPrioritySemaphoreCore<T>(
  limit: number,
  compactThreshold = 64
): PrioritySemaphoreCore<T> {
  const maxConcurrent = Math.max(1, Math.floor(limit));
  const minCompactHead = Math.max(1, Math.floor(compactThreshold));
  let active = 0;
  let queue: PrioritySemaphoreWaiter<T>[] = [];
  let head = 0;

  const compactIfNeeded = () => {
    if (head === queue.length) {
      queue = [];
      head = 0;
    } else if (head >= minCompactHead && head * 2 >= queue.length) {
      queue = queue.slice(head);
      head = 0;
    }
  };

  const enqueue = (waiter: PrioritySemaphoreWaiter<T>) => {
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

  return {
    get limit() {
      return maxConcurrent;
    },
    get activeCount() {
      return active;
    },
    get queuedCount() {
      return queue.length - head;
    },
    get headIndex() {
      return head;
    },
    get rawQueueLength() {
      return queue.length;
    },
    queuedEntries() {
      return queue.slice(head);
    },
    tryAcquireImmediate() {
      if (active < maxConcurrent) {
        active++;
        return true;
      }
      return false;
    },
    acquire(payload: T, priority = 0): 'granted' | 'queued' {
      if (active < maxConcurrent) {
        active++;
        return 'granted';
      }
      enqueue({ payload, priority });
      return 'queued';
    },
    abort(payload: T): boolean {
      for (let i = head; i < queue.length; i++) {
        if (queue[i]!.payload === payload) {
          queue.splice(i, 1);
          compactIfNeeded();
          return true;
        }
      }
      return false;
    },
    release(isAborted?: (payload: T) => boolean): PrioritySemaphoreReleaseResult<T> {
      const droppedAborted: T[] = [];
      while (head < queue.length) {
        const next = queue[head++]!;
        compactIfNeeded();
        if (isAborted?.(next.payload)) {
          droppedAborted.push(next.payload);
          continue;
        }
        // Transfer the active slot directly to the next queued waiter
        return { transferred: next.payload, droppedAborted };
      }
      active = Math.max(0, active - 1);
      return { transferred: null, droppedAborted };
    },
  };
}

/**
 * Creates an async concurrency limiter (semaphore) with AbortSignal-aware queueing
 * and optional priority ordering (lower priority number runs first; FIFO within equal priority).
 * Ensures at most `limit` operations execute concurrently and immediately cancels
 * queued waiters if their AbortSignal fires.
 */
export function createConcurrencyLimiter(limit: number): ConcurrencyLimiter {
  const core = createPrioritySemaphoreCore<QueueWaiter>(limit);

  const acquire = (signal?: AbortSignal, priority = 0): Promise<void> => {
    if (signal?.aborted) {
      return Promise.reject(createLimiterAbortError());
    }
    if (core.tryAcquireImmediate()) {
      return Promise.resolve();
    }

    return new Promise<void>((resolve, reject) => {
      const waiter: QueueWaiter = { resolve, reject, priority, signal };

      if (signal) {
        const onAbort = () => {
          if (core.abort(waiter)) {
            reject(createLimiterAbortError());
          }
        };
        waiter.onAbort = onAbort;
        signal.addEventListener('abort', onAbort, { once: true });
      }

      if (core.acquire(waiter, priority) === 'granted') {
        if (signal && waiter.onAbort) {
          signal.removeEventListener('abort', waiter.onAbort);
        }
        resolve();
      }
    });
  };

  const release = () => {
    const { transferred, droppedAborted } = core.release((next) => {
      if (next.signal && next.onAbort) {
        next.signal.removeEventListener('abort', next.onAbort);
      }
      return Boolean(next.signal?.aborted);
    });
    for (const abortedWaiter of droppedAborted) {
      abortedWaiter.reject(createLimiterAbortError());
    }
    if (transferred) {
      transferred.resolve();
    }
  };

  return {
    limit: core.limit,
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

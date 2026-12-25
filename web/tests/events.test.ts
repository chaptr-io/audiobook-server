import { afterEach, describe, expect, it } from 'bun:test';
import {
  ACTIVITY_LOGGED_EVENT,
  requestServerEventsReconnect,
  SCHEDULED_TASK_UPDATED_EVENT,
  SERVER_RECONNECTED_EVENT,
  subscribeServerEvents,
} from '../src/lib/events';
import type { BatchJob, PlayerPreferences, Progress } from '../src/types/api';

class FakeEventSource extends EventTarget {
  static instances: FakeEventSource[] = [];

  onerror: ((ev: Event) => void) | null = null;
  closed = false;

  constructor(
    public readonly url: string,
    public readonly init?: EventSourceInit
  ) {
    super();
    FakeEventSource.instances.push(this);
  }

  emitEvent(type: string, data: unknown = {}): void {
    this.dispatchEvent(
      new MessageEvent(type, {
        data: JSON.stringify(data),
      })
    );
  }

  emitRawEvent(type: string, rawData: string): void {
    this.dispatchEvent(
      new MessageEvent(type, {
        data: rawData,
      })
    );
  }

  triggerError(): void {
    const ev = new Event('error');
    this.onerror?.(ev);
    this.dispatchEvent(ev);
  }

  close(): void {
    this.closed = true;
  }
}

class FakeWindow extends EventTarget {
  timeoutDelays: number[] = [];
  onTimeoutScheduled?: (delayMs: number) => number;

  setTimeout = ((fn: (...args: unknown[]) => void, delay?: number, ...args: unknown[]) => {
    const ms = typeof delay === 'number' ? delay : 0;
    this.timeoutDelays.push(ms);
    const effectiveMs = this.onTimeoutScheduled ? this.onTimeoutScheduled(ms) : ms;
    return globalThis.setTimeout(fn, effectiveMs, ...args);
  }) as unknown as typeof window.setTimeout;

  clearTimeout = globalThis.clearTimeout.bind(globalThis);
}

class FakeDocument extends EventTarget {
  visibilityState: 'visible' | 'hidden' = 'visible';
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate: () => boolean, timeoutMs = 1500): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw new Error('Timed out waiting for condition');
    }
    await sleep(5);
  }
}

describe('subscribeServerEvents watchdog & recovery', () => {
  const originalWindow = (globalThis as { window?: unknown }).window;
  const originalDocument = (globalThis as { document?: unknown }).document;
  const originalEventSource = (globalThis as { EventSource?: unknown }).EventSource;
  const originalNavigator = (globalThis as { navigator?: unknown }).navigator;

  afterEach(() => {
    FakeEventSource.instances = [];
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
    if (originalDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = originalDocument;
    }
    if (originalEventSource === undefined) {
      delete (globalThis as { EventSource?: unknown }).EventSource;
    } else {
      (globalThis as { EventSource?: unknown }).EventSource = originalEventSource;
    }
    if (originalNavigator === undefined) {
      delete (globalThis as { navigator?: unknown }).navigator;
    } else {
      (globalThis as { navigator?: unknown }).navigator = originalNavigator;
    }
  });

  function installDomGlobals(opts?: { onLine?: boolean }) {
    const win = new FakeWindow();
    const doc = new FakeDocument();
    const nav = { onLine: opts?.onLine ?? true };
    (globalThis as { window?: unknown }).window = win;
    (globalThis as { document?: unknown }).document = doc;
    (globalThis as { EventSource?: unknown }).EventSource = FakeEventSource;
    (globalThis as { navigator?: unknown }).navigator = nav;
    return { win, doc, nav };
  }

  it('reconnects and fires onReconnect when an open stream goes silent past heartbeatTimeoutMs', async () => {
    installDomGlobals();
    let reconnectCount = 0;
    const connectionStates: boolean[] = [];

    const unsubscribe = subscribeServerEvents(
      {
        onReconnect: () => {
          reconnectCount += 1;
        },
        onConnectionChange: (connected) => {
          connectionStates.push(connected);
        },
      },
      {
        heartbeatTimeoutMs: 60,
        connectTimeoutMs: 200,
        initialBackoffMs: 10,
        ensureFreshSession: async () => 'ok',
        eventSourceFactory: (url, init) => new FakeEventSource(url, init) as unknown as EventSource,
      }
    );

    try {
      await waitFor(() => FakeEventSource.instances.length === 1);
      const first = FakeEventSource.instances[0]!;
      first.emitEvent('connected', { sessionId: 's1', serverTime: new Date().toISOString() });
      expect(connectionStates.at(-1)).toBe(true);
      expect(reconnectCount).toBe(0);

      // Stay silent past heartbeatTimeoutMs (60ms) -> watchdog should close first and open second
      await waitFor(() => FakeEventSource.instances.length >= 2);
      expect(first.closed).toBe(true);

      const second = FakeEventSource.instances[1]!;
      second.emitEvent('connected', { sessionId: 's1', serverTime: new Date().toISOString() });
      expect(reconnectCount).toBe(1);
    } finally {
      unsubscribe();
    }
  });

  it('does not reconnect while ping heartbeats keep arriving before heartbeatTimeoutMs', async () => {
    installDomGlobals();

    const unsubscribe = subscribeServerEvents(
      {},
      {
        heartbeatTimeoutMs: 70,
        connectTimeoutMs: 200,
        initialBackoffMs: 10,
        ensureFreshSession: async () => 'ok',
        eventSourceFactory: (url, init) => new FakeEventSource(url, init) as unknown as EventSource,
      }
    );

    try {
      await waitFor(() => FakeEventSource.instances.length === 1);
      const first = FakeEventSource.instances[0]!;
      first.emitEvent('connected', { sessionId: 's1', serverTime: new Date().toISOString() });

      for (let i = 0; i < 4; i++) {
        await sleep(30);
        first.emitEvent('ping', {});
      }

      expect(first.closed).toBe(false);
      expect(FakeEventSource.instances.length).toBe(1);
    } finally {
      unsubscribe();
    }
  });

  it('forces a shorter auth refresh maxAgeMs after a pre-connect error', async () => {
    installDomGlobals();
    const seenMaxAges: Array<number | undefined> = [];

    const unsubscribe = subscribeServerEvents(
      {},
      {
        heartbeatTimeoutMs: 500,
        connectTimeoutMs: 500,
        initialBackoffMs: 15,
        ensureFreshSession: async (maxAgeMs) => {
          seenMaxAges.push(maxAgeMs);
          return 'ok';
        },
        eventSourceFactory: (url, init) => new FakeEventSource(url, init) as unknown as EventSource,
      }
    );

    try {
      await waitFor(() => FakeEventSource.instances.length === 1);
      expect(seenMaxAges[0]).toBeUndefined();

      // Simulate immediate 401/disconnect before 'connected' was ever received
      FakeEventSource.instances[0]!.triggerError();

      await waitFor(() => FakeEventSource.instances.length >= 2);
      expect(seenMaxAges[1]).toBe(10_000);
    } finally {
      unsubscribe();
    }
  });

  it('requestServerEventsReconnect wakes a disconnected client in backoff without disturbing an active stream', async () => {
    installDomGlobals();

    const unsubscribe = subscribeServerEvents(
      {},
      {
        heartbeatTimeoutMs: 1000,
        connectTimeoutMs: 1000,
        initialBackoffMs: 5000, // long backoff so only the nudge causes an immediate reconnect
        maxBackoffMs: 5000,
        ensureFreshSession: async () => 'ok',
        eventSourceFactory: (url, init) => new FakeEventSource(url, init) as unknown as EventSource,
      }
    );

    try {
      await waitFor(() => FakeEventSource.instances.length === 1);
      const first = FakeEventSource.instances[0]!;
      first.emitEvent('connected', { sessionId: 's1', serverTime: new Date().toISOString() });

      // Nudging while already connected must be a no-op
      requestServerEventsReconnect();
      await sleep(20);
      expect(first.closed).toBe(false);
      expect(FakeEventSource.instances.length).toBe(1);

      // Now simulate disconnect entering long backoff, then nudge
      first.triggerError();
      expect(first.closed).toBe(true);
      requestServerEventsReconnect();

      await waitFor(() => FakeEventSource.instances.length === 2, 500);
    } finally {
      unsubscribe();
    }
  });

  it('keeps SSE open across brief tab hides within hiddenCloseGraceMs and reconnects after prolonged hide', async () => {
    const { doc } = installDomGlobals();
    let reconnectCount = 0;

    const unsubscribe = subscribeServerEvents(
      {
        onReconnect: () => {
          reconnectCount += 1;
        },
      },
      {
        heartbeatTimeoutMs: 5000,
        connectTimeoutMs: 1000,
        initialBackoffMs: 10,
        hiddenCloseGraceMs: 60,
        ensureFreshSession: async () => 'ok',
        eventSourceFactory: (url, init) => new FakeEventSource(url, init) as unknown as EventSource,
      }
    );

    try {
      await waitFor(() => FakeEventSource.instances.length === 1);
      const first = FakeEventSource.instances[0]!;
      first.emitEvent('connected', { sessionId: 's1', serverTime: new Date().toISOString() });

      // Brief hide (< 60ms): should NOT close or trigger onReconnect
      doc.visibilityState = 'hidden';
      doc.dispatchEvent(new Event('visibilitychange'));
      await sleep(15);
      doc.visibilityState = 'visible';
      doc.dispatchEvent(new Event('visibilitychange'));
      await sleep(70);
      expect(first.closed).toBe(false);
      expect(FakeEventSource.instances.length).toBe(1);
      expect(reconnectCount).toBe(0);

      // Prolonged hide (> 60ms): closes stream, then reconnects on visible
      doc.visibilityState = 'hidden';
      doc.dispatchEvent(new Event('visibilitychange'));
      await waitFor(() => first.closed, 500);

      doc.visibilityState = 'visible';
      doc.dispatchEvent(new Event('visibilitychange'));
      await waitFor(() => FakeEventSource.instances.length === 2, 500);
      FakeEventSource.instances[1]!.emitEvent('connected', {
        sessionId: 's2',
        serverTime: new Date().toISOString(),
      });
      expect(reconnectCount).toBe(1);
    } finally {
      unsubscribe();
    }
  });

  it('halts reconnects when ensureFreshSession returns unauthorized', async () => {
    installDomGlobals();
    let freshCalls = 0;

    const unsubscribe = subscribeServerEvents(
      {},
      {
        initialBackoffMs: 10,
        maxBackoffMs: 20,
        connectTimeoutMs: 50,
        heartbeatTimeoutMs: 50,
        ensureFreshSession: async () => {
          freshCalls += 1;
          return 'unauthorized';
        },
        eventSourceFactory: (url, init) => new FakeEventSource(url, init) as unknown as EventSource,
      }
    );

    try {
      await sleep(60);
      expect(freshCalls).toBe(1);
      expect(FakeEventSource.instances.length).toBe(0);
    } finally {
      unsubscribe();
    }
  });

  it('schedules backoff reconnects on transient_error and fires onReconnect + SERVER_RECONNECTED_EVENT upon recovery', async () => {
    const { win } = installDomGlobals();
    let freshCalls = 0;
    let reconnectCount = 0;
    let windowReconnectedCount = 0;
    win.addEventListener(SERVER_RECONNECTED_EVENT, () => {
      windowReconnectedCount += 1;
    });

    const unsubscribe = subscribeServerEvents(
      {
        onReconnect: () => {
          reconnectCount += 1;
        },
      },
      {
        initialBackoffMs: 10,
        maxBackoffMs: 40,
        connectTimeoutMs: 500,
        heartbeatTimeoutMs: 500,
        ensureFreshSession: async () => {
          freshCalls += 1;
          return freshCalls <= 2 ? 'transient_error' : 'ok';
        },
        eventSourceFactory: (url, init) => new FakeEventSource(url, init) as unknown as EventSource,
      }
    );

    try {
      await waitFor(() => FakeEventSource.instances.length === 1);
      expect(freshCalls).toBe(3);

      FakeEventSource.instances[0]!.emitEvent('connected', { sessionId: 's1' });
      expect(reconnectCount).toBe(1);
      expect(windowReconnectedCount).toBe(1);
    } finally {
      unsubscribe();
    }
  });

  it('doubles exponential backoff across consecutive failures up to maxBackoffMs and resets after connect', async () => {
    const { win } = installDomGlobals();
    const reconnectBackoffs: number[] = [];
    win.onTimeoutScheduled = (delayMs) => {
      // Only compress reconnect backoff timers (25, 50, 80); leave 5000ms watchdogs alone
      if (delayMs < 1000) {
        reconnectBackoffs.push(delayMs);
        return 2;
      }
      return delayMs;
    };

    const unsubscribe = subscribeServerEvents(
      {},
      {
        initialBackoffMs: 25,
        maxBackoffMs: 80,
        connectTimeoutMs: 5000,
        heartbeatTimeoutMs: 5000,
        ensureFreshSession: async () => 'ok',
        random: () => 1,
        eventSourceFactory: (url, init) => new FakeEventSource(url, init) as unknown as EventSource,
      }
    );

    try {
      // 4 consecutive failures -> backoffs: 25, 50, 80 (capped from 100), 80
      for (let i = 0; i < 4; i++) {
        await waitFor(() => FakeEventSource.instances.length === i + 1);
        FakeEventSource.instances[i]!.triggerError();
      }
      await waitFor(() => FakeEventSource.instances.length === 5);
      expect(reconnectBackoffs).toEqual([25, 50, 80, 80]);

      // Successful connect resets backoff back to initialBackoffMs (25)
      FakeEventSource.instances[4]!.emitEvent('connected', { sessionId: 's-ok' });
      FakeEventSource.instances[4]!.triggerError();
      await waitFor(() => FakeEventSource.instances.length === 6);
      expect(reconnectBackoffs).toEqual([25, 50, 80, 80, 25]);
    } finally {
      unsubscribe();
    }
  });

  it('closes stalled handshake after connectTimeoutMs and forces shorter refresh maxAgeMs on next connect', async () => {
    installDomGlobals();
    const seenMaxAges: Array<number | undefined> = [];

    const unsubscribe = subscribeServerEvents(
      {},
      {
        connectTimeoutMs: 35,
        heartbeatTimeoutMs: 500,
        initialBackoffMs: 10,
        ensureFreshSession: async (maxAgeMs) => {
          seenMaxAges.push(maxAgeMs);
          return 'ok';
        },
        eventSourceFactory: (url, init) => new FakeEventSource(url, init) as unknown as EventSource,
      }
    );

    try {
      await waitFor(() => FakeEventSource.instances.length === 1);
      const first = FakeEventSource.instances[0]!;
      expect(seenMaxAges[0]).toBeUndefined();

      // Do not emit 'connected' -> connectTimeoutMs expires, closes first, forces maxAgeMs=10_000 on retry
      await waitFor(() => FakeEventSource.instances.length >= 2);
      expect(first.closed).toBe(true);
      expect(seenMaxAges[1]).toBe(10_000);
    } finally {
      unsubscribe();
    }
  });

  it('handles offline/online transitions and starting while offline without reconnect loops', async () => {
    const { win, nav } = installDomGlobals({ onLine: false });
    let reconnectCount = 0;
    let windowReconnectedCount = 0;
    const connectionStates: boolean[] = [];

    win.addEventListener(SERVER_RECONNECTED_EVENT, () => {
      windowReconnectedCount += 1;
    });

    const unsubscribe = subscribeServerEvents(
      {
        onReconnect: () => {
          reconnectCount += 1;
        },
        onConnectionChange: (connected) => {
          connectionStates.push(connected);
        },
      },
      {
        initialBackoffMs: 10,
        connectTimeoutMs: 500,
        heartbeatTimeoutMs: 500,
        ensureFreshSession: async () => (nav.onLine ? 'ok' : 'transient_error'),
        eventSourceFactory: (url, init) => new FakeEventSource(url, init) as unknown as EventSource,
      }
    );

    try {
      // Started offline -> transient_error does not spin backoff timers while navigator.onLine is false
      await sleep(35);
      expect(FakeEventSource.instances.length).toBe(0);

      // Nudging while offline is ignored
      requestServerEventsReconnect();
      await sleep(20);
      expect(FakeEventSource.instances.length).toBe(0);

      // Coming online connects immediately; first 'connected' counts as reconnect because started offline
      nav.onLine = true;
      win.dispatchEvent(new Event('online'));
      await waitFor(() => FakeEventSource.instances.length === 1);
      const first = FakeEventSource.instances[0]!;
      first.emitEvent('connected', { sessionId: 's-online-1' });
      expect(connectionStates.at(-1)).toBe(true);
      expect(reconnectCount).toBe(1);
      expect(windowReconnectedCount).toBe(1);

      // Going offline closes the open stream and prevents reconnect until online fires again
      nav.onLine = false;
      win.dispatchEvent(new Event('offline'));
      expect(first.closed).toBe(true);
      expect(connectionStates.at(-1)).toBe(false);
      await sleep(30);
      expect(FakeEventSource.instances.length).toBe(1);

      // Returning online opens a new stream and triggers onReconnect again
      nav.onLine = true;
      win.dispatchEvent(new Event('online'));
      await waitFor(() => FakeEventSource.instances.length === 2);
      FakeEventSource.instances[1]!.emitEvent('connected', { sessionId: 's-online-2' });
      expect(reconnectCount).toBe(2);
      expect(windowReconnectedCount).toBe(2);
    } finally {
      unsubscribe();
    }
  });

  it('dispatches all SSE payload events and ignores malformed JSON without breaking the stream', async () => {
    const { win } = installDomGlobals();
    const received = {
      progress: [] as unknown[],
      bookmarks: [] as unknown[],
      preferences: [] as unknown[],
      library: [] as unknown[],
      batch: [] as unknown[],
      user: [] as unknown[],
      activityCount: 0,
      scheduledTasks: [] as unknown[],
    };

    win.addEventListener(ACTIVITY_LOGGED_EVENT, () => {
      received.activityCount += 1;
    });
    win.addEventListener(SCHEDULED_TASK_UPDATED_EVENT, (ev) => {
      received.scheduledTasks.push((ev as CustomEvent).detail);
    });

    const unsubscribe = subscribeServerEvents(
      {
        onProgress: (e) => received.progress.push(e),
        onBookmarksUpdated: (e) => received.bookmarks.push(e),
        onPreferencesUpdated: (e) => received.preferences.push(e),
        onLibraryUpdated: (e) => received.library.push(e),
        onBatchProgress: (e) => received.batch.push(e),
        onUserUpdated: (e) => received.user.push(e),
      },
      {
        heartbeatTimeoutMs: 5000,
        connectTimeoutMs: 5000,
        ensureFreshSession: async () => 'ok',
        eventSourceFactory: (url, init) => new FakeEventSource(url, init) as unknown as EventSource,
      }
    );

    try {
      await waitFor(() => FakeEventSource.instances.length === 1);
      const es = FakeEventSource.instances[0]!;
      es.emitEvent('connected', { sessionId: 's1' });

      // Malformed JSON payloads across every JSON-parsed event type must be silently ignored
      for (const type of [
        'progress',
        'bookmarks_updated',
        'preferences_updated',
        'library_updated',
        'batch_progress',
        'user_updated',
        'scheduled_task_updated',
      ]) {
        es.emitRawEvent(type, '{malformed-json');
      }
      expect(es.closed).toBe(false);
      expect(received.progress).toHaveLength(0);
      expect(received.bookmarks).toHaveLength(0);
      expect(received.preferences).toHaveLength(0);
      expect(received.library).toHaveLength(0);
      expect(received.batch).toHaveLength(0);
      expect(received.user).toHaveLength(0);
      expect(received.scheduledTasks).toHaveLength(0);

      // Valid payloads still dispatch cleanly after malformed frames
      const progressPayload = {
        originSessionId: 'remote-1',
        progress: {
          bookId: 'b1',
          trackId: 't1',
          positionSec: 42,
          isFinished: false,
          finishedAt: null,
          clientUpdatedAt: '2026-01-01T00:00:00Z',
          serverUpdatedAt: '2026-01-01T00:00:01Z',
        } satisfies Progress,
      };
      const bookmarkPayload = { originSessionId: 'remote-1', bookId: 'b1' };
      const prefsPayload = {
        originSessionId: 'remote-1',
        preferences: { rewindSec: 15, forwardSec: 30 } as PlayerPreferences,
      };
      const libraryPayload = {
        reason: 'book_updated' as const,
        bookId: 'b1',
        libraryId: 'lib-1',
        timestamp: '2026-01-01T00:00:02Z',
      };
      const batchPayload = { jobId: 'job-1', kind: 'organize', status: 'running' } as BatchJob;
      const userPayload = { isActive: false };
      const taskPayload = { taskId: 'task-backup', timestamp: '2026-01-01T00:00:03Z' };

      es.emitEvent('progress', progressPayload);
      es.emitEvent('bookmarks_updated', bookmarkPayload);
      es.emitEvent('preferences_updated', prefsPayload);
      es.emitEvent('library_updated', libraryPayload);
      es.emitEvent('batch_progress', batchPayload);
      es.emitEvent('user_updated', userPayload);
      es.emitEvent('activity_logged', {});
      es.emitEvent('scheduled_task_updated', taskPayload);

      expect(received.progress).toEqual([progressPayload]);
      expect(received.bookmarks).toEqual([bookmarkPayload]);
      expect(received.preferences).toEqual([prefsPayload]);
      expect(received.library).toEqual([libraryPayload]);
      expect(received.batch).toEqual([batchPayload]);
      expect(received.user).toEqual([userPayload]);
      expect(received.activityCount).toBe(1);
      expect(received.scheduledTasks).toEqual([taskPayload]);
    } finally {
      unsubscribe();
    }
  });
});

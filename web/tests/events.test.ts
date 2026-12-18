import { afterEach, describe, expect, it } from 'bun:test';
import { requestServerEventsReconnect, subscribeServerEvents } from '../src/lib/events';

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
  setTimeout = globalThis.setTimeout.bind(globalThis);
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
  });

  function installDomGlobals() {
    const win = new FakeWindow();
    const doc = new FakeDocument();
    (globalThis as { window?: unknown }).window = win;
    (globalThis as { document?: unknown }).document = doc;
    (globalThis as { EventSource?: unknown }).EventSource = FakeEventSource;
    return { win, doc };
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
});

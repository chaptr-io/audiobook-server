import { describe, expect, it } from 'bun:test';
import {
  MODAL_HISTORY_STATE_KEY,
  type ModalHistoryLike,
  ModalHistoryManager,
  type PopStateTargetLike,
} from '../src/lib/modal-history';

interface Harness {
  manager: ModalHistoryManager;
  history: ModalHistoryLike & {
    entries: unknown[];
    index: number;
    backCalls: number;
    goCalls: number[];
    replaceCalls: number;
  };
  triggerPopState: () => void;
  browserBack: () => void;
  flushMicrotasks: () => void;
}

function createHarness(initialState: unknown = { usr: null, key: 'root', idx: 0 }): Harness {
  const listeners = new Set<() => void>();
  const microtasks: Array<() => void> = [];

  const target: PopStateTargetLike = {
    addEventListener(type, listener) {
      if (type === 'popstate') listeners.add(listener);
    },
    removeEventListener(type, listener) {
      if (type === 'popstate') listeners.delete(listener);
    },
  };

  const triggerPopState = () => {
    for (const listener of Array.from(listeners)) {
      listener();
    }
  };

  const history = {
    entries: [initialState] as unknown[],
    index: 0,
    backCalls: 0,
    goCalls: [] as number[],
    replaceCalls: 0,
    get state() {
      return this.entries[this.index];
    },
    pushState(data: unknown) {
      this.entries = this.entries.slice(0, this.index + 1);
      this.entries.push(data);
      this.index = this.entries.length - 1;
    },
    replaceState(data: unknown) {
      this.replaceCalls += 1;
      this.entries[this.index] = data;
    },
    back() {
      this.backCalls += 1;
      if (this.index > 0) {
        this.index -= 1;
        triggerPopState();
      }
    },
    go(delta = 0) {
      this.goCalls.push(delta);
      const nextIndex = Math.max(0, Math.min(this.entries.length - 1, this.index + delta));
      if (nextIndex !== this.index) {
        this.index = nextIndex;
        triggerPopState();
      }
    },
  };

  const manager = new ModalHistoryManager(history, target, (fn) => {
    microtasks.push(fn);
  });

  return {
    manager,
    history,
    triggerPopState,
    browserBack() {
      if (history.index > 0) {
        history.index -= 1;
        triggerPopState();
      }
    },
    flushMicrotasks() {
      while (microtasks.length > 0) {
        const fn = microtasks.shift()!;
        fn();
      }
    },
  };
}

describe('ModalHistoryManager', () => {
  it('closes a single modal on browser Back and does not call history.back() on unmount', () => {
    const h = createHarness();
    let closed = 0;
    const reg = h.manager.register({
      onClose: () => {
        closed += 1;
      },
    });

    expect(h.history.index).toBe(1);
    expect((h.history.state as Record<string, unknown>)[MODAL_HISTORY_STATE_KEY]).toBe(1);

    h.browserBack();
    expect(closed).toBe(1);
    expect(h.history.index).toBe(0);

    // React unmount cleanup after onClose sets state to false
    reg.unregister();
    h.flushMicrotasks();

    expect(h.history.backCalls).toBe(0);
    expect(h.history.index).toBe(0);
    expect(closed).toBe(1);
  });

  it('pops the pushed history entry when closed manually without invoking onClose', () => {
    const h = createHarness();
    let closed = 0;
    const reg = h.manager.register({
      onClose: () => {
        closed += 1;
      },
    });

    expect(h.history.index).toBe(1);

    // User clicks X / Escape -> component unmounts
    reg.unregister();
    h.flushMicrotasks();

    expect(h.history.backCalls).toBe(1);
    expect(h.history.index).toBe(0);
    expect(closed).toBe(0);
  });

  it('closes nested modals in LIFO order on sequential browser Back presses', () => {
    const h = createHarness();
    const events: string[] = [];

    const regA = h.manager.register({ onClose: () => events.push('close-A') });
    const regB = h.manager.register({ onClose: () => events.push('close-B') });

    expect(h.history.index).toBe(2);

    // First Back closes B only
    h.browserBack();
    regB.unregister();
    h.flushMicrotasks();

    expect(events).toEqual(['close-B']);
    expect(h.history.index).toBe(1);
    expect((h.history.state as Record<string, unknown>)[MODAL_HISTORY_STATE_KEY]).toBe(1);
    expect(h.history.backCalls).toBe(0);

    // Second Back closes A
    h.browserBack();
    regA.unregister();
    h.flushMicrotasks();

    expect(events).toEqual(['close-B', 'close-A']);
    expect(h.history.index).toBe(0);
    expect(h.history.backCalls).toBe(0);
  });

  it('unwinds multiple nested modals in one go(-n) when both unmount simultaneously', () => {
    const h = createHarness();
    const regA = h.manager.register({ onClose: () => {} });
    const regB = h.manager.register({ onClose: () => {} });

    expect(h.history.index).toBe(2);

    regB.unregister();
    regA.unregister();
    h.flushMicrotasks();

    expect(h.history.goCalls).toEqual([-2]);
    expect(h.history.index).toBe(0);
  });

  it('reuses history entry via replaceState on modal-to-modal handoff and StrictMode double-mount', () => {
    const h = createHarness();
    let closedA = 0;
    let closedB = 0;

    // StrictMode mount -> unmount -> remount in same commit
    const regA1 = h.manager.register({
      onClose: () => {
        closedA += 1;
      },
    });
    regA1.unregister();
    const regA2 = h.manager.register({
      onClose: () => {
        closedA += 1;
      },
    });
    h.flushMicrotasks();

    expect(h.history.index).toBe(1);
    expect(h.history.backCalls).toBe(0);
    expect(h.history.replaceCalls).toBe(1);

    // Modal A closes and opens Modal B in the same click (e.g. Sessions -> ClientFolderSetup)
    regA2.unregister();
    const regB = h.manager.register({
      onClose: () => {
        closedB += 1;
      },
    });
    h.flushMicrotasks();

    expect(h.history.index).toBe(1);
    expect(h.history.backCalls).toBe(0);
    expect(h.history.replaceCalls).toBe(2);

    h.browserBack();
    regB.unregister();
    h.flushMicrotasks();

    expect(closedA).toBe(0);
    expect(closedB).toBe(1);
    expect(h.history.index).toBe(0);
  });

  it('skips history.back() when modal closes alongside a route navigation', () => {
    const h = createHarness();
    const reg = h.manager.register({ onClose: () => {} });

    // Simulate <Link> or navigate('/settings/libraries') pushing a new route entry
    h.history.pushState({ usr: null, key: 'libraries', idx: 2 }, '');
    reg.unregister();
    h.flushMicrotasks();

    expect(h.history.backCalls).toBe(0);
    expect(h.history.index).toBe(2);
    expect((h.history.state as Record<string, unknown>).key).toBe('libraries');
  });

  it('keeps a busy modal open on Back when canClose returns false', () => {
    const h = createHarness();
    let busy = true;
    let closed = 0;
    const reg = h.manager.register({
      onClose: () => {
        closed += 1;
      },
      canClose: () => !busy,
    });

    h.browserBack();
    expect(closed).toBe(0);
    expect(h.history.index).toBe(1);
    expect((h.history.state as Record<string, unknown>)[MODAL_HISTORY_STATE_KEY]).toBe(1);

    busy = false;
    h.browserBack();
    reg.unregister();
    h.flushMicrotasks();

    expect(closed).toBe(1);
    expect(h.history.index).toBe(0);
  });

  it('preserves existing React Router history.state fields', () => {
    const h = createHarness({
      usr: { mobilePlayerExpanded: true },
      key: 'player-key',
      idx: 4,
    });

    const reg = h.manager.register({ onClose: () => {} });
    expect(h.history.state).toEqual({
      usr: { mobilePlayerExpanded: true },
      key: 'player-key',
      idx: 4,
      [MODAL_HISTORY_STATE_KEY]: 1,
    });

    reg.unregister();
    h.flushMicrotasks();
    expect(h.history.state).toEqual({
      usr: { mobilePlayerExpanded: true },
      key: 'player-key',
      idx: 4,
    });
  });

  it('invokes scheduleMicrotask without binding this to ModalHistoryManager (browser queueMicrotask safety)', async () => {
    const base = createHarness();
    const strictScheduler = function (this: unknown, fn: () => void) {
      if (this !== undefined) {
        throw new TypeError('Illegal invocation');
      }
      queueMicrotask(fn);
    };

    const target: PopStateTargetLike = {
      addEventListener() {},
      removeEventListener() {},
    };
    const strictManager = new ModalHistoryManager(base.history, target, strictScheduler);
    const reg = strictManager.register({ onClose: () => {} });
    expect(() => reg.unregister()).not.toThrow();

    await new Promise<void>((resolve) => queueMicrotask(resolve));
    expect(base.history.backCalls).toBe(1);

    // Also verify default queueMicrotask fallback works
    const defaultManager = new ModalHistoryManager(base.history, target);
    const reg2 = defaultManager.register({ onClose: () => {} });
    reg2.unregister();
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    expect(base.history.backCalls).toBe(2);
  });
});

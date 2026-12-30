export const MODAL_HISTORY_STATE_KEY = '__audiobookModalId';

export interface ModalHistoryLike {
  readonly state: unknown;
  pushState(data: unknown, unused: string, url?: string | URL | null): void;
  replaceState(data: unknown, unused: string, url?: string | URL | null): void;
  back(): void;
  go(delta?: number): void;
}

export interface PopStateTargetLike {
  addEventListener(type: 'popstate', listener: () => void): void;
  removeEventListener(type: 'popstate', listener: () => void): void;
}

export interface ModalBackEntryOptions {
  onClose: () => void;
  canClose?: () => boolean;
}

export interface ModalBackRegistration {
  update: (options: ModalBackEntryOptions) => void;
  unregister: () => void;
}

interface ModalStackEntry {
  id: number;
  onClose: () => void;
  canClose?: () => boolean;
}

function readHistoryStateObject(state: unknown): Record<string, unknown> {
  if (state && typeof state === 'object' && !Array.isArray(state)) {
    return { ...(state as Record<string, unknown>) };
  }
  return {};
}

function getModalIdFromState(state: unknown): number | null {
  if (!state || typeof state !== 'object' || Array.isArray(state)) {
    return null;
  }
  const value = (state as Record<string, unknown>)[MODAL_HISTORY_STATE_KEY];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Coordinates browser history entries for stacked/nested modals so pressing Back
 * closes only the topmost modal while preserving React Router state & scroll position.
 */
export class ModalHistoryManager {
  private readonly history: ModalHistoryLike;
  private readonly target: PopStateTargetLike;
  private readonly scheduleMicrotask: (fn: () => void) => void;
  private nextId = 1;
  private stack: ModalStackEntry[] = [];
  private pendingBackSteps = 0;
  private pendingAnchorId: number | null = null;
  private flushScheduled = false;
  private listening = false;

  constructor(
    history: ModalHistoryLike,
    target: PopStateTargetLike,
    scheduleMicrotask: (fn: () => void) => void = (fn) => queueMicrotask(fn)
  ) {
    this.history = history;
    this.target = target;
    this.scheduleMicrotask = scheduleMicrotask;
  }

  private ensureListening(): void {
    if (this.listening) return;
    this.target.addEventListener('popstate', this.handlePopState);
    this.listening = true;
  }

  private maybeStopListening(): void {
    if (!this.listening) return;
    if (this.stack.length === 0 && this.pendingBackSteps === 0) {
      this.target.removeEventListener('popstate', this.handlePopState);
      this.listening = false;
    }
  }

  dispose(): void {
    if (this.listening) {
      this.target.removeEventListener('popstate', this.handlePopState);
      this.listening = false;
    }
    this.stack = [];
    this.pendingBackSteps = 0;
    this.pendingAnchorId = null;
  }

  register(options: ModalBackEntryOptions): ModalBackRegistration {
    const id = this.nextId++;
    const entry: ModalStackEntry = {
      id,
      onClose: options.onClose,
      canClose: options.canClose,
    };

    this.stack.push(entry);
    this.ensureListening();

    // Reuse pending manual-close history entry when a modal is replaced synchronously
    // (e.g. SessionsModal -> ClientFolderSetupModal or React StrictMode double-mount).
    if (
      this.pendingBackSteps > 0 &&
      this.pendingAnchorId !== null &&
      getModalIdFromState(this.history.state) === this.pendingAnchorId
    ) {
      this.pendingBackSteps = 0;
      this.pendingAnchorId = null;
      this.history.replaceState(
        {
          ...readHistoryStateObject(this.history.state),
          [MODAL_HISTORY_STATE_KEY]: id,
        },
        ''
      );
    } else {
      this.history.pushState(
        {
          ...readHistoryStateObject(this.history.state),
          [MODAL_HISTORY_STATE_KEY]: id,
        },
        ''
      );
    }

    return {
      update: (next: ModalBackEntryOptions) => {
        entry.onClose = next.onClose;
        entry.canClose = next.canClose;
      },
      unregister: () => {
        this.unregister(id);
      },
    };
  }

  private unregister(id: number): void {
    const index = this.stack.findIndex((item) => item.id === id);
    if (index === -1) return;

    const wasTop = index === this.stack.length - 1;
    this.stack.splice(index, 1);

    const currentHistoryModalId = getModalIdFromState(this.history.state);
    if (wasTop && currentHistoryModalId === id) {
      this.pendingBackSteps = 1;
      this.pendingAnchorId = id;
      this.scheduleFlush();
    } else if (
      wasTop &&
      this.pendingBackSteps > 0 &&
      this.pendingAnchorId !== null &&
      currentHistoryModalId === this.pendingAnchorId
    ) {
      this.pendingBackSteps += 1;
      this.scheduleFlush();
    }

    this.maybeStopListening();
  }

  private scheduleFlush(): void {
    if (this.flushScheduled) return;
    this.flushScheduled = true;

    const schedule = this.scheduleMicrotask;
    schedule(() => {
      this.flushScheduled = false;
      const steps = this.pendingBackSteps;
      const anchorId = this.pendingAnchorId;
      this.pendingBackSteps = 0;
      this.pendingAnchorId = null;

      if (steps > 0 && anchorId !== null && getModalIdFromState(this.history.state) === anchorId) {
        if (steps === 1) {
          this.history.back();
        } else {
          this.history.go(-steps);
        }
      }

      this.maybeStopListening();
    });
  }

  private readonly handlePopState = (): void => {
    if (this.stack.length === 0) return;

    const currentHistoryModalId = getModalIdFromState(this.history.state);
    const top = this.stack[this.stack.length - 1];
    if (!top || top.id === currentHistoryModalId) {
      return;
    }

    const targetIndex =
      currentHistoryModalId !== null
        ? this.stack.findIndex((entry) => entry.id === currentHistoryModalId)
        : -1;

    if (targetIndex >= 0) {
      // Pop entries above targetIndex (normally just the top entry, or multiple if jumped)
      while (this.stack.length - 1 > targetIndex) {
        const candidate = this.stack[this.stack.length - 1]!;
        if (candidate.canClose && !candidate.canClose()) {
          this.history.pushState(
            {
              ...readHistoryStateObject(this.history.state),
              [MODAL_HISTORY_STATE_KEY]: candidate.id,
            },
            ''
          );
          return;
        }
        this.stack.pop();
        candidate.onClose();
      }
      this.maybeStopListening();
      return;
    }

    if (top.canClose && !top.canClose()) {
      this.history.pushState(
        {
          ...readHistoryStateObject(this.history.state),
          [MODAL_HISTORY_STATE_KEY]: top.id,
        },
        ''
      );
      return;
    }

    this.stack.pop();
    top.onClose();
    this.maybeStopListening();
  };
}

let defaultManager: ModalHistoryManager | null = null;
let defaultManagerWindow: Window | null = null;

export function getModalHistoryManager(): ModalHistoryManager | null {
  if (typeof window === 'undefined') return null;
  if (!defaultManager || defaultManagerWindow !== window) {
    defaultManager?.dispose();
    defaultManager = new ModalHistoryManager(window.history, window);
    defaultManagerWindow = window;
  }
  return defaultManager;
}

/**
 * Runs `callback` immediately if no modal history entry is currently active on
 * `window.history.state`, or waits for the closing modal's `history.back()` to
 * settle (`popstate`, with a short fallback timeout) so subsequent `navigate(-1)`
 * or `navigate(..., { replace: true })` calls don't race with `ModalHistoryManager`.
 */
export function runAfterModalHistoryPop(callback: () => void): () => void {
  if (typeof window === 'undefined' || getModalIdFromState(window.history.state) === null) {
    callback();
    return () => {};
  }

  let settled = false;
  let timerId: ReturnType<typeof setTimeout> | null = null;

  const finish = () => {
    if (settled) return;
    settled = true;
    window.removeEventListener('popstate', handlePopState);
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    callback();
  };

  const handlePopState = () => {
    if (getModalIdFromState(window.history.state) === null) {
      finish();
    }
  };

  window.addEventListener('popstate', handlePopState);
  timerId = setTimeout(finish, 100);

  return () => {
    settled = true;
    window.removeEventListener('popstate', handlePopState);
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
  };
}

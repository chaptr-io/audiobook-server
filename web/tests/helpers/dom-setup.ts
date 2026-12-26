import { Window } from 'happy-dom';

export interface DomTestEnvironment {
  window: Window;
  cleanup: () => void;
}

let beforeDomCleanupHook: (() => void) | null = null;

/**
 * Registers a synchronous callback executed by `dom.cleanup()` immediately before
 * closing the happy-dom window and tearing down global DOM bindings (used by
 * `preload-react-dom.ts` to flush queued React scheduler passive-effect callbacks
 * while `window` is still defined).
 */
export function registerBeforeDomCleanup(hook: () => void): void {
  beforeDomCleanupHook = hook;
}

const DOM_GLOBALS = [
  'window',
  'document',
  'navigator',
  'localStorage',
  'HTMLElement',
  'Element',
  'Node',
  'SVGElement',
  'ResizeObserver',
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame',
] as const;

export function setupDomEnvironment(): DomTestEnvironment {
  const win = new Window({ url: 'http://localhost:5173/' });
  const saved = new Map<string, PropertyDescriptor | undefined>();

  for (const key of DOM_GLOBALS) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value:
        (win as unknown as Record<string, unknown>)[key] ?? (key === 'window' ? win : undefined),
    });
  }

  return {
    window: win,
    cleanup: () => {
      beforeDomCleanupHook?.();
      win.close();
      for (const key of DOM_GLOBALS) {
        const desc = saved.get(key);
        if (desc) {
          Object.defineProperty(globalThis, key, desc);
        } else {
          delete (globalThis as unknown as Record<string, unknown>)[key];
        }
      }
    },
  };
}

import { flushSync } from 'react-dom';

type ViewTransitionDocument = Document & {
  startViewTransition?: (cb: () => void | Promise<void>) => { finished?: Promise<unknown> };
};

export function canUseViewTransitions(): boolean {
  if (typeof document === 'undefined' || typeof window === 'undefined') return false;
  const doc = document as ViewTransitionDocument;
  if (typeof doc.startViewTransition !== 'function') return false;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return false;
  return true;
}

/**
 * Runs a synchronous React state update inside `document.startViewTransition`
 * when supported and not disabled by `prefers-reduced-motion`.
 */
export function runViewTransition(update: () => void): void {
  if (!canUseViewTransitions()) {
    update();
    return;
  }
  const doc = document as ViewTransitionDocument;
  doc.startViewTransition?.(() => {
    flushSync(update);
  });
}

export interface RouteViewTransitionOptions {
  sourceEl: HTMLElement | null;
  transitionName: string;
  targetSelector: string;
  preload?: () => Promise<unknown>;
  navigate: () => void;
  timeoutMs?: number;
}

/**
 * Runs a shared-element View Transition across a `<BrowserRouter>` route change,
 * preloading any lazy route chunk and waiting for the destination hero element
 * to mount before letting the browser capture the "new" snapshot.
 */
export function runRouteViewTransition({
  sourceEl,
  transitionName,
  targetSelector,
  preload,
  navigate,
  timeoutMs = 300,
}: RouteViewTransitionOptions): boolean {
  if (!canUseViewTransitions()) return false;
  const doc = document as ViewTransitionDocument;

  if (sourceEl) {
    sourceEl.style.viewTransitionName = transitionName;
  }

  const transition = doc.startViewTransition?.(async () => {
    if (preload) {
      await preload().catch(() => {});
    }
    navigate();
    await new Promise<void>((resolve) => {
      if (document.querySelector(targetSelector)) {
        resolve();
        return;
      }
      const deadline = window.setTimeout(() => {
        observer.disconnect();
        resolve();
      }, timeoutMs);
      const observer = new MutationObserver(() => {
        if (document.querySelector(targetSelector)) {
          window.clearTimeout(deadline);
          observer.disconnect();
          resolve();
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });
  });

  void transition?.finished?.finally(() => {
    if (sourceEl) {
      sourceEl.style.viewTransitionName = '';
    }
  });

  return true;
}

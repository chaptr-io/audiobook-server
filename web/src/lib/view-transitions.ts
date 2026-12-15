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

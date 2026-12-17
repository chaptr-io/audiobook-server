import { type RefObject, useEffect } from 'react';

const KEYBOARD_GUARD_MS = 600;

/**
 * Prevents browser / Android WebView virtual-keyboard auto-scrolling from shifting
 * `window.scrollY` while a fixed/top-layer popover with a focused input is open.
 *
 * Mobile Chromium (including Android WebView) runs a compositor-driven smooth scroll
 * (`ScrollFocusedEditableElementIntoView`) whenever the viewport resizes for the soft
 * keyboard—even for inputs inside `position: fixed` top-layer popovers. To prevent both
 * drift and visible scroll-then-snapback jank:
 * - On coarse-pointer (mobile/touch) devices, temporarily sets `overflow: hidden` on
 *   `document.documentElement` (preserving `window.scrollY` and `position: sticky` without
 *   scrollbar layout shift) so the compositor does not animate the root viewport.
 * - Listens to `window` `scroll`/`scrollend`/`resize` and `visualViewport` `resize`/`scroll`,
 *   plus a short `requestAnimationFrame` guard during keyboard resize, snapping back via
 *   `behavior: 'instant'` on the very first frame if any programmatic scroll occurs.
 */
export function useLockWindowScrollOnKeyboard(
  active: boolean,
  panelRef: RefObject<HTMLElement | null>
): void {
  useEffect(() => {
    if (!active || typeof window === 'undefined') return;

    let lockedX = window.scrollX;
    let lockedY = window.scrollY;
    let allowUserWheelUntil = 0;
    let rafId: number | null = null;
    let rafGuardUntil = 0;

    const isCoarsePointer =
      typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
    const htmlEl = document.documentElement;
    const prevHtmlOverflow = isCoarsePointer ? htmlEl.style.overflow : null;
    if (isCoarsePointer) {
      htmlEl.style.overflow = 'hidden';
    }

    const handleWheel = (e: WheelEvent) => {
      const target = e.target;
      if (
        target &&
        typeof (target as Node).nodeType === 'number' &&
        panelRef.current?.contains(target as Node)
      ) {
        return;
      }
      allowUserWheelUntil = Date.now() + 300;
    };

    const restoreScroll = () => {
      if (Date.now() < allowUserWheelUntil) {
        lockedX = window.scrollX;
        lockedY = window.scrollY;
        return;
      }
      if (Math.abs(window.scrollY - lockedY) > 0.5 || Math.abs(window.scrollX - lockedX) > 0.5) {
        window.scrollTo({ top: lockedY, left: lockedX, behavior: 'instant' });
      }
    };

    const tickGuard = () => {
      rafId = null;
      restoreScroll();
      if (Date.now() < rafGuardUntil) {
        rafId = window.requestAnimationFrame(tickGuard);
      }
    };

    const startRafGuard = () => {
      restoreScroll();
      rafGuardUntil = Date.now() + KEYBOARD_GUARD_MS;
      if (rafId === null && typeof window.requestAnimationFrame === 'function') {
        rafId = window.requestAnimationFrame(tickGuard);
      }
    };

    const handleFocusIn = (e: FocusEvent) => {
      const target = e.target;
      if (
        target &&
        typeof (target as Node).nodeType === 'number' &&
        panelRef.current?.contains(target as Node)
      ) {
        startRafGuard();
      }
    };

    document.addEventListener('wheel', handleWheel, { passive: true });
    document.addEventListener('focusin', handleFocusIn, { passive: true });
    window.addEventListener('scroll', restoreScroll, { passive: true });
    window.addEventListener('scrollend', restoreScroll, { passive: true });
    window.addEventListener('resize', startRafGuard, { passive: true });
    const vv = window.visualViewport;
    vv?.addEventListener('resize', startRafGuard);
    vv?.addEventListener('scroll', restoreScroll);

    return () => {
      if (rafId !== null && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(rafId);
      }
      if (isCoarsePointer && prevHtmlOverflow !== null) {
        htmlEl.style.overflow = prevHtmlOverflow;
      }
      document.removeEventListener('wheel', handleWheel);
      document.removeEventListener('focusin', handleFocusIn);
      window.removeEventListener('scroll', restoreScroll);
      window.removeEventListener('scrollend', restoreScroll);
      window.removeEventListener('resize', startRafGuard);
      vv?.removeEventListener('resize', startRafGuard);
      vv?.removeEventListener('scroll', restoreScroll);
    };
  }, [active, panelRef]);
}

import { findFloatingPopupSurface } from './floating-scroll-containment';

export interface DialogElementLike {
  getAttribute: (name: string) => string | null;
  style?: { visibility?: string; display?: string };
}

/**
 * Returns true when at least one visible dialog/modal element is present.
 * Parked or hidden shells (such as the pre-mounted mobile player sheet) are ignored.
 */
export function hasOpenModalDialog(
  root: { querySelectorAll: (selector: string) => Iterable<DialogElementLike> } | null | undefined,
  getComputedStyleFn?: (el: DialogElementLike) => { display?: string; visibility?: string }
): boolean {
  if (!root) return false;
  const dialogs = root.querySelectorAll('[role="dialog"], [aria-modal="true"]');
  const resolveStyle:
    | ((el: DialogElementLike) => { display?: string; visibility?: string })
    | undefined =
    getComputedStyleFn ??
    (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
      ? (el: DialogElementLike) =>
          typeof Element !== 'undefined' && el instanceof Element ? window.getComputedStyle(el) : {}
      : undefined);

  for (const dialog of dialogs) {
    if (dialog.getAttribute('aria-hidden') === 'true') continue;
    if (dialog.style?.visibility === 'hidden' || dialog.style?.display === 'none') continue;
    if (resolveStyle) {
      const computed = resolveStyle(dialog);
      if (computed.display === 'none' || computed.visibility === 'hidden') continue;
    }
    return true;
  }
  return false;
}

export const PULL_SLOP_PX = 12;
export const PULL_DIRECTION_RATIO = 1.5;
export const PULL_THRESHOLD_PX = 72;
export const PULL_MAX_VISUAL_PX = 108;

export type PullPhase = 'idle' | 'tracking' | 'pulling' | 'refreshing' | 'cancelled';

export interface PullStartInput {
  x: number;
  y: number;
  scrollY: number;
  touchCount: number;
}

export interface PullMoveInput {
  x: number;
  y: number;
  scrollY: number;
  touchCount: number;
}

export interface PullPreview {
  distance: number;
  progress: number;
  ready: boolean;
}

export interface PullToRefreshController {
  start: (input: PullStartInput) => boolean;
  move: (input: PullMoveInput) => PullPreview | null;
  end: () => boolean;
  cancel: () => void;
  finishRefresh: () => void;
  getPhase: () => PullPhase;
}

/**
 * Applies smooth asymptotic rubber-band damping once past the initial touch slop.
 */
export function computeRubberBandPull(rawDy: number, maxVisualPx = PULL_MAX_VISUAL_PX): number {
  const effective = Math.max(0, rawDy - PULL_SLOP_PX);
  if (effective <= 0 || maxVisualPx <= 0) {
    return 0;
  }
  return maxVisualPx * (1 - Math.exp(-effective / (maxVisualPx * 1.6)));
}

/**
 * Pure, DOM-free state machine for vertical pull-to-refresh from the top of the page.
 */
export function createPullToRefreshController(): PullToRefreshController {
  let phase: PullPhase = 'idle';
  let startX = 0;
  let startY = 0;
  let lastReady = false;

  const resetToIdle = () => {
    phase = 'idle';
    startX = 0;
    startY = 0;
    lastReady = false;
  };

  return {
    start({ x, y, scrollY, touchCount }) {
      if (phase === 'refreshing') {
        return false;
      }
      startX = 0;
      startY = 0;
      lastReady = false;

      if (touchCount !== 1 || scrollY > 0) {
        phase = 'idle';
        return false;
      }

      phase = 'tracking';
      startX = x;
      startY = y;
      return true;
    },

    move({ x, y, scrollY, touchCount }) {
      if (phase === 'idle' || phase === 'cancelled' || phase === 'refreshing') {
        return null;
      }

      if (touchCount !== 1) {
        phase = 'cancelled';
        lastReady = false;
        return null;
      }

      const dx = x - startX;
      const dy = y - startY;

      if (phase === 'tracking') {
        if (scrollY > 0 || dy < 0) {
          phase = 'cancelled';
          return null;
        }
        if (Math.hypot(dx, dy) < PULL_SLOP_PX) {
          return null;
        }
        if (dy > 0 && dy > Math.abs(dx) * PULL_DIRECTION_RATIO) {
          phase = 'pulling';
        } else {
          phase = 'cancelled';
          return null;
        }
      }

      // phase === 'pulling'
      if (scrollY > 0) {
        phase = 'cancelled';
        lastReady = false;
        return null;
      }

      const distance = computeRubberBandPull(dy);
      const progress = Math.min(1, distance / PULL_THRESHOLD_PX);
      const ready = distance >= PULL_THRESHOLD_PX;
      lastReady = ready;
      return { distance, progress, ready };
    },

    end() {
      if (phase === 'pulling' && lastReady) {
        phase = 'refreshing';
        lastReady = false;
        return true;
      }
      if (phase !== 'refreshing') {
        resetToIdle();
      }
      return false;
    },

    cancel() {
      if (phase !== 'refreshing') {
        resetToIdle();
      }
    },

    finishRefresh() {
      resetToIdle();
    },

    getPhase() {
      return phase;
    },
  };
}

/**
 * Returns true when a touch target or UI overlay should not trigger page pull-to-refresh
 * (open Now Playing sheet, open modals, body scroll lock, sliders/explicit opt-outs,
 * focused editable controls, floating popups, or scrolled ancestors).
 */
export function shouldIgnorePullToRefreshTarget(target: EventTarget | null): boolean {
  const targetElement =
    target instanceof Element
      ? target
      : typeof Node !== 'undefined' && target instanceof Node
        ? target.parentElement
        : null;
  if (!targetElement) {
    return true;
  }

  if (typeof document !== 'undefined') {
    if (document.body?.dataset?.mobilePlayerSheetOpen === 'true') {
      return true;
    }
    if (document.body?.style?.overflow === 'hidden') {
      return true;
    }
    if (hasOpenModalDialog(document)) {
      return true;
    }
  }

  if (
    targetElement.closest(
      'input[type="range"], input[type="color"], [role="slider"], [data-ptr-ignore]'
    )
  ) {
    return true;
  }

  const editable = targetElement.closest(
    'input, textarea, [contenteditable="true"], [contenteditable=""]'
  );
  if (editable && typeof document !== 'undefined') {
    const active = document.activeElement;
    if (active && (active === editable || editable.contains(active))) {
      return true;
    }
  }

  if (findFloatingPopupSurface(targetElement) !== null) {
    return true;
  }

  let el: HTMLElement | null =
    targetElement instanceof HTMLElement ? targetElement : targetElement.parentElement;
  while (el && el !== document.documentElement && el !== document.body) {
    if (el.scrollTop > 0) {
      const overflowY = window.getComputedStyle(el).overflowY;
      if (overflowY === 'auto' || overflowY === 'scroll') {
        return true;
      }
    }
    el = el.parentElement;
  }

  return false;
}

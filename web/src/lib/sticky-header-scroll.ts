export const STICKY_HEADER_SCROLL_FADE_PX = 56;
export const PAGE_HEADER_SCRIM_SCROLL_FADE_PX = 240;
export const STICKY_HEADER_UP_REVEAL_DEADZONE_PX = 8;
export const STICKY_HEADER_HIDDEN_EPSILON = 0.05;

/**
 * Computes the [0, 1] opacity progress for the fixed top scroll scrim over a wider
 * distance than the sticky header title fade so the page top glow reveals progressively
 * in lockstep with scrolling (matching the CSS scroll-driven animation range).
 */
export function computePageHeaderScrimProgress(scrollY: number): number {
  return Math.max(0, Math.min(1, scrollY / PAGE_HEADER_SCRIM_SCROLL_FADE_PX));
}

export interface StickyControlsScrollState {
  lastScrollY: number;
  hiddenOffsetPx: number;
  upwardAccumPx: number;
}

export interface StickyControlsScrollMetrics {
  scrollY: number;
  innerHeight?: number;
  scrollHeight?: number;
}

export interface StickyControlsScrollResult {
  visibility: number;
  hidden: boolean;
}

export function createStickyControlsScrollState(initialScrollY = 0): StickyControlsScrollState {
  const clampedY = Math.max(0, initialScrollY);
  return {
    lastScrollY: clampedY,
    hiddenOffsetPx: Math.min(STICKY_HEADER_SCROLL_FADE_PX, clampedY),
    upwardAccumPx: 0,
  };
}

/**
 * Updates directional scroll visibility for sticky page header controls.
 * - Fades smoothly from 1 -> 0 over `STICKY_HEADER_SCROLL_FADE_PX` when scrolling down.
 * - Ignores tiny upward jitter (< `STICKY_HEADER_UP_REVEAL_DEADZONE_PX`) while hidden.
 * - Smoothly restores visibility 0 -> 1 as the user scrolls back up.
 * - Always guarantees full visibility at the top of the page (`scrollY <= 0`).
 */
export function updateStickyControlsScroll(
  state: StickyControlsScrollState,
  metrics: StickyControlsScrollMetrics
): StickyControlsScrollResult {
  const y = Math.max(0, metrics.scrollY);
  const delta = y - state.lastScrollY;
  state.lastScrollY = y;

  if (y <= 0) {
    state.hiddenOffsetPx = 0;
    state.upwardAccumPx = 0;
    return { visibility: 1, hidden: false };
  }

  const isBottomBounce =
    delta < 0 &&
    typeof metrics.innerHeight === 'number' &&
    typeof metrics.scrollHeight === 'number' &&
    metrics.scrollHeight > metrics.innerHeight &&
    y + metrics.innerHeight >= metrics.scrollHeight - 2;

  if (delta > 0) {
    state.upwardAccumPx = 0;
    state.hiddenOffsetPx = Math.min(STICKY_HEADER_SCROLL_FADE_PX, state.hiddenOffsetPx + delta);
  } else if (delta < 0 && !isBottomBounce) {
    const upDelta = -delta;
    if (state.hiddenOffsetPx >= STICKY_HEADER_SCROLL_FADE_PX) {
      state.upwardAccumPx += upDelta;
      if (state.upwardAccumPx > STICKY_HEADER_UP_REVEAL_DEADZONE_PX) {
        const effectiveUp = state.upwardAccumPx - STICKY_HEADER_UP_REVEAL_DEADZONE_PX;
        state.upwardAccumPx = 0;
        state.hiddenOffsetPx = Math.max(0, state.hiddenOffsetPx - effectiveUp);
      }
    } else {
      state.upwardAccumPx = 0;
      state.hiddenOffsetPx = Math.max(0, state.hiddenOffsetPx - upDelta);
    }
  }

  // Near the top of the page, never stay more hidden than the actual distance scrolled from top.
  if (y < STICKY_HEADER_SCROLL_FADE_PX) {
    state.hiddenOffsetPx = Math.min(state.hiddenOffsetPx, y);
  }

  const visibility = Math.max(
    0,
    Math.min(1, 1 - state.hiddenOffsetPx / STICKY_HEADER_SCROLL_FADE_PX)
  );
  const hidden = visibility <= STICKY_HEADER_HIDDEN_EPSILON;
  return { visibility, hidden };
}

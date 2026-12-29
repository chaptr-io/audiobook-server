export const STICKY_HEADER_SCROLL_FADE_PX = 56;
export const HEADER_SCRIM_SCROLL_START_PX = 120;
export const HEADER_SCRIM_SCROLL_RANGE_PX = 200;

export function computeStickyHeaderScrollProgress(scrollY: number): string {
  const progress = Math.max(0, Math.min(1, scrollY / STICKY_HEADER_SCROLL_FADE_PX));
  return progress.toFixed(3);
}

export function computeHeaderScrimProgress(scrollY: number): string {
  const progress = Math.max(
    0,
    Math.min(1, (scrollY - HEADER_SCRIM_SCROLL_START_PX) / HEADER_SCRIM_SCROLL_RANGE_PX)
  );
  return progress.toFixed(3);
}

/**
 * Initializes `--ambient-scroll-progress` directly on a sticky page header element
 * so route transitions and restored scroll positions start in sync without writing
 * scroll-driven custom properties onto `document.documentElement`.
 */
export function syncStickyHeaderScrollProgress(el: HTMLElement | null): void {
  if (!el || typeof window === 'undefined') return;
  el.style.setProperty(
    '--ambient-scroll-progress',
    computeStickyHeaderScrollProgress(window.scrollY)
  );
}

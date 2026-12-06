import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

export interface VirtualRangeInput {
  count: number;
  rowHeight: number;
  scrollTop: number;
  viewportHeight: number;
  containerTop: number;
  overscan?: number;
}

export interface VirtualRange {
  startIndex: number;
  endIndex: number;
  topPadding: number;
  bottomPadding: number;
  totalHeight: number;
}

/**
 * Computes the visible row index range and spacer padding for a window-scrolled list.
 */
export function computeVirtualRange({
  count,
  rowHeight,
  scrollTop,
  viewportHeight,
  containerTop,
  overscan = 4,
}: VirtualRangeInput): VirtualRange {
  if (count <= 0 || rowHeight <= 0) {
    return {
      startIndex: 0,
      endIndex: -1,
      topPadding: 0,
      bottomPadding: 0,
      totalHeight: 0,
    };
  }

  const totalHeight = count * rowHeight;
  const relativeTop = scrollTop - containerTop;
  const relativeBottom = relativeTop + viewportHeight;

  const rawStart = Math.floor(relativeTop / rowHeight) - overscan;
  const rawEnd = Math.ceil(relativeBottom / rowHeight) + overscan;

  const startIndex = Math.max(0, Math.min(count - 1, rawStart));
  const endIndex = Math.max(startIndex, Math.min(count - 1, rawEnd));

  const topPadding = startIndex * rowHeight;
  const bottomPadding = Math.max(0, (count - 1 - endIndex) * rowHeight);

  return {
    startIndex,
    endIndex,
    topPadding,
    bottomPadding,
    totalHeight,
  };
}

/**
 * Matches the responsive CSS grid breakpoints used on LibraryPage:
 * `grid-cols-2 sm:grid-cols-[repeat(auto-fill,minmax(var(--book-card-size),1fr))]` with `gap-4` (16px).
 */
export function computeGridColumnCount(
  containerWidth: number,
  cardSizePx: number,
  gapPx = 16,
  mobileBreakpointPx = 640,
  windowWidth?: number
): number {
  if (containerWidth <= 0) return 2;
  if (windowWidth !== undefined && windowWidth < mobileBreakpointPx) return 2;
  return Math.max(1, Math.floor((containerWidth + gapPx) / (cardSizePx + gapPx)));
}

/**
 * Module-level cache of the last non-zero container width measured for a given windowWidth.
 * Prevents newly mounted virtualized grids from flashing a 2-column width=0 layout before
 * useLayoutEffect measures the DOM element.
 */
let lastMeasuredContainer: { windowWidth: number; width: number } | null = null;

export function recordMeasuredContainerWidth(windowWidth: number, width: number): void {
  if (width > 0 && windowWidth > 0) {
    lastMeasuredContainer = { windowWidth, width };
  }
}

export function getCachedContainerWidth(windowWidth: number): number {
  return lastMeasuredContainer && lastMeasuredContainer.windowWidth === windowWidth
    ? lastMeasuredContainer.width
    : 0;
}

export function resetCachedContainerWidth(): void {
  lastMeasuredContainer = null;
}

/**
 * Tracks a container element's clientWidth and the current window.innerWidth.
 */
export function useContainerWidth(ref: RefObject<HTMLElement | null>): {
  width: number;
  windowWidth: number;
} {
  const [size, setSize] = useState<{ width: number; windowWidth: number }>(() => {
    const windowWidth = typeof window !== 'undefined' ? window.innerWidth : 1024;
    return {
      width: getCachedContainerWidth(windowWidth),
      windowWidth,
    };
  });
  const observedElRef = useRef<HTMLElement | null>(null);
  const observerRef = useRef<ResizeObserver | null>(null);

  const measure = useCallback(() => {
    const el = ref.current;
    const nextWidth = el ? el.clientWidth : 0;
    const nextWindowWidth = typeof window !== 'undefined' ? window.innerWidth : 1024;
    recordMeasuredContainerWidth(nextWindowWidth, nextWidth);
    setSize((prev) =>
      prev.width === nextWidth && prev.windowWidth === nextWindowWidth
        ? prev
        : { width: nextWidth, windowWidth: nextWindowWidth }
    );
  }, [ref]);

  // Attach / re-attach ResizeObserver whenever ref.current mounts, unmounts, or swaps
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === observedElRef.current) return;

    observerRef.current?.disconnect();
    observerRef.current = null;
    observedElRef.current = el;

    if (el && typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(measure);
      observer.observe(el);
      observerRef.current = observer;
    }
    measure();
  });

  // Global window resize listener + unmount cleanup
  useEffect(() => {
    window.addEventListener('resize', measure, { passive: true });
    return () => {
      observerRef.current?.disconnect();
      observerRef.current = null;
      observedElRef.current = null;
      window.removeEventListener('resize', measure);
    };
  }, [measure]);

  return size;
}

/**
 * Resolves the combined sticky header + mobile nav offset from CSS custom property strings.
 */
export function resolveStickyHeaderOffset(
  headerHeightRaw: string,
  mobileNavHeightRaw: string,
  fallback = 88
): number {
  const headerHeight = Number.parseFloat(headerHeightRaw);
  const mobileNavHeight = Number.parseFloat(mobileNavHeightRaw);
  const total =
    (Number.isFinite(headerHeight) && headerHeight > 0 ? headerHeight : 0) +
    (Number.isFinite(mobileNavHeight) && mobileNavHeight > 0 ? mobileNavHeight : 0);
  return total > 0 ? total : fallback;
}

function readStickyHeaderOffset(): number {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 88;
  const styles = getComputedStyle(document.documentElement);
  return resolveStickyHeaderOffset(
    styles.getPropertyValue('--app-header-height').trim(),
    styles.getPropertyValue('--app-mobile-nav-height').trim()
  );
}

export interface UseWindowVirtualizerOptions {
  count: number;
  rowHeight: number;
  containerRef: RefObject<HTMLElement | null>;
  overscan?: number;
}

export interface UseWindowVirtualizerResult extends VirtualRange {
  scrollToIndex: (index: number, behavior?: ScrollBehavior) => void;
}

/**
 * Window-scroll virtualizer for large grids and tables without an inner scroll container.
 */
export function useWindowVirtualizer({
  count,
  rowHeight,
  containerRef,
  overscan = 4,
}: UseWindowVirtualizerOptions): UseWindowVirtualizerResult {
  const [viewport, setViewport] = useState<{
    scrollTop: number;
    viewportHeight: number;
    containerTop: number;
  }>(() => ({
    scrollTop: typeof window !== 'undefined' ? window.scrollY : 0,
    viewportHeight: typeof window !== 'undefined' ? window.innerHeight : 900,
    containerTop: 0,
  }));

  const rafRef = useRef<number | null>(null);

  useLayoutEffect(() => {
    if (count <= 0 || rowHeight <= 0) return;

    const measure = () => {
      rafRef.current = null;
      const el = containerRef.current;
      const scrollTop = window.scrollY;
      const viewportHeight = window.innerHeight;
      const containerTop = el ? el.getBoundingClientRect().top + scrollTop : 0;

      setViewport((prev) =>
        prev.scrollTop === scrollTop &&
        prev.viewportHeight === viewportHeight &&
        Math.abs(prev.containerTop - containerTop) < 1
          ? prev
          : { scrollTop, viewportHeight, containerTop }
      );
    };

    const scheduleMeasure = () => {
      if (rafRef.current !== null) return;
      rafRef.current = window.requestAnimationFrame(measure);
    };

    measure();
    window.addEventListener('scroll', scheduleMeasure, { passive: true });
    window.addEventListener('resize', scheduleMeasure, { passive: true });

    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      window.removeEventListener('scroll', scheduleMeasure);
      window.removeEventListener('resize', scheduleMeasure);
    };
  }, [containerRef, count, rowHeight]);

  const range = computeVirtualRange({
    count,
    rowHeight,
    scrollTop: viewport.scrollTop,
    viewportHeight: viewport.viewportHeight,
    containerTop: viewport.containerTop,
    overscan,
  });

  const scrollToIndex = useCallback(
    (index: number, behavior: ScrollBehavior = 'smooth') => {
      if (typeof window === 'undefined' || count <= 0 || rowHeight <= 0) return;
      const clampedIndex = Math.max(0, Math.min(count - 1, index));
      const el = containerRef.current;
      const containerTop = el ? el.getBoundingClientRect().top + window.scrollY : 0;
      const headerOffset = readStickyHeaderOffset();
      const targetTop = containerTop + clampedIndex * rowHeight - headerOffset - 12;
      window.scrollTo({ top: Math.max(0, targetTop), behavior });
    },
    [containerRef, count, rowHeight]
  );

  return {
    ...range,
    scrollToIndex,
  };
}

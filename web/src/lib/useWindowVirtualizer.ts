import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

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

export interface VariableVirtualRangeInput {
  count: number;
  defaultRowHeight: number;
  measuredHeights: ReadonlyMap<number, number>;
  offsets?: readonly number[];
  scrollTop: number;
  viewportHeight: number;
  containerTop: number;
  overscan?: number;
}

const EMPTY_VIRTUAL_RANGE: VirtualRange = {
  startIndex: 0,
  endIndex: -1,
  topPadding: 0,
  bottomPadding: 0,
  totalHeight: 0,
};

/**
 * Builds cumulative row top offsets of length `count + 1` where `offsets[i]` is
 * the vertical offset of row `i` and `offsets[count]` is the total height.
 */
export function buildRowOffsets(
  count: number,
  defaultRowHeight: number,
  measuredHeights: ReadonlyMap<number, number>
): number[] {
  if (count <= 0 || defaultRowHeight <= 0) {
    return [0];
  }
  const offsets = new Array<number>(count + 1);
  offsets[0] = 0;
  let running = 0;
  for (let i = 0; i < count; i++) {
    const measured = measuredHeights.get(i);
    const height =
      measured !== undefined && Number.isFinite(measured) && measured > 0
        ? measured
        : defaultRowHeight;
    running += height;
    offsets[i + 1] = running;
  }
  return offsets;
}

/**
 * Binary-searches cumulative row offsets to find the row index containing `offset`.
 */
export function findRowIndexAtOffset(offsets: readonly number[], offset: number): number {
  const count = offsets.length - 1;
  if (count <= 0) return 0;
  if (offset <= 0) return 0;
  if (offset >= offsets[count]!) return count - 1;

  let lo = 0;
  let hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offsets[mid]! <= offset) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo;
}

/**
 * Computes the visible row index range and spacer padding for a window-scrolled list
 * with variable measured row heights.
 */
export function computeVariableVirtualRange({
  count,
  defaultRowHeight,
  measuredHeights,
  offsets: providedOffsets,
  scrollTop,
  viewportHeight,
  containerTop,
  overscan = 4,
}: VariableVirtualRangeInput): VirtualRange {
  if (count <= 0 || defaultRowHeight <= 0) {
    return EMPTY_VIRTUAL_RANGE;
  }

  const offsets =
    providedOffsets && providedOffsets.length === count + 1
      ? providedOffsets
      : buildRowOffsets(count, defaultRowHeight, measuredHeights);

  const totalHeight = offsets[count]!;
  const relativeTop = scrollTop - containerTop;
  const relativeBottom = relativeTop + viewportHeight;

  const visibleStart = relativeTop <= 0 ? 0 : findRowIndexAtOffset(offsets, relativeTop);
  const visibleEnd =
    relativeBottom <= 0
      ? 0
      : relativeBottom >= totalHeight
        ? count - 1
        : findRowIndexAtOffset(offsets, relativeBottom);

  const startIndex = Math.max(0, visibleStart - overscan);
  const endIndex = Math.max(startIndex, Math.min(count - 1, visibleEnd + overscan));

  const topPadding = offsets[startIndex]!;
  const bottomPadding = Math.max(0, totalHeight - offsets[endIndex + 1]!);

  return {
    startIndex,
    endIndex,
    topPadding,
    bottomPadding,
    totalHeight,
  };
}

function areVirtualRangesEqual(a: VirtualRange, b: VirtualRange): boolean {
  return (
    a.startIndex === b.startIndex &&
    a.endIndex === b.endIndex &&
    Math.abs(a.topPadding - b.topPadding) < 0.5 &&
    Math.abs(a.bottomPadding - b.bottomPadding) < 0.5 &&
    Math.abs(a.totalHeight - b.totalHeight) < 0.5
  );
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
  const measureRafRef = useRef<number | null>(null);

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

  const scheduleMeasure = useCallback(() => {
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      measure();
      return;
    }
    if (measureRafRef.current !== null) return;
    measureRafRef.current = window.requestAnimationFrame(() => {
      measureRafRef.current = null;
      measure();
    });
  }, [measure]);

  // Attach / re-attach ResizeObserver whenever ref.current mounts, unmounts, or swaps
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === observedElRef.current) return;

    observerRef.current?.disconnect();
    observerRef.current = null;
    observedElRef.current = el;

    if (el && typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(scheduleMeasure);
      observer.observe(el);
      observerRef.current = observer;
    }
    scheduleMeasure();
  });

  // Global window resize listener + unmount cleanup
  useEffect(() => {
    window.addEventListener('resize', scheduleMeasure, { passive: true });
    return () => {
      observerRef.current?.disconnect();
      observerRef.current = null;
      observedElRef.current = null;
      if (measureRafRef.current !== null) {
        window.cancelAnimationFrame(measureRafRef.current);
        measureRafRef.current = null;
      }
      window.removeEventListener('resize', scheduleMeasure);
    };
  }, [scheduleMeasure]);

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
  /** Optional key that clears cached per-row height measurements when ordering/layout changes. */
  resetKey?: string | number;
}

export interface UseWindowVirtualizerResult extends VirtualRange {
  scrollToIndex: (index: number, behavior?: ScrollBehavior) => void;
}

/**
 * Window-scroll virtualizer for large grids and tables without an inner scroll container.
 * Measures actual rendered row heights so variable-height rows (e.g., 1- vs 2-line titles,
 * font scaling, optional metadata lines) never jump or jerk when scrolling past row boundaries.
 */
export function useWindowVirtualizer({
  count,
  rowHeight,
  containerRef,
  overscan = 4,
  resetKey,
  rowGapPx,
}: UseWindowVirtualizerOptions & { rowGapPx?: number }): UseWindowVirtualizerResult {
  const measuredHeightsRef = useRef<Map<number, number>>(new Map());
  const offsetsRef = useRef<number[]>([0]);
  const lastResetSigRef = useRef<string | null>(null);
  const viewportRef = useRef<{
    scrollTop: number;
    viewportHeight: number;
    containerTop: number;
  }>({
    scrollTop: typeof window !== 'undefined' ? window.scrollY : 0,
    viewportHeight: typeof window !== 'undefined' ? window.innerHeight : 900,
    containerTop: 0,
  });

  const resetSig = `${rowHeight}:${resetKey ?? ''}`;
  let offsetsInvalidated = false;
  if (lastResetSigRef.current !== resetSig) {
    lastResetSigRef.current = resetSig;
    measuredHeightsRef.current.clear();
    offsetsRef.current = buildRowOffsets(count, rowHeight, measuredHeightsRef.current);
    offsetsInvalidated = true;
  } else if (offsetsRef.current.length !== count + 1) {
    if (measuredHeightsRef.current.size > 0) {
      for (const key of measuredHeightsRef.current.keys()) {
        if (key >= count) measuredHeightsRef.current.delete(key);
      }
    }
    offsetsRef.current = buildRowOffsets(count, rowHeight, measuredHeightsRef.current);
    offsetsInvalidated = true;
  }

  const [range, setRange] = useState<VirtualRange>(() =>
    computeVariableVirtualRange({
      count,
      defaultRowHeight: rowHeight,
      measuredHeights: measuredHeightsRef.current,
      offsets: offsetsRef.current,
      scrollTop: viewportRef.current.scrollTop,
      viewportHeight: viewportRef.current.viewportHeight,
      containerTop: viewportRef.current.containerTop,
      overscan,
    })
  );

  const effectiveRange =
    count <= 0 || rowHeight <= 0
      ? EMPTY_VIRTUAL_RANGE
      : offsetsInvalidated ||
          range.endIndex >= count ||
          range.startIndex >= count ||
          range.endIndex < range.startIndex
        ? computeVariableVirtualRange({
            count,
            defaultRowHeight: rowHeight,
            measuredHeights: measuredHeightsRef.current,
            offsets: offsetsRef.current,
            scrollTop: viewportRef.current.scrollTop,
            viewportHeight: viewportRef.current.viewportHeight,
            containerTop: viewportRef.current.containerTop,
            overscan,
          })
        : range;

  const rafRef = useRef<number | null>(null);

  useLayoutEffect(() => {
    const el = containerRef.current;
    const prevOverflowAnchor = el ? el.style.overflowAnchor : '';
    if (el) {
      el.style.overflowAnchor = 'none';
    }

    if (count <= 0 || rowHeight <= 0) {
      setRange((prev) =>
        areVirtualRangesEqual(prev, EMPTY_VIRTUAL_RANGE) ? prev : EMPTY_VIRTUAL_RANGE
      );
      return () => {
        if (el) {
          el.style.overflowAnchor = prevOverflowAnchor;
        }
      };
    }

    const measureViewport = () => {
      rafRef.current = null;
      const currentEl = containerRef.current;
      const scrollTop = window.scrollY;
      const viewportHeight = window.innerHeight;
      const containerTop = currentEl ? currentEl.getBoundingClientRect().top + scrollTop : 0;

      viewportRef.current = { scrollTop, viewportHeight, containerTop };

      const nextRange = computeVariableVirtualRange({
        count,
        defaultRowHeight: rowHeight,
        measuredHeights: measuredHeightsRef.current,
        offsets: offsetsRef.current,
        scrollTop,
        viewportHeight,
        containerTop,
        overscan,
      });

      setRange((prev) => (areVirtualRangesEqual(prev, nextRange) ? prev : nextRange));
    };

    const scheduleMeasure = () => {
      if (rafRef.current !== null) return;
      rafRef.current = window.requestAnimationFrame(measureViewport);
    };

    measureViewport();
    window.addEventListener('scroll', scheduleMeasure, { passive: true });
    window.addEventListener('resize', scheduleMeasure, { passive: true });

    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      window.removeEventListener('scroll', scheduleMeasure);
      window.removeEventListener('resize', scheduleMeasure);
      if (el) {
        el.style.overflowAnchor = prevOverflowAnchor;
      }
    };
  }, [containerRef, count, overscan, resetKey, rowHeight]);

  // Measure actual rendered row heights synchronously before paint so spacer padding matches
  // real DOM heights and unvisited rows mounting above the viewport compensate scrollY cleanly.
  useLayoutEffect(() => {
    if (count <= 0 || rowHeight <= 0 || effectiveRange.endIndex < effectiveRange.startIndex) {
      return;
    }

    const el = containerRef.current;
    if (!el) return;

    const rowElements: HTMLElement[] = [];
    for (let i = 0; i < el.children.length; i++) {
      const child = el.children[i];
      if (child instanceof HTMLElement && child.getAttribute('aria-hidden') !== 'true') {
        rowElements.push(child);
      }
    }

    if (rowElements.length === 0) return;

    let scrollTop = window.scrollY;
    const viewportHeight = window.innerHeight;
    const containerTop = el.getBoundingClientRect().top + scrollTop;
    const relativeTop = scrollTop - containerTop;
    const prevOffsets = offsetsRef.current;

    let firstChangedRowIdx = count;
    let aboveViewportDelta = 0;

    for (let k = 0; k < rowElements.length; k++) {
      const rowIdx = effectiveRange.startIndex + k;
      if (rowIdx > effectiveRange.endIndex || rowIdx >= count) break;

      const child = rowElements[k]!;
      const rect = child.getBoundingClientRect();
      if (rect.height <= 0) continue;

      const marginBottom =
        rowGapPx !== undefined
          ? rowGapPx
          : child.tagName === 'TR'
            ? 0
            : Number.parseFloat(getComputedStyle(child).marginBottom) || 0;
      const measured = rect.height + marginBottom;
      const prevHeight = measuredHeightsRef.current.get(rowIdx) ?? rowHeight;
      const delta = measured - prevHeight;

      if (Math.abs(delta) >= 0.5) {
        measuredHeightsRef.current.set(rowIdx, measured);
        if (rowIdx < firstChangedRowIdx) {
          firstChangedRowIdx = rowIdx;
        }

        const prevRowBottom = (prevOffsets[rowIdx] ?? rowIdx * rowHeight) + prevHeight;
        if (scrollTop > 0 && prevRowBottom <= relativeTop) {
          aboveViewportDelta += delta;
        }
      }
    }

    if (firstChangedRowIdx >= count) return;

    // Incremental offset update from firstChangedRowIdx instead of full O(N) rebuild from 0
    const nextOffsets =
      prevOffsets.length === count + 1 ? prevOffsets.slice() : new Array<number>(count + 1);
    if (prevOffsets.length !== count + 1) {
      nextOffsets[0] = 0;
      firstChangedRowIdx = 0;
    }
    let running = nextOffsets[firstChangedRowIdx] ?? 0;
    for (let i = firstChangedRowIdx; i < count; i++) {
      running += measuredHeightsRef.current.get(i) ?? rowHeight;
      nextOffsets[i + 1] = running;
    }
    offsetsRef.current = nextOffsets;

    if (Math.abs(aboveViewportDelta) >= 0.5 && scrollTop > 0) {
      const nextScrollTop = Math.max(0, scrollTop + aboveViewportDelta);
      window.scrollTo({ top: nextScrollTop, left: window.scrollX, behavior: 'instant' });
      scrollTop = window.scrollY;
    }

    viewportRef.current = { scrollTop, viewportHeight, containerTop };

    const nextRange = computeVariableVirtualRange({
      count,
      defaultRowHeight: rowHeight,
      measuredHeights: measuredHeightsRef.current,
      offsets: offsetsRef.current,
      scrollTop,
      viewportHeight,
      containerTop,
      overscan,
    });

    setRange((prev) => (areVirtualRangesEqual(prev, nextRange) ? prev : nextRange));
  }, [
    containerRef,
    count,
    effectiveRange.endIndex,
    effectiveRange.startIndex,
    overscan,
    resetKey,
    rowGapPx,
    rowHeight,
  ]);

  const scrollToIndex = useCallback(
    (index: number, behavior: ScrollBehavior = 'smooth') => {
      if (typeof window === 'undefined' || count <= 0 || rowHeight <= 0) return;
      const clampedIndex = Math.max(0, Math.min(count - 1, index));
      const el = containerRef.current;
      const containerTop = el ? el.getBoundingClientRect().top + window.scrollY : 0;
      const headerOffset = readStickyHeaderOffset();
      const rowOffset = offsetsRef.current[clampedIndex] ?? clampedIndex * rowHeight;
      const targetTop = containerTop + rowOffset - headerOffset - 12;
      window.scrollTo({ top: Math.max(0, targetTop), behavior });
    },
    [containerRef, count, rowHeight]
  );

  return {
    ...effectiveRange,
    scrollToIndex,
  };
}

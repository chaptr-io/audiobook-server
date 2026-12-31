import {
  observeElementRect,
  observeWindowRect,
  useVirtualizer as useTanStackVirtualizer,
  useWindowVirtualizer as useTanStackWindowVirtualizer,
  type Rect,
  type ScrollToOptions,
  type VirtualItem,
  type Virtualizer,
} from '@tanstack/react-virtual';
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export type { VirtualItem, Virtualizer };

export interface VirtualRange {
  startIndex: number;
  endIndex: number;
  topPadding: number;
  bottomPadding: number;
  totalHeight: number;
}

const EMPTY_VIRTUAL_RANGE: VirtualRange = {
  startIndex: 0,
  endIndex: -1,
  topPadding: 0,
  bottomPadding: 0,
  totalHeight: 0,
};

/**
 * Computes responsive grid column count matching Tailwind's sm: breakpoint (640px).
 * Below 640px, uses 2 columns (standard mobile grid).
 * At or above 640px, fits as many columns of at least `cardSizePx` as containerWidth allows.
 */
export function computeGridColumnCount(
  containerWidth: number,
  cardSizePx: number,
  gapPx = 16,
  mobileBreakpoint = 640,
  windowWidth?: number
): number {
  const effectiveWindowWidth =
    windowWidth ?? (typeof window !== 'undefined' ? window.innerWidth : 1024);
  if (effectiveWindowWidth < mobileBreakpoint) {
    return 2;
  }
  if (containerWidth <= 0) {
    return 2;
  }
  return Math.max(1, Math.floor((containerWidth + gapPx) / (cardSizePx + gapPx)));
}

// Cache the last measured container width alongside the window width so remounting
// grids/views after back-navigation or view switches start at the exact real column
// count on frame 1 instead of flashing from 2 columns to N columns.
let lastMeasuredContainerWidth = 0;
let lastMeasuredWindowWidth = 0;

export function recordMeasuredContainerWidth(windowWidth: number, width: number): void {
  if (windowWidth > 0 && width > 0) {
    lastMeasuredWindowWidth = windowWidth;
    lastMeasuredContainerWidth = width;
  }
}

export function getCachedContainerWidth(windowWidth: number): number {
  if (
    windowWidth > 0 &&
    lastMeasuredWindowWidth === windowWidth &&
    lastMeasuredContainerWidth > 0
  ) {
    return lastMeasuredContainerWidth;
  }
  return 0;
}

export function resetCachedContainerWidth(): void {
  lastMeasuredContainerWidth = 0;
  lastMeasuredWindowWidth = 0;
}

/**
 * Tracks a container element's width (via ResizeObserver) and current window innerWidth.
 */
export function useContainerWidth(ref: RefObject<HTMLElement | null>): {
  width: number;
  windowWidth: number;
} {
  const [size, setSize] = useState(() => {
    const winWidth = typeof window !== 'undefined' ? window.innerWidth : 1024;
    return {
      width: getCachedContainerWidth(winWidth),
      windowWidth: winWidth,
    };
  });

  const observedElRef = useRef<HTMLElement | null>(null);
  const roRef = useRef<ResizeObserver | null>(null);

  const update = useCallback(() => {
    if (typeof window === 'undefined') return;
    const el = ref.current;
    const winWidth = window.innerWidth;
    const measuredWidth = el ? el.clientWidth : 0;
    const width = measuredWidth > 0 ? measuredWidth : getCachedContainerWidth(winWidth);
    if (measuredWidth > 0) {
      recordMeasuredContainerWidth(winWidth, measuredWidth);
    }
    setSize((prev) =>
      prev.width === width && prev.windowWidth === winWidth
        ? prev
        : { width, windowWidth: winWidth }
    );
  }, [ref]);

  useLayoutEffect(() => {
    if (typeof window === 'undefined') return;
    window.addEventListener('resize', update, { passive: true });
    return () => {
      window.removeEventListener('resize', update);
      roRef.current?.disconnect();
      roRef.current = null;
      observedElRef.current = null;
    };
  }, [update]);

  // Re-attach ResizeObserver whenever a conditionally mounted container attaches/swaps.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === observedElRef.current) return;
    roRef.current?.disconnect();
    roRef.current = null;
    observedElRef.current = el;
    if (el && typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      roRef.current = ro;
    }
    update();
  });

  return size;
}

/**
 * Resolves total sticky top chrome height from CSS custom property values
 * (`--app-header-height` and `--app-mobile-nav-height`).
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

function useDisableOverflowAnchor(containerRef: RefObject<HTMLElement | null>): void {
  const anchoredRef = useRef<{ el: HTMLElement; prev: string } | null>(null);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (anchoredRef.current?.el === el) return;
    if (anchoredRef.current) {
      anchoredRef.current.el.style.overflowAnchor = anchoredRef.current.prev;
      anchoredRef.current = null;
    }
    if (el) {
      const prev = el.style.overflowAnchor;
      el.style.overflowAnchor = 'none';
      anchoredRef.current = { el, prev };
    }
  });

  useLayoutEffect(() => {
    return () => {
      if (anchoredRef.current) {
        anchoredRef.current.el.style.overflowAnchor = anchoredRef.current.prev;
        anchoredRef.current = null;
      }
    };
  }, []);
}

/**
 * Tracks a container's document top offset (`scrollMargin`) for window-scrolled virtualizers.
 */
function useScrollMargin(
  containerRef: RefObject<HTMLElement | null>,
  depsKey?: string | number,
  enabled = true
): number {
  const [scrollMargin, setScrollMargin] = useState(0);
  const observedElRef = useRef<HTMLElement | null>(null);
  const roRef = useRef<ResizeObserver | null>(null);

  const measure = useCallback(() => {
    if (typeof window === 'undefined') return;
    const el = containerRef.current;
    if (!el) return;
    const top = Math.max(0, Math.round(el.getBoundingClientRect().top + window.scrollY));
    setScrollMargin((prev) => (Math.abs(prev - top) < 1 ? prev : top));
  }, [containerRef]);

  const attachObservers = useCallback(
    (el: HTMLElement | null) => {
      roRef.current?.disconnect();
      roRef.current = null;
      observedElRef.current = el;
      if (!el || typeof ResizeObserver === 'undefined' || typeof document === 'undefined') {
        return;
      }
      const ro = new ResizeObserver(measure);
      let ancestor: HTMLElement | null = el.parentElement;
      let depth = 0;
      while (ancestor && depth < 8) {
        ro.observe(ancestor);
        if (ancestor.tagName === 'MAIN' || ancestor === document.body) break;
        ancestor = ancestor.parentElement;
        depth += 1;
      }
      if (document.body) {
        ro.observe(document.body);
      }
      roRef.current = ro;
    },
    [measure]
  );

  useLayoutEffect(() => {
    if (!enabled) {
      roRef.current?.disconnect();
      roRef.current = null;
      observedElRef.current = null;
      return;
    }
    attachObservers(containerRef.current);
    measure();
    window.addEventListener('resize', measure, { passive: true });
    return () => {
      roRef.current?.disconnect();
      roRef.current = null;
      observedElRef.current = null;
      window.removeEventListener('resize', measure);
    };
  }, [attachObservers, containerRef, depsKey, enabled, measure]);

  useLayoutEffect(() => {
    if (!enabled) return;
    const el = containerRef.current;
    if (el !== observedElRef.current) {
      attachObservers(el);
      measure();
    }
  });

  return scrollMargin;
}

/**
 * Wrapper around TanStack's `observeWindowRect` that preserves a fallback height in headless
 * test DOMs (such as happy-dom) where `window.innerHeight` may be 0.
 */
function observeWindowRectSafe(
  instance: Virtualizer<Window, Element>,
  cb: (rect: Rect) => void
): (() => void) | void {
  return observeWindowRect(instance, (rect) => {
    if (rect.height <= 0) {
      cb({ width: rect.width || 1024, height: 900 });
    } else {
      cb(rect);
    }
  });
}

/**
 * Wrapper around TanStack's `observeElementRect` that preserves a fallback height in headless
 * test DOMs (such as happy-dom) where `getBoundingClientRect()` returns 0x0.
 */
function createObserveElementRectSafe(fallbackHeight: number) {
  return (instance: Virtualizer<HTMLElement, Element>, cb: (rect: Rect) => void) => {
    return observeElementRect(instance, (rect) => {
      if (rect.height <= 0 && rect.width <= 0) {
        cb({ width: 800, height: fallbackHeight });
      } else {
        cb(rect);
      }
    });
  };
}

function readElementBlockSize(element: Element, entry?: ResizeObserverEntry): number {
  const borderBoxSize = entry?.borderBoxSize;
  if (borderBoxSize && borderBoxSize.length > 0) {
    const blockSize = borderBoxSize[0]?.blockSize ?? 0;
    if (blockSize > 0) return blockSize;
  }
  return element.getBoundingClientRect().height;
}

function measureElementHeightSafe(
  element: Element,
  fallbackSize: number,
  extraBottomPx?: number,
  entry?: ResizeObserverEntry
): number {
  const height = readElementBlockSize(element, entry);
  if (height <= 0) {
    return fallbackSize;
  }
  const marginBottom =
    extraBottomPx !== undefined
      ? extraBottomPx
      : element.tagName === 'TR'
        ? 0
        : Number.parseFloat(getComputedStyle(element).marginBottom) || 0;
  return height + marginBottom;
}

export interface UseWindowVirtualizerOptions {
  count: number;
  rowHeight: number;
  containerRef: RefObject<HTMLElement | null>;
  overscan?: number;
  /** Optional key that clears cached per-row height measurements when ordering/layout changes. */
  resetKey?: string | number;
  rowGapPx?: number;
}

export interface UseWindowVirtualizerResult extends VirtualRange {
  scrollToIndex: (index: number, behavior?: ScrollBehavior) => void;
}

/**
 * Window-scroll virtualizer backed by `@tanstack/react-virtual` for grids and tables
 * using top/bottom spacer padding without an inner scroll container.
 */
export function useWindowVirtualizer({
  count,
  rowHeight,
  containerRef,
  overscan = 4,
  resetKey,
  rowGapPx,
}: UseWindowVirtualizerOptions): UseWindowVirtualizerResult {
  const effectiveCount = count > 0 && rowHeight > 0 ? count : 0;
  const scrollMargin = useScrollMargin(containerRef, resetKey, effectiveCount > 0);
  const measuredNodesRef = useRef<WeakMap<HTMLElement, string>>(new WeakMap());

  // oxlint-disable-next-line react/incompatible-library -- TanStack Virtual is intentionally isolated behind this wrapper hook.
  const virtualizer = useTanStackWindowVirtualizer({
    count: effectiveCount,
    estimateSize: () => Math.max(1, rowHeight),
    overscan,
    scrollMargin,
    initialRect: { width: 1024, height: 900 },
    observeElementRect: observeWindowRectSafe,
    measureElement: (el, entry) =>
      measureElementHeightSafe(el, Math.max(1, rowHeight), rowGapPx, entry),
  });

  const lastResetSigRef = useRef<string>(`${rowHeight}:${resetKey ?? ''}:${rowGapPx ?? ''}`);
  useLayoutEffect(() => {
    const sig = `${rowHeight}:${resetKey ?? ''}:${rowGapPx ?? ''}`;
    if (lastResetSigRef.current !== sig) {
      lastResetSigRef.current = sig;
      measuredNodesRef.current = new WeakMap();
      virtualizer.measure();
    }
  }, [resetKey, rowGapPx, rowHeight, virtualizer]);

  // Disable browser scroll-anchoring on the virtual container so spacer changes don't double-adjust.
  useDisableOverflowAnchor(containerRef);

  const virtualItems = virtualizer.getVirtualItems();
  const startIndex = virtualItems.length > 0 ? virtualItems[0]!.index : 0;
  const endIndex = virtualItems.length > 0 ? virtualItems[virtualItems.length - 1]!.index : -1;

  // Measure newly rendered or re-indexed non-spacer child rows without re-measuring unchanged rows.
  useLayoutEffect(() => {
    if (effectiveCount <= 0 || endIndex < startIndex) {
      virtualizer.measureElement(null);
      return;
    }
    const el = containerRef.current;
    if (!el) return;

    const toMeasure: HTMLElement[] = [];
    let k = 0;
    for (let i = 0; i < el.children.length; i++) {
      const child = el.children[i];
      if (!(child instanceof HTMLElement) || child.getAttribute('aria-hidden') === 'true') {
        continue;
      }
      const rowIdx = startIndex + k;
      k += 1;
      if (rowIdx > endIndex || rowIdx >= effectiveCount) break;
      const idxStr = String(rowIdx);
      if (child.dataset.index !== idxStr) {
        child.dataset.index = idxStr;
      }
      if (measuredNodesRef.current.get(child) !== idxStr) {
        measuredNodesRef.current.set(child, idxStr);
        toMeasure.push(child);
      }
    }
    for (const child of toMeasure) {
      virtualizer.measureElement(child);
    }
    return () => {
      virtualizer.measureElement(null);
    };
  }, [
    containerRef,
    effectiveCount,
    endIndex,
    resetKey,
    rowGapPx,
    rowHeight,
    startIndex,
    virtualizer,
  ]);

  const scrollToIndex = useCallback(
    (index: number, behavior: ScrollBehavior = 'smooth') => {
      if (typeof window === 'undefined' || effectiveCount <= 0) return;
      const clampedIndex = Math.max(0, Math.min(effectiveCount - 1, index));
      const headerOffset = readStickyHeaderOffset();
      const offsetInfo = virtualizer.getOffsetForIndex(clampedIndex, 'start');
      if (offsetInfo) {
        window.scrollTo({
          top: Math.max(0, offsetInfo[0] - headerOffset - 12),
          behavior,
        });
      } else {
        virtualizer.scrollToIndex(clampedIndex, { align: 'start', behavior });
      }
    },
    [effectiveCount, virtualizer]
  );

  if (effectiveCount <= 0 || virtualItems.length === 0) {
    return {
      ...EMPTY_VIRTUAL_RANGE,
      scrollToIndex,
    };
  }

  const totalHeight = virtualizer.getTotalSize();
  const topPadding = Math.max(0, virtualItems[0]!.start - scrollMargin);
  const bottomPadding = Math.max(
    0,
    totalHeight - (virtualItems[virtualItems.length - 1]!.end - scrollMargin)
  );

  return {
    startIndex,
    endIndex,
    topPadding,
    bottomPadding,
    totalHeight,
    scrollToIndex,
  };
}

export interface UseVariableWindowVirtualizerOptions {
  count: number;
  estimateSize: (index: number) => number;
  containerRef: RefObject<HTMLElement | null>;
  overscan?: number;
  gap?: number;
  getItemKey?: (index: number) => string | number;
  resetKey?: string | number;
}

export interface UseVariableWindowVirtualizerResult {
  virtualizer: Virtualizer<Window, Element>;
  virtualItems: VirtualItem[];
  totalSize: number;
  scrollMargin: number;
  measureElement: (node: Element | null) => void;
  scrollToIndex: (
    index: number,
    options?: { align?: ScrollToOptions['align']; behavior?: ScrollBehavior }
  ) => void;
}

/**
 * Variable-height window-scroll virtualizer backed by `@tanstack/react-virtual`.
 * Attach `ref={measureElement}` and `data-index={item.index}` to each rendered row.
 */
export function useVariableWindowVirtualizer({
  count,
  estimateSize,
  containerRef,
  overscan = 5,
  gap = 0,
  getItemKey,
  resetKey,
}: UseVariableWindowVirtualizerOptions): UseVariableWindowVirtualizerResult {
  const scrollMargin = useScrollMargin(containerRef, resetKey, count > 0);

  // oxlint-disable-next-line react/incompatible-library -- TanStack Virtual is intentionally isolated behind this wrapper hook.
  const virtualizer = useTanStackWindowVirtualizer({
    count: Math.max(0, count),
    estimateSize,
    overscan,
    gap,
    scrollMargin,
    getItemKey,
    initialRect: { width: 1024, height: 900 },
    observeElementRect: observeWindowRectSafe,
    measureElement: (el, entry) => {
      const idx = Number(el.getAttribute('data-index'));
      const fallback = Number.isFinite(idx) && idx >= 0 ? estimateSize(idx) : 80;
      const height = readElementBlockSize(el, entry);
      return height > 0 ? height : fallback;
    },
  });

  const lastResetKeyRef = useRef(resetKey);
  useLayoutEffect(() => {
    if (lastResetKeyRef.current !== resetKey) {
      lastResetKeyRef.current = resetKey;
      virtualizer.measure();
      // `virtualizer.measure()` clears `itemSizeCache`; re-measure any mounted row
      // nodes immediately so reused or newly attached rows do not collapse back to
      // `estimateSize` (which causes subsequent sections to overlap the list).
      for (const node of Array.from(virtualizer.elementsCache.values())) {
        if (node.isConnected) {
          virtualizer.measureElement(node);
        }
      }
    }
  }, [resetKey, virtualizer]);

  useDisableOverflowAnchor(containerRef);

  const scrollToIndex = useCallback(
    (index: number, options?: { align?: ScrollToOptions['align']; behavior?: ScrollBehavior }) => {
      if (typeof window === 'undefined' || count <= 0) return;
      const clampedIndex = Math.max(0, Math.min(count - 1, index));
      const align = options?.align ?? 'start';
      const behavior = options?.behavior ?? 'smooth';
      if (align === 'start') {
        const headerOffset = readStickyHeaderOffset();
        const offsetInfo = virtualizer.getOffsetForIndex(clampedIndex, 'start');
        if (offsetInfo) {
          window.scrollTo({
            top: Math.max(0, offsetInfo[0] - headerOffset - 12),
            behavior,
          });
          return;
        }
      }
      virtualizer.scrollToIndex(clampedIndex, { align, behavior });
    },
    [count, virtualizer]
  );

  return {
    virtualizer,
    virtualItems: virtualizer.getVirtualItems(),
    totalSize: virtualizer.getTotalSize(),
    scrollMargin,
    measureElement: virtualizer.measureElement,
    scrollToIndex,
  };
}

export interface UseScrollVirtualizerOptions {
  count: number;
  estimateSize: (index: number) => number;
  scrollElementRef?: RefObject<HTMLElement | null>;
  /** Reactive mounted scroll container element (preferred inside Portals or Collapsibles). */
  scrollElement?: HTMLElement | null;
  overscan?: number;
  gap?: number;
  getItemKey?: (index: number) => string | number;
  enabled?: boolean;
  fallbackViewportHeight?: number;
}

export interface UseScrollVirtualizerResult {
  virtualizer: Virtualizer<HTMLElement, Element>;
  virtualItems: VirtualItem[];
  totalSize: number;
  measureElement: (node: Element | null) => void;
  scrollToIndex: (index: number, options?: ScrollToOptions) => void;
}

/**
 * Bounded inner-scroll container virtualizer backed by `@tanstack/react-virtual`.
 * Supports both fixed and dynamically measured variable-height rows.
 */
export function useScrollVirtualizer({
  count,
  estimateSize,
  scrollElementRef,
  scrollElement,
  overscan = 6,
  gap = 0,
  getItemKey,
  enabled = true,
  fallbackViewportHeight = 600,
}: UseScrollVirtualizerOptions): UseScrollVirtualizerResult {
  const observeRect = useCallback(
    (instance: Virtualizer<HTMLElement, Element>, cb: (rect: Rect) => void) =>
      createObserveElementRectSafe(fallbackViewportHeight)(instance, cb),
    [fallbackViewportHeight]
  );

  // oxlint-disable-next-line react/incompatible-library -- TanStack Virtual is intentionally isolated behind this wrapper hook.
  const virtualizer = useTanStackVirtualizer({
    count: enabled ? Math.max(0, count) : 0,
    getScrollElement: () => scrollElement ?? scrollElementRef?.current ?? null,
    estimateSize,
    overscan,
    gap,
    getItemKey,
    enabled,
    initialRect: { width: 800, height: fallbackViewportHeight },
    observeElementRect: observeRect,
    measureElement: (el, entry) => {
      const idx = Number(el.getAttribute('data-index'));
      const fallback = Number.isFinite(idx) && idx >= 0 ? estimateSize(idx) : 48;
      const height = readElementBlockSize(el, entry);
      return height > 0 ? height : fallback;
    },
  });

  const scrollToIndex = useCallback(
    (index: number, options?: ScrollToOptions) => {
      if (count <= 0) return;
      const clampedIndex = Math.max(0, Math.min(count - 1, index));
      virtualizer.scrollToIndex(clampedIndex, options);
    },
    [count, virtualizer]
  );

  return {
    virtualizer,
    virtualItems: virtualizer.getVirtualItems(),
    totalSize: virtualizer.getTotalSize(),
    measureElement: virtualizer.measureElement,
    scrollToIndex,
  };
}

export interface UseInfiniteScrollTriggerOptions {
  virtualItems: readonly VirtualItem[];
  totalCount: number;
  hasMore: boolean;
  isLoading: boolean;
  onLoadMore: () => void;
  threshold?: number;
}

/**
 * Triggers `onLoadMore` automatically when a virtualized list renders near its tail.
 */
export function useInfiniteScrollTrigger({
  virtualItems,
  totalCount,
  hasMore,
  isLoading,
  onLoadMore,
  threshold = 5,
}: UseInfiniteScrollTriggerOptions): void {
  const lastIndex = virtualItems.length > 0 ? virtualItems[virtualItems.length - 1]!.index : -1;

  useEffect(() => {
    if (!hasMore || isLoading || totalCount <= 0 || lastIndex < 0) return;
    if (lastIndex >= totalCount - 1 - threshold) {
      onLoadMore();
    }
  }, [hasMore, isLoading, lastIndex, onLoadMore, threshold, totalCount]);
}

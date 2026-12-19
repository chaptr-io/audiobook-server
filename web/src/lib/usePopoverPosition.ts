import { type CSSProperties, type RefObject, useLayoutEffect, useState } from 'react';

export interface UsePopoverPositionOptions {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  panelRef: RefObject<HTMLElement | null>;
  /** Preferred horizontal edge alignment relative to the anchor. Defaults to 'right'. */
  align?: 'left' | 'right';
  /** Preferred vertical side relative to the anchor. Defaults to 'bottom'. */
  side?: 'bottom' | 'top';
  /** Gap in pixels between the anchor and the popover panel. Defaults to 6. */
  offset?: number;
  /** Minimum breathing room from viewport edges in pixels. Defaults to 8. */
  viewportMargin?: number;
  /** Value that changes when the popover content resizes dynamically (e.g. drill-down view). */
  recomputeKey?: unknown;
  /**
   * Opt-in native top-layer mode (`popover="manual"` + viewport-relative `position: fixed`).
   * Useful when a popover must escape `overflow: hidden` ancestors or modal stacking contexts.
   * Defaults to `false` (anchor-relative `position: absolute`).
   */
  topLayer?: boolean;
  /** Ensure the panel is at least as wide as its anchor trigger (clamped to viewport maxWidth). */
  matchAnchorWidth?: boolean;
  /** Optional upper cap on computed panel `maxHeight` in pixels (still respects viewport space). */
  maxHeightCap?: number;
}

export interface PopoverViewportInsets {
  safeTop: number;
  safeBottom: number;
  headerHeight: number;
  mobileNavHeight: number;
  bottomNavHeight: number;
  playerHeight: number;
}

export interface PopoverVerticalLayoutInput {
  viewportHeight: number;
  anchorTop: number;
  anchorBottom: number;
  naturalHeight: number;
  side: 'bottom' | 'top';
  offset: number;
  viewportMargin: number;
  insets: PopoverViewportInsets;
  maxHeightCap?: number;
}

export interface PopoverVerticalLayout {
  chosenSide: 'bottom' | 'top';
  maxHeight: number;
  spaceAbove: number;
  spaceBelow: number;
}

function readCssPx(styles: CSSStyleDeclaration, propertyName: string): number {
  const parsed = Number.parseFloat(styles.getPropertyValue(propertyName));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * Computes vertical placement (`bottom` vs `top`) and `maxHeight` while respecting
 * fixed top/bottom app chrome (header, mobile nav, bottom nav, and audio player).
 */
export function computePopoverVerticalLayout({
  viewportHeight,
  anchorTop,
  anchorBottom,
  naturalHeight,
  side,
  offset,
  viewportMargin,
  insets,
  maxHeightCap,
}: PopoverVerticalLayoutInput): PopoverVerticalLayout {
  const topInset = Math.max(insets.safeTop, insets.headerHeight + insets.mobileNavHeight);
  const bottomInset = Math.max(insets.safeBottom, insets.bottomNavHeight + insets.playerHeight);

  const spaceBelow = viewportHeight - bottomInset - anchorBottom - offset - viewportMargin;
  const spaceAbove = anchorTop - topInset - offset - viewportMargin;

  const MIN_POPOVER_HEIGHT = 120;
  let chosenSide: 'bottom' | 'top';
  if (side === 'top') {
    chosenSide =
      naturalHeight <= spaceAbove || spaceAbove >= spaceBelow || spaceBelow < MIN_POPOVER_HEIGHT
        ? 'top'
        : 'bottom';
  } else {
    chosenSide =
      naturalHeight <= spaceBelow || spaceBelow >= spaceAbove || spaceAbove < MIN_POPOVER_HEIGHT
        ? 'bottom'
        : 'top';
  }

  const availableHeight = chosenSide === 'bottom' ? spaceBelow : spaceAbove;
  const uncappedMaxHeight = Math.max(MIN_POPOVER_HEIGHT, Math.floor(availableHeight));
  const maxHeight =
    maxHeightCap !== undefined
      ? Math.max(MIN_POPOVER_HEIGHT, Math.min(uncappedMaxHeight, maxHeightCap))
      : uncappedMaxHeight;

  return { chosenSide, maxHeight, spaceAbove, spaceBelow };
}

/**
 * Returns a subtle vertical fade mask when a scrollable popover overflows its maxHeight,
 * signaling that more items are available above and/or below.
 */
export function computePopoverScrollMask(
  scrollTop: number,
  clientHeight: number,
  scrollHeight: number
): string | undefined {
  if (scrollHeight <= clientHeight + 1) return undefined;

  const canScrollUp = scrollTop > 1;
  const canScrollDown = scrollTop + clientHeight < scrollHeight - 1;

  if (canScrollUp && canScrollDown) {
    return 'linear-gradient(to bottom, rgba(0, 0, 0, 0.25) 0px, black 22px, black calc(100% - 22px), rgba(0, 0, 0, 0.25) 100%)';
  }
  if (canScrollDown) {
    return 'linear-gradient(to bottom, black 0px, black calc(100% - 22px), rgba(0, 0, 0, 0.25) 100%)';
  }
  if (canScrollUp) {
    return 'linear-gradient(to bottom, rgba(0, 0, 0, 0.25) 0px, black 22px, black 100%)';
  }
  return undefined;
}

function stylesEqual(a: CSSProperties | null, b: CSSProperties): boolean {
  if (!a) return false;
  return (
    a.position === b.position &&
    a.margin === b.margin &&
    a.left === b.left &&
    a.right === b.right &&
    a.top === b.top &&
    a.bottom === b.bottom &&
    a.marginTop === b.marginTop &&
    a.marginBottom === b.marginBottom &&
    a.minWidth === b.minWidth &&
    a.maxWidth === b.maxWidth &&
    a.maxHeight === b.maxHeight &&
    a.visibility === b.visibility &&
    a.maskImage === b.maskImage &&
    a.WebkitMaskImage === b.WebkitMaskImage
  );
}

/**
 * Computes `position: absolute` inline styles for a popover rendered inside a
 * `position: relative` anchor container so that it never overflows the viewport
 * on mobile, tablet, or desktop screens:
 * - Uses the preferred horizontal alignment when it fits.
 * - Flips to the opposite edge if that fits cleanly flush with the anchor.
 * - Otherwise centers on the anchor and clamps within the viewport margins.
 * - Flips vertically (bottom <-> top) when constrained by viewport or fixed app chrome,
 *   caps `maxHeight` / `maxWidth` to available bounds, and fades overflowing edges.
 */
export function usePopoverPosition({
  open,
  anchorRef,
  panelRef,
  align = 'right',
  side = 'bottom',
  offset = 6,
  viewportMargin = 8,
  recomputeKey,
  topLayer = false,
  matchAnchorWidth = false,
  maxHeightCap,
}: UsePopoverPositionOptions): CSSProperties {
  const [style, setStyle] = useState<CSSProperties | null>(null);

  useLayoutEffect(() => {
    if (!open) {
      setStyle(null);
      return;
    }

    let isScrollable = false;
    let isRecomputing = false;
    let recomputeRafId: number | null = null;
    let scrollMaskRafId: number | null = null;

    const measureScrollMask = (
      panelEl: HTMLElement,
      refreshOverflow: boolean
    ): string | undefined => {
      if (refreshOverflow) {
        const overflowY = window.getComputedStyle(panelEl).overflowY;
        isScrollable = overflowY === 'auto' || overflowY === 'scroll';
      }
      if (!isScrollable) return undefined;
      return computePopoverScrollMask(
        panelEl.scrollTop,
        panelEl.clientHeight,
        panelEl.scrollHeight
      );
    };

    const updateScrollMask = () => {
      const panelEl = panelRef.current;
      if (!panelEl || !isScrollable) return;
      const mask = measureScrollMask(panelEl, false);
      setStyle((prev) =>
        !prev || (prev.maskImage === mask && prev.WebkitMaskImage === mask)
          ? prev
          : { ...prev, maskImage: mask, WebkitMaskImage: mask }
      );
    };

    const scheduleScrollMask = () => {
      if (!isScrollable || scrollMaskRafId !== null) return;
      scrollMaskRafId = window.requestAnimationFrame(() => {
        scrollMaskRafId = null;
        updateScrollMask();
      });
    };

    const recompute = () => {
      const anchorEl = anchorRef.current;
      const panelEl = panelRef.current;
      if (!anchorEl || !panelEl) return;

      isRecomputing = true;
      try {
        const vpWidth = document.documentElement.clientWidth || window.innerWidth;
        const vpHeight = window.innerHeight || document.documentElement.clientHeight;
        const maxWidth = Math.max(120, vpWidth - viewportMargin * 2);

        // Measure unconstrained natural dimensions (respecting viewport maxWidth)
        const prevScrollTop = panelEl.scrollTop;
        const savedDescendantScrollTops: Array<[Element, number]> = [];
        for (const el of panelEl.querySelectorAll('*')) {
          if (el.scrollTop > 0) {
            savedDescendantScrollTops.push([el, el.scrollTop]);
          }
        }
        panelEl.style.maxWidth = `${maxWidth}px`;
        panelEl.style.maxHeight = 'none';

        const anchorRect = anchorEl.getBoundingClientRect();
        const minWidth = matchAnchorWidth
          ? Math.min(Math.round(anchorRect.width), maxWidth)
          : undefined;
        if (minWidth !== undefined) {
          panelEl.style.minWidth = `${minWidth}px`;
        }
        const panelWidth = Math.min(panelEl.offsetWidth, maxWidth);
        const naturalHeight = panelEl.offsetHeight;

        // Horizontal positioning: prefer align -> flip to opposite -> center & clamp
        const leftAlignX = anchorRect.left;
        const rightAlignX = anchorRect.right - panelWidth;
        const preferredX = align === 'left' ? leftAlignX : rightAlignX;
        const oppositeX = align === 'left' ? rightAlignX : leftAlignX;

        const fitsHorizontally = (x: number) =>
          x >= viewportMargin && x + panelWidth <= vpWidth - viewportMargin;

        let targetLeft: number;
        let anchorRightEdge = false;
        if (fitsHorizontally(preferredX)) {
          targetLeft = preferredX;
          anchorRightEdge = align === 'right';
        } else if (fitsHorizontally(oppositeX)) {
          targetLeft = oppositeX;
          anchorRightEdge = align === 'left';
        } else {
          const centeredX = anchorRect.left + anchorRect.width / 2 - panelWidth / 2;
          const maxLeft = Math.max(viewportMargin, vpWidth - panelWidth - viewportMargin);
          targetLeft = Math.min(maxLeft, Math.max(viewportMargin, centeredX));
        }

        const originX = anchorRect.left + anchorEl.clientLeft;
        const cssLeft = Math.round(targetLeft - originX);
        const originRight = originX + anchorEl.clientWidth;
        const cssRight = Math.round(originRight - anchorRect.right);

        // Vertical positioning: respect fixed chrome (header, mobile/bottom nav, audio player).
        // When a text input is focused on a touch device, the soft keyboard covers/hides bottom
        // nav and mini-player chrome; omitting them avoids a 1-frame over-shrink/blink before
        // native Android insets finish clearing `--native-bottom-chrome-height`.
        const activeEl = document.activeElement;
        const isTouchInputFocused =
          activeEl instanceof HTMLElement &&
          (activeEl.tagName === 'INPUT' ||
            activeEl.tagName === 'TEXTAREA' ||
            activeEl.isContentEditable) &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(pointer: coarse)').matches;

        const rootStyles = window.getComputedStyle(document.documentElement);
        const { chosenSide, maxHeight } = computePopoverVerticalLayout({
          viewportHeight: vpHeight,
          anchorTop: anchorRect.top,
          anchorBottom: anchorRect.bottom,
          naturalHeight,
          side,
          offset,
          viewportMargin,
          maxHeightCap,
          insets: {
            safeTop: readCssPx(rootStyles, '--native-inset-top'),
            safeBottom: isTouchInputFocused ? 0 : readCssPx(rootStyles, '--native-inset-bottom'),
            headerHeight: readCssPx(rootStyles, '--app-header-height'),
            mobileNavHeight: readCssPx(rootStyles, '--app-mobile-nav-height'),
            bottomNavHeight: isTouchInputFocused
              ? 0
              : Math.max(
                  readCssPx(rootStyles, '--app-bottom-nav-height'),
                  readCssPx(rootStyles, '--native-bottom-chrome-height')
                ),
            playerHeight: isTouchInputFocused ? 0 : readCssPx(rootStyles, '--app-player-height'),
          },
        });

        panelEl.style.maxHeight = `${maxHeight}px`;
        panelEl.scrollTop = prevScrollTop;
        for (const [el, scrollTop] of savedDescendantScrollTops) {
          el.scrollTop = scrollTop;
        }
        const scrollMask = measureScrollMask(panelEl, true);

        const nextStyle: CSSProperties = topLayer
          ? {
              position: 'fixed',
              margin: 0,
              left: `${Math.round(targetLeft)}px`,
              right: 'auto',
              ...(minWidth !== undefined ? { minWidth: `${minWidth}px` } : {}),
              maxWidth: `${maxWidth}px`,
              maxHeight: `${maxHeight}px`,
              maskImage: scrollMask,
              WebkitMaskImage: scrollMask,
              ...(chosenSide === 'top'
                ? {
                    bottom: `${Math.round(vpHeight - anchorRect.top + offset)}px`,
                    top: 'auto',
                  }
                : {
                    top: `${Math.round(anchorRect.bottom + offset)}px`,
                    bottom: 'auto',
                  }),
            }
          : {
              ...(anchorRightEdge
                ? { right: `${cssRight}px`, left: 'auto' }
                : { left: `${cssLeft}px`, right: 'auto' }),
              ...(minWidth !== undefined ? { minWidth: `${minWidth}px` } : {}),
              maxWidth: `${maxWidth}px`,
              maxHeight: `${maxHeight}px`,
              maskImage: scrollMask,
              WebkitMaskImage: scrollMask,
              ...(chosenSide === 'top'
                ? {
                    bottom: '100%',
                    top: 'auto',
                    marginBottom: `${offset}px`,
                    marginTop: 0,
                  }
                : {
                    top: '100%',
                    bottom: 'auto',
                    marginTop: `${offset}px`,
                    marginBottom: 0,
                  }),
            };

        setStyle((prev) => (stylesEqual(prev, nextStyle) ? prev : nextStyle));
      } finally {
        isRecomputing = false;
      }
    };

    const scheduleRecompute = () => {
      if (isRecomputing || recomputeRafId !== null) return;
      recomputeRafId = window.requestAnimationFrame(() => {
        recomputeRafId = null;
        recompute();
      });
    };

    const panelForTopLayer = panelRef.current;
    if (topLayer && panelForTopLayer && typeof panelForTopLayer.showPopover === 'function') {
      if (!panelForTopLayer.hasAttribute('popover')) {
        panelForTopLayer.setAttribute('popover', 'manual');
      }
      try {
        panelForTopLayer.showPopover();
      } catch {
        // Ignore if already open in the top layer.
      }
    }

    recompute();

    const handleScroll = (event: Event) => {
      const panelEl = panelRef.current;
      if (
        panelEl &&
        event.target instanceof Node &&
        (event.target === panelEl || panelEl.contains(event.target))
      ) {
        scheduleScrollMask();
        return;
      }
      scheduleRecompute();
    };

    window.addEventListener('resize', scheduleRecompute);
    window.addEventListener('scroll', handleScroll, true);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(scheduleRecompute);
      if (anchorRef.current) observer.observe(anchorRef.current);
      if (panelRef.current) observer.observe(panelRef.current);
    }

    return () => {
      if (recomputeRafId !== null) window.cancelAnimationFrame(recomputeRafId);
      if (scrollMaskRafId !== null) window.cancelAnimationFrame(scrollMaskRafId);
      window.removeEventListener('resize', scheduleRecompute);
      window.removeEventListener('scroll', handleScroll, true);
      observer?.disconnect();
      if (topLayer && panelForTopLayer && typeof panelForTopLayer.hidePopover === 'function') {
        try {
          panelForTopLayer.hidePopover();
        } catch {
          // Ignore if already closed or disconnected.
        }
      }
    };
  }, [
    open,
    anchorRef,
    panelRef,
    align,
    side,
    offset,
    viewportMargin,
    recomputeKey,
    topLayer,
    matchAnchorWidth,
    maxHeightCap,
  ]);

  if (!open) return {};

  if (!style) {
    return {
      visibility: 'hidden',
      maxWidth: `calc(100vw - ${viewportMargin * 2}px)`,
      ...(side === 'top'
        ? { bottom: '100%', marginBottom: `${offset}px` }
        : { top: '100%', marginTop: `${offset}px` }),
      ...(align === 'left' ? { left: 0 } : { right: 0 }),
    };
  }

  return style;
}

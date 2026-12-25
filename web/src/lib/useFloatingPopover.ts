import {
  autoUpdate,
  type ElementProps,
  type FloatingContext,
  flip,
  offset as floatingOffset,
  type OpenChangeReason,
  type Placement,
  type ReferenceType,
  type SideObject,
  shift,
  size,
  useDismiss,
  useFloating,
  useFloatingNodeId,
  useInteractions,
  useRole,
  type UseRoleProps,
} from '@floating-ui/react';
import {
  type CSSProperties,
  type HTMLProps,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

export const MIN_POPOVER_HEIGHT = 120;

export interface PopoverDismissOptions {
  enabled?: boolean;
  escapeKey?: boolean;
  outsidePress?: boolean | ((event: MouseEvent) => boolean);
  referencePress?: boolean;
}

export interface UseFloatingPopoverOptions {
  open: boolean;
  onOpenChange: (open: boolean, event?: Event, reason?: OpenChangeReason) => void;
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
   * Useful when a popover must escape `overflow: hidden` ancestors or modal `<dialog>` stacking contexts.
   * Defaults to `false` (anchor-relative `position: absolute`).
   */
  topLayer?: boolean;
  /** Ensure the panel is at least as wide as its anchor trigger (clamped to viewport maxWidth). */
  matchAnchorWidth?: boolean;
  /** Optional upper cap on computed panel `maxHeight` in pixels (still respects viewport space). */
  maxHeightCap?: number;
  /** Configure outside-press & Escape dismissal. Pass `false` to disable. Defaults to `true`. */
  dismiss?: boolean | PopoverDismissOptions;
  /** Element to restore focus to when dismissed via Escape. */
  returnFocusRef?: RefObject<HTMLElement | null>;
  /** Optional ARIA role wired via Floating UI's `useRole`. */
  role?: UseRoleProps['role'];
}

export interface UseFloatingPopoverReturn {
  nodeId: string | undefined;
  context: FloatingContext;
  refs: ReturnType<typeof useFloating>['refs'];
  elements: ReturnType<typeof useFloating>['elements'];
  floatingStyles: CSSProperties;
  isPositioned: boolean;
  placement: Placement;
  update: () => void;
  dismissInteraction: ElementProps;
  roleInteraction: ElementProps;
  getReferenceProps: (userProps?: HTMLProps<Element>) => Record<string, unknown>;
  getFloatingProps: (userProps?: HTMLProps<HTMLElement>) => Record<string, unknown>;
}

const escapeStack: Array<() => void> = [];
let escapeListenerAttached = false;

function handleGlobalEscape(e: KeyboardEvent) {
  if (e.key !== 'Escape' || escapeStack.length === 0) return;
  const topHandler = escapeStack[escapeStack.length - 1];
  if (!topHandler) return;
  e.preventDefault();
  e.stopPropagation();
  if (typeof e.stopImmediatePropagation === 'function') {
    e.stopImmediatePropagation();
  }
  topHandler();
}

function registerEscapeHandler(handler: () => void): () => void {
  escapeStack.push(handler);
  if (!escapeListenerAttached) {
    document.addEventListener('keydown', handleGlobalEscape, true);
    escapeListenerAttached = true;
  }
  return () => {
    const idx = escapeStack.lastIndexOf(handler);
    if (idx !== -1) {
      escapeStack.splice(idx, 1);
    }
    if (escapeStack.length === 0 && escapeListenerAttached) {
      document.removeEventListener('keydown', handleGlobalEscape, true);
      escapeListenerAttached = false;
    }
  };
}

function readCssPx(styles: CSSStyleDeclaration, propertyName: string): number {
  const parsed = Number.parseFloat(styles.getPropertyValue(propertyName));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * Returns true when a text input is focused on a touch device (`pointer: coarse`).
 * In that state the soft keyboard hides bottom nav and mini-player chrome, so omitting
 * those bottom chrome vars prevents a 1-frame over-shrink/blink before native Android
 * insets finish clearing `--native-bottom-chrome-height`.
 */
export function isTouchInputFocused(): boolean {
  if (typeof document === 'undefined' || typeof window === 'undefined') return false;
  const activeEl = document.activeElement;
  return (
    activeEl instanceof HTMLElement &&
    (activeEl.tagName === 'INPUT' ||
      activeEl.tagName === 'TEXTAREA' ||
      activeEl.isContentEditable) &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches
  );
}

function getViewportBoundaryRect() {
  const width =
    typeof window !== 'undefined' ? document.documentElement.clientWidth || window.innerWidth : 0;
  const height =
    typeof window !== 'undefined' ? window.innerHeight || document.documentElement.clientHeight : 0;
  return { x: 0, y: 0, width, height };
}

/**
 * Computes Floating UI collision/size viewport padding while respecting fixed top/bottom
 * app chrome (header, mobile nav, bottom nav, native Android insets, and audio player).
 */
export function getFloatingViewportPadding(viewportMargin = 8): SideObject {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return {
      top: viewportMargin,
      bottom: viewportMargin,
      left: viewportMargin,
      right: viewportMargin,
    };
  }

  const touchInputFocused = isTouchInputFocused();
  const rootStyles = window.getComputedStyle(document.documentElement);
  const safeTop = readCssPx(rootStyles, '--native-inset-top');
  const safeBottom = touchInputFocused ? 0 : readCssPx(rootStyles, '--native-inset-bottom');
  const headerHeight = readCssPx(rootStyles, '--app-header-height');
  const mobileNavHeight = readCssPx(rootStyles, '--app-mobile-nav-height');
  const bottomNavHeight = touchInputFocused
    ? 0
    : Math.max(
        readCssPx(rootStyles, '--app-bottom-nav-height'),
        readCssPx(rootStyles, '--native-bottom-chrome-height')
      );
  const playerHeight = touchInputFocused ? 0 : readCssPx(rootStyles, '--app-player-height');

  const topInset = Math.max(safeTop, headerHeight + mobileNavHeight);
  const bottomInset = Math.max(safeBottom, bottomNavHeight + playerHeight);

  return {
    top: topInset + viewportMargin,
    bottom: bottomInset + viewportMargin,
    left: viewportMargin,
    right: viewportMargin,
  };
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

/**
 * Shared `@floating-ui/react` popover positioning & dismissal hook:
 * - Respects app-chrome/Android safe-area insets and touch-keyboard bottom-chrome suppression.
 * - Flips vertically & horizontally (guarding against flipping into < 120px slivers), shifts inside
 *   viewport bounds, and applies clamped `maxWidth`, `maxHeight`, and optional `minWidth`.
 * - Uses `transform: false` (`top`/`left`) so `.animate-popover-in` transform keyframes never collide.
 * - Supports opt-in native top-layer (`popover="manual"` + `position: fixed`) so popovers opened
 *   inside `<Modal>` `<dialog>`s remain interactive above the dialog.
 * - Coordinates nested popovers via `<FloatingTree>` + `useDismiss` and prevents Escape from
 *   dismissing enclosing `<dialog>` modals.
 * - Applies scroll-fade `maskImage` gradients to overflowing scroll panels.
 */
export function useFloatingPopover({
  open,
  onOpenChange,
  align = 'right',
  side = 'bottom',
  offset = 6,
  viewportMargin = 8,
  recomputeKey,
  topLayer = false,
  matchAnchorWidth = false,
  maxHeightCap,
  dismiss = true,
  returnFocusRef,
  role,
}: UseFloatingPopoverOptions): UseFloatingPopoverReturn {
  const nodeId = useFloatingNodeId();
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  const [scrollMask, setScrollMask] = useState<string | undefined>(undefined);
  const isScrollableRef = useRef(false);
  const isMountedRef = useRef(true);
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const refreshScrollMask = useCallback((panelEl: HTMLElement | null, refreshOverflow: boolean) => {
    if (!panelEl || !isMountedRef.current || !openRef.current || !panelEl.isConnected) return;
    if (typeof window === 'undefined') return;
    if (refreshOverflow) {
      const overflowY = window.getComputedStyle(panelEl).overflowY;
      isScrollableRef.current = overflowY === 'auto' || overflowY === 'scroll';
    }
    const nextMask = isScrollableRef.current
      ? computePopoverScrollMask(panelEl.scrollTop, panelEl.clientHeight, panelEl.scrollHeight)
      : undefined;
    setScrollMask((prev) => (prev === nextMask ? prev : nextMask));
  }, []);

  const refreshScrollMaskRef = useRef(refreshScrollMask);
  refreshScrollMaskRef.current = refreshScrollMask;

  const handleOpenChange = useCallback(
    (nextOpen: boolean, event?: Event, reason?: OpenChangeReason) => {
      onOpenChangeRef.current(nextOpen, event, reason);
    },
    []
  );

  const placement: Placement = `${side}-${align === 'left' ? 'start' : 'end'}`;

  const middleware = useMemo(
    () => [
      floatingOffset(offset),
      flip((state) => {
        const padding = getFloatingViewportPadding(viewportMargin);
        const rootBoundary = getViewportBoundaryRect();
        const anchorRect = state.elements.reference.getBoundingClientRect();
        const spaceAbove = anchorRect.top - offset - padding.top;
        const spaceBelow = rootBoundary.height - padding.bottom - anchorRect.bottom - offset;
        const oppositeSpace = side === 'bottom' ? spaceAbove : spaceBelow;
        return {
          padding,
          rootBoundary,
          mainAxis: oppositeSpace >= MIN_POPOVER_HEIGHT,
          crossAxis: true,
          fallbackAxisSideDirection: 'none' as const,
          fallbackStrategy: 'bestFit' as const,
        };
      }),
      shift(() => ({
        padding: getFloatingViewportPadding(viewportMargin),
        rootBoundary: getViewportBoundaryRect(),
      })),
      size(() => ({
        padding: getFloatingViewportPadding(viewportMargin),
        rootBoundary: getViewportBoundaryRect(),
        apply({ availableHeight, rects, elements }) {
          if (!isMountedRef.current || !openRef.current || !elements.floating.isConnected) return;
          if (typeof window === 'undefined' || typeof document === 'undefined') return;
          const vpWidth = getViewportBoundaryRect().width;
          const clampedMaxWidth = Math.max(
            MIN_POPOVER_HEIGHT,
            Math.floor(vpWidth - viewportMargin * 2)
          );
          const uncappedMaxHeight = Math.max(MIN_POPOVER_HEIGHT, Math.floor(availableHeight));
          const clampedMaxHeight =
            maxHeightCap !== undefined
              ? Math.max(MIN_POPOVER_HEIGHT, Math.min(uncappedMaxHeight, maxHeightCap))
              : uncappedMaxHeight;
          const minWidth = matchAnchorWidth
            ? Math.min(Math.round(rects.reference.width), clampedMaxWidth)
            : undefined;

          elements.floating.style.maxWidth = `${clampedMaxWidth}px`;
          elements.floating.style.maxHeight = `${clampedMaxHeight}px`;
          if (minWidth !== undefined) {
            elements.floating.style.minWidth = `${minWidth}px`;
          } else if (elements.floating.style.minWidth) {
            elements.floating.style.minWidth = '';
          }

          refreshScrollMaskRef.current(elements.floating, true);
        },
      })),
    ],
    [offset, viewportMargin, side, maxHeightCap, matchAnchorWidth]
  );

  const whileElementsMounted = useCallback(
    (reference: ReferenceType, floating: HTMLElement, updatePosition: () => void) => {
      let rafId: number | null = null;
      let active = true;
      const scheduleUpdate = () => {
        if (!active || rafId !== null) return;
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          if (active) updatePosition();
        });
      };
      const cleanup = autoUpdate(reference, floating, scheduleUpdate);
      return () => {
        active = false;
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        cleanup();
      };
    },
    []
  );

  const {
    refs,
    elements,
    floatingStyles: rawFloatingStyles,
    context,
    isPositioned,
    placement: resolvedPlacement,
    update,
  } = useFloating({
    nodeId,
    open,
    onOpenChange: handleOpenChange,
    placement,
    strategy: topLayer ? 'fixed' : 'absolute',
    transform: false,
    whileElementsMounted,
    middleware,
  });

  // Trigger a frame-coalesced reposition when dynamic inner content changes (e.g. drill-down subview).
  const prevRecomputeKeyRef = useRef(recomputeKey);
  useEffect(() => {
    if (prevRecomputeKeyRef.current === recomputeKey) return;
    prevRecomputeKeyRef.current = recomputeKey;
    if (!open) return;
    const rafId = window.requestAnimationFrame(() => {
      if (isMountedRef.current && openRef.current) {
        update();
      }
    });
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [open, recomputeKey, update]);

  // Promote/demote native browser top-layer popover when `topLayer: true`.
  const floatingEl = elements.floating;
  useLayoutEffect(() => {
    if (!open || !topLayer || !floatingEl) return;

    if (typeof floatingEl.showPopover === 'function') {
      if (!floatingEl.hasAttribute('popover')) {
        floatingEl.setAttribute('popover', 'manual');
      }
      try {
        floatingEl.showPopover();
      } catch {
        // Ignore if already open in the top layer.
      }
    }

    return () => {
      if (typeof floatingEl.hidePopover === 'function') {
        try {
          floatingEl.hidePopover();
        } catch {
          // Ignore if already closed or disconnected.
        }
      }
    };
  }, [open, topLayer, floatingEl]);

  // Keep scroll-fade mask updated while scrolling inside the floating panel.
  useEffect(() => {
    if (!open || !floatingEl) {
      setScrollMask(undefined);
      return;
    }

    let rafId: number | null = null;
    const handleScroll = () => {
      if (!isScrollableRef.current || rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        refreshScrollMaskRef.current(floatingEl, false);
      });
    };

    floatingEl.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      floatingEl.removeEventListener('scroll', handleScroll);
    };
  }, [open, floatingEl]);

  const dismissConfig = typeof dismiss === 'object' ? dismiss : undefined;
  const dismissEnabled = dismiss !== false && (dismissConfig?.enabled ?? true);
  const escapeKeyEnabled = dismissEnabled && (dismissConfig?.escapeKey ?? true);

  // Use a capture-phase LIFO Escape stack so pressing Escape closes only the topmost popover,
  // calls preventDefault() before native <dialog> cancel fires, and stops propagation before
  // bubble-phase document listeners.
  useEffect(() => {
    if (!open || !escapeKeyEnabled) return;
    return registerEscapeHandler(() => {
      onOpenChangeRef.current(false, undefined, 'escape-key');
      returnFocusRef?.current?.focus({ preventScroll: true });
    });
  }, [open, escapeKeyEnabled, returnFocusRef]);

  const dismissInteraction = useDismiss(context, {
    enabled: dismissEnabled,
    escapeKey: false,
    outsidePress: dismissConfig?.outsidePress ?? true,
    outsidePressEvent: 'pointerdown',
    referencePress: dismissConfig?.referencePress ?? false,
    bubbles: false,
  });

  const roleInteraction = useRole(context, {
    enabled: role !== undefined,
    role,
  });

  const { getReferenceProps, getFloatingProps } = useInteractions([
    dismissInteraction,
    roleInteraction,
  ]);

  const floatingStyles: CSSProperties = useMemo(
    () => ({
      ...rawFloatingStyles,
      ...(topLayer ? { margin: 0, right: 'auto', bottom: 'auto' } : {}),
      ...(!isPositioned ? { opacity: 0, pointerEvents: 'none' as const } : {}),
      ...(scrollMask !== undefined ? { maskImage: scrollMask, WebkitMaskImage: scrollMask } : {}),
    }),
    [rawFloatingStyles, topLayer, isPositioned, scrollMask]
  );

  return {
    nodeId,
    context,
    refs,
    elements,
    floatingStyles,
    isPositioned,
    placement: resolvedPlacement,
    update,
    dismissInteraction,
    roleInteraction,
    getReferenceProps,
    getFloatingProps,
  };
}

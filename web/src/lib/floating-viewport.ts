import {
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useState,
} from 'react';

export interface ViewportPadding {
  top: number;
  bottom: number;
  left: number;
  right: number;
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

/**
 * Computes Base UI Positioner `collisionPadding` while respecting fixed top/bottom
 * app chrome (header, mobile nav, bottom nav, native Android insets, and audio player).
 */
export function getFloatingViewportPadding(viewportMargin = 8): ViewportPadding {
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
 * Reactively tracks Base UI Positioner `collisionPadding` while open, re-evaluating on
 * viewport resizes, VisualViewport changes, and soft-keyboard focus transitions.
 */
export function useFloatingViewportPadding(open: boolean, viewportMargin = 8): ViewportPadding {
  const [padding, setPadding] = useState<ViewportPadding>(() =>
    getFloatingViewportPadding(viewportMargin)
  );

  useEffect(() => {
    if (!open || typeof window === 'undefined' || typeof document === 'undefined') return;

    const update = () => {
      const next = getFloatingViewportPadding(viewportMargin);
      setPadding((prev) =>
        prev.top === next.top &&
        prev.bottom === next.bottom &&
        prev.left === next.left &&
        prev.right === next.right
          ? prev
          : next
      );
    };

    update();
    window.addEventListener('resize', update, { passive: true });
    document.addEventListener('focusin', update, true);
    document.addEventListener('focusout', update, true);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', update, { passive: true });

    return () => {
      window.removeEventListener('resize', update);
      document.removeEventListener('focusin', update, true);
      document.removeEventListener('focusout', update, true);
      vv?.removeEventListener('resize', update);
    };
  }, [open, viewportMargin]);

  return padding;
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

export function mapHorizontalAlign(align: 'left' | 'right' = 'right'): 'start' | 'end' {
  return align === 'left' ? 'start' : 'end';
}

/**
 * Tracks vertical scroll-fade `maskImage` styles for an overflowing Base UI popup element.
 */
export function usePopoverScrollMask(
  open: boolean,
  element: HTMLElement | null,
  recomputeKey?: unknown
) {
  const [maskImage, setMaskImage] = useState<string | undefined>(undefined);

  const updateMask = useCallback((el: HTMLElement | null) => {
    if (!el) {
      setMaskImage(undefined);
      return;
    }
    setMaskImage(computePopoverScrollMask(el.scrollTop, el.clientHeight, el.scrollHeight));
  }, []);

  useLayoutEffect(() => {
    if (!open || !element) {
      setMaskImage(undefined);
      return;
    }
    updateMask(element);
    const onScroll = () => updateMask(element);
    element.addEventListener('scroll', onScroll, { passive: true });
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => updateMask(element));
      resizeObserver.observe(element);
    }
    return () => {
      element.removeEventListener('scroll', onScroll);
      resizeObserver?.disconnect();
    };
  }, [open, element, recomputeKey, updateMask]);

  return maskImage
    ? {
        WebkitMaskImage: maskImage,
        maskImage,
      }
    : undefined;
}

const MENU_ITEM_SELECTOR =
  '[role="menuitem"]:not([disabled]):not([aria-disabled="true"]), [role="menuitemcheckbox"]:not([disabled]):not([aria-disabled="true"]), [role="menuitemradio"]:not([disabled]):not([aria-disabled="true"])';

export function handleMenuItemsKeyDown(
  e: ReactKeyboardEvent<HTMLElement>,
  container: HTMLElement | null
): void {
  if (!container) return;
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') {
    return;
  }
  const items = Array.from(container.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR)).filter(
    (el) => {
      if (el.hidden) return false;
      if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') return false;
      }
      return true;
    }
  );
  if (items.length === 0) return;

  e.preventDefault();
  const active = document.activeElement as HTMLElement | null;
  const currentIdx = active ? items.indexOf(active) : -1;

  if (e.key === 'Home') {
    items[0]?.focus();
    return;
  }
  if (e.key === 'End') {
    items[items.length - 1]?.focus();
    return;
  }
  if (e.key === 'ArrowDown') {
    const nextIdx = currentIdx < 0 ? 0 : (currentIdx + 1) % items.length;
    items[nextIdx]?.focus();
  } else {
    const prevIdx = currentIdx <= 0 ? items.length - 1 : currentIdx - 1;
    items[prevIdx]?.focus();
  }
}

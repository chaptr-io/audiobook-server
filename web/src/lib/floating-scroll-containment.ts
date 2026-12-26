export const FLOATING_POPUP_SELECTOR =
  '.animate-popover-in:not(.pointer-events-none), [role="menu"].theme-popover-shadow, [role="listbox"].theme-popover-shadow';

export const BOUNDARY_SLOP_PX = 4;
export const SCROLL_EPSILON_PX = 1;

function resolveElement(target: EventTarget | null): Element | null {
  if (target instanceof Element) return target;
  if (target instanceof Node) return target.parentElement;
  return null;
}

export function findFloatingPopupSurface(target: EventTarget | null): HTMLElement | null {
  const match = resolveElement(target)?.closest(FLOATING_POPUP_SELECTOR);
  return match instanceof HTMLElement ? match : null;
}

function shouldBypassTouchContainment(target: EventTarget | null): boolean {
  return Boolean(
    resolveElement(target)?.closest(
      'input[type="range"]:not(:disabled), [role="slider"]:not([aria-disabled="true"])'
    )
  );
}

/**
 * Prevents touch gestures over floating menus, popovers, and select listboxes from
 * scrolling the underlying page body — including non-overflowing menus on Safari and
 * older Chromium/Android WebViews (< 144) where `overscroll-behavior: contain` is ignored.
 *
 * Keeps normal page scrolling fully compositor-threaded by attaching the non-passive
 * `touchmove` listener only while a single-finger touch started inside a floating popup.
 */
export function installFloatingPopupScrollContainment(doc: Document = document): () => void {
  if (typeof window === 'undefined' || !doc) return () => {};

  const win = doc.defaultView ?? window;
  let activeSurface: HTMLElement | null = null;
  let hoveredSurface: HTMLElement | null = null;
  let startTarget: EventTarget | null = null;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastY = 0;
  let touchMoveAttached = false;
  let wheelAttached = false;

  const canAncestorScroll = (
    surface: HTMLElement,
    target: EventTarget | null,
    axis: 'x' | 'y',
    delta: number
  ): boolean => {
    const rawStart = resolveElement(target);
    let node: Element | null = rawStart && surface.contains(rawStart) ? rawStart : surface;
    const view = doc.defaultView ?? window;
    while (node) {
      if (node instanceof HTMLElement) {
        const style = view.getComputedStyle(node);
        if (axis === 'y' && node.scrollHeight > node.clientHeight + SCROLL_EPSILON_PX) {
          if (style.overflowY === 'auto' || style.overflowY === 'scroll') {
            if (delta < 0 && node.scrollTop > 0) return true;
            if (
              delta > 0 &&
              node.scrollTop + node.clientHeight < node.scrollHeight - SCROLL_EPSILON_PX
            ) {
              return true;
            }
          }
        } else if (axis === 'x' && node.scrollWidth > node.clientWidth + SCROLL_EPSILON_PX) {
          if (style.overflowX === 'auto' || style.overflowX === 'scroll') {
            if (delta < 0 && node.scrollLeft > 0) return true;
            if (
              delta > 0 &&
              node.scrollLeft + node.clientWidth < node.scrollWidth - SCROLL_EPSILON_PX
            ) {
              return true;
            }
          }
        }
      }
      if (node === surface) break;
      node = node.parentElement;
    }
    return false;
  };

  const detachWheel = () => {
    hoveredSurface = null;
    if (!wheelAttached) return;
    wheelAttached = false;
    doc.removeEventListener('wheel', handleWheel);
  };

  const handleWheel = (e: WheelEvent) => {
    if (!hoveredSurface || !hoveredSurface.isConnected) {
      detachWheel();
      return;
    }
    const surface = findFloatingPopupSurface(e.target);
    if (!surface || surface !== hoveredSurface) {
      return;
    }
    if (e.defaultPrevented || !e.cancelable || e.ctrlKey) {
      return;
    }
    const absX = Math.abs(e.deltaX);
    const absY = Math.abs(e.deltaY);
    if (absX === 0 && absY === 0) return;

    if (absY >= absX) {
      if (!canAncestorScroll(surface, e.target, 'y', e.deltaY)) {
        e.preventDefault();
      }
    } else if (!canAncestorScroll(surface, e.target, 'x', e.deltaX)) {
      e.preventDefault();
    }
  };

  const handleMouseOver = (e: MouseEvent) => {
    const surface = findFloatingPopupSurface(e.target);
    if (!surface) {
      detachWheel();
      return;
    }
    hoveredSurface = surface;
    if (!wheelAttached) {
      wheelAttached = true;
      doc.addEventListener('wheel', handleWheel, { passive: false });
    }
  };

  const handleMouseOut = (e: MouseEvent) => {
    if (!hoveredSurface) return;
    const relatedSurface = findFloatingPopupSurface(e.relatedTarget);
    if (relatedSurface !== hoveredSurface) {
      detachWheel();
    }
  };

  const detachTouchMove = () => {
    activeSurface = null;
    startTarget = null;
    if (!touchMoveAttached) return;
    touchMoveAttached = false;
    doc.removeEventListener('touchmove', handleTouchMove);
  };

  const handleTouchMove = (e: TouchEvent) => {
    if (!activeSurface || !activeSurface.isConnected) {
      detachTouchMove();
      return;
    }
    if (e.defaultPrevented || !e.cancelable) {
      return;
    }
    if (e.touches.length !== 1) {
      detachTouchMove();
      return;
    }
    const touch = e.touches[0];
    if (!touch) return;

    const totalDx = touch.clientX - startX;
    const totalDy = touch.clientY - startY;
    const stepDx = touch.clientX - lastX;
    const stepDy = touch.clientY - lastY;
    lastX = touch.clientX;
    lastY = touch.clientY;

    if (stepDx === 0 && stepDy === 0) return;

    const rawStart = resolveElement(e.target) ?? resolveElement(startTarget);
    let node: Element | null =
      rawStart && activeSurface.contains(rawStart) ? rawStart : activeSurface;
    const view = doc.defaultView ?? window;

    if (Math.abs(totalDx) > Math.abs(totalDy)) {
      const dirX = stepDx !== 0 ? stepDx : totalDx;
      while (node) {
        if (node.tagName === 'INPUT' || node.tagName === 'TEXTAREA') {
          return;
        }
        if (
          node instanceof HTMLElement &&
          node.scrollWidth > node.clientWidth + SCROLL_EPSILON_PX
        ) {
          const overflowX = view.getComputedStyle(node).overflowX;
          if (overflowX === 'auto' || overflowX === 'scroll') {
            if (dirX > 0 && node.scrollLeft > 0) return;
            if (
              dirX < 0 &&
              node.scrollLeft + node.clientWidth < node.scrollWidth - SCROLL_EPSILON_PX
            ) {
              return;
            }
          }
        }
        if (node === activeSurface) break;
        node = node.parentElement;
      }
      e.preventDefault();
      return;
    }

    const dirY = stepDy !== 0 ? stepDy : totalDy;
    let hasOverflowingVerticalScroller = false;
    while (node) {
      if (
        node instanceof HTMLElement &&
        node.scrollHeight > node.clientHeight + SCROLL_EPSILON_PX
      ) {
        const overflowY = view.getComputedStyle(node).overflowY;
        if (overflowY === 'auto' || overflowY === 'scroll') {
          hasOverflowingVerticalScroller = true;
          if (dirY > 0 && node.scrollTop > 0) return;
          if (
            dirY < 0 &&
            node.scrollTop + node.clientHeight < node.scrollHeight - SCROLL_EPSILON_PX
          ) {
            return;
          }
        }
      }
      if (node === activeSurface) break;
      node = node.parentElement;
    }

    if (!hasOverflowingVerticalScroller || Math.abs(totalDy) >= BOUNDARY_SLOP_PX) {
      e.preventDefault();
    }
  };

  const handleTouchStart = (e: TouchEvent) => {
    if (e.touches.length !== 1) {
      detachTouchMove();
      return;
    }
    const touch = e.touches[0];
    if (!touch) {
      detachTouchMove();
      return;
    }
    const surface = findFloatingPopupSurface(e.target);
    if (!surface || shouldBypassTouchContainment(e.target)) {
      detachTouchMove();
      return;
    }
    activeSurface = surface;
    startTarget = e.target;
    startX = touch.clientX;
    startY = touch.clientY;
    lastX = touch.clientX;
    lastY = touch.clientY;
    if (!touchMoveAttached) {
      touchMoveAttached = true;
      doc.addEventListener('touchmove', handleTouchMove, { passive: false });
    }
  };

  const handleTouchEndOrCancel = (e: TouchEvent) => {
    if (e.touches.length === 0) {
      detachTouchMove();
    }
  };

  const handleBlur = () => {
    detachTouchMove();
    detachWheel();
  };

  doc.addEventListener('touchstart', handleTouchStart, { passive: true });
  doc.addEventListener('touchend', handleTouchEndOrCancel, { passive: true });
  doc.addEventListener('touchcancel', handleTouchEndOrCancel, { passive: true });
  doc.addEventListener('mouseover', handleMouseOver, { passive: true });
  doc.addEventListener('mouseout', handleMouseOut, { passive: true });
  win.addEventListener('blur', handleBlur);

  return () => {
    detachTouchMove();
    detachWheel();
    doc.removeEventListener('touchstart', handleTouchStart);
    doc.removeEventListener('touchend', handleTouchEndOrCancel);
    doc.removeEventListener('touchcancel', handleTouchEndOrCancel);
    doc.removeEventListener('mouseover', handleMouseOver);
    doc.removeEventListener('mouseout', handleMouseOut);
    win.removeEventListener('blur', handleBlur);
  };
}

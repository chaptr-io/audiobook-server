import { type RefObject, useEffect, useRef } from 'react';

export interface UseSwipeUpToDismissOptions {
  enabled: boolean;
  panelRef?: RefObject<HTMLElement | null>;
  /** Reactive mounted panel element (preferred when panel mounts lazily inside a Portal). */
  panelEl?: HTMLElement | null;
  anchorRef?: RefObject<HTMLElement | null>;
  onDismiss: () => void;
}

export interface SwipeUpDismissDecisionInput {
  offsetY: number;
  velocityY: number;
  panelHeight: number;
}

const DRAG_DEADZONE_PX = 6;
const MAX_DISMISS_DISTANCE_PX = 80;
const DISMISS_HEIGHT_RATIO = 0.25;
const FLICK_VELOCITY_PX_PER_MS = 0.5;
const FLICK_MIN_DISTANCE_PX = 20;
const SNAP_BACK_DURATION_MS = 180;
const DISMISS_ANIMATION_DURATION_MS = 180;
const SCROLL_BOTTOM_EPSILON_PX = 2;

/**
 * Returns true if the touch target and every vertically scrollable ancestor up to
 * `boundary` (inclusive) are already at their bottom scroll edge.
 */
export function isScrollableAtBottom(target: EventTarget | null, boundary: HTMLElement): boolean {
  let node: HTMLElement | null =
    target instanceof HTMLElement ? target : target instanceof Node ? target.parentElement : null;

  while (node) {
    if (node.scrollHeight > node.clientHeight + 1) {
      const overflowY = window.getComputedStyle(node).overflowY;
      if (overflowY === 'auto' || overflowY === 'scroll') {
        const distanceFromBottom = node.scrollHeight - node.clientHeight - node.scrollTop;
        if (distanceFromBottom > SCROLL_BOTTOM_EPSILON_PX) {
          return false;
        }
      }
    }
    if (node === boundary) break;
    node = node.parentElement;
  }

  return true;
}

/**
 * Decides whether a released upward drag should dismiss the panel or snap back.
 * `offsetY` and `velocityY` are negative when dragging/flicking upward.
 */
export function shouldDismissSwipeUp({
  offsetY,
  velocityY,
  panelHeight,
}: SwipeUpDismissDecisionInput): boolean {
  if (offsetY >= 0) return false;
  const distanceThreshold = Math.min(
    MAX_DISMISS_DISTANCE_PX,
    Math.max(40, panelHeight * DISMISS_HEIGHT_RATIO)
  );
  if (offsetY <= -distanceThreshold) {
    return true;
  }
  return offsetY <= -FLICK_MIN_DISTANCE_PX && velocityY <= -FLICK_VELOCITY_PX_PER_MS;
}

function isFromDismissHandle(target: EventTarget | null, boundary: HTMLElement): boolean {
  const el =
    target instanceof HTMLElement ? target : target instanceof Node ? target.parentElement : null;
  if (!el) return false;
  const handle = el.closest('[data-swipe-dismiss-handle]');
  return handle !== null && boundary.contains(handle);
}

/**
 * Enables a mobile touch swipe-up-to-dismiss gesture on a top-anchored popover panel.
 * Engages when dragging upward while scrolled to the bottom (or from any descendant
 * marked with `data-swipe-dismiss-handle`). Desktop mouse/wheel interactions are unaffected.
 */
export function useSwipeUpToDismiss({
  enabled,
  panelRef,
  panelEl,
  anchorRef,
  onDismiss,
}: UseSwipeUpToDismissOptions): void {
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  useEffect(() => {
    if (!enabled) return;
    const panel = panelEl ?? panelRef?.current ?? null;
    if (!panel) return;

    let active = false;
    let dragging = false;
    let ignored = false;
    let fromHandle = false;
    let startedAtBottom = false;
    let startX = 0;
    let startY = 0;
    let dragStartY = 0;
    let lastY = 0;
    let lastTime = 0;
    let prevY = 0;
    let prevTime = 0;
    let currentOffsetY = 0;
    let pendingTimerId: number | null = null;
    let isDismissing = false;

    const clearPendingTimer = () => {
      if (pendingTimerId !== null) {
        window.clearTimeout(pendingTimerId);
        pendingTimerId = null;
      }
    };

    const resetInlineStyles = () => {
      panel.style.transform = '';
      panel.style.transformOrigin = '';
      panel.style.opacity = '';
      panel.style.transition = '';
      panel.style.willChange = '';
      panel.style.animation = '';
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (isDismissing) return;
      if (e.touches.length !== 1) {
        active = false;
        dragging = false;
        return;
      }
      clearPendingTimer();
      const touch = e.touches[0];
      if (!touch) return;
      active = true;
      dragging = false;
      ignored = false;
      fromHandle = isFromDismissHandle(e.target, panel);
      startedAtBottom = fromHandle || isScrollableAtBottom(e.target, panel);
      startX = touch.clientX;
      startY = touch.clientY;
      dragStartY = touch.clientY;
      lastY = touch.clientY;
      lastTime = e.timeStamp || Date.now();
      prevY = lastY;
      prevTime = lastTime;
      currentOffsetY = 0;
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (!active || ignored || isDismissing || e.touches.length !== 1) return;
      const touch = e.touches[0];
      if (!touch) return;
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (!dragging) {
        if (Math.abs(dx) < DRAG_DEADZONE_PX && Math.abs(dy) < DRAG_DEADZONE_PX) {
          return;
        }
        if (Math.abs(dx) > Math.abs(dy)) {
          ignored = true;
          return;
        }
        if (dy > 0) {
          // Dragging downward (scrolling up toward top of list); never hijack.
          ignored = true;
          return;
        }
        // Dragging upward (dy < 0): engage if from handle or at bottom of scroll container.
        if (!fromHandle && !startedAtBottom && !isScrollableAtBottom(e.target, panel)) {
          return;
        }
        dragging = true;
        dragStartY = touch.clientY;
        // Cancel any `animation-fill-mode: both/forwards` entrance animation (e.g. `.animate-popover-in`),
        // which otherwise overrides inline `transform` and `opacity` in the CSS cascade.
        panel.style.animation = 'none';
        panel.style.transition = 'none';
        panel.style.willChange = 'transform, opacity';

        const panelRect = panel.getBoundingClientRect();
        const anchorRect = anchorRef?.current?.getBoundingClientRect();
        if (anchorRect && panelRect.width > 0) {
          const originX = anchorRect.left + anchorRect.width / 2 - panelRect.left;
          const originY = anchorRect.top + anchorRect.height / 2 - panelRect.top;
          panel.style.transformOrigin = `${originX}px ${originY}px`;
        } else {
          panel.style.transformOrigin = 'top right';
        }
      }

      const offsetY = Math.min(0, touch.clientY - dragStartY);
      currentOffsetY = offsetY;

      const now = e.timeStamp || Date.now();
      if (now - lastTime >= 8) {
        prevY = lastY;
        prevTime = lastTime;
        lastY = touch.clientY;
        lastTime = now;
      }

      if (e.cancelable) {
        e.preventDefault();
      }

      const panelHeight = Math.max(panel.offsetHeight, 200);
      const progress = Math.min(1, Math.abs(offsetY) / panelHeight);
      const scale = Math.max(0.15, 1 - progress);
      const opacity = Math.max(0.2, 1 - progress * 0.85);
      panel.style.transform = `scale(${scale})`;
      panel.style.opacity = String(opacity);
    };

    const finishGesture = (cancelled: boolean) => {
      if (!active) return;
      const wasDragging = dragging;
      active = false;
      dragging = false;
      ignored = false;

      if (!wasDragging) return;

      const dt = Math.max(1, lastTime - prevTime);
      const velocityY = (lastY - prevY) / dt;
      const panelHeight = panel.offsetHeight || 200;

      if (!cancelled && shouldDismissSwipeUp({ offsetY: currentOffsetY, velocityY, panelHeight })) {
        isDismissing = true;
        panel.style.transition = `transform ${DISMISS_ANIMATION_DURATION_MS}ms cubic-bezier(0.32, 0.72, 0, 1), opacity ${DISMISS_ANIMATION_DURATION_MS - 20}ms ease-in`;
        panel.style.transform = 'scale(0.08)';
        panel.style.opacity = '0';
        pendingTimerId = window.setTimeout(() => {
          pendingTimerId = null;
          onDismissRef.current();
        }, DISMISS_ANIMATION_DURATION_MS);
        return;
      }

      panel.style.transition = `transform ${SNAP_BACK_DURATION_MS}ms ease-out, opacity ${SNAP_BACK_DURATION_MS}ms ease-out`;
      panel.style.transform = 'scale(1)';
      panel.style.opacity = '';
      pendingTimerId = window.setTimeout(() => {
        pendingTimerId = null;
        panel.style.transform = '';
        panel.style.transformOrigin = '';
        panel.style.opacity = '';
        panel.style.transition = '';
        panel.style.willChange = '';
      }, SNAP_BACK_DURATION_MS + 10);
    };

    const handleTouchEnd = () => finishGesture(false);
    const handleTouchCancel = () => finishGesture(true);

    panel.addEventListener('touchstart', handleTouchStart, { passive: true });
    panel.addEventListener('touchmove', handleTouchMove, { passive: false });
    panel.addEventListener('touchend', handleTouchEnd, { passive: true });
    panel.addEventListener('touchcancel', handleTouchCancel, { passive: true });

    return () => {
      clearPendingTimer();
      panel.removeEventListener('touchstart', handleTouchStart);
      panel.removeEventListener('touchmove', handleTouchMove);
      panel.removeEventListener('touchend', handleTouchEnd);
      panel.removeEventListener('touchcancel', handleTouchCancel);
      resetInlineStyles();
    };
  }, [anchorRef, enabled, panelEl, panelRef]);
}

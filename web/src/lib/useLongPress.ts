import {
  useEffect,
  useMemo,
  useRef,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';

export const LONG_PRESS_DELAY_MS = 450;
export const LONG_PRESS_MOVE_THRESHOLD_PX = 10;
const CLICK_SUPPRESSION_WINDOW_MS = 600;

export interface LongPressControllerOptions {
  onLongPress: () => void;
  delayMs?: number;
  moveThresholdPx?: number;
  allowMouse?: boolean;
  schedule?: (cb: () => void, ms: number) => number;
  cancelSchedule?: (id: number) => void;
  now?: () => number;
}

export interface LongPressController {
  start: (
    x: number,
    y: number,
    pointerType: string,
    isPrimary: boolean,
    enabled: boolean
  ) => boolean;
  move: (x: number, y: number) => void;
  end: () => void;
  consumeClickSuppression: () => boolean;
  shouldSuppressContextMenu: () => boolean;
  dispose: () => void;
}

/**
 * Pure, DOM-free state machine for touch/pen long-press detection with scroll
 * cancellation and synthetic follow-up click / context-menu suppression.
 */
export function createLongPressController({
  onLongPress,
  delayMs = LONG_PRESS_DELAY_MS,
  moveThresholdPx = LONG_PRESS_MOVE_THRESHOLD_PX,
  allowMouse = false,
  schedule = (cb, ms) => window.setTimeout(cb, ms),
  cancelSchedule = (id) => window.clearTimeout(id),
  now = () => Date.now(),
}: LongPressControllerOptions): LongPressController {
  let timerId: number | null = null;
  let startX = 0;
  let startY = 0;
  let activeTouch = false;
  let suppressNextClickUntil = 0;
  let suppressContextMenu = false;

  const clearTimer = () => {
    if (timerId !== null) {
      cancelSchedule(timerId);
      timerId = null;
    }
  };

  return {
    start(x, y, pointerType, isPrimary, enabled) {
      const supportedPointer =
        pointerType === 'touch' ||
        pointerType === 'pen' ||
        (allowMouse && pointerType === 'mouse');
      if (!enabled || !isPrimary || !supportedPointer) {
        return false;
      }
      clearTimer();
      startX = x;
      startY = y;
      activeTouch = true;
      suppressContextMenu = false;
      timerId = schedule(() => {
        timerId = null;
        suppressNextClickUntil = now() + CLICK_SUPPRESSION_WINDOW_MS;
        suppressContextMenu = true;
        onLongPress();
      }, delayMs);
      return true;
    },

    move(x, y) {
      if (timerId === null) return;
      if (Math.hypot(x - startX, y - startY) > moveThresholdPx) {
        clearTimer();
        activeTouch = false;
      }
    },

    end() {
      clearTimer();
      activeTouch = false;
    },

    consumeClickSuppression() {
      if (now() <= suppressNextClickUntil) {
        suppressNextClickUntil = 0;
        return true;
      }
      suppressNextClickUntil = 0;
      return false;
    },

    shouldSuppressContextMenu() {
      const withinWindow = now() <= suppressNextClickUntil;
      const shouldSuppress = activeTouch || timerId !== null || suppressContextMenu || withinWindow;
      if (!activeTouch && timerId === null) {
        suppressContextMenu = false;
      }
      return shouldSuppress;
    },

    dispose() {
      clearTimer();
      activeTouch = false;
      suppressContextMenu = false;
      suppressNextClickUntil = 0;
    },
  };
}

export interface UseLongPressOptions {
  enabled: boolean;
  onLongPress: () => void;
  delayMs?: number;
  moveThresholdPx?: number;
  allowMouse?: boolean;
  ignoreButtons?: boolean;
}

export function useLongPress({
  enabled,
  onLongPress,
  delayMs = LONG_PRESS_DELAY_MS,
  moveThresholdPx = LONG_PRESS_MOVE_THRESHOLD_PX,
  allowMouse = false,
  ignoreButtons = true,
}: UseLongPressOptions) {
  const enabledRef = useRef(enabled);
  const onLongPressRef = useRef(onLongPress);
  const ignoreButtonsRef = useRef(ignoreButtons);
  enabledRef.current = enabled;
  onLongPressRef.current = onLongPress;
  ignoreButtonsRef.current = ignoreButtons;

  const controller = useMemo(
    () =>
      createLongPressController({
        delayMs,
        moveThresholdPx,
        allowMouse,
        onLongPress: () => {
          try {
            navigator.vibrate?.(10);
          } catch {
            // Ignore environments where vibrate throws or is unavailable
          }
          onLongPressRef.current();
        },
      }),
    [allowMouse, delayMs, moveThresholdPx]
  );

  useEffect(() => () => controller.dispose(), [controller]);

  return useMemo(
    () => ({
      onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
        if (ignoreButtonsRef.current && (e.target as HTMLElement | null)?.closest('button')) {
          return;
        }
        if (e.pointerType === 'mouse' && e.button !== 0) {
          return;
        }
        controller.start(e.clientX, e.clientY, e.pointerType, e.isPrimary, enabledRef.current);
      },
      onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
        controller.move(e.clientX, e.clientY);
      },
      onPointerUp: () => {
        controller.end();
      },
      onPointerCancel: () => {
        controller.end();
      },
      onPointerLeave: (e: ReactPointerEvent<HTMLElement>) => {
        if (e.pointerType === 'mouse') {
          controller.end();
        }
      },
      onClickCapture: (e: ReactMouseEvent<HTMLElement>) => {
        if (controller.consumeClickSuppression()) {
          e.preventDefault();
          e.stopPropagation();
        }
      },
      onContextMenu: (e: ReactMouseEvent<HTMLElement>) => {
        if (controller.shouldSuppressContextMenu()) {
          e.preventDefault();
        }
      },
    }),
    [controller]
  );
}

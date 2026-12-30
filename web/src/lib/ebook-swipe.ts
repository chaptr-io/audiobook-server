/**
 * Gesture & spring-physics controller for foliate-js paginated EPUB reading.
 *
 * Replaces foliate-js's single-frame touch velocity math with:
 * - 8px deadzone + horizontal axis lock
 * - 100ms rolling-window flick velocity smoothing
 * - 18% distance OR 0.30 px/ms flick commit threshold
 * - Velocity-inheriting critically damped spring settlement
 * - Viewport-relative left/right edge tap-zone classification
 */

export interface FoliateSwipeRenderer {
  readonly scrolled?: boolean;
  readonly size?: number;
  readonly atStart?: boolean;
  readonly atEnd?: boolean;
  containerPosition?: number;
  scrollBy?: (dx: number, dy: number) => void;
  snap?: (vx: number, vy: number) => void;
  addEventListener: (
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions
  ) => void;
  removeEventListener: (
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions
  ) => void;
}

export interface TouchSample {
  x: number;
  t: number;
}

export interface SwipeDecisionInput {
  /** Total horizontal drag delta in px (startX - endX; positive = finger moved left). */
  totalDx: number;
  /** Smoothed horizontal velocity in px/ms (positive = finger moving left). */
  velocityPxPerMs: number;
  /** Current page viewport width in px. */
  pageSize: number;
  /** Whether moving toward containerPosition - size is allowed. */
  canGoBackward: boolean;
  /** Whether moving toward containerPosition + size is allowed. */
  canGoForward: boolean;
}

export type ReaderTapZone = 'prev' | 'center' | 'next';

export const SWIPE_DEADZONE_PX = 8;
export const SWIPE_AXIS_LOCK_RATIO = 1.15;
export const SWIPE_VELOCITY_WINDOW_MS = 100;
export const SWIPE_DISTANCE_RATIO = 0.18;
export const SWIPE_VELOCITY_THRESHOLD_PX_PER_MS = 0.3;
export const SWIPE_MIN_FLICK_DISTANCE_PX = 12;
export const SWIPE_RECENT_DRAG_SUPPRESS_MS = 350;
export const READER_EDGE_TAP_RATIO = 0.2;

/**
 * Computes smoothed horizontal drag velocity (px/ms) over the trailing window.
 * Positive velocity means the finger moved left (increasing scrollLeft / advancing in LTR).
 */
export function computeSwipeVelocity(
  samples: readonly TouchSample[],
  nowMs?: number,
  windowMs: number = SWIPE_VELOCITY_WINDOW_MS
): number {
  if (samples.length < 2) return 0;
  const latest = samples[samples.length - 1]!;
  const refTime = nowMs ?? latest.t;

  // If the finger stopped moving for longer than the window before lifting, treat velocity as 0.
  if (refTime - latest.t > windowMs) return 0;

  // Find the earliest sample within the trailing window from latest.t.
  let earliestIdx = samples.length - 1;
  for (let i = samples.length - 2; i >= 0; i--) {
    if (latest.t - samples[i]!.t <= windowMs) {
      earliestIdx = i;
    } else {
      break;
    }
  }

  const first = samples[earliestIdx]!;
  const dt = latest.t - first.t;
  if (dt <= 0) return 0;

  // Finger moving left decreases x, which increases containerPosition (+dx).
  return (first.x - latest.x) / dt;
}

/**
 * Decides whether a released swipe should advance (+1), retreat (-1), or snap back (0).
 */
export function decideSwipeTarget({
  totalDx,
  velocityPxPerMs,
  pageSize,
  canGoBackward,
  canGoForward,
}: SwipeDecisionInput): -1 | 0 | 1 {
  const safeSize = Math.max(1, pageSize);
  let dir: -1 | 0 | 1 = 0;

  const absV = Math.abs(velocityPxPerMs);
  const absDx = Math.abs(totalDx);

  if (absV >= SWIPE_VELOCITY_THRESHOLD_PX_PER_MS && absDx >= SWIPE_MIN_FLICK_DISTANCE_PX) {
    // Fast flick: honor flick direction (handles drag-then-flick-back cancellation naturally).
    dir = velocityPxPerMs > 0 ? 1 : -1;
  } else if (absDx >= safeSize * SWIPE_DISTANCE_RATIO) {
    // Slow deliberate drag past threshold.
    dir = totalDx > 0 ? 1 : -1;
  }

  if (dir === 1 && !canGoForward) return 0;
  if (dir === -1 && !canGoBackward) return 0;
  return dir;
}

/**
 * Classifies a tap's viewport-relative X position into prev/center/next zones.
 */
export function classifyReaderTapZone(
  viewportX: number,
  viewportWidth: number,
  edgeRatio: number = READER_EDGE_TAP_RATIO
): ReaderTapZone {
  if (!Number.isFinite(viewportX) || !Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return 'center';
  }
  const edgeWidth = viewportWidth * edgeRatio;
  if (viewportX < edgeWidth) return 'prev';
  if (viewportX > viewportWidth - edgeWidth) return 'next';
  return 'center';
}

export interface SpringAnimationOptions {
  from: number;
  to: number;
  /** Initial velocity in px/s. */
  initialVelocityPxPerSec?: number;
  /** Spring angular frequency (rad/s). Higher = snappier settle. */
  omega?: number;
  /** Maximum duration safety cap in ms. */
  maxDurationMs?: number;
  onUpdate: (value: number) => void;
  onComplete?: () => void;
  requestFrame?: (cb: FrameRequestCallback) => number;
  cancelFrame?: (id: number) => void;
  now?: () => number;
}

/**
 * Runs an interruptible critically damped spring animation from `from` to `to`
 * preserving the user's release velocity.
 */
export function animateSpring({
  from,
  to,
  initialVelocityPxPerSec = 0,
  omega = 22,
  maxDurationMs = 450,
  onUpdate,
  onComplete,
  requestFrame = (cb) =>
    typeof globalThis.requestAnimationFrame === 'function'
      ? globalThis.requestAnimationFrame(cb)
      : (globalThis.setTimeout(() => cb(performance.now()), 16) as unknown as number),
  cancelFrame = (id) => {
    if (typeof globalThis.cancelAnimationFrame === 'function') {
      globalThis.cancelAnimationFrame(id);
    } else {
      globalThis.clearTimeout(id);
    }
  },
  now = () => performance.now(),
}: SpringAnimationOptions): () => void {
  if (Math.abs(to - from) < 0.5 && Math.abs(initialVelocityPxPerSec) < 10) {
    onUpdate(to);
    onComplete?.();
    return () => {};
  }

  let rafId: number | null = null;
  let cancelled = false;
  const startTime = now();
  // Analytical critically damped spring: x(t) = to + (c1 + c2*t) * e^(-omega*t)
  const c1 = from - to;
  const c2 = initialVelocityPxPerSec + omega * c1;

  const step: FrameRequestCallback = () => {
    if (cancelled) return;
    const elapsedMs = Math.max(0, now() - startTime);
    const t = elapsedMs / 1000;
    const decay = Math.exp(-omega * t);
    const displacement = (c1 + c2 * t) * decay;
    const value = to + displacement;
    const velocity = (c2 - omega * (c1 + c2 * t)) * decay;

    if (elapsedMs >= maxDurationMs || (Math.abs(displacement) < 0.5 && Math.abs(velocity) < 12)) {
      rafId = null;
      onUpdate(to);
      onComplete?.();
      return;
    }

    onUpdate(value);
    rafId = requestFrame(step);
  };

  rafId = requestFrame(step);

  return () => {
    cancelled = true;
    if (rafId !== null) {
      cancelFrame(rafId);
      rafId = null;
    }
  };
}

export interface FoliateSwipeController {
  attachDocument: (doc: Document) => void;
  wasRecentDrag: () => boolean;
  dispose: () => void;
}

interface ActiveGesture {
  startX: number;
  startY: number;
  lastX: number;
  startOffset: number;
  pageSize: number;
  isRtl: boolean;
  lockedAxis: 'horizontal' | 'vertical' | null;
  samples: TouchSample[];
  doc: Document | null;
}

function hasActiveTextSelection(doc: Document | null): boolean {
  if (!doc) return false;
  const selection = doc.getSelection?.();
  return Boolean(selection && selection.rangeCount > 0 && !selection.isCollapsed);
}

function isPinchZoomed(): boolean {
  return typeof window !== 'undefined' && (window.visualViewport?.scale ?? 1) > 1.01;
}

/**
 * Attaches capture-phase touch listeners to a foliate-js renderer and its chapter iframes,
 * overriding foliate-js's built-in bubble-phase touch handler in paginated mode.
 */
export function attachFoliateSwipeController(
  renderer: FoliateSwipeRenderer
): FoliateSwipeController {
  let active: ActiveGesture | null = null;
  let cancelSpring: (() => void) | null = null;
  let lastDragEndMs = -Infinity;
  const cleanups: Array<() => void> = [];
  const attachedDocs = new WeakSet<Document>();

  const stopSpring = () => {
    if (cancelSpring) {
      cancelSpring();
      cancelSpring = null;
    }
  };

  const makeHandlers = (doc: Document | null) => {
    const onTouchStart = (ev: Event) => {
      const e = ev as TouchEvent;
      if (renderer.scrolled) return;
      if (e.touches.length !== 1 || isPinchZoomed() || hasActiveTextSelection(doc)) {
        active = null;
        return;
      }

      const touch = e.changedTouches[0];
      if (!touch) return;

      // Interrupt any in-flight settle spring so rapid successive swipes feel instant.
      stopSpring();

      const pageSize =
        renderer.size && renderer.size > 0
          ? renderer.size
          : typeof window !== 'undefined'
            ? window.innerWidth
            : 400;
      const rawOffset =
        typeof renderer.containerPosition === 'number' &&
        Number.isFinite(renderer.containerPosition)
          ? renderer.containerPosition
          : 0;
      // Align anchor to exact page multiple so interrupting a mid-flight spring still settles cleanly.
      const startOffset = Math.round(rawOffset / pageSize) * pageSize;
      const isRtl = Boolean(doc?.documentElement?.dir === 'rtl' || rawOffset < 0);

      active = {
        startX: touch.screenX,
        startY: touch.screenY,
        lastX: touch.screenX,
        startOffset,
        pageSize,
        isRtl,
        lockedAxis: null,
        samples: [{ x: touch.screenX, t: e.timeStamp }],
        doc,
      };

      // Prevent foliate-js's bubble-phase listener from also tracking this touch.
      e.stopPropagation();
    };

    const onTouchMove = (ev: Event) => {
      const e = ev as TouchEvent;
      if (renderer.scrolled) return;
      if (!active) {
        e.stopPropagation();
        return;
      }
      if (e.touches.length > 1 || isPinchZoomed() || hasActiveTextSelection(active.doc)) {
        active = null;
        e.stopPropagation();
        return;
      }

      const touch = e.changedTouches[0];
      if (!touch) return;

      const x = touch.screenX;
      const y = touch.screenY;

      if (active.lockedAxis === null) {
        const totalDx = Math.abs(x - active.startX);
        const totalDy = Math.abs(y - active.startY);
        if (totalDx < SWIPE_DEADZONE_PX && totalDy < SWIPE_DEADZONE_PX) {
          e.stopPropagation();
          return;
        }
        if (totalDx >= totalDy * SWIPE_AXIS_LOCK_RATIO) {
          active.lockedAxis = 'horizontal';
        } else {
          active.lockedAxis = 'vertical';
          active = null;
          e.stopPropagation();
          return;
        }
      }

      if (active.lockedAxis !== 'horizontal') return;

      e.preventDefault();
      e.stopPropagation();

      const dx = active.lastX - x;
      active.lastX = x;
      active.samples.push({ x, t: e.timeStamp });
      // Trim samples older than 2x window to keep array tiny.
      const cutoff = e.timeStamp - SWIPE_VELOCITY_WINDOW_MS * 2;
      while (active.samples.length > 2 && active.samples[0]!.t < cutoff) {
        active.samples.shift();
      }

      renderer.scrollBy?.(dx, 0);
    };

    const finishGesture = (ev: Event, cancelled: boolean) => {
      const e = ev as TouchEvent;
      if (renderer.scrolled) return;
      e.stopPropagation();
      if (!active) return;
      const gesture = active;
      active = null;

      if (gesture.lockedAxis !== 'horizontal') return;

      lastDragEndMs = performance.now();

      const currentPos =
        typeof renderer.containerPosition === 'number' &&
        Number.isFinite(renderer.containerPosition)
          ? renderer.containerPosition
          : gesture.startOffset;

      const totalDx = gesture.startX - gesture.lastX;
      const velocityPxPerMs = cancelled ? 0 : computeSwipeVelocity(gesture.samples, e.timeStamp);

      const canGoForward = gesture.isRtl ? !renderer.atStart : !renderer.atEnd;
      const canGoBackward = gesture.isRtl ? !renderer.atEnd : !renderer.atStart;

      const dir = cancelled
        ? 0
        : decideSwipeTarget({
            totalDx,
            velocityPxPerMs,
            pageSize: gesture.pageSize,
            canGoBackward,
            canGoForward,
          });

      const targetPos = gesture.startOffset + dir * gesture.pageSize;

      cancelSpring = animateSpring({
        from: currentPos,
        to: targetPos,
        initialVelocityPxPerSec: cancelled ? 0 : velocityPxPerMs * 1000,
        onUpdate: (val) => {
          renderer.containerPosition = val;
        },
        onComplete: () => {
          cancelSpring = null;
          // Hand off to foliate-js so it updates #scrollBounds, emits relocate,
          // and loads the adjacent chapter when crossing a chapter boundary.
          renderer.snap?.(0, 0);
        },
      });
    };

    const onTouchEnd = (ev: Event) => finishGesture(ev, false);
    const onTouchCancel = (ev: Event) => finishGesture(ev, true);

    return { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel };
  };

  const bindTarget = (
    target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>,
    doc: Document | null
  ) => {
    const { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel } = makeHandlers(doc);
    const capturePassiveFalse: AddEventListenerOptions = { capture: true, passive: false };
    const captureOnly: AddEventListenerOptions = { capture: true };

    target.addEventListener('touchstart', onTouchStart, capturePassiveFalse);
    target.addEventListener('touchmove', onTouchMove, capturePassiveFalse);
    target.addEventListener('touchend', onTouchEnd, captureOnly);
    target.addEventListener('touchcancel', onTouchCancel, captureOnly);

    cleanups.push(() => {
      target.removeEventListener('touchstart', onTouchStart, capturePassiveFalse);
      target.removeEventListener('touchmove', onTouchMove, capturePassiveFalse);
      target.removeEventListener('touchend', onTouchEnd, captureOnly);
      target.removeEventListener('touchcancel', onTouchCancel, captureOnly);
    });
  };

  bindTarget(renderer, null);

  return {
    attachDocument(doc: Document) {
      if (attachedDocs.has(doc)) return;
      attachedDocs.add(doc);
      bindTarget(doc, doc);
    },
    wasRecentDrag() {
      return performance.now() - lastDragEndMs < SWIPE_RECENT_DRAG_SUPPRESS_MS;
    },
    dispose() {
      stopSpring();
      active = null;
      for (const cleanup of cleanups) cleanup();
      cleanups.length = 0;
    },
  };
}

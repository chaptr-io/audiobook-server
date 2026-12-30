import { describe, expect, test } from 'bun:test';
import {
  animateSpring,
  attachFoliateSwipeController,
  classifyReaderTapZone,
  computeSwipeVelocity,
  decideSwipeTarget,
  type FoliateSwipeRenderer,
} from '../src/lib/ebook-swipe';

function createFakeTouchEvent(
  type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel',
  x: number,
  y: number,
  timeStamp: number,
  touchCount = 1
): TouchEvent {
  const touch = { screenX: x, screenY: y } as Touch;
  const ev = new Event(type, { bubbles: true, cancelable: true }) as unknown as TouchEvent & {
    touches: Touch[];
    changedTouches: Touch[];
    timeStamp: number;
  };
  Object.defineProperty(ev, 'touches', {
    value: type === 'touchend' || type === 'touchcancel' ? [] : Array(touchCount).fill(touch),
  });
  Object.defineProperty(ev, 'changedTouches', { value: [touch] });
  Object.defineProperty(ev, 'timeStamp', { value: timeStamp });
  return ev;
}

function createMockRenderer(
  initial: {
    containerPosition?: number;
    size?: number;
    scrolled?: boolean;
    atStart?: boolean;
    atEnd?: boolean;
  } = {}
) {
  const target = new EventTarget();
  let snapCount = 0;
  const scrollByCalls: Array<[number, number]> = [];

  const renderer: FoliateSwipeRenderer & {
    containerPosition: number;
    size: number;
    scrolled: boolean;
    atStart: boolean;
    atEnd: boolean;
    dispatch: (ev: Event) => boolean;
    getSnapCount: () => number;
    scrollByCalls: Array<[number, number]>;
  } = {
    containerPosition: initial.containerPosition ?? 400,
    size: initial.size ?? 400,
    scrolled: initial.scrolled ?? false,
    atStart: initial.atStart ?? false,
    atEnd: initial.atEnd ?? false,
    scrollByCalls,
    scrollBy(dx: number, dy: number) {
      scrollByCalls.push([dx, dy]);
      renderer.containerPosition += dx;
    },
    snap() {
      snapCount++;
    },
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatch: target.dispatchEvent.bind(target),
    getSnapCount: () => snapCount,
  };

  return renderer;
}

describe('computeSwipeVelocity', () => {
  test('computes smooth positive velocity for leftward drag across trailing window', () => {
    const v = computeSwipeVelocity(
      [
        { x: 300, t: 0 },
        { x: 260, t: 20 },
        { x: 220, t: 40 },
        { x: 200, t: 50 },
      ],
      50
    );
    expect(v).toBeCloseTo(2.0, 4);
  });

  test('ignores stale samples older than 100ms window', () => {
    const v = computeSwipeVelocity(
      [
        { x: 500, t: 0 },
        { x: 300, t: 200 },
        { x: 270, t: 250 },
      ],
      250
    );
    // Only samples at t=200 and t=250 are within 100ms -> (300 - 270) / 50 = 0.6
    expect(v).toBeCloseTo(0.6, 4);
  });

  test('returns 0 when finger paused longer than window before lift', () => {
    const v = computeSwipeVelocity(
      [
        { x: 300, t: 10 },
        { x: 200, t: 50 },
      ],
      200
    );
    expect(v).toBe(0);
  });

  test('returns 0 safely on duplicate timestamps (dt === 0)', () => {
    const v = computeSwipeVelocity(
      [
        { x: 300, t: 50 },
        { x: 280, t: 50 },
      ],
      50
    );
    expect(v).toBe(0);
  });
});

describe('decideSwipeTarget', () => {
  test('commits next page on short fast flick (even <18% width)', () => {
    expect(
      decideSwipeTarget({
        totalDx: 30,
        velocityPxPerMs: 0.45,
        pageSize: 400,
        canGoBackward: true,
        canGoForward: true,
      })
    ).toBe(1);
  });

  test('commits prev page on slow drag >18% width', () => {
    expect(
      decideSwipeTarget({
        totalDx: -80,
        velocityPxPerMs: 0,
        pageSize: 400,
        canGoBackward: true,
        canGoForward: true,
      })
    ).toBe(-1);
  });

  test('snaps back on short slow drag', () => {
    expect(
      decideSwipeTarget({
        totalDx: 45,
        velocityPxPerMs: 0.05,
        pageSize: 400,
        canGoBackward: true,
        canGoForward: true,
      })
    ).toBe(0);
  });

  test('honors flick-back reversal when user drags left then flicks right', () => {
    expect(
      decideSwipeTarget({
        totalDx: 90,
        velocityPxPerMs: -0.5,
        pageSize: 400,
        canGoBackward: true,
        canGoForward: true,
      })
    ).toBe(-1);
  });

  test('clamps at book start and end boundaries', () => {
    expect(
      decideSwipeTarget({
        totalDx: -120,
        velocityPxPerMs: -0.8,
        pageSize: 400,
        canGoBackward: false,
        canGoForward: true,
      })
    ).toBe(0);

    expect(
      decideSwipeTarget({
        totalDx: 120,
        velocityPxPerMs: 0.8,
        pageSize: 400,
        canGoBackward: true,
        canGoForward: false,
      })
    ).toBe(0);
  });
});

describe('classifyReaderTapZone', () => {
  test('classifies left 20%, center 60%, and right 20%', () => {
    expect(classifyReaderTapZone(0, 400)).toBe('prev');
    expect(classifyReaderTapZone(79, 400)).toBe('prev');
    expect(classifyReaderTapZone(80, 400)).toBe('center');
    expect(classifyReaderTapZone(200, 400)).toBe('center');
    expect(classifyReaderTapZone(320, 400)).toBe('center');
    expect(classifyReaderTapZone(321, 400)).toBe('next');
    expect(classifyReaderTapZone(400, 400)).toBe('next');
  });

  test('falls back to center on invalid dimensions', () => {
    expect(classifyReaderTapZone(10, 0)).toBe('center');
    expect(classifyReaderTapZone(Number.NaN, 400)).toBe('center');
  });
});

describe('animateSpring', () => {
  test('converges smoothly to target and invokes onComplete', () => {
    let fakeNow = 0;
    const queue: FrameRequestCallback[] = [];
    const values: number[] = [];
    let completed = false;

    animateSpring({
      from: 440,
      to: 800,
      initialVelocityPxPerSec: 600,
      onUpdate: (v) => values.push(v),
      onComplete: () => {
        completed = true;
      },
      requestFrame: (cb) => {
        queue.push(cb);
        return queue.length;
      },
      cancelFrame: () => {},
      now: () => fakeNow,
    });

    while (queue.length > 0 && !completed) {
      fakeNow += 16;
      const cb = queue.shift()!;
      cb(fakeNow);
    }

    expect(completed).toBe(true);
    expect(values.length).toBeGreaterThan(2);
    expect(values[values.length - 1]).toBe(800);
  });

  test('stops immediately when cancelled mid-flight', () => {
    let fakeNow = 0;
    let cancelledId = -1;
    const queue: FrameRequestCallback[] = [];
    const values: number[] = [];
    let completed = false;

    const cancel = animateSpring({
      from: 400,
      to: 800,
      onUpdate: (v) => values.push(v),
      onComplete: () => {
        completed = true;
      },
      requestFrame: (cb) => {
        queue.push(cb);
        return queue.length;
      },
      cancelFrame: (id) => {
        cancelledId = id;
      },
      now: () => fakeNow,
    });

    fakeNow += 16;
    queue.shift()!(fakeNow);
    expect(values.length).toBe(1);

    cancel();
    expect(cancelledId).toBeGreaterThan(0);
    expect(completed).toBe(false);
  });
});

describe('attachFoliateSwipeController', () => {
  test('locks horizontal drag, tracks finger 1:1, and ignores vertical drags', () => {
    const renderer = createMockRenderer({ containerPosition: 400, size: 400 });
    const controller = attachFoliateSwipeController(renderer);

    // Vertical drag should NOT scroll horizontally
    renderer.dispatch(createFakeTouchEvent('touchstart', 200, 200, 10));
    renderer.dispatch(createFakeTouchEvent('touchmove', 202, 240, 30));
    renderer.dispatch(createFakeTouchEvent('touchend', 202, 240, 50));
    expect(renderer.scrollByCalls.length).toBe(0);

    // Horizontal drag past 8px deadzone should scroll 1:1
    renderer.dispatch(createFakeTouchEvent('touchstart', 250, 200, 100));
    renderer.dispatch(createFakeTouchEvent('touchmove', 235, 202, 116));
    renderer.dispatch(createFakeTouchEvent('touchmove', 210, 204, 132));
    expect(renderer.scrollByCalls.length).toBe(2);
    expect(renderer.containerPosition).toBe(440);

    controller.dispose();
  });

  test('does nothing in scrolled mode', () => {
    const renderer = createMockRenderer({ containerPosition: 400, size: 400, scrolled: true });
    const controller = attachFoliateSwipeController(renderer);

    renderer.dispatch(createFakeTouchEvent('touchstart', 250, 200, 100));
    renderer.dispatch(createFakeTouchEvent('touchmove', 150, 200, 120));
    renderer.dispatch(createFakeTouchEvent('touchend', 150, 200, 140));

    expect(renderer.scrollByCalls.length).toBe(0);
    expect(renderer.getSnapCount()).toBe(0);
    controller.dispose();
  });

  test('marks wasRecentDrag true immediately after horizontal swipe', () => {
    const renderer = createMockRenderer({ containerPosition: 400, size: 400 });
    const controller = attachFoliateSwipeController(renderer);

    expect(controller.wasRecentDrag()).toBe(false);

    renderer.dispatch(createFakeTouchEvent('touchstart', 250, 200, 100));
    renderer.dispatch(createFakeTouchEvent('touchmove', 200, 201, 120));
    renderer.dispatch(createFakeTouchEvent('touchend', 200, 201, 140));

    expect(controller.wasRecentDrag()).toBe(true);
    controller.dispose();
  });
});

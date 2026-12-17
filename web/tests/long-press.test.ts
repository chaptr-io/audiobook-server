import { describe, expect, it } from 'bun:test';
import {
  createLongPressController,
  LONG_PRESS_DELAY_MS,
  LONG_PRESS_MOVE_THRESHOLD_PX,
} from '../src/lib/useLongPress';

function createFakeClock() {
  let currentTime = 1000;
  let nextId = 1;
  const timers = new Map<number, { fireAt: number; cb: () => void }>();

  return {
    now: () => currentTime,
    schedule: (cb: () => void, ms: number) => {
      const id = nextId++;
      timers.set(id, { fireAt: currentTime + ms, cb });
      return id;
    },
    cancelSchedule: (id: number) => {
      timers.delete(id);
    },
    advanceBy: (ms: number) => {
      currentTime += ms;
      for (const [id, entry] of Array.from(timers.entries())) {
        if (entry.fireAt <= currentTime) {
          timers.delete(id);
          entry.cb();
        }
      }
    },
    pendingCount: () => timers.size,
  };
}

describe('createLongPressController', () => {
  it('fires onLongPress after 450ms for primary touch and pen pointers', () => {
    for (const pointerType of ['touch', 'pen']) {
      const clock = createFakeClock();
      let fired = 0;
      const controller = createLongPressController({
        onLongPress: () => {
          fired += 1;
        },
        schedule: clock.schedule,
        cancelSchedule: clock.cancelSchedule,
        now: clock.now,
      });

      const started = controller.start(100, 100, pointerType, true, true);
      expect(started).toBe(true);
      clock.advanceBy(LONG_PRESS_DELAY_MS - 1);
      expect(fired).toBe(0);

      clock.advanceBy(1);
      expect(fired).toBe(1);
      expect(clock.pendingCount()).toBe(0);
    }
  });

  it('ignores mouse pointers, non-primary touches, and disabled state', () => {
    const clock = createFakeClock();
    let fired = 0;
    const controller = createLongPressController({
      onLongPress: () => {
        fired += 1;
      },
      schedule: clock.schedule,
      cancelSchedule: clock.cancelSchedule,
      now: clock.now,
    });

    expect(controller.start(10, 10, 'mouse', true, true)).toBe(false);
    expect(controller.start(10, 10, 'touch', false, true)).toBe(false);
    expect(controller.start(10, 10, 'touch', true, false)).toBe(false);

    clock.advanceBy(LONG_PRESS_DELAY_MS * 2);
    expect(fired).toBe(0);
    expect(clock.pendingCount()).toBe(0);
  });

  it('cancels when pointer moves beyond threshold but tolerates small jitter', () => {
    const clock = createFakeClock();
    let fired = 0;
    const controller = createLongPressController({
      onLongPress: () => {
        fired += 1;
      },
      schedule: clock.schedule,
      cancelSchedule: clock.cancelSchedule,
      now: clock.now,
    });

    controller.start(100, 100, 'touch', true, true);
    // Jitter within 10px: sqrt(4^2 + 4^2) ~= 5.66px
    controller.move(104, 104);
    expect(clock.pendingCount()).toBe(1);

    // Scroll past 10px threshold
    controller.move(100 + LONG_PRESS_MOVE_THRESHOLD_PX + 1, 100);
    expect(clock.pendingCount()).toBe(0);

    clock.advanceBy(LONG_PRESS_DELAY_MS);
    expect(fired).toBe(0);
  });

  it('cancels on pointer end before delay elapses', () => {
    const clock = createFakeClock();
    let fired = 0;
    const controller = createLongPressController({
      onLongPress: () => {
        fired += 1;
      },
      schedule: clock.schedule,
      cancelSchedule: clock.cancelSchedule,
      now: clock.now,
    });

    controller.start(50, 50, 'touch', true, true);
    clock.advanceBy(200);
    controller.end();
    clock.advanceBy(LONG_PRESS_DELAY_MS);
    expect(fired).toBe(0);
    expect(controller.consumeClickSuppression()).toBe(false);
  });

  it('suppresses the immediate synthetic click and context menu after firing', () => {
    const clock = createFakeClock();
    let fired = 0;
    const controller = createLongPressController({
      onLongPress: () => {
        fired += 1;
      },
      schedule: clock.schedule,
      cancelSchedule: clock.cancelSchedule,
      now: clock.now,
    });

    controller.start(50, 50, 'touch', true, true);
    expect(controller.shouldSuppressContextMenu()).toBe(true);

    clock.advanceBy(LONG_PRESS_DELAY_MS);
    expect(fired).toBe(1);
    expect(controller.shouldSuppressContextMenu()).toBe(true);

    controller.end();
    expect(controller.consumeClickSuppression()).toBe(true);
    // Only suppresses the single follow-up click
    expect(controller.consumeClickSuppression()).toBe(false);
  });

  it('supports primary mouse pointers when allowMouse is enabled', () => {
    const clock = createFakeClock();
    let fired = 0;
    const controller = createLongPressController({
      allowMouse: true,
      onLongPress: () => {
        fired += 1;
      },
      schedule: clock.schedule,
      cancelSchedule: clock.cancelSchedule,
      now: clock.now,
    });

    expect(controller.start(50, 50, 'mouse', false, true)).toBe(false);
    expect(controller.start(50, 50, 'mouse', true, true)).toBe(true);
    clock.advanceBy(LONG_PRESS_DELAY_MS - 1);
    expect(fired).toBe(0);

    clock.advanceBy(1);
    expect(fired).toBe(1);
    expect(controller.consumeClickSuppression()).toBe(true);

    // Cancels when moved past threshold or ended early
    expect(controller.start(50, 50, 'mouse', true, true)).toBe(true);
    controller.move(50 + LONG_PRESS_MOVE_THRESHOLD_PX + 1, 50);
    clock.advanceBy(LONG_PRESS_DELAY_MS);
    expect(fired).toBe(1);

    expect(controller.start(50, 50, 'mouse', true, true)).toBe(true);
    clock.advanceBy(100);
    controller.end();
    clock.advanceBy(LONG_PRESS_DELAY_MS);
    expect(fired).toBe(1);
  });
});

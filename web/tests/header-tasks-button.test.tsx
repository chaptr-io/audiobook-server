import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { HeaderTasksButton } from '../src/components/layout/HeaderTasksButton';
import type { ToastTraySummary } from '../src/lib/toast-stack';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const initialDom = setupDomEnvironment();
const { act, cleanup, render } = await import('@testing-library/react');
initialDom.cleanup();

function makeSummary(overrides: Partial<ToastTraySummary> = {}): ToastTraySummary {
  return {
    totalCount: 4,
    activeCount: 1,
    runningCount: 1,
    queuedCount: 0,
    pausedCount: 0,
    finishedCount: 3,
    unreadFinishedCount: 0,
    badgeCount: 1,
    errorCount: 0,
    aggregatePercent: 80,
    hasAny: true,
    ...overrides,
  };
}

describe('HeaderTasksButton', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('displays badgeCount instead of totalCount for running + read finished tasks', () => {
    const { container, getByRole } = render(
      <HeaderTasksButton
        summary={makeSummary({
          totalCount: 4,
          activeCount: 1,
          runningCount: 1,
          finishedCount: 3,
          unreadFinishedCount: 0,
          badgeCount: 1,
          aggregatePercent: 80,
        })}
        open={false}
        onToggle={() => {}}
        onClose={() => {}}
      >
        <div>Tray content</div>
      </HeaderTasksButton>
    );

    const button = getByRole('button');
    // Desktop label shows 80% without "(4)" since only 1 task is active/unread
    expect(button.textContent).toContain('80%');
    expect(button.textContent).not.toContain('(4)');

    // Mobile badge shows 1, not 4
    const badge = container.querySelector('span[aria-hidden="true"].rounded-full');
    expect(badge?.textContent).toBe('1');
  });

  it('counts active plus unread finished tasks in both mobile badge and desktop label', () => {
    const { container, getByRole } = render(
      <HeaderTasksButton
        summary={makeSummary({
          totalCount: 5,
          activeCount: 1,
          runningCount: 1,
          finishedCount: 4,
          unreadFinishedCount: 2,
          badgeCount: 3,
          aggregatePercent: 55,
        })}
        open={false}
        onToggle={() => {}}
        onClose={() => {}}
      >
        <div>Tray content</div>
      </HeaderTasksButton>
    );

    const button = getByRole('button');
    expect(button.textContent).toContain('55% (3)');

    const badge = container.querySelector('span[aria-hidden="true"].rounded-full');
    expect(badge?.textContent).toBe('3');
  });

  it('hides the mobile badge and shows calm Tasks desktop label when all finished tasks are read', () => {
    const { container, getByRole } = render(
      <HeaderTasksButton
        summary={makeSummary({
          totalCount: 3,
          activeCount: 0,
          runningCount: 0,
          finishedCount: 3,
          unreadFinishedCount: 0,
          badgeCount: 0,
          aggregatePercent: null,
        })}
        open={false}
        onToggle={() => {}}
        onClose={() => {}}
      >
        <div>Tray content</div>
      </HeaderTasksButton>
    );

    const button = getByRole('button');
    expect(button.textContent).toBe('Tasks');
    expect(container.querySelector('span[aria-hidden="true"].rounded-full')).toBeNull();
  });

  it('retains the error button tone when failed tasks exist even after all are read', () => {
    const { container, getByRole } = render(
      <HeaderTasksButton
        summary={makeSummary({
          totalCount: 2,
          activeCount: 0,
          runningCount: 0,
          finishedCount: 2,
          unreadFinishedCount: 0,
          badgeCount: 0,
          errorCount: 1,
          aggregatePercent: null,
        })}
        open={false}
        onToggle={() => {}}
        onClose={() => {}}
      >
        <div>Tray content</div>
      </HeaderTasksButton>
    );

    const button = getByRole('button');
    expect(button.className).toContain('border-rose-500/40');
    expect(button.textContent).toBe('Tasks');
    expect(container.querySelector('span[aria-hidden="true"].rounded-full')).toBeNull();
  });

  it('caps popover maxHeight at 560px on tall viewports and clamps above the player bar on smaller ones', async () => {
    const origInnerHeight = window.innerHeight;
    const origRaf = window.requestAnimationFrame;
    const origCancelRaf = window.cancelAnimationFrame;

    let nextRafId = 1;
    const rafCallbacks = new Map<number, FrameRequestCallback>();
    window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      const id = nextRafId++;
      rafCallbacks.set(id, cb);
      return id;
    }) as typeof window.requestAnimationFrame;
    window.cancelAnimationFrame = ((id: number) => {
      rafCallbacks.delete(id);
    }) as typeof window.cancelAnimationFrame;
    const flushRaf = () => {
      const pending = Array.from(rafCallbacks.values());
      rafCallbacks.clear();
      for (const cb of pending) cb(0);
    };

    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 1200 });

    try {
      const { container, getByRole } = render(
        <HeaderTasksButton
          summary={makeSummary()}
          open={true}
          onToggle={() => {}}
          onClose={() => {}}
        >
          <div>Tray content</div>
        </HeaderTasksButton>
      );

      const anchor = container.firstElementChild as HTMLElement;
      const panel = getByRole('region', { name: 'Background tasks' });

      anchor.getBoundingClientRect = () =>
        ({
          top: 12,
          bottom: 48,
          left: 800,
          right: 880,
          width: 80,
          height: 36,
          x: 800,
          y: 12,
          toJSON: () => {},
        }) as DOMRect;
      Object.defineProperty(panel, 'offsetHeight', { configurable: true, value: 1000 });
      Object.defineProperty(panel, 'offsetWidth', { configurable: true, value: 384 });

      await act(async () => {
        window.dispatchEvent(new window.Event('resize'));
        flushRaf();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(panel.style.maxHeight).toBe('560px');

      document.documentElement.style.setProperty('--app-player-height', '92px');
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: 460 });
      await act(async () => {
        window.dispatchEvent(new window.Event('resize'));
        flushRaf();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      // 460 - 92 - 48 - 6 - 8 = 306px
      expect(panel.style.maxHeight).toBe('306px');
    } finally {
      document.documentElement.style.removeProperty('--app-player-height');
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: origInnerHeight });
      window.requestAnimationFrame = origRaf;
      window.cancelAnimationFrame = origCancelRaf;
    }
  });
});

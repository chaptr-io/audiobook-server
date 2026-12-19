import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { HeaderTasksButton } from '../src/components/layout/HeaderTasksButton';
import type { ToastTraySummary } from '../src/lib/toast-stack';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const initialDom = setupDomEnvironment();
const { cleanup, render } = await import('@testing-library/react');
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
});

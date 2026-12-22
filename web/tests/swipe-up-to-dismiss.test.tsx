import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, render } from '@testing-library/react';
import { useRef } from 'react';
import {
  isScrollableAtBottom,
  shouldDismissSwipeUp,
  useSwipeUpToDismiss,
} from '../src/lib/useSwipeUpToDismiss';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

let dom: DomTestEnvironment;

beforeEach(() => {
  dom = setupDomEnvironment();
});

afterEach(() => {
  cleanup();
  dom.cleanup();
});

function createTouchEvent(
  type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel',
  clientY: number,
  clientX = 100
): TouchEvent {
  const touch = { clientX, clientY } as Touch;
  const event = new window.Event(type, { bubbles: true, cancelable: true }) as TouchEvent;
  Object.defineProperty(event, 'touches', {
    value: type === 'touchend' || type === 'touchcancel' ? [] : [touch],
  });
  return event;
}

function setScrollMetrics(
  el: HTMLElement,
  {
    scrollTop,
    clientHeight,
    scrollHeight,
  }: { scrollTop: number; clientHeight: number; scrollHeight: number }
) {
  Object.defineProperty(el, 'scrollTop', { value: scrollTop, configurable: true, writable: true });
  Object.defineProperty(el, 'clientHeight', { value: clientHeight, configurable: true });
  Object.defineProperty(el, 'scrollHeight', { value: scrollHeight, configurable: true });
}

describe('isScrollableAtBottom', () => {
  it('returns true when no ancestor is scrollable', () => {
    const panel = document.createElement('div');
    const child = document.createElement('div');
    panel.appendChild(child);
    setScrollMetrics(panel, { scrollTop: 0, clientHeight: 300, scrollHeight: 300 });
    setScrollMetrics(child, { scrollTop: 0, clientHeight: 100, scrollHeight: 100 });

    expect(isScrollableAtBottom(child, panel)).toBe(true);
  });

  it('returns false when a scrollable ancestor is not at the bottom', () => {
    const panel = document.createElement('div');
    const list = document.createElement('div');
    list.style.overflowY = 'auto';
    const item = document.createElement('div');
    list.appendChild(item);
    panel.appendChild(list);
    document.body.appendChild(panel);

    setScrollMetrics(list, { scrollTop: 50, clientHeight: 200, scrollHeight: 500 });
    expect(isScrollableAtBottom(item, panel)).toBe(false);

    panel.remove();
  });

  it('returns true when a scrollable ancestor is at the bottom', () => {
    const panel = document.createElement('div');
    const list = document.createElement('div');
    list.style.overflowY = 'auto';
    const item = document.createElement('div');
    list.appendChild(item);
    panel.appendChild(list);
    document.body.appendChild(panel);

    setScrollMetrics(list, { scrollTop: 300, clientHeight: 200, scrollHeight: 500 });
    expect(isScrollableAtBottom(item, panel)).toBe(true);

    panel.remove();
  });
});

describe('shouldDismissSwipeUp', () => {
  it('dismisses when dragged up past the distance threshold', () => {
    expect(shouldDismissSwipeUp({ offsetY: -85, velocityY: -0.1, panelHeight: 400 })).toBe(true);
    expect(shouldDismissSwipeUp({ offsetY: -50, velocityY: -0.1, panelHeight: 200 })).toBe(true);
  });

  it('dismisses on a fast upward flick past the minimum distance', () => {
    expect(shouldDismissSwipeUp({ offsetY: -25, velocityY: -0.6, panelHeight: 400 })).toBe(true);
  });

  it('does not dismiss for small slow drags or downward movement', () => {
    expect(shouldDismissSwipeUp({ offsetY: -20, velocityY: -0.1, panelHeight: 400 })).toBe(false);
    expect(shouldDismissSwipeUp({ offsetY: 10, velocityY: 0, panelHeight: 400 })).toBe(false);
  });
});

describe('useSwipeUpToDismiss', () => {
  function Harness({ open = true, onDismiss }: { open?: boolean; onDismiss: () => void }) {
    const panelRef = useRef<HTMLDivElement | null>(null);
    useSwipeUpToDismiss({ enabled: open, panelRef, onDismiss });
    return (
      <div ref={panelRef} data-testid="panel">
        <div data-testid="list" style={{ overflowY: 'auto' }}>
          <div data-testid="item">Task</div>
        </div>
        <div data-testid="handle" data-swipe-dismiss-handle="">
          Handle
        </div>
      </div>
    );
  }

  it('translates panel upward and calls onDismiss when dragged past threshold at bottom', async () => {
    const onDismiss = mock(() => {});
    const { getByTestId } = render(<Harness onDismiss={onDismiss} />);
    const panel = getByTestId('panel');
    const list = getByTestId('list');
    const item = getByTestId('item');

    Object.defineProperty(panel, 'offsetHeight', { value: 300, configurable: true });
    setScrollMetrics(list, { scrollTop: 200, clientHeight: 200, scrollHeight: 400 });

    item.dispatchEvent(createTouchEvent('touchstart', 300));
    item.dispatchEvent(createTouchEvent('touchmove', 290));
    item.dispatchEvent(createTouchEvent('touchmove', 190));

    expect(panel.style.animation).toBe('none');
    expect(panel.style.transform).toContain('scale(');
    expect(panel.style.transform).not.toContain('translateY(');

    item.dispatchEvent(createTouchEvent('touchend', 190));
    expect(panel.style.transform).toBe('scale(0.08)');
    await new Promise((resolve) => setTimeout(resolve, 220));

    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('snaps back without dismissing for a short upward drag', async () => {
    const onDismiss = mock(() => {});
    const { getByTestId } = render(<Harness onDismiss={onDismiss} />);
    const panel = getByTestId('panel');
    const list = getByTestId('list');
    const item = getByTestId('item');

    Object.defineProperty(panel, 'offsetHeight', { value: 400, configurable: true });
    setScrollMetrics(list, { scrollTop: 200, clientHeight: 200, scrollHeight: 400 });

    item.dispatchEvent(createTouchEvent('touchstart', 300));
    item.dispatchEvent(createTouchEvent('touchmove', 290));
    item.dispatchEvent(createTouchEvent('touchmove', 265));
    item.dispatchEvent(createTouchEvent('touchend', 265));

    expect(panel.style.transform).toBe('scale(1)');
    await new Promise((resolve) => setTimeout(resolve, 220));

    expect(onDismiss).not.toHaveBeenCalled();
    expect(panel.style.transform).toBe('');
  });

  it('does not hijack upward drag when list is not at the bottom', async () => {
    const onDismiss = mock(() => {});
    const { getByTestId } = render(<Harness onDismiss={onDismiss} />);
    const panel = getByTestId('panel');
    const list = getByTestId('list');
    const item = getByTestId('item');

    Object.defineProperty(panel, 'offsetHeight', { value: 400, configurable: true });
    setScrollMetrics(list, { scrollTop: 0, clientHeight: 200, scrollHeight: 500 });

    item.dispatchEvent(createTouchEvent('touchstart', 300));
    item.dispatchEvent(createTouchEvent('touchmove', 290));
    item.dispatchEvent(createTouchEvent('touchmove', 150));
    item.dispatchEvent(createTouchEvent('touchend', 150));

    expect(panel.style.transform).toBe('');
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('dismisses when dragged up from the bottom handle even if list is not at the bottom', async () => {
    const onDismiss = mock(() => {});
    const { getByTestId } = render(<Harness onDismiss={onDismiss} />);
    const panel = getByTestId('panel');
    const list = getByTestId('list');
    const handle = getByTestId('handle');

    Object.defineProperty(panel, 'offsetHeight', { value: 300, configurable: true });
    setScrollMetrics(list, { scrollTop: 0, clientHeight: 200, scrollHeight: 500 });

    handle.dispatchEvent(createTouchEvent('touchstart', 300));
    handle.dispatchEvent(createTouchEvent('touchmove', 290));
    handle.dispatchEvent(createTouchEvent('touchmove', 180));
    handle.dispatchEvent(createTouchEvent('touchend', 180));

    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

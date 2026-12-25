import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { FloatingNode, FloatingTree } from '@floating-ui/react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { useState } from 'react';
import {
  computePopoverScrollMask,
  getFloatingViewportPadding,
  useFloatingPopover,
} from '../src/lib/useFloatingPopover';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

interface PopoverHarnessProps {
  side?: 'bottom' | 'top';
  align?: 'left' | 'right';
  offset?: number;
  viewportMargin?: number;
  topLayer?: boolean;
  matchAnchorWidth?: boolean;
  maxHeightCap?: number;
  onClose?: () => void;
}

function PopoverHarness({
  side = 'bottom',
  align = 'right',
  offset = 6,
  viewportMargin = 8,
  topLayer = false,
  matchAnchorWidth = false,
  maxHeightCap,
  onClose,
}: PopoverHarnessProps) {
  const [open, setOpen] = useState(true);
  const { refs, floatingStyles, placement, getReferenceProps, getFloatingProps } =
    useFloatingPopover({
      open,
      onOpenChange: (next) => {
        setOpen(next);
        if (!next) onClose?.();
      },
      side,
      align,
      offset,
      viewportMargin,
      topLayer,
      matchAnchorWidth,
      maxHeightCap,
    });

  return (
    <div ref={refs.setReference} {...getReferenceProps()} data-testid="anchor">
      {open && (
        <div
          ref={refs.setFloating}
          data-testid="panel"
          data-placement={placement}
          style={floatingStyles}
          {...getFloatingProps()}
        >
          Content
        </div>
      )}
    </div>
  );
}

function NestedPopoverHarness() {
  const [parentOpen, setParentOpen] = useState(true);
  const [childOpen, setChildOpen] = useState(true);

  const parent = useFloatingPopover({
    open: parentOpen,
    onOpenChange: setParentOpen,
    topLayer: true,
  });

  const child = useFloatingPopover({
    open: childOpen,
    onOpenChange: setChildOpen,
    topLayer: true,
  });

  return (
    <FloatingTree>
      <FloatingNode id={parent.nodeId}>
        <div ref={parent.refs.setReference} {...parent.getReferenceProps()}>
          {parentOpen && (
            <div
              ref={parent.refs.setFloating}
              data-testid="parent-panel"
              style={parent.floatingStyles}
              {...parent.getFloatingProps()}
            >
              Parent
              <FloatingNode id={child.nodeId}>
                <div ref={child.refs.setReference} {...child.getReferenceProps()}>
                  {childOpen && (
                    <div
                      ref={child.refs.setFloating}
                      data-testid="child-panel"
                      style={child.floatingStyles}
                      {...child.getFloatingProps()}
                    >
                      <button type="button" data-testid="child-btn">
                        Child Action
                      </button>
                    </div>
                  )}
                </div>
              </FloatingNode>
            </div>
          )}
        </div>
      </FloatingNode>
    </FloatingTree>
  );
}

function mockAnchorRect(
  el: HTMLElement,
  rect: { top: number; bottom: number; left: number; right: number; width: number; height: number }
) {
  el.getBoundingClientRect = () =>
    ({
      ...rect,
      x: rect.left,
      y: rect.top,
      toJSON: () => {},
    }) as DOMRect;
}

describe('getFloatingViewportPadding', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    dom.cleanup();
  });

  it('uses Math.max across safe insets and measured chrome without double counting', () => {
    const root = document.documentElement;
    root.style.setProperty('--native-inset-top', '44px');
    root.style.setProperty('--native-inset-bottom', '34px');
    root.style.setProperty('--app-header-height', '109px');
    root.style.setProperty('--app-mobile-nav-height', '40px');
    root.style.setProperty('--app-bottom-nav-height', '88px');
    root.style.setProperty('--app-player-height', '72px');

    const padding = getFloatingViewportPadding(8);
    expect(padding.top).toBe(149 + 8);
    expect(padding.bottom).toBe(160 + 8);
    expect(padding.left).toBe(8);
    expect(padding.right).toBe(8);
  });

  it('uses max of app bottom nav and native bottom chrome height', () => {
    const root = document.documentElement;
    root.style.setProperty('--app-bottom-nav-height', '64px');
    root.style.setProperty('--native-bottom-chrome-height', '138px');
    root.style.setProperty('--app-player-height', '0px');

    const padding = getFloatingViewportPadding(8);
    expect(padding.bottom).toBe(138 + 8);
  });

  it('zeroes bottom chrome insets while a text input is focused on coarse-pointer touch devices', () => {
    const origMatchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query === '(pointer: coarse)',
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;

    const root = document.documentElement;
    root.style.setProperty('--native-inset-bottom', '34px');
    root.style.setProperty('--native-bottom-chrome-height', '138px');
    root.style.setProperty('--app-player-height', '92px');

    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();

    try {
      const padding = getFloatingViewportPadding(8);
      expect(padding.bottom).toBe(8);
    } finally {
      input.remove();
      window.matchMedia = origMatchMedia;
    }
  });
});

describe('computePopoverScrollMask', () => {
  it('returns undefined when content fits without overflowing', () => {
    expect(computePopoverScrollMask(0, 300, 300)).toBeUndefined();
    expect(computePopoverScrollMask(0, 300, 301)).toBeUndefined();
  });

  it('fades bottom edge only when scrolled to top and overflowing below', () => {
    expect(computePopoverScrollMask(0, 200, 350)).toBe(
      'linear-gradient(to bottom, black 0px, black calc(100% - 22px), rgba(0, 0, 0, 0.25) 100%)'
    );
  });

  it('fades both top and bottom edges when scrolled partway', () => {
    expect(computePopoverScrollMask(40, 200, 350)).toBe(
      'linear-gradient(to bottom, rgba(0, 0, 0, 0.25) 0px, black 22px, black calc(100% - 22px), rgba(0, 0, 0, 0.25) 100%)'
    );
  });

  it('fades top edge only when scrolled to the bottom', () => {
    expect(computePopoverScrollMask(150, 200, 350)).toBe(
      'linear-gradient(to bottom, rgba(0, 0, 0, 0.25) 0px, black 22px, black 100%)'
    );
  });
});

describe('useFloatingPopover layout, topLayer, and dismissal', () => {
  let dom: DomTestEnvironment;
  let origRaf: typeof window.requestAnimationFrame;
  let origCancelRaf: typeof window.cancelAnimationFrame;
  let rafCallbacks: Map<number, FrameRequestCallback>;

  beforeEach(() => {
    dom = setupDomEnvironment();
    origRaf = window.requestAnimationFrame;
    origCancelRaf = window.cancelAnimationFrame;
    let nextRafId = 1;
    rafCallbacks = new Map();
    window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      const id = nextRafId++;
      rafCallbacks.set(id, cb);
      return id;
    }) as typeof window.requestAnimationFrame;
    window.cancelAnimationFrame = ((id: number) => {
      rafCallbacks.delete(id);
    }) as typeof window.cancelAnimationFrame;
  });

  afterEach(() => {
    rafCallbacks.clear();
    window.requestAnimationFrame = origRaf;
    window.cancelAnimationFrame = origCancelRaf;
    cleanup();
    dom.cleanup();
  });

  async function flushFloating() {
    await act(async () => {
      window.dispatchEvent(new window.Event('resize'));
      const pending = Array.from(rafCallbacks.values());
      rafCallbacks.clear();
      for (const cb of pending) cb(0);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  it('flips upward above the audio player when space below is insufficient and caps maxHeight', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
    document.documentElement.style.setProperty('--app-header-height', '65px');
    document.documentElement.style.setProperty('--app-player-height', '92px');

    const { getByTestId } = render(<PopoverHarness side="bottom" align="right" offset={6} />);
    const anchor = getByTestId('anchor');
    const panel = getByTestId('panel');

    mockAnchorRect(anchor, { top: 448, bottom: 488, left: 700, right: 780, width: 80, height: 40 });
    panel.getBoundingClientRect = () =>
      ({
        top: 0,
        bottom: 360,
        left: 0,
        right: 240,
        width: 240,
        height: 360,
        x: 0,
        y: 0,
        toJSON: () => {},
      }) as DOMRect;
    Object.defineProperty(panel, 'offsetHeight', { configurable: true, value: 360 });
    Object.defineProperty(panel, 'offsetWidth', { configurable: true, value: 240 });

    await flushFloating();

    expect(panel.getAttribute('data-placement')).toMatch(/^top/);
    // spaceAbove = 448 - 65 - 6 - 8 = 369px
    expect(panel.style.maxHeight).toBe('369px');
  });

  it('keeps bottom placement and enforces the 120px floor when keyboard shrinks viewport', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 300 });
    document.documentElement.style.setProperty('--app-header-height', '65px');
    document.documentElement.style.setProperty('--app-bottom-nav-height', '64px');
    document.documentElement.style.setProperty('--app-player-height', '72px');

    const { getByTestId } = render(<PopoverHarness side="bottom" align="right" offset={6} />);
    const anchor = getByTestId('anchor');
    const panel = getByTestId('panel');

    mockAnchorRect(anchor, { top: 115, bottom: 150, left: 260, right: 340, width: 80, height: 35 });
    panel.getBoundingClientRect = () =>
      ({
        top: 0,
        bottom: 320,
        left: 0,
        right: 240,
        width: 240,
        height: 320,
        x: 0,
        y: 0,
        toJSON: () => {},
      }) as DOMRect;
    Object.defineProperty(panel, 'offsetHeight', { configurable: true, value: 320 });
    Object.defineProperty(panel, 'offsetWidth', { configurable: true, value: 240 });

    await flushFloating();

    expect(panel.getAttribute('data-placement')).toMatch(/^bottom/);
    expect(panel.style.maxHeight).toBe('120px');
  });

  it('ignores hidden bottom chrome insets while a touch input is focused so maxHeight does not bounce', async () => {
    const origMatchMedia = window.matchMedia;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 460 });
    window.matchMedia = ((query: string) => ({
      matches: query === '(pointer: coarse)',
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;

    document.documentElement.style.setProperty('--native-bottom-chrome-height', '138px');
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();

    try {
      const { getByTestId } = render(<PopoverHarness topLayer />);
      const anchor = getByTestId('anchor');
      const panel = getByTestId('panel');

      mockAnchorRect(anchor, {
        top: 80,
        bottom: 120,
        left: 200,
        right: 260,
        width: 60,
        height: 40,
      });
      panel.getBoundingClientRect = () =>
        ({
          top: 0,
          bottom: 500,
          left: 0,
          right: 280,
          width: 280,
          height: 500,
          x: 0,
          y: 0,
          toJSON: () => {},
        }) as DOMRect;
      Object.defineProperty(panel, 'offsetHeight', { configurable: true, value: 500 });
      Object.defineProperty(panel, 'offsetWidth', { configurable: true, value: 280 });

      await flushFloating();

      // 460 - 0 (bottom chrome ignored while touch input focused) - 120 - 6 - 8 = 326px
      expect(panel.style.maxHeight).toBe('326px');
    } finally {
      input.remove();
      window.matchMedia = origMatchMedia;
    }
  });

  it('promotes topLayer popovers with popover="manual", showPopover, and position: fixed', () => {
    const showPopoverSpy = mock(() => {});
    const hidePopoverSpy = mock(() => {});
    const proto = HTMLElement.prototype as Omit<HTMLElement, 'showPopover' | 'hidePopover'> & {
      showPopover?: () => void;
      hidePopover?: () => void;
    };
    const origShow = proto.showPopover;
    const origHide = proto.hidePopover;
    proto.showPopover = showPopoverSpy;
    proto.hidePopover = hidePopoverSpy;

    try {
      const { getByTestId, unmount } = render(<PopoverHarness topLayer />);
      const panel = getByTestId('panel');

      expect(panel.getAttribute('popover')).toBe('manual');
      expect(panel.style.position).toBe('fixed');
      expect(panel.style.margin).toBe('0px');
      expect(showPopoverSpy).toHaveBeenCalledTimes(1);

      unmount();
      expect(hidePopoverSpy).toHaveBeenCalledTimes(1);
    } finally {
      if (origShow === undefined) delete proto.showPopover;
      else proto.showPopover = origShow;
      if (origHide === undefined) delete proto.hidePopover;
      else proto.hidePopover = origHide;
    }
  });

  it('closes only the topmost nested popover on Escape and keeps parent open on child clicks', () => {
    const { getByTestId, queryByTestId } = render(<NestedPopoverHarness />);

    expect(getByTestId('parent-panel')).toBeTruthy();
    expect(getByTestId('child-panel')).toBeTruthy();

    // Clicking inside child must keep parent open
    fireEvent.pointerDown(getByTestId('child-btn'));
    fireEvent.click(getByTestId('child-btn'));
    expect(queryByTestId('parent-panel')).not.toBeNull();

    // First Escape closes only child and calls preventDefault()
    const firstEsc = new window.KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      document.dispatchEvent(firstEsc);
    });
    expect(firstEsc.defaultPrevented).toBe(true);
    expect(queryByTestId('child-panel')).toBeNull();
    expect(queryByTestId('parent-panel')).not.toBeNull();

    // Second Escape closes parent
    const secondEsc = new window.KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      document.dispatchEvent(secondEsc);
    });
    expect(secondEsc.defaultPrevented).toBe(true);
    expect(queryByTestId('parent-panel')).toBeNull();
  });
});

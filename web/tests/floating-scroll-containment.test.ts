import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import {
  BOUNDARY_SLOP_PX,
  findFloatingPopupSurface,
  installFloatingPopupScrollContainment,
} from '../src/lib/floating-scroll-containment';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

interface TouchPointLike {
  clientX: number;
  clientY: number;
}

function dispatchTouchEvent(
  target: EventTarget,
  type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel',
  touches: TouchPointLike[],
  options: { cancelable?: boolean } = {}
): Event {
  const event = new window.Event(type, {
    bubbles: true,
    cancelable: options.cancelable ?? type !== 'touchend',
  });
  Object.defineProperty(event, 'touches', { value: touches });
  target.dispatchEvent(event);
  return event;
}

function setScrollMetrics(
  el: HTMLElement,
  metrics: {
    scrollHeight?: number;
    clientHeight?: number;
    scrollTop?: number;
    scrollWidth?: number;
    clientWidth?: number;
    scrollLeft?: number;
    overflowY?: string;
    overflowX?: string;
  }
) {
  if (metrics.scrollHeight !== undefined) {
    Object.defineProperty(el, 'scrollHeight', { value: metrics.scrollHeight, configurable: true });
  }
  if (metrics.clientHeight !== undefined) {
    Object.defineProperty(el, 'clientHeight', { value: metrics.clientHeight, configurable: true });
  }
  if (metrics.scrollTop !== undefined) {
    Object.defineProperty(el, 'scrollTop', {
      value: metrics.scrollTop,
      writable: true,
      configurable: true,
    });
  }
  if (metrics.scrollWidth !== undefined) {
    Object.defineProperty(el, 'scrollWidth', { value: metrics.scrollWidth, configurable: true });
  }
  if (metrics.clientWidth !== undefined) {
    Object.defineProperty(el, 'clientWidth', { value: metrics.clientWidth, configurable: true });
  }
  if (metrics.scrollLeft !== undefined) {
    Object.defineProperty(el, 'scrollLeft', {
      value: metrics.scrollLeft,
      writable: true,
      configurable: true,
    });
  }
  if (metrics.overflowY !== undefined) {
    el.style.overflowY = metrics.overflowY;
  }
  if (metrics.overflowX !== undefined) {
    el.style.overflowX = metrics.overflowX;
  }
}

describe('findFloatingPopupSurface', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    dom.cleanup();
  });

  it('matches popover animations, role=menu, and role=listbox popups including SVG and Text descendants', () => {
    const popover = document.createElement('div');
    popover.className = 'animate-popover-in';
    const button = document.createElement('button');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    svg.appendChild(path);
    const label = document.createTextNode('Edit Metadata');
    button.appendChild(svg);
    button.appendChild(label);
    popover.appendChild(button);
    document.body.appendChild(popover);

    expect(findFloatingPopupSurface(popover)).toBe(popover);
    expect(findFloatingPopupSurface(button)).toBe(popover);
    expect(findFloatingPopupSurface(svg)).toBe(popover);
    expect(findFloatingPopupSurface(path)).toBe(popover);
    expect(findFloatingPopupSurface(label)).toBe(popover);

    const roleMenu = document.createElement('div');
    roleMenu.setAttribute('role', 'menu');
    roleMenu.className = 'theme-popover-shadow';
    document.body.appendChild(roleMenu);
    expect(findFloatingPopupSurface(roleMenu)).toBe(roleMenu);

    const roleListbox = document.createElement('div');
    roleListbox.setAttribute('role', 'listbox');
    roleListbox.className = 'theme-popover-shadow';
    document.body.appendChild(roleListbox);
    expect(findFloatingPopupSurface(roleListbox)).toBe(roleListbox);
  });

  it('excludes pointer-events-none tooltips, plain page content, and modal dialogs', () => {
    const tooltip = document.createElement('div');
    tooltip.className = 'animate-popover-in pointer-events-none';
    const tooltipText = document.createElement('span');
    tooltip.appendChild(tooltipText);
    document.body.appendChild(tooltip);

    const modal = document.createElement('div');
    modal.setAttribute('role', 'dialog');
    modal.className = 'ui-modal-panel theme-modal-shadow';
    document.body.appendChild(modal);

    const plain = document.createElement('div');
    document.body.appendChild(plain);

    expect(findFloatingPopupSurface(tooltip)).toBeNull();
    expect(findFloatingPopupSurface(tooltipText)).toBeNull();
    expect(findFloatingPopupSurface(modal)).toBeNull();
    expect(findFloatingPopupSurface(plain)).toBeNull();
    expect(findFloatingPopupSurface(null)).toBeNull();
  });
});

describe('installFloatingPopupScrollContainment', () => {
  let dom: DomTestEnvironment;
  let cleanupContainment: () => void;

  beforeEach(() => {
    dom = setupDomEnvironment();
    cleanupContainment = installFloatingPopupScrollContainment(document);
  });

  afterEach(() => {
    cleanupContainment();
    dom.cleanup();
  });

  it('prevents vertical touchmove in both directions on a non-overflowing menu', () => {
    const menu = document.createElement('div');
    menu.className = 'animate-popover-in';
    const item = document.createElement('button');
    menu.appendChild(item);
    document.body.appendChild(menu);
    setScrollMetrics(menu, {
      overflowY: 'auto',
      scrollHeight: 300,
      clientHeight: 300,
      scrollTop: 0,
    });

    dispatchTouchEvent(item, 'touchstart', [{ clientX: 100, clientY: 200 }]);
    const moveUp = dispatchTouchEvent(item, 'touchmove', [{ clientX: 100, clientY: 190 }]);
    expect(moveUp.defaultPrevented).toBe(true);

    const moveDown = dispatchTouchEvent(item, 'touchmove', [{ clientX: 100, clientY: 210 }]);
    expect(moveDown.defaultPrevented).toBe(true);

    dispatchTouchEvent(item, 'touchend', []);
  });

  it('allows scrolling inside an overflowing menu and prevents chaining past top/bottom edges', () => {
    const menu = document.createElement('div');
    menu.className = 'animate-popover-in';
    const item = document.createElement('button');
    menu.appendChild(item);
    document.body.appendChild(menu);
    setScrollMetrics(menu, {
      overflowY: 'auto',
      scrollHeight: 500,
      clientHeight: 200,
      scrollTop: 0,
    });

    // Upward drag (scrolling down) at top edge is allowed
    dispatchTouchEvent(item, 'touchstart', [{ clientX: 100, clientY: 200 }]);
    const scrollDown = dispatchTouchEvent(item, 'touchmove', [{ clientX: 100, clientY: 180 }]);
    expect(scrollDown.defaultPrevented).toBe(false);
    dispatchTouchEvent(item, 'touchend', []);

    // Downward drag (scrolling up) from middle is allowed
    setScrollMetrics(menu, { scrollTop: 50 });
    dispatchTouchEvent(item, 'touchstart', [{ clientX: 100, clientY: 200 }]);
    const scrollUp = dispatchTouchEvent(item, 'touchmove', [{ clientX: 100, clientY: 220 }]);
    expect(scrollUp.defaultPrevented).toBe(false);
    dispatchTouchEvent(item, 'touchend', []);

    // Small downward jitter (< BOUNDARY_SLOP_PX) at top edge is allowed
    setScrollMetrics(menu, { scrollTop: 0 });
    dispatchTouchEvent(item, 'touchstart', [{ clientX: 100, clientY: 200 }]);
    const tinyJitter = dispatchTouchEvent(item, 'touchmove', [
      { clientX: 100, clientY: 200 + BOUNDARY_SLOP_PX - 2 },
    ]);
    expect(tinyJitter.defaultPrevented).toBe(false);

    // Continued downward drag (>= BOUNDARY_SLOP_PX) at top edge is prevented
    const pastTop = dispatchTouchEvent(item, 'touchmove', [
      { clientX: 100, clientY: 200 + BOUNDARY_SLOP_PX },
    ]);
    expect(pastTop.defaultPrevented).toBe(true);
    dispatchTouchEvent(item, 'touchend', []);

    // Upward drag (>= BOUNDARY_SLOP_PX) at bottom edge is prevented
    setScrollMetrics(menu, { scrollTop: 300 });
    dispatchTouchEvent(item, 'touchstart', [{ clientX: 100, clientY: 200 }]);
    const pastBottom = dispatchTouchEvent(item, 'touchmove', [
      { clientX: 100, clientY: 200 - BOUNDARY_SLOP_PX },
    ]);
    expect(pastBottom.defaultPrevented).toBe(true);
    dispatchTouchEvent(item, 'touchend', []);
  });

  it('allows scrolling nested list inside flex-col popup while blocking drags on fixed footer', () => {
    const popup = document.createElement('div');
    popup.className = 'animate-popover-in';
    setScrollMetrics(popup, { overflowY: 'hidden', scrollHeight: 300, clientHeight: 300 });

    const list = document.createElement('div');
    setScrollMetrics(list, {
      overflowY: 'auto',
      scrollHeight: 400,
      clientHeight: 200,
      scrollTop: 0,
    });
    const listItem = document.createElement('button');
    list.appendChild(listItem);

    const footer = document.createElement('div');
    const footerBtn = document.createElement('button');
    footer.appendChild(footerBtn);

    popup.appendChild(list);
    popup.appendChild(footer);
    document.body.appendChild(popup);

    dispatchTouchEvent(listItem, 'touchstart', [{ clientX: 50, clientY: 150 }]);
    const listScroll = dispatchTouchEvent(listItem, 'touchmove', [{ clientX: 50, clientY: 130 }]);
    expect(listScroll.defaultPrevented).toBe(false);
    dispatchTouchEvent(listItem, 'touchend', []);

    dispatchTouchEvent(footerBtn, 'touchstart', [{ clientX: 50, clientY: 280 }]);
    const footerDrag = dispatchTouchEvent(footerBtn, 'touchmove', [{ clientX: 50, clientY: 260 }]);
    expect(footerDrag.defaultPrevented).toBe(true);
    dispatchTouchEvent(footerBtn, 'touchend', []);
  });

  it('bypasses containment for enabled range sliders but blocks disabled/locked sliders', () => {
    const popup = document.createElement('div');
    popup.className = 'animate-popover-in';
    setScrollMetrics(popup, { overflowY: 'auto', scrollHeight: 200, clientHeight: 200 });

    const enabledSlider = document.createElement('input');
    enabledSlider.type = 'range';
    const disabledSlider = document.createElement('input');
    disabledSlider.type = 'range';
    disabledSlider.disabled = true;

    popup.appendChild(enabledSlider);
    popup.appendChild(disabledSlider);
    document.body.appendChild(popup);

    dispatchTouchEvent(enabledSlider, 'touchstart', [{ clientX: 50, clientY: 50 }]);
    const enabledMove = dispatchTouchEvent(enabledSlider, 'touchmove', [
      { clientX: 80, clientY: 50 },
    ]);
    expect(enabledMove.defaultPrevented).toBe(false);
    dispatchTouchEvent(enabledSlider, 'touchend', []);

    dispatchTouchEvent(disabledSlider, 'touchstart', [{ clientX: 50, clientY: 50 }]);
    const disabledMove = dispatchTouchEvent(disabledSlider, 'touchmove', [
      { clientX: 50, clientY: 70 },
    ]);
    expect(disabledMove.defaultPrevented).toBe(true);
    dispatchTouchEvent(disabledSlider, 'touchend', []);
  });

  it('allows horizontal panning inside inputs while blocking vertical drags on non-overflowing popups', () => {
    const popup = document.createElement('div');
    popup.className = 'animate-popover-in';
    setScrollMetrics(popup, { overflowY: 'auto', scrollHeight: 100, clientHeight: 100 });

    const urlInput = document.createElement('input');
    urlInput.type = 'url';
    popup.appendChild(urlInput);
    document.body.appendChild(popup);

    dispatchTouchEvent(urlInput, 'touchstart', [{ clientX: 50, clientY: 50 }]);
    const horizontalMove = dispatchTouchEvent(urlInput, 'touchmove', [
      { clientX: 90, clientY: 52 },
    ]);
    expect(horizontalMove.defaultPrevented).toBe(false);
    dispatchTouchEvent(urlInput, 'touchend', []);

    dispatchTouchEvent(urlInput, 'touchstart', [{ clientX: 50, clientY: 50 }]);
    const verticalMove = dispatchTouchEvent(urlInput, 'touchmove', [{ clientX: 52, clientY: 80 }]);
    expect(verticalMove.defaultPrevented).toBe(true);
    dispatchTouchEvent(urlInput, 'touchend', []);
  });

  it('respects already defaultPrevented touchmove events from popup-level gestures', () => {
    const popup = document.createElement('div');
    popup.className = 'animate-popover-in';
    setScrollMetrics(popup, { overflowY: 'auto', scrollHeight: 200, clientHeight: 200 });
    let sawHandler = false;
    popup.addEventListener('touchmove', (e) => {
      sawHandler = true;
      e.preventDefault();
    });
    document.body.appendChild(popup);

    dispatchTouchEvent(popup, 'touchstart', [{ clientX: 50, clientY: 100 }]);
    const move = dispatchTouchEvent(popup, 'touchmove', [{ clientX: 50, clientY: 80 }]);
    expect(sawHandler).toBe(true);
    expect(move.defaultPrevented).toBe(true);
    dispatchTouchEvent(popup, 'touchend', []);
  });

  it('does not attach touchmove blocking for touches outside floating popups and detaches cleanly on touchend/touchcancel', () => {
    const addSpy = document.addEventListener.bind(document);
    const removeSpy = document.removeEventListener.bind(document);
    const addedEvents: string[] = [];
    const removedEvents: string[] = [];

    cleanupContainment();
    document.addEventListener = ((
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions
    ) => {
      addedEvents.push(type);
      addSpy(type, listener, options);
    }) as typeof document.addEventListener;
    document.removeEventListener = ((
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | EventListenerOptions
    ) => {
      removedEvents.push(type);
      removeSpy(type, listener, options);
    }) as typeof document.removeEventListener;

    try {
      cleanupContainment = installFloatingPopupScrollContainment(document);
      addedEvents.length = 0;
      removedEvents.length = 0;

      const outside = document.createElement('div');
      document.body.appendChild(outside);

      dispatchTouchEvent(outside, 'touchstart', [{ clientX: 50, clientY: 50 }]);
      const outsideMove = dispatchTouchEvent(outside, 'touchmove', [{ clientX: 50, clientY: 100 }]);
      expect(outsideMove.defaultPrevented).toBe(false);
      expect(addedEvents).not.toContain('touchmove');

      const menu = document.createElement('div');
      menu.className = 'animate-popover-in';
      document.body.appendChild(menu);

      dispatchTouchEvent(menu, 'touchstart', [{ clientX: 50, clientY: 50 }]);
      expect(addedEvents.filter((t) => t === 'touchmove').length).toBe(1);

      dispatchTouchEvent(menu, 'touchcancel', []);
      expect(removedEvents.filter((t) => t === 'touchmove').length).toBe(1);

      dispatchTouchEvent(menu, 'touchstart', [{ clientX: 50, clientY: 50 }]);
      expect(addedEvents.filter((t) => t === 'touchmove').length).toBe(2);

      dispatchTouchEvent(menu, 'touchend', []);
      expect(removedEvents.filter((t) => t === 'touchmove').length).toBe(2);
    } finally {
      document.addEventListener = addSpy;
      document.removeEventListener = removeSpy;
    }
  });

  it('prevents wheel scrolling through non-overflowing popups and overflow-hidden popup chrome while allowing scrollable inner lists', () => {
    cleanupContainment = installFloatingPopupScrollContainment(document);

    const popup = document.createElement('div');
    popup.className = 'animate-popover-in';
    popup.style.overflow = 'hidden';
    const scroller = document.createElement('div');
    scroller.style.overflowY = 'auto';
    Object.defineProperty(scroller, 'clientHeight', { value: 100 });
    Object.defineProperty(scroller, 'scrollHeight', { value: 300 });
    Object.defineProperty(scroller, 'scrollTop', { value: 50, writable: true });
    popup.appendChild(scroller);
    document.body.appendChild(popup);

    popup.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
    const blockedOnHeader = new window.WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      deltaY: 40,
    });
    popup.dispatchEvent(blockedOnHeader);
    expect(blockedOnHeader.defaultPrevented).toBe(true);

    const allowedInScroller = new window.WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      deltaY: 40,
    });
    scroller.dispatchEvent(allowedInScroller);
    expect(allowedInScroller.defaultPrevented).toBe(false);

    scroller.scrollTop = 0;
    const blockedAtTop = new window.WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      deltaY: -40,
    });
    scroller.dispatchEvent(blockedAtTop);
    expect(blockedAtTop.defaultPrevented).toBe(true);

    popup.dispatchEvent(
      new window.MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body })
    );
    const outsideWheel = new window.WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      deltaY: 40,
    });
    document.body.dispatchEvent(outsideWheel);
    expect(outsideWheel.defaultPrevented).toBe(false);
  });
});

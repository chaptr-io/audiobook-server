import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  computeRubberBandPull,
  createPullToRefreshController,
  type DialogElementLike,
  hasOpenModalDialog,
  PULL_MAX_VISUAL_PX,
  PULL_SLOP_PX,
  PULL_THRESHOLD_PX,
  shouldIgnorePullToRefreshTarget,
} from '../src/lib/pull-to-refresh';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

describe('computeRubberBandPull', () => {
  test('returns 0 within initial touch slop and grows asymptotically below maxVisualPx', () => {
    expect(computeRubberBandPull(0)).toBe(0);
    expect(computeRubberBandPull(PULL_SLOP_PX)).toBe(0);

    const small = computeRubberBandPull(PULL_SLOP_PX + 20);
    const medium = computeRubberBandPull(PULL_SLOP_PX + 120);
    const huge = computeRubberBandPull(2000);

    expect(small).toBeGreaterThan(0);
    expect(medium).toBeGreaterThan(small);
    expect(huge).toBeGreaterThan(medium);
    expect(huge).toBeLessThanOrEqual(PULL_MAX_VISUAL_PX);
  });
});

describe('createPullToRefreshController', () => {
  test('rejects start when page is scrolled down or touchCount is not 1', () => {
    const ctrl = createPullToRefreshController();

    expect(ctrl.start({ x: 100, y: 100, scrollY: 1, touchCount: 1 })).toBe(false);
    expect(ctrl.getPhase()).toBe('idle');

    expect(ctrl.start({ x: 100, y: 100, scrollY: 0, touchCount: 2 })).toBe(false);
    expect(ctrl.getPhase()).toBe('idle');
  });

  test('ignores movement within touch slop before locking direction', () => {
    const ctrl = createPullToRefreshController();
    expect(ctrl.start({ x: 100, y: 100, scrollY: 0, touchCount: 1 })).toBe(true);

    expect(ctrl.move({ x: 102, y: 106, scrollY: 0, touchCount: 1 })).toBeNull();
    expect(ctrl.getPhase()).toBe('tracking');
  });

  test('cancels on upward swipe or predominantly horizontal swipe', () => {
    const ctrl = createPullToRefreshController();

    ctrl.start({ x: 100, y: 100, scrollY: 0, touchCount: 1 });
    expect(ctrl.move({ x: 100, y: 80, scrollY: 0, touchCount: 1 })).toBeNull();
    expect(ctrl.getPhase()).toBe('cancelled');

    ctrl.start({ x: 100, y: 100, scrollY: 0, touchCount: 1 });
    expect(ctrl.move({ x: 140, y: 115, scrollY: 0, touchCount: 1 })).toBeNull();
    expect(ctrl.getPhase()).toBe('cancelled');
  });

  test('enters pulling, tracks threshold readiness, and resets on short release', () => {
    const ctrl = createPullToRefreshController();
    ctrl.start({ x: 100, y: 100, scrollY: 0, touchCount: 1 });

    const shortPull = ctrl.move({ x: 102, y: 140, scrollY: 0, touchCount: 1 });
    expect(shortPull).not.toBeNull();
    expect(ctrl.getPhase()).toBe('pulling');
    expect(shortPull!.distance).toBeGreaterThan(0);
    expect(shortPull!.distance).toBeLessThan(PULL_THRESHOLD_PX);
    expect(shortPull!.ready).toBe(false);

    expect(ctrl.end()).toBe(false);
    expect(ctrl.getPhase()).toBe('idle');
  });

  test('commits refresh past threshold and ignores further starts while refreshing', () => {
    const ctrl = createPullToRefreshController();
    ctrl.start({ x: 100, y: 100, scrollY: 0, touchCount: 1 });

    const fullPull = ctrl.move({ x: 100, y: 360, scrollY: 0, touchCount: 1 });
    expect(fullPull).not.toBeNull();
    expect(fullPull!.distance).toBeGreaterThanOrEqual(PULL_THRESHOLD_PX);
    expect(fullPull!.progress).toBe(1);
    expect(fullPull!.ready).toBe(true);

    expect(ctrl.end()).toBe(true);
    expect(ctrl.getPhase()).toBe('refreshing');

    expect(ctrl.start({ x: 100, y: 100, scrollY: 0, touchCount: 1 })).toBe(false);
    expect(ctrl.getPhase()).toBe('refreshing');
  });

  test('cancels pulling on multi-touch or if page scrolls mid-gesture', () => {
    const ctrl = createPullToRefreshController();
    ctrl.start({ x: 100, y: 100, scrollY: 0, touchCount: 1 });
    expect(ctrl.move({ x: 100, y: 150, scrollY: 0, touchCount: 1 })).not.toBeNull();
    expect(ctrl.getPhase()).toBe('pulling');

    expect(ctrl.move({ x: 100, y: 170, scrollY: 0, touchCount: 2 })).toBeNull();
    expect(ctrl.getPhase()).toBe('cancelled');
    expect(ctrl.end()).toBe(false);

    ctrl.start({ x: 100, y: 100, scrollY: 0, touchCount: 1 });
    expect(ctrl.move({ x: 100, y: 150, scrollY: 0, touchCount: 1 })).not.toBeNull();
    expect(ctrl.move({ x: 100, y: 170, scrollY: 5, touchCount: 1 })).toBeNull();
    expect(ctrl.getPhase()).toBe('cancelled');
  });
});

describe('hasOpenModalDialog', () => {
  function makeDialog({
    ariaHidden = null,
    style = {},
  }: {
    ariaHidden?: string | null;
    style?: { visibility?: string; display?: string };
  } = {}): DialogElementLike {
    return {
      getAttribute: (name: string) => (name === 'aria-hidden' ? ariaHidden : null),
      style,
    };
  }

  function makeRoot(dialogs: DialogElementLike[]) {
    return {
      querySelectorAll: () => dialogs,
    };
  }

  test('returns false when root is nullish or no dialogs exist', () => {
    expect(hasOpenModalDialog(null)).toBe(false);
    expect(hasOpenModalDialog(undefined)).toBe(false);
    expect(hasOpenModalDialog(makeRoot([]))).toBe(false);
  });

  test('returns true when a visible dialog exists', () => {
    const visibleDialog = makeDialog();
    expect(
      hasOpenModalDialog(makeRoot([visibleDialog]), () => ({
        display: 'flex',
        visibility: 'visible',
      }))
    ).toBe(true);
  });

  test('ignores parked or hidden dialogs (aria-hidden, inline hidden, or computed hidden/none)', () => {
    const ariaHiddenDialog = makeDialog({ ariaHidden: 'true' });
    const inlineHiddenDialog = makeDialog({ style: { visibility: 'hidden' } });
    const inlineNoneDialog = makeDialog({ style: { display: 'none' } });
    const computedHiddenDialog = makeDialog();
    const computedNoneDialog = makeDialog();

    expect(
      hasOpenModalDialog(
        makeRoot([ariaHiddenDialog, inlineHiddenDialog, inlineNoneDialog]),
        () => ({
          display: 'flex',
          visibility: 'visible',
        })
      )
    ).toBe(false);

    expect(
      hasOpenModalDialog(makeRoot([computedHiddenDialog]), () => ({
        display: 'flex',
        visibility: 'hidden',
      }))
    ).toBe(false);

    expect(
      hasOpenModalDialog(makeRoot([computedNoneDialog]), () => ({
        display: 'none',
        visibility: 'visible',
      }))
    ).toBe(false);
  });

  test('returns true when a parked hidden dialog coexists with an open modal', () => {
    const parkedSheet = makeDialog({ ariaHidden: 'true', style: { visibility: 'hidden' } });
    const openModal = makeDialog();

    expect(
      hasOpenModalDialog(makeRoot([parkedSheet, openModal]), () => ({
        display: 'block',
        visibility: 'visible',
      }))
    ).toBe(true);
  });

  test('finishRefresh resets the controller from refreshing back to idle', () => {
    const controller = createPullToRefreshController();
    expect(controller.start({ x: 100, y: 100, scrollY: 0, touchCount: 1 })).toBe(true);
    const preview = controller.move({ x: 100, y: 360, scrollY: 0, touchCount: 1 });
    expect(preview?.ready).toBe(true);
    expect(controller.end()).toBe(true);
    expect(controller.getPhase()).toBe('refreshing');

    controller.cancel();
    expect(controller.getPhase()).toBe('refreshing');

    controller.finishRefresh();
    expect(controller.getPhase()).toBe('idle');
    expect(controller.start({ x: 100, y: 100, scrollY: 0, touchCount: 1 })).toBe(true);
  });
});

describe('shouldIgnorePullToRefreshTarget', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    dom.cleanup();
  });

  test('ignores open floating menus, popovers, and listboxes even at scrollTop === 0', () => {
    const popover = document.createElement('div');
    popover.className = 'animate-popover-in';
    const popoverItem = document.createElement('button');
    popover.appendChild(popoverItem);
    document.body.appendChild(popover);

    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.className = 'theme-popover-shadow';
    document.body.appendChild(menu);

    const listbox = document.createElement('div');
    listbox.setAttribute('role', 'listbox');
    listbox.className = 'theme-popover-shadow';
    document.body.appendChild(listbox);

    expect(shouldIgnorePullToRefreshTarget(popover)).toBe(true);
    expect(shouldIgnorePullToRefreshTarget(popoverItem)).toBe(true);
    expect(shouldIgnorePullToRefreshTarget(menu)).toBe(true);
    expect(shouldIgnorePullToRefreshTarget(listbox)).toBe(true);
  });

  test('allows regular page content and pointer-events-none tooltips', () => {
    const pageContent = document.createElement('div');
    const textNode = document.createTextNode('Match with Auto');
    pageContent.appendChild(textNode);
    document.body.appendChild(pageContent);

    const tooltip = document.createElement('div');
    tooltip.className = 'animate-popover-in pointer-events-none';
    document.body.appendChild(tooltip);

    expect(shouldIgnorePullToRefreshTarget(pageContent)).toBe(false);
    expect(shouldIgnorePullToRefreshTarget(textNode)).toBe(false);
    expect(shouldIgnorePullToRefreshTarget(tooltip)).toBe(false);
  });

  test('allows unfocused inputs, textareas, and selects so form-heavy pages can pull to refresh', () => {
    const input = document.createElement('input');
    input.type = 'text';
    const textarea = document.createElement('textarea');
    const select = document.createElement('select');
    document.body.append(input, textarea, select);

    expect(shouldIgnorePullToRefreshTarget(input)).toBe(false);
    expect(shouldIgnorePullToRefreshTarget(textarea)).toBe(false);
    expect(shouldIgnorePullToRefreshTarget(select)).toBe(false);
  });

  test('ignores focused editable controls, sliders, color inputs, and data-ptr-ignore', () => {
    const input = document.createElement('input');
    input.type = 'text';
    const textarea = document.createElement('textarea');
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    const editableChild = document.createElement('span');
    editable.appendChild(editableChild);
    const range = document.createElement('input');
    range.type = 'range';
    const color = document.createElement('input');
    color.type = 'color';
    const slider = document.createElement('div');
    slider.setAttribute('role', 'slider');
    const optOut = document.createElement('div');
    optOut.setAttribute('data-ptr-ignore', '');
    document.body.append(input, textarea, editable, range, color, slider, optOut);

    input.focus();
    expect(shouldIgnorePullToRefreshTarget(input)).toBe(true);
    expect(shouldIgnorePullToRefreshTarget(textarea)).toBe(false);

    textarea.focus();
    expect(shouldIgnorePullToRefreshTarget(textarea)).toBe(true);
    expect(shouldIgnorePullToRefreshTarget(input)).toBe(false);

    editable.focus();
    expect(shouldIgnorePullToRefreshTarget(editable)).toBe(true);
    expect(shouldIgnorePullToRefreshTarget(editableChild)).toBe(true);

    expect(shouldIgnorePullToRefreshTarget(range)).toBe(true);
    expect(shouldIgnorePullToRefreshTarget(color)).toBe(true);
    expect(shouldIgnorePullToRefreshTarget(slider)).toBe(true);
    expect(shouldIgnorePullToRefreshTarget(optOut)).toBe(true);
  });
});

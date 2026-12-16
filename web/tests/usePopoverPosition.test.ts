import { describe, expect, it } from 'bun:test';
import {
  computePopoverScrollMask,
  computePopoverVerticalLayout,
} from '../src/lib/usePopoverPosition';

describe('computePopoverVerticalLayout', () => {
  it('flips upward when active audio player leaves insufficient space below', () => {
    const layout = computePopoverVerticalLayout({
      viewportHeight: 900,
      anchorTop: 448,
      anchorBottom: 488,
      naturalHeight: 360,
      side: 'bottom',
      offset: 6,
      viewportMargin: 8,
      insets: {
        safeTop: 0,
        safeBottom: 0,
        headerHeight: 65,
        mobileNavHeight: 0,
        bottomNavHeight: 0,
        playerHeight: 92,
      },
    });

    expect(layout.spaceBelow).toBe(306);
    expect(layout.spaceAbove).toBe(369);
    expect(layout.chosenSide).toBe('top');
    expect(layout.maxHeight).toBe(369);
  });

  it('opens downward when audio player is hidden and bottom space fits', () => {
    const layout = computePopoverVerticalLayout({
      viewportHeight: 900,
      anchorTop: 448,
      anchorBottom: 488,
      naturalHeight: 360,
      side: 'bottom',
      offset: 6,
      viewportMargin: 8,
      insets: {
        safeTop: 0,
        safeBottom: 0,
        headerHeight: 65,
        mobileNavHeight: 0,
        bottomNavHeight: 0,
        playerHeight: 0,
      },
    });

    expect(layout.spaceBelow).toBe(398);
    expect(layout.chosenSide).toBe('bottom');
    expect(layout.maxHeight).toBe(398);
  });

  it('uses Math.max across safe insets and measured chrome without double counting', () => {
    const layout = computePopoverVerticalLayout({
      viewportHeight: 800,
      anchorTop: 250,
      anchorBottom: 290,
      naturalHeight: 500,
      side: 'bottom',
      offset: 6,
      viewportMargin: 8,
      insets: {
        safeTop: 44,
        safeBottom: 34,
        headerHeight: 109,
        mobileNavHeight: 40,
        bottomNavHeight: 88,
        playerHeight: 72,
      },
    });

    expect(layout.spaceAbove).toBe(250 - 149 - 6 - 8);
    expect(layout.spaceBelow).toBe(800 - 160 - 290 - 6 - 8);
    expect(layout.chosenSide).toBe('bottom');
    expect(layout.maxHeight).toBe(336);
  });

  it('caps maxHeight to available space and honors the 120px minimum floor', () => {
    const constrained = computePopoverVerticalLayout({
      viewportHeight: 500,
      anchorTop: 220,
      anchorBottom: 260,
      naturalHeight: 350,
      side: 'bottom',
      offset: 6,
      viewportMargin: 8,
      insets: {
        safeTop: 0,
        safeBottom: 0,
        headerHeight: 65,
        mobileNavHeight: 0,
        bottomNavHeight: 0,
        playerHeight: 92,
      },
    });

    expect(constrained.spaceAbove).toBe(141);
    expect(constrained.spaceBelow).toBe(134);
    expect(constrained.chosenSide).toBe('top');
    expect(constrained.maxHeight).toBe(141);

    const tiny = computePopoverVerticalLayout({
      viewportHeight: 280,
      anchorTop: 120,
      anchorBottom: 160,
      naturalHeight: 350,
      side: 'bottom',
      offset: 6,
      viewportMargin: 8,
      insets: {
        safeTop: 0,
        safeBottom: 0,
        headerHeight: 65,
        mobileNavHeight: 0,
        bottomNavHeight: 0,
        playerHeight: 92,
      },
    });

    expect(tiny.chosenSide).toBe('bottom');
    expect(tiny.maxHeight).toBe(120);
  });

  it('keeps bottom placement when keyboard shrinks viewport and space above is below minimum height', () => {
    const layout = computePopoverVerticalLayout({
      viewportHeight: 300,
      anchorTop: 115,
      anchorBottom: 150,
      naturalHeight: 320,
      side: 'bottom',
      offset: 6,
      viewportMargin: 8,
      insets: {
        safeTop: 0,
        safeBottom: 0,
        headerHeight: 65,
        mobileNavHeight: 0,
        bottomNavHeight: 64,
        playerHeight: 72,
      },
    });

    expect(layout.spaceAbove).toBeLessThan(120);
    expect(layout.chosenSide).toBe('bottom');
    expect(layout.maxHeight).toBe(120);
  });

  it('honors optional maxHeightCap without exceeding available space or dropping below 120px', () => {
    const capped = computePopoverVerticalLayout({
      viewportHeight: 1200,
      anchorTop: 200,
      anchorBottom: 240,
      naturalHeight: 600,
      side: 'bottom',
      offset: 6,
      viewportMargin: 8,
      maxHeightCap: 320,
      insets: {
        safeTop: 0,
        safeBottom: 0,
        headerHeight: 65,
        mobileNavHeight: 0,
        bottomNavHeight: 0,
        playerHeight: 0,
      },
    });

    expect(capped.chosenSide).toBe('bottom');
    expect(capped.maxHeight).toBe(320);

    const spaceConstrained = computePopoverVerticalLayout({
      viewportHeight: 480,
      anchorTop: 200,
      anchorBottom: 240,
      naturalHeight: 600,
      side: 'bottom',
      offset: 6,
      viewportMargin: 8,
      maxHeightCap: 320,
      insets: {
        safeTop: 0,
        safeBottom: 0,
        headerHeight: 65,
        mobileNavHeight: 0,
        bottomNavHeight: 0,
        playerHeight: 0,
      },
    });

    expect(spaceConstrained.maxHeight).toBe(226);
  });

  it('preserves side=top for player-docked triggers and caps below top header', () => {
    const layout = computePopoverVerticalLayout({
      viewportHeight: 400,
      anchorTop: 324,
      anchorBottom: 360,
      naturalHeight: 300,
      side: 'top',
      offset: 8,
      viewportMargin: 8,
      insets: {
        safeTop: 0,
        safeBottom: 0,
        headerHeight: 65,
        mobileNavHeight: 0,
        bottomNavHeight: 0,
        playerHeight: 92,
      },
    });

    expect(layout.chosenSide).toBe('top');
    expect(layout.spaceAbove).toBe(243);
    expect(layout.maxHeight).toBe(243);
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

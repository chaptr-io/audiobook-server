import { describe, expect, it } from 'bun:test';
import {
  computeGridColumnCount,
  computeVirtualRange,
  getCachedContainerWidth,
  recordMeasuredContainerWidth,
  resetCachedContainerWidth,
  resolveStickyHeaderOffset,
} from '../src/lib/useWindowVirtualizer';

describe('computeVirtualRange', () => {
  it('returns empty range when count is 0 or rowHeight <= 0', () => {
    expect(
      computeVirtualRange({
        count: 0,
        rowHeight: 200,
        scrollTop: 0,
        viewportHeight: 800,
        containerTop: 100,
      })
    ).toEqual({
      startIndex: 0,
      endIndex: -1,
      topPadding: 0,
      bottomPadding: 0,
      totalHeight: 0,
    });

    expect(
      computeVirtualRange({
        count: 10,
        rowHeight: 0,
        scrollTop: 0,
        viewportHeight: 800,
        containerTop: 100,
      })
    ).toEqual({
      startIndex: 0,
      endIndex: -1,
      topPadding: 0,
      bottomPadding: 0,
      totalHeight: 0,
    });
  });

  it('renders all items when list fits within viewport + overscan', () => {
    const range = computeVirtualRange({
      count: 5,
      rowHeight: 100,
      scrollTop: 0,
      viewportHeight: 800,
      containerTop: 100,
      overscan: 2,
    });

    expect(range).toEqual({
      startIndex: 0,
      endIndex: 4,
      topPadding: 0,
      bottomPadding: 0,
      totalHeight: 500,
    });
  });

  it('computes overscan window and padding when scrolled mid-list', () => {
    const range = computeVirtualRange({
      count: 100,
      rowHeight: 100,
      scrollTop: 2100,
      viewportHeight: 500,
      containerTop: 100,
      overscan: 2,
    });

    // relativeTop = 2000 -> row 20; relativeBottom = 2500 -> row 25
    // with overscan 2: start = 18, end = 27
    expect(range).toEqual({
      startIndex: 18,
      endIndex: 27,
      topPadding: 1800,
      bottomPadding: (99 - 27) * 100,
      totalHeight: 10000,
    });
  });

  it('clamps start and end at bottom of list', () => {
    const range = computeVirtualRange({
      count: 20,
      rowHeight: 100,
      scrollTop: 1800,
      viewportHeight: 800,
      containerTop: 100,
      overscan: 3,
    });

    expect(range.startIndex).toBe(14);
    expect(range.endIndex).toBe(19);
    expect(range.topPadding).toBe(1400);
    expect(range.bottomPadding).toBe(0);
    expect(range.totalHeight).toBe(2000);
  });

  it('handles containerTop below current scrollTop', () => {
    const range = computeVirtualRange({
      count: 50,
      rowHeight: 100,
      scrollTop: 0,
      viewportHeight: 600,
      containerTop: 400,
      overscan: 1,
    });

    // relativeTop = -400 -> clamped to 0; relativeBottom = 200 -> row 2 + overscan 1 = 3
    expect(range.startIndex).toBe(0);
    expect(range.endIndex).toBe(3);
    expect(range.topPadding).toBe(0);
    expect(range.bottomPadding).toBe((49 - 3) * 100);
  });
});

describe('computeGridColumnCount', () => {
  it('returns 2 when containerWidth is 0 or windowWidth is below mobile breakpoint', () => {
    expect(computeGridColumnCount(0, 192)).toBe(2);
    expect(computeGridColumnCount(500, 192, 16, 640, 390)).toBe(2);
  });

  it('calculates column count from containerWidth, cardSizePx, and gapPx on desktop', () => {
    // (1000 + 16) / (192 + 16) = 1016 / 208 = 4.88 -> 4
    expect(computeGridColumnCount(1000, 192, 16, 640, 1280)).toBe(4);
    // (640 + 16) / (256 + 16) = 656 / 272 = 2.41 -> 2
    expect(computeGridColumnCount(640, 256, 16, 640, 1024)).toBe(2);
    // Very narrow desktop container still returns at least 1
    expect(computeGridColumnCount(150, 256, 16, 640, 1024)).toBe(1);
  });
});

describe('resolveStickyHeaderOffset', () => {
  it('returns desktop header height when mobile nav is 0px or empty', () => {
    expect(resolveStickyHeaderOffset('65px', '0px')).toBe(65);
    expect(resolveStickyHeaderOffset('97px', '')).toBe(97);
  });

  it('sums header height (including status bar inset) and mobile nav height', () => {
    expect(resolveStickyHeaderOffset('149px', '45px')).toBe(194);
    expect(resolveStickyHeaderOffset('108.5px', '44.25px')).toBeCloseTo(152.75);
  });

  it('falls back to 88 when values are missing, calc strings, or non-positive', () => {
    expect(resolveStickyHeaderOffset('', '')).toBe(88);
    expect(resolveStickyHeaderOffset('calc(65px + 0px)', '0px')).toBe(88);
    expect(resolveStickyHeaderOffset('-10px', '0px')).toBe(88);
  });
});

describe('getCachedContainerWidth', () => {
  it('returns 0 when unset or windowWidth changes, and returns cached width for matching windowWidth', () => {
    resetCachedContainerWidth();
    expect(getCachedContainerWidth(1280)).toBe(0);

    recordMeasuredContainerWidth(1280, 1024);
    expect(getCachedContainerWidth(1280)).toBe(1024);
    expect(getCachedContainerWidth(390)).toBe(0);

    // Non-positive widths do not overwrite valid cached width
    recordMeasuredContainerWidth(1280, 0);
    expect(getCachedContainerWidth(1280)).toBe(1024);

    resetCachedContainerWidth();
    expect(getCachedContainerWidth(1280)).toBe(0);
  });
});

import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { useRef } from 'react';
import {
  computeGridColumnCount,
  getCachedContainerWidth,
  recordMeasuredContainerWidth,
  resetCachedContainerWidth,
  resolveStickyHeaderOffset,
  useInfiniteScrollTrigger,
  useScrollVirtualizer,
  useVariableWindowVirtualizer,
  useWindowVirtualizer,
} from '../src/lib/useWindowVirtualizer';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const initialDom = setupDomEnvironment();
const { cleanup, render } = await import('@testing-library/react');
initialDom.cleanup();

let domEnv: DomTestEnvironment | null = null;

beforeEach(() => {
  domEnv = setupDomEnvironment();
});

afterEach(() => {
  cleanup();
  domEnv?.cleanup();
  domEnv = null;
});

describe('computeGridColumnCount', () => {
  it('returns 2 when containerWidth is 0 or windowWidth is below mobile breakpoint', () => {
    expect(computeGridColumnCount(0, 192)).toBe(2);
    expect(computeGridColumnCount(500, 192, 16, 640, 390)).toBe(2);
  });

  it('calculates column count from containerWidth, cardSizePx, and gapPx on desktop', () => {
    expect(computeGridColumnCount(1000, 192, 16, 640, 1280)).toBe(4);
    expect(computeGridColumnCount(640, 256, 16, 640, 1024)).toBe(2);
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

    recordMeasuredContainerWidth(1280, 0);
    expect(getCachedContainerWidth(1280)).toBe(1024);

    resetCachedContainerWidth();
    expect(getCachedContainerWidth(1280)).toBe(0);
  });
});

describe('TanStack-backed virtualizer hooks', () => {
  it('useWindowVirtualizer renders only a window of rows for large lists', () => {
    function TestWindowList({ count }: { count: number }) {
      const ref = useRef<HTMLDivElement | null>(null);
      const { startIndex, endIndex, topPadding, bottomPadding } = useWindowVirtualizer({
        count,
        rowHeight: 100,
        containerRef: ref,
        overscan: 2,
      });
      const rows: number[] = [];
      for (let i = startIndex; i <= endIndex; i++) rows.push(i);
      return (
        <div ref={ref} data-testid="list">
          {topPadding > 0 && <div aria-hidden="true" style={{ height: topPadding }} />}
          {rows.map((idx) => (
            <div key={idx} data-testid="row">
              Row {idx}
            </div>
          ))}
          {bottomPadding > 0 && <div aria-hidden="true" style={{ height: bottomPadding }} />}
        </div>
      );
    }

    const { queryAllByTestId, rerender } = render(<TestWindowList count={2000} />);
    const rendered = queryAllByTestId('row');
    expect(rendered.length).toBeGreaterThan(0);
    expect(rendered.length).toBeLessThan(30);

    rerender(<TestWindowList count={0} />);
    expect(queryAllByTestId('row')).toHaveLength(0);
  });

  it('useVariableWindowVirtualizer renders a virtualized window and triggers infinite load near end', () => {
    const onLoadMore = mock(() => {});

    function TestVariableList({ count, hasMore }: { count: number; hasMore: boolean }) {
      const ref = useRef<HTMLDivElement | null>(null);
      const { virtualItems, totalSize, scrollMargin, measureElement } =
        useVariableWindowVirtualizer({
          count,
          estimateSize: () => 100,
          containerRef: ref,
          overscan: 2,
        });

      useInfiniteScrollTrigger({
        virtualItems,
        totalCount: count,
        hasMore,
        isLoading: false,
        onLoadMore,
        threshold: 3,
      });

      return (
        <div ref={ref} style={{ height: totalSize, position: 'relative' }}>
          {virtualItems.map((item) => (
            <div
              key={item.key}
              data-index={item.index}
              ref={measureElement}
              data-testid="var-row"
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                transform: `translateY(${item.start - scrollMargin}px)`,
              }}
            >
              Item {item.index}
            </div>
          ))}
        </div>
      );
    }

    // Large list: does not trigger load more when near top
    const { queryAllByTestId, rerender } = render(<TestVariableList count={500} hasMore />);
    expect(queryAllByTestId('var-row').length).toBeGreaterThan(0);
    expect(queryAllByTestId('var-row').length).toBeLessThan(30);
    expect(onLoadMore).not.toHaveBeenCalled();

    // Small list fitting in viewport: triggers load more immediately
    rerender(<TestVariableList count={5} hasMore />);
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it('useVariableWindowVirtualizer re-measures mounted rows after resetKey changes so totalSize does not collapse to estimateSize', () => {
    const heightsByKey: Record<string, number> = {
      a: 380,
      b: 420,
    };

    function TestFilteredVariableList({ items, resetKey }: { items: string[]; resetKey: string }) {
      const ref = useRef<HTMLDivElement | null>(null);
      const { virtualItems, totalSize, scrollMargin, measureElement } =
        useVariableWindowVirtualizer({
          count: items.length,
          estimateSize: () => 260,
          containerRef: ref,
          overscan: 2,
          gap: 16,
          getItemKey: (index) => items[index] ?? index,
          resetKey,
        });

      return (
        <div
          ref={ref}
          data-testid="list-container"
          data-total-size={totalSize}
          style={{ height: totalSize, position: 'relative' }}
        >
          {virtualItems.map((item) => {
            const id = items[item.index]!;
            return (
              <div
                key={item.key}
                data-index={item.index}
                ref={(node) => {
                  if (node) {
                    const h = heightsByKey[id] ?? 260;
                    node.getBoundingClientRect = () =>
                      ({
                        x: 0,
                        y: 0,
                        top: 0,
                        left: 0,
                        right: 360,
                        bottom: h,
                        width: 360,
                        height: h,
                        toJSON: () => ({}),
                      }) as DOMRect;
                  }
                  measureElement(node);
                }}
                data-testid="filtered-row"
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  transform: `translateY(${item.start - scrollMargin}px)`,
                }}
              >
                Item {id}
              </div>
            );
          })}
        </div>
      );
    }

    const { getByTestId, rerender } = render(
      <TestFilteredVariableList items={['a', 'b']} resetKey="folder:" />
    );
    expect(Number(getByTestId('list-container').getAttribute('data-total-size'))).toBe(
      380 + 16 + 420
    );

    // Filter down to a single reused item ("b" moves from index 1 -> 0) and change resetKey
    rerender(<TestFilteredVariableList items={['b']} resetKey="folder:Ryk" />);
    expect(Number(getByTestId('list-container').getAttribute('data-total-size'))).toBe(420);

    // Filter to 0 items, then back to 1 newly mounted item with a new resetKey
    rerender(<TestFilteredVariableList items={[]} resetKey="folder:Rykz" />);
    expect(Number(getByTestId('list-container').getAttribute('data-total-size'))).toBe(0);

    rerender(<TestFilteredVariableList items={['b']} resetKey="folder:Ryk" />);
    expect(Number(getByTestId('list-container').getAttribute('data-total-size'))).toBe(420);
  });

  it('useScrollVirtualizer renders only visible items inside a bounded scroll container', () => {
    function TestScrollList({ count }: { count: number }) {
      const scrollRef = useRef<HTMLDivElement | null>(null);
      const { virtualItems, totalSize, measureElement } = useScrollVirtualizer({
        count,
        estimateSize: () => 40,
        scrollElementRef: scrollRef,
        overscan: 3,
        fallbackViewportHeight: 400,
      });

      return (
        <div ref={scrollRef} style={{ height: 400, overflowY: 'auto' }}>
          <div style={{ height: totalSize, position: 'relative' }}>
            {virtualItems.map((item) => (
              <div
                key={item.key}
                data-index={item.index}
                ref={measureElement}
                data-testid="scroll-row"
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  transform: `translateY(${item.start}px)`,
                }}
              >
                Log {item.index}
              </div>
            ))}
          </div>
        </div>
      );
    }

    const { queryAllByTestId } = render(<TestScrollList count={2000} />);
    const rendered = queryAllByTestId('scroll-row');
    expect(rendered.length).toBeGreaterThan(5);
    expect(rendered.length).toBeLessThan(30);
  });
});

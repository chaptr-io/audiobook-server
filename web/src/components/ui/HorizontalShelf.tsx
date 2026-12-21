import { ChevronLeft, ChevronRight } from 'lucide-react';
import { type ReactNode, useCallback, useLayoutEffect, useRef, useState } from 'react';

interface HorizontalShelfProps {
  title: string;
  heading?: ReactNode;
  itemCount: number;
  layoutKey?: string | number;
  action?: ReactNode;
  gapClassName?: string;
  scrollerLayoutClassName?: string;
  children: ReactNode;
}

const SCROLL_EDGE_EPSILON_PX = 2;

export function HorizontalShelf({
  title,
  heading,
  itemCount,
  layoutKey,
  action,
  gapClassName = 'gap-4',
  scrollerLayoutClassName,
  children,
}: HorizontalShelfProps) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateScrollState = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const maxScrollLeft = el.scrollWidth - el.clientWidth;
    const nextCanScrollLeft = el.scrollLeft > SCROLL_EDGE_EPSILON_PX;
    const nextCanScrollRight = maxScrollLeft - el.scrollLeft > SCROLL_EDGE_EPSILON_PX;
    setCanScrollLeft((prev) => (prev === nextCanScrollLeft ? prev : nextCanScrollLeft));
    setCanScrollRight((prev) => (prev === nextCanScrollRight ? prev : nextCanScrollRight));
  }, []);

  const scheduleScrollStateUpdate = useCallback(() => {
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = null;
      updateScrollState();
    });
  }, [updateScrollState]);

  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;

    scheduleScrollStateUpdate();
    const observer = new ResizeObserver(scheduleScrollStateUpdate);
    observer.observe(el);
    return () => {
      observer.disconnect();
      if (scrollRafRef.current !== null) {
        window.cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, [itemCount, layoutKey, scheduleScrollStateUpdate]);

  const scrollByPage = (direction: -1 | 1) => {
    const el = scrollerRef.current;
    if (!el) return;

    const maxScrollLeft = Math.max(0, el.scrollWidth - el.clientWidth);
    const scrollerRect = el.getBoundingClientRect();
    const padLeft = parseFloat(getComputedStyle(el).paddingLeft) || 0;
    const itemNodes = el.querySelectorAll('[data-shelf-item]');
    const targetNodes = itemNodes.length > 0 ? Array.from(itemNodes) : Array.from(el.children);
    const items = targetNodes
      .map((node) => {
        const rect = node.getBoundingClientRect();
        return {
          left: rect.left - scrollerRect.left + el.scrollLeft,
          right: rect.right - scrollerRect.left + el.scrollLeft,
        };
      })
      .sort((a, b) => a.left - b.left);

    if (items.length === 0) return;

    if (direction === 1) {
      const visibleRight = el.scrollLeft + el.clientWidth - padLeft;
      const next = items.find(
        (item) =>
          item.right > visibleRight + SCROLL_EDGE_EPSILON_PX &&
          item.left - padLeft > el.scrollLeft + SCROLL_EDGE_EPSILON_PX
      );
      const target = next ? Math.min(maxScrollLeft, next.left - padLeft) : maxScrollLeft;
      el.scrollTo({ left: target, behavior: 'smooth' });
      return;
    }

    const visibleLeft = el.scrollLeft + padLeft;
    let prevEdge: { left: number; right: number } | undefined;
    for (let i = items.length - 1; i >= 0; i--) {
      if (items[i]!.left < visibleLeft - SCROLL_EDGE_EPSILON_PX) {
        prevEdge = items[i];
        break;
      }
    }

    if (!prevEdge) {
      el.scrollTo({ left: 0, behavior: 'smooth' });
      return;
    }

    const minScrollLeft = prevEdge.right - (el.clientWidth - padLeft);
    const firstFit = items.find(
      (item) =>
        item.left - padLeft >= minScrollLeft - SCROLL_EDGE_EPSILON_PX &&
        item.left - padLeft < el.scrollLeft - SCROLL_EDGE_EPSILON_PX
    );
    const target = Math.max(0, (firstFit ?? prevEdge).left - padLeft);
    el.scrollTo({ left: target, behavior: 'smooth' });
  };

  const hasOverflow = canScrollLeft || canScrollRight;

  return (
    <section className="min-w-0 space-y-3">
      <div className="flex min-h-8 items-center justify-between gap-3">
        <div className="min-w-0">
          {heading ?? (
            <h2 className="truncate text-sm font-semibold uppercase tracking-wider text-stone-400">
              {title}
            </h2>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-3 whitespace-nowrap">
          {action}
          {hasOverflow && (
            <div className="hidden items-center gap-1 sm:flex">
              <button
                type="button"
                onClick={() => scrollByPage(-1)}
                disabled={!canScrollLeft}
                aria-label={`Scroll ${title} left`}
                title="Scroll left"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-stone-200 transition hover:bg-stone-800/90 hover:text-amber-300 active:scale-95 disabled:cursor-default disabled:text-stone-600 disabled:hover:bg-transparent disabled:hover:text-stone-600 disabled:active:scale-100"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() => scrollByPage(1)}
                disabled={!canScrollRight}
                aria-label={`Scroll ${title} right`}
                title="Scroll right"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-stone-200 transition hover:bg-stone-800/90 hover:text-amber-300 active:scale-95 disabled:cursor-default disabled:text-stone-600 disabled:hover:bg-transparent disabled:hover:text-stone-600 disabled:active:scale-100"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="relative -mx-0.5 -my-1 overflow-hidden">
        <div
          ref={scrollerRef}
          onScroll={scheduleScrollStateUpdate}
          className={`no-scrollbar relative flex ${scrollerLayoutClassName ?? gapClassName} overflow-x-auto scroll-smooth px-0.5 py-1`}
        >
          {children}
        </div>
      </div>
    </section>
  );
}

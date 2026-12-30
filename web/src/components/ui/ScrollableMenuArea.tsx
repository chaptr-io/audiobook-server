import { ChevronDown } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';

const EDGE_THRESHOLD_PX = 2;

export interface ScrollableMenuAreaProps {
  children: ReactNode;
  /** Extra classes applied to the inner scrollable viewport (e.g. "py-1.5"). */
  className?: string;
  /** Extra classes applied to the inner content wrapper (e.g. "space-y-1.5"). */
  contentClassName?: string;
  /** Match the parent popup's stone surface token so fade gradients blend cleanly in all themes. */
  surface?: '900' | '950';
}

/**
 * Scrollable body for floating menus/popovers that renders theme-aware top/bottom
 * gradient fades and a subtle bottom chevron cue whenever content overflows.
 *
 * Parent popup should use `flex flex-col overflow-hidden` (with `max-h-[...]`)
 * instead of `overflow-y-auto`.
 */
export function ScrollableMenuArea({
  children,
  className = '',
  contentClassName = '',
  surface = '900',
}: ScrollableMenuAreaProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [canScrollUp, setCanScrollUp] = useState(false);
  const [canScrollDown, setCanScrollDown] = useState(false);

  useEffect(() => {
    const scrollEl = scrollRef.current;
    if (!scrollEl) return;

    const update = () => {
      const nextUp = scrollEl.scrollTop > EDGE_THRESHOLD_PX;
      const nextDown =
        scrollEl.scrollTop + scrollEl.clientHeight < scrollEl.scrollHeight - EDGE_THRESHOLD_PX;
      setCanScrollUp((prev) => (prev === nextUp ? prev : nextUp));
      setCanScrollDown((prev) => (prev === nextDown ? prev : nextDown));
    };

    const resetContainerFocusScroll = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement) || !scrollEl.contains(target)) return;
      if (scrollEl.scrollTop <= 0) return;

      // Floating menu primitives (e.g. Base UI Menu.List) focus the overflowing list container
      // on open without preventScroll, causing the browser to scroll past ScrollableMenuArea's
      // top padding to align the list's top edge with the scrollport.
      const isOverflowingContainer =
        target.scrollHeight > scrollEl.clientHeight || target.offsetHeight > scrollEl.clientHeight;
      if (!isOverflowingContainer) return;

      const scrollPaddingTop = Number.parseFloat(window.getComputedStyle(scrollEl).paddingTop) || 0;
      const contentPaddingTop = contentRef.current
        ? Number.parseFloat(window.getComputedStyle(contentRef.current).paddingTop) || 0
        : 0;
      const topPadding = scrollPaddingTop + contentPaddingTop;

      if (topPadding > 0 && scrollEl.scrollTop <= topPadding + 1) {
        scrollEl.scrollTop = 0;
      }
    };

    const handleFocusIn = (event: FocusEvent) => {
      resetContainerFocusScroll(event.target);
      update();
    };

    resetContainerFocusScroll(document.activeElement);
    update();
    const rafId = window.requestAnimationFrame(() => {
      resetContainerFocusScroll(document.activeElement);
      update();
    });
    scrollEl.addEventListener('scroll', update, { passive: true });
    scrollEl.addEventListener('focusin', handleFocusIn);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(update);
      observer.observe(scrollEl);
      if (contentRef.current) {
        observer.observe(contentRef.current);
      }
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      scrollEl.removeEventListener('scroll', update);
      scrollEl.removeEventListener('focusin', handleFocusIn);
      observer?.disconnect();
    };
  }, []);

  const topGradient =
    surface === '950'
      ? 'from-stone-950 via-stone-950/80 to-transparent'
      : 'from-stone-900 via-stone-900/80 to-transparent';
  const bottomGradient =
    surface === '950'
      ? 'from-stone-950 via-stone-950/90 to-transparent'
      : 'from-stone-900 via-stone-900/90 to-transparent';
  const pillSurface = surface === '950' ? 'bg-stone-950/95' : 'bg-stone-900/95';

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        className={`min-h-0 flex-1 overflow-y-auto overscroll-contain ${className}`.trim()}
      >
        <div ref={contentRef} className={contentClassName || undefined}>
          {children}
        </div>
      </div>

      <div
        aria-hidden="true"
        data-scroll-hint="top"
        data-visible={canScrollUp ? 'true' : 'false'}
        className={`pointer-events-none absolute inset-x-0 top-0 h-5 bg-gradient-to-b ${topGradient} transition-opacity duration-150 ${
          canScrollUp ? 'opacity-100' : 'opacity-0'
        }`}
      />

      <div
        aria-hidden="true"
        data-scroll-hint="bottom"
        data-visible={canScrollDown ? 'true' : 'false'}
        className={`pointer-events-none absolute inset-x-0 bottom-0 flex h-10 items-end justify-center bg-gradient-to-t ${bottomGradient} pb-1 transition-opacity duration-150 ${
          canScrollDown ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <span
          className={`inline-flex items-center justify-center rounded-full border border-stone-700/80 ${pillSurface} px-2 py-0.5 text-stone-300 shadow-sm`}
        >
          <ChevronDown className="h-3 w-3" />
        </span>
      </div>
    </div>
  );
}

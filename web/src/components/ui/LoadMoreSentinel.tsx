import { Loader2 } from 'lucide-react';
import { type RefObject, useEffect, useRef } from 'react';

export interface LoadMoreSentinelProps {
  hasMore: boolean;
  loading: boolean;
  onLoadMore: () => void;
  /** Optional scroll container ref (e.g. inside a modal). Defaults to viewport (null). */
  scrollRootRef?: RefObject<HTMLElement | null>;
  /** Label shown on the accessible fallback button when idle. */
  label?: string;
  /** Label shown while fetching the next batch. */
  loadingLabel?: string;
  /** Distance ahead of the bottom edge to pre-trigger loading. */
  rootMargin?: string;
  className?: string;
  buttonClassName?: string;
  spinnerClassName?: string;
}

/**
 * Automatically triggers `onLoadMore` when scrolled into view via IntersectionObserver,
 * while keeping an accessible fallback button for keyboard users, screen readers, and retries.
 */
export function LoadMoreSentinel({
  hasMore,
  loading,
  onLoadMore,
  scrollRootRef,
  label = 'Load more',
  loadingLabel = 'Loading more…',
  rootMargin = '200px',
  className = 'pt-1 text-center',
  buttonClassName = 'inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-3.5 py-1.5 text-xs font-medium text-stone-200 transition hover:border-stone-600 hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-50',
  spinnerClassName = 'h-3.5 w-3.5 animate-spin',
}: LoadMoreSentinelProps) {
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const onLoadMoreRef = useRef(onLoadMore);
  onLoadMoreRef.current = onLoadMore;

  useEffect(() => {
    if (!hasMore || loading) return;
    if (typeof IntersectionObserver === 'undefined') return;
    const node = sentinelRef.current;
    if (!node) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          onLoadMoreRef.current();
        }
      },
      {
        root: scrollRootRef?.current ?? null,
        rootMargin,
      }
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loading, rootMargin, scrollRootRef]);

  if (!hasMore) return null;

  return (
    <div ref={sentinelRef} className={className} data-infinite-scroll-sentinel="true">
      <button
        type="button"
        disabled={loading}
        onClick={() => onLoadMore()}
        className={buttonClassName}
      >
        {loading && <Loader2 className={spinnerClassName} aria-hidden="true" />}
        <span>{loading ? loadingLabel : label}</span>
      </button>
    </div>
  );
}

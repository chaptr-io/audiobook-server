import { createPortal } from 'react-dom';
import { useDelayedLoading } from '../../lib/useDelayedLoading';

export type PageSkeletonVariant = 'default' | 'home' | 'grid' | 'detail' | 'stats';

const DETAIL_ROUTE_RE =
  /(?:^|\/library\/[^/]+)\/(?:books|authors|narrators|series|collections)\/[^/]+$/;
const GRID_ROUTE_RE =
  /(?:^|\/library\/[^/]+)\/(?:books|series|authors|narrators|collections|downloads|issues|search)$/;
const STATS_ROUTE_RE = /(?:^|\/library\/[^/]+)\/stats$/;
const HOME_ROUTE_RE = /^(?:\/|\/library\/[^/]+(?:\/home)?)$/;

/** Infers a layout-matching skeleton variant from a React Router pathname. */
export function inferLoadingSkeletonVariant(pathname: string): PageSkeletonVariant {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (STATS_ROUTE_RE.test(clean)) return 'stats';
  if (DETAIL_ROUTE_RE.test(clean)) return 'detail';
  if (GRID_ROUTE_RE.test(clean)) return 'grid';
  if (HOME_ROUTE_RE.test(clean)) return 'home';
  return 'default';
}

function SkeletonBlock({ className }: { className: string }) {
  return <div className={`animate-pulse motion-reduce:animate-none ${className}`} />;
}

const GRID_PLACEHOLDER_KEYS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l'];
const SHELF_PLACEHOLDER_KEYS = ['s1', 's2', 's3', 's4', 's5'];

export function PageSkeleton({ variant = 'default' }: { variant?: PageSkeletonVariant }) {
  if (variant === 'home') {
    return (
      <div className="space-y-7" aria-hidden="true">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <div className="flex flex-col gap-5 rounded-2xl border border-stone-800/70 bg-stone-900/50 p-6 sm:flex-row sm:items-center">
            <SkeletonBlock className="mx-auto h-36 w-36 shrink-0 rounded-xl bg-stone-800/70 sm:mx-0 sm:h-44 sm:w-44" />
            <div className="flex-1 space-y-3">
              <SkeletonBlock className="h-5 w-32 rounded-full bg-stone-800/70" />
              <SkeletonBlock className="h-7 w-3/4 rounded-lg bg-stone-800/70" />
              <SkeletonBlock className="h-4 w-1/2 rounded-md bg-stone-800/55" />
              <SkeletonBlock className="h-2 w-full rounded-full bg-stone-800/60" />
              <div className="flex gap-2.5 pt-1">
                <SkeletonBlock className="h-10 w-28 rounded-xl bg-stone-800/70" />
                <SkeletonBlock className="h-10 w-24 rounded-xl bg-stone-800/55" />
              </div>
            </div>
          </div>
          <div className="flex flex-col justify-between gap-4 rounded-2xl border border-stone-800/70 bg-stone-900/50 p-5">
            <SkeletonBlock className="h-4 w-32 rounded bg-stone-800/70" />
            <div className="grid grid-cols-3 gap-2">
              <SkeletonBlock className="h-12 rounded-xl bg-stone-800/60" />
              <SkeletonBlock className="h-12 rounded-xl bg-stone-800/60" />
              <SkeletonBlock className="h-12 rounded-xl bg-stone-800/60" />
            </div>
            <SkeletonBlock className="h-12 rounded-xl bg-stone-800/50" />
          </div>
        </div>
        {[0, 1].map((row) => (
          <div key={row} className="space-y-3">
            <SkeletonBlock className="h-4 w-40 rounded bg-stone-800/70" />
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-5">
              {SHELF_PLACEHOLDER_KEYS.map((key) => (
                <div key={key} className="space-y-2">
                  <SkeletonBlock className="aspect-square w-full rounded-xl bg-stone-800/65" />
                  <SkeletonBlock className="h-3.5 w-4/5 rounded bg-stone-800/60" />
                  <SkeletonBlock className="h-3 w-3/5 rounded bg-stone-800/45" />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (variant === 'grid') {
    return (
      <div className="space-y-5" aria-hidden="true">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-800/60 pb-3">
          <SkeletonBlock className="h-7 w-40 rounded-lg bg-stone-800/70" />
          <div className="flex items-center gap-2">
            <SkeletonBlock className="h-8 w-20 rounded-xl bg-stone-800/65" />
            <SkeletonBlock className="h-8 w-24 rounded-xl bg-stone-800/65" />
            <SkeletonBlock className="h-8 w-24 rounded-xl bg-stone-800/65" />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {GRID_PLACEHOLDER_KEYS.map((key) => (
            <div key={key} className="space-y-2">
              <SkeletonBlock className="aspect-square w-full rounded-xl bg-stone-800/65" />
              <SkeletonBlock className="h-3.5 w-5/6 rounded bg-stone-800/60" />
              <SkeletonBlock className="h-3 w-2/3 rounded bg-stone-800/45" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (variant === 'detail') {
    return (
      <div className="space-y-6" aria-hidden="true">
        <div className="flex items-center justify-between border-b border-stone-800/60 pb-3">
          <div className="flex items-center gap-2.5">
            <SkeletonBlock className="h-8 w-8 rounded-xl bg-stone-800/70" />
            <SkeletonBlock className="h-6 w-56 rounded-lg bg-stone-800/70" />
          </div>
          <SkeletonBlock className="h-8 w-24 rounded-xl bg-stone-800/60" />
        </div>
        <div className="rounded-2xl border border-stone-800/70 bg-stone-900/50 p-5 sm:p-6">
          <div className="grid grid-cols-1 gap-6 md:grid-cols-[auto_minmax(0,1fr)]">
            <SkeletonBlock className="mx-auto aspect-square w-56 rounded-2xl bg-stone-800/70 sm:w-64 md:mx-0" />
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                <SkeletonBlock className="h-9 w-24 rounded-xl bg-stone-800/75" />
                <SkeletonBlock className="h-9 w-9 rounded-xl bg-stone-800/60" />
                <SkeletonBlock className="h-9 w-9 rounded-xl bg-stone-800/60" />
                <SkeletonBlock className="h-9 w-9 rounded-xl bg-stone-800/60" />
              </div>
              <div className="space-y-2.5 pt-2">
                <SkeletonBlock className="h-4 w-3/4 rounded bg-stone-800/60" />
                <SkeletonBlock className="h-4 w-1/2 rounded bg-stone-800/55" />
                <SkeletonBlock className="h-4 w-2/3 rounded bg-stone-800/50" />
                <SkeletonBlock className="h-4 w-2/5 rounded bg-stone-800/45" />
              </div>
            </div>
          </div>
        </div>
        <SkeletonBlock className="h-28 w-full rounded-2xl bg-stone-900/70" />
        <SkeletonBlock className="h-14 w-full rounded-xl bg-stone-900/65" />
      </div>
    );
  }

  if (variant === 'stats') {
    return (
      <div className="space-y-5" aria-hidden="true">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="flex items-center justify-between gap-4 rounded-2xl border border-stone-800/70 bg-stone-900/50 p-5"
            >
              <div className="flex-1 space-y-2">
                <SkeletonBlock className="h-3.5 w-24 rounded bg-stone-800/65" />
                <SkeletonBlock className="h-7 w-28 rounded bg-stone-800/75" />
                <SkeletonBlock className="h-3 w-20 rounded bg-stone-800/50" />
              </div>
              <SkeletonBlock className="h-20 w-20 rounded-full bg-stone-800/60" />
            </div>
          ))}
        </div>
        <SkeletonBlock className="h-56 w-full rounded-2xl bg-stone-900/70" />
        <SkeletonBlock className="h-40 w-full rounded-2xl bg-stone-900/65" />
      </div>
    );
  }

  return (
    <div className="space-y-5" aria-hidden="true">
      <div className="flex items-center gap-3">
        <SkeletonBlock className="h-10 w-10 rounded-xl bg-stone-800/70" />
        <div className="space-y-1.5">
          <SkeletonBlock className="h-6 w-48 rounded-lg bg-stone-800/70" />
          <SkeletonBlock className="h-3.5 w-32 rounded bg-stone-800/50" />
        </div>
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <SkeletonBlock className="h-32 rounded-2xl bg-stone-900/70" />
        <SkeletonBlock className="h-32 rounded-2xl bg-stone-900/70" />
        <SkeletonBlock className="h-32 rounded-2xl bg-stone-900/70" />
      </div>
    </div>
  );
}

export function TopLoadingBar({ active, delayMs = 500 }: { active: boolean; delayMs?: number }) {
  const visible = useDelayedLoading(active, delayMs);

  if (!visible) return null;

  const bar = (
    <div
      className="pointer-events-none fixed inset-x-0 z-[70] h-0.5 overflow-hidden bg-transparent"
      style={{ top: 'var(--safe-inset-top)' }}
      role="progressbar"
      aria-label="Loading"
    >
      <div className="indeterminate-bar h-full rounded-full bg-amber-400/80" />
    </div>
  );

  if (typeof document === 'undefined') {
    return bar;
  }
  return createPortal(bar, document.body);
}

export function PageLoadingPlaceholder({
  active,
  delayMs = 500,
  minHeightClass = 'min-h-[60vh]',
  variant = 'default',
}: {
  active: boolean;
  delayMs?: number;
  minHeightClass?: string;
  variant?: PageSkeletonVariant;
}) {
  const showSkeleton = useDelayedLoading(active, delayMs);

  return (
    <>
      <TopLoadingBar active={active} delayMs={delayMs} />
      <div className={minHeightClass} aria-busy={active || undefined}>
        {showSkeleton && <PageSkeleton variant={variant} />}
      </div>
    </>
  );
}

import { memo, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Navigate, useLocation, useParams } from 'react-router-dom';
import { libraryPaths } from '../../lib/library-routes';

export function LegacyEntityRedirect({
  section,
  libraryId,
}: {
  section: 'series' | 'authors' | 'narrators';
  libraryId: string | null;
}) {
  const { id } = useParams<{ id: string }>();
  const { search } = useLocation();
  if (!libraryId || !id) return <Navigate to="/" replace />;
  const paths = libraryPaths(libraryId);
  const target =
    section === 'series'
      ? paths.seriesDetail(id)
      : section === 'authors'
        ? paths.authorDetail(id)
        : paths.narratorDetail(id);
  return <Navigate to={`${target}${search}`} replace />;
}

// Avoid animating CSS opacity/background-color directly on page wrappers with dark
// semi-transparent rounded cards (Chromium GPU compositor teardown causes a 1-frame flash).
// Instead, animate opacity (1 -> 0) on this solid-color curtain via Element.animate on a ref
// with no inline `style` prop (initialized in useLayoutEffect) and a non-zero-tail-slope curve
// (`cubic-bezier(0.35, 0, 0.85, 0.5)`) so long fades don't stall in the final 8-bit RGB steps.
const FadeCurtain = memo(function FadeCurtain({ durationMs }: { durationMs: number }) {
  const curtainRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const el = curtainRef.current;
    if (!el) return;

    const rawRgb = getComputedStyle(document.documentElement)
      .getPropertyValue('--theme-bg-rgb')
      .trim();
    const bgRgb = rawRgb || '12 10 9';

    el.style.display = '';
    el.style.backgroundColor = `rgb(${bgRgb})`;
    el.style.opacity = '1';
    el.style.willChange = 'opacity';

    const finish = () => {
      el.style.opacity = '0';
      el.style.display = 'none';
      el.style.willChange = '';
    };

    if (typeof el.animate === 'function') {
      const animation = el.animate(
        [{ opacity: 1 }, { opacity: 0 }],
        {
          duration: durationMs,
          // Non-zero-tail-slope ease-in (~1 - progress^1.5) so even 1300-2000ms fades cross final dark 8-bit RGB steps cleanly
          easing: 'cubic-bezier(0.35, 0, 0.85, 0.5)',
          fill: 'forwards',
        },
      );
      animation.onfinish = finish;
      return () => {
        animation.onfinish = null;
        animation.cancel();
        el.style.willChange = '';
      };
    }

    let rafId = 0;
    let startTime: number | null = null;

    const step = (now: number) => {
      if (startTime === null) startTime = now;
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      const alpha = Math.max(0, 1 - Math.pow(progress, 1.5));

      if (progress >= 1 || alpha <= 0.001) {
        finish();
        return;
      }

      el.style.opacity = alpha.toFixed(4);
      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => {
      window.cancelAnimationFrame(rafId);
      el.style.willChange = '';
    };
  }, [durationMs]);

  return (
    <div
      ref={curtainRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-[25]"
    />
  );
});

export function PageTransition({
  skipEnter = false,
  durationMs,
  children,
}: {
  skipEnter?: boolean;
  durationMs: number;
  children: ReactNode;
}) {
  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const normalizedDurationMs = Math.max(0, Math.min(2000, Math.round(durationMs)));
  const shouldSkipEnter = prefersReducedMotion || skipEnter || normalizedDurationMs <= 0;

  if (shouldSkipEnter) {
    return <div>{children}</div>;
  }

  return (
    <div>
      {children}
      <FadeCurtain durationMs={normalizedDurationMs} />
    </div>
  );
}

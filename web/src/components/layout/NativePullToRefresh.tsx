import { RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { triggerAppRefresh } from '../../lib/app-refresh';
import { isNativeAndroid } from '../../lib/native-bridge';
import {
  createPullToRefreshController,
  PULL_THRESHOLD_PX,
  shouldIgnorePullToRefreshTarget,
} from '../../lib/pull-to-refresh';

function getPageScrollY(): number {
  if (typeof window === 'undefined') return 0;
  return Math.max(window.scrollY || 0, document.scrollingElement?.scrollTop || 0);
}

/**
 * Pull-to-refresh gesture overlay active only inside the native Android WebView,
 * avoiding duplicate triggers in mobile browsers with built-in pull-to-refresh.
 */
export function NativePullToRefresh() {
  const android = isNativeAndroid();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const iconRef = useRef<HTMLSpanElement | null>(null);
  const controllerRef = useRef(createPullToRefreshController());
  const readyRef = useRef(false);
  const refreshingRef = useRef(false);

  const [ready, setReady] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (!android) return;

    let mounted = true;
    const controller = controllerRef.current;

    const setReadyState = (next: boolean) => {
      if (readyRef.current === next) return;
      readyRef.current = next;
      setReady(next);
    };

    const applyVisual = (distance: number, progress: number, animate: boolean) => {
      const container = containerRef.current;
      const icon = iconRef.current;
      if (container) {
        container.style.transition = animate
          ? 'transform 180ms ease-out, opacity 180ms ease-out'
          : 'none';
        const scale = (0.75 + 0.25 * progress).toFixed(3);
        container.style.transform = `translate3d(-50%, ${Math.round(distance)}px, 0) scale(${scale})`;
        container.style.opacity = Math.min(1, progress * 1.25).toFixed(3);
      }
      if (icon && !refreshingRef.current) {
        icon.style.transform = `rotate(${Math.round(progress * 270)}deg)`;
      }
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (refreshingRef.current) return;
      const touch = e.touches[0];
      if (!touch || e.touches.length !== 1 || shouldIgnorePullToRefreshTarget(e.target)) {
        controller.cancel();
        return;
      }
      controller.start({
        x: touch.clientX,
        y: touch.clientY,
        scrollY: getPageScrollY(),
        touchCount: e.touches.length,
      });
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (refreshingRef.current) return;
      const touch = e.touches[0];
      if (!touch) return;
      const prevPhase = controller.getPhase();
      const preview = controller.move({
        x: touch.clientX,
        y: touch.clientY,
        scrollY: getPageScrollY(),
        touchCount: e.touches.length,
      });

      if (preview) {
        if (e.cancelable) {
          e.preventDefault();
        }
        applyVisual(preview.distance, preview.progress, false);
        setReadyState(preview.ready);
      } else if (prevPhase === 'pulling' && controller.getPhase() === 'cancelled') {
        applyVisual(0, 0, true);
        setReadyState(false);
      }
    };

    const handleTouchEnd = () => {
      if (refreshingRef.current) return;
      const shouldRefresh = controller.end();
      if (shouldRefresh) {
        refreshingRef.current = true;
        setRefreshing(true);
        setReadyState(true);
        applyVisual(PULL_THRESHOLD_PX * 0.85, 1, true);

        const startedAt = Date.now();
        void triggerAppRefresh().then((handled) => {
          if (!mounted) return;
          if (!handled) {
            window.location.reload();
            return;
          }
          const remainingMs = Math.max(0, 250 - (Date.now() - startedAt));
          window.setTimeout(() => {
            if (!mounted) return;
            refreshingRef.current = false;
            setRefreshing(false);
            setReadyState(false);
            controller.finishRefresh();
            applyVisual(0, 0, true);
          }, remainingMs);
        });
      } else {
        applyVisual(0, 0, true);
        setReadyState(false);
      }
    };

    const handleTouchCancel = () => {
      if (refreshingRef.current) return;
      controller.cancel();
      applyVisual(0, 0, true);
      setReadyState(false);
    };

    window.addEventListener('touchstart', handleTouchStart, { passive: true });
    window.addEventListener('touchmove', handleTouchMove, { passive: false });
    window.addEventListener('touchend', handleTouchEnd, { passive: true });
    window.addEventListener('touchcancel', handleTouchCancel, { passive: true });

    return () => {
      mounted = false;
      window.removeEventListener('touchstart', handleTouchStart);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', handleTouchEnd);
      window.removeEventListener('touchcancel', handleTouchCancel);
      controller.finishRefresh();
    };
  }, [android]);

  if (!android) return null;

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className="pointer-events-none fixed left-1/2 z-[60]"
      style={{
        top: 'calc(var(--safe-inset-top) - 44px)',
        opacity: 0,
        transform: 'translate3d(-50%, 0px, 0) scale(0.75)',
        willChange: 'transform, opacity',
      }}
    >
      <div
        className={`flex h-10 w-10 items-center justify-center rounded-full border shadow-lg shadow-black/50 backdrop-blur-sm transition-colors ${
          ready || refreshing
            ? 'border-amber-500/60 bg-stone-900/95 text-amber-400'
            : 'border-stone-700/80 bg-stone-900/95 text-stone-300'
        }`}
      >
        <span ref={iconRef} className={refreshing ? 'inline-flex animate-spin' : 'inline-flex'}>
          <RefreshCw className="h-4.5 w-4.5" />
        </span>
      </div>
    </div>
  );
}

import { useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import {
  pathnameScrollKey,
  resolveScrollAction,
  ScrollPositionStore,
  shouldRememberPathnameScroll,
} from '../../lib/scroll-restoration';

const scrollStore = new ScrollPositionStore(
  typeof window !== 'undefined' ? window.sessionStorage : null
);

export function ScrollToTop() {
  const { pathname, hash, key } = useLocation();
  const navigationType = useNavigationType();

  const prevPathnameRef = useRef<string | null>(null);
  const currentPathnameRef = useRef<string>(pathname);
  const currentKeyRef = useRef<string>(key);
  const isRestoringRef = useRef<boolean>(false);
  const cancelRestoreRef = useRef<(() => void) | null>(null);

  const saveCurrentScroll = (y: number) => {
    scrollStore.set(currentKeyRef.current, y);
    if (shouldRememberPathnameScroll(currentPathnameRef.current)) {
      scrollStore.set(pathnameScrollKey(currentPathnameRef.current), y);
    }
  };

  useEffect(() => {
    const hasScrollRestoration = 'scrollRestoration' in window.history;
    const prevScrollRestoration = hasScrollRestoration ? window.history.scrollRestoration : null;

    if (hasScrollRestoration) {
      window.history.scrollRestoration = 'manual';
    }

    const initialRafId = window.requestAnimationFrame(() => {
      saveCurrentScroll(window.scrollY);
    });

    let scrollRafId: number | null = null;
    const flushPendingScroll = () => {
      if (scrollRafId !== null) {
        window.cancelAnimationFrame(scrollRafId);
        scrollRafId = null;
      }
      if (!isRestoringRef.current) {
        saveCurrentScroll(window.scrollY);
      }
    };

    const onScroll = () => {
      if (isRestoringRef.current || scrollRafId !== null) return;
      scrollRafId = window.requestAnimationFrame(() => {
        scrollRafId = null;
        if (!isRestoringRef.current) {
          saveCurrentScroll(window.scrollY);
        }
      });
    };

    const onPageHide = () => {
      flushPendingScroll();
      scrollStore.persist();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingScroll();
        scrollStore.persist();
      }
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.cancelAnimationFrame(initialRafId);
      if (scrollRafId !== null) {
        window.cancelAnimationFrame(scrollRafId);
        scrollRafId = null;
      }
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      cancelRestoreRef.current?.();
      cancelRestoreRef.current = null;
      scrollStore.persist();

      if (hasScrollRestoration && prevScrollRestoration !== null) {
        window.history.scrollRestoration = prevScrollRestoration;
      }
    };
  }, []);

  useLayoutEffect(() => {
    cancelRestoreRef.current?.();
    cancelRestoreRef.current = null;

    const prevPathname = prevPathnameRef.current;
    prevPathnameRef.current = pathname;
    currentPathnameRef.current = pathname;
    currentKeyRef.current = key;

    scrollStore.persist();

    const action = resolveScrollAction({
      prevPathname,
      nextPathname: pathname,
      navigationType,
      savedY: scrollStore.get(key),
      savedPathnameY: shouldRememberPathnameScroll(pathname)
        ? scrollStore.get(pathnameScrollKey(pathname))
        : undefined,
      hash,
    });

    if (action.type === 'noop') {
      return;
    }

    if (action.type === 'top') {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      scrollStore.set(key, 0);
      return;
    }

    if (action.type === 'hash') {
      const target = document.getElementById(action.id);
      if (target) {
        target.scrollIntoView({ behavior: 'instant' });
        const rafId = window.requestAnimationFrame(() => {
          scrollStore.set(key, window.scrollY);
        });
        cancelRestoreRef.current = () => window.cancelAnimationFrame(rafId);
      } else {
        window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
        scrollStore.set(key, 0);
      }
      return;
    }

    // POP navigation: restore saved scroll position with post-paint verification
    // and async-height observer fallback.
    if (action.top === 0) {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      return;
    }

    isRestoringRef.current = true;
    let cleanedUp = false;
    let observer: ResizeObserver | null = null;
    let rafId: number | null = null;

    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      isRestoringRef.current = false;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      observer?.disconnect();
      observer = null;
      window.clearTimeout(timeoutId);
      window.removeEventListener('wheel', cleanup);
      window.removeEventListener('touchstart', cleanup);
      window.removeEventListener('pointerdown', cleanup);
      window.removeEventListener('keydown', cleanup);
      if (cancelRestoreRef.current === cleanup) {
        cancelRestoreRef.current = null;
      }
    };

    const tryRestore = (): boolean => {
      window.scrollTo({ top: action.top, left: 0, behavior: 'instant' });
      return Math.abs(window.scrollY - action.top) <= 2;
    };

    const timeoutId = window.setTimeout(cleanup, 2000);
    window.addEventListener('wheel', cleanup, { passive: true });
    window.addEventListener('touchstart', cleanup, { passive: true });
    window.addEventListener('pointerdown', cleanup, { passive: true });
    window.addEventListener('keydown', cleanup, { passive: true });

    // Initial synchronous attempt before paint
    tryRestore();

    // Always verify on the next animation frame in case the browser/WebView clamped
    // or reset scroll during popstate before first paint.
    rafId = window.requestAnimationFrame(() => {
      rafId = null;
      if (cleanedUp) return;
      if (tryRestore()) {
        cleanup();
      }
    });

    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        if (cleanedUp) return;
        if (tryRestore()) {
          cleanup();
        }
      });
      observer.observe(document.documentElement);
      if (document.body) {
        observer.observe(document.body);
      }
    }

    cancelRestoreRef.current = cleanup;
  }, [key, pathname, hash, navigationType]);

  return null;
}

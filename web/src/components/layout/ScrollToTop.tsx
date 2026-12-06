import { useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { resolveScrollAction, ScrollPositionStore } from '../../lib/scroll-restoration';

const scrollStore = new ScrollPositionStore(
  typeof window !== 'undefined' ? window.sessionStorage : null
);

export function ScrollToTop() {
  const { pathname, hash, key } = useLocation();
  const navigationType = useNavigationType();

  const prevPathnameRef = useRef<string | null>(null);
  const currentKeyRef = useRef<string>(key);
  const isRestoringRef = useRef<boolean>(false);
  const cancelRestoreRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const hasScrollRestoration = 'scrollRestoration' in window.history;
    const prevScrollRestoration = hasScrollRestoration
      ? window.history.scrollRestoration
      : null;

    if (hasScrollRestoration) {
      window.history.scrollRestoration = 'manual';
    }

    const initialRafId = window.requestAnimationFrame(() => {
      scrollStore.set(currentKeyRef.current, window.scrollY);
    });

    const onScroll = () => {
      if (isRestoringRef.current) return;
      scrollStore.set(currentKeyRef.current, window.scrollY);
    };

    const onPageHide = () => {
      scrollStore.persist();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        scrollStore.persist();
      }
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.cancelAnimationFrame(initialRafId);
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
    currentKeyRef.current = key;

    scrollStore.persist();

    const action = resolveScrollAction({
      prevPathname,
      nextPathname: pathname,
      navigationType,
      savedY: scrollStore.get(key),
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

    // POP navigation: restore saved scroll position (with async-height observer fallback).
    window.scrollTo({ top: action.top, left: 0, behavior: 'instant' });
    if (action.top === 0 || Math.abs(window.scrollY - action.top) <= 2) {
      return;
    }

    isRestoringRef.current = true;
    let cleanedUp = false;
    let observer: ResizeObserver | null = null;

    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      isRestoringRef.current = false;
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

    const timeoutId = window.setTimeout(cleanup, 2000);
    window.addEventListener('wheel', cleanup, { passive: true });
    window.addEventListener('touchstart', cleanup, { passive: true });
    window.addEventListener('pointerdown', cleanup, { passive: true });
    window.addEventListener('keydown', cleanup, { passive: true });

    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver((entries) => {
        const entry = entries[entries.length - 1];
        const borderBox = entry?.borderBoxSize?.[0];
        const docHeight = borderBox ? borderBox.blockSize : entry?.contentRect.height;
        const maxScrollTop =
          docHeight !== undefined ? Math.max(0, docHeight - window.innerHeight) : null;

        window.scrollTo({ top: action.top, left: 0, behavior: 'instant' });
        if (maxScrollTop !== null && maxScrollTop >= action.top - 2) {
          cleanup();
        }
      });
      observer.observe(document.documentElement);
    }

    cancelRestoreRef.current = cleanup;
  }, [key, pathname, hash, navigationType]);

  return null;
}

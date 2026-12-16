import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  computePageHeaderScrimProgress,
  createStickyControlsScrollState,
  STICKY_HEADER_SCROLL_FADE_PX,
  updateStickyControlsScroll,
} from '../lib/sticky-header-scroll';

interface PageAmbientContextValue {
  coverSrc: string | null;
  enabled: boolean;
  intensity: number;
  size: number;
  position: number;
  setCoverEntry: (id: symbol, src: string | null) => void;
  clearCoverEntry: (id: symbol) => void;
}

const PageAmbientContext = createContext<PageAmbientContextValue>({
  coverSrc: null,
  enabled: false,
  intensity: 100,
  size: 100,
  position: 0,
  setCoverEntry: () => {},
  clearCoverEntry: () => {},
});

interface PageAmbientProviderProps {
  enabled: boolean;
  intensity?: number;
  size?: number;
  position?: number;
  children: ReactNode;
}

export function PageAmbientProvider({
  enabled,
  intensity = 100,
  size = 100,
  position = 0,
  children,
}: PageAmbientProviderProps) {
  const entriesRef = useRef<Map<symbol, string | null>>(new Map());
  const [coverSrc, setCoverSrc] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }
    const root = document.documentElement;
    const controlsScrollState = createStickyControlsScrollState(window.scrollY);
    let rafId: number | null = null;
    const apply = () => {
      rafId = null;
      const scrollY = window.scrollY;
      const progress = Math.max(0, Math.min(1, scrollY / STICKY_HEADER_SCROLL_FADE_PX));
      root.style.setProperty('--ambient-scroll-progress', progress.toFixed(3));
      root.style.setProperty(
        '--page-scrim-scroll-progress',
        computePageHeaderScrimProgress(scrollY).toFixed(3)
      );

      const { visibility, hidden } = updateStickyControlsScroll(controlsScrollState, {
        scrollY,
        innerHeight: window.innerHeight,
        scrollHeight: root.scrollHeight,
      });
      root.style.setProperty('--sticky-controls-visibility', visibility.toFixed(3));
      root.dataset.stickyControlsHidden = hidden ? 'true' : 'false';
    };
    const onScroll = () => {
      if (rafId === null) {
        rafId = window.requestAnimationFrame(apply);
      }
    };

    apply();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      root.style.removeProperty('--ambient-scroll-progress');
      root.style.removeProperty('--page-scrim-scroll-progress');
      root.style.removeProperty('--sticky-controls-visibility');
      delete root.dataset.stickyControlsHidden;
    };
  }, []);

  const recomputeActiveCover = useCallback(() => {
    let latest: string | null = null;
    for (const src of entriesRef.current.values()) {
      if (src) {
        latest = src;
      }
    }
    setCoverSrc((prev) => (prev === latest ? prev : latest));
  }, []);

  const setCoverEntry = useCallback(
    (id: symbol, src: string | null) => {
      const normalized = src && src.trim().length > 0 ? src : null;
      const existing = entriesRef.current.get(id);
      if (existing === normalized && entriesRef.current.has(id)) return;
      // Delete and re-insert so the most recently updated page wins during route transitions.
      entriesRef.current.delete(id);
      entriesRef.current.set(id, normalized);
      recomputeActiveCover();
    },
    [recomputeActiveCover]
  );

  const clearCoverEntry = useCallback(
    (id: symbol) => {
      if (!entriesRef.current.delete(id)) return;
      recomputeActiveCover();
    },
    [recomputeActiveCover]
  );

  const value = useMemo<PageAmbientContextValue>(
    () => ({
      coverSrc,
      enabled,
      intensity,
      size,
      position,
      setCoverEntry,
      clearCoverEntry,
    }),
    [coverSrc, enabled, intensity, size, position, setCoverEntry, clearCoverEntry]
  );

  return <PageAmbientContext.Provider value={value}>{children}</PageAmbientContext.Provider>;
}

export function usePageAmbientState(): {
  coverSrc: string | null;
  enabled: boolean;
  intensity: number;
  size: number;
  position: number;
  active: boolean;
} {
  const { coverSrc, enabled, intensity, size, position } = useContext(PageAmbientContext);
  return {
    coverSrc,
    enabled,
    intensity,
    size,
    position,
    active: enabled && Boolean(coverSrc),
  };
}

/**
 * Registers the current page's cover image URL for the top-of-page ambient
 * blur gradient backdrop. Automatically cleans up on unmount.
 */
export function usePageAmbientCover(coverSrc: string | null | undefined): void {
  const { setCoverEntry, clearCoverEntry } = useContext(PageAmbientContext);
  const idRef = useRef<symbol | null>(null);
  if (idRef.current === null) {
    idRef.current = Symbol('page-ambient-cover');
  }

  useEffect(() => {
    const id = idRef.current!;
    setCoverEntry(id, coverSrc ?? null);
  }, [coverSrc, setCoverEntry]);

  useEffect(() => {
    const id = idRef.current!;
    return () => {
      clearCoverEntry(id);
    };
  }, [clearCoverEntry]);
}

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { type CoverAmbientPalette, primeCoverPaletteCache } from '../lib/cover-palette';
import {
  computeHeaderScrimProgress,
  computeStickyHeaderScrollProgress,
} from '../lib/sticky-header-scroll';

interface CoverAmbientEntry {
  src: string | null;
  palette: CoverAmbientPalette | null;
}

interface PageAmbientStateContextValue {
  coverSrc: string | null;
  coverPalette: CoverAmbientPalette | null;
  enabled: boolean;
  intensity: number;
  size: number;
  position: number;
}

interface PageAmbientActionsContextValue {
  setCoverEntry: (id: symbol, src: string | null, palette?: CoverAmbientPalette | null) => void;
  clearCoverEntry: (id: symbol) => void;
}

const PageAmbientStateContext = createContext<PageAmbientStateContextValue>({
  coverSrc: null,
  coverPalette: null,
  enabled: false,
  intensity: 100,
  size: 100,
  position: 0,
});

const PageAmbientActionsContext = createContext<PageAmbientActionsContextValue>({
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

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export function PageAmbientProvider({
  enabled,
  intensity = 100,
  size = 100,
  position = 0,
  children,
}: PageAmbientProviderProps) {
  const entriesRef = useRef<Map<symbol, CoverAmbientEntry>>(new Map());
  const [activeCover, setActiveCover] = useState<CoverAmbientEntry>({
    src: null,
    palette: null,
  });

  useIsomorphicLayoutEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }
    const root = document.documentElement;
    let rafId: number | null = null;
    let lastProgressStr: string | null = null;
    let lastScrimProgressStr: string | null = null;
    let lastScrolled: boolean | null = null;
    let cachedHeaderEl: HTMLElement | null = null;
    let cachedStickyEl: HTMLElement | null = null;
    let lastAppliedHeaderEl: HTMLElement | null = null;
    let lastAppliedStickyEl: HTMLElement | null = null;

    const resolveHeaderEl = (): HTMLElement | null => {
      if (cachedHeaderEl?.isConnected) return cachedHeaderEl;
      cachedHeaderEl = document.querySelector<HTMLElement>('header[data-ambient-chrome="true"]');
      return cachedHeaderEl;
    };

    const resolveStickyEl = (): HTMLElement | null => {
      if (cachedStickyEl?.isConnected) return cachedStickyEl;
      cachedStickyEl = document.querySelector<HTMLElement>('[data-sticky-page-header="true"]');
      return cachedStickyEl;
    };

    const apply = () => {
      rafId = null;
      const scrollY = window.scrollY;
      const nextStr = computeStickyHeaderScrollProgress(scrollY);
      const stickyEl = resolveStickyEl();
      if (stickyEl && (nextStr !== lastProgressStr || stickyEl !== lastAppliedStickyEl)) {
        stickyEl.style.setProperty('--ambient-scroll-progress', nextStr);
        lastProgressStr = nextStr;
        lastAppliedStickyEl = stickyEl;
      }

      const nextScrimStr = computeHeaderScrimProgress(scrollY);
      const headerEl = resolveHeaderEl();
      if (headerEl && (nextScrimStr !== lastScrimProgressStr || headerEl !== lastAppliedHeaderEl)) {
        headerEl.style.setProperty('--header-scrim-progress', nextScrimStr);
        lastScrimProgressStr = nextScrimStr;
        lastAppliedHeaderEl = headerEl;
      }

      const isScrolled = scrollY > 0;
      if (isScrolled !== lastScrolled) {
        lastScrolled = isScrolled;
        if (isScrolled) {
          root.dataset.pageScrolled = 'true';
        } else {
          delete root.dataset.pageScrolled;
        }
      }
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
      if (cachedStickyEl?.isConnected) {
        cachedStickyEl.style.removeProperty('--ambient-scroll-progress');
      }
      if (cachedHeaderEl?.isConnected) {
        cachedHeaderEl.style.removeProperty('--header-scrim-progress');
      }
      delete root.dataset.pageScrolled;
    };
  }, []);

  const recomputeActiveCover = useCallback(() => {
    let latest: CoverAmbientEntry = { src: null, palette: null };
    for (const entry of entriesRef.current.values()) {
      if (entry.src) {
        latest = entry;
      }
    }
    setActiveCover((prev) =>
      prev.src === latest.src && prev.palette === latest.palette ? prev : latest
    );
  }, []);

  const setCoverEntry = useCallback(
    (id: symbol, src: string | null, palette?: CoverAmbientPalette | null) => {
      const normalizedSrc = src && src.trim().length > 0 ? src : null;
      const normalizedPalette = normalizedSrc ? (palette ?? null) : null;
      if (normalizedSrc && normalizedPalette) {
        primeCoverPaletteCache(normalizedSrc, normalizedPalette);
      }
      const existing = entriesRef.current.get(id);
      if (
        existing &&
        existing.src === normalizedSrc &&
        existing.palette === normalizedPalette &&
        entriesRef.current.has(id)
      ) {
        return;
      }
      // Delete and re-insert so the most recently updated page wins during route transitions.
      entriesRef.current.delete(id);
      entriesRef.current.set(id, { src: normalizedSrc, palette: normalizedPalette });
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

  const stateValue = useMemo<PageAmbientStateContextValue>(
    () => ({
      coverSrc: activeCover.src,
      coverPalette: activeCover.palette,
      enabled,
      intensity,
      size,
      position,
    }),
    [activeCover, enabled, intensity, size, position]
  );

  const actionsValue = useMemo<PageAmbientActionsContextValue>(
    () => ({
      setCoverEntry,
      clearCoverEntry,
    }),
    [setCoverEntry, clearCoverEntry]
  );

  return (
    <PageAmbientActionsContext.Provider value={actionsValue}>
      <PageAmbientStateContext.Provider value={stateValue}>
        {children}
      </PageAmbientStateContext.Provider>
    </PageAmbientActionsContext.Provider>
  );
}

export function usePageAmbientState(): {
  coverSrc: string | null;
  coverPalette: CoverAmbientPalette | null;
  enabled: boolean;
  intensity: number;
  size: number;
  position: number;
  active: boolean;
} {
  const { coverSrc, coverPalette, enabled, intensity, size, position } =
    useContext(PageAmbientStateContext);
  return {
    coverSrc,
    coverPalette,
    enabled,
    intensity,
    size,
    position,
    active: enabled && Boolean(coverSrc),
  };
}

/**
 * Registers the current page's cover image URL (and optional server-precomputed
 * palette) for the top-of-page ambient blur gradient backdrop. Uses layout effect
 * so precomputed/cached palettes render on the same frame as page content.
 */
export function usePageAmbientCover(
  coverSrc: string | null | undefined,
  precomputedPalette?: CoverAmbientPalette | null
): void {
  const { setCoverEntry, clearCoverEntry } = useContext(PageAmbientActionsContext);
  const idRef = useRef<symbol | null>(null);
  if (idRef.current === null) {
    idRef.current = Symbol('page-ambient-cover');
  }

  useIsomorphicLayoutEffect(() => {
    const id = idRef.current!;
    setCoverEntry(id, coverSrc ?? null, precomputedPalette ?? null);
  }, [coverSrc, precomputedPalette, setCoverEntry]);

  useIsomorphicLayoutEffect(() => {
    const id = idRef.current!;
    return () => {
      clearCoverEntry(id);
    };
  }, [clearCoverEntry]);
}

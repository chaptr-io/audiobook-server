import {
  type MutableRefObject,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
} from 'react';
import {
  CLOSE_EXIT_SPRING_OMEGA,
  type CoverRect,
  clamp01,
  computeCloseExitVisualState,
  computeSheetTravelDistance,
  computeSheetVisualState,
  createVelocityTracker,
  decideSheetTarget,
  EXPAND_SPRING_OMEGA,
  evaluateSpringTrajectory,
  SHRINK_SPRING_OMEGA,
  type SheetMorphGeometry,
  type SpringTrajectory,
  sampleSpringTrajectory,
} from '../../lib/mobile-sheet';

const DESKTOP_MEDIA_QUERY = '(min-width: 768px)';

export function readViewportHeight(): number {
  if (typeof window === 'undefined') return 800;
  const visualHeight = window.visualViewport?.height;
  if (typeof visualHeight === 'number' && visualHeight > 0) return visualHeight;
  return window.innerHeight > 0 ? window.innerHeight : 800;
}

export function isReducedMotionPreferred(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  );
}

function isDesktopViewport(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.(DESKTOP_MEDIA_QUERY).matches;
}

function getBottomNavEl(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  return document.querySelector<HTMLElement>('[data-mobile-bottom-nav="true"]');
}

function getDockBackdropEl(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  return document.querySelector<HTMLElement>('[data-mobile-dock-backdrop="true"]');
}

function setDockMorphingMode(
  morphing: boolean,
  miniBarContainerEl: HTMLElement | null,
  bottomNavEl: HTMLElement | null
): void {
  const dockBackdropEl = getDockBackdropEl();
  if (morphing) {
    if (dockBackdropEl) dockBackdropEl.style.opacity = '0';
    if (miniBarContainerEl) miniBarContainerEl.dataset.mobileSheetMorphing = 'true';
    if (bottomNavEl) bottomNavEl.dataset.mobileSheetMorphing = 'true';
  } else {
    if (dockBackdropEl) dockBackdropEl.style.opacity = '';
    if (miniBarContainerEl) delete miniBarContainerEl.dataset.mobileSheetMorphing;
    if (bottomNavEl) delete bottomNavEl.dataset.mobileSheetMorphing;
  }
}

export interface SheetMorphStyleElements {
  sheetClipEl?: { style: Pick<CSSStyleDeclaration, 'transform'> } | null;
  sheetEl: { style: Pick<CSSStyleDeclaration, 'opacity' | 'transform' | 'clipPath'> } | null;
  sheetBgEl?: { style: Pick<CSSStyleDeclaration, 'opacity'> } | null;
  backdropEl?: { style: Pick<CSSStyleDeclaration, 'opacity'> } | null;
  scrimEl: { style: Pick<CSSStyleDeclaration, 'opacity' | 'transform'> } | null;
  headerEl: { style: Pick<CSSStyleDeclaration, 'opacity'> } | null;
  metaEl: { style: Pick<CSSStyleDeclaration, 'opacity'> } | null;
  controlsEl: { style: Pick<CSSStyleDeclaration, 'opacity'> } | null;
  flyingEl: { style: Pick<CSSStyleDeclaration, 'transform'> } | null;
  miniBarContainerEl?: { style: Pick<CSSStyleDeclaration, 'opacity' | 'transform'> } | null;
  bottomNavEl?: { style: Pick<CSSStyleDeclaration, 'transform'> } | null;
}

/**
 * Pre-seeds inline base styles to the spring's target state immediately before
 * starting `fill: 'forwards'` WAAPI animations. Because WAAPI sits above inline
 * styles in the CSS cascade, frames[0] still renders immediately while the
 * compositor's committed base layer already matches the settled target—preventing
 * a 1-frame flash back to collapsed styles when `anim.cancel()` runs on finish.
 */
export function applySpringTargetBaseStyles(
  elements: SheetMorphStyleElements,
  target: 0 | 1,
  finalCoverTransform?: string,
  bottomNavHeight = 0
): void {
  const {
    sheetClipEl,
    sheetEl,
    sheetBgEl,
    backdropEl,
    scrimEl,
    headerEl,
    metaEl,
    controlsEl,
    flyingEl,
    miniBarContainerEl,
    bottomNavEl,
  } = elements;
  const settledOpacity = target === 1 ? '1' : '0';
  const navTranslate =
    target === 1 && bottomNavHeight > 0
      ? `translate3d(0, ${bottomNavHeight.toFixed(2)}px, 0)`
      : 'translate3d(0, 0px, 0)';
  const clipTranslate =
    target === 0 && bottomNavHeight > 0
      ? `translate3d(0, ${(-bottomNavHeight).toFixed(2)}px, 0)`
      : 'translate3d(0, 0px, 0)';

  if (sheetClipEl) {
    sheetClipEl.style.transform = clipTranslate;
  }
  if (sheetEl) {
    sheetEl.style.opacity = settledOpacity;
    sheetEl.style.transform = target === 1 ? 'translate3d(0, 0px, 0)' : 'translate3d(0, 100%, 0)';
    sheetEl.style.clipPath = '';
  }
  if (sheetBgEl) sheetBgEl.style.opacity = settledOpacity;
  if (backdropEl) backdropEl.style.opacity = settledOpacity;
  if (scrimEl) {
    scrimEl.style.opacity = settledOpacity;
    scrimEl.style.transform = clipTranslate;
  }
  if (headerEl) headerEl.style.opacity = settledOpacity;
  if (metaEl) metaEl.style.opacity = settledOpacity;
  if (controlsEl) controlsEl.style.opacity = settledOpacity;
  if (flyingEl && finalCoverTransform) {
    flyingEl.style.transform = finalCoverTransform;
  }
  if (miniBarContainerEl) {
    miniBarContainerEl.style.opacity = target === 1 ? '0' : '1';
    miniBarContainerEl.style.transform = navTranslate;
  }
  if (bottomNavEl) {
    bottomNavEl.style.transform = navTranslate;
  }
}

export interface UseSheetMorphGestureOptions {
  open: boolean;
  dragLockRef: MutableRefObject<boolean>;
  barRef: RefObject<HTMLDivElement | null>;
  miniBarRef: RefObject<HTMLDivElement | null>;
  miniCoverRef: RefObject<HTMLDivElement | null>;
  suppressMiniClickUntilRef: MutableRefObject<number>;
  isPlaying: boolean;
  togglePlay: () => Promise<void> | void;
  acquireTimeUpdatePause: () => () => void;
  onExpand: () => void;
  onMinimize: () => void;
  onClosePlayer: () => void;
  onSettledClosed?: () => void;
  onAnimLockReleased?: () => void;
}

export function useSheetMorphGesture({
  open,
  dragLockRef,
  barRef,
  miniBarRef,
  miniCoverRef,
  suppressMiniClickUntilRef,
  isPlaying,
  togglePlay,
  acquireTimeUpdatePause,
  onExpand,
  onMinimize,
  onClosePlayer,
  onSettledClosed,
  onAnimLockReleased,
}: UseSheetMorphGestureOptions) {
  const scrimRef = useRef<HTMLDivElement | null>(null);
  const sheetClipRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const sheetBgRef = useRef<HTMLDivElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const fullCoverRef = useRef<HTMLDivElement | null>(null);
  const metaRef = useRef<HTMLDivElement | null>(null);
  const controlsRef = useRef<HTMLDivElement | null>(null);
  const flyingCoverRef = useRef<HTMLDivElement | null>(null);

  const progressRef = useRef(0);
  const velocityRef = useRef(0);
  const targetRef = useRef<0 | 1>(open ? 1 : 0);
  const activeAnimsRef = useRef<Animation[]>([]);
  const activeTrajectoryRef = useRef<SpringTrajectory | null>(null);
  const animGenRef = useRef(0);
  const geometryRef = useRef<SheetMorphGeometry | null>(null);
  const morphChromePreparedRef = useRef(false);
  const lastContentOpacityRef = useRef<string | null>(null);
  const isDraggingRef = useRef(false);
  const dragRafRef = useRef<number | null>(null);
  const pendingDragProgressRef = useRef<number | null>(null);
  const isClosingRef = useRef(false);
  const bodySheetActiveRef = useRef(false);
  const savedBodyOverflowRef = useRef('');
  const backgroundInertElsRef = useRef<Set<HTMLElement>>(new Set());
  const animTimePauseRef = useRef<(() => void) | null>(null);
  const velocityTrackerRef = useRef(createVelocityTracker());

  const openRef = useRef(open);
  openRef.current = open;
  const onExpandRef = useRef(onExpand);
  onExpandRef.current = onExpand;
  const onMinimizeRef = useRef(onMinimize);
  onMinimizeRef.current = onMinimize;
  const onClosePlayerRef = useRef(onClosePlayer);
  onClosePlayerRef.current = onClosePlayer;
  const onSettledClosedRef = useRef(onSettledClosed);
  onSettledClosedRef.current = onSettledClosed;
  const onAnimLockReleasedRef = useRef(onAnimLockReleased);
  onAnimLockReleasedRef.current = onAnimLockReleased;
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const togglePlayRef = useRef(togglePlay);
  togglePlayRef.current = togglePlay;
  const acquireTimeUpdatePauseRef = useRef(acquireTimeUpdatePause);
  acquireTimeUpdatePauseRef.current = acquireTimeUpdatePause;

  const acquireAnimLock = useCallback(() => {
    dragLockRef.current = true;
    if (!animTimePauseRef.current) {
      animTimePauseRef.current = acquireTimeUpdatePauseRef.current();
    }
  }, [dragLockRef]);

  const releaseAnimLock = useCallback(() => {
    dragLockRef.current = false;
    const release = animTimePauseRef.current;
    if (release) {
      animTimePauseRef.current = null;
      release();
    }
    onAnimLockReleasedRef.current?.();
  }, [dragLockRef]);

  const setBackgroundInert = useCallback(
    (active: boolean) => {
      if (typeof document === 'undefined') return;
      if (!active) {
        for (const el of backgroundInertElsRef.current) {
          el.removeAttribute('aria-hidden');
          if ('inert' in el) el.inert = false;
        }
        backgroundInertElsRef.current.clear();
        return;
      }

      const markInert = (el: HTMLElement | null) => {
        if (!el || backgroundInertElsRef.current.has(el)) return;
        if (el.getAttribute('aria-hidden') === 'true' || ('inert' in el && el.inert)) return;
        el.setAttribute('aria-hidden', 'true');
        if ('inert' in el) el.inert = true;
        backgroundInertElsRef.current.add(el);
      };

      markInert(barRef.current);
      markInert(getBottomNavEl());

      // Walk ancestors from sheetClipEl to document.body and mark occluded siblings inert,
      // skipping dialogs, live regions, and non-rendered elements.
      let node: HTMLElement | null = sheetClipRef.current ?? sheetRef.current;
      while (node && node !== document.body) {
        const parent: HTMLElement | null = node.parentElement;
        if (!parent) break;
        for (const sibling of Array.from(parent.children)) {
          if (sibling === node || !(sibling instanceof HTMLElement)) continue;
          const tag = sibling.tagName;
          if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'LINK' || tag === 'TEMPLATE') {
            continue;
          }
          if (
            sibling.getAttribute('role') === 'dialog' ||
            sibling.getAttribute('aria-modal') === 'true' ||
            sibling.hasAttribute('aria-live')
          ) {
            continue;
          }
          if (
            sibling === scrimRef.current ||
            sibling === flyingCoverRef.current ||
            sibling === sheetClipRef.current
          ) {
            continue;
          }
          markInert(sibling);
        }
        node = parent;
      }
    },
    [barRef]
  );

  const setBodySheetActive = useCallback(
    (active: boolean) => {
      if (typeof document === 'undefined') return;
      setBackgroundInert(active);
      if (active === bodySheetActiveRef.current) return;
      bodySheetActiveRef.current = active;
      if (active) {
        savedBodyOverflowRef.current = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        document.body.dataset.mobilePlayerSheetOpen = 'true';
      } else {
        document.body.style.overflow = savedBodyOverflowRef.current;
        delete document.body.dataset.mobilePlayerSheetOpen;
      }
    },
    [setBackgroundInert]
  );

  const cancelActiveAnims = useCallback(() => {
    animGenRef.current += 1;
    const anims = activeAnimsRef.current;
    if (anims.length > 0) {
      for (const anim of anims) {
        anim.onfinish = null;
        try {
          anim.cancel();
        } catch {
          // Ignore environments where Animation.cancel throws
        }
      }
      activeAnimsRef.current = [];
    }
    activeTrajectoryRef.current = null;
  }, []);

  const measureGeometry = useCallback((): SheetMorphGeometry | null => {
    const sheetEl = sheetRef.current;
    const fullCoverEl = fullCoverRef.current;
    const miniCoverEl = miniCoverRef.current;
    const miniBarEl = miniBarRef.current;
    if (!sheetEl || !fullCoverEl || !miniCoverEl || !miniBarEl) return null;

    const sr = sheetEl.getBoundingClientRect();
    const cr = fullCoverEl.getBoundingClientRect();
    const mr = miniCoverEl.getBoundingClientRect();
    const mbr = miniBarEl.getBoundingClientRect();

    if (cr.width <= 0 || cr.height <= 0 || mr.width <= 0 || mr.height <= 0) {
      return null;
    }

    const viewportHeight =
      sr.height > 0
        ? sr.height
        : typeof window !== 'undefined' && window.innerHeight > 0
          ? window.innerHeight
          : 800;
    const bottomNavEl = getBottomNavEl();
    const bottomNavHeight = bottomNavEl
      ? bottomNavEl.offsetHeight || bottomNavEl.getBoundingClientRect().height || 0
      : 0;
    const miniBarHeight =
      miniBarEl.offsetHeight || mbr.height || barRef.current?.offsetHeight || 68;
    const activeBarTranslateY = bottomNavHeight * clamp01(progressRef.current);

    const miniCover: CoverRect = {
      left: mr.left,
      top: mr.top - activeBarTranslateY,
      width: miniCoverEl.offsetWidth || mr.width,
      height: miniCoverEl.offsetHeight || mr.height,
    };

    const fullCover: CoverRect = {
      left: cr.left - sr.left,
      top: cr.top - sr.top,
      width: cr.width,
      height: cr.height,
    };

    return {
      viewportHeight,
      miniBarHeight,
      bottomNavHeight,
      miniBarBottomInset: bottomNavHeight,
      miniCover,
      fullCover,
    };
  }, [barRef, miniBarRef, miniCoverRef]);

  const prepareMorphChrome = useCallback(
    (geometry: SheetMorphGeometry) => {
      if (morphChromePreparedRef.current) return;
      morphChromePreparedRef.current = true;

      const scrimEl = scrimRef.current;
      const sheetClipEl = sheetClipRef.current;
      const sheetEl = sheetRef.current;
      const sheetBgEl = sheetBgRef.current;
      const backdropEl = backdropRef.current;
      const flyingEl = flyingCoverRef.current;
      const fullCoverEl = fullCoverRef.current;
      const miniCoverEl = miniCoverRef.current;
      const miniBarContainerEl = barRef.current;
      const bottomNavEl = getBottomNavEl();

      if (scrimEl) {
        scrimEl.style.visibility = 'visible';
        scrimEl.style.willChange = 'transform, opacity';
        scrimEl.style.pointerEvents = 'auto';
      }
      if (sheetClipEl) {
        sheetClipEl.style.visibility = 'visible';
        sheetClipEl.style.willChange = 'transform';
      }
      if (sheetEl) {
        sheetEl.style.visibility = 'visible';
        sheetEl.style.willChange = 'transform, opacity';
        sheetEl.style.pointerEvents = 'auto';
        sheetEl.removeAttribute('aria-hidden');
        if ('inert' in sheetEl) sheetEl.inert = false;
      }
      if (sheetBgEl) {
        sheetBgEl.style.visibility = 'visible';
        sheetBgEl.style.willChange = 'opacity';
      }
      if (backdropEl) {
        backdropEl.style.visibility = 'visible';
        backdropEl.style.willChange = 'opacity';
      }
      if (flyingEl) {
        flyingEl.style.visibility = 'visible';
        flyingEl.style.willChange = 'transform, opacity';
      }
      if (miniBarContainerEl) {
        miniBarContainerEl.style.pointerEvents = 'none';
      }
      if (bottomNavEl) {
        bottomNavEl.style.pointerEvents = 'none';
      }
      setDockMorphingMode(true, miniBarContainerEl, bottomNavEl);
      if (flyingEl) {
        const nextW = `${geometry.fullCover.width}px`;
        const nextH = `${geometry.fullCover.height}px`;
        if (flyingEl.style.width !== nextW) flyingEl.style.width = nextW;
        if (flyingEl.style.height !== nextH) flyingEl.style.height = nextH;
        const initialVisual = computeSheetVisualState(clamp01(progressRef.current), geometry);
        const fc = initialVisual.flyingCover;
        flyingEl.style.transform = `translate3d(${fc.x.toFixed(2)}px, ${fc.y.toFixed(2)}px, 0) scale(${fc.scaleX.toFixed(4)}, ${fc.scaleY.toFixed(4)})`;
        flyingEl.style.boxShadow = '';
        flyingEl.style.opacity = '1';
      }
      if (miniCoverEl) miniCoverEl.style.opacity = '0';
      if (fullCoverEl) fullCoverEl.style.opacity = '0';
    },
    [barRef, miniCoverRef]
  );

  const applyVisualProgress = useCallback(
    (
      p: number,
      mode: 'morph' | 'settled-closed' | 'settled-open',
      options?: { deferBackdropCleanup?: boolean }
    ) => {
      const scrimEl = scrimRef.current;
      const sheetClipEl = sheetClipRef.current;
      const sheetEl = sheetRef.current;
      const sheetBgEl = sheetBgRef.current;
      const backdropEl = backdropRef.current;
      const headerEl = headerRef.current;
      const fullCoverEl = fullCoverRef.current;
      const metaEl = metaRef.current;
      const controlsEl = controlsRef.current;
      const flyingEl = flyingCoverRef.current;
      const miniCoverEl = miniCoverRef.current;
      const miniBarContainerEl = barRef.current;
      const bottomNavEl = getBottomNavEl();

      if (mode === 'settled-closed') {
        progressRef.current = 0;
        morphChromePreparedRef.current = false;
        lastContentOpacityRef.current = '0';
        setBodySheetActive(false);

        if (scrimEl) {
          scrimEl.style.opacity = '0';
          scrimEl.style.transform = 'translate3d(0, 0px, 0)';
          scrimEl.style.pointerEvents = 'none';
          scrimEl.style.visibility = 'hidden';
          scrimEl.style.willChange = '';
        }
        if (sheetClipEl) {
          sheetClipEl.style.transform = 'translate3d(0, 0px, 0)';
          sheetClipEl.style.visibility = 'hidden';
          sheetClipEl.style.willChange = '';
        }
        if (sheetEl) {
          sheetEl.style.pointerEvents = 'none';
          sheetEl.style.opacity = '0';
          sheetEl.style.transform = 'translate3d(0, 100%, 0)';
          sheetEl.style.clipPath = '';
          sheetEl.style.visibility = 'hidden';
          sheetEl.style.willChange = '';
          sheetEl.setAttribute('aria-hidden', 'true');
          if ('inert' in sheetEl) sheetEl.inert = true;
        }
        if (sheetBgEl) {
          sheetBgEl.style.opacity = '0';
          sheetBgEl.style.visibility = 'hidden';
          sheetBgEl.style.willChange = '';
        }
        if (backdropEl) {
          backdropEl.style.opacity = '0';
          backdropEl.style.visibility = 'hidden';
          backdropEl.style.willChange = '';
        }
        if (flyingEl) {
          flyingEl.style.opacity = '0';
          flyingEl.style.visibility = 'hidden';
          flyingEl.style.willChange = '';
        }
        if (fullCoverEl) fullCoverEl.style.opacity = '1';
        if (miniCoverEl) miniCoverEl.style.opacity = '1';
        if (miniBarContainerEl) {
          miniBarContainerEl.style.opacity = '';
          miniBarContainerEl.style.transform = '';
          miniBarContainerEl.style.pointerEvents = '';
        }
        if (bottomNavEl) {
          bottomNavEl.style.transform = '';
          bottomNavEl.style.zIndex = '';
          bottomNavEl.style.pointerEvents = '';
        }
        setDockMorphingMode(false, miniBarContainerEl, bottomNavEl);
        if (headerEl) headerEl.style.opacity = '0';
        if (metaEl) metaEl.style.opacity = '0';
        if (controlsEl) controlsEl.style.opacity = '0';
        return;
      }

      if (mode === 'settled-open') {
        progressRef.current = 1;
        morphChromePreparedRef.current = false;
        lastContentOpacityRef.current = '1';
        const deferBackdropCleanup = Boolean(options?.deferBackdropCleanup);
        if (!deferBackdropCleanup) {
          setBodySheetActive(true);
        }

        const navH =
          geometryRef.current?.bottomNavHeight ??
          (bottomNavEl
            ? bottomNavEl.offsetHeight || bottomNavEl.getBoundingClientRect().height
            : 0);
        const hiddenNavTransform = navH > 0 ? `translate3d(0, ${navH.toFixed(2)}px, 0)` : '';

        if (scrimEl) {
          scrimEl.style.opacity = deferBackdropCleanup ? '1' : '0';
          scrimEl.style.transform = 'translate3d(0, 0px, 0)';
          scrimEl.style.pointerEvents = 'none';
        }
        if (sheetClipEl) {
          sheetClipEl.style.transform = 'translate3d(0, 0px, 0)';
        }
        if (sheetEl) {
          sheetEl.style.pointerEvents = 'auto';
          sheetEl.style.opacity = '1';
          sheetEl.style.transform = 'translate3d(0, 0px, 0)';
          sheetEl.style.clipPath = '';
          sheetEl.removeAttribute('aria-hidden');
          if ('inert' in sheetEl) sheetEl.inert = false;
        }
        if (sheetBgEl) sheetBgEl.style.opacity = '1';
        if (backdropEl) backdropEl.style.opacity = '1';
        if (flyingEl) {
          flyingEl.style.opacity = '0';
        }
        if (fullCoverEl) fullCoverEl.style.opacity = '1';
        if (miniCoverEl) miniCoverEl.style.opacity = '1';
        if (miniBarContainerEl) {
          miniBarContainerEl.style.opacity = '0';
          miniBarContainerEl.style.transform = hiddenNavTransform;
          miniBarContainerEl.style.pointerEvents = 'none';
        }
        if (bottomNavEl) {
          bottomNavEl.style.transform = hiddenNavTransform;
          bottomNavEl.style.zIndex = '';
          bottomNavEl.style.pointerEvents = 'none';
        }
        setDockMorphingMode(true, miniBarContainerEl, bottomNavEl);
        if (headerEl) headerEl.style.opacity = '1';
        if (metaEl) metaEl.style.opacity = '1';
        if (controlsEl) controlsEl.style.opacity = '1';
        return;
      }

      const geometry = geometryRef.current ?? measureGeometry();
      if (!geometry) {
        if (p >= 0.5) {
          applyVisualProgress(1, 'settled-open');
        } else {
          applyVisualProgress(0, 'settled-closed');
        }
        return;
      }
      geometryRef.current = geometry;
      prepareMorphChrome(geometry);

      const clampedP = clamp01(p);
      progressRef.current = clampedP;
      const state = computeSheetVisualState(clampedP, geometry);

      const navH = geometry.bottomNavHeight ?? 0;
      const clipOffsetY = -(navH - state.bottomNavTranslateY);
      const clipTransform = `translate3d(0, ${clipOffsetY.toFixed(2)}px, 0)`;
      const sheetInnerTranslateY = sheetClipEl
        ? state.sheetTranslateY - clipOffsetY
        : state.sheetTranslateY;

      if (scrimEl) {
        scrimEl.style.opacity = String(state.scrimOpacity);
        scrimEl.style.transform = clipTransform;
      }
      if (sheetClipEl) {
        sheetClipEl.style.transform = clipTransform;
      }
      if (sheetEl) {
        sheetEl.style.transform = `translate3d(0, ${sheetInnerTranslateY.toFixed(2)}px, 0)`;
        sheetEl.style.opacity = String(state.sheetOpacity);
      }
      if (sheetBgEl) {
        sheetBgEl.style.opacity = String(state.sheetBgOpacity);
      }
      const contentOpacity = String(state.contentOpacity);
      if (contentOpacity !== lastContentOpacityRef.current) {
        lastContentOpacityRef.current = contentOpacity;
        if (backdropEl) backdropEl.style.opacity = contentOpacity;
        if (headerEl) headerEl.style.opacity = contentOpacity;
        if (metaEl) metaEl.style.opacity = contentOpacity;
        if (controlsEl) controlsEl.style.opacity = contentOpacity;
      }
      const navTransform = `translate3d(0, ${state.bottomNavTranslateY.toFixed(2)}px, 0)`;
      if (miniBarContainerEl) {
        miniBarContainerEl.style.transform = navTransform;
        miniBarContainerEl.style.opacity = String(state.miniPlayerOpacity);
      }
      if (bottomNavEl) {
        bottomNavEl.style.transform = navTransform;
      }
      if (flyingEl) {
        const fc = state.flyingCover;
        flyingEl.style.transform = `translate3d(${fc.x.toFixed(2)}px, ${fc.y.toFixed(2)}px, 0) scale(${fc.scaleX.toFixed(4)}, ${fc.scaleY.toFixed(4)})`;
      }
    },
    [barRef, measureGeometry, miniCoverRef, prepareMorphChrome, setBodySheetActive]
  );

  const finishSettled = useCallback(
    (target: 0 | 1) => {
      const settledGeometry = geometryRef.current;
      const flyingEl = flyingCoverRef.current;
      const shouldDeferOpenHandoff =
        target === 1 && Boolean(settledGeometry && typeof requestAnimationFrame === 'function');

      applyVisualProgress(target, target === 1 ? 'settled-open' : 'settled-closed', {
        deferBackdropCleanup: shouldDeferOpenHandoff,
      });
      if (shouldDeferOpenHandoff && settledGeometry && flyingEl) {
        // Keep the flying cover painted at the exact final rect for one frame while
        // fullCoverEl renders underneath at opacity: 1 to prevent a 1-frame handoff blink.
        // Suppress the flying layer's shadow during overlap so it doesn't double-composite
        // on top of fullCoverEl's theme-cover-shadow and blink when hidden.
        const finalFc = computeSheetVisualState(1, settledGeometry).flyingCover;
        flyingEl.style.transform = `translate3d(${finalFc.x.toFixed(2)}px, ${finalFc.y.toFixed(2)}px, 0) scale(${finalFc.scaleX.toFixed(4)}, ${finalFc.scaleY.toFixed(4)})`;
        flyingEl.style.boxShadow = 'none';
        flyingEl.style.opacity = '1';
      }
      cancelActiveAnims();
      if (shouldDeferOpenHandoff) {
        const settleGen = animGenRef.current;
        requestAnimationFrame(() => {
          if (settleGen !== animGenRef.current) return;
          requestAnimationFrame(() => {
            if (settleGen !== animGenRef.current) return;
            if (flyingCoverRef.current) {
              flyingCoverRef.current.style.opacity = '0';
              flyingCoverRef.current.style.boxShadow = '';
            }
            if (scrimRef.current) {
              scrimRef.current.style.opacity = '0';
              scrimRef.current.style.pointerEvents = 'none';
            }
            setBodySheetActive(true);
          });
        });
      }
      velocityRef.current = 0;
      geometryRef.current = null;
      releaseAnimLock();
      if (target === 0) {
        onSettledClosedRef.current?.();
        if (scrollContainerRef.current && scrollContainerRef.current.scrollTop > 0) {
          scrollContainerRef.current.scrollTop = 0;
        }
      }
    },
    [applyVisualProgress, cancelActiveAnims, releaseAnimLock, setBodySheetActive]
  );

  const startSpring = useCallback(
    (target: 0 | 1, initialVelocity = 0) => {
      cancelActiveAnims();
      targetRef.current = target;

      if (isReducedMotionPreferred() || isDesktopViewport()) {
        finishSettled(target);
        return;
      }

      acquireAnimLock();
      if (!geometryRef.current) {
        geometryRef.current = measureGeometry();
      }
      const geometry = geometryRef.current;
      const sheetEl = sheetRef.current;
      if (!geometry || !sheetEl || typeof sheetEl.animate !== 'function') {
        finishSettled(target);
        return;
      }

      const omega = target === 1 ? EXPAND_SPRING_OMEGA : SHRINK_SPRING_OMEGA;
      const trajectory = sampleSpringTrajectory(
        progressRef.current,
        target,
        initialVelocity,
        omega
      );
      if (trajectory.durationMs <= 0) {
        finishSettled(target);
        return;
      }

      morphChromePreparedRef.current = false;
      lastContentOpacityRef.current = null;
      prepareMorphChrome(geometry);

      const sheetClipEl = sheetClipRef.current;
      const bottomNavHeight = geometry.bottomNavHeight ?? 0;
      const scrimFrames: Keyframe[] = [];
      const sheetClipFrames: Keyframe[] = [];
      const sheetFrames: Keyframe[] = [];
      const sheetBgFrames: Keyframe[] = [];
      const contentFrames: Keyframe[] = [];
      const coverFrames: Keyframe[] = [];
      const miniBarFrames: Keyframe[] = [];
      const bottomNavFrames: Keyframe[] = [];

      for (const sample of trajectory.samples) {
        const visual = computeSheetVisualState(sample.progress, geometry);
        const navTransform = `translate3d(0, ${visual.bottomNavTranslateY.toFixed(2)}px, 0)`;
        const clipOffsetY = -(bottomNavHeight - visual.bottomNavTranslateY);
        const clipTransform = `translate3d(0, ${clipOffsetY.toFixed(2)}px, 0)`;
        const sheetInnerTranslateY = sheetClipEl
          ? visual.sheetTranslateY - clipOffsetY
          : visual.sheetTranslateY;
        scrimFrames.push({
          offset: sample.offset,
          opacity: visual.scrimOpacity,
          transform: clipTransform,
        });
        // Counter-translate sheetClipRef upward by the remaining nav height so
        // overflow:hidden clips both scrim and sheet flush at the top edge of
        // the translucent bottom nav bar on the GPU compositor—keeping the nav
        // bar's Liquid Glass blurring the underlying page content, never the sheet.
        sheetClipFrames.push({
          offset: sample.offset,
          transform: clipTransform,
        });
        sheetFrames.push({
          offset: sample.offset,
          transform: `translate3d(0, ${sheetInnerTranslateY.toFixed(2)}px, 0)`,
          opacity: visual.sheetOpacity,
        });
        sheetBgFrames.push({
          offset: sample.offset,
          opacity: visual.sheetBgOpacity,
        });
        contentFrames.push({
          offset: sample.offset,
          opacity: visual.contentOpacity,
        });
        coverFrames.push({
          offset: sample.offset,
          transform: `translate3d(${visual.flyingCover.x.toFixed(2)}px, ${visual.flyingCover.y.toFixed(2)}px, 0) scale(${visual.flyingCover.scaleX.toFixed(4)}, ${visual.flyingCover.scaleY.toFixed(4)})`,
        });
        miniBarFrames.push({
          offset: sample.offset,
          transform: navTransform,
          opacity: visual.miniPlayerOpacity,
        });
        bottomNavFrames.push({
          offset: sample.offset,
          transform: navTransform,
        });
      }

      const timing: KeyframeAnimationOptions = {
        duration: trajectory.durationMs,
        easing: 'linear',
        fill: 'forwards',
      };

      const miniBarContainerEl = barRef.current;
      const bottomNavEl = getBottomNavEl();
      const finalCoverTransform = String(coverFrames[coverFrames.length - 1]?.transform ?? '');
      applySpringTargetBaseStyles(
        {
          sheetClipEl,
          sheetEl,
          sheetBgEl: sheetBgRef.current,
          backdropEl: backdropRef.current,
          scrimEl: scrimRef.current,
          headerEl: headerRef.current,
          metaEl: metaRef.current,
          controlsEl: controlsRef.current,
          flyingEl: flyingCoverRef.current,
          miniBarContainerEl,
          bottomNavEl,
        },
        target,
        finalCoverTransform,
        bottomNavHeight
      );

      const gen = animGenRef.current;
      const anims: Animation[] = [];
      if (sheetClipEl) anims.push(sheetClipEl.animate(sheetClipFrames, timing));
      const sheetAnim = sheetEl.animate(sheetFrames, timing);
      anims.push(sheetAnim);

      if (sheetBgRef.current) anims.push(sheetBgRef.current.animate(sheetBgFrames, timing));
      if (backdropRef.current) anims.push(backdropRef.current.animate(contentFrames, timing));
      if (scrimRef.current) anims.push(scrimRef.current.animate(scrimFrames, timing));
      if (headerRef.current) anims.push(headerRef.current.animate(contentFrames, timing));
      if (metaRef.current) anims.push(metaRef.current.animate(contentFrames, timing));
      if (controlsRef.current) anims.push(controlsRef.current.animate(contentFrames, timing));
      if (flyingCoverRef.current) {
        anims.push(flyingCoverRef.current.animate(coverFrames, timing));
      }
      if (miniBarContainerEl && typeof miniBarContainerEl.animate === 'function') {
        anims.push(miniBarContainerEl.animate(miniBarFrames, timing));
      }
      if (bottomNavEl && typeof bottomNavEl.animate === 'function') {
        anims.push(bottomNavEl.animate(bottomNavFrames, timing));
      }

      activeAnimsRef.current = anims;
      activeTrajectoryRef.current = trajectory;

      sheetAnim.onfinish = () => {
        if (gen !== animGenRef.current) return;
        finishSettled(target);
      };
    },
    [acquireAnimLock, barRef, cancelActiveAnims, finishSettled, measureGeometry, prepareMorphChrome]
  );

  useLayoutEffect(() => {
    if (isClosingRef.current) return;
    if (open) {
      if (isReducedMotionPreferred() || isDesktopViewport()) {
        targetRef.current = 1;
        applyVisualProgress(1, 'settled-open');
      } else {
        applyVisualProgress(0, 'settled-closed');
      }
    } else {
      targetRef.current = 0;
      applyVisualProgress(0, 'settled-closed');
    }
    // Initial park before first paint; subsequent `open` updates are handled below.
  }, []);

  useEffect(() => {
    if (isClosingRef.current) return;
    const desired: 0 | 1 = open ? 1 : 0;

    if (
      targetRef.current === desired &&
      (activeAnimsRef.current.length > 0 || Math.abs(progressRef.current - desired) < 0.001)
    ) {
      return;
    }

    targetRef.current = desired;
    if (progressRef.current <= 0.001 || progressRef.current >= 0.999) {
      geometryRef.current = null;
    }
    startSpring(desired, velocityRef.current);
  }, [open, startSpring]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia(DESKTOP_MEDIA_QUERY);
    const handleChange = () => {
      if (mq.matches && !isClosingRef.current) {
        cancelActiveAnims();
        geometryRef.current = null;
        if (openRef.current) {
          applyVisualProgress(1, 'settled-open');
          setBodySheetActive(false);
        } else {
          applyVisualProgress(0, 'settled-closed');
        }
        releaseAnimLock();
      }
    };
    mq.addEventListener?.('change', handleChange);
    return () => {
      mq.removeEventListener?.('change', handleChange);
    };
  }, [applyVisualProgress, cancelActiveAnims, releaseAnimLock, setBodySheetActive]);

  useEffect(
    () => () => {
      cancelActiveAnims();
      if (dragRafRef.current !== null) {
        cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }
      if (miniBarRef.current) {
        miniBarRef.current.style.opacity = '';
      }
      if (barRef.current) {
        barRef.current.style.opacity = '';
        barRef.current.style.transform = '';
        barRef.current.style.pointerEvents = '';
      }
      if (miniCoverRef.current) {
        miniCoverRef.current.style.opacity = '';
      }
      const bottomNavEl = getBottomNavEl();
      if (bottomNavEl) {
        bottomNavEl.style.transform = '';
        bottomNavEl.style.zIndex = '';
        bottomNavEl.style.pointerEvents = '';
      }
      setDockMorphingMode(false, barRef.current, bottomNavEl);
      setBodySheetActive(false);
      releaseAnimLock();
    },
    [barRef, cancelActiveAnims, miniBarRef, miniCoverRef, releaseAnimLock, setBodySheetActive]
  );

  // Bidirectional touch gestures: swipe up on miniBarRef, swipe down on sheetRef
  useEffect(() => {
    const miniEl = miniBarRef.current;
    const sheetEl = sheetRef.current;
    if (!miniEl || !sheetEl) return;

    type DragSource = 'mini' | 'sheet';
    let gesture: {
      source: DragSource;
      startX: number;
      startY: number;
      dragOriginY: number;
      startProgress: number;
      travel: number;
      caughtMidFlight: boolean;
      bypassScrollCheck: boolean;
      active: boolean;
      dragging: boolean;
    } | null = null;

    const isSheetScrolledDown = (): boolean => {
      const scroller = scrollContainerRef.current;
      if (!scroller) return false;
      return scroller.scrollHeight > scroller.clientHeight + 1 && scroller.scrollTop > 1;
    };

    const setScrollLockedForDrag = (locked: boolean) => {
      const scroller = scrollContainerRef.current;
      if (!scroller) return;
      scroller.style.overflowY = locked ? 'hidden' : '';
    };

    const scheduleDragRender = (nextP: number) => {
      progressRef.current = nextP;
      pendingDragProgressRef.current = nextP;
      if (dragRafRef.current === null) {
        dragRafRef.current = requestAnimationFrame(() => {
          dragRafRef.current = null;
          if (!isDraggingRef.current || pendingDragProgressRef.current === null) return;
          applyVisualProgress(pendingDragProgressRef.current, 'morph');
        });
      }
    };

    const beginTouch = (e: TouchEvent, source: DragSource) => {
      if (isClosingRef.current || isDesktopViewport() || e.touches.length !== 1) {
        gesture = null;
        return;
      }
      const target = e.target as HTMLElement | null;
      if (source === 'sheet' && target?.closest('input, textarea, select, [role="slider"]')) {
        gesture = null;
        return;
      }
      const bypassScrollCheck =
        source === 'sheet' &&
        Boolean(
          (headerRef.current && target && headerRef.current.contains(target)) ||
          target?.closest('.touch-none')
        );
      if (source === 'sheet' && !bypassScrollCheck && isSheetScrolledDown()) {
        gesture = null;
        return;
      }

      const touch = e.touches[0]!;
      let caughtMidFlight = false;

      if (activeAnimsRef.current.length > 0 && activeTrajectoryRef.current !== null) {
        const rawTime = activeAnimsRef.current[0]?.currentTime;
        const elapsedMs = typeof rawTime === 'number' ? rawTime : 0;
        const caught = evaluateSpringTrajectory(activeTrajectoryRef.current, elapsedMs);
        progressRef.current = caught.progress;
        velocityRef.current = 0;
        if (caught.progress > 0.001 && caught.progress < 0.999) {
          caughtMidFlight = true;
          morphChromePreparedRef.current = false;
          applyVisualProgress(caught.progress, 'morph');
        }
        cancelActiveAnims();
      }

      const geom = geometryRef.current ?? measureGeometry();
      const travel = geom ? computeSheetTravelDistance(geom) : 700;
      if (geom) {
        geometryRef.current = geom;
      }

      gesture = {
        source,
        startX: touch.clientX,
        startY: touch.clientY,
        dragOriginY: touch.clientY,
        startProgress: progressRef.current,
        travel,
        caughtMidFlight,
        bypassScrollCheck,
        active: true,
        dragging: false,
      };
    };

    const moveTouch = (e: TouchEvent) => {
      if (!gesture?.active || e.touches.length !== 1) return;
      const touch = e.touches[0]!;
      const dx = touch.clientX - gesture.startX;
      const dy = touch.clientY - gesture.startY;

      if (!gesture.dragging) {
        if (gesture.caughtMidFlight) {
          if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 8) {
            gesture.active = false;
            return;
          }
          if (Math.abs(dy) <= 6) return;
        } else if (gesture.source === 'mini') {
          if (dy > 0 || Math.abs(dx) > Math.abs(dy)) {
            if (Math.hypot(dx, dy) > 8) {
              gesture.active = false;
            }
            return;
          }
          if (dy >= -8) return;
        } else {
          if (
            dy < 0 ||
            Math.abs(dx) > dy ||
            (!gesture.bypassScrollCheck && isSheetScrolledDown())
          ) {
            if (Math.hypot(dx, dy) > 8) {
              gesture.active = false;
            }
            return;
          }
          if (dy <= 8) return;
        }

        cancelActiveAnims();
        acquireAnimLock();
        setScrollLockedForDrag(true);
        const freshGeom = geometryRef.current ?? measureGeometry();
        if (freshGeom) {
          geometryRef.current = freshGeom;
          gesture.travel = computeSheetTravelDistance(freshGeom);
        }
        gesture.dragging = true;
        gesture.dragOriginY = touch.clientY;
        isDraggingRef.current = true;
        velocityTrackerRef.current.reset();
        velocityTrackerRef.current.push(gesture.startProgress, performance.now());
      }

      if (e.cancelable) {
        e.preventDefault();
      }
      const nextP = clamp01(
        gesture.startProgress - (touch.clientY - gesture.dragOriginY) / gesture.travel
      );
      velocityTrackerRef.current.push(nextP, performance.now());
      scheduleDragRender(nextP);
    };

    const endTouch = (e: TouchEvent) => {
      const current = gesture;
      gesture = null;
      setScrollLockedForDrag(false);
      if (dragRafRef.current !== null) {
        cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }

      if (!current) {
        pendingDragProgressRef.current = null;
        return;
      }

      if (!current.dragging) {
        pendingDragProgressRef.current = null;
        if (current.caughtMidFlight) {
          const resumeTarget: 0 | 1 = openRef.current ? 1 : 0;
          targetRef.current = resumeTarget;
          startSpring(resumeTarget, 0);
        }
        return;
      }

      const changedTouch = e.changedTouches[0];
      const finalP = changedTouch
        ? clamp01(
            current.startProgress - (changedTouch.clientY - current.dragOriginY) / current.travel
          )
        : clamp01(pendingDragProgressRef.current ?? progressRef.current);
      pendingDragProgressRef.current = null;
      isDraggingRef.current = false;
      progressRef.current = finalP;

      if (current.source === 'mini') {
        suppressMiniClickUntilRef.current = Date.now() + 400;
      }

      const releaseVelocity =
        e.type === 'touchend' ? velocityTrackerRef.current.getVelocity(performance.now()) : 0;
      const intent = current.source === 'mini' ? 'expand' : 'shrink';
      const nextTarget: 0 | 1 =
        e.type === 'touchend'
          ? decideSheetTarget(finalP, releaseVelocity, intent)
          : openRef.current
            ? 1
            : 0;

      targetRef.current = nextTarget;
      startSpring(nextTarget, releaseVelocity);

      if (nextTarget === 1 && !openRef.current) {
        onExpandRef.current();
      } else if (nextTarget === 0 && openRef.current) {
        onMinimizeRef.current();
      }
    };

    const onMiniTouchStart = (e: TouchEvent) => beginTouch(e, 'mini');
    const onSheetTouchStart = (e: TouchEvent) => beginTouch(e, 'sheet');

    miniEl.addEventListener('touchstart', onMiniTouchStart, { passive: true });
    miniEl.addEventListener('touchmove', moveTouch, { passive: false });
    miniEl.addEventListener('touchend', endTouch, { passive: true });
    miniEl.addEventListener('touchcancel', endTouch, { passive: true });

    sheetEl.addEventListener('touchstart', onSheetTouchStart, { passive: true });
    sheetEl.addEventListener('touchmove', moveTouch, { passive: false });
    sheetEl.addEventListener('touchend', endTouch, { passive: true });
    sheetEl.addEventListener('touchcancel', endTouch, { passive: true });

    return () => {
      setScrollLockedForDrag(false);
      if (dragRafRef.current !== null) {
        cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }
      pendingDragProgressRef.current = null;
      miniEl.removeEventListener('touchstart', onMiniTouchStart);
      miniEl.removeEventListener('touchmove', moveTouch);
      miniEl.removeEventListener('touchend', endTouch);
      miniEl.removeEventListener('touchcancel', endTouch);

      sheetEl.removeEventListener('touchstart', onSheetTouchStart);
      sheetEl.removeEventListener('touchmove', moveTouch);
      sheetEl.removeEventListener('touchend', endTouch);
      sheetEl.removeEventListener('touchcancel', endTouch);
    };
  }, [
    acquireAnimLock,
    applyVisualProgress,
    cancelActiveAnims,
    measureGeometry,
    miniBarRef,
    startSpring,
    suppressMiniClickUntilRef,
  ]);

  const handleAnimatedClose = useCallback(() => {
    if (isClosingRef.current) return;
    isClosingRef.current = true;
    cancelActiveAnims();

    if (isPlayingRef.current) {
      void togglePlayRef.current();
    }

    const sheetEl = sheetRef.current;
    const scrimEl = scrimRef.current;
    const bottomNavEl = getBottomNavEl();
    if (
      isReducedMotionPreferred() ||
      isDesktopViewport() ||
      !sheetEl ||
      typeof sheetEl.animate !== 'function'
    ) {
      if (bottomNavEl) {
        bottomNavEl.style.transform = '';
        bottomNavEl.style.zIndex = '';
        bottomNavEl.style.pointerEvents = '';
      }
      setDockMorphingMode(false, barRef.current, bottomNavEl);
      setBodySheetActive(false);
      releaseAnimLock();
      onClosePlayerRef.current();
      return;
    }

    acquireAnimLock();
    const flyingEl = flyingCoverRef.current;
    const fullCoverEl = fullCoverRef.current;
    const miniEl = miniBarRef.current;
    const miniBarContainerEl = barRef.current;

    if (flyingEl) flyingEl.style.opacity = '0';
    if (fullCoverEl) fullCoverEl.style.opacity = '1';
    if (miniEl) miniEl.style.opacity = '0';
    if (miniBarContainerEl) miniBarContainerEl.style.opacity = '0';
    if (sheetBgRef.current) sheetBgRef.current.style.opacity = '1';
    if (backdropRef.current) backdropRef.current.style.opacity = '1';

    lastContentOpacityRef.current = '1';
    if (headerRef.current) headerRef.current.style.opacity = '1';
    if (metaRef.current) metaRef.current.style.opacity = '1';
    if (controlsRef.current) controlsRef.current.style.opacity = '1';

    sheetEl.style.pointerEvents = 'none';
    if (scrimEl) {
      scrimEl.style.pointerEvents = 'none';
    }

    const viewportH =
      sheetEl.getBoundingClientRect().height ||
      (typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 800);
    const navH = bottomNavEl
      ? bottomNavEl.offsetHeight || bottomNavEl.getBoundingClientRect().height || 0
      : 0;
    const trajectory = sampleSpringTrajectory(0, 1, 0, CLOSE_EXIT_SPRING_OMEGA);

    const sheetClipEl = sheetClipRef.current;
    const sheetClipFrames: Keyframe[] = [];
    const sheetFrames: Keyframe[] = [];
    const scrimFrames: Keyframe[] = [];
    const bottomNavFrames: Keyframe[] = [];
    for (const sample of trajectory.samples) {
      const visual = computeCloseExitVisualState(sample.progress, viewportH);
      const navY = navH > 0 ? (1 - clamp01(sample.progress)) * navH : 0;
      const clipOffsetY = navH > 0 ? -(navH - navY) : 0;
      const clipTransform = `translate3d(0, ${clipOffsetY.toFixed(2)}px, 0)`;
      const sheetInnerY = sheetClipEl
        ? visual.sheetTranslateY - clipOffsetY
        : visual.sheetTranslateY;
      sheetClipFrames.push({
        offset: sample.offset,
        transform: clipTransform,
      });
      sheetFrames.push({
        offset: sample.offset,
        transform: `translate3d(0, ${sheetInnerY.toFixed(2)}px, 0) scale(${visual.sheetScale.toFixed(4)})`,
        opacity: visual.sheetOpacity,
      });
      scrimFrames.push({
        offset: sample.offset,
        opacity: visual.scrimOpacity,
        transform: clipTransform,
      });
      if (navH > 0) {
        bottomNavFrames.push({
          offset: sample.offset,
          transform: `translate3d(0, ${navY.toFixed(2)}px, 0)`,
        });
      }
    }

    const timing: KeyframeAnimationOptions = {
      duration: Math.max(16, trajectory.durationMs),
      easing: 'linear',
      fill: 'forwards',
    };

    // Pre-seed final hidden base styles before WAAPI takes over so cancelling
    // onfinish cannot flash the sheet back to opacity: 1 for a frame.
    const finalClipTransform =
      navH > 0 ? `translate3d(0, ${(-navH).toFixed(2)}px, 0)` : 'translate3d(0, 0px, 0)';
    if (sheetClipEl) sheetClipEl.style.transform = finalClipTransform;
    sheetEl.style.opacity = '0';
    if (scrimEl) {
      scrimEl.style.opacity = '0';
      scrimEl.style.transform = finalClipTransform;
    }
    if (bottomNavEl) {
      bottomNavEl.style.transform = 'translate3d(0, 0px, 0)';
    }

    const gen = animGenRef.current;
    const sheetAnim = sheetEl.animate(sheetFrames, timing);
    const anims: Animation[] = [sheetAnim];
    if (sheetClipEl) anims.push(sheetClipEl.animate(sheetClipFrames, timing));
    if (scrimEl) anims.push(scrimEl.animate(scrimFrames, timing));
    if (bottomNavEl && bottomNavFrames.length > 0 && typeof bottomNavEl.animate === 'function') {
      anims.push(bottomNavEl.animate(bottomNavFrames, timing));
    }
    activeAnimsRef.current = anims;

    sheetAnim.onfinish = () => {
      if (gen !== animGenRef.current) return;
      if (sheetClipEl) sheetClipEl.style.transform = 'translate3d(0, 0px, 0)';
      sheetEl.style.opacity = '0';
      sheetEl.setAttribute('aria-hidden', 'true');
      if ('inert' in sheetEl) sheetEl.inert = true;
      if (scrimEl) {
        scrimEl.style.opacity = '0';
        scrimEl.style.transform = 'translate3d(0, 0px, 0)';
      }
      if (bottomNavEl) {
        bottomNavEl.style.transform = '';
        bottomNavEl.style.zIndex = '';
        bottomNavEl.style.pointerEvents = '';
      }
      setDockMorphingMode(false, miniBarContainerEl, bottomNavEl);
      cancelActiveAnims();
      setBodySheetActive(false);
      releaseAnimLock();
      onClosePlayerRef.current();
    };
  }, [acquireAnimLock, barRef, cancelActiveAnims, miniBarRef, releaseAnimLock, setBodySheetActive]);

  return {
    scrimRef,
    sheetClipRef,
    sheetRef,
    sheetBgRef,
    backdropRef,
    scrollContainerRef,
    headerRef,
    fullCoverRef,
    metaRef,
    controlsRef,
    flyingCoverRef,
    handleAnimatedClose,
  };
}

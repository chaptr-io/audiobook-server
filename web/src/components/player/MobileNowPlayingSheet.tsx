import {
  AlertCircle,
  Bookmark as BookmarkIcon,
  ChevronDown,
  Download,
  List,
  ListMusic,
  Loader2,
  Lock,
  Minus,
  Moon,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
  Settings,
  SkipBack,
  SkipForward,
  Undo2,
  Unlock,
  Volume2,
  X,
} from 'lucide-react';
import {
  type MutableRefObject,
  memo,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useDownloads } from '../../context/DownloadsContext';
import { usePlayerState } from '../../context/PlayerContext';
import { formatShakeIntensityLabel } from '../../context/player/preferences';
import { isEqActive } from '../../lib/audio-eq';
import type { computeScrubberState, getNextChapterTarget } from '../../lib/chapters';
import { buildCoverUrl } from '../../lib/cover-url';
import { formatClock } from '../../lib/format';
import {
  CLOSE_EXIT_SPRING_OMEGA,
  type CoverRect,
  clamp01,
  computeCloseExitVisualState,
  computeSheetVisualState,
  createVelocityTracker,
  decideSheetTarget,
  EXPAND_SPRING_OMEGA,
  evaluateSpringTrajectory,
  MAX_SHEET_TOP_RADIUS_PX,
  SHRINK_SPRING_OMEGA,
  type SheetMorphGeometry,
  type SpringTrajectory,
  sampleSpringTrajectory,
} from '../../lib/mobile-sheet';
import { isNativeAndroid } from '../../lib/native-bridge';
import { canUserDownload } from '../../lib/permissions';
import { getActiveCustomSleepDurationSec, SLEEP_TIMER_PRESETS } from '../../lib/sleep-timer';
import { useLongPress } from '../../lib/useLongPress';
import { useModalBackHandler } from '../../lib/useModalBackHandler';
import { useScrubberLock, useUndoSeek } from '../../lib/useScrubberGuard';
import {
  formatSignedDb,
  formatVolumeBoostLabel,
  VOLUME_BOOST_PRESETS,
} from '../../lib/volume-boost';
import { BookCover } from '../library/BookCover';
import { AudioEqControl } from './AudioEqControl';
import { CustomSleepTimerForm } from './CustomSleepTimerForm';
import { formatRate } from './PlayerBar';
import { ThumbOnlyScrubber } from './ThumbOnlyScrubber';

export type ActivePlayerModal = 'chapters' | 'bookmarks' | 'queue' | 'settings' | null;

const LONG_SKIP_SEC = 300;
const DESKTOP_MEDIA_QUERY = '(min-width: 768px)';

function isReducedMotionPreferred(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  );
}

function isDesktopViewport(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.(DESKTOP_MEDIA_QUERY).matches;
}

interface MobileNowPlayingSheetProps {
  open: boolean;
  scrubber: ReturnType<typeof computeScrubberState>;
  nextChapterTarget: ReturnType<typeof getNextChapterTarget>;
  hasChapters: boolean;
  hasChaptersOrTracks: boolean;
  chapterHeading: string;
  prevLabel: string;
  nextLabel: string;
  centerLabel: string;
  sleepRemainingSec: number | null;
  dragLockRef: MutableRefObject<boolean>;
  barRef: RefObject<HTMLDivElement | null>;
  miniBarRef: RefObject<HTMLDivElement | null>;
  miniCoverRef: RefObject<HTMLDivElement | null>;
  suppressMiniClickUntilRef: MutableRefObject<number>;
  activeModal: ActivePlayerModal;
  onOpenModal: (modal: Exclude<ActivePlayerModal, null>) => void;
  onExpand: () => void;
  onMinimize: () => void;
  onClosePlayer: () => void;
}

function MobileNowPlayingSheetImpl({
  open,
  scrubber,
  nextChapterTarget,
  hasChapters,
  hasChaptersOrTracks,
  chapterHeading,
  prevLabel,
  nextLabel,
  centerLabel,
  sleepRemainingSec,
  dragLockRef,
  barRef,
  miniBarRef,
  miniCoverRef,
  suppressMiniClickUntilRef,
  activeModal,
  onOpenModal,
  onExpand,
  onMinimize,
  onClosePlayer,
}: MobileNowPlayingSheetProps) {
  const { user } = useAuth();
  const canDownload = canUserDownload(user);
  const player = usePlayerState();
  const downloads = useDownloads();
  const [activePanel, setActivePanel] = useState<'speed' | 'boost' | 'sleep' | null>(null);
  const [downloadDialog, setDownloadDialog] = useState<'cancel' | 'remove' | null>(null);
  const [showHeaderMenu, setShowHeaderMenu] = useState(false);
  const [controlsLocked, setControlsLocked] = useState(false);
  const [unlockHolding, setUnlockHolding] = useState(false);
  const unlockTimeoutRef = useRef<number | null>(null);

  const cancelUnlockHold = useCallback(() => {
    setUnlockHolding(false);
    if (unlockTimeoutRef.current !== null) {
      window.clearTimeout(unlockTimeoutRef.current);
      unlockTimeoutRef.current = null;
    }
  }, []);

  const startUnlockHold = useCallback(() => {
    cancelUnlockHold();
    setUnlockHolding(true);
    unlockTimeoutRef.current = window.setTimeout(() => {
      unlockTimeoutRef.current = null;
      setUnlockHolding(false);
      setControlsLocked(false);
    }, 600);
  }, [cancelUnlockHold]);

  useModalBackHandler(() => setShowHeaderMenu(false), { enabled: showHeaderMenu });
  useModalBackHandler(() => {}, { enabled: controlsLocked, canClose: () => false });

  useEffect(() => {
    if (!open) {
      setShowHeaderMenu(false);
      cancelUnlockHold();
      setControlsLocked(false);
    }
    return () => cancelUnlockHold();
  }, [open, cancelUnlockHold]);
  const [longSkipFeedback, setLongSkipFeedback] = useState<'-5m' | '+5m' | null>(null);

  const longSkipTimerRef = useRef<number | null>(null);
  const scrimRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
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
  const animTimePauseRef = useRef<(() => void) | null>(null);
  const velocityTrackerRef = useRef(createVelocityTracker());

  const [scrubPreviewValue, setScrubPreviewValue] = useState<number | null>(null);
  const { locked: scrubberLocked, toggleLocked: toggleScrubberLocked } = useScrubberLock();
  const {
    undoState: undoSeekState,
    recordSeek: recordUndoSeek,
    undo: handleUndoSeek,
    dismiss: dismissUndoSeek,
  } = useUndoSeek(player.book?.id);

  const openRef = useRef(open);
  openRef.current = open;
  const onExpandRef = useRef(onExpand);
  onExpandRef.current = onExpand;
  const onMinimizeRef = useRef(onMinimize);
  onMinimizeRef.current = onMinimize;
  const onClosePlayerRef = useRef(onClosePlayer);
  onClosePlayerRef.current = onClosePlayer;
  const isPlayingRef = useRef(player.isPlaying);
  isPlayingRef.current = player.isPlaying;
  const togglePlayRef = useRef(player.togglePlay);
  togglePlayRef.current = player.togglePlay;
  const acquireTimeUpdatePauseRef = useRef(player.acquireTimeUpdatePause);
  acquireTimeUpdatePauseRef.current = player.acquireTimeUpdatePause;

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
  }, [dragLockRef]);

  const setBodySheetActive = useCallback((active: boolean) => {
    if (typeof document === 'undefined') return;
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
  }, []);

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
    const miniBarHeight =
      mbr.top > 0 && mbr.top < viewportHeight
        ? viewportHeight - mbr.top
        : mbr.height > 0
          ? mbr.height
          : barRef.current?.getBoundingClientRect().height || 68;
    const miniBarBottomInset =
      mbr.bottom > 0 && mbr.bottom < viewportHeight ? Math.max(0, viewportHeight - mbr.bottom) : 0;

    const miniCover: CoverRect = {
      left: mr.left,
      top: mr.top,
      width: mr.width,
      height: mr.height,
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
      miniBarBottomInset,
      miniCover,
      fullCover,
    };
  }, [barRef, miniBarRef, miniCoverRef]);

  const prepareMorphChrome = useCallback(
    (geometry: SheetMorphGeometry) => {
      if (morphChromePreparedRef.current) return;
      morphChromePreparedRef.current = true;

      const scrimEl = scrimRef.current;
      const sheetEl = sheetRef.current;
      const flyingEl = flyingCoverRef.current;
      const fullCoverEl = fullCoverRef.current;
      const miniCoverEl = miniCoverRef.current;

      if (scrimEl) {
        scrimEl.style.pointerEvents = 'auto';
      }
      if (sheetEl) {
        const radius = `${MAX_SHEET_TOP_RADIUS_PX}px`;
        sheetEl.style.pointerEvents = 'auto';
        sheetEl.style.borderTopLeftRadius = radius;
        sheetEl.style.borderTopRightRadius = radius;
        sheetEl.removeAttribute('aria-hidden');
        if ('inert' in sheetEl) sheetEl.inert = false;
      }
      if (flyingEl) {
        const nextW = `${geometry.fullCover.width}px`;
        const nextH = `${geometry.fullCover.height}px`;
        if (flyingEl.style.width !== nextW) flyingEl.style.width = nextW;
        if (flyingEl.style.height !== nextH) flyingEl.style.height = nextH;
        const initialVisual = computeSheetVisualState(clamp01(progressRef.current), geometry);
        const fc = initialVisual.flyingCover;
        flyingEl.style.transform = `translate3d(${fc.x.toFixed(2)}px, ${fc.y.toFixed(2)}px, 0) scale(${fc.scaleX.toFixed(4)}, ${fc.scaleY.toFixed(4)})`;
        flyingEl.style.opacity = '1';
      }
      if (miniCoverEl) miniCoverEl.style.opacity = '0';
      if (fullCoverEl) fullCoverEl.style.opacity = '0';
    },
    [miniCoverRef]
  );

  const applyVisualProgress = useCallback(
    (p: number, mode: 'morph' | 'settled-closed' | 'settled-open') => {
      const scrimEl = scrimRef.current;
      const sheetEl = sheetRef.current;
      const headerEl = headerRef.current;
      const fullCoverEl = fullCoverRef.current;
      const metaEl = metaRef.current;
      const controlsEl = controlsRef.current;
      const flyingEl = flyingCoverRef.current;
      const miniCoverEl = miniCoverRef.current;

      if (mode === 'settled-closed') {
        progressRef.current = 0;
        morphChromePreparedRef.current = false;
        lastContentOpacityRef.current = '0';
        setBodySheetActive(false);

        if (scrimEl) {
          scrimEl.style.opacity = '0';
          scrimEl.style.pointerEvents = 'none';
        }
        if (sheetEl) {
          sheetEl.style.pointerEvents = 'none';
          sheetEl.style.opacity = '0';
          sheetEl.style.transform = 'translate3d(0, 100%, 0)';
          sheetEl.style.clipPath = '';
          sheetEl.style.borderTopLeftRadius = '0px';
          sheetEl.style.borderTopRightRadius = '0px';
          sheetEl.setAttribute('aria-hidden', 'true');
          if ('inert' in sheetEl) sheetEl.inert = true;
        }
        if (flyingEl) {
          flyingEl.style.opacity = '0';
        }
        if (fullCoverEl) fullCoverEl.style.opacity = '1';
        if (miniCoverEl) miniCoverEl.style.opacity = '1';
        if (headerEl) headerEl.style.opacity = '0';
        if (metaEl) metaEl.style.opacity = '0';
        if (controlsEl) controlsEl.style.opacity = '0';
        return;
      }

      if (mode === 'settled-open') {
        progressRef.current = 1;
        morphChromePreparedRef.current = false;
        lastContentOpacityRef.current = '1';
        setBodySheetActive(true);

        if (scrimEl) {
          scrimEl.style.opacity = '0';
          scrimEl.style.pointerEvents = 'none';
        }
        if (sheetEl) {
          sheetEl.style.pointerEvents = 'auto';
          sheetEl.style.opacity = '1';
          sheetEl.style.transform = 'translate3d(0, 0px, 0)';
          sheetEl.style.clipPath = '';
          sheetEl.style.borderTopLeftRadius = '0px';
          sheetEl.style.borderTopRightRadius = '0px';
          sheetEl.removeAttribute('aria-hidden');
          if ('inert' in sheetEl) sheetEl.inert = false;
        }
        if (flyingEl) {
          flyingEl.style.opacity = '0';
        }
        if (fullCoverEl) fullCoverEl.style.opacity = '1';
        if (miniCoverEl) miniCoverEl.style.opacity = '1';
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

      if (scrimEl) {
        scrimEl.style.opacity = String(state.scrimOpacity);
      }
      if (sheetEl) {
        sheetEl.style.transform = `translate3d(0, ${state.sheetTranslateY.toFixed(2)}px, 0)`;
        sheetEl.style.clipPath =
          state.sheetClipBottom > 0
            ? `inset(0px 0px ${state.sheetClipBottom.toFixed(2)}px 0px)`
            : '';
        sheetEl.style.opacity = String(state.sheetOpacity);
      }
      const contentOpacity = String(state.contentOpacity);
      if (contentOpacity !== lastContentOpacityRef.current) {
        lastContentOpacityRef.current = contentOpacity;
        if (headerEl) headerEl.style.opacity = contentOpacity;
        if (metaEl) metaEl.style.opacity = contentOpacity;
        if (controlsEl) controlsEl.style.opacity = contentOpacity;
      }
      if (flyingEl) {
        const fc = state.flyingCover;
        flyingEl.style.transform = `translate3d(${fc.x.toFixed(2)}px, ${fc.y.toFixed(2)}px, 0) scale(${fc.scaleX.toFixed(4)}, ${fc.scaleY.toFixed(4)})`;
      }
    },
    [measureGeometry, miniCoverRef, prepareMorphChrome, setBodySheetActive]
  );

  const finishSettled = useCallback(
    (target: 0 | 1) => {
      const settledGeometry = geometryRef.current;
      const flyingEl = flyingCoverRef.current;
      const shouldDeferFlyingHide =
        target === 1 &&
        Boolean(settledGeometry && flyingEl && typeof requestAnimationFrame === 'function');

      applyVisualProgress(target, target === 1 ? 'settled-open' : 'settled-closed');
      if (shouldDeferFlyingHide && settledGeometry && flyingEl) {
        // Keep the flying cover painted at the exact final rect for one frame while
        // fullCoverEl renders underneath at opacity: 1 to prevent a 1-frame handoff blink.
        const finalFc = computeSheetVisualState(1, settledGeometry).flyingCover;
        flyingEl.style.transform = `translate3d(${finalFc.x.toFixed(2)}px, ${finalFc.y.toFixed(2)}px, 0) scale(${finalFc.scaleX.toFixed(4)}, ${finalFc.scaleY.toFixed(4)})`;
        flyingEl.style.opacity = '1';
      }
      cancelActiveAnims();
      if (shouldDeferFlyingHide && flyingEl) {
        const settleGen = animGenRef.current;
        requestAnimationFrame(() => {
          if (settleGen !== animGenRef.current) return;
          requestAnimationFrame(() => {
            if (settleGen !== animGenRef.current) return;
            if (flyingCoverRef.current) {
              flyingCoverRef.current.style.opacity = '0';
            }
          });
        });
      }
      velocityRef.current = 0;
      geometryRef.current = null;
      releaseAnimLock();
      if (target === 0) {
        setActivePanel(null);
        setDownloadDialog(null);
        if (scrollContainerRef.current && scrollContainerRef.current.scrollTop > 0) {
          scrollContainerRef.current.scrollTop = 0;
        }
      }
    },
    [applyVisualProgress, cancelActiveAnims, releaseAnimLock]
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

      const scrimFrames: Keyframe[] = [];
      const sheetFrames: Keyframe[] = [];
      const contentFrames: Keyframe[] = [];
      const coverFrames: Keyframe[] = [];

      const hasBottomClip = (geometry.miniBarBottomInset ?? 0) > 0;

      for (const sample of trajectory.samples) {
        const visual = computeSheetVisualState(sample.progress, geometry);
        scrimFrames.push({
          offset: sample.offset,
          opacity: visual.scrimOpacity,
        });
        sheetFrames.push({
          offset: sample.offset,
          transform: `translate3d(0, ${visual.sheetTranslateY.toFixed(2)}px, 0)`,
          ...(hasBottomClip
            ? { clipPath: `inset(0px 0px ${visual.sheetClipBottom.toFixed(2)}px 0px)` }
            : {}),
          opacity: visual.sheetOpacity,
        });
        contentFrames.push({
          offset: sample.offset,
          opacity: visual.contentOpacity,
        });
        coverFrames.push({
          offset: sample.offset,
          transform: `translate3d(${visual.flyingCover.x.toFixed(2)}px, ${visual.flyingCover.y.toFixed(2)}px, 0) scale(${visual.flyingCover.scaleX.toFixed(4)}, ${visual.flyingCover.scaleY.toFixed(4)})`,
        });
      }

      const timing: KeyframeAnimationOptions = {
        duration: trajectory.durationMs,
        easing: 'linear',
        fill: 'forwards',
      };

      const gen = animGenRef.current;
      const anims: Animation[] = [];
      const sheetAnim = sheetEl.animate(sheetFrames, timing);
      anims.push(sheetAnim);

      if (scrimRef.current) anims.push(scrimRef.current.animate(scrimFrames, timing));
      if (headerRef.current) anims.push(headerRef.current.animate(contentFrames, timing));
      if (metaRef.current) anims.push(metaRef.current.animate(contentFrames, timing));
      if (controlsRef.current) anims.push(controlsRef.current.animate(contentFrames, timing));
      if (flyingCoverRef.current) {
        flyingCoverRef.current.style.transform = String(coverFrames[0]?.transform ?? '');
        anims.push(flyingCoverRef.current.animate(coverFrames, timing));
      }

      activeAnimsRef.current = anims;
      activeTrajectoryRef.current = trajectory;

      sheetAnim.onfinish = () => {
        if (gen !== animGenRef.current) return;
        finishSettled(target);
      };
    },
    [acquireAnimLock, cancelActiveAnims, finishSettled, measureGeometry, prepareMorphChrome]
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
      if (longSkipTimerRef.current !== null) {
        window.clearTimeout(longSkipTimerRef.current);
      }
      if (miniBarRef.current) {
        miniBarRef.current.style.opacity = '';
      }
      if (miniCoverRef.current) {
        miniCoverRef.current.style.opacity = '';
      }
      setBodySheetActive(false);
      releaseAnimLock();
    },
    [cancelActiveAnims, miniBarRef, miniCoverRef, releaseAnimLock, setBodySheetActive]
  );

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (activePanel !== null) {
        setActivePanel(null);
      } else if (activeModal === null) {
        onMinimizeRef.current();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [activeModal, activePanel, open]);

  useEffect(() => {
    if (!open) return;
    const el = scrollContainerRef.current;
    if (!el || typeof el.scrollTo !== 'function') return;
    const behavior: ScrollBehavior = isReducedMotionPreferred() ? 'auto' : 'smooth';
    const rafId = requestAnimationFrame(() => {
      if (activePanel !== null) {
        el.scrollTo({ top: el.scrollHeight, behavior });
      } else if (el.scrollTop > 0) {
        el.scrollTo({ top: 0, behavior });
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [activePanel, open]);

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
      if (source === 'sheet' && target?.closest('input, textarea, select')) {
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
      const travel = geom ? Math.max(1, geom.viewportHeight - geom.miniBarHeight) : 700;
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
          gesture.travel = Math.max(1, freshGeom.viewportHeight - freshGeom.miniBarHeight);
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

  useModalBackHandler(() => setDownloadDialog(null), { enabled: downloadDialog !== null });

  useEffect(
    () => () => {
      if (longSkipTimerRef.current !== null) {
        window.clearTimeout(longSkipTimerRef.current);
      }
    },
    []
  );

  const handleAnimatedClose = useCallback(() => {
    if (isClosingRef.current) return;
    isClosingRef.current = true;
    cancelActiveAnims();

    if (isPlayingRef.current) {
      void togglePlayRef.current();
    }

    const sheetEl = sheetRef.current;
    const scrimEl = scrimRef.current;
    if (
      isReducedMotionPreferred() ||
      isDesktopViewport() ||
      !sheetEl ||
      typeof sheetEl.animate !== 'function'
    ) {
      setBodySheetActive(false);
      releaseAnimLock();
      onClosePlayerRef.current();
      return;
    }

    acquireAnimLock();
    const flyingEl = flyingCoverRef.current;
    const fullCoverEl = fullCoverRef.current;
    const miniEl = miniBarRef.current;

    if (flyingEl) flyingEl.style.opacity = '0';
    if (fullCoverEl) fullCoverEl.style.opacity = '1';
    if (miniEl) miniEl.style.opacity = '0';

    lastContentOpacityRef.current = '1';
    if (headerRef.current) headerRef.current.style.opacity = '1';
    if (metaRef.current) metaRef.current.style.opacity = '1';
    if (controlsRef.current) controlsRef.current.style.opacity = '1';

    const radius = `${MAX_SHEET_TOP_RADIUS_PX}px`;
    sheetEl.style.pointerEvents = 'none';
    sheetEl.style.borderTopLeftRadius = radius;
    sheetEl.style.borderTopRightRadius = radius;
    if (scrimEl) {
      scrimEl.style.pointerEvents = 'none';
    }

    const viewportH =
      sheetEl.getBoundingClientRect().height ||
      (typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 800);
    const trajectory = sampleSpringTrajectory(0, 1, 0, CLOSE_EXIT_SPRING_OMEGA);

    const sheetFrames: Keyframe[] = [];
    const scrimFrames: Keyframe[] = [];
    for (const sample of trajectory.samples) {
      const visual = computeCloseExitVisualState(sample.progress, viewportH);
      sheetFrames.push({
        offset: sample.offset,
        transform: `translate3d(0, ${visual.sheetTranslateY.toFixed(2)}px, 0) scale(${visual.sheetScale.toFixed(4)})`,
        opacity: visual.sheetOpacity,
      });
      scrimFrames.push({
        offset: sample.offset,
        opacity: visual.scrimOpacity,
      });
    }

    const timing: KeyframeAnimationOptions = {
      duration: Math.max(16, trajectory.durationMs),
      easing: 'linear',
      fill: 'forwards',
    };

    const gen = animGenRef.current;
    const sheetAnim = sheetEl.animate(sheetFrames, timing);
    const anims: Animation[] = [sheetAnim];
    if (scrimEl) anims.push(scrimEl.animate(scrimFrames, timing));
    activeAnimsRef.current = anims;

    sheetAnim.onfinish = () => {
      if (gen !== animGenRef.current) return;
      sheetEl.style.opacity = '0';
      sheetEl.setAttribute('aria-hidden', 'true');
      if ('inert' in sheetEl) sheetEl.inert = true;
      if (scrimEl) scrimEl.style.opacity = '0';
      cancelActiveAnims();
      setBodySheetActive(false);
      releaseAnimLock();
      onClosePlayerRef.current();
    };
  }, [acquireAnimLock, cancelActiveAnims, miniBarRef, releaseAnimLock, setBodySheetActive]);

  const triggerLongSkip = useCallback(
    (deltaSec: number) => {
      player.skip(deltaSec);
      setLongSkipFeedback(deltaSec < 0 ? '-5m' : '+5m');
      if (longSkipTimerRef.current !== null) {
        window.clearTimeout(longSkipTimerRef.current);
      }
      longSkipTimerRef.current = window.setTimeout(() => {
        longSkipTimerRef.current = null;
        setLongSkipFeedback(null);
      }, 1200);
    },
    [player]
  );

  const rewindLongPress = useLongPress({
    enabled: true,
    allowMouse: true,
    ignoreButtons: false,
    onLongPress: () => triggerLongSkip(-LONG_SKIP_SEC),
  });

  const forwardLongPress = useLongPress({
    enabled: true,
    allowMouse: true,
    ignoreButtons: false,
    onLongPress: () => triggerLongSkip(LONG_SKIP_SEC),
  });

  const book = player.book;
  const currentTrack = player.currentTrack;
  if (!book || !currentTrack) return null;

  const dl = downloads.getDownload(book.id);
  const dlPct =
    dl && dl.totalBytes > 0
      ? Math.min(100, Math.round((dl.bytesDownloaded / dl.totalBytes) * 100))
      : 0;

  const togglePanel = (panel: 'speed' | 'boost' | 'sleep') => {
    setActivePanel((prev) => (prev === panel ? null : panel));
  };

  const ambientCoverSrc = buildCoverUrl(book.coverUrl, {
    version: player.coverVersion,
    size: 'thumb',
  });
  const viewportH =
    typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 800;
  const coverMaxWidthPx = Math.max(180, Math.min(340, Math.round(viewportH * 0.42)));
  const overallRemainingSec = Math.max(0, scrubber.overallDuration - scrubber.overallTime);
  const soundActive = player.volumeBoostDb > 0 || isEqActive(player.eqPreset, player.eqBands);

  return (
    <>
      <div
        ref={scrimRef}
        aria-hidden="true"
        className="fixed inset-0 z-[44] bg-black/65 md:hidden"
        style={{
          willChange: 'opacity',
          touchAction: 'none',
        }}
      />

      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-label="Now playing"
        className="fixed inset-0 z-[45] flex flex-col overflow-hidden overscroll-contain bg-stone-950 shadow-[0_-12px_32px_rgba(0,0,0,0.65)] md:hidden"
        style={{
          paddingTop: 'var(--safe-inset-top)',
          paddingBottom: 'var(--safe-inset-bottom)',
          willChange: 'transform, opacity',
          contain: 'layout paint',
        }}
      >
        {ambientCoverSrc && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
            <img
              src={ambientCoverSrc}
              alt=""
              className="absolute left-1/2 top-1/2 h-1/4 w-1/4 -translate-x-1/2 -translate-y-1/2 scale-[5] object-cover opacity-35 blur-lg saturate-150"
            />
            <div className="absolute inset-0 bg-gradient-to-b from-stone-950/40 via-stone-950/80 to-stone-950" />
          </div>
        )}

        {/* Drag handle & Header */}
        <div ref={headerRef} className="relative z-30 shrink-0 touch-none select-none">
          <div className="flex justify-center pt-2">
            <span aria-hidden="true" className="h-1 w-10 rounded-full bg-white/25" />
          </div>

          <div className="flex items-center justify-between px-4 pt-2">
            <button
              type="button"
              onClick={onMinimize}
              aria-label="Minimize player"
              className="rounded-xl p-2 text-stone-300 transition-colors hover:bg-white/10 hover:text-stone-100"
            >
              <ChevronDown className="h-5 w-5" />
            </button>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setShowHeaderMenu(false);
                  setActivePanel(null);
                  setControlsLocked(true);
                }}
                aria-label="Lock controls"
                title="Lock controls"
                className="rounded-xl p-2 text-stone-300 transition-colors hover:bg-white/10 hover:text-stone-100"
              >
                <Lock className="h-5 w-5" />
              </button>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowHeaderMenu((prev) => !prev)}
                  aria-label="Player menu"
                  aria-expanded={showHeaderMenu}
                  aria-haspopup="menu"
                  className="relative rounded-xl p-2 text-stone-300 transition-colors hover:bg-white/10 hover:text-stone-100"
                >
                  <MoreHorizontal className="h-5 w-5" />
                </button>

                {showHeaderMenu && (
                  <>
                    <div
                      aria-hidden="true"
                      onClick={() => setShowHeaderMenu(false)}
                      className="fixed inset-0 z-30"
                    />
                    <div
                      role="menu"
                      className="absolute right-0 top-full z-40 mt-1.5 w-52 overflow-hidden rounded-xl border border-stone-800 bg-stone-900/95 py-1 shadow-2xl backdrop-blur-md"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setShowHeaderMenu(false);
                          onOpenModal('settings');
                        }}
                        className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm text-stone-100 transition hover:bg-stone-800"
                      >
                        <Settings className="h-4 w-4 text-stone-400" />
                        Player settings
                      </button>
                      <div className="my-1 border-t border-stone-800" />
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setShowHeaderMenu(false);
                          handleAnimatedClose();
                        }}
                        className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm text-rose-400 transition hover:bg-stone-800"
                      >
                        <X className="h-4 w-4" />
                        Close player
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="min-w-0 px-4 pb-2 pt-0.5 text-center">
            {(() => {
              const isDownloading =
                dl?.status === 'downloading' || dl?.status === 'queued' || dl?.status === 'saving';
              const isDownloaded = dl?.status === 'downloaded' || !downloads.isOnline;
              const isFailed = dl?.status === 'failed';
              const canStartDownload =
                canDownload && downloads.isOnline && !book.missingAt && book.tracks.length > 0;
              const chipClickable = isDownloading
                ? true
                : isDownloaded
                  ? downloads.isOnline && dl?.status === 'downloaded'
                  : canStartDownload;
              const chipLabel = isDownloading
                ? dl?.status === 'queued'
                  ? 'SAVING ...'
                  : dl?.status === 'saving'
                    ? 'SAVING ...'
                    : `SAVING ${dlPct}%`
                : isFailed
                  ? canStartDownload
                    ? 'DOWNLOAD FAILED · RETRY'
                    : 'DOWNLOAD FAILED'
                  : !downloads.isOnline
                    ? 'PLAYING LOCALLY · OFFLINE'
                    : player.playbackSource === 'local' || dl?.status === 'downloaded'
                      ? 'PLAYING LOCALLY'
                      : canStartDownload
                        ? 'STREAMING · SAVE'
                        : 'STREAMING';
              const handleChipClick = () => {
                if (isDownloading) {
                  setDownloadDialog('cancel');
                } else if (isDownloaded) {
                  if (downloads.isOnline && dl?.status === 'downloaded') {
                    setDownloadDialog('remove');
                  }
                } else if (canStartDownload) {
                  void downloads.downloadBook(book.id);
                }
              };
              return (
                <div className="mb-1 flex items-center justify-center">
                  <button
                    type="button"
                    disabled={!chipClickable}
                    onClick={handleChipClick}
                    aria-label="Offline download"
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-semibold tracking-wider transition disabled:cursor-default ${
                      isFailed
                        ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                        : isDownloading
                          ? 'border-amber-500/45 bg-amber-500/15 text-amber-300'
                          : 'border-white/15 bg-stone-900/70 text-stone-300/90 hover:bg-stone-800/80 disabled:hover:bg-stone-900/70'
                    }`}
                  >
                    {isDownloading ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : isFailed ? (
                      <AlertCircle className="h-3 w-3" />
                    ) : (
                      <Download className="h-3 w-3 text-stone-400" />
                    )}
                    <span>{chipLabel}</span>
                  </button>
                </div>
              );
            })()}
            {scrubber.mode === 'chapter' ? (
              <p className="font-mono text-[11px] tabular-nums text-stone-400">
                Book {formatClock(scrubber.overallTime)} / {formatClock(scrubber.overallDuration)} ·{' '}
                {formatClock(overallRemainingSec)} left
              </p>
            ) : scrubber.overallDuration > 0 ? (
              <p className="font-mono text-[11px] tabular-nums text-stone-400">
                {formatClock(overallRemainingSec)} left
              </p>
            ) : null}
          </div>
        </div>

        {/* Scrollable main content */}
        <div
          ref={scrollContainerRef}
          className="no-scrollbar relative z-10 flex min-h-0 flex-1 flex-col justify-between overflow-y-auto overscroll-y-contain"
        >
          {/* Artwork & Metadata */}
          <div className="flex w-full min-w-0 flex-1 touch-none select-none flex-col items-center justify-center gap-4 px-5 py-2">
            <div
              ref={fullCoverRef}
              className="relative aspect-square w-[86%] shrink-0 overflow-hidden rounded-[18px] bg-stone-900 shadow-[0_24px_60px_rgba(0,0,0,0.75)] after:pointer-events-none after:absolute after:inset-0 after:rounded-[18px] after:border after:border-white/10"
              style={{ maxWidth: `${coverMaxWidthPx}px` }}
            >
              {player.isPreviewOnly ? (
                <div className="block h-full w-full">
                  <BookCover
                    title={book.title}
                    author={book.author}
                    coverUrl={book.coverUrl}
                    coverVersion={player.coverVersion}
                    priority
                    decoding="sync"
                  />
                </div>
              ) : (
                <Link
                  to={`/books/${book.id}`}
                  replace
                  aria-label={`View ${book.title} details`}
                  className="block h-full w-full transition hover:opacity-95"
                >
                  <BookCover
                    title={book.title}
                    author={book.author}
                    coverUrl={book.coverUrl}
                    coverVersion={player.coverVersion}
                    priority
                    decoding="sync"
                  />
                </Link>
              )}
            </div>

            <div ref={metaRef} className="w-full max-w-sm text-center">
              {player.isPreviewOnly ? (
                <div className="block max-w-full text-center">
                  <h2 className="line-clamp-2 text-xl font-bold tracking-tight text-stone-50">
                    {book.title}
                  </h2>
                  {book.author && (
                    <p className="mt-0.5 truncate text-sm text-stone-300/85">{book.author}</p>
                  )}
                </div>
              ) : (
                <Link
                  to={`/books/${book.id}`}
                  replace
                  className="block max-w-full text-center transition hover:opacity-90"
                >
                  <h2 className="line-clamp-2 text-xl font-bold tracking-tight text-stone-50">
                    {book.title}
                  </h2>
                  {book.author && (
                    <p className="mt-0.5 truncate text-sm text-stone-300/85">{book.author}</p>
                  )}
                </Link>
              )}
            </div>
          </div>

          {/* Scrubber & Transport */}
          <div ref={controlsRef} className="shrink-0">
            <div className="px-5 pb-2">
              {/* Chapter navigation row above progress bar */}
              <div
                className={`mb-6 flex items-center gap-2 ${
                  hasChapters && player.showChapterSkipButtons
                    ? 'justify-between'
                    : 'justify-center'
                }`}
              >
                {hasChapters ? (
                  <>
                    {player.showChapterSkipButtons && (
                      <button
                        type="button"
                        onClick={() => void player.prevChapter()}
                        title={prevLabel}
                        aria-label={prevLabel}
                        className="-ml-2.5 inline-flex shrink-0 rounded-xl p-2.5 text-stone-300 transition hover:bg-white/10 hover:text-stone-100"
                      >
                        <SkipBack className="h-5 w-5" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => onOpenModal('chapters')}
                      title={`Open ${chapterHeading.toLowerCase()} list`}
                      className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-lg border border-white/10 bg-white/8 px-3 py-1 text-xs text-stone-200 transition hover:bg-white/15 hover:text-amber-300"
                    >
                      <span className="truncate font-medium">{centerLabel}</span>
                      {scrubber.mode === 'chapter' && (
                        <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-px text-[10px] font-semibold text-amber-300">
                          Ch
                        </span>
                      )}
                    </button>

                    {player.showChapterSkipButtons && (
                      <button
                        type="button"
                        onClick={() => void player.nextChapter()}
                        disabled={nextChapterTarget === null}
                        title={nextLabel}
                        aria-label={nextLabel}
                        className="-mr-2.5 inline-flex shrink-0 rounded-xl p-2.5 text-stone-300 transition hover:bg-white/10 hover:text-stone-100 disabled:opacity-30"
                      >
                        <SkipForward className="h-5 w-5" />
                      </button>
                    )}
                  </>
                ) : (
                  <div className="flex w-full justify-center">
                    <span className="max-w-full truncate text-xs text-stone-300/80">
                      {centerLabel}
                    </span>
                  </div>
                )}
              </div>

              {player.bookmarkReturnPosition &&
                player.book &&
                player.bookmarkReturnPosition.bookId === player.book.id && (
                  <div
                    role="status"
                    className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-950/55 px-3 py-2 text-xs text-amber-100"
                  >
                    <button
                      type="button"
                      onClick={() => void player.returnFromBookmark()}
                      className="inline-flex min-w-0 items-center gap-1.5 rounded-lg bg-amber-500 px-2.5 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 active:scale-[0.98]"
                    >
                      <Undo2 className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate font-mono tabular-nums">
                        Return to {formatClock(player.bookmarkReturnPosition.overallTimeSec)}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void player.stayAtBookmarkPosition()}
                      className="shrink-0 rounded-lg border border-amber-500/35 bg-stone-950/50 px-2.5 py-1.5 text-xs font-medium text-amber-200 transition hover:bg-amber-500/15 active:scale-[0.98]"
                    >
                      Stay here
                    </button>
                  </div>
                )}

              {undoSeekState && (
                <div className="mb-2 flex items-center justify-center">
                  <div className="inline-flex items-center gap-2 rounded-full border border-amber-500/35 bg-stone-900/95 px-3 py-1 text-xs text-stone-200 shadow-lg">
                    <span className="font-mono tabular-nums text-stone-300">
                      Jumped from {formatClock(undoSeekState.previousOverallSec)}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleUndoSeek(player.seekOverall)}
                      className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2.5 py-0.5 font-semibold text-amber-300 transition hover:bg-amber-500/30"
                    >
                      <Undo2 className="h-3 w-3" />
                      Undo
                    </button>
                    <button
                      type="button"
                      onClick={dismissUndoSeek}
                      aria-label="Dismiss undo seek"
                      className="text-stone-400 transition hover:text-stone-200"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}

              <div className="flex w-full items-center gap-2 py-1.5">
                <div className="relative min-w-0 flex-1">
                  {scrubber.chapterTicks.length > 0 && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 top-full -mt-0.5 h-1.5 overflow-hidden"
                    >
                      {scrubber.chapterTicks.map((tick) => (
                        <span
                          key={tick.id}
                          style={{ left: `${tick.pct}%` }}
                          className="absolute top-0 h-1.5 w-px bg-stone-600/70"
                        />
                      ))}
                    </div>
                  )}

                  <ThumbOnlyScrubber
                    id="mobile-player-scrubber"
                    value={Math.min(scrubber.value, scrubber.max || 1)}
                    max={scrubber.max || 1}
                    step={0.5}
                    locked={scrubberLocked}
                    ariaLabel={
                      scrubber.mode === 'chapter'
                        ? 'Seek within current chapter'
                        : 'Seek within audiobook'
                    }
                    ariaValueText={formatClock(scrubPreviewValue ?? scrubber.value)}
                    onPreviewChange={setScrubPreviewValue}
                    onCommit={(sliderVal) => {
                      const prevOverall = scrubber.toTargetOverallSec(scrubber.value);
                      const targetOverall = scrubber.toTargetOverallSec(sliderVal);
                      recordUndoSeek(prevOverall, targetOverall);
                      player.seekOverall(targetOverall);
                    }}
                  />
                </div>
                <button
                  type="button"
                  onClick={toggleScrubberLocked}
                  aria-label={scrubberLocked ? 'Unlock scrubber' : 'Lock scrubber'}
                  aria-pressed={scrubberLocked}
                  title={scrubberLocked ? 'Scrubber locked (tap to unlock)' : 'Lock scrubber'}
                  className={`shrink-0 rounded-lg p-1.5 transition ${
                    scrubberLocked
                      ? 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'
                      : 'text-stone-500 hover:bg-stone-800/80 hover:text-stone-300'
                  }`}
                >
                  {scrubberLocked ? <Lock className="h-4 w-4" /> : <Unlock className="h-4 w-4" />}
                </button>
              </div>

              <div className="mt-1 flex items-center justify-between font-mono text-xs tabular-nums text-stone-400">
                <span>{formatClock(scrubPreviewValue ?? scrubber.value)}</span>
                <span>
                  -
                  {formatClock(
                    Math.max(0, (scrubber.max || 0) - (scrubPreviewValue ?? scrubber.value))
                  )}
                </span>
              </div>
            </div>

            {player.playbackError && (
              <div
                role="alert"
                className="mx-4 mb-2 flex items-center justify-between gap-2 rounded-xl border border-rose-500/35 bg-rose-950/80 px-3 py-2 text-xs text-rose-100"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
                  <span className="line-clamp-2">{player.playbackError}</span>
                </div>
                <button
                  type="button"
                  onClick={player.clearPlaybackError}
                  aria-label="Dismiss playback error"
                  className="shrink-0 rounded-lg p-1 text-rose-300 transition hover:bg-rose-900/60 hover:text-rose-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* Primary transport controls */}
            <div
              className={`flex items-center justify-center gap-6 px-4 pt-2 ${
                activePanel === null ? 'pb-8' : 'pb-4'
              }`}
            >
              <button
                type="button"
                {...rewindLongPress}
                onClick={() => player.skip(-player.rewindSec)}
                title={`Back ${player.rewindSec} seconds (hold for 5 min)`}
                aria-label={`Rewind ${player.rewindSec} seconds, hold for 5 minutes`}
                className="flex select-none items-center gap-1 rounded-xl px-2.5 py-2 text-xs font-medium text-stone-200 transition hover:bg-stone-900 hover:text-stone-100"
              >
                <RotateCcw className="h-5 w-5" />
                <span className="font-mono text-xs">{player.rewindSec}</span>
              </button>

              <div className="relative flex items-center justify-center">
                {longSkipFeedback && (
                  <span
                    aria-live="polite"
                    className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 -translate-x-1/2 whitespace-nowrap rounded-full border border-amber-500/40 bg-stone-900/95 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-amber-300 shadow-lg"
                  >
                    {longSkipFeedback}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => void player.togglePlay()}
                  aria-label={player.isPlaying ? 'Pause' : 'Play'}
                  className="flex h-14 w-14 items-center justify-center rounded-full bg-amber-500 text-stone-950 shadow-lg shadow-amber-500/20 transition hover:bg-amber-400 active:scale-95"
                >
                  {player.isBuffering ? (
                    <Loader2 className="h-6 w-6 animate-spin" />
                  ) : player.isPlaying ? (
                    <Pause className="h-6 w-6 fill-current" />
                  ) : (
                    <Play className="ml-0.5 h-6 w-6 fill-current" />
                  )}
                </button>
              </div>

              <button
                type="button"
                {...forwardLongPress}
                onClick={() => player.skip(player.forwardSec)}
                title={`Forward ${player.forwardSec} seconds (hold for 5 min)`}
                aria-label={`Fast forward ${player.forwardSec} seconds, hold for 5 minutes`}
                className="flex select-none items-center gap-1 rounded-xl px-2.5 py-2 text-xs font-medium text-stone-200 transition hover:bg-stone-900 hover:text-stone-100"
              >
                <RotateCw className="h-5 w-5" />
                <span className="font-mono text-xs">{player.forwardSec}</span>
              </button>
            </div>

            {/* Inline Speed / Sleep drawer */}
            {activePanel === 'speed' && (
              <div className="mx-4 mb-2 rounded-2xl border border-stone-800 bg-stone-900 p-3">
                <div className="mb-2.5 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={player.playbackRate <= 0.5}
                    onClick={() => player.setPlaybackRate(player.playbackRate - 0.025)}
                    aria-label="Decrease playback speed by 0.025x"
                    className="flex h-9 w-9 items-center justify-center rounded-lg border border-stone-700 bg-stone-950 text-stone-200 transition hover:border-amber-500/50 hover:text-amber-300 disabled:opacity-40"
                  >
                    <Minus className="h-4 w-4" />
                  </button>
                  <div className="text-center">
                    <p className="font-mono text-base font-bold tabular-nums text-amber-300">
                      {formatRate(player.playbackRate)}
                    </p>
                    <p className="text-[10px] text-stone-500">0.025x steps</p>
                  </div>
                  <button
                    type="button"
                    disabled={player.playbackRate >= 3}
                    onClick={() => player.setPlaybackRate(player.playbackRate + 0.025)}
                    aria-label="Increase playback speed by 0.025x"
                    className="flex h-9 w-9 items-center justify-center rounded-lg border border-stone-700 bg-stone-950 text-stone-200 transition hover:border-amber-500/50 hover:text-amber-300 disabled:opacity-40"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
                <input
                  id="mobile-player-playback-rate"
                  name="mobilePlaybackRate"
                  type="range"
                  min={0.5}
                  max={3}
                  step={0.025}
                  value={player.playbackRate}
                  onChange={(e) => player.setPlaybackRate(Number.parseFloat(e.target.value))}
                  aria-label="Playback speed slider"
                  className="audio-range my-1 block w-full"
                  style={{
                    background: `linear-gradient(to right, #f59e0b ${((player.playbackRate - 0.5) / 2.5) * 100}%, #292524 ${((player.playbackRate - 0.5) / 2.5) * 100}%)`,
                    height: '5px',
                    borderRadius: '9999px',
                  }}
                />
                {player.hasBookRateOverride && (
                  <div className="mt-2 flex items-center justify-between gap-2 border-t border-stone-800/80 pt-2 text-[11px]">
                    <span className="text-amber-300/90">Book override</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={player.applyCurrentRateAsDefault}
                        className="rounded-md bg-stone-800 px-2 py-0.5 text-stone-200 transition hover:bg-stone-700"
                      >
                        Set as default
                      </button>
                      <button
                        type="button"
                        onClick={player.resetBookRateToDefault}
                        className="rounded-md bg-stone-800 px-2 py-0.5 text-stone-300 transition hover:bg-stone-700"
                      >
                        Reset ({formatRate(player.defaultPlaybackRate)})
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {activePanel === 'boost' && (
              <div className="mx-4 mb-2 space-y-3 rounded-2xl border border-stone-800 bg-stone-900 p-3">
                <div className="space-y-2 border-b border-stone-800 pb-2.5">
                  <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-medium text-stone-200">Auto-normalize</div>
                      <div className="text-[11px] text-stone-400">
                        {player.book?.loudness
                          ? `Levels book to -16 LUFS (${formatSignedDb(player.autoNormalizeGainDb)})`
                          : 'Not yet analyzed for this book'}
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      name="mobile-auto-normalize"
                      checked={player.autoNormalizeEnabled}
                      onChange={(e) => player.setAutoNormalizeEnabled(e.target.checked)}
                      className="h-4 w-4 accent-amber-500"
                    />
                  </label>
                  <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-medium text-stone-200">Dynamic range compression</div>
                      <div className="text-[11px] text-stone-400">
                        Evens out whispers &amp; loud moments
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      name="mobile-drc"
                      checked={player.drcEnabled}
                      onChange={(e) => player.setDrcEnabled(e.target.checked)}
                      className="h-4 w-4 accent-amber-500"
                    />
                  </label>
                  {(player.hasBookAutoNormalizeOverride || player.hasBookDrcOverride) && (
                    <div className="flex items-center justify-between gap-2 pt-1 text-[11px]">
                      <span className="text-amber-300/90">Book override</span>
                      <button
                        type="button"
                        onClick={() => {
                          if (player.hasBookAutoNormalizeOverride) {
                            player.resetBookAutoNormalizeToDefault();
                          }
                          if (player.hasBookDrcOverride) {
                            player.resetBookDrcToDefault();
                          }
                        }}
                        className="text-stone-400 transition hover:text-stone-200"
                      >
                        Reset to default
                      </button>
                    </div>
                  )}
                </div>
                <div>
                  <div className="mb-2.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Volume2 className="h-3.5 w-3.5 text-amber-400" />
                      <span className="text-xs font-medium text-stone-200">Volume boost</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold tabular-nums text-amber-300">
                        {formatVolumeBoostLabel(player.volumeBoostDb)}
                      </span>
                      {player.volumeBoostDb > 0 && (
                        <button
                          type="button"
                          onClick={() => player.setVolumeBoostDb(0)}
                          className="rounded-md bg-stone-800 px-2 py-0.5 text-[11px] font-medium text-stone-300 transition hover:bg-stone-700 hover:text-stone-100"
                        >
                          Reset
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-5 gap-1.5">
                    {VOLUME_BOOST_PRESETS.map((preset) => {
                      const isSelected = player.volumeBoostDb === preset.db;
                      return (
                        <button
                          key={preset.db}
                          type="button"
                          onClick={() => player.setVolumeBoostDb(preset.db)}
                          className={`flex flex-col items-center justify-center rounded-lg px-1.5 py-2 transition ${
                            isSelected
                              ? 'bg-amber-500 font-semibold text-stone-950'
                              : 'bg-stone-950 text-stone-300 hover:bg-stone-800'
                          }`}
                        >
                          <span className="font-mono text-xs tabular-nums leading-tight">
                            {preset.db === 0 ? 'Off' : `+${preset.db}`}
                          </span>
                          <span
                            className={`mt-0.5 text-[10px] leading-tight ${
                              isSelected ? 'text-stone-950/80' : 'text-stone-500'
                            }`}
                          >
                            {preset.db === 0 ? '0 dB' : preset.shortLabel}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  {player.hasBookBoostOverride && (
                    <div className="mt-2 flex items-center justify-between gap-2 border-t border-stone-800/80 pt-2 text-[11px]">
                      <span className="text-amber-300/90">Book override</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={player.applyCurrentBoostAsDefault}
                          className="rounded-md bg-stone-800 px-2 py-0.5 text-stone-200 transition hover:bg-stone-700"
                        >
                          Set as default
                        </button>
                        <button
                          type="button"
                          onClick={player.resetBookBoostToDefault}
                          className="rounded-md bg-stone-800 px-2 py-0.5 text-stone-300 transition hover:bg-stone-700"
                        >
                          Reset ({formatVolumeBoostLabel(player.defaultVolumeBoostDb)})
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                <div className="border-t border-stone-800/80 pt-3">
                  <AudioEqControl
                    eqPreset={player.eqPreset}
                    eqBands={player.eqBands}
                    onSelectPreset={player.setEqPreset}
                    onChangeBand={player.setEqBand}
                    onReset={player.resetEq}
                    compact
                  />
                  {player.hasBookEqOverride && (
                    <div className="mt-2 flex items-center justify-between gap-2 border-t border-stone-800/80 pt-2 text-[11px]">
                      <span className="text-amber-300/90">Book override</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={player.applyCurrentEqAsDefault}
                          className="rounded-md bg-stone-800 px-2 py-0.5 text-stone-200 transition hover:bg-stone-700"
                        >
                          Set as default
                        </button>
                        <button
                          type="button"
                          onClick={player.resetBookEqToDefault}
                          className="rounded-md bg-stone-800 px-2 py-0.5 text-stone-300 transition hover:bg-stone-700"
                        >
                          Reset
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {activePanel === 'sleep' && (
              <div className="mx-4 mb-2 rounded-2xl border border-stone-800 bg-stone-900 p-2">
                <p className="px-2.5 pb-1.5 pt-0.5 text-[10px] font-medium text-stone-500">
                  Resets on pause, restarts on play
                </p>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      player.setSleepMinutes(null);
                      setActivePanel(null);
                    }}
                    className={`rounded-lg px-2.5 py-2 text-xs ${
                      player.sleepTimer.kind === 'off'
                        ? 'bg-stone-800 font-semibold text-amber-300'
                        : 'text-stone-300 hover:bg-stone-800'
                    }`}
                  >
                    Off
                  </button>
                  {SLEEP_TIMER_PRESETS.map((mins) => {
                    const isSelected =
                      player.sleepTimer.kind === 'minutes' &&
                      player.sleepTimer.durationSec === mins * 60;
                    return (
                      <button
                        key={mins}
                        type="button"
                        onClick={() => {
                          player.setSleepMinutes(mins);
                          setActivePanel(null);
                        }}
                        className={`rounded-lg px-2.5 py-2 text-xs ${
                          isSelected
                            ? 'bg-stone-800 font-semibold text-amber-300'
                            : 'text-stone-300 hover:bg-stone-800'
                        }`}
                      >
                        {mins}m
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => {
                      player.setSleepEndOfChapter();
                      setActivePanel(null);
                    }}
                    className={`col-span-3 rounded-lg px-2.5 py-2 text-xs ${
                      player.sleepTimer.kind === 'end_of_chapter'
                        ? 'bg-stone-800 font-semibold text-amber-300'
                        : 'text-stone-300 hover:bg-stone-800'
                    }`}
                  >
                    End of chapter/track
                  </button>
                </div>
                <div className="mt-2 border-t border-stone-800 pt-2">
                  <CustomSleepTimerForm
                    inputId="mobile-custom-sleep-minutes"
                    inputName="mobileCustomSleepMinutes"
                    activeCustomDurationSec={getActiveCustomSleepDurationSec(player.sleepTimer)}
                    onApply={(sec) => {
                      player.setSleepDurationSec(sec);
                      setActivePanel(null);
                    }}
                  />
                </div>
                {isNativeAndroid() && (
                  <div className="mt-2 border-t border-stone-800 pt-2">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={player.shakeToResetSleepTimer}
                      onClick={() =>
                        player.updatePreferences({
                          shakeToResetSleepTimer: !player.shakeToResetSleepTimer,
                        })
                      }
                      className="flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left transition hover:bg-stone-800"
                    >
                      <span className="min-w-0">
                        <span className="block text-xs font-medium text-stone-200">
                          Shake to reset
                        </span>
                        <span className="block text-[10px] text-stone-500">
                          Works with screen off
                        </span>
                      </span>
                      <span
                        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
                          player.shakeToResetSleepTimer
                            ? 'border-amber-400/60 bg-amber-500'
                            : 'border-stone-700 bg-stone-800'
                        }`}
                      >
                        <span
                          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-stone-950 transition-transform ${
                            player.shakeToResetSleepTimer ? 'translate-x-4.5' : 'translate-x-0.5'
                          }`}
                        />
                      </span>
                    </button>
                    {player.shakeToResetSleepTimer && (
                      <div className="mt-2 space-y-1.5 px-1 pb-0.5">
                        <div className="flex items-center justify-between text-xs">
                          <label htmlFor="mobile-sheet-shake-intensity" className="text-stone-400">
                            Intensity
                          </label>
                          <span className="font-mono font-semibold text-amber-300">
                            {player.shakeToResetIntensity}% ·{' '}
                            {formatShakeIntensityLabel(player.shakeToResetIntensity)}
                          </span>
                        </div>
                        <input
                          id="mobile-sheet-shake-intensity"
                          name="shakeToResetIntensity"
                          type="range"
                          min={0}
                          max={100}
                          step={1}
                          value={player.shakeToResetIntensity}
                          onChange={(e) =>
                            player.updatePreferences({
                              shakeToResetIntensity: Number(e.target.value),
                            })
                          }
                          className="h-2 w-full cursor-pointer accent-amber-500"
                        />
                        <div className="flex justify-between text-[10px] text-stone-500">
                          <span>Light</span>
                          <span>Medium</span>
                          <span>Strong</span>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Bottom Utility Row (5 primary actions) */}
            <div className="px-3 pb-3 pt-2">
              <div className="flex items-center gap-1 rounded-2xl border border-white/10 bg-stone-900/80 px-2 py-2">
                <button
                  type="button"
                  onClick={() => togglePanel('speed')}
                  aria-label="Playback speed"
                  className={`flex flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 transition ${
                    activePanel === 'speed' || player.playbackRate !== 1
                      ? 'bg-amber-500/15 text-amber-300'
                      : 'text-stone-200 hover:bg-white/5'
                  }`}
                >
                  <span className="flex h-5 items-center justify-center font-mono text-xs font-semibold tabular-nums">
                    {formatRate(player.playbackRate)}
                  </span>
                  <span
                    className={`text-[10px] leading-tight ${
                      activePanel === 'speed' || player.playbackRate !== 1
                        ? 'text-amber-300/90'
                        : 'text-stone-400'
                    }`}
                  >
                    Speed
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => togglePanel('boost')}
                  aria-label="Sound"
                  title="Sound"
                  className={`flex flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 transition ${
                    activePanel === 'boost' || soundActive
                      ? 'bg-amber-500/15 text-amber-300'
                      : 'text-stone-200 hover:bg-white/5'
                  }`}
                >
                  <span className="flex h-5 items-center justify-center">
                    <Volume2 className="h-[18px] w-[18px]" />
                  </span>
                  <span
                    className={`text-[10px] leading-tight ${
                      activePanel === 'boost' || soundActive
                        ? 'text-amber-300/90'
                        : 'text-stone-400'
                    }`}
                  >
                    Sound
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => togglePanel('sleep')}
                  aria-label="Sleep timer"
                  className={`flex flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 transition ${
                    activePanel === 'sleep' || player.sleepTimer.kind !== 'off'
                      ? 'bg-amber-500/15 text-amber-300'
                      : 'text-stone-200 hover:bg-white/5'
                  }`}
                >
                  <span className="flex h-5 items-center justify-center">
                    {player.sleepTimer.kind === 'minutes' && sleepRemainingSec !== null ? (
                      <span className="font-mono text-xs font-semibold tabular-nums">
                        {formatClock(sleepRemainingSec)}
                      </span>
                    ) : player.sleepTimer.kind === 'end_of_chapter' ? (
                      <span className="font-mono text-[11px] font-semibold">End</span>
                    ) : (
                      <Moon className="h-[18px] w-[18px]" />
                    )}
                  </span>
                  <span
                    className={`text-[10px] leading-tight ${
                      activePanel === 'sleep' || player.sleepTimer.kind !== 'off'
                        ? 'text-amber-300/90'
                        : 'text-stone-400'
                    }`}
                  >
                    Sleep
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => onOpenModal('queue')}
                  aria-label="Open Up-Next queue"
                  className={`flex flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 transition ${
                    activeModal === 'queue'
                      ? 'bg-amber-500/15 text-amber-300'
                      : 'text-stone-200 hover:bg-white/5'
                  }`}
                >
                  <span className="relative">
                    <ListMusic className="h-[18px] w-[18px]" />
                    {player.queue.length > 0 && (
                      <span className="absolute -right-2.5 -top-1.5 min-w-[15px] rounded-full bg-amber-500 px-1 text-center text-[9px] font-bold leading-[15px] text-stone-950">
                        {player.queue.length > 9 ? '9+' : player.queue.length}
                      </span>
                    )}
                  </span>
                  <span
                    className={`text-[10px] font-medium ${
                      activeModal === 'queue' ? 'text-amber-300/90' : 'text-stone-400'
                    }`}
                  >
                    Queue
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => onOpenModal('bookmarks')}
                  aria-label="Open bookmarks"
                  className={`flex flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 transition ${
                    activeModal === 'bookmarks'
                      ? 'bg-amber-500/15 text-amber-300'
                      : 'text-stone-200 hover:bg-white/5'
                  }`}
                >
                  <span className="flex h-5 items-center justify-center">
                    {player.bookmarks.length > 0 ? (
                      <span className="font-mono text-xs font-semibold tabular-nums">
                        {player.bookmarks.length}
                      </span>
                    ) : (
                      <BookmarkIcon className="h-[18px] w-[18px]" />
                    )}
                  </span>
                  <span
                    className={`text-[10px] leading-tight ${
                      activeModal === 'bookmarks' ? 'text-amber-300/90' : 'text-stone-400'
                    }`}
                  >
                    Bookmarks
                  </span>
                </button>

                <button
                  type="button"
                  disabled={!hasChaptersOrTracks}
                  onClick={() => onOpenModal('chapters')}
                  aria-label={`Open ${chapterHeading.toLowerCase()}`}
                  className={`flex flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 transition disabled:opacity-40 ${
                    activeModal === 'chapters'
                      ? 'bg-amber-500/15 text-amber-300'
                      : 'text-stone-200 hover:bg-white/5'
                  }`}
                >
                  <span className="flex h-5 items-center justify-center">
                    <List className="h-[18px] w-[18px]" />
                  </span>
                  <span
                    className={`text-[10px] leading-tight ${
                      activeModal === 'chapters' ? 'text-amber-300/90' : 'text-stone-400'
                    }`}
                  >
                    {chapterHeading}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Shared-element flying cover layer during expand/shrink morph */}
      <div
        ref={flyingCoverRef}
        aria-hidden="true"
        className="pointer-events-none fixed left-0 top-0 z-[47] md:hidden"
        style={{
          width: `${coverMaxWidthPx}px`,
          height: `${coverMaxWidthPx}px`,
          transformOrigin: '0 0',
          willChange: 'transform, opacity',
        }}
      >
        <BookCover
          title={book.title}
          author={book.author}
          coverUrl={book.coverUrl}
          coverVersion={player.coverVersion}
          priority
          decoding="sync"
          className="rounded-[18px]"
          decorative
        />
      </div>
      {downloadDialog !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={downloadDialog === 'cancel' ? 'Cancel download' : 'Remove download'}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setDownloadDialog(null)}
        >
          <div
            className="w-full max-w-xs rounded-2xl border border-stone-800 bg-stone-950 p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-base font-semibold text-stone-100">
              {downloadDialog === 'cancel' ? 'Cancel Download?' : 'Remove Download?'}
            </h2>
            <p className="mt-2 text-sm text-stone-400">
              {downloadDialog === 'cancel'
                ? `Stop downloading "${book.title}" for offline listening?`
                : `Remove the offline copy of "${book.title}" from this device?`}
            </p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDownloadDialog(null)}
                className="rounded-xl px-3.5 py-2 text-xs font-medium text-stone-300 transition hover:bg-stone-800 hover:text-stone-100"
              >
                Keep
              </button>
              <button
                type="button"
                onClick={() => {
                  const action = downloadDialog;
                  setDownloadDialog(null);
                  if (action === 'cancel') {
                    void downloads.cancelDownload(book.id);
                  } else {
                    void downloads.deleteDownload(book.id);
                  }
                }}
                className="rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-rose-500"
              >
                {downloadDialog === 'cancel' ? 'Cancel Download' : 'Remove'}
              </button>
            </div>
          </div>
        </div>
      )}
      {open && controlsLocked && (
        <div
          className="fixed inset-0 z-50 flex flex-col items-center justify-end bg-black/55 pb-12 backdrop-blur-[2px] select-none touch-none"
          onPointerDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-modal="true"
          aria-label="Player controls locked"
        >
          <div className="mb-3 flex items-center gap-2 rounded-full border border-stone-700/80 bg-stone-950/90 px-3.5 py-1.5 text-xs font-medium text-stone-300 shadow-lg">
            <Lock className="h-3.5 w-3.5 text-amber-400" />
            <span>Controls locked</span>
          </div>
          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
              startUnlockHold();
            }}
            onPointerUp={(e) => {
              e.stopPropagation();
              cancelUnlockHold();
            }}
            onPointerLeave={cancelUnlockHold}
            onPointerCancel={cancelUnlockHold}
            onContextMenu={(e) => e.preventDefault()}
            className="relative overflow-hidden rounded-full border border-amber-500/50 bg-stone-900/95 px-6 py-3 text-sm font-semibold text-amber-300 shadow-2xl transition active:scale-95"
          >
            <span
              aria-hidden="true"
              className={`absolute inset-y-0 left-0 bg-amber-500/25 transition-all ease-linear ${
                unlockHolding ? 'w-full duration-600' : 'w-0 duration-100'
              }`}
            />
            <span className="relative z-10 flex items-center gap-2">
              <Lock className="h-4 w-4" />
              {unlockHolding ? 'Unlocking…' : 'Hold to unlock'}
            </span>
          </button>
        </div>
      )}
    </>
  );
}

export const MobileNowPlayingSheet = memo(
  MobileNowPlayingSheetImpl,
  (prev, next) =>
    prev.open === next.open &&
    prev.activeModal === next.activeModal &&
    (next.dragLockRef.current || (!prev.open && !next.open))
);
